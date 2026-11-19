/**
 * Site (stage E, M3 of the finish plan; on Books since plan 08's P2): "What does this site cost and emit, and what are
 * we missing?" From the year's posted utility bills (ws.site.record, built by lib/workspace/site-books.ts) and V2's
 * emission run (ws.site.emissions): emissions by scope (scope 2 by location and by market, side by side), energy by
 * carrier, cost by kind and its share of sales, coverage with what each gap blocks, peers of the same industry, and
 * reconciliation of the records against what the products carry, with a named "not allocated" line. An ITAC record,
 * when the company has one, is only evidence: the plant facts no bill states (sales, production level and hours).
 */
import Decimal from 'decimal.js'
import { priceSheet } from '@/lib/costing/should-cost'
import { ELECTRICITY_INDUSTRIAL, NATURAL_GAS_BTU_PER_FT3, NATURAL_GAS_INDUSTRIAL } from '@/lib/costs/rate-book'
import { KWH_PER_MMBTU, SITE_FACTORS } from './library'
import type { ItacRecord } from './itac'
import { WorkspaceError } from './files'
import { productAnswer } from './products'
import type { Workspace } from './types'

const D = (x: Decimal.Value) => new Decimal(x)
const money = (cents: number | null) => D(cents ?? 0).div(100)

export interface Peers { naics: number | string | null; plants: number; energyShareOfSalesMedian: string | null; source: string }

/**
 * The site's factors as V2's emission run applied them (its kg over the year's kWh and MMBtu): grid electricity
 * location-based and market-based, and natural gas. Null when V2's run could not count that carrier (no grid region set,
 * say): never a zero. With no run yet (no bills), the cited site factors.
 */
export function siteFactors(ws: Workspace) {
  const rec = ws.site.record, em = ws.site.emissions
  const s = (code: string) => rec?.streams.find((x) => x.code === code)
  const kwh = D(s('EC')?.usage ?? 0), mmbtu = D(s('E2')?.usage ?? 0)
  const uncounted = (activity: RegExp) => (em?.uncounted ?? []).some((u) => activity.test(u.what))
  const per = (kg: string | undefined, q: Decimal, activity: RegExp, fallback: string): Decimal | null => {
    if (!em) return D(fallback)
    if (q.lte(0)) return D(fallback)
    if (uncounted(activity) && D(kg ?? 0).lte(0)) return null
    return D(kg ?? 0).div(q)
  }
  const elec = /electric/i, gas = /gas/i
  const why = 'not counted: V2\'s run has no factor for it (set the facility\'s grid region on Site)'
  const grid = per(em?.scope2LocationKg, kwh, elec, SITE_FACTORS.gridLocation.value)
  const market = per(em?.scope2MarketKg, kwh, elec, SITE_FACTORS.gridResidual.value)
  const fuel = per(em?.scope1Kg, mmbtu, gas, SITE_FACTORS.naturalGas.value)
  return {
    grid: { value: grid, label: grid ? em?.sources.scope2Location ?? SITE_FACTORS.gridLocation.source.label : why },
    market: { value: market, label: market ? em?.sources.scope2Market ?? SITE_FACTORS.gridResidual.source.label : why },
    gas: { value: fuel, label: fuel ? em?.sources.scope1 ?? SITE_FACTORS.naturalGas.source.label : why },
  }
}

export function siteAnswer(ws: Workspace) {
  const rec = ws.site.record
  if (!rec) return null
  const s = (code: string) => rec.streams.find((x) => x.code === code)
  const kwh = D(s('EC')?.usage ?? 0), mmbtu = D(s('E2')?.usage ?? 0)
  const f = siteFactors(ws)
  const em = ws.site.emissions
  const scope1 = em ? D(em.scope1Kg) : mmbtu.times(f.gas.value ?? 0)
  const scope2Location = em ? D(em.scope2LocationKg) : kwh.times(f.grid.value ?? 0)
  const scope2Market = em ? D(em.scope2MarketKg) : kwh.times(f.market.value ?? 0)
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
        scope1: `${mmbtu} MMBtu natural gas (${s('E2')?.usageCell ?? 'no gas bills'}): ${f.gas.label}`,
        scope2Location: `${kwh} kWh (${s('EC')?.usageCell ?? 'no electricity bills'}): ${f.grid.label}`,
        scope2Market: `${kwh} kWh: ${f.market.label}`,
      },
      scope3: 'not counted: no purchases, waste or travel records yet',
      // Never a silent zero: what V2's run could not count, and why (a bill line with no factor for its region, say).
      uncounted: em?.uncounted ?? [],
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
      ...(Number(rec.plant.salesCents.value ?? 0) > 0 ? [] : [{ what: 'Sales and production', status: 'missing', blocks: 'energy as a share of sales, and the costs per unit' }]),
      ...((em?.uncounted ?? []).length ? [{ what: `Carbon of ${em!.uncounted.length} bill line(s)`, status: 'missing', blocks: em!.uncounted.map((u) => `${u.what}: ${u.reason}`).join('; ') }] : []),
      { what: 'Materials and purchases', status: 'missing', blocks: 'product carbon beyond energy; scope 3 purchased goods' },
      { what: 'Labour', status: 'missing', blocks: 'cost per unit beyond energy' },
      { what: 'Waste', status: 'missing', blocks: 'scope 3 waste' },
      { what: 'Monthly bills', status: 'missing', blocks: 'month-by-month coverage and the forecast backtest' },
    ],
    perUnit: unitCosts(rec, units),
    // The company view: each facility's year, and the first facility's peers by V2's benchmark (ITAC plants of its
    // industry, counts and quartiles shipped with V2); the ITAC workbook's own peer median only when there is no benchmark.
    facilities: ws.site.facilities ?? [],
    peers: ws.site.facilities?.[0]?.peers ?? ws.site.peers ?? null,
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

/** A what-if on the site (02, L3): a tariff, the volume, or the electricity supplier's factor, before and after. */
export interface SiteChange {
  electricityPerKwh?: string
  demandPerKwMonth?: string
  gasPerMMBtu?: string
  unitsPerYear?: string
  /** A supplier's factor for the electricity bought (a green tariff, say), kg CO2e per kWh, with where it comes from. */
  electricityFactor?: { value: string; source: string }
}

export function siteWhatIf(ws: Workspace, change: SiteChange) {
  const rec = ws.site.record
  if (!rec) return null
  const f = siteFactors(ws)
  const s = (code: string) => rec.streams.find((x) => x.code === code)
  const num = (v: string | undefined, what: string) => {
    if (v == null || String(v).trim() === '') return null
    let d: Decimal
    try { d = new Decimal(String(v).trim()) } catch { throw new WorkspaceError(`${what} is a number of zero or more`) }
    if (!d.isFinite() || d.lt(0)) throw new WorkspaceError(`${what} is a number of zero or more`)
    return d
  }
  const ePrice = num(change.electricityPerKwh, 'the electricity price')
  const dPrice = num(change.demandPerKwMonth, 'the demand charge')
  const gPrice = num(change.gasPerMMBtu, 'the gas price')
  const units0 = D(rec.plant.productionLevel.value ?? 0)
  const units1 = num(change.unitsPerYear, 'units a year') ?? units0
  // A tariff or supplier what-if needs no production figure; a volume what-if scales from the record's (no bill states it).
  if (change.unitsPerYear != null && units0.lte(0)) throw new WorkspaceError('the site states no production level, so a volume what-if has nothing to scale from')
  if (change.unitsPerYear != null && units1.lte(0)) throw new WorkspaceError('units a year must be more than zero')
  const fValue = num(change.electricityFactor?.value, 'the supplier factor')
  const fSource = change.electricityFactor?.source?.trim()
  if (fValue && !fSource) throw new WorkspaceError('a supplier factor needs where it comes from (its contract or certificate)')
  const scale = units0.gt(0) ? units1.div(units0) : D(1)
  const q = { kwh: D(s('EC')?.usage ?? 0), kwMonths: D(s('ED')?.usage ?? 0), mmbtu: D(s('E2')?.usage ?? 0) }
  const paid = (code: string) => { const x = s(code); return x?.usage ? money(x.costCents).div(x.usage) : D(0) }
  const side = (prices: { e: Decimal; d: Decimal; g: Decimal }, k: Decimal, factor: Decimal | null) => {
    const kwh = q.kwh.times(k), kwm = q.kwMonths.times(k), mmbtu = q.mmbtu.times(k)
    const cost = kwh.times(prices.e).plus(kwm.times(prices.d)).plus(mmbtu.times(prices.g)).plus(money(s('EF')?.costCents ?? 0))
    const units = units0.times(k)
    return {
      units: units.toFixed(0), kwh: kwh.toFixed(0), mmbtu: mmbtu.toFixed(0), cost: cost.toFixed(2), perUnit: units.gt(0) ? cost.div(units).toFixed(4) : null,
      scope1T: f.gas.value ? mmbtu.times(f.gas.value).div(1000).toFixed(2) : null,
      scope2LocationT: f.grid.value ? kwh.times(f.grid.value).div(1000).toFixed(2) : null,
      scope2MarketT: factor ? kwh.times(factor).div(1000).toFixed(2) : null,
    }
  }
  const now = { e: paid('EC'), d: paid('ED'), g: paid('E2') }
  const residual = f.market.value
  const before = side(now, D(1), residual)
  const after = side({ e: ePrice ?? now.e, d: dPrice ?? now.d, g: gPrice ?? now.g }, scale, fValue ?? residual)
  const changes: string[] = []
  if (ePrice) changes.push(`electricity at $${ePrice}/kWh (paid $${now.e.toFixed(4)})`)
  if (dPrice) changes.push(`demand at $${dPrice}/kW-month (paid $${now.d.toFixed(2)})`)
  if (gPrice) changes.push(`natural gas at $${gPrice}/MMBtu (paid $${now.g.toFixed(4)})`)
  if (!units1.eq(units0)) changes.push(`${units1} units a year (the record's ${units0}): energy scales with units at the record's energy per unit and fees stay; one year of records cannot split base load from production`)
  if (fValue) changes.push(`market-based scope 2 at the supplier's ${fValue} kg/kWh (${fSource}); location-based stays the grid's`)
  return { question: 'What if we change a tariff, the volume or the electricity supplier?', changes, before, after }
}

/** Peers: plants of the same industry code in the ITAC workbook, their energy cost as a share of sales (median). */
export function peersFrom(rows: Array<{ naics: unknown; sales: unknown; costs: number[] }>, naics: unknown, file: string): Peers {
  const shares = rows.filter((r) => r.naics === naics && Number(r.sales) > 0).map((r) => r.costs.reduce((a, c) => a + (Number(c) || 0), 0) / Number(r.sales) * 100).filter((x) => x > 0).sort((a, b) => a - b)
  const mid = shares.length ? (shares.length % 2 ? shares[(shares.length - 1) / 2] : (shares[shares.length / 2 - 1] + shares[shares.length / 2]) / 2) : null
  return { naics: naics as number, plants: shares.length, energyShareOfSalesMedian: mid == null ? null : mid.toFixed(2), source: `DOE ITAC database (${file}), plants with the same NAICS code` }
}
