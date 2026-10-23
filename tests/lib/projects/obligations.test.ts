// Obligations (lib/projects/obligations.ts) on published figures: WVDEP says
// individual WV/NPDES permits carry annual permit fees from $50 to $5,000
// (dep.wv.gov, Individual Permits, read 2026-10-23); an NPDES permit runs
// for a fixed term of no more than five years (40 CFR 122.46(a)). The fee at
// the top of the range, from July 1, 2024, for one five-year term, valued at
// 5% (lcpy's example rate): 5,000 x (1 + 1/1.05 + 1/1.05^2 + 1/1.05^3 + 1/1.05^4).
import { describe, expect, it } from 'vitest'
import { schedule, value, yearsBetween } from '@/lib/projects/obligations'

const permit = {
  obligation_id: 1,
  obligation_name: 'WV/NPDES individual permit, annual fee',
  kind: 'permit',
  authority: 'WVDEP',
  amount: '5000.00',
  currency: 'USD',
  every_months: 12,
  starts_on: '2024-07-01',
  ends_on: '2029-06-30',
  end_basis: 'NPDES permit term, at most five years (40 CFR 122.46(a))',
  recovered: '0.00',
  recovered_basis: null,
  source: 'WVDEP: annual permit fees $50 to $5,000 (the top of the range)',
}

describe('a permit fee for one five-year term', () => {
  it('five annual fees, July 2024 to July 2028', () => {
    expect(schedule(permit, '2024-07-01', '2029-06-30').map((r) => r.on)).toEqual(['2024-07-01', '2025-07-01', '2026-07-01', '2027-07-01', '2028-07-01'])
  })
  it('present value at 5% on July 1, 2024: $22,729.75', () => {
    expect(value(permit, { as_of: '2024-07-01', rate: '0.05' }).present_value).toBe('22729.75')
  })
  it('what is recovered comes off each fee', () => {
    const shared = { ...permit, recovered: '5000.00', recovered_basis: 'probe: all of it' }
    expect(value(shared, { as_of: '2024-07-01', rate: '0.05' }).present_value).toBe('0.00')
  })
})

describe('no end the data supports', () => {
  it('valued over horizons, none of them an end date', () => {
    const open = { ...permit, ends_on: null, end_basis: null }
    const v = value(open, { as_of: '2024-07-01', rate: '0.05', horizon_years: 5 })
    expect(v.present_value).toBeNull()
    expect(v.end_basis).toMatch(/no end the data supports/)
    expect(v.horizons!.map((h) => [h.years, h.occurrences])).toEqual([[1, 1], [5, 5], [10, 10], [20, 20]])
    expect(v.horizons!.find((h) => h.years === 5)!.present_value).toBe('22729.75')
  })
})

describe('time in years', () => {
  it('whole months over twelve, the part month by its days', () => {
    expect(yearsBetween('2024-07-01', '2025-07-01').toString()).toBe('1')
    expect(yearsBetween('2024-01-01', '2024-01-16').toFixed(6)).toBe((15 / 31 / 12).toFixed(6))
  })
})
