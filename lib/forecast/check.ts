/**
 * S3: a bill beside the forecast made before it. The gap is split three ways, in this order, so the parts add to it to the
 * cent: price, (what a unit cost less what it was expected to) x the units on the bill; units made, the extra or fewer
 * pieces made than a year before x what one takes (the plant map's drivers) x the expected price; and the rest. The rest is
 * called out only when three months of kWh together leave the meter's own limits (threeMonths, lib/forecast/range.ts).
 * Also: which meters' next bill is late, and whether a cut in service can be seen in the bills at all.
 */
import { D, cutIn, daysInMonth, monthShare, type Cut, type Exact } from './changes'
import type { ForecastBase, Stream, StreamBill } from './base'
import { serviceWords } from './next'
import { CHECK_SERVICES, monthIso, monthNo, moves, rangeFactor, RANGE_SERVICES, ratesOf, spreadOf, threeMonths } from './range'

export interface KeptMonth { meterId: number; t: number; quantity: string | null; amount: string }
export interface KeptRun { id: number; madeAt: string; months: KeptMonth[] }
export interface BillAnswer { billId: number; answer: string; note: string | null; by: string | null; at: string }
/** By service, by month (year x 12 + month - 1): what the change in units made since a year before takes of it. */
export type UnitMoves = Record<string, Record<number, string>>
export interface CheckInputs { runs: KeptRun[]; answers: BillAnswer[]; units: UnitMoves }

const tOf = (month: string) => monthNo(Number(month.slice(0, 4)), Number(month.slice(5, 7)))
const cents = (x: Exact) => x.toDecimalPlaces(2)

export interface BillCheck {
  billId: number; meterId: number; service: string; unit: string | null; number: string; from: string; to: string
  expected: string; actual: string; gap: string
  price: string | null; units: string | null; rest: string
  quantity: { expected: string | null; actual: string | null }
  /** The kept forecast it was set against; null: last year's bills, worked out again now. */
  run: { id: number; madeAt: string } | null
}

/** Whether another bill of the meter covers any of the same days: one of several physical meters kept as one. */
export const sharesDays = (s: Stream, b: StreamBill) => (s.bills ?? []).some((o) => o.id !== b.id && o.start < b.end && o.end > b.start)

/** A bill against the last forecast kept before it, else against the bills of a year before; null when neither covers it. */
export function billCheck(s: Stream, b: StreamBill, x: CheckInputs): BillCheck | null {
  // The forecast is the whole meter's; one of two bills for the same days is not.
  if (sharesDays(s, b)) return null
  const parts = b.months.map((p) => ({ t: tOf(p.month), days: p.days }))
  const run = [...x.runs].filter((r) => r.madeAt < b.keptAt).sort((p, q) => q.madeAt.localeCompare(p.madeAt) || q.id - p.id)
    .map((r) => ({ r, by: new Map(r.months.filter((m) => m.meterId === s.meterId).map((m) => [m.t, m])) })).find(({ by }) => {
      // A bill read mid-month begins in a month the bills had already covered most of when the forecast was made: those
      // days are last year's, as the rule has them; the rest are the kept forecast's.
      const begins = Math.min(...by.keys())
      return parts.some((p) => by.has(p.t)) && parts.every((p) => by.has(p.t) || p.t < begins)
    })
  let amount = D(0), quantity: Exact | null = D(0)
  for (const p of parts) {
    const y = Math.floor(p.t / 12), m = (p.t % 12) + 1
    const kept = run?.by.get(p.t), year = s.months[String(m).padStart(2, '0')]?.years[String(y - 1)]
    const src = kept ? { ...kept, days: daysInMonth(y, m) } : year?.days ? { ...year, quantity: s.unit ? year.quantity : null } : null
    if (!src) return null
    amount = amount.plus(D(src.amount).times(p.days).div(src.days))
    quantity = quantity && src.quantity != null ? quantity.plus(D(src.quantity).times(p.days).div(src.days)) : null
  }
  const expected = cents(amount), actual = cents(D(b.amount)), gap = actual.minus(expected)
  const q1 = b.quantity == null ? null : D(b.quantity)
  let price: Exact | null = null, units: Exact | null = null
  if (quantity?.gt(0) && q1?.gt(0)) {
    price = cents(D(b.amount).minus(amount.times(q1).div(quantity)))
    const moved = parts.map((p) => { const v = x.units[s.service]?.[p.t]; return v == null ? null : D(v).times(p.days).div(daysInMonth(Math.floor(p.t / 12), (p.t % 12) + 1)) })
    if (moved.every((v) => v != null)) units = cents(moved.reduce<Exact>((a, v) => a.plus(v!), D(0)).times(amount).div(quantity))
  }
  return {
    billId: b.id, meterId: s.meterId, service: s.service, unit: s.unit, number: b.number, from: b.start, to: b.end,
    expected: expected.toFixed(2), actual: actual.toFixed(2), gap: gap.toFixed(2),
    price: price?.toFixed(2) ?? null, units: units?.toFixed(2) ?? null, rest: gap.minus(price ?? 0).minus(units ?? 0).toFixed(2),
    quantity: { expected: quantity?.toFixed() ?? null, actual: q1?.toFixed() ?? null }, run: run ? { id: run.r.id, madeAt: run.r.madeAt } : null,
  }
}

export type Usual = { out: 'above' | 'below' | null; moved: string; low: string; high: string; months: [string, string] } | { why: string }
/** The last three months billed by this bill's end, together: usual, above or below; or why it cannot be said. */
export function usual(s: Stream, b: StreamBill, units: UnitMoves): Usual {
  if (!CHECK_SERVICES.includes(s.service)) return { why: `The check on what is usual was tested on electricity bills only, so ${serviceWords(s.service)} is not judged.` }
  if (s.yearly) return { why: 'A bill covers a whole year, so the bills have no months to compare.' }
  const rates = ratesOf(s, 'quantity'), end = tOf(b.months[b.months.length - 1].month)
  const last = Math.max(...[...rates.keys()].filter((t) => t <= end))
  if (!Number.isFinite(last)) return { why: 'The bills give no use to compare.' }
  const three = [last - 2, last - 1, last]
  const less = three.reduce((a, t) => a.plus(D(units[s.service]?.[t] ?? 0).div(daysInMonth(Math.floor(t / 12), (t % 12) + 1))), D(0))
  const r = threeMonths(rates, moves(rates), last - 2, less)
  if ('why' in r) return r
  const over = (x: Exact) => x.div(r.expected).minus(1).times(100).toFixed(1)
  return { out: r.out, moved: over(r.actual), low: over(r.low), high: over(r.high), months: [monthIso(last - 2), monthIso(last)] }
}

const DAY = 86_400_000
const at = (iso: string) => Date.parse(`${iso}T00:00:00Z`)
const middle = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
/** Days past its usual date before a bill is called late. */
export const GRACE = 10
/** The meters whose next bill should be here by now, from the gaps between their own bills. Needs three bills. */
export function lateBills(base: ForecastBase): Array<{ service: string; since: string; due: string }> {
  return base.streams.flatMap((s) => {
    const bills = s.bills ?? []
    if (bills.length < 3 || s.yearly) return []
    // Bills that end within a few days of each other are one round of bills (several physical meters kept as one).
    const ends = bills.reduce<number[]>((a, b) => (a.length && at(b.end) - a[a.length - 1] < 10 * DAY ? a : [...a, at(b.end)]), [])
    const gaps = ends.slice(1).map((e, i) => Math.round((e - ends[i]) / DAY))
    if (gaps.length < 2) return []
    const since = bills[bills.length - 1].end, lag = Math.max(0, middle(bills.map((b) => Math.round((at(b.date) - at(b.end)) / DAY))))
    const due = new Date(at(since) + (middle(gaps) + lag) * DAY).toISOString().slice(0, 10)
    return at(base.asOf) > at(due) + GRACE * DAY ? [{ service: s.service, since, due }] : []
  })
}

export interface CutVerdict { verdict: 'Delivered' | 'Not delivered' | 'Too small to see in the bill' | 'Not known yet'; why: string }
/**
 * A cut in service against the bills since: up to twelve whole months, each beside the same month a year before it. A
 * saving smaller than the range on those months cannot be seen. Nor can a fall that fits both "it worked" and "it did not".
 */
export function cutVerdict(base: ForecastBase, c: Cut): CutVerdict | null {
  if (!c.inService || c.inService > base.asOf) return null
  const start = monthNo(Number(c.inService.slice(0, 4)), Number(c.inService.slice(5, 7))) + (c.inService.endsWith('-01') ? 0 : 1)
  const saves = (t: number) => cutIn(c, monthShare(c, Math.floor(t / 12), (t % 12) + 1), {})
  const [service, column] = saves(start).kwh.gt(0) ? (['electricity', 'kwh'] as const) : saves(start).mmbtu.gt(0) ? (['naturalGas', 'mmbtu'] as const) : ([null, null] as const)
  if (!service) return { verdict: 'Not known yet', why: 'It saves nothing that a bill counts in kWh or MMBtu.' }
  const streams = base.streams.filter((s) => s.service === service)
  if (streams.length !== 1) return { verdict: 'Not known yet', why: streams.length ? `The site has ${streams.length} ${serviceWords(service)} meters, and the plan does not say which one the cut is on.` : `There are no ${serviceWords(service)} bills.` }
  const [s] = streams, unit = s.unit === 'therm' ? '0.1' : '1'
  if (!RANGE_SERVICES.includes(service) || !['kWh', 'MMBtu', 'therm'].includes(s.unit ?? '')) return { verdict: 'Not known yet', why: 'The range was not tested on these bills.' }
  const rates = ratesOf(s, 'quantity')
  const spread = spreadOf(rates, moves(rates), start)
  const months = Array.from({ length: 12 }, (_, i) => start + i).filter((t) => rates.has(t) && rates.has(t - 12))
  if (months.length < 3) return { verdict: 'Not known yet', why: `The bills have ${months.length} whole month${months.length === 1 ? '' : 's'} since it started that can be set beside a year before; three are needed.` }
  if ('why' in spread) return { verdict: 'Not known yet', why: spread.why }
  const of = (shift: number) => months.reduce((a, t) => a.plus(rates.get(t + shift)!.times(daysInMonth(Math.floor(t / 12), (t % 12) + 1))), D(0)).times(unit)
  const before = of(-12), fell = before.minus(of(0)), planned = months.reduce((a, t) => a.plus(saves(t)[column]), D(0))
  const wide = before.minus(before.div(rangeFactor(spread, 'quantity', months.length === 12 ? 'year' : 'month')))
  const n = (x: Exact) => `${x.toDecimalPlaces(0).toNumber().toLocaleString('en-US')} ${column === 'kwh' ? 'kWh' : 'MMBtu'}`
  const span = `Over ${months.length} months the plan saves ${n(planned)}; the bills ${fell.isNegative() ? `rose ${n(fell.neg())}` : `fell ${n(fell)}`}. `
  if (planned.lt(wide)) return { verdict: 'Too small to see in the bill', why: `${span}These bills move by more than that by themselves, so a saving this size does not show. A meter on the machine would show it.` }
  if (fell.gte(wide) && planned.lte(fell.plus(wide))) return { verdict: 'Delivered', why: `${span}That is more than they move by themselves.` }
  if (planned.gt(fell.plus(wide))) return { verdict: 'Not delivered', why: `${span}Even with what they move by themselves, that is short of the plan.` }
  return { verdict: 'Too small to see in the bill', why: `${span}They move enough by themselves that this fits both a cut that worked and one that did not.` }
}
