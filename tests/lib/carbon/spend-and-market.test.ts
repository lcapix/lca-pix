/**
 * Pilot step 4 arithmetic, on published figures only. Spend: a 2024 dollar in
 * the spend factors' 2022 dollars by the CPI-U annual averages BLS prints
 * (292.655 for 2022, 313.689 for 2024), times EPA's v1.3 factor for NAICS
 * 332813, electroplating (0.382 kg CO2e per 2022 USD, with margins).
 * Market-based scope 2: the quality criteria a certificate's record can show.
 */
import { describe, expect, it } from 'vitest'
import { money, toDb } from '@/lib/exact-money'
import { instrumentProblems, toUsd2022 } from '@/lib/carbon/emissions'

const CPI = new Map([[2022, money('292.655')!], [2024, money('313.689')!]])

describe('spend in 2022 dollars', () => {
  it('a 2024 dollar is 292.655 / 313.689 of a 2022 dollar, and at 0.382 kg per 2022 dollar', () => {
    const usd = toUsd2022(money(1)!, 2024, CPI)!
    expect(toDb(usd, 6)).toBe('0.932946')
    expect(toDb(usd.times(money('0.382')!), 6)).toBe('0.356385')
  })

  it('a year with no CPI-U average yet has no conversion, never a guess', () => {
    expect(toUsd2022(money(1)!, 2026, CPI)).toBeNull()
  })
})

describe('a certificate against the quality criteria', () => {
  const ok = { kind: 'certificate', retired_on: '2024-12-31', retired_for_plant: true, generation_year: 2024, generation_country: 'US' }
  const year = { from: '2024-01-01', to: '2024-12-31' }
  it('passes when retired for the plant, generated in the year, in the US or Canada', () => {
    expect(instrumentProblems(ok, year)).toEqual([])
    expect(instrumentProblems({ ...ok, generation_country: 'CA' }, year)).toEqual([])
  })
  it('says what fails, in words', () => {
    expect(instrumentProblems({ ...ok, retired_for_plant: false }, year)).toEqual(["not retired on the plant's behalf"])
    expect(instrumentProblems({ ...ok, generation_year: 2022 }, year)).toEqual(['generated in 2022, outside the reporting year 2024'])
    expect(instrumentProblems({ ...ok, generation_country: 'DE' }, year)).toEqual(['generated in DE, outside the US and Canada market'])
  })
  it("a utility's own rate has no criteria of its own here", () => {
    expect(instrumentProblems({ ...ok, kind: 'utility_rate', retired_on: null, retired_for_plant: false }, year)).toEqual([])
  })
})
