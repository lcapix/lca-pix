/**
 * Site (stage E, M3 of the finish plan): "What does this site cost and emit, and what are we missing?" From the site's
 * ITAC record: emissions by scope (scope 2 by location and by market, side by side), energy by carrier, cost by kind
 * and its share of sales, coverage with what each gap blocks, peers of the same industry in the ITAC database, and
 * reconciliation of the records against what the products carry, with a named "not allocated" line.
 */
import Decimal from 'decimal.js'
import { priceSheet } from '@/lib/costing/should-cost'
import { ELECTRICITY_INDUSTRIAL, NATURAL_GAS_BTU_PER_FT3, NATURAL_GAS_INDUSTRIAL } from '@/lib/costs/rate-book'
import { KWH_PER_MMBTU, SITE_FACTORS } from './library'
import type { ItacRecord } from './itac'
import { productAnswer } from './products'
import type { Workspace } from './types'

const D = (x: Decimal.Value) => new Decimal(x)
const money = (cents: number | null) => D(cents ?? 0).div(100)

export interface Peers { naics: number | string | null; plants: number; energyShareOfSalesMedian: string | null; source: string }

export function siteAnswer(ws: Workspace) {
  const rec = ws.site.itac
  if (!rec) return null
  const s = (code: string) => rec.streams.find((x) => x.code === code)
  const kwh = D(s('EC')?.usage ?? 0), mmbtu = D(s('E2')?.usage ?? 0)
  const scope1 = mmbtu.times(SITE_FACTORS.naturalGas.value)
  const scope2Location = kwh.times(SITE_FACTORS.gridLocation.value)
  const scope2Market = kwh.times(SITE_FACTORS.gridResidual.value)
  const energyCost = rec.streams.reduce((a, x) => a.plus(money(x.costCents)), D(0))
  const sales = money(Number(rec.plant.salesCents.value ?? 0))
  const mwhGas = mmbtu.times(KWH_PER_MMBTU).div(1000)
  const units = D(rec.plant.productionLevel.value ?? 0)
  return {
    plant: rec.plant,
    question: 'What does this site cost and emit, and what are we missing?',
    emissions: {
      scope1Kg: scope1.toFixed(1), scope2LocationKg: scope2Location.toFixed(1), scope2MarketKg: scope2Market.toFixed(1),
      totalLocationT: scope1.plus(scope2Location).div(1000).toFixed(2),
      trace: {
        scope1: `${mmbtu} MMBtu natural gas (${s('E2')?.usageCell}) x ${SITE_FACTORS.naturalGas.value} kg/MMBtu (${SITE_FACTORS.naturalGas.source.label})`,
        scope2Location: `${kwh} kWh (${s('EC')?.usageCell}) x ${SITE_FACTORS.gridLocation.value} kg/kWh (${SITE_FACTORS.gridLocation.source.label})`,
        scope2Market: `${kwh} kWh x ${SITE_FACTORS.gridResidual.value} kg/kWh (${SITE_FACTORS.gridResidual.source.label}; no contracts, so the residual mix)`,
      },
      scope3: 'not counted: no purchases, waste or travel records yet',
    },
    energy: {
      electricityMWh: kwh.div(1000).toFixed(1), gasMWh: mwhGas.toFixed(1), totalMWh: kwh.div(1000).plus(mwhGas).toFixed(1),
      renewable: 'unknown: no contracts or certificates in the records',
    },
    cost: {
      energy: energyCost.toFixed(2), shareOfSales: sales.gt(0) ? energyCost.div(sales).times(100).toFixed(2) : null, sales: sales.toFixed(2),
      byKind: rec.streams.map((x) => ({ code: x.code, label: x.label, cost: money(x.costCents).toFixed(2), usage: x.usage, unit: x.usageUnit, cell: x.costCell })),
    },
    coverage: [
      { what: 'Energy (electricity, demand, fees, gas)', status: 'yes', from: rec.source.file },
      { what: 'Materials and purchases', status: 'missing', blocks: 'product carbon beyond energy; scope 3 purchased goods' },
      { what: 'Labour', status: 'missing', blocks: 'cost per unit beyond energy' },
      { what: 'Waste', status: 'missing', blocks: 'scope 3 waste' },
      { what: 'Monthly bills', status: 'missing', blocks: 'month-by-month coverage and the forecast backtest' },
    ],
    perUnit: unitCosts(rec, units),
    peers: ws.site.peers ?? null,
    reconciliation: reconcile(ws, energyCost),
  }
}

/** The three costs per unit and why they differ (05, decision 5). */
function unitCosts(rec: ItacRecord, units: Decimal) {
  if (units.lte(0)) return null
  const s = (code: string) => rec.streams.find((x) => x.code === code)
  const total = rec.streams.reduce((a, x) => a.plus(money(x.costCents)), D(0))
  const paid = total.div(units)
  const gasPerMMBtu = D(NATURAL_GAS_INDUSTRIAL.rate).div(D(NATURAL_GAS_BTU_PER_FT3.value).div(1000))
  const sheet = priceSheet({
    name: `${rec.plant.id} energy per unit`, unit: '1 unit', quantity: units.toFixed(),
    lines: [
      { section: 'energy', name: 'Electricity', quantity: D(s('EC')?.usage ?? 0).div(units).toDecimalPlaces(8).toFixed(), unit: 'kWh', price: String(ELECTRICITY_INDUSTRIAL.rate), source: ELECTRICITY_INDUSTRIAL.label },
      { section: 'energy', name: 'Natural gas', quantity: D(s('E2')?.usage ?? 0).div(units).toDecimalPlaces(8).toFixed(), unit: 'MMBtu', price: gasPerMMBtu.toDecimalPlaces(8).toFixed(), source: NATURAL_GAS_INDUSTRIAL.label },
    ],
  })
  // Charged to the job: production's pool (electricity up to the peak over the production hours, and all demand)
  // over the units, as the Books allocation run does (tests/db/costing.test.ts).
  const hours = D(rec.plant.productionHours.value ?? 0)
  const productionKwh = D(s('ED')?.usage ?? 0).div(12).times(hours)
  const ec = s('EC')
  const pool = ec?.usage ? money(ec.costCents).times(Decimal.min(productionKwh, ec.usage).div(ec.usage)).plus(money(s('ED')?.costCents ?? 0)) : D(0)
  return {
    paid: { value: paid.toFixed(4), why: 'every energy charge over the units: demand, fees and base load included' },
    shouldCost: { value: D(sheet.cost).toFixed(4), why: `the same quantities at EIA's US industrial averages (${ELECTRICITY_INDUSTRIAL.rate}/kWh; gas $${NATURAL_GAS_INDUSTRIAL.rate}/Mcf): no demand or fees` },
    charged: { value: pool.div(units).toFixed(4), why: `production's pool ($${pool.toFixed(2)}: electricity up to the peak over ${hours} production hours, and all demand) over the units; base load, fees and gas stay with the site` },
  }
}

/** Records against what the products carry for the year; what no product carries is the named "not allocated" line. */
function reconcile(ws: Workspace, records: Decimal) {
  let allocated = D(0)
  const lines: Array<{ product: string; perUnit: string; units: string; total: string }> = []
  for (const p of ws.products) {
    if (!p.unitsPerYear) continue
    const res = productAnswer(p).saved
    const total = D(res.cost).times(p.unitsPerYear)
    allocated = allocated.plus(total)
    lines.push({ product: p.name, perUnit: D(res.cost).toFixed(4), units: p.unitsPerYear, total: total.toFixed(2) })
  }
  // Per-unit prices carry 8 places, so the products can carry a fraction of a cent more or less than the records.
  const left = records.minus(allocated)
  return { records: records.toFixed(2), allocated: allocated.toFixed(2), notAllocated: left.abs().lt('0.005') ? '0.00' : left.toFixed(2), lines }
}

/** Peers: plants of the same industry code in the ITAC workbook, their energy cost as a share of sales (median). */
export function peersFrom(rows: Array<{ naics: unknown; sales: unknown; costs: number[] }>, naics: unknown, file: string): Peers {
  const shares = rows.filter((r) => r.naics === naics && Number(r.sales) > 0).map((r) => r.costs.reduce((a, c) => a + (Number(c) || 0), 0) / Number(r.sales) * 100).filter((x) => x > 0).sort((a, b) => a - b)
  const mid = shares.length ? (shares.length % 2 ? shares[(shares.length - 1) / 2] : (shares[shares.length / 2 - 1] + shares[shares.length / 2]) / 2) : null
  return { naics: naics as number, plants: shares.length, energyShareOfSalesMedian: mid == null ? null : mid.toFixed(2), source: `DOE ITAC database (${file}), plants with the same NAICS code` }
}
