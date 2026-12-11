// Depreciation (V2 Phase 3e; ARCHITECTURE.md 7): the management book, posted,
// and the tax book, computed beside it for the accountant.
//
// Management book, straight line: (cost - salvage) / life in months, from the
// day the asset is placed in service (the first month by its days in service,
// as ERPNext prorates), until it is fully depreciated. Each month's amount is
// the rounded running total less the last one, so the months add to cost less
// salvage exactly and no cent drifts. By usage: (cost - salvage) x units used
// / expected units, on the same running-total rule, capped at cost less
// salvage.
//
// Tax book: MACRS GDS, 200% declining balance switching to straight line, half-
// year convention, by IRS Publication 946's Table A-1 percentages (the IRS's
// own figures, so the books' numbers match the form the accountant files):
//   5-year: 20.00, 32.00, 19.20, 11.52, 11.52, 5.76
//   7-year: 14.29, 24.49, 17.49, 12.49, 8.93, 8.92, 8.93, 4.46
// read from Pub 946's worked examples (2025 edition, irs.gov/publications/p946,
// 2026-10-23). The half-year table does not apply when the mid-quarter
// convention does (more than 40% of the year's depreciable bases placed in
// service in its last three months): that is flagged, never computed here.

import { money, toDb, type Money } from '@/lib/exact-money'

/** Table A-1's GDS classes (200% declining balance for 3 to 10 years, 150% for 15 and 20), half-year convention. */
export type MacrsClass = '3-year' | '5-year' | '7-year' | '10-year' | '15-year' | '20-year'
export const MACRS_HALF_YEAR: Readonly<Record<MacrsClass, readonly string[]>> = {
  '3-year': ['33.33', '44.45', '14.81', '7.41'],
  '5-year': ['20.00', '32.00', '19.20', '11.52', '11.52', '5.76'],
  '7-year': ['14.29', '24.49', '17.49', '12.49', '8.93', '8.92', '8.93', '4.46'],
  '10-year': ['10.00', '18.00', '14.40', '11.52', '9.22', '7.37', '6.55', '6.55', '6.56', '6.55', '3.28'],
  '15-year': ['5.00', '9.50', '8.55', '7.70', '6.93', '6.23', '5.90', '5.90', '5.91', '5.90', '5.91', '5.90', '5.91', '5.90', '5.91', '2.95'],
  '20-year': ['3.750', '7.219', '6.677', '6.177', '5.713', '5.285', '4.888', '4.522', '4.462', '4.461', '4.462', '4.461', '4.462', '4.461', '4.462', '4.461', '4.462', '4.461', '4.462', '4.461', '2.231'],
}
export const MACRS_SOURCE = 'IRS Publication 946 (2025), Table A-1 percentages as its worked examples give them'

const zero = () => money(0)!
const iso = (d: Date) => d.toISOString().slice(0, 10)
const utc = (s: string) => new Date(`${s}T00:00:00Z`)
const daysIn = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate()

export interface Month {
  period_start: string
  period_end: string
  amount: string
  /** Depreciated so far, this month included. */
  cumulative: string
}

/**
 * The straight-line schedule from the day placed in service until cost less
 * salvage is reached. `untilDay`, when given, ends it on that day (a disposal):
 * the last month takes its days up to and including that day.
 */
export function straightLine(a: { cost: string; salvage: string; life_months: number; placed_in_service: string }, untilDay?: string): Month[] {
  const depreciable = money(a.cost)!.minus(money(a.salvage)!)
  if (!depreciable.greaterThan(0)) return []
  const monthly = depreciable.div(a.life_months)
  const start = utc(a.placed_in_service)
  const end = untilDay ? utc(untilDay) : null
  const out: Month[] = []
  let elapsed = zero()
  let before = zero()
  let y = start.getUTCFullYear()
  let m = start.getUTCMonth()
  for (let guard = 0; guard < 1300; guard++) {
    const days = daysIn(y, m)
    const first = new Date(Date.UTC(y, m, 1))
    const last = new Date(Date.UTC(y, m, days))
    const from = guard === 0 ? start : first
    const to = end && end < last ? end : last
    if (end && end < from) break
    const fraction = money(to.getUTCDate() - from.getUTCDate() + 1)!.div(days)
    elapsed = elapsed.plus(fraction)
    let cum = monthly.times(elapsed)
    if (cum.greaterThan(depreciable)) cum = depreciable
    cum = cum.toDecimalPlaces(2)
    out.push({ period_start: iso(first), period_end: iso(last), amount: toDb(cum.minus(before), 2)!, cumulative: toDb(cum, 2)! })
    before = cum
    if (cum.equals(depreciable) || (end && to.getTime() === end.getTime())) break
    m += 1
    if (m === 12) {
      m = 0
      y += 1
    }
  }
  return out
}

/** By usage: what `units` add, given what was used before; the running total capped at cost less salvage. */
export function byUsage(a: { cost: string; salvage: string; total_units: string }, unitsBefore: string, units: string): { amount: string; cumulative: string } {
  const depreciable = money(a.cost)!.minus(money(a.salvage)!)
  const total = money(a.total_units)!
  const at = (u: Money) => {
    const c = depreciable.times(u).div(total)
    return (c.greaterThan(depreciable) ? depreciable : c).toDecimalPlaces(2)
  }
  const prev = at(money(unitsBefore)!)
  const now = at(money(unitsBefore)!.plus(money(units)!))
  return { amount: toDb(now.minus(prev), 2)!, cumulative: toDb(now, 2)! }
}

/** The tax book by Table A-1: one row per tax year from the year placed in service; the last takes what rounding left. */
export function macrs(basis: string, klass: MacrsClass, firstTaxYear: number): Array<{ tax_year: number; percent: string; amount: string }> {
  const b = money(basis)!
  const rates = MACRS_HALF_YEAR[klass]
  let given = zero()
  return rates.map((p, i) => {
    const amt = i === rates.length - 1 ? b.minus(given) : b.times(money(p)!).div(100).toDecimalPlaces(2)
    given = given.plus(amt)
    return { tax_year: firstTaxYear + i, percent: p, amount: toDb(amt, 2)! }
  })
}

/**
 * Pub 946's 40% test: true when the depreciable bases placed in service in the
 * tax year's last three months exceed 40% of the year's. `yearEnd` is the tax
 * year's last day.
 */
export function midQuarterApplies(placed: Array<{ placed_in_service: string; basis: string }>, yearEnd: string): boolean {
  const end = utc(yearEnd)
  const lastQuarter = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 2, 1))
  const total = placed.reduce((s, p) => s.plus(money(p.basis)!), zero())
  const late = placed.filter((p) => utc(p.placed_in_service) >= lastQuarter).reduce((s, p) => s.plus(money(p.basis)!), zero())
  return total.greaterThan(0) && late.greaterThan(total.times(money('0.4')!))
}

/** A machine-hour rate: a year's straight-line depreciation over the practical hours in it, eight places. */
export function machineHourRate(a: { cost: string; salvage: string; life_months: number }, practicalHoursPerYear: string): string {
  return toDb(money(a.cost)!.minus(money(a.salvage)!).div(a.life_months).times(12).div(money(practicalHoursPerYear)!))!
}
