/**
 * PER-2: activity is counted by its service period, split by days across months and years. One split, used by the
 * emission run, Site and the day check, so a bill's days, kWh, dollars and carbon land in the same months everywhere.
 *
 * How a meter states its periods decides a bill's days. Many utilities share the boundary day (23 Jan to 22 Feb, then
 * 22 Feb to 23 Mar): the end day is the next bill's first, so a bill's days are end minus start (NYCHA's log says so
 * itself: its `days` column is 30 for 23 Jan to 22 Feb). Others state the last day (1 to 31 Jan, then 1 to 28 Feb),
 * and both ends count. A meter is read as sharing when two of its bills are seen to share a day, over all its bills,
 * not only those in one year: a year that holds only one of its bills splits that bill as every other year does.
 *
 * A month's part is exact: each month's part of an amount is rounded to the cent (half up) and of a quantity to six
 * places, and the last month takes what rounding left, so the parts add up to the bill (as `serviceDaySplit`, RIGOUR.md
 * 3). A year's total is not built from those rounded parts: each line's share of the year is kept unrounded and the
 * total is rounded once, at the end (`shareIn`; the Stage 3 gate's answer set, worked by hand from NYCHA's log).
 */
import { money, toDb, type Money } from '@/lib/exact-money'

const DAY = 86400000
const day = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)))
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)

export interface Dated { start: string | null; end: string | null }

/** Whether a meter's bills share their boundary day: some bill starts on the day another ends. */
export function sharesBoundary(bills: Dated[]): boolean {
  const ends = new Set(bills.filter((b) => b.start && b.end).map((b) => b.end!.slice(0, 10)))
  return bills.some((b) => b.start && b.end && ends.has(b.start.slice(0, 10)) && b.start.slice(0, 10) !== b.end.slice(0, 10))
}

/** A bill's months: the days of its service period in each ("2024-01": 9 of 30). */
export interface MonthPart { month: string; days: number; of: number }

/**
 * The months a bill counts in. With a service period: its days by month, end day excluded when the meter shares
 * boundary days. Without one: all of it in the bill date's month.
 */
export function monthsOf(b: Dated & { billDate: string }, endExclusive: boolean): MonthPart[] {
  if (!b.start || !b.end) return [{ month: b.billDate.slice(0, 7), days: 1, of: 1 }]
  const a = day(b.start), z = day(b.end) + (endExclusive ? 0 : DAY)
  // A period that ends where it starts, on a sharing meter, is that one day.
  const last = z > a ? z : a + DAY
  const parts: MonthPart[] = []
  for (let t = a; t < last; t += DAY) {
    const m = iso(t).slice(0, 7)
    const p = parts[parts.length - 1]
    if (p?.month === m) p.days++
    else parts.push({ month: m, days: 1, of: 0 })
  }
  const of = Math.round((last - a) / DAY)
  for (const p of parts) p.of = of
  return parts
}

/** The month most of a bill's days fall in (a bill's peak demand is read there): the later one on a tie. */
export function mainMonth(parts: MonthPart[]): string {
  return parts.reduce((best, p) => (p.days >= best.days ? p : best), parts[0]).month
}

/** An exact value split over the parts by days: each part rounded to `places`, the last taking what is left. */
function split(value: string, parts: MonthPart[], places: number): string[] {
  const whole = money(value)!
  let given = money(0)!
  return parts.map((p, i) => {
    const part = i === parts.length - 1 ? whole.minus(given) : whole.times(p.days).div(p.of).toDecimalPlaces(places)
    given = given.plus(part)
    return toDb(part, places)!
  })
}
/** An amount's share of each month, to the cent. */
export const splitAmount = (amount: string, parts: MonthPart[]) => split(amount, parts, 2)
/** A quantity's share of each month, to six places (the postings' own). */
export const splitQuantity = (quantity: string, parts: MonthPart[]) => split(quantity, parts, 6)

/**
 * The exact share of a value in some of its months (a year's, say): the value times their days over all its days, not
 * rounded, so a total over many lines is rounded once, at the end. NYCHA's 20 Dec 2024 bill, $21,223.06 over 34 days:
 * 2024's 12 days are $7,490.4917..., $7,490.49 at the end, where its three charge lines rounded one by one give $7,490.50.
 */
export function shareIn(value: string, parts: MonthPart[], keep: (month: string) => boolean): Money {
  const whole = money(value)!
  const of = parts.reduce((d, p) => d + p.days, 0)
  const days = parts.filter((p) => keep(p.month)).reduce((d, p) => d + p.days, 0)
  return days === of ? whole : whole.times(days).div(of)
}

/** The first and last day of a month ("2024-02": 2024-02-01, 2024-02-29). */
export function monthBounds(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number)
  return { from: `${month}-01`, to: iso(Date.UTC(y, m, 1) - DAY) }
}
