/**
 * Forecast (Stage 5, answer 5): "What will the coming years cost and emit?" From the bills, for every company (books
 * kept here or elsewhere), starting at the current calendar year (PER-3, D-5). The rule (discovery's answer set,
 * research/v2/redesign/answer-sets/forecast-nycha-holmes-2024.md): each calendar month is the daily average of every
 * bill day that fell in that month, times the month's days in the forecast year; a month no bill covers is missing,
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
import type { Workspace } from './types'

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
      const k = D(n).div(m.days)
      sums = add(sums, fromStream(s, D(m.quantity).times(k), D(m.amount).times(k)))
      from.push({ stream: words(s.service), days: m.days, byYear: m.byYear })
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

const shown = (x: Sums) => ({ kwh: fix(x.kwh, 2), mmbtu: fix(x.mmbtu, 3), cost: fix(x.cost, 2), kg: fix(x.kg, 3), carbonT: fix(x.kg.div(1000), 3) })

export function forecastAnswer(ws: Workspace, opts: { years?: number; chosen?: string[] } = {}) {
  const base = ws.forecast.base
  if (!base || !base.streams.length) return null
  const Y = base.year
  const years = opts.years ?? ws.forecast.years
  const cuts = forecastCuts(ws, opts.chosen ?? [])
  const withPlan = [...cuts.done, ...cuts.accepted]
  const one = forecastYear(ws, Y, cuts.done)
  const two = cuts.accepted.length ? forecastYear(ws, Y, withPlan) : null
  // Later years: the same rule for each year's days, then each carrier's dollars by the outlook case over year 1's
  // reference price (electricity, and gas with the rest); year 1 is the bills' own dollars, with no range.
  const clamp = (y: number, t: Series) => { const ks = Object.keys(t).map(Number); return String(Math.min(Math.max(y, Math.min(...ks)), Math.max(...ks))) }
  const index = (kind: 'electricity' | 'gas', y: number, c: Case) => D(PRICE_OUTLOOK[c][kind][clamp(y, PRICE_OUTLOOK[c][kind])]).div(PRICE_OUTLOOK.reference[kind][clamp(Y, PRICE_OUTLOOK.reference[kind])])
  const priced = (x: Sums, y: number, c: Case) => (y === Y ? x.cost : x.costElectricity.times(index('electricity', y, c)).plus(x.cost.minus(x.costElectricity).times(index('gas', y, c))))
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
      ? `Each month is the daily average of every bill day that fell in that calendar month, times its days in ${Y}. A month no bill covers is shown as missing, never filled. Carbon at today's factors.`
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
    prices: `${Y} is the bills' own dollars. From ${Y + 1}, electricity and the rest each move by ${PRICE_OUTLOOK.source}, against its ${Y} reference price: low is the High Oil and Gas Supply case, high the Low Oil and Gas Supply case. Quantities and carbon stay at the rule's`,
    outlook: { base: PRICE_OUTLOOK.base, files: PRICE_OUTLOOK.files },
    rows,
    chosen: cuts.accepted.map((c) => c.id),
    committed: cuts.accepted.reduce((a, c) => a.plus(c.i.budget?.total ?? c.i.latest_revision?.total ?? 0), D(0)).toFixed(2),
  }
}
