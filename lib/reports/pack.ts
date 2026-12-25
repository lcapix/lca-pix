/**
 * The retailer and CDP pack (Stage 6, finish-line answer 3; REP-2, TR-10's CDP part, TR-9): what a plant hands a
 * customer who asked for its carbon. One calendar year (the period bar's, PER-1), from the site's posted bills.
 *  - The company's scope 1 and scope 2 in t CO2e, each built from lines a person can follow: a fuel or the grid's
 *    electricity, its quantity, the factor the emission run applied and its source, and the bills and file rows behind
 *    it. The lines must add up to the site's own figure; a pack whose lines do not is refused, not shown.
 *  - Projects as t CO2e avoided a year: Plan's accepted cuts (approved, under way or done), each with how its carbon
 *    was worked out, as a retailer's supplier programme asks (Walmart's Project Gigaton counts avoided emissions).
 *  - The figures a CDP supply-chain request asks a supplier for, named plainly (no question numbers: CDP publishes its
 *    questionnaire only as downloads, not read here), and the customer allocations, once products and volumes exist.
 *  - Scope 3 by category, each counted or left out with its reason (TR-9).
 * Nothing here computes carbon: every figure is the emission run's, grouped and traced (lib/reports/trace.ts).
 */
import Decimal from 'decimal.js'
import { GWP_AR6 } from '@/lib/carbon/factors'
import { regionWords } from '@/lib/carbon/grid-regions'
import { EGRID_2023 } from '@/lib/carbon/factors'
import { siteAnswer, siteFuels } from '@/lib/workspace/site'
import { siteEnergyPerUnit } from '@/lib/workspace/reports'
import { KWH_PER_MMBTU } from '@/lib/workspace/library'
import { planOptions, type PlanOption } from '@/lib/workspace/plan'
import type { Workspace } from '@/lib/workspace/types'
import { wholeOf } from '@/lib/workspace/products'
import { oneUnit } from '@/lib/ui/format'
import type { MarketPart, TraceRow, YearTrace } from './trace'
import { scope3Rows, scope3Summary, type Scope3Row } from './scope3'
import { activityWords } from './words'

const D = (x: Decimal.Value) => new Decimal(x)
const T = (kg: Decimal.Value) => D(kg).div(1000).toFixed(3)
/** A figure as words show it: the integer part grouped by thousands, the decimals as they are ("1500.373" to "1,500.373"). */
const grouped = (x: string) => x.replace(/^(-?\d+)/, (n) => Number(n).toLocaleString('en-US'))
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
/** A note without its "not counted:" lead, for beside a value that already says "not counted". */
const bare = (note: string | null) => (note ? note.replace(/^not counted(?: \([^)]*\))?:\s*/, '') : null)

/** One line of a figure: quantity x factor = kg, and where it came from. */
/** CO2e for every line but the residual mix, which Green-e publishes for CO2 only. */
export type Gas = 'CO2e' | 'CO2'
export interface PackLine { what: string; quantity: string; unit: string; kgPerUnit: string | null; t: string; gas: Gas; source: string; from: string }
export interface PackFigure {
  id: 'scope1' | 'scope2Location' | 'scope2Market'
  label: string
  counted: boolean
  /** Tonnes to three places, the exact kg rounded once; null when not counted (never a silent zero, TR-2). */
  t: string | null
  /** The exact kg behind t (its lines' exact kg added, unrounded), for totals that round once. */
  kg: string | null
  gas: Gas
  /** Why it is not counted, or what is left out of it. */
  note: string | null
  lines: PackLine[]
}
export interface PackProject { id: string; number: number | null; name: string; nameSource: string | null; status: string; area: string; tPerYear: string; how: string; cost: string | null; source: string }
export interface PackCheck { verdict: 'passes' | 'warns' | 'fails'; said: string }

const lineOf = (r: TraceRow): PackLine => ({
  what: activityWords(r.activity), quantity: r.quantity, unit: r.unit,
  kgPerUnit: r.kgPerUnit, t: T(r.exactKg), gas: 'CO2e', source: r.source,
  from: r.activity.startsWith('refrigerant ') ? `${plural(r.lines, 'service visit')}: ${r.rows}` : `${plural(r.bills, 'bill')}: ${r.rows}`,
})

/** Plan's accepted cuts: those a person approved, started or finished. */
export function acceptedProjects(ws: Workspace): PlanOption[] {
  return planOptions(ws).filter((o) => o.status === 'approved' || o.status === 'in_progress' || o.status === 'completed')
}

const STATUS: Record<string, string> = { approved: 'approved', in_progress: 'under way', completed: 'done', candidate: 'proposed', cancelled: 'cancelled' }

export function packAnswer(ws: Workspace, trace: YearTrace | null) {
  const question = 'What can we hand a customer who asked for our carbon?'
  const site = siteAnswer(ws)
  if (!site || !trace || !ws.site.emissions) {
    return { question, ready: false, empty: "The pack is made from the site's utility bills: drop them (a log of bills, or each bill) on Records and post them." }
  }
  const year = trace.year
  // The site's figures at the inventory's own precision (kg to three places), and each scope's status (TR-2).
  const em = { ...ws.site.emissions!, status: site.emissions.status }
  const checks: PackCheck[] = []
  // The site's one verdict (CHK-1): a fail holds the pack (the same bill twice, or electricity with no grid region);
  // a warning goes on the pack with it (days no bill covers, the US average grid).
  for (const f of site.check.findings) if (f.verdict !== 'passes') checks.push({ verdict: f.verdict, said: f.said })

  // Kg typed on a bill line as it is (no factor) is part of its scope's figure: it is a line of its own.
  const entered = (scope: 1 | 2): TraceRow[] => {
    const kg = scope === 1 ? trace.entered.scope1Kg : trace.entered.scope2Kg
    return D(kg).isZero() ? [] : [{ scope, category: null, activity: 'carbon entered on bills', quantity: kg, unit: 'kg CO2e', kg, exactKg: kg, kgPerUnit: '1', source: 'as entered on the bill lines', region: null, bills: 0, lines: 0, rows: 'bill lines with their carbon typed in' }]
  }
  const of = (scope: 1 | 2) => [...trace.rows.filter((r) => r.scope === scope), ...entered(scope)]
  const sum = (rs: Array<{ kg: string }>) => rs.reduce((a, r) => a.plus(r.kg), D(0))
  const exact = (rs: TraceRow[]) => rs.reduce((a, r) => a.plus(r.exactKg), D(0))
  const figure = (id: PackFigure['id'], label: string, status: { counted: boolean; note: string | null }, siteKg: string, rows: TraceRow[] | null): PackFigure => {
    const lines = rows ? rows.map(lineOf) : []
    // Every figure traces to its rows: the lines add up to the site's own figure, to the gram (three places of kg).
    if (rows && status.counted && !sum(rows).toDecimalPlaces(3).eq(D(siteKg).toDecimalPlaces(3))) {
      checks.push({ verdict: 'fails', said: `${label}: the bills' lines add up to ${T(sum(rows))} t but the site's figure is ${T(siteKg)} t, so the figure cannot be traced to its rows` })
    }
    // Shown: the lines' exact kg added, rounded once (the rule on every screen); the tie above is on the posted grams.
    const kg = rows && rows.length ? exact(rows).toFixed() : D(siteKg).toFixed()
    return { id, label, counted: status.counted, t: status.counted ? T(kg) : null, kg: status.counted ? kg : null, gas: 'CO2e' as Gas, note: status.note, lines }
  }
  const s = em.status
  const scope1 = figure('scope1', trace.rows.some((r) => r.activity.startsWith('refrigerant ')) ? 'Scope 1: fuels burned on site and refrigerant lost' : 'Scope 1: fuels burned on site', s.scope1, em.scope1Kg, of(1))
  const scope2Location = figure('scope2Location', "Scope 2, location-based: electricity at the grid's average", s.scope2Location, em.scope2LocationKg, of(2))
  // Market-based: the inventory's own parts (certificates and contracts, then the residual mix or its flagged stand-in).
  // With no certificates and no supplier rate, the Scope 2 Guidance's hierarchy falls back to the residual mix, which
  // Green-e publishes for CO2 only (no CH4 or N2O): said in plain words, and the figure is t CO2 when that is all of it.
  const residual = (p: MarketPart) => p.basis === 'residual mix'
  const marketLines: PackLine[] = trace.market.parts.map((p) => ({ what: residual(p) ? 'Electricity, at the residual mix' : `Electricity, ${p.basis}`, quantity: p.kwh, unit: 'kWh', kgPerUnit: p.kgPerKwh, t: T(p.kg), gas: residual(p) ? 'CO2' : 'CO2e', source: p.source, from: scope2Location.lines[0]?.from ?? 'the electricity bills' }))
  const rest = trace.market.parts.find(residual)
  const restSaid = rest ? [
    `${trace.market.parts.length > 1 ? `The ${Number(rest.kwh).toLocaleString('en-US', { maximumFractionDigits: 3 })} kWh no certificate covers has no supplier rate on record either` : 'No certificates or supplier rate on record'}, so the residual mix applies (${rest.source.match(/^Green-e \d{4}/)?.[0] ?? rest.source}, ${EGRID_2023.find((r) => r.region === rest.region)?.name ?? rest.region ?? 'the grid region'}).`,
    `${trace.market.parts.length > 1 ? 'That part is ' : ''}CO2 only: Green-e publishes no CH4 or N2O residual rates.`,
  ].join(' ') : null
  const marketGas: Gas = marketLines.length && marketLines.every((l) => l.gas === 'CO2') ? 'CO2' : 'CO2e'
  const scope2Market: PackFigure = { id: 'scope2Market', label: 'Scope 2, market-based: electricity at what was bought', counted: s.scope2Market.counted, t: s.scope2Market.counted ? T(em.scope2MarketKg) : null, kg: s.scope2Market.counted ? D(em.scope2MarketKg).toFixed() : null, gas: marketGas, note: [s.scope2Market.note, restSaid, ...trace.market.flags].filter(Boolean).join(' ') || null, lines: marketLines }
  if (scope2Market.counted && !sum(trace.market.parts).toDecimalPlaces(3).eq(D(em.scope2MarketKg).toDecimalPlaces(3))) {
    checks.push({ verdict: 'fails', said: `Scope 2, market-based: its parts add up to ${T(sum(trace.market.parts))} t but the site's figure is ${T(em.scope2MarketKg)} t` })
  }
  const totalKg = scope1.counted || scope2Location.counted ? D(scope1.kg ?? 0).plus(scope2Location.kg ?? 0).toFixed() : null
  const total = totalKg == null ? null : T(totalKg)
  const totalSaid = [scope1, scope2Location].filter((f) => !f.counted).map((f) => f.label.split(':')[0].toLowerCase()).join(' and ')

  // Projects: Plan's accepted cuts (Stage 5's change mechanism), each by ITAC's own wording for its ARC code, t CO2e
  // avoided a year as Plan counts it (each line's units x the factor the emission run picks). A cut that saves only
  // money (R1 personnel changes, R6 one-time revenue or avoided cost) avoids no tonnes: not counted, said so.
  const accepted = acceptedProjects(ws)
  const avoids = (o: PlanOption) => o.lines.some((l) => l.kg != null && !D(l.kg).isZero())
  const counted = accepted.filter(avoids), moneyOnly = accepted.filter((o) => !avoids(o))
  const qty = (q: string) => Number(D(q).abs().toFixed()).toLocaleString('en-US', { maximumFractionDigits: 3 })
  const projects: PackProject[] = counted.map((o) => {
    const parts = o.lines.filter((l) => l.kg != null && l.quantity != null).map((l) => `${qty(l.quantity!)} ${l.unit} a year ${D(l.quantity!).lt(0) ? 'more' : 'less'} ${l.words}`)
    return {
      id: o.id, number: o.number, name: o.name, nameSource: o.nameSource, status: STATUS[o.status] ?? o.status, area: 'energy',
      tPerYear: T(o.avoidsKgPerYear), how: `${parts.join(' and ')}, at the site's own factors`,
      cost: o.cost, source: o.row ?? o.source,
    }
  })
  const avoided = counted.reduce((a, o) => a.plus(o.avoidsKgPerYear), D(0))
  const moneySaid = moneyOnly.length
    ? `${plural(moneyOnly.length, 'accepted cut')} save${moneyOnly.length === 1 ? 's' : ''} money, not energy (${[...new Set(moneyOnly.flatMap((o) => o.lines.map((l) => l.words)))].join(', ')}), so ${moneyOnly.length === 1 ? 'it avoids' : 'they avoid'} no tonnes and ${moneyOnly.length === 1 ? 'is' : 'are'} not counted`
    : null
  const open = planOptions(ws).filter((o) => o.status === 'candidate')

  // Scope 3 by category (TR-9).
  const energy = trace.rows.filter((r) => (r.scope === 1 || r.scope === 2) && !r.activity.startsWith('refrigerant ')).map((r) => ({ what: activityWords(r.activity).toLowerCase(), quantity: r.quantity, unit: r.unit }))
  const scope3: Scope3Row[] = scope3Rows({
    period: String(year),
    category1: { kg: trace.scope3.category1Kg, fromItemsKg: trace.scope3.fromItemsKg, spendKg: trace.scope3.spendKg, receivedKg: trace.scope3.receivedKg },
    category5Kg: trace.scope3.category5Kg, activity: trace.scope3.activity,
    purchaseBills: trace.purchases.bills, wasteManifests: ws.site.records?.wasteManifests ?? 0,
    energy, uncounted: trace.uncounted,
    products: {
      withParts: ws.products.filter((p) => Object.values(p.versions[p.versions.length - 1]?.model.items ?? {}).some((i) => ['material', 'part', 'packaging', 'consumable'].includes(i.category))).map((p) => p.name),
      booksMaterials: ws.site.booksYear?.year === year && Number(ws.site.booksYear.groups.materials) > 0 ? ws.site.booksYear.groups.materials : null,
      booksFile: ws.site.booksYear ? `${ws.site.booksYear.files.join(', ')}${ws.site.booksYear.simulated ? ' (simulated)' : ''}` : null,
    },
  })
  const s3 = scope3Summary(scope3)

  const siteName = ws.facility?.name ?? site.plant.id
  const region = ws.site.region ?? ws.facility?.region ?? null
  // The location-based rows' factors, then the market-based parts' own (the residual mix, certificates).
  const sources = [...new Set([...trace.rows.filter((r) => r.scope <= 2).map((r) => r.source), ...(scope2Market.counted ? trace.market.parts.filter((x) => x.source).map((x) => x.source) : [])])]
  const verdict: PackCheck['verdict'] = checks.some((c) => c.verdict === 'fails') ? 'fails' : checks.length ? 'warns' : 'passes'
  // R4: the year's energy by carrier, as Site gives it (kWh and MMBtu from the bills, MWh at 293.07 kWh per MMBtu).
  const fuelsBurned = siteFuels(ws)
  const kwh = D(ws.site.record?.streams.find((x) => x.code === 'EC')?.usage ?? 0)
  const energyByCarrier = {
    rows: [
      ...(kwh.gt(0) ? [{ carrier: 'Electricity', quantity: kwh.toFixed(), unit: 'kWh', mwh: site.energy.electricityMWh }] : []),
      ...fuelsBurned.map((x) => ({ carrier: x.name.charAt(0).toUpperCase() + x.name.slice(1), quantity: x.mmbtu.toFixed(3), unit: 'MMBtu', mwh: x.mmbtu.times(KWH_PER_MMBTU).div(1000).toFixed(1) })),
    ],
    totalMWh: site.energy.totalMWh,
    renewable: site.energy.renewable,
  }
  // Intensity: scope 1 and 2 (location) over the units made in the year, when the production records count them in one
  // unit; else said why not.
  const made = (ws.site.made ?? []).filter((m) => m.year === year)
  const units = made.reduce((a, m) => a.plus(m.quantity), D(0))
  const oneWord = new Set(made.map((m) => m.unit ?? '')).size === 1
  const s12 = D(scope1.kg ?? 0).plus(scope2Location.kg ?? 0)
  const intensity = made.length && oneWord && units.gt(0) && (scope1.counted || scope2Location.counted)
    ? { kgPerUnit: s12.div(units).toFixed(3), units: units.toFixed(), unit: made[0].unit ?? 'units', said: `scope 1 and scope 2 location-based over the ${grouped(units.toFixed())} ${made[0].unit ?? 'units'} made in ${year} (${made.map((m) => `${m.name} ${grouped(m.quantity)}`).join(', ')}), as the production records count them` }
    : { kgPerUnit: null, units: null, unit: null, said: made.length ? `not given: the production records for ${year} count units in different units (${[...new Set(made.map((m) => m.unit ?? 'no unit'))].join(', ')})` : `not given: no production records for ${year}` }
  // Water and waste, when the records hold them.
  const water = (ws.site.charges ?? []).filter((c) => c.service === 'water' && c.quantity != null)
  const waterSaid = water.length ? water.map((c) => `${grouped(D(c.quantity!).toFixed())} ${c.unit ?? ''} (${c.label}, ${plural(c.bills, 'bill')})`).join('; ') : `none in the records: no water bills for ${year}`
  const manifests = ws.site.records?.wasteManifests ?? 0
  const wasteSaid = manifests ? `${plural(manifests, 'waste manifest')} shipped in ${year} (scope 3, category 5)` : `none in the records: no waste manifests for ${year}`
  return {
    question,
    ready: verdict !== 'fails' && (scope1.counted || scope2Location.counted),
    verdict,
    checks,
    company: ws.company.name,
    site: siteName,
    year,
    period: { from: `${year}-01-01`, to: `${year}-12-31`, said: `the calendar year ${year}, each bill counted by the days of its service period in the year` },
    scopes: [scope1, scope2Location, scope2Market],
    energy: energyByCarrier,
    intensity,
    water: waterSaid,
    waste: wasteSaid,
    retailer: {
      about: "What a retailer's supplier programme asks for (Walmart's Project Gigaton, Lowe's): the company's scope 1 and 2, and its projects as tonnes CO2e avoided a year.",
      scope1And2: { t: total, said: total ? `scope 1 and scope 2 location-based, ${year}${totalSaid ? `; ${totalSaid} not counted` : ''}` : `not counted: ${totalSaid}` },
      projects,
      // Never a silent zero (TR-2): with no accepted project there is no figure, only what to do.
      avoidedTPerYear: projects.length ? T(avoided) : null,
      avoidedSaid: [
        projects.length
          ? `${plural(projects.length, 'accepted cut')} on Plan, ${T(avoided)} t CO2e avoided a year, each counted alone as the assessment estimates it`
          : `none reported: no reduction project is approved yet${open.length ? ` (${plural(open.length, 'cut')} proposed, not approved)` : ''}`,
        moneySaid,
      ].filter(Boolean).join('; '),
    },
    cdp: {
      about: 'The figures a CDP supply-chain request asks a supplier for, named as the GHG Protocol names them.',
      figures: [
        { name: 'Reporting year', value: `1 January to 31 December ${year}` },
        // R4: the consolidation approach CDP asks for, said plainly (one plant, under the company's operational control).
        { name: 'Boundary', value: `${siteName}, by operational control (GHG Protocol Corporate Standard, chapter 3): the plant whose utility bills are in the records${ws.site.itac ? ` (its assessment ${site.plant.id} in the US Department of Energy's Industrial Training and Assessment Centers (ITAC) database)` : ''}${region ? `, on the ${regionWords(region)} grid` : ''}` },
        { name: 'Gross scope 1 emissions', value: scope1.t ? `${grouped(scope1.t)} metric tons CO2e` : 'not counted', why: bare(scope1.note) },
        { name: 'Gross scope 2 emissions, location-based', value: scope2Location.t ? `${grouped(scope2Location.t)} metric tons CO2e` : 'not counted', why: bare(scope2Location.note) },
        { name: 'Gross scope 2 emissions, market-based', value: scope2Market.t ? `${grouped(scope2Market.t)} metric tons ${scope2Market.gas}` : 'not counted', why: bare(scope2Market.note) },
        { name: 'Scope 3', value: s3.said },
        { name: 'Energy consumption', value: `${grouped(energyByCarrier.totalMWh)} MWh: ${energyByCarrier.rows.map((r) => `${r.carrier.toLowerCase()} ${grouped(r.mwh)} MWh`).join(', ')}; renewable ${energyByCarrier.renewable}` },
        { name: 'Emissions intensity', value: intensity.kgPerUnit ? `${grouped(intensity.kgPerUnit)} kg CO2e per ${oneUnit(intensity.unit!)}` : 'not given', why: intensity.said },
        { name: 'Water withdrawal', value: water.length ? waterSaid : 'not given', why: water.length ? 'from the water bills' : waterSaid },
        { name: 'Waste', value: manifests ? wasteSaid : 'not given', why: manifests ? null : wasteSaid },
        { name: 'Standard and method', value: "GHG Protocol Corporate Standard; scope 2 both ways, as its Scope 2 Guidance asks; activity from the bills times published factors" },
        { name: 'Gases and warming potentials', value: `CO2, CH4 and N2O; ${GWP_AR6.source}${rest && scope2Market.counted ? '. Market-based scope 2 at the residual mix is CO2 only' : ''}` },
        { name: 'Emission factor sources', value: sources.join('; ') || 'none yet' },
        { name: 'Verification', value: 'not verified by a third party' },
      ],
      allocations: customerAllocations(ws, site, totalKg),
    },
    scope3,
    scope3Summary: s3,
  }
}

/**
 * Customer allocations (TR-10): each customer's share of the site's emissions, by what it bought: its units of each
 * product times the product's kg CO2e per unit, read from the site's shares run (Stage 4's run lines). With no product
 * made at the site, or a product whose unit the records do not give, or no sales by customer, it says which is missing
 * (no file in the records gives sales by customer yet).
 */
export function customerAllocations(ws: Workspace, site: ReturnType<typeof siteAnswer>, siteKg: string | null = null): { rows: Array<{ customer: string; t: string; how: string }>; basis: string[]; needs: string[] } {
  const lines = (site?.reconciliation?.lines ?? []) as Array<{ product: string; perUnitKg: string | null; units: string; unit: string | null; unitWords: string | null; kg: string; why: string | null }>
  const needs: string[] = []
  if (!lines.length) needs.push("products made at the site, with their share of the site's energy (drop a production log on Records)")
  for (const l of lines.filter((x) => x.perUnitKg == null)) {
    needs.push(`the unit ${l.product} is counted in: the records give no unit for the ${Number(l.units).toLocaleString('en-US')} made, so its carbon cannot be split by what each customer bought`)
  }
  needs.push('what each customer bought in the year (a sales export: customer, product and quantity)')
  // What each customer's figure would be, per product (so the allocation is one multiplication away). R4: the product's
  // scope 1 and 2 per unit is what its steps carry of the site's energy plus its share of the bills no step carries;
  // the share alone (the run's line) left out every kWh a step carries, and allocated less than the site emits.
  const basis: string[] = []
  let made = D(0), allocatedKg = D(0), all = true
  for (const l of lines.filter((x) => x.perUnitKg != null)) {
    const own = siteEnergyPerUnit(ws, l.product)
    if (!own) { all = false; continue }
    const per = D(own.kg), unit = oneUnit(l.unitWords ?? l.unit)
    made = made.plus(l.units); allocatedKg = allocatedKg.plus(per.times(l.units))
    basis.push(`each customer's scope 1 and 2 carbon from ${l.product} = what it bought x ${per.toDecimalPlaces(6).toFixed(6)} kg CO2e per ${unit}: ${D(own.steps).gt(0) ? `${D(own.steps).toDecimalPlaces(6).toFixed(6)} kg its steps carry of the site's energy${own.simulated ? " (from step quantities that are SIMULATED, not records, so the split between the steps and the share is too; the two add to the same total)" : ''}, and ` : ''}${D(own.share).toDecimalPlaces(6).toFixed(6)} kg its share of the bills no step carries (the ${grouped(T(l.kg))} t of them over the ${Number(l.units).toLocaleString('en-US')} made)${wholePer(ws, l.product, per)}`)
  }
  // The check a customer can make: the products' figures times units made give back the site's scope 1 and 2.
  if (basis.length && all && siteKg != null) {
    const gap = D(siteKg).minus(allocatedKg)
    basis.push(`check: these per-unit figures times the ${grouped(made.toFixed())} made add to ${grouped(T(allocatedKg.toFixed()))} t CO2e; the site's scope 1 and location-based scope 2 are ${grouped(T(siteKg))} t${gap.abs().lt(1) ? ', so they tie' : `, ${grouped(T(gap.toFixed()))} t not carried by these products (a step's energy the bills do not meter, or a place's bills no product shares)`}`)
  }
  return { rows: [], basis, needs }
}

/**
 * F3 (2026-12-10 walkthrough): the per-unit figure here is the site's scope 1 and 2 only; Products shows the product's
 * whole cradle-to-gate figure, its parts and their transport included. Name the other beside it, so a reader of both
 * sees one product with two scopes, not two answers.
 */
function wholePer(ws: Workspace, name: string, scope12: Decimal): string {
  const p = ws.products.find((x) => x.name === name)
  const w = p ? wholeOf(ws, p) : null
  if (!w?.perOneKg) return ''
  const bought = D(w.perOneKg).minus(scope12)
  // Nothing bought (every kg is the site's own): the two figures are one, and there is nothing to name.
  if (bought.abs().lt('0.0000005')) return ''
  return `; its whole footprint on Products is ${D(w.perOneKg).toDecimalPlaces(6).toFixed(6)} kg CO2e a piece, of which ${bought.toDecimalPlaces(6).toFixed(6)} kg is its parts and their transport (the customer's supplier's scope 3, not in this allocation)`
}

export type Pack = ReturnType<typeof packAnswer>
/** A pack with figures (the site has bills): what the files are made from. */
export type PackReady = Exclude<Pack, { empty: string }>
