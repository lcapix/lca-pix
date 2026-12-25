/** S3: the hand answers of docs/testing/v2-sprint/T1.md, sections 3 to 5, written before this ran. */
import { describe, expect, it } from 'vitest'
import { billCheck, cutVerdict, lateBills, usual, type CheckInputs } from '@/lib/forecast/check'
import { D, daysInMonth, type Cut } from '@/lib/forecast/changes'
import { nextTwelve } from '@/lib/forecast/next'
import type { ForecastBase, Stream, StreamBill } from '@/lib/forecast/base'

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
/** One bill a calendar month: the kWh and dollars of each month from a function. */
function meter(from: number, to: number, f: (y: number, m: number) => [number, number] | null, o: Partial<Stream> = {}): Stream {
  const s: Stream = { meterId: 1, service: 'electricity', unit: 'kWh', factor: { kgPerUnit: '0.5', unit: 'kWh', source: 'test' }, months: {}, days: 0, quantity: '0', amount: '0', yearly: null, bills: [], ...o }
  let id = 0
  for (let y = from; y <= to; y++) for (let m = 1; m <= 12; m++) {
    const v = f(y, m); if (!v) continue
    const days = daysInMonth(y, m), mm = String(m).padStart(2, '0'), month = (s.months[mm] ??= { days: 0, quantity: '0', amount: '0', byYear: {}, years: {} })
    month.years[y] = { days, quantity: String(v[0]), amount: String(v[1]) }
    month.days += days; month.byYear[y] = days
    const b: StreamBill = { id: ++id, number: `${y}-${mm}`, start: iso(y, m, 1), end: iso(y, m, days), date: iso(y, m, days), keptAt: `${y}-${mm}-28T00:00:00.000000Z`, days, quantity: String(v[0]), amount: String(v[1]), months: [{ month: `${y}-${mm}`, days }] }
    s.bills!.push(b)
  }
  return s
}
const base = (streams: Stream[], asOf = '2026-01-15'): ForecastBase => ({ asOf, year: Number(asOf.slice(0, 4)), region: null, factors: { now: {}, site: {} }, siteYear: null, bills: { count: streams[0]?.bills?.length ?? 0, from: '2022-01-01', to: '2025-12-31' }, streams })
const none: CheckInputs = { runs: [], answers: [], units: {} }
const T = (y: number, m: number) => y * 12 + m - 1

describe('a bill beside its forecast', () => {
  const s = meter(2024, 2025, (y, m) => (m === 1 ? (y === 2024 ? [1000, 200] : [1150, 253]) : null))
  const b = s.bills![1]
  it('splits the gap into units made, price and the rest, to the cent', () => {
    expect(billCheck(s, b, { ...none, units: { electricity: { [T(2025, 1)]: '100' } } })).toMatchObject({ expected: '200.00', actual: '253.00', gap: '53.00', price: '23.00', units: '20.00', rest: '10.00', run: null })
    expect(billCheck(s, b, none)).toMatchObject({ units: null, rest: '30.00' })
  })
  it('is set against the forecast kept before it, never one kept after', () => {
    const run = (id: number, madeAt: string, amount: string) => ({ id, madeAt, months: [{ meterId: 1, t: T(2025, 1), quantity: '1000', amount }] })
    const c = billCheck(s, b, { ...none, runs: [run(1, '2025-01-02T00:00:00.000000Z', '210'), run(2, '2025-02-02T00:00:00.000000Z', '999')] })
    expect(c).toMatchObject({ expected: '210.00', run: { id: 1 } })
  })
  it('a bill read mid-month takes its first days from last year and the rest from the kept forecast', () => {
    // 10 days of January at last year's $200 / 31, 18 of February at the kept $280 / 28: 64.52 + 180.00 = 244.52.
    const x: StreamBill = { ...b, id: 9, start: '2025-01-22', end: '2025-02-18', days: 28, months: [{ month: '2025-01', days: 10 }, { month: '2025-02', days: 18 }] }
    const kept = [{ id: 3, madeAt: '2025-01-20T00:00:00.000000Z', months: [{ meterId: 1, t: T(2025, 2), quantity: '1000', amount: '280' }] }]
    expect(billCheck({ ...s, bills: [s.bills![0], x] }, { ...x, keptAt: '2025-02-20T00:00:00.000000Z' }, { ...none, runs: kept })).toMatchObject({ expected: '244.52', run: { id: 3 } })
  })
  it('the parts add to the gap on every bill of an awkward history', () => {
    const x = meter(2022, 2025, (y, m) => [1000 + ((y * 37 + m * 91) % 713), Number((150 + ((y * 53 + m * 17) % 97) / 7).toFixed(2))])
    let n = 0
    for (const bill of x.bills!) {
      const c = billCheck(x, bill, { ...none, units: { electricity: Object.fromEntries(Array.from({ length: 48 }, (_, i) => [T(2022, 1) + i, String((i * 7) % 11)])) } })
      if (!c) continue
      n++
      expect(D(c.units!).plus(c.price!).plus(c.rest).toFixed(2)).toBe(c.gap)
      expect(D(c.actual).minus(c.expected).toFixed(2)).toBe(c.gap)
    }
    expect(n).toBe(36)
  })
  it('has no forecast with no bill a year before', () => expect(billCheck(s, s.bills![0], none)).toBeNull())
})

describe('whether to ask', () => {
  const jump = (k: number) => meter(2022, 2025, (y, m) => [(y === 2025 && m > 9 ? k : 1) * 100 * daysInMonth(y, m), 1])
  const of = (s: Stream) => usual(s, s.bills![s.bills!.length - 1], {})
  it('asks after three months 30% up, not after three as usual', () => {
    expect(of(jump(1.3))).toMatchObject({ out: 'above' })
    expect(of(jump(1))).toMatchObject({ out: null })
  })
  it('judges electricity only', () => expect(of({ ...jump(1.3), service: 'naturalGas' })).toHaveProperty('why'))
})

describe('a late bill', () => {
  const s = meter(2026, 2026, (_, m) => (m <= 3 ? [100, 10] : null))
  s.bills!.forEach((b) => { b.date = new Date(Date.parse(b.end) + 5 * 86400000).toISOString().slice(0, 10) })
  it('is late from the day after its grace', () => {
    expect(lateBills(base([s], '2026-05-16'))).toEqual([])
    expect(lateBills(base([s], '2026-05-17'))).toEqual([{ service: 'electricity', since: '2026-03-31', due: '2026-05-06' }])
  })
  it('is not said of a meter with too few bills to know its pace', () => expect(lateBills(base([{ ...s, bills: s.bills!.slice(0, 2) }], '2027-01-01'))).toEqual([]))
})

describe('a cut in service', () => {
  const cut = (kwh: number): Cut => ({ initiativeId: 1, inService: '2025-01-01', status: 'completed', lines: [{ code: 'EC', words: 'electricity used', quantity: String(kwh), unit: 'kWh', saved: '1', method: 'test' }] })
  const bills = (since: number) => base([meter(2022, 2025, (y, m) => (y < 2025 ? [10000, 1000] : m <= 3 ? [since, 900] : null))])
  // The three months are 90 of 365 days, so a year's saving of 2,433 kWh plans 600 of them and 30,417 plans 7,500.
  it('is too small to see when the plan is inside the range', () => expect(cutVerdict(bills(9800), cut(2433))).toMatchObject({ verdict: 'Too small to see in the bill' }))
  it('is never called delivered when it is that small, however far the bill falls', () => expect(cutVerdict(bills(5000), cut(2433))!.verdict).toBe('Too small to see in the bill'))
  it('is delivered when the bill falls by the plan', () => expect(cutVerdict(bills(10000 - 7400 / 3), cut(30417))!.verdict).toBe('Delivered'))
  it('is not delivered when the bill does not move and the plan is far outside the range', () => expect(cutVerdict(bills(10000), cut(30417))!.verdict).toBe('Not delivered'))
  it('is not judged before three months', () => expect(cutVerdict(base([meter(2022, 2025, (y, m) => (y < 2025 || m < 3 ? [10000, 1000] : null))]), cut(2433))!.verdict).toBe('Not known yet'))
})

describe('the twelve months after the last bill', () => {
  const s = meter(2023, 2025, (y, m) => [100 * daysInMonth(y, m), 10 * daysInMonth(y, m)])
  it('carries last year forward with a range from two years of bills', () => {
    const n = nextTwelve(base([s]), true)
    if (!('months' in n)) throw new Error(n.why)
    expect([n.first, n.amount, n.why, n.monthsBilled, n.kg]).toEqual([T(2026, 1), '3650', null, 36, '18250'])
    expect(D(n.low!).lt(n.amount) && D(n.high!).gt(n.amount)).toBe(true)
  })
  it('shows a plant no range until the test outside housing is passed', () => {
    const n = nextTwelve(base([s]))
    expect(n).toMatchObject({ amount: '3650', low: null, high: null, why: 'No range is shown yet: outside housing, the range has not passed its test.' })
    expect('months' in n && n.months.every((m) => m.amountLow == null && m.quantityHigh == null)).toBe(true)
  })
  it('gives no range under two years, and says why', () => {
    const n = nextTwelve(base([meter(2024, 2025, (y, m) => (y === 2025 || m > 6 ? [100, 10] : null))]))
    if (!('months' in n)) throw new Error(n.why)
    expect([n.low, n.high, n.why]).toEqual([null, null, 'A range needs two years of bills; you have 18 months.'])
  })
  it('gives the same bytes from the same bills', () => expect(JSON.stringify(nextTwelve(base([s])))).toBe(JSON.stringify(nextTwelve(base([JSON.parse(JSON.stringify(s))])))))
  it('has no months when a bill covers a year', () => expect(nextTwelve(base([{ ...s, yearly: { bill: 'A', days: 365 } }]))).toEqual({ why: 'One electricity bill covers 365 days, so the bills give a year and no months.' }))
})
