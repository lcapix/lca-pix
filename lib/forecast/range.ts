/**
 * How far a bill may land from last year's same month (S2), and when three months of bills are out of the ordinary (S3).
 * The forecast is last year's daily rate; the range is that rate times and over exp(c x s):
 *   s  the meter's own spread: the root mean square of ln(a month's daily rate over the same month a year before), every
 *      month so far, joined with a prior worth 12 months (a short history alone is too sure of itself);
 *   c  the constant that held 90% of the bills in the worst of four years.
 * Both constants were learned on New York City Housing Authority electricity bills (NYC Open Data jr24-e7cr), half of the
 * meters, bills to 2017. The other half and the later years were kept to test them: docs/testing/v2-sprint/T1.md has
 * the test and what it gave. Nothing here reads the database, and every figure is a Decimal, so the same bills give the
 * same bytes.
 */
import { D, daysInMonth, type Exact } from './changes'
import type { Stream } from './base'

export type Measure = 'quantity' | 'amount'
/** The learned constants: prior spread and c, for one month and for twelve together. */
export const LEARNED = {
  quantity: { month: { prior: '0.109', c: '2.14' }, year: { prior: '0.108', c: '1.00' } },
  amount: { month: { prior: '0.187', c: '2.49' }, year: { prior: '0.181', c: '1.14' } },
} as const
/** Three months of kWh: the prior and its weight, how much of the last three months' own shift is carried, the limits. */
export const ALARM = { prior: '0.10865', weight: 100, carried: '0.5', above: '1.35', below: '2.69' } as const
/** The services whose bills the range, and the three-month check, were tested on (T1.md). Gas bills held the range; the check cried wolf on them. */
export const RANGE_SERVICES: readonly string[] = ['electricity', 'naturalGas']
/**
 * Whether a range may be shown to a plant. Not yet: the sealed test on customers outside housing had to hold 80% to 98% in
 * all six of its counts and one was 99.6%, so the range is not right there, if on the wide side (T1.md).
 */
export const RANGE_SHOWN = false
export const NOT_SHOWN = 'No range is shown yet: outside housing, the range has not passed its test.'
export const CHECK_SERVICES: readonly string[] = ['electricity']
const PRIOR_WEIGHT = 12
/** A month that moved more than this (ten times up or down) counts as this: a meter swap, not a spread. */
const CAP = '2.3'
/** Months of bills a range needs: two years, so that a year of months has the same month a year before. */
export const RANGE_MONTHS = 24

/** A month as one number: year x 12 + month - 1. */
export const monthNo = (year: number, month: number) => year * 12 + month - 1
export const monthIso = (t: number) => `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`
export type Rates = Map<number, Exact>

/** A stream's daily rate in every month its bills cover at least half of. */
export function ratesOf(s: Pick<Stream, 'months'>, what: Measure): Rates {
  const out: Array<[number, Exact]> = []
  for (const [mm, m] of Object.entries(s.months)) for (const [yy, y] of Object.entries(m.years)) {
    if (y.days * 2 < daysInMonth(Number(yy), Number(mm))) continue
    out.push([monthNo(Number(yy), Number(mm)), D(y[what]).div(y.days)])
  }
  return new Map(out.sort((a, b) => a[0] - b[0]))
}

/** ln(rate over the same month a year before), for every month that has both. */
export function moves(rates: Rates): Array<{ t: number; e: Exact }> {
  const out: Array<{ t: number; e: Exact }> = []
  for (const [t, r] of rates) {
    const b = rates.get(t - 12)
    if (b && b.gt(0) && r.gt(0)) out.push({ t, e: r.div(b).ln() })
  }
  return out.sort((a, b) => a.t - b.t)
}

export interface Spread { months: number; n: number; square: Exact }
/** A meter's own spread from the months before one month, or why there is none yet. */
export function spreadOf(rates: Rates, moved: ReturnType<typeof moves>, before: number): Spread | { months: number; why: string } {
  const months = [...rates.keys()].filter((t) => t < before).length
  const own = moved.filter((x) => x.t < before)
  if (months < RANGE_MONTHS) return { months, why: `A range needs two years of bills; you have ${months} month${months === 1 ? '' : 's'}.` }
  if (own.length < 12) return { months, why: `A range needs twelve months that also have a bill a year before; you have ${own.length}.` }
  const square = own.reduce((a, x) => { const v = D(x.e.abs().gt(CAP) ? CAP : x.e); return a.plus(v.times(v)) }, D(0))
  return { months, n: own.length, square }
}
const joined = (s: Spread, prior: string, weight: number, floor: string) => {
  const v = s.square.plus(D(prior).times(prior).times(weight)).div(s.n + weight).sqrt()
  return v.lt(floor) ? D(floor) : v
}
/** The range's factor: the forecast times it is the high end, over it the low. */
export function rangeFactor(s: Spread, what: Measure, span: 'month' | 'year'): Exact {
  const k = LEARNED[what][span]
  return joined(s, k.prior, PRIOR_WEIGHT, '0.01').times(k.c).exp()
}

export interface AlarmResult { out: 'above' | 'below' | null; expected: Exact; actual: Exact; low: Exact; high: Exact; moved: Exact }
/**
 * Three months together against the same three a year before, moved by half of what the three months before them had
 * already moved. `less` is what is explained already (the kWh of the units made), taken off the three months' daily rates.
 */
export function threeMonths(rates: Rates, moved: ReturnType<typeof moves>, first: number, less: Exact = D(0)): AlarmResult | { why: string } {
  const s = spreadOf(rates, moved, first)
  if ('why' in s) return { why: s.why.replace('A range', 'A check on what is usual') }
  const three = [first, first + 1, first + 2]
  if (three.some((t) => !rates.has(t) || !rates.has(t - 12))) return { why: 'The last three months, or the same three a year before, are not all billed.' }
  const actual = three.reduce((a, t) => a.plus(rates.get(t)!), D(0)).minus(less), last = three.reduce((a, t) => a.plus(rates.get(t - 12)!), D(0))
  if (actual.lte(0) || last.lte(0)) return { why: 'The bills give no use to compare in these months.' }
  const near = moved.filter((x) => x.t >= first - 3 && x.t < first).map((x) => (x.e.gt('0.7') ? D('0.7') : x.e.lt('-0.7') ? D('-0.7') : x.e))
  const shift = near.length ? near.reduce((a, x) => a.plus(x), D(0)).div(near.length).times(ALARM.carried) : D(0)
  const expected = last.times(shift.exp())
  const scale = joined(s, ALARM.prior, ALARM.weight, '0.02')
  const high = expected.times(scale.times(ALARM.above).exp()), low = expected.div(scale.times(ALARM.below).exp())
  return { out: actual.gt(high) ? 'above' : actual.lt(low) ? 'below' : null, expected, actual, low, high, moved: shift }
}

/** The year whose same month is carried forward: the latest with half the month billed, else the one with most days. */
export function lastYearOf(years: Record<string, { days: number }>, month: number, before?: number): string | null {
  const all = Object.entries(years).filter(([y, v]) => v.days > 0 && (before == null || Number(y) < before)).sort((a, b) => Number(b[0]) - Number(a[0]))
  if (!all.length) return null
  return (all.find(([y, v]) => v.days * 2 >= daysInMonth(Number(y), month)) ?? all.reduce((a, b) => (b[1].days > a[1].days ? b : a)))[0]
}
