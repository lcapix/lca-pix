/**
 * PER-2: the one day split, on NYCHA's own 2024 electricity log for Holmes Towers (corpus/bills/
 * nycha-electric-bills-holmes-towers-2024.csv: the service dates, `days`, `consumption_kwh` and the three charge
 * columns of its 12 rows, copied as they are). The figures below are worked by hand from those rows:
 *
 *   NYCHA's `days` is end minus start on every row (30 for 23 Jan to 22 Feb): the bills share their boundary day.
 *   The 20 Dec 2024 to 23 Jan 2025 bill: 34 days, 12 in December (20 to 31), 22 in January (1 to 22).
 *     kWh in 2024:  136,803 x 12/34 = 48,283.411765 (to six places); January takes 88,519.588235
 *     each month's part of a charge, to the cent: energy $5,905.79 x 12/34 = 2,084.40; demand $2,845.34 x 12/34 =
 *     1,004.24; other $12,471.93 x 12/34 = 4,401.86 (January takes the rest of each)
 *     the year's share, kept exact: $21,223.06 x 12/34 = $7,490.4917..., rounded only at the end
 *   2024 in all:  the other 11 rows whole (1,532,613 kWh; $251,542.42) plus December's share
 *     = 1,580,896.411765 kWh and $259,032.91 (the Stage 3 gate's answer set: shared by days, round only at the end;
 *       adding the month parts rounded line by line would give $259,032.92).
 */
import { describe, expect, it } from 'vitest'
import { mainMonth, monthBounds, monthsOf, shareIn, sharesBoundary, splitAmount, splitQuantity } from '@/lib/activity/split'
import { money, toDb } from '@/lib/exact-money'

// start, end, days (NYCHA's column), consumption_kwh, kwh_charges, kw_charges, other_charges
const NYCHA: Array<[string, string, number, string, string, string, string]> = [
  ['2024-01-23', '2024-02-22', 30, '116927', '5900.14', '2299.21', '9939.35'],
  ['2024-02-22', '2024-03-22', 29, '113079', '5705.97', '2225.16', '11239.2'],
  ['2024-03-22', '2024-04-22', 31, '122156', '6163.99', '2281.58', '9951.29'],
  ['2024-04-22', '2024-05-21', 29, '116710', '5889.19', '2949.83', '13158.69'],
  ['2024-05-21', '2024-06-20', 30, '153802', '8502.17', '3593.4', '13927.16'],
  ['2024-06-20', '2024-07-22', 32, '214621', '11864.25', '4233.44', '20135.65'],
  ['2024-07-22', '2024-08-20', 29, '180214', '9962.23', '3891.38', '15358.08'],
  ['2024-08-20', '2024-09-19', 30, '147857', '8173.53', '3672.75', '13040.29'],
  ['2024-09-19', '2024-10-18', 29, '113756', '5740.13', '2544.3', '9157.27'],
  ['2024-10-18', '2024-11-19', 32, '130259', '6572.87', '2530.19', '9982.61'],
  ['2024-11-19', '2024-12-20', 31, '123232', '6218.29', '2339.77', '12399.06'],
  ['2024-12-20', '2025-01-23', 34, '136803', '5905.79', '2845.34', '12471.93'],
]
const bill = (r: (typeof NYCHA)[number]) => ({ start: r[0], end: r[1], billDate: r[1] })

describe('the day split (PER-2), on NYCHA Holmes Towers 2024', () => {
  it('reads the meter as sharing its boundary day, and counts each bill the days NYCHA states', () => {
    expect(sharesBoundary(NYCHA.map(bill))).toBe(true)
    for (const r of NYCHA) {
      const parts = monthsOf(bill(r), true)
      expect(parts.reduce((a, p) => a + p.days, 0)).toBe(r[2])
      expect(parts.every((p) => p.of === r[2])).toBe(true)
    }
    expect(monthsOf(bill(NYCHA[0]), true)).toEqual([{ month: '2024-01', days: 9, of: 30 }, { month: '2024-02', days: 21, of: 30 }])
  })

  it('splits the bill that crosses the year: 12 days in 2024, 22 in 2025', () => {
    const parts = monthsOf(bill(NYCHA[11]), true)
    expect(parts).toEqual([{ month: '2024-12', days: 12, of: 34 }, { month: '2025-01', days: 22, of: 34 }])
    expect(splitQuantity('136803', parts)).toEqual(['48283.411765', '88519.588235'])
    expect(splitAmount('5905.79', parts)).toEqual(['2084.40', '3821.39'])
    expect(splitAmount('2845.34', parts)).toEqual(['1004.24', '1841.10'])
    expect(splitAmount('12471.93', parts)).toEqual(['4401.86', '8070.07'])
    // The peak kW is read in the month most of the bill's days fall in.
    expect(mainMonth(parts)).toBe('2025-01')
  })

  it("gives 2024 the hand-worked 1,580,896.411765 kWh and $259,032.91, rounded once at the end", () => {
    let kwh = BigInt(0), cost = money(0)!
    const in2024 = (m: string) => m.startsWith('2024')
    for (const r of NYCHA) {
      const parts = monthsOf(bill(r), true)
      for (const [i, q] of splitQuantity(r[3], parts).entries()) if (in2024(parts[i].month)) kwh += BigInt(q.replace('.', ''))
      for (const a of [r[4], r[5], r[6]]) cost = cost.plus(shareIn(a, parts, in2024))
    }
    expect(kwh).toBe(BigInt('1580896411765'))
    expect(toDb(cost, 2)).toBe('259032.91')
    // The last bill's 2024 share, as the answer set gives it: 48,283.412 kWh and $7,490.49.
    const last = monthsOf(bill(NYCHA[11]), true)
    expect(toDb(shareIn('21223.06', last, in2024), 2)).toBe('7490.49')
    expect(toDb(shareIn('136803', last, in2024), 3)).toBe('48283.412')
  })

  it('counts both ends on a meter that states its last day, and a bill with no service period whole in its month', () => {
    expect(sharesBoundary([{ start: '2024-01-01', end: '2024-01-31' }, { start: '2024-02-01', end: '2024-02-29' }])).toBe(false)
    expect(monthsOf({ start: '2024-01-01', end: '2024-01-31', billDate: '2024-02-05' }, false)).toEqual([{ month: '2024-01', days: 31, of: 31 }])
    expect(monthsOf({ start: null, end: null, billDate: '2024-02-05' }, true)).toEqual([{ month: '2024-02', days: 1, of: 1 }])
    expect(monthBounds('2024-02')).toEqual({ from: '2024-02-01', to: '2024-02-29' })
  })
})
