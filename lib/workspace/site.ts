/**
 * Site (stage E, M3 of the finish plan; on Books since plan 08's P2): "What does this site cost and emit, and what are
 * we missing?" From the year's posted utility bills (ws.site.record, built by lib/workspace/site-books.ts) and V2's
 * emission run (ws.site.emissions): emissions by scope (scope 2 by location and by market, side by side), energy by
 * carrier, cost by kind and its share of sales, coverage with what each gap blocks, peers of the same industry, and
 * reconciliation of the records against what the products carry, with a named "not allocated" line. An ITAC record,
 * when the company has one, is only evidence: the plant facts no bill states (sales, production level and hours).
 */
import Decimal from 'decimal.js'
import { unitWords } from '@/lib/intake/rules'
import { priceSheet } from '@/lib/costing/should-cost'
import { ELECTRICITY_INDUSTRIAL, NATURAL_GAS_BTU_PER_FT3, NATURAL_GAS_INDUSTRIAL } from '@/lib/costs/rate-book'
import { gridVerdict } from '@/lib/carbon/grid-verdict'
import { siteCheck, withheld, type SiteVerdict } from '@/lib/checks/verdict'
import { KWH_PER_MMBTU, SITE_FACTORS } from './library'
import type { ItacRecord } from './itac'
import { WorkspaceError } from './files'
import { productAnswer } from './products'
import type { Workspace } from './types'

const D = (x: Decimal.Value) => new Decimal(x)
/** A quantity in words on screen: thousands separated, no float noise (LANG-4). */
const grouped = (x: Decimal) => x.toNumber().toLocaleString('en-US', { maximumFractionDigits: 1 })
const money = (cents: number | null) => D(cents ?? 0).div(100)

const FUEL_WORDS: Record<string, string> = { naturalGas: 'natural gas', propane: 'propane', lpg: 'LPG', fuelOil2: 'fuel oil No. 2' }
/** The ITAC codes of the fuels a record states in MMBtu (its Terms): E2 natural gas, E3 LPG, E5 No. 2 fuel oil. */
const FUEL_CODE: Record<string, string> = { E2: 'naturalGas', E3: 'lpg', E5: 'fuelOil2' }

/**
 * The fuels burned on site in the year (SITE-1): each one's MMBtu and kg CO2e as the emission run counted them (it turns
 * gallons into MMBtu at the EPA Hub's heat contents); with no run, the record's streams stated in MMBtu.
 */
export function siteFuels(ws: Workspace): Array<{ activity: string; name: string; mmbtu: Decimal; kg: Decimal | null; cell: string | null }> {
  const rec = ws.site.record, em = ws.site.emissions
  const cellOf = (activity: string) => rec?.streams.find((x) => FUEL_CODE[x.code] === activity || x.code === `${activity}:energy`)?.usageCell ?? null
  if (em?.fuels?.length) {
    return em.fuels.filter((f) => /^mmbtu$/i.test(f.unit)).map((f) => ({ activity: f.activity, name: FUEL_WORDS[f.activity] ?? f.activity, mmbtu: D(f.quantity), kg: D(f.kg), cell: cellOf(f.activity) }))
  }
  return (rec?.streams ?? [])
    .filter((x) => FUEL_CODE[x.code] && x.usage != null && /^mmbtu$/i.test(x.usageUnit ?? 'MMBtu'))
    .map((x) => ({ activity: FUEL_CODE[x.code], name: FUEL_WORDS[FUEL_CODE[x.code]], mmbtu: D(x.usage!), kg: null, cell: x.usageCell }))
}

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
  const why = 'not counted: the emission run has no factor for it (set the site\'s grid region on Site, Carbon)'
  const grid = per(em?.scope2LocationKg, kwh, elec, SITE_FACTORS.gridLocation.value)
  const market = per(em?.scope2MarketKg, kwh, elec, SITE_FACTORS.gridResidual.value)
  const ng = em?.fuels?.find((x) => x.activity === 'naturalGas' && /^mmbtu$/i.test(x.unit))
  const fuel = ng && D(ng.quantity).gt(0) ? D(ng.kg).div(ng.quantity) : per(em?.fuels?.length ? '0' : em ? D(em.scope1Kg).minus(em.refrigerants?.kg ?? 0).toFixed() : undefined, mmbtu, gas, SITE_FACTORS.naturalGas.value)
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
  // From bills: the year's cost rounded once, at the end (the streams are each rounded to the cent); from a record, its streams.
  const energyCost = ws.site.cost != null ? D(ws.site.cost) : rec.streams.reduce((a, x) => a.plus(money(x.costCents)), D(0))
  const sales = money(Number(rec.plant.salesCents.value ?? 0))
  const mwhGas = mmbtu.times(KWH_PER_MMBTU).div(1000)
  // Every fuel burned on site (SITE-1), not natural gas alone: the energy total and the scope 1 trace name each one.
  const fuels = siteFuels(ws)
  const fuelMMBtu = fuels.reduce((a, x) => a.plus(x.mmbtu), D(0))
  // T4, C1: refrigerant put back into equipment is scope 1 too, beside the fuels.
  const gasLost = em?.refrigerants && D(em.refrigerants.kg).gt(0) ? `refrigerant put back into equipment, ${grouped(D(em.refrigerants.netKg))} kg over ${plural(em.refrigerants.services, 'service visit')} (${grouped(D(em.refrigerants.kg))} kg CO2e, IPCC AR6)` : null
  const fuelTrace = fuels.length > 1
    ? `${fuels.map((x) => `${grouped(x.mmbtu)} MMBtu ${x.name}${x.kg ? ` (${grouped(x.kg)} kg)` : ''}`).join(', ')}: ${f.gas.label}`
    : `${grouped(mmbtu)} MMBtu natural gas (${s('E2')?.usageCell ?? 'no gas bills'}): ${f.gas.label}`
  const onlyFuel = fuels.length === 1 && fuels[0].activity !== 'naturalGas' ? `${grouped(fuels[0].mmbtu)} MMBtu ${fuels[0].name}${fuels[0].cell ? ` (${fuels[0].cell})` : ''}: ${f.gas.label}` : fuelTrace
  const scope1Trace = [fuels.length || !gasLost ? onlyFuel : null, gasLost].filter(Boolean).join('; ')
  const units = D(rec.plant.productionLevel.value ?? 0)
  const grid = gridVerdict(ws.site.region ?? ws.site.facilities?.[0]?.region ?? null)
  const charges = ws.site.charges ?? []
  const status = scopeStatus(ws, scope1, scope2Location, scope2Market, grid.warning)
  const builds = buildsOf(em, fuels, kwh, scope1, scope2Location, status)
  // CHK-1: the site's one verdict (its region; for the year, the days its bills cover, overlaps, the same bill twice).
  const check = siteCheck(ws)
  return {
    plant: rec.plant,
    question: 'What does this site cost and emit, and what are we missing?',
    emissions: {
      scope1Kg: scope1.toFixed(1), scope2LocationKg: scope2Location.toFixed(1), scope2MarketKg: scope2Market.toFixed(1),
      totalLocationT: scope1.plus(scope2Location).div(1000).toFixed(2),
      trace: {
        scope1: scope1Trace,
        scope2Location: `${grouped(kwh)} kWh (${s('EC')?.usageCell ?? 'no electricity bills'}): ${f.grid.label}`,
        scope2Market: `${grouped(kwh)} kWh: ${f.market.label}`,
      },
      scope3: status.scope3.note,
      scope3Kg: status.scope3.counted ? D(em?.scope3Kg ?? 0).toFixed(1) : null,
      // Never a silent zero (TR-2): each scope says whether it is counted, and what is not, in plain words.
      status,
      // Never a silent zero: what the emission run could not count, and why (a bill line with no factor for its region, say).
      uncounted: em?.uncounted ?? [],
    },
    // V1's "what builds this number": the scope 1 and 2 (location) total, stream by stream.
    builds,
    // One verdict on the grid region, the same Readiness and Reports give (SITE-5).
    grid,
    check,
    /** Figures the verdict holds back (the same bill twice holds back energy, spend and carbon). */
    withheld: (['energy', 'spend', 'scope1', 'scope2'] as const).filter((f) => withheld(check, f)),
    energy: {
      electricityMWh: kwh.div(1000).toFixed(1), gasMWh: s('E2') ? mwhGas.toFixed(1) : null,
      // Each fuel beside gas, in MWh (MMBtu at 293.07 kWh each); the total adds every fuel, not gas alone.
      fuels: fuels.filter((x) => x.activity !== 'naturalGas').map((x) => ({ name: x.name, mmbtu: x.mmbtu.toFixed(3), mwh: x.mmbtu.times(KWH_PER_MMBTU).div(1000).toFixed(1) })),
      totalMWh: kwh.div(1000).plus((fuels.length ? fuelMMBtu : mmbtu).times(KWH_PER_MMBTU).div(1000)).toFixed(1),
      renewable: 'unknown: no contracts or certificates in the records',
    },
    cost: {
      energy: energyCost.toFixed(2), shareOfSales: sales.gt(0) ? energyCost.div(sales).times(100).toFixed(2) : null, sales: sales.toFixed(2),
      // Each charge on its own row, named by its type (SITE-4); a record with no bill lines falls back to its streams.
      byKind: charges.length
        ? charges.map((c) => ({ code: `${c.service}:${c.charge}`, label: c.label, cost: c.cost, usage: c.charge === 'demand' ? null : c.quantity, unit: c.charge === 'demand' ? null : c.unit, cell: c.cell }))
        : rec.streams.map((x) => ({ code: x.code, label: x.label, cost: money(x.costCents).toFixed(2), usage: x.usage == null ? null : String(x.usage), unit: x.usageUnit, cell: x.costCell })),
    },
    // Demand as peaks (SITE-3): each month's peak kW and the year's highest, or the record's yearly kW-months.
    demand: ws.site.demand ?? null,
    coverage: coverage(ws, rec, em, check),
    perUnit: unitCosts(rec, units, energyCost),
    // The company view: each facility's year, and the first facility's peers by V2's benchmark (ITAC plants of its
    // industry, counts and quartiles shipped with V2); the ITAC workbook's own peer median only when there is no benchmark.
    facilities: ws.site.facilities ?? [],
    peers: ws.site.facilities?.[0]?.peers ?? ws.site.peers ?? null,
    reconciliation: reconcile(ws, energyCost),
  }
}

type Status = { counted: boolean; note: string | null }

/**
 * What builds the year's scope 1 and 2 (location) total (V1's bars): electricity's kg and each fuel's, as the emission run
 * counted them, largest first, with each one's share of the counted total. A share is the exact kg over the exact total,
 * rounded once (to 0.1%); each kg is rounded once (to 0.1 kg), as the Emissions table rounds. Drawn only from the run's
 * own figures: with no run, a fuel with no kg, or fuels whose kg do not add up to scope 1 exactly, the split is not known
 * and there is no block. A stream the run could not count says "not counted" and has no bar (TR-2), never a zero.
 */
function buildsOf(em: Workspace['site']['emissions'], fuels: ReturnType<typeof siteFuels>, kwh: Decimal, scope1: Decimal, scope2Location: Decimal, status: { scope1: Status; scope2Location: Status }) {
  if (!em || fuels.some((x) => x.kg == null)) return null
  if (status.scope1.counted && !fuels.reduce((a, x) => a.plus(x.kg!), D(em.refrigerants?.kg ?? 0)).eq(scope1)) return null
  const rows: Array<{ name: string; kg: Decimal | null }> = []
  if (kwh.gt(0) || status.scope2Location.counted) rows.push({ name: 'Electricity', kg: status.scope2Location.counted ? scope2Location : null })
  if (status.scope1.counted) for (const x of fuels) rows.push({ name: x.name.charAt(0).toUpperCase() + x.name.slice(1), kg: x.kg })
  if (status.scope1.counted && em.refrigerants && D(em.refrigerants.kg).gt(0)) rows.push({ name: 'Refrigerant', kg: D(em.refrigerants.kg) })
  const total = rows.reduce((a, r) => a.plus(r.kg ?? 0), D(0))
  if (!rows.length || total.lte(0)) return null
  rows.sort((a, b) => (a.kg == null ? 1 : b.kg == null ? -1 : b.kg.comparedTo(a.kg)))
  return {
    totalKg: total.toFixed(1),
    streams: rows.map((r) => ({ name: r.name, kg: r.kg?.toFixed(1) ?? null, share: r.kg ? r.kg.div(total).times(100).toFixed(1) : null })),
  }
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/**
 * Whether each scope is counted (TR-2): a scope with nothing behind it says "not counted" and why, never 0.0; a scope
 * counted with lines left out says how many.
 */
function scopeStatus(ws: Workspace, kg1: Decimal, kg2Location: Decimal, kg2Market: Decimal, gridWarning: string | null): { scope1: Status; scope2Location: Status; scope2Market: Status; scope3: Status } {
  const rec = ws.site.record!, em = ws.site.emissions, year = ws.site.year ?? rec.plant.fiscalYear.value
  const charges = ws.site.charges ?? []
  const left = em?.uncounted ?? []
  const elecLeft = left.filter((u) => /electric/i.test(u.what)), gasLeft = left.filter((u) => /^refrigerant /.test(u.what)), fuelLeft = left.filter((u) => !/electric/i.test(u.what) && !gasLeft.includes(u))
  const fuels = charges.length ? charges.some((c) => c.service !== 'electricity' && c.service !== 'water') : rec.streams.some((x) => x.code === 'E2')
  const power = charges.length ? charges.some((c) => c.service === 'electricity') : rec.streams.some((x) => x.code === 'EC')
  const of = (n: number, what: string) => `${plural(n, 'bill line')} ${what}`
  const gas = D(em?.refrigerants?.kg ?? 0)
  const fuelOnly: Status = !fuels
    ? { counted: false, note: `not counted: no fuel bills for ${year} in the records (natural gas, propane, oil)` }
    : kg1.minus(gas).lte(0) && fuelLeft.length
      ? { counted: false, note: `not counted (${of(fuelLeft.length, 'with no factor')}): ${fuelLeft.map((u) => `${u.what}, ${u.reason}`).join('; ')}` }
      : { counted: true, note: fuelLeft.length ? `${of(fuelLeft.length, 'not counted')}: ${fuelLeft.map((u) => `${u.what}, ${u.reason}`).join('; ')}` : null }
  // T4, C1: refrigerant counts scope 1 even with no fuel bill, and the missing bills are still said.
  const gasNote = gasLeft.length ? `${plural(gasLeft.length, 'refrigerant service')} not counted: ${gasLeft.map((u) => `${u.what}, ${u.reason}`).join('; ')}` : null
  const scope1: Status = {
    counted: fuelOnly.counted || gas.gt(0),
    note: [gas.gt(0) && !fuelOnly.counted ? `refrigerant only; fuels ${fuelOnly.note}` : fuelOnly.note, gasNote].filter(Boolean).join('; ') || null,
  }
  const two = (kg: Decimal): Status => !power
    ? { counted: false, note: `not counted: no electricity bills for ${year} in the records` }
    : kg.lte(0) && elecLeft.length
      ? { counted: false, note: `not counted (${of(elecLeft.length, 'with no factor')}): ${gridWarning ?? elecLeft.map((u) => u.reason).join('; ')}` }
      : { counted: true, note: [gridWarning, elecLeft.length ? `${of(elecLeft.length, 'not counted')}` : null].filter(Boolean).join(' ') || null }
  const recs = ws.site.records
  const s3 = D(em?.scope3Kg ?? 0)
  const scope3: Status = s3.gt(0)
    ? { counted: true, note: em?.scope3Rows?.length
        ? `purchased goods and waste bills as the records hold them, and ${em.scope3Rows.map((c) => ({ 4: 'freight in', 6: 'business travel', 7: 'commuting', 9: 'freight out' } as Record<number, string>)[c]).join(', ')} by distance; Reports lists all 15 categories`
        : 'purchased goods received with their carbon or by spend, and waste bills; travel and other categories not counted' }
    : { counted: false, note: recs && recs.purchases > 0
        ? `not counted: ${plural(recs.purchases, 'purchase bill')} of ${year} in the records, none with a carbon factor yet`
        : `not counted: no purchase, waste or travel records for ${year}` }
  return { scope1, scope2Location: two(kg2Location), scope2Market: two(kg2Market), scope3 }
}


/** What the records hold and what is missing (SITE-6), worked out from the company's own records, not a fixed list. */
function coverage(ws: Workspace, rec: ItacRecord, em: Workspace['site']['emissions'], check: SiteVerdict) {
  const year = Number(ws.site.year ?? rec.plant.fiscalYear.value)
  const recs = ws.site.records
  const charges = ws.site.charges ?? []
  const out: Array<{ what: string; status: 'yes' | 'partial' | 'missing'; from?: string; blocks?: string; where?: 'records' | 'map' }> = []
  const services = [...new Set(charges.map((c) => c.service))]
  const energyFrom = charges.length
    ? `${plural(ws.site.facilities?.reduce((a, f) => a + f.bills, 0) ?? 0, 'utility bill')} of ${year}: ${services.map((x) => (x === 'naturalGas' ? 'natural gas' : x)).join(', ')}`
    : rec.source.file
  out.push({ what: 'Energy bills', status: 'yes', from: energyFrom })
  // The days of the year the bills' service periods cover, meter by meter: the check service's count (CHK-1), the same
  // Readiness and the ledger checks give.
  for (const d of check.days) {
    const what = `${d.service[0].toUpperCase()}${d.service.slice(1)} bills${d.site ? ` at ${d.site}` : ''}, day by day`
    if (d.covered === d.of && !d.undated) out.push({ what, status: 'yes', from: `service periods cover every day of ${year}` })
    else if (d.covered > 0) out.push({ what, status: 'partial', from: `service periods cover ${d.covered} of ${d.of} days of ${year}`, blocks: `${d.gaps.length ? `none for ${d.gaps.slice(0, 3).join(', ')}${d.gaps.length > 3 ? ` and ${d.gaps.length - 3} more gaps` : ''}` : ''}${d.undated ? `${d.gaps.length ? '; ' : ''}${plural(d.undated, 'bill')} with no service period` : ''}: those days are missing from the month-by-month view` })
    else out.push({ what, status: 'missing', blocks: `${d.undated ? `${plural(d.undated, 'bill')} with no service period: ` : ''}no month-by-month view or forecast backtest` })
  }
  if (!check.days.length && !(ws.site.charges ?? []).length) out.push({ what: 'Bills, day by day', status: 'missing', blocks: `the year's energy is not by month: no month-by-month view or forecast backtest` })
  // Fault 4 (doc 14, R0): sales and production are two records. Units made (the record's production level, or the site's
  // production records for the year) give the costs per unit; only sales give energy as a share of sales. Saying a
  // missing sales figure blocks the costs per unit, beside a cost per unit, was wrong.
  // F1: the plant's accounts (a spend-by-account file placed on Pools) give its sales, labour and materials for the year.
  const books = ws.site.booksYear && ws.site.booksYear.year === year ? ws.site.booksYear : null
  const fromBooks = books ? `${books.files.join(', ')}${books.simulated ? ' (simulated)' : ''}` : ''
  const sales = Number(rec.plant.salesCents.value ?? 0) > 0 || !!(books?.sales && !new Decimal(books.sales).isZero())
  const made = (ws.site.made ?? []).filter((m) => Number(m.quantity) > 0 && m.year === year)
  const level = Number(rec.plant.productionLevel.value ?? 0) > 0
  const madeFrom = made.length
    ? `the site's production records for ${year}: ${made.map((m) => `${Number(m.quantity).toLocaleString('en-US')} ${m.name}${m.unit ? ` (${m.unit})` : ''}`).join(', ')}`
    : level ? `the record's production level of ${Number(rec.plant.productionLevel.value).toLocaleString('en-US')}` : null
  if (!sales && !madeFrom) out.push({ what: 'Sales and production', status: 'missing', blocks: 'energy as a share of sales, and the costs per unit' })
  else {
    if (madeFrom) out.push({ what: 'Production', status: 'yes', from: madeFrom })
    else out.push({ what: 'Production', status: 'missing', blocks: 'the costs per unit' })
    if (!sales) out.push({ what: 'Sales', status: 'missing', blocks: 'energy as a share of sales' })
    else if (books?.sales && !(Number(rec.plant.salesCents.value ?? 0) > 0)) out.push({ what: 'Sales', status: 'yes', from: `${fromBooks}: ${usdWords(new Decimal(books.sales).abs().toFixed(2))}` })
  }
  if ((em?.uncounted ?? []).length) {
    // One line per reason, not one per bill line: "11 electricity bill lines: the facility has no grid region ...".
    const by = new Map<string, number>()
    for (const u of em!.uncounted) { const k = `${u.what.split(',')[0]}|${u.reason}`; by.set(k, (by.get(k) ?? 0) + 1) }
    out.push({ what: `Carbon of ${plural(em!.uncounted.length, 'bill line')}`, status: 'missing', blocks: [...by].map(([k, n]) => { const [kind, reason] = k.split('|'); return `${plural(n, `${kind} bill line`)}: ${reason}` }).join('; ') })
  }
  const latest = (p: Workspace['products'][number]) => p.versions[p.versions.length - 1]?.model
  const priced = (cats: string[]) => ws.products.filter((p) => Object.values(latest(p)?.items ?? {}).some((i) => cats.includes(i.category) && i.prices.length > 0)).length
  const materials = priced(['material', 'consumable', 'packaging', 'part'])
  if (recs && recs.purchases > 0) out.push({ what: 'Materials and purchases', status: 'yes', from: `${plural(recs.purchases, 'purchase bill')} of ${year}` })
  else if (books && Number(books.groups.materials) > 0) out.push({ what: 'Materials and purchases', status: 'partial', from: `${fromBooks}: materials and bought-in work ${usdWords(books.groups.materials)}, placed in the parts`, blocks: 'no purchase bills: which part each dollar bought is not known, and scope 3 purchased goods is counted only through the parts the products name' })
  else if (materials) out.push({ what: 'Materials and purchases', status: 'partial', from: `prices on ${plural(materials, 'product')}' parts`, blocks: 'no purchase bills: scope 3 purchased goods is not counted' })
  else out.push({ what: 'Materials and purchases', status: 'missing', blocks: 'product carbon beyond energy; scope 3 purchased goods' })
  const rates = priced(['labour'])
  if (books && Number(books.groups.people) > 0 && !(recs && (recs.payroll > 0 || recs.hoursLogged > 0))) out.push({ what: 'Labour', status: 'yes', from: `${fromBooks}: people ${usdWords(books.groups.people)}, split by the payroll file on the Plant map` })
  else if (recs && (recs.payroll > 0 || recs.hoursLogged > 0)) out.push({ what: 'Labour', status: 'yes', from: [recs.payroll ? plural(recs.payroll, 'payroll run') : null, recs.hoursLogged ? plural(recs.hoursLogged, 'logged time entry', 'logged time entries') : null].filter(Boolean).join(', ') + ` in ${year}` })
  else if (rates) out.push({ what: 'Labour', status: 'partial', from: `work-centre rates on ${plural(rates, 'product')}`, blocks: 'no payroll or logged hours: labour actuals cannot be checked against the rates' })
  else out.push({ what: 'Labour', status: 'missing', blocks: 'cost per unit beyond energy' })
  // R6.14 item 3: waste is covered when every kg the manifests ship is carried by the steps that make it, and the check ties.
  const w = recs?.waste
  const shipped = recs ? `${plural(recs.wasteManifests, 'waste manifest')} shipped in ${year}` : ''
  if (recs && recs.wasteManifests > 0 && w?.ties) out.push({ what: 'Waste', status: 'yes', from: `${shipped}: ${kgWords(w.kg)} kg, carried by ${w.places.join(' and ')}'s steps, with what no step carries adding up to the manifests to the kg; steps carry its carbon only, and ${w.heldBy.replace(/^a step carries a waste's carbon only, and /, '').replace("the hauler's dollars", `the hauler's ${usdWords(w.cost)}`)}` })
  else if (recs && recs.wasteManifests > 0 && w) out.push({ what: 'Waste', status: 'partial', from: `${shipped}, ${kgWords(w.kg)} kg`, ...(w.blocks ? { blocks: w.blocks } : {}), ...(w.where ? { where: w.where } : {}) })
  else if (recs && recs.wasteManifests > 0) out.push({ what: 'Waste', status: 'partial', from: shipped, blocks: 'no step carries it yet: confirm where it is made on the Plant map' , where: 'map' })
  else out.push({ what: 'Waste', status: 'missing', blocks: 'scope 3 waste' })
  return out
}

const kgWords = (x: string) => Number(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const usdWords = (x: string) => `$${Number(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** The three costs per unit and why they differ (05, decision 5). */
function unitCosts(rec: ItacRecord, units: Decimal, total: Decimal) {
  if (units.lte(0)) return null
  const s = (code: string) => rec.streams.find((x) => x.code === code)
  // The year's cost as Site gives it (from bills, rounded once at the end).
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

/**
 * LNK-1, the tie: the site's bills for the year against what its products carry. With a shares run (production in the
 * records), each product's per unit x units made, plus the named remainder, against the bills, to the cent and the gram;
 * a product whose unit the records do not give carries its share whole (not divided). Without one, the products' saved
 * cost x units a year against the records, as before.
 */
function reconcile(ws: Workspace, records: Decimal) {
  const shares = ws.site.shares ?? []
  if (shares.length) {
    let billsCost = D(0), billsKg = D(0), cost = D(0), kg = D(0), leftCost = D(0), leftKg = D(0)
    // The cross-screen fix (2026-12-10): the bills reach the products in two ways, both counted here. What the steps' own
    // drivers carry (the map's step energy), and the rest shared by the run's key. Since R5a the shared rest also holds the
    // overhead spend the accounts placed at the site's rest: that is not on the bills, so only each line's bills part is
    // set against them (the overhead is named apart). Each line's bills part is its cost x (bills - carried) / (bills -
    // carried + spend), unrounded; the tie adds the unrounded parts and rounds once.
    let carriedCost = D(0), carriedKg = D(0), spend = D(0), exactCost = D(0)
    const lines: Array<{ product: string; perUnit: string | null; perUnitKg: string | null; units: string; unit: string | null; unitWords: string | null; total: string; kg: string; why: string | null }> = []
    const remainder: Array<{ place: string; reason: string; cost: string; kg: string }> = []
    for (const s of shares) {
      billsCost = billsCost.plus(s.billsCost); billsKg = billsKg.plus(s.billsKg)
      carriedCost = carriedCost.plus(s.carriedCost ?? 0); carriedKg = carriedKg.plus(s.carriedKg ?? 0)
      const runSpend = D(s.spendCost ?? 0)
      spend = spend.plus(runSpend)
      const rest = D(s.billsCost).minus(s.carriedCost ?? 0)
      const frac = runSpend.gt(0) && rest.plus(runSpend).gt(0) ? rest.div(rest.plus(runSpend)) : D(1)
      for (const l of s.lines) {
        const billsPart = D(l.cost).times(frac)
        exactCost = exactCost.plus(billsPart)
        // A line's kg exact when the run carries it (shares.ts withExact), each figure rounded once as shown.
        const lkg = D(l.exactKg ?? l.kg)
        if (l.name == null) {
          leftCost = leftCost.plus(billsPart); leftKg = leftKg.plus(lkg)
          remainder.push({ place: s.placeName, reason: l.reason ?? '', cost: billsPart.toFixed(2), kg: lkg.toFixed(3) })
          continue
        }
        const units = D(l.keyQuantity ?? 0)
        const known = l.keyUnit != null && units.gt(0)
        // The same per-unit figures the product carries (lib/workspace/sql.ts, to 10 places), times units made.
        const perUnit = known ? billsPart.div(units).toDecimalPlaces(10) : null
        const perUnitKg = known ? lkg.div(units).toDecimalPlaces(10) : null
        const total = perUnit ? perUnit.times(units).toDecimalPlaces(2, Decimal.ROUND_HALF_UP) : billsPart.toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
        const xkg = perUnitKg ? perUnitKg.times(units) : lkg
        const tkg = xkg.toDecimalPlaces(3, Decimal.ROUND_HALF_UP)
        cost = cost.plus(total); kg = kg.plus(xkg)
        lines.push({
          product: l.name, perUnit: perUnit?.toFixed() ?? null, perUnitKg: perUnitKg?.toFixed() ?? null, units: units.toFixed(), unit: l.keyUnit, unitWords: unitWords(l.keyUnit), total: total.toFixed(2), kg: tkg.toFixed(3),
          why: known ? null : `the records give no unit for the ${units.toNumber().toLocaleString('en-US')} made: its share is carried whole, not per unit`,
        })
      }
    }
    // Carbon ties when the exact parts, added and rounded once, give the records' figure (parts shown may be a gram off).
    const tied = carriedCost.plus(exactCost).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).eq(billsCost.toDecimalPlaces(2))
      && carriedKg.plus(kg).plus(leftKg).toDecimalPlaces(3, Decimal.ROUND_HALF_UP).eq(billsKg.toDecimalPlaces(3))
    return {
      by: 'units made' as const, year: shares[0].year,
      records: billsCost.toFixed(2), allocated: cost.toFixed(2), notAllocated: leftCost.toFixed(2),
      kg: { records: billsKg.toFixed(3), allocated: kg.toFixed(3), notAllocated: leftKg.toFixed(3) },
      carried: carriedCost.gt(0) || carriedKg.gt(0) ? { cost: carriedCost.toFixed(2), kg: carriedKg.toFixed(3) } : null,
      overhead: spend.gt(0) ? spend.toFixed(2) : null,
      lines, remainder, tied,
    }
  }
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
  // A tariff or supplier what-if needs no production figure; a volume what-if scales from the site's units a year (no
  // bill states it): the record's production level, or, when it states none, what the site's jobs say it made that
  // year (ws.site.made, the same figure the products' shares divide by), when that is one figure: one product, or
  // products counted in one unit.
  const level = D(rec.plant.productionLevel.value ?? 0)
  const madeRows = ws.site.made ?? []
  const madeNames = [...new Set(madeRows.map((m) => m.name))]
  const madeUnits = [...new Set(madeRows.map((m) => m.unit ?? ''))]
  const fromMade = level.lte(0) && madeRows.length > 0 && (madeNames.length === 1 || (madeUnits.length === 1 && madeUnits[0] !== ''))
  const units0 = fromMade ? madeRows.reduce((a, m) => a.plus(D(m.quantity)), D(0)) : level
  const unit0 = madeUnits.length === 1 && madeUnits[0] !== '' ? `in ${madeUnits[0]}` : 'unit not given'
  // A cost per unit only when the unit is known, as the products divide (a count with no unit scales, but is no unit).
  const perUnitShown = !fromMade || unit0 !== 'unit not given'
  const units0Words = fromMade
    ? `the ${grouped(units0)} made in ${madeRows[0].year} (${madeNames.length === 1 ? `${madeNames[0]}, ` : ''}${unit0}), from the site's production records`
    : `the record's production level of ${grouped(units0)}`
  if (change.unitsPerYear != null && units0.lte(0)) {
    throw new WorkspaceError(madeRows.length
      ? `the site's production records count its ${madeNames.length} products in ${madeUnits.includes('') ? 'no unit or ' : ''}different units, so one figure for units a year cannot scale them`
      : "nothing on the site's records says how many units it makes a year (a production log, or the record's production level), so a volume what-if has nothing to scale from")
  }
  const units1 = num(change.unitsPerYear, 'units a year') ?? units0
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
      units: units.toFixed(0), kwh: kwh.toFixed(0), mmbtu: mmbtu.toFixed(0), cost: cost.toFixed(2), perUnit: units.gt(0) && perUnitShown ? cost.div(units).toFixed(4) : null,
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
  if (!units1.eq(units0)) changes.push(`${grouped(units1)} units a year (${units0Words}): energy scales with units at the year's energy per unit and fees stay; one year of records cannot split base load from production`)
  if (fValue) changes.push(`market-based scope 2 at the supplier's ${fValue} kg/kWh (${fSource}); location-based stays the grid's`)
  return { question: 'What if we change a tariff, the volume or the electricity supplier?', changes, before, after }
}

/** Peers: plants of the same industry code in the ITAC workbook, their energy cost as a share of sales (median). */
export function peersFrom(rows: Array<{ naics: unknown; sales: unknown; costs: number[] }>, naics: unknown, file: string): Peers {
  const shares = rows.filter((r) => r.naics === naics && Number(r.sales) > 0).map((r) => r.costs.reduce((a, c) => a + (Number(c) || 0), 0) / Number(r.sales) * 100).filter((x) => x > 0).sort((a, b) => a - b)
  const mid = shares.length ? (shares.length % 2 ? shares[(shares.length - 1) / 2] : (shares[shares.length / 2 - 1] + shares[shares.length / 2]) / 2) : null
  return { naics: naics as number, plants: shares.length, energyShareOfSalesMedian: mid == null ? null : mid.toFixed(2), source: `DOE ITAC database (${file}), plants with the same NAICS code` }
}
