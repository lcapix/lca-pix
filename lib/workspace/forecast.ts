/**
 * Forecast (Stage 5, answer 5): "What will the coming years cost and emit?" From the bills, for every company (books
 * kept here or elsewhere), starting at the current calendar year (PER-3, D-5). The rule (S2, 2026-12-24; it
 * was the average of every year's bills until then, which missed by more on 3,451 real meters): each calendar month is
 * last year's same month, its daily average times the month's days in the forecast year. Last year is the latest year
 * whose bills cover half of that month (lastYearOf, lib/forecast/range.ts). A month no bill covers is missing,
 * never filled; carbon at today's factors (the emission run's own pick). A bill that covers a year (an assessment's
 * record) has no months: the forecast gives that year, never months spread from it.
 *
 * Cuts are one change mechanism (lib/forecast/changes.ts): a cut done after the bills comes off from its in-service date
 * (none given: the whole year); cuts accepted in the plan (approved, in progress) make the second line, by the same
 * rule. Later years move each carrier's dollars by EIA's Annual Energy Outlook 2026 cases (PRICE_OUTLOOK); quantities
 * and carbon stay at the rule's. Figures are exact until shown: each is rounded once, totals summed before rounding.
 */
import outlook from './aeo2026-industrial.json'
import { D, cutIn, cutYear, daysInMonth, daysInYear, monthShare, yearShare, type Exact, type FactorUse } from '@/lib/forecast/changes'
import { cutsOf } from '@/lib/forecast/cuts'
import { arcLabel } from '@/lib/forecast/itac-codes'
import type { Stream } from '@/lib/forecast/base'
import { lastYearOf } from '@/lib/forecast/range'
import { nextNow, pastForecasts } from '@/lib/forecast/view'
import type { ForecastProduction, PlanRow, ProductionProduct } from '@/lib/forecast/production'
import { isPiece } from '@/lib/model/engine'
import { carriedOf, type StepLoad } from '@/lib/plant/loads'
import Decimal from 'decimal.js'
import type { Workspace } from './types'
import { REST_KEY_WORDS, type RestKey } from './shares'

type Case = 'reference' | 'low' | 'high'
type Series = Record<string, number>
/**
 * Industrial price outlook (EIA AEO2026, Table 3; aeo2026-industrial.json keeps the source, the files and the rows):
 * real 2025 dollars per MMBtu by year for the reference case and the two oil-and-gas-supply cases (high supply gives
 * the low prices, low supply the high ones).
 */
export const PRICE_OUTLOOK = outlook as { source: string; files: Record<Case, string>; base: number } & Record<Case, { electricity: Series; gas: Series }>

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const SERVICE_WORDS: Record<string, string> = { electricity: 'electricity', naturalGas: 'natural gas', lpg: 'LPG', propane: 'propane', fuelOil2: '#2 fuel oil', steam: 'steam', heat: 'heat' }
const words = (s: string) => SERVICE_WORDS[s] ?? s
const fix = (x: Exact, dp: number) => x.toDecimalPlaces(dp).toFixed(dp)

/** An option's id on Plan (ITAC's own number on the plant's recommendations, else the initiative's). */
export function optionId(ws: Workspace, i: any): string {
  const plant = ws.site.itac?.plant.id ?? ws.company.plantId ?? null
  const ref = i.itac_ref ? String(i.itac_ref) : null
  const n = plant && ref?.startsWith(plant) && /^\d+$/.test(ref.slice(plant.length)) ? Number(ref.slice(plant.length)) : null
  return n != null ? `itac-${n}` : `i${i.initiative_id}`
}

interface Sums { kwh: Exact; mmbtu: Exact; cost: Exact; costElectricity: Exact; kg: Exact }
const zero = (): Sums => ({ kwh: D(0), mmbtu: D(0), cost: D(0), costElectricity: D(0), kg: D(0) })
const add = (a: Sums, b: Partial<Sums>, sign = 1): Sums => ({
  kwh: a.kwh.plus(D(b.kwh ?? 0).times(sign)), mmbtu: a.mmbtu.plus(D(b.mmbtu ?? 0).times(sign)), cost: a.cost.plus(D(b.cost ?? 0).times(sign)),
  costElectricity: a.costElectricity.plus(D(b.costElectricity ?? 0).times(sign)), kg: a.kg.plus(D(b.kg ?? 0).times(sign)),
})
const kgOf = (qty: Exact, f: FactorUse) => ('reason' in f ? D(0) : qty.times(f.kgPerUnit))
/** A stream's quantity in the forecast's columns: kWh, or MMBtu (a therm is 0.1 MMBtu by definition). */
const column = (s: Stream, qty: Exact): Partial<Sums> => (s.unit === 'kWh' ? { kwh: qty } : s.unit === 'MMBtu' ? { mmbtu: qty } : s.unit === 'therm' ? { mmbtu: qty.times('0.1') } : {})
const fromStream = (s: Stream, qty: Exact, amount: Exact): Partial<Sums> => ({ ...column(s, qty), cost: amount, costElectricity: s.service === 'electricity' ? amount : D(0), kg: kgOf(qty, s.factor) })
const fromCut = (x: ReturnType<typeof cutIn>): Partial<Sums> => ({ kwh: x.kwh, mmbtu: x.mmbtu, cost: x.saved, costElectricity: x.savedElectricity, kg: x.kg })

/** The plan's cuts with their status on Plan, split as the forecast takes them. */
export function forecastCuts(ws: Workspace, chosen: string[] = []) {
  const base = ws.forecast.base
  const last = base?.bills.to ?? null
  const all = cutsOf(ws).map((c) => { const id = optionId(ws, c.i); return { ...c, id, status: ws.plan.status[id] ?? c.status } })
  const done = all.filter((c) => c.status === 'completed')
  return {
    all,
    // A cut in service by the bills' last day is in them already; one done later (or with no date) comes off.
    inBills: done.filter((c) => c.inService && last && c.inService <= last),
    done: done.filter((c) => !(c.inService && last && c.inService <= last)),
    accepted: all.filter((c) => (c.status === 'approved' || c.status === 'in_progress' || chosen.includes(c.id)) && c.status !== 'completed' && c.status !== 'cancelled'),
  }
}

/** One forecast year by the rule: its months (null when a bill covers a year), what is missing, and the year's sums. */
export function forecastYear(ws: Workspace, year: number, take: ReturnType<typeof forecastCuts>['all'] = []) {
  const base = ws.forecast.base!
  const factors = base.factors.now
  const yearly = base.streams.some((s) => s.yearly)
  let total = zero()
  const missing = new Set<string>()
  // Each cut comes off exact, month by month by its days in service there; the year and each month are rounded once, as
  // shown (the rule on every screen: add the exact figures, round once).
  const parts = yearly ? [] : take.map((c) => MONTHS.map((_, i) => cutIn(c, monthShare(c, year, i + 1), factors)))
  const months = yearly ? null : MONTHS.map((label, i) => {
    const mm = String(i + 1).padStart(2, '0')
    const n = daysInMonth(year, i + 1)
    let sums = zero()
    const gaps: string[] = []
    const from: Array<{ stream: string; days: number; byYear: Record<string, number> }> = []
    for (const s of base.streams) {
      const m = s.months[mm]
      if (!m || !m.days) { gaps.push(words(s.service)); continue }
      const y = lastYearOf(m.years, i + 1)!, one = m.years[y]
      const k = D(n).div(one.days)
      sums = add(sums, fromStream(s, D(one.quantity).times(k), D(one.amount).times(k)))
      from.push({ stream: words(s.service), days: one.days, byYear: { [y]: one.days } })
    }
    for (const p of parts) sums = add(sums, fromCut(p[i]), -1)
    if (gaps.length) missing.add(label)
    total = add(total, sums)
    return { month: label, days: n, from, missing: gaps.length ? `no bill covers ${label} for ${gaps.join(', ')}` : null, sums }
  })
  if (yearly) {
    for (const s of base.streams) {
      const k = D(daysInYear(year)).div(s.days)
      total = add(total, fromStream(s, D(s.quantity).times(k), D(s.amount).times(k)))
    }
    for (const c of take) total = add(total, fromCut(cutIn(c, yearShare(c, year), factors)), -1)
  }
  return { months, missing: [...missing], total }
}

const clampYear = (y: number, t: Series) => { const ks = Object.keys(t).map(Number); return String(Math.min(Math.max(y, Math.min(...ks)), Math.max(...ks))) }
/** A carrier's price in a year over its reference price in the first forecast year, by the outlook case. */
const priceIndex = (kind: 'electricity' | 'gas', y: number, c: Case, first: number) => D(PRICE_OUTLOOK[c][kind][clampYear(y, PRICE_OUTLOOK[c][kind])]).div(PRICE_OUTLOOK.reference[kind][clampYear(first, PRICE_OUTLOOK.reference[kind])])
/** A year's dollars by the outlook: the first year as they are; later, electricity by its index and the rest by gas's. */
const pricedIn = (x: Sums, y: number, c: Case, first: number) => (y === first ? x.cost : x.costElectricity.times(priceIndex('electricity', y, c, first)).plus(x.cost.minus(x.costElectricity).times(priceIndex('gas', y, c, first))))

const shown = (x: Sums) => ({ kwh: fix(x.kwh, 2), mmbtu: fix(x.mmbtu, 3), cost: fix(x.cost, 2), kg: fix(x.kg, 3), carbonT: fix(x.kg.div(1000), 3) })

export function forecastAnswer(ws: Workspace, opts: { years?: number; chosen?: string[] } = {}) {
  const base = ws.forecast.base
  // R3: from production when the plant's steps carry its energy (doc 14); else from the bills, saying why when it could not.
  const mode = productionMode(ws)
  if (mode.use) return productionAnswer(ws, mode, opts)
  if (!base || !base.streams.length) return null
  const Y = base.year
  const years = opts.years ?? ws.forecast.years
  const cuts = forecastCuts(ws, opts.chosen ?? [])
  const withPlan = [...cuts.done, ...cuts.accepted]
  const one = forecastYear(ws, Y, cuts.done)
  const two = cuts.accepted.length ? forecastYear(ws, Y, withPlan) : null
  // Later years: the same rule for each year's days, then each carrier's dollars by the outlook case over year 1's
  // reference price (electricity, and gas with the rest); year 1 is the bills' own dollars, with no range.
  const priced = (x: Sums, y: number, c: Case) => pricedIn(x, y, c, Y)
  const rows = Array.from({ length: years }, (_, k) => {
    const y = Y + k
    const a = k === 0 ? one.total : forecastYear(ws, y, cuts.done).total
    const b = cuts.accepted.length ? (k === 0 ? two!.total : forecastYear(ws, y, withPlan).total) : null
    return {
      year: y, kwh: fix(a.kwh, 2), mmbtu: fix(a.mmbtu, 3),
      // The dollars by carrier before the outlook moves them (electricity, and the rest with gas), for the trace.
      dollars: { electricity: fix(a.costElectricity, 2), rest: fix(a.cost.minus(a.costElectricity), 2) },
      cost: { reference: fix(priced(a, y, 'reference'), 2), low: fix(priced(a, y, 'low'), 2), high: fix(priced(a, y, 'high'), 2) },
      kg: fix(a.kg, 3), carbonT: fix(a.kg.div(1000), 3),
      withPlan: b ? { cost: fix(priced(b, y, 'reference'), 2), kg: fix(b.kg, 3), carbonT: fix(b.kg.div(1000), 3) } : null,
    }
  })
  const factorText = (f: FactorUse, unit: string | null) => ('reason' in f ? `not counted: ${f.reason}` : `${D(f.kgPerUnit).toDecimalPlaces(6).toString()} kg CO2e a ${unit} (${f.source})`)
  // As Plan names it: ITAC's number and its own wording for the code (lib/forecast/itac-codes.ts).
  const named = (c: (typeof cuts.all)[number]) => {
    const ref = c.i.itac_ref ? String(c.i.itac_ref) : null
    if (!ref || !/^[A-Z]{2}\d{6}$/.test(ref)) return String(c.i.initiative_name)
    return `#${Number(ref.slice(-2))}${c.i.arc_code != null ? ` ${arcLabel(c.i.arc_code).words}` : ''}`
  }
  const yearlyBill = base.streams.find((s) => s.yearly)?.yearly
  return {
    question: 'What will the coming years cost and emit?',
    year: Y,
    rests: `From bills of ${base.bills.from} to ${base.bills.to}${base.bills.to && base.bills.to < base.asOf ? '; none since' : ''} (${base.bills.count} bill${base.bills.count === 1 ? '' : 's'}).`,
    rule: one.months
      ? `Each month is last year's same month: its daily average, times its days in ${Y}. Last year is the latest year with bills for at least half of that month. A month no bill covers is shown as missing, never filled. Carbon at today's factors.`
      : `A bill covers a whole year (${yearlyBill?.bill}, ${yearlyBill?.days} days, with no months), so ${Y} is that year's daily average times ${daysInYear(Y)} days, and the forecast has no months. Carbon at today's factors.`,
    months: one.months?.map((m, i) => ({
      month: m.month, days: m.days, missing: m.missing,
      from: m.from.map((f) => `${f.days} bill day${f.days === 1 ? '' : 's'} (${Object.entries(f.byYear).map(([yy, d]) => `${d} in ${yy}`).join(', ')})`).join('; '),
      ...shown(m.sums), withPlan: two?.months ? shown(two.months[i].sums) : null,
    })) ?? null,
    missing: one.missing,
    total: { ...shown(one.total), withPlan: two ? shown(two.total) : null },
    streams: base.streams.map((s) => ({ what: words(s.service), unit: s.unit, factor: factorText(s.factor, s.unit) })),
    cuts: {
      done: cuts.done.map((c) => ({ id: c.id, name: named(c), from: c.inService ?? `1 Jan ${Y} (no in-service date given)`, kg: fix(cutYear(c, Y, base.factors.now).kg, 3) })),
      accepted: cuts.accepted.map((c) => ({ id: c.id, name: named(c), from: c.inService ?? `1 Jan ${Y} (no in-service date given)`, kg: fix(cutYear(c, Y, base.factors.now).kg, 3), saves: fix(cutYear(c, Y, base.factors.now).saved, 2) })),
      inBills: cuts.inBills.map((c) => ({ id: c.id, name: named(c), from: c.inService })),
    },
    prices: `${Y} is the bills' own dollars. From ${Y + 1}, electricity and the rest each move by ${PRICE_OUTLOOK.source}, against its ${Y} reference price: EIA's low price is its High Oil and Gas Supply case, its high price the Low Oil and Gas Supply case. They are two price outlooks, not a range for the bill. Quantities and carbon stay at the rule's`,
    outlook: { base: PRICE_OUTLOOK.base, files: PRICE_OUTLOOK.files },
    rows,
    chosen: cuts.accepted.map((c) => c.id),
    committed: cuts.accepted.reduce((a, c) => a.plus(c.i.budget?.total ?? c.i.latest_revision?.total ?? 0), D(0)).toFixed(2),
    mode: 'bills' as const,
    // R3: why the forecast could not work from production, when the plant's steps carry energy.
    ...(mode.why ? { notFromProduction: mode.why } : {}),
    next: nextNow(ws, cuts.done), past: pastForecasts(ws),
  }
}

// ── R3: the forecast from production (doc 14) ─────────────────────────────────────────────────────────────────────
//
// Each year: the units planned of each product (a year with no plan is held at the reporting year's units made) times
// what one takes from its places (R2's drivers), figured once at the Library's price and factor, plus the base load:
// what the reporting year's bills held beyond what the steps carried (the standing load and what no driver explains),
// held at that each year (Shreya, 2026-12-08). Its dollars are the bills' own, its carbon its quantity at today's factor.
// Later years move each carrier's dollars by the outlook, as from the bills; rates, parts and other inputs stay at
// today's. Per piece: the product's own figures plus the base load over the year's units. The first year also comes
// month by month when the reporting year's bills are monthly (R3 months, below).

interface Carrier {
  service: string
  unit: string | null
  /** The base load a year; null with no bills (nothing beyond what the steps carry is known). */
  base: { quantity: Exact | null; cost: Exact; kg: Exact } | null
  factor: FactorUse | null
  src: ForecastProduction['carriers'][number] | null
}
type Mode = { use: false; why: string | null } | { use: true; P: ForecastProduction; billed: boolean; carriers: Carrier[] }

const sameUnit = (a: string | null, b: string | null) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase()
const sum = (xs: Array<Decimal.Value | null>) => xs.reduce<Exact>((a, x) => a.plus(D(x == null ? 0 : x.toString())), D(0))
const columnOf = (unit: string | null, qty: Exact): Partial<Sums> => (sameUnit(unit, 'kWh') ? { kwh: qty } : sameUnit(unit, 'MMBtu') ? { mmbtu: qty } : sameUnit(unit, 'therm') ? { mmbtu: qty.times('0.1') } : {})
/** A product's loads of one carrier, as the steps' figures take them. */
const loadsOf = (p: ProductionProduct, c: Pick<Carrier, 'service' | 'unit'>): StepLoad[] =>
  p.loads.filter((l) => l.service === c.service && sameUnit(l.unit, c.unit)).map((l) => ({ placeId: l.placeId, driverId: l.driverId, label: l.label, item: l.item, unit: l.unit, perOne: new Decimal(l.perOne), service: l.service }))
const unitsOf = (p: ProductionProduct, y: number): { units: Exact; plan: PlanRow | null } | null => {
  const plan = p.plans.find((x) => x.year === y)
  if (plan) return { units: D(plan.quantity), plan }
  return p.made != null ? { units: D(p.made), plan: null } : null
}

/** Whether the forecast works from production, and why not when the plant's steps carry energy but it cannot. */
export function productionMode(ws: Workspace): Mode {
  const P = ws.forecast.production, base = ws.forecast.base
  if (!P || !base) return { use: false, why: null }
  const carrying = P.products.filter((p) => p.own && p.loads.some((l) => l.service))
  if (!carrying.length) return { use: false, why: null }
  const R = P.year
  if (!base.streams.length) {
    // No bills at all: what the steps carry is all that is known.
    const services = new Map<string, string>()
    for (const p of carrying) for (const l of p.loads) if (l.service && !services.has(l.service)) services.set(l.service, l.unit)
    return { use: true, P, billed: false, carriers: [...services].map(([service, unit]) => ({ service, unit, base: null, factor: null, src: null })) }
  }
  if (R == null) return { use: false, why: 'the records give no year to read the units made from' }
  const daysIn = (s: Stream) => Object.values(s.months).reduce((a, m) => a + (m.byYear[String(R)] ?? 0), 0)
  const inR = base.streams.filter((s) => daysIn(s) > 0)
  if (!inR.length) return { use: false, why: `the bills have none for ${R}, the year the units made are read from` }
  for (const s of inR) if (daysIn(s) < daysInYear(R)) return { use: false, why: `${R}'s ${words(s.service)} bills cover ${daysIn(s)} of its ${daysInYear(R)} days, so what they hold beyond what the steps carry cannot be read for the year` }
  if (!P.carriers.length || !P.products.some((p) => p.made != null)) return { use: false, why: `${R} has no production records for the products, so its bills cannot be split into what production drives and what stays` }
  const carriers: Carrier[] = []
  for (const c of P.carriers) {
    if (c.mixedUnits) return { use: false, why: `${R}'s ${words(c.service)} bills are in more than one unit, so what the steps carry cannot be set against them` }
    const cost = D(c.metered.cost).minus(c.carried.cost)
    if (c.metered.quantity == null) {
      // Bills that give no quantity (charges only): all of them stay, at the reporting year's carbon.
      if (D(c.carried.quantity).gt(0)) return { use: false, why: `${R}'s ${words(c.service)} bills give no quantity, so what the steps carry of it cannot be set against them` }
      carriers.push({ service: c.service, unit: c.unit, base: { quantity: null, cost, kg: D(c.metered.kg) }, factor: null, src: c })
      continue
    }
    const qty = D(c.metered.quantity).minus(c.carried.quantity)
    if (qty.isNegative() || cost.isNegative()) return { use: false, why: `the steps carry more ${words(c.service)} in ${R} than its bills hold: check the drivers on the map` }
    const s = base.streams.find((x) => x.service === c.service && sameUnit(x.unit, c.unit))
    const factor: FactorUse = s?.factor ?? { reason: `no ${words(c.service)} bill in ${c.unit}` }
    carriers.push({ service: c.service, unit: c.unit, base: { quantity: qty, cost, kg: kgOf(qty, factor) }, factor, src: c })
  }
  return { use: true, P, billed: true, carriers }
}

/** One year from production: each carrier's steps (planned units x per one, figured once) plus its base load, less cuts. */
function productionYear(ws: Workspace, m: Extract<Mode, { use: true }>, y: number, take: ReturnType<typeof forecastCuts>['all']) {
  const made = m.P.products.map((p) => ({ p, u: unitsOf(p, y) }))
  const working = made.filter((x) => x.p.own && x.u)
  let total = zero()
  const carriers = m.carriers.map((c) => {
    const rows = carriedOf(working.map((x) => ({ name: x.p.name, units: new Decimal(x.u!.units.toString()), loads: loadsOf(x.p, c) })), m.P.grid, m.P.asOf)
    const steps = { quantity: sum(rows.map((r) => r.quantity)), cost: sum(rows.map((r) => r.cost)), kg: sum(rows.map((r) => r.kg)) }
    const qty = c.base?.quantity == null ? steps.quantity : steps.quantity.plus(c.base.quantity)
    const cost = steps.cost.plus(c.base?.cost ?? 0), kg = steps.kg.plus(c.base?.kg ?? 0)
    total = add(total, { ...columnOf(c.unit, qty), cost, costElectricity: c.service === 'electricity' ? cost : D(0), kg })
    return { c, steps, notCounted: [...new Set(rows.flatMap((r) => r.notCounted))] }
  })
  for (const cut of take) total = add(total, fromCut(cutIn(cut, yearShare(cut, y), ws.forecast.base!.factors.now)), -1)
  return { total, carriers, made }
}

// ── R3 months (doc 14, the amendment, Shreya 2026-12-08) ──────────────────────────────────────────────────────────
//
// When the reporting year's bills are monthly, the first forecast year comes month by month: each product's units for
// the year spread as the reporting year's production records spread them (each record over its own days; a record of
// the year's total, by the days in each month), times what one takes from its places; plus the base load as the bills
// give it, each month its bills less what that month's steps carried. Cuts come off by their days in service. The
// months add to the year. A bill that covers more than two months gives a year and no months: then none, and why.

/** A product's share of its year in each month: the reporting year's records, or the forecast year's days. */
function sharesOf(p: ProductionProduct, Y: number): Exact[] {
  const made = p.byMonth ? sum(p.byMonth) : D(0)
  if (p.byMonth && made.gt(0)) return p.byMonth.map((x) => D(x).div(made))
  return MONTHS.map((_, i) => D(daysInMonth(Y, i + 1)).div(daysInYear(Y)))
}

/** The base load in each month of the reporting year, per carrier: or why there are no months. */
function baseMonths(ws: Workspace, m: Extract<Mode, { use: true }>): { by: Map<string, Array<{ quantity: Exact; cost: Exact; kg: Exact }>> } | { why: string } {
  const base = ws.forecast.base!, R = m.P.year!
  // No bills: months from the steps alone, when production records give units by date (Odoo's orders do).
  if (!m.billed) return m.P.products.some((p) => p.own && p.shape === 'dates') ? { by: new Map() } : { why: 'there are no bills, and no production records give units by date' }
  const label = (i: number) => `${MONTHS[i]} ${R}`
  const by = new Map<string, Array<{ quantity: Exact; cost: Exact; kg: Exact }>>()
  const near = (a: Exact, b: Exact, tol: string) => a.minus(b).abs().lte(tol)
  for (const c of m.carriers) {
    if (!c.base) continue
    if (c.base.quantity == null || !c.unit) return { why: `${R}'s ${words(c.service)} bills give no quantity, so its months cannot be set against the steps` }
    const streams = base.streams.filter((s) => s.service === c.service && sameUnit(s.unit, c.unit))
    const yearly = streams.find((s) => s.yearly)?.yearly
    if (yearly) return { why: `${words(c.service)} bill ${yearly.bill} covers ${yearly.days} days, so the bills give ${R}'s year and not its months` }
    // What the bills read and cost in each month of the reporting year (each bill by its days there, as Site counts it).
    const metered = MONTHS.map((_, i) => {
      const k = String(i + 1).padStart(2, '0')
      return streams.reduce((a, s) => { const y = s.months[k]?.years[String(R)]; return y ? { quantity: a.quantity.plus(y.quantity), cost: a.cost.plus(y.amount) } : a }, { quantity: D(0), cost: D(0) })
    })
    // What the steps carried in each month: the units made that month times what one takes, as the year's are figured.
    const carried = MONTHS.map((_, i) => {
      const rows = carriedOf(m.P.products.filter((p) => p.own && p.byMonth).map((p) => ({ name: p.name, units: new Decimal(p.byMonth![i]), loads: loadsOf(p, c) })), m.P.grid, m.P.asOf)
      return { quantity: sum(rows.map((r) => r.quantity)), cost: sum(rows.map((r) => r.cost)) }
    })
    // The months must add to the year the base load is read from; else the months are not given (the year stands).
    const src = c.src!
    if (!near(sum(metered.map((x) => x.quantity)), D(src.metered.quantity!), '0.000001') || !near(sum(metered.map((x) => x.cost)), D(src.metered.cost), '0.000001'))
      return { why: `${R}'s ${words(c.service)} bills by month do not add to the year's, so the months are not given` }
    if (!near(sum(carried.map((x) => x.quantity)), D(src.carried.quantity), '0.000001') || !near(sum(carried.map((x) => x.cost)), D(src.carried.cost), '0.000001'))
      return { why: `what the steps carried of ${words(c.service)} month by month does not add to ${R}'s, so the months are not given` }
    const months = metered.map((x, i) => ({ quantity: x.quantity.minus(carried[i].quantity), cost: x.cost.minus(carried[i].cost) }))
    const short = months.findIndex((x) => x.quantity.isNegative() || x.cost.isNegative())
    if (short >= 0) return { why: `the steps carry more ${words(c.service)} in ${label(short)} than its bills hold, so the base load has no months (the year still stands)` }
    by.set(c.service, months.map((x) => ({ ...x, kg: kgOf(x.quantity, c.factor!) })))
  }
  return { by }
}

/** The first forecast year month by month from production (with take's cuts), or null with why. */
export function productionMonths(ws: Workspace, m: Extract<Mode, { use: true }>, Y: number, take: ReturnType<typeof forecastCuts>['all']) {
  const b = baseMonths(ws, m)
  if ('why' in b) return { months: null, why: b.why }
  const factors = ws.forecast.base!.factors.now
  const working = m.P.products.map((p) => ({ p, u: unitsOf(p, Y) })).filter((x) => x.p.own && x.u)
  const shares = new Map(working.map((x) => [x.p.id, sharesOf(x.p, Y)]))
  let total = zero()
  const months = MONTHS.map((label, i) => {
    let sums = zero()
    for (const c of m.carriers) {
      const rows = carriedOf(working.map((x) => ({ name: x.p.name, units: new Decimal(x.u!.units.times(shares.get(x.p.id)![i]).toString()), loads: loadsOf(x.p, c) })), m.P.grid, m.P.asOf)
      const bm = b.by.get(c.service)?.[i]
      const qty = sum(rows.map((r) => r.quantity)).plus(bm?.quantity ?? 0)
      const cost = sum(rows.map((r) => r.cost)).plus(bm?.cost ?? 0), kg = sum(rows.map((r) => r.kg)).plus(bm?.kg ?? 0)
      sums = add(sums, { ...columnOf(c.unit, qty), cost, costElectricity: c.service === 'electricity' ? cost : D(0), kg })
    }
    for (const cut of take) sums = add(sums, fromCut(cutIn(cut, monthShare(cut, Y, i + 1), factors)), -1)
    total = add(total, sums)
    return { month: label, days: daysInMonth(Y, i + 1), sums }
  })
  return { months, total, why: null }
}

const dp = (x: Exact, n: number) => x.toDecimalPlaces(n).toFixed(n)
const unitWord = (u: string) => (/^(piece|pieces|pc|pcs|ea|each|unit|units)$/i.test(u.trim()) ? 'piece' : u)

/** T1: what the test on real output and energy found (docs/testing/v2-sprint/T1.md). */
const PRODUCTION_TESTED = 'No range: this forecast has not been tested on a factory. On five city water plants, given the real output, a forecast from output was closer than last year\'s bills at the three drinking water plants (a typical miss of 3% to 7% a month, against 8% to 12%) and no closer at the two wastewater plants.'

function productionAnswer(ws: Workspace, mode: Extract<Mode, { use: true }>, opts: { years?: number; chosen?: string[] }) {
  const base = ws.forecast.base!
  const { P } = mode
  const Y = base.year, R = P.year
  const years = opts.years ?? ws.forecast.years
  const cuts = forecastCuts(ws, opts.chosen ?? [])
  const withPlan = [...cuts.done, ...cuts.accepted]
  const idx = (service: string, y: number) => (y === Y ? D(1) : priceIndex(service === 'electricity' ? 'electricity' : 'gas', y, 'reference', Y))
  const working = P.products.filter((p) => p.own)
  // What one of each product takes of each carrier at the Library's price: the part of its own cost the outlook moves.
  const perOne = new Map(working.map((p) => [p.id, new Map(mode.carriers.map((c) => [c.service, sum(carriedOf([{ name: p.name, units: new Decimal(1), loads: loadsOf(p, c) }], P.grid, P.asOf).map((r) => r.cost))]))]))
  const ratesPerOne = (p: ProductionProduct) => sum(p.rates.map((r) => r.costPerOne))
  // The base load is shared by units made, as the shares run shares it: only when they are counted in one unit.
  const unitsMade = [...P.products.map((p) => p.unit), ...P.others.map((o) => o.unit ?? 'no unit')]
  const oneUnit = unitsMade.every((u) => isPiece(u)) || new Set(unitsMade.map((u) => u.trim().toLowerCase())).size <= 1
  const hasBase = mode.carriers.some((c) => c.base)
  const others = sum(P.others.map((o) => o.quantity))
  // R5a: the base load is shared by the keys the product pages use (the site's rest keys: cost by machine hours, carbon
  // by kWh, unless a person chose units made), each year weighted by that year's units. A key no product has falls back
  // to units made, as the shares run does; units made needs every unit counted alike.
  const want: { cost: RestKey; carbon: RestKey } = (() => {
    const k = ws.products.find((p) => p.siteShare?.keys)?.siteShare?.keys
    return k ? { cost: k.cost.kind, carbon: k.carbon.kind } : { cost: 'made', carbon: 'made' }
  })()
  const keyOf = (p: ProductionProduct, k: RestKey) => D(k === 'machine_h' ? p.keyPerOne.machine_h : k === 'kWh' ? p.keyPerOne.kWh : 0)
  // F3 (2026-12-10 walkthrough): the overhead spend placed at the site's rest (R5a) is part of each product's cost on its
  // page, so the forecast shares it too, by the same cost key, held at the reporting year's accounts (it does not move
  // with volume or the energy outlook). Without it a piece read $33.70 here and $99.86 on Products.
  const overhead = (ws.site.shares ?? []).filter((r) => r.year === R).reduce((a, r) => a.plus(r.spendCost ?? 0), D(0))
  // Plan item 2: after the reporting year a place's machines cost what their plan says, never the year's actuals as well.
  // Its capacity rate is worked again with the year's machine depreciation and repairs taken out of its pool and the
  // plan's (Pub 946's depreciation for that year and the planned maintenance) put in, over the same practical capacity;
  // a product moves by its hours there per one made times the change in the rate. Machines at the site's rest move the
  // overhead the same way. The reporting year itself stays on its actuals.
  const machines = P.machines ?? []
  const after = (y: number) => R != null && y > R
  const planOf = (placeId: string | null, y: number) => {
    const m = machines.find((x) => x.placeId === placeId)
    const py = m && after(y) ? m.years.find((x) => x.year === y) : undefined
    return m && py ? { m, py, swap: D(py.depreciation).plus(py.maintenance).minus(m.actual.depreciation).minus(m.actual.repairs) } : null
  }
  const rateIn = (placeId: string, y: number): Exact | null => {
    const x = planOf(placeId, y)
    if (!x || !x.m.pool || !x.m.capacity || !x.m.rate || D(x.m.capacity).lte(0)) return null
    return D(x.m.pool).plus(x.swap).div(x.m.capacity).toDecimalPlaces(8, Decimal.ROUND_HALF_UP)
  }
  const machineMove = (p: ProductionProduct, y: number) => p.rates.reduce((a, r) => {
    if (!r.fromPool || !r.placeId || r.costPerOne == null) return a
    const to = rateIn(r.placeId, y), from = machines.find((x) => x.placeId === r.placeId)?.rate
    return to && from ? a.plus(D(r.perOne).times(to.minus(from))) : a
  }, D(0))
  const overheadIn = (y: number) => {
    const x = overhead.gt(0) ? planOf(null, y) : null
    return x ? Decimal.max(overhead.plus(x.swap), 0) : overhead
  }
  const yearOf = (y: number) => {
    const plain = productionYear(ws, mode, y, [])
    const all = sum(plain.made.filter((x) => x.u).map((x) => x.u!.units)).plus(others)
    const baseCost = mode.carriers.reduce((a, c) => a.plus(D(c.base?.cost ?? 0).times(idx(c.service, y))), D(0))
    const baseKg = mode.carriers.reduce((a, c) => a.plus(c.base?.kg ?? 0), D(0))
    const listed = plain.made.filter((x) => x.p.own && x.u)
    const side = (k: RestKey, whole: Decimal): { by: RestKey; total: Decimal; per: (p: ProductionProduct) => Decimal; others: Decimal } | null => {
      if (!hasBase) return null
      if (k !== 'made') {
        const total = listed.reduce((a, x) => a.plus(x.u!.units.times(keyOf(x.p, k))), D(0))
        if (total.gt(0)) return { by: k, total, per: (p) => whole.times(keyOf(p, k)).div(total), others: D(0) }
      }
      return oneUnit && all.gt(0) ? { by: 'made', total: all, per: () => whole.div(all), others: others.times(whole.div(all)) } : null
    }
    const sc = side(want.cost, baseCost), sk = side(want.carbon, baseKg)
    const ov = overheadIn(y)
    const so = ov.gt(0) ? side(want.cost, ov) : null
    const share = sc && sk ? { cost: sc, kg: sk } : null
    const products = listed.map(({ p, u }) => {
      const moves = mode.carriers.reduce((a, c) => a.plus(perOne.get(p.id)!.get(c.service)!.times(idx(c.service, y).minus(1))), D(0))
      const mm = machineMove(p, y)
      return { p, u: u!, cost: D(p.own!.cost).plus(moves).plus(mm).plus(sc ? sc.per(p) : 0).plus(so ? so.per(p) : 0), kg: D(p.own!.kg).plus(sk ? sk.per(p) : 0), rates: ratesPerOne(p).plus(mm), overhead: so ? so.per(p) : D(0) }
    })
    const energy = pricedIn(plain.total, y, 'reference', Y)
    const allCost = products.reduce((a, x) => a.plus(x.u.units.times(x.cost)), D(0)).plus(sc ? sc.others : baseCost).plus(so ? so.others : ov)
    const overheadAll = products.reduce((a, x) => a.plus(x.u.units.times(x.overhead)), D(0)).plus(so ? so.others : ov)
    const allKg = products.reduce((a, x) => a.plus(x.u.units.times(x.kg)), D(0)).plus(sk ? sk.others : baseKg)
    const rates = products.reduce((a, x) => a.plus(x.u.units.times(x.rates)), D(0))
    return { y, plain, all, share, baseCost, baseKg, products, energy, allCost, allKg, rates, overheadAll }
  }
  const first = yearOf(Y)
  const one = cuts.done.length ? productionYear(ws, mode, Y, cuts.done) : first.plain
  const two = cuts.accepted.length ? productionYear(ws, mode, Y, withPlan) : null
  // R3 months: the first year month by month when the reporting year's bills are monthly.
  const oneM = productionMonths(ws, mode, Y, cuts.done)
  const twoM = oneM.months && cuts.accepted.length ? productionMonths(ws, mode, Y, withPlan) : null
  const monthsRule = `${Y} month by month: each product's units for the year spread as ${R}'s production records spread them (each record over its own days; a record of the year's total, and a product with none, by the days in each month)${mode.billed ? `, and the base load as ${R}'s bills give it, each month its bills less what that month's steps carried` : ', with no base load (there are no bills)'}. The months add to the year.`
  const rows = Array.from({ length: years }, (_, k) => {
    const y = Y + k
    const a = k === 0 ? one.total : productionYear(ws, mode, y, cuts.done).total
    const b = cuts.accepted.length ? (k === 0 ? two!.total : productionYear(ws, mode, y, withPlan).total) : null
    const units = sum(P.products.map((p) => unitsOf(p, y)?.units ?? null)).plus(others)
    return {
      year: y, units: units.toFixed(), kwh: fix(a.kwh, 2), mmbtu: fix(a.mmbtu, 3),
      dollars: { electricity: fix(a.costElectricity, 2), rest: fix(a.cost.minus(a.costElectricity), 2) },
      cost: { reference: fix(pricedIn(a, y, 'reference', Y), 2), low: fix(pricedIn(a, y, 'low', Y), 2), high: fix(pricedIn(a, y, 'high', Y), 2) },
      kg: fix(a.kg, 3), carbonT: fix(a.kg.div(1000), 3),
      withPlan: b ? { cost: fix(pricedIn(b, y, 'reference', Y), 2), kg: fix(b.kg, 3), carbonT: fix(b.kg.div(1000), 3) } : null,
    }
  })
  const perYearYears = Array.from({ length: years }, (_, k) => Y + k)
  const perYear = perYearYears.map((y) => yearOf(y)).map((x) => ({
    year: x.y,
    products: x.products.map(({ p, u, cost, kg }) => ({
      id: p.id, name: p.name, unit: unitWord(p.unit), units: u.units.toFixed(), planned: !!u.plan,
      from: u.plan ? `planned: ${u.plan.source.label} (${u.plan.source.kind})` : `held at ${R}'s units made`,
      cost: dp(cost, 6), kg: dp(kg, 6),
    })),
    // Per one made when the base load is shared by units made; by a key it differs per product (each product's figures hold it).
    share: x.share ? {
      cost: x.share.cost.by === 'made' ? dp(x.share.cost.per(P.products[0]), 6) : null, kg: x.share.kg.by === 'made' ? dp(x.share.kg.per(P.products[0]), 6) : null, units: x.all.toFixed(),
      by: { cost: x.share.cost.by, carbon: x.share.kg.by },
      keys: { cost: x.share.cost.by === 'made' ? null : x.share.cost.total.toFixed(), carbon: x.share.kg.by === 'made' ? null : x.share.kg.total.toFixed() },
    } : null,
    all: { cost: dp(x.allCost, 2), kg: dp(x.allKg, 3), rates: dp(x.rates, 2), energy: dp(x.energy, 2), rest: dp(x.allCost.minus(x.rates).minus(x.energy).minus(x.overheadAll), 2), base: dp(x.baseCost, 2), overhead: dp(x.overheadAll, 2) },
  }))
  const factorWords = (f: FactorUse | null, unit: string | null) => (!f ? `${R}'s own carbon (the bills give no quantity)` : 'reason' in f ? `not counted: ${f.reason}` : `${D(f.kgPerUnit).toDecimalPlaces(6).toString()} kg CO2e a ${unit} (${f.source}, today's)`)
  const firstSteps = new Map(first.plain.carriers.map((x) => [x.c.service, x]))
  const ratio = (a: Exact, b: Exact) => (b.gt(0) ? a.div(b).toDecimalPlaces(6).toString() : null)
  const n = (x: Decimal.Value) => Number(x.toString()).toLocaleString('en-US', { maximumFractionDigits: 6 })
  const named = (c: (typeof cuts.all)[number]) => {
    const ref = c.i.itac_ref ? String(c.i.itac_ref) : null
    if (!ref || !/^[A-Z]{2}\d{6}$/.test(ref)) return String(c.i.initiative_name)
    return `#${Number(ref.slice(-2))}${c.i.arc_code != null ? ` ${arcLabel(c.i.arc_code).words}` : ''}`
  }
  const anyUnits = rows.some((r) => D(r.units).gt(0))
  const held = first.share ? D(first.baseCost) : null
  return {
    question: 'What will the coming years cost and emit?',
    year: Y,
    mode: 'production' as const,
    rests: mode.billed
      ? `From production: each product's units (planned, or held at ${R}'s units made) times what one takes from its places, plus the base load from ${R}'s bills (${base.bills.count} bill${base.bills.count === 1 ? '' : 's'}, ${base.bills.from} to ${base.bills.to}).`
      : `From production: each product's planned units times what one takes from its places. There are no bills, so nothing beyond what the steps carry is known: the forecast has no base load.`,
    rule: `Each year is the units of each product times what one takes from its places (the drivers on the map), figured at the Library's prices and factors${mode.billed ? `, plus the base load: what ${R}'s bills held beyond what the steps carried (the standing load and what no driver explains), held at that each year` : ''}. A year with no plan is held at ${R ?? 'the reporting year'}'s units made. ${oneM.months ? monthsRule : `By the year, with no months: ${oneM.why}.`}`,
    months: oneM.months?.map((x, i) => ({
      month: x.month, days: x.days, missing: null,
      from: mode.billed ? `the steps, plus ${x.month} ${R}'s base load` : 'the steps only (no bills)',
      ...shown(x.sums), withPlan: twoM?.months ? shown(twoM.months[i].sums) : null,
    })) ?? null,
    ...(oneM.months ? { monthsRule } : { noMonths: oneM.why }),
    missing: [] as string[],
    total: { ...shown(one.total), withPlan: two ? shown(two.total) : null },
    streams: mode.carriers.map((c) => {
      const s = firstSteps.get(c.service)
      const stepsFactor = s ? ratio(s.steps.kg, s.steps.quantity) : null
      return { what: words(c.service), unit: c.unit, factor: `${stepsFactor ? `the steps at ${stepsFactor} kg CO2e a ${c.unit} (the site's grid or the Library item's factor, as on the product pages)` : 'the steps take none'}${c.base ? `; the base load at ${factorWords(c.factor, c.unit)}` : ''}` }
    }),
    cuts: {
      done: cuts.done.map((c) => ({ id: c.id, name: named(c), from: c.inService ?? `1 Jan ${Y} (no in-service date given)`, kg: fix(cutYear(c, Y, base.factors.now).kg, 3) })),
      accepted: cuts.accepted.map((c) => ({ id: c.id, name: named(c), from: c.inService ?? `1 Jan ${Y} (no in-service date given)`, kg: fix(cutYear(c, Y, base.factors.now).kg, 3), saves: fix(cutYear(c, Y, base.factors.now).saved, 2) })),
      inBills: cuts.inBills.map((c) => ({ id: c.id, name: named(c), from: c.inService })),
    },
    prices: `${Y} is at the Library's prices for what the steps take${mode.billed ? ` and at ${R}'s bills' own dollars for the base load` : ''}. From ${Y + 1}, electricity and the rest each move by ${PRICE_OUTLOOK.source}, against its ${Y} reference price: EIA's low price is its High Oil and Gas Supply case, its high price the Low Oil and Gas Supply case. They are two price outlooks, not a range for the bill. Rates (people's time), parts and other inputs stay at today's prices`,
    outlook: { base: PRICE_OUTLOOK.base, files: PRICE_OUTLOOK.files },
    rows,
    chosen: cuts.accepted.map((c) => c.id),
    committed: cuts.accepted.reduce((a, c) => a.plus(c.i.budget?.total ?? c.i.latest_revision?.total ?? 0), D(0)).toFixed(2),
    // T1: how a forecast from output did on real plants, and the bills' own forecasts beside the bills.
    tested: PRODUCTION_TESTED, past: pastForecasts(ws),
    production: {
      reportingYear: R,
      billed: mode.billed,
      overhead: overhead.gt(0) ? { amount: dp(overhead, 2), said: `the overhead spend placed at ${R}'s site rest on the Plant map (from the accounts), held at ${R} each year${machines.some((m) => m.placeId == null) ? ' but for its machines, which follow their plan' : ''}, and shared by the same key as the base load's cost` } : null,
      machines: machines.length ? {
        said: `After ${R} the machines cost what their plan says, never ${R}'s actuals as well: at each place ${R}'s machine depreciation and repairs leave its pool and the plan's go in (each machine's depreciation for that year by its table, and its planned maintenance); its capacity rate is worked again over the same practical capacity, and a product moves by its hours there. ${R} itself stays on its actuals.`,
        places: machines.map((m) => ({
          place: m.place, placeId: m.placeId, actual: m.actual, rate: m.rate, capacity: m.capacity,
          years: perYearYears.map((y) => {
            const py = m.years.find((x) => x.year === y)
            const to = m.placeId ? rateIn(m.placeId, y) : null
            return py ? { year: y, depreciation: py.depreciation, maintenance: py.maintenance, rate: to ? to.toFixed(8) : null, overhead: m.placeId == null ? dp(overheadIn(y), 2) : null, held: py.held } : { year: y, depreciation: null, maintenance: null, rate: null, overhead: null, held: [] as string[] }
          }),
        })),
      } : null,
      anyUnits,
      years: perYear,
      // What does not move with volume, in the first year.
      held: held && first.energy.gt(0) ? { cost: dp(held, 2), of: dp(first.energy, 2), percent: held.div(first.energy).times(100).toDecimalPlaces(1).toFixed(1) } : null,
      shared: first.share ? (first.share.cost.by === 'made' && first.share.kg.by === 'made'
        ? `The base load is shared by every year's units made, all counted in ${unitWord(P.products[0]?.unit ?? 'piece')}s, as the product pages share ${R}'s.`
        : `The base load is shared as the product pages share ${R}'s: its cost by ${REST_KEY_WORDS[first.share.cost.by]}, its carbon by ${REST_KEY_WORDS[first.share.kg.by]}, each year weighted by that year's units of each product (what one takes of the key, times its units).`) : hasBase ? `The base load is not shared per piece: what is made is counted in units that differ (${[...new Set(unitsMade)].join(', ')}), so it stays with the site.` : null,
      others: P.others.map((o) => `${o.name}: ${n(o.quantity)}${o.unit ? ` ${o.unit}` : ''} made in ${R}, no product here; held at that in each year's sharing`),
      products: P.products.map((p) => ({
        id: p.id, name: p.name, unit: unitWord(p.unit), made: p.made, why: p.why,
        madeIn: p.madeIn.length ? `${R}'s records count ${p.name} in ${p.madeIn.join(', ')}, not in ${unitWord(p.unit)}s, so those are not its units made` : null,
        plans: p.plans.map((x) => ({ year: x.year, units: x.quantity, source: x.source.label, kind: x.source.kind, by: x.by, at: x.at })),
        // R3 months: how its year is spread over the months.
        spread: !oneM.months ? null : p.shape === 'dates' ? `by the dates on ${R}'s production records` : p.shape === 'days' ? `by the days in each month: ${R}'s production records give its year, not its months` : `by the days in each month: no units made in ${R}`,
        own: p.own ? { cost: dp(D(p.own.cost), 6), kg: dp(D(p.own.kg), 6), rates: dp(ratesPerOne(p), 6) } : null,
        // Its cost leaves out the inputs with no price (as its product page says): they add nothing to parts and other.
        costCovers: p.own && p.costCovers ? `Its own cost (before the site's share) ${p.costCovers}; the inputs with no price add nothing to Parts, other` : null,
        drivers: p.loads.map((l) => {
          const counted = mode.carriers.some((c) => c.service === l.service && sameUnit(c.unit, l.unit))
          const hours = l.basis === 'hour' && l.perBasis && D(l.perBasis).gt(0) ? D(l.perOne).div(l.perBasis) : null
          return `${l.place}, ${l.label}: ${n(l.perOne)} ${l.unit} a ${unitWord(p.unit)}${hours ? ` (${n(l.perBasis!)} ${l.unit} an hour x ${n(hours.toDecimalPlaces(6))} h of its step)` : l.basis === 'piece' && l.perBasis ? ` (${n(l.perBasis)} ${l.unit} a piece through it)` : ''}${counted ? '' : mode.billed ? ': no bill meters it, so it stays in the product\'s own figures and not in the site\'s' : ': not a carrier the forecast counts'}`
        }),
        rates: p.rates.map((r) => `${r.place}, ${r.label}: ${r.costPerOne == null ? 'not in dollars' : `$${D(r.costPerOne).toDecimalPlaces(6).toString()}`} a ${unitWord(p.unit)}, ${r.fromPool && r.placeId && machines.some((m) => m.placeId === r.placeId) ? `after ${R} moved by its machines' plan` : 'held'}`),
      })),
      base: mode.carriers.filter((c) => c.base).map((c) => {
        const s = c.src!
        const gap = s.metered.quantity == null ? null : D(s.metered.quantity).minus(s.carried.quantity).minus(s.standing.quantity)
        return {
          what: words(c.service), unit: c.unit,
          quantity: c.base!.quantity == null ? null : c.base!.quantity.toFixed(), cost: dp(c.base!.cost, 2), kg: dp(c.base!.kg, 3),
          metered: { quantity: s.metered.quantity, cost: dp(D(s.metered.cost), 2) },
          carried: { quantity: s.carried.quantity, cost: dp(D(s.carried.cost), 2) },
          standing: { quantity: s.standing.quantity, labels: s.standing.labels },
          gap: gap == null ? null : gap.toFixed(),
          factor: factorWords(c.factor, c.unit),
        }
      }),
      prices: mode.carriers.map((c) => {
        const s = firstSteps.get(c.service)
        const price = s ? ratio(s.steps.cost, s.steps.quantity) : null
        return `${words(c.service)}: ${price ? `the steps at $${price} a ${c.unit} (the Library's price)` : 'the steps take none'}${c.base ? `; the base load at ${R}'s bills' own dollars` : ''}`
      }),
      notCounted: [...new Set(first.plain.carriers.flatMap((x) => x.notCounted))],
    },
  }
}
