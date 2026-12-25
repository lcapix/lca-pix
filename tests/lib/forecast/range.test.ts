/** S2 and S3: the hand answers of docs/testing/v2-sprint/T1.md, sections 1 and 2, written before this ran. */
import { describe, expect, it } from 'vitest'
import { D, daysInMonth } from '@/lib/forecast/changes'
import { lastYearOf, moves, monthNo, rangeFactor, ratesOf, spreadOf, threeMonths, type Rates } from '@/lib/forecast/range'

/** Every month of these years at one daily rate each. */
const at = (perDay: Record<number, number>): Rates => new Map(Object.entries(perDay).flatMap(([y, r]) => Array.from({ length: 12 }, (_, m) => [monthNo(Number(y), m + 1), D(r)] as const)))

describe('last year\'s same month', () => {
  it('is the latest year with half the month billed', () => {
    expect(lastYearOf({ '2023': { days: 31 }, '2024': { days: 31 } }, 7)).toBe('2024')
    expect(lastYearOf({ '2023': { days: 31 }, '2024': { days: 9 } }, 1)).toBe('2023')
    expect(lastYearOf({ '2023': { days: 5 }, '2024': { days: 9 } }, 1)).toBe('2024')
    expect(lastYearOf({ '2023': { days: 9 }, '2024': { days: 5 } }, 1)).toBe('2023')
    expect(lastYearOf({}, 1)).toBeNull()
  })
})

describe('the range', () => {
  const r = at({ 2022: 100, 2023: 110, 2024: 121 })
  it('is the hand answer for three steady years', () => {
    const s = spreadOf(r, moves(r), monthNo(2025, 1))
    if ('why' in s) throw new Error(s.why)
    expect(s.n).toBe(24)
    const f = rangeFactor(s, 'quantity', 'month')
    expect(D(121).div(f).toFixed(3)).toBe('97.672')
    expect(D(121).times(f).toFixed(3)).toBe('149.900')
    expect(rangeFactor(s, 'quantity', 'year').toFixed(6)).toBe('1.104861')
  })
  it('is not given under two years, and says why', () => {
    const short = new Map([...r].filter(([t]) => t > monthNo(2023, 1)))
    expect(spreadOf(short, moves(short), monthNo(2025, 1))).toEqual({ months: 23, why: 'A range needs two years of bills; you have 23 months.' })
  })
  it('never reads the month it is for, nor one after it', () => {
    const later = new Map([...r, ...at({ 2025: 900 })])
    expect(JSON.stringify(spreadOf(later, moves(later), monthNo(2025, 1)))).toBe(JSON.stringify(spreadOf(r, moves(r), monthNo(2025, 1))))
  })
  it('leaves out a month its bills cover less than half of', () => {
    const y = (days: number) => ({ days, quantity: String(days * 10), amount: '1' })
    const rates = ratesOf({ months: { '01': { days: 41, quantity: '0', amount: '0', byYear: {}, years: { '2024': y(31), '2025': y(10) } } } }, 'quantity')
    expect([...rates].map(([t, x]) => [t, x.toFixed()])).toEqual([[monthNo(2024, 1), '10']])
    expect(daysInMonth(2024, 1)).toBe(31)
  })
})

describe('three months of kWh', () => {
  const steady = at({ 2022: 100, 2023: 100, 2024: 100 })
  const with3 = (x: number) => new Map([...steady, ...[1, 2, 3].map((m) => [monthNo(2025, m), D(x)] as const)])
  const check = (rates: Rates, less = D(0)) => { const a = threeMonths(rates, moves(rates), monthNo(2025, 1), less); if ('why' in a) throw new Error(a.why); return a }
  // By hand: a steady meter's spread is the prior's alone, sqrt(100 x 0.10865^2 / 124) = 0.0975698; the limits are
  // 300 x exp(1.35 x 0.0975698) = 342.24 and 300 / exp(2.69 x 0.0975698) = 230.75.
  it('is called out above the limit and not under it', () => {
    expect(check(with3(100)).high.toFixed(2)).toBe('342.24')
    expect(check(with3(100)).low.toFixed(2)).toBe('230.75')
    expect(check(with3(114)).out).toBeNull()
    expect(check(with3(115)).out).toBe('above')
    expect(check(with3(76)).out).toBe('below')
  })
  it('takes off what the units made explain', () => {
    expect(check(with3(130), D(90)).out).toBeNull()
  })
  it('says why when the months are not there', () => {
    expect(threeMonths(steady, moves(steady), monthNo(2024, 11))).toHaveProperty('why')
  })
})
