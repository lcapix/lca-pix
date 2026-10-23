// Depreciation (lib/costing/depreciation.ts) on IRS Publication 946's own
// figures (2025 edition, read 2026-10-23):
//  - straight line: "You divide the $5,100 basis by 17 years to get your $300
//    yearly depreciation deduction" (chapter 1);
//  - the tax book: office furniture, 7-year property, $10,000, placed in
//    service August 11, 2025: $1,429, $2,449, $1,749, $1,249, $893, $892,
//    $893, $446 (chapter 4); 5-year property at Table A-1's 20, 32, 19.2,
//    11.52, 11.52 and 5.76 percent on Example 1's $1,000 basis.
// The management book's part month uses that furniture's own date.
import { describe, expect, it } from 'vitest'
import { byUsage, machineHourRate, macrs, midQuarterApplies, straightLine } from '@/lib/costing/depreciation'

const sum = (xs: Array<{ amount: string }>) => xs.reduce((s, x) => s + Math.round(Number(x.amount) * 100), 0) / 100

describe('straight line (the management book)', () => {
  it("Pub 946's $5,100 over 17 years: $300 a year, $25.00 a month, 204 months", () => {
    const s = straightLine({ cost: '5100.00', salvage: '0.00', life_months: 204, placed_in_service: '2025-01-01' })
    expect(s).toHaveLength(204)
    expect(new Set(s.map((m) => m.amount))).toEqual(new Set(['25.00']))
    expect(s.slice(0, 12).reduce((t, m) => t + Number(m.amount), 0)).toBe(300)
  })

  it('the furniture from August 11: 21 of 31 days in its first month, a part month at the end, adding to $10,000.00 exactly', () => {
    const s = straightLine({ cost: '10000.00', salvage: '0.00', life_months: 84, placed_in_service: '2025-08-11' })
    // 10,000 / 84 x 21/31 = 80.645...
    expect(s[0]).toMatchObject({ period_start: '2025-08-01', period_end: '2025-08-31', amount: '80.65' })
    expect(s).toHaveLength(85)
    expect(s[84]).toMatchObject({ period_start: '2032-08-01', cumulative: '10000.00' })
    expect(sum(s)).toBe(10000)
  })

  it('nothing to depreciate (salvage equal to cost) is no schedule at all', () => {
    expect(straightLine({ cost: '5100.00', salvage: '5100.00', life_months: 204, placed_in_service: '2025-01-01' })).toEqual([])
  })

  it('salvage is kept back; a disposal ends the schedule on its day', () => {
    const s = straightLine({ cost: '5100.00', salvage: '1020.00', life_months: 204, placed_in_service: '2025-01-01' })
    expect(s[0].amount).toBe('20.00')
    expect(s[s.length - 1].cumulative).toBe('4080.00')
    const d = straightLine({ cost: '5100.00', salvage: '0.00', life_months: 204, placed_in_service: '2025-01-01' }, '2025-03-15')
    // January and February whole, then 15 of March's 31 days of $25.00.
    expect(d.map((m) => m.amount)).toEqual(['25.00', '25.00', '12.10'])
  })
})

describe('by usage', () => {
  it("cost less salvage over the expected units, on the running total, never past it", () => {
    const a = { cost: '10000.00', salvage: '0.00', total_units: '14560' }
    // WV0661's 2,080 production hours (DOE ITAC) as one year of a seven-year life at that use.
    expect(byUsage(a, '0', '2080')).toEqual({ amount: '1428.57', cumulative: '1428.57' })
    expect(byUsage(a, '2080', '2080')).toEqual({ amount: '1428.57', cumulative: '2857.14' })
    expect(byUsage(a, '14000', '2080').cumulative).toBe('10000.00')
  })
})

describe('the tax book (MACRS, half-year)', () => {
  it("Pub 946's furniture, 7-year property, $10,000 from 2025", () => {
    expect(macrs('10000.00', '7-year', 2025).map((r) => r.amount)).toEqual(['1429.00', '2449.00', '1749.00', '1249.00', '893.00', '892.00', '893.00', '446.00'])
    expect(macrs('10000.00', '7-year', 2025)[7].tax_year).toBe(2032)
  })
  it("5-year property on Example 1's $1,000 basis", () => {
    expect(macrs('1000.00', '5-year', 2025).map((r) => r.amount)).toEqual(['200.00', '320.00', '192.00', '115.20', '115.20', '57.60'])
  })
  it("the 40% test: the furniture placed in service in August alone does not trip it; the same in November would", () => {
    expect(midQuarterApplies([{ placed_in_service: '2025-08-11', basis: '10000.00' }], '2025-12-31')).toBe(false)
    expect(midQuarterApplies([{ placed_in_service: '2025-11-11', basis: '10000.00' }], '2025-12-31')).toBe(true)
  })
})

describe('machine-hour rate', () => {
  it("a year's straight line over the practical hours: $10,000 over 84 months at WV0661's 2,080 hours a year", () => {
    // 10,000 / 7 / 2,080 = 0.68681318...
    expect(machineHourRate({ cost: '10000.00', salvage: '0.00', life_months: 84 }, '2080')).toBe('0.68681319')
  })
})
