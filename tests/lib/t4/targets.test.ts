/** T4, C3: a target's path, its actuals and its gap against the hand answer (tests/lib/t4/hand.ts). */
import { describe, expect, it } from 'vitest'
import { targetSums, type Actual, type Target } from '@/lib/site/targets'
import { TARGET as H } from './hand'

const t: Target = { baseYear: H.baseYear, targetYear: H.targetYear, cutPercent: H.cut, typedBaseKg: null, baseSource: null }
const actuals: Actual[] = [{ year: 2022, kg: H.base, months: 12 }, { year: 2023, kg: '400000', months: 5 }, { year: 2024, kg: H.actual2024, months: 12 }]
const cut = { id: 'a', name: 'New compressor', kg: H.acceptedCuts, from: '2025-06-01' }

describe('a carbon target', () => {
  it('path, actual, gap', () => {
    const s = targetSums(t, actuals, [cut], 2025)
    expect([s.baseKg, s.endKg, s.whereKg, s.gapKg, s.latest]).toEqual([H.base, H.end, H.where, H.gap, 2024])
    expect(s.years.find((y) => y.year === 2024)).toEqual({ year: 2024, pathKg: H.path2024, actualKg: H.actual2024, months: 12, why: null, overKg: H.overPath })
  })
  it('a part year and a year with no bills have no actual, never a zero', () => {
    const s = targetSums(t, actuals, [], 2025)
    expect(s.years.find((y) => y.year === 2023)).toMatchObject({ actualKg: null, months: 5, overKg: null })
    expect(s.years.find((y) => y.year === 2025)).toMatchObject({ actualKg: null, months: 0, overKg: null })
  })
  it('a base year not whole in the records gives no path and says why; a typed one is used', () => {
    const none = targetSums({ ...t, baseYear: 2021 }, actuals, [cut], 2025)
    expect([none.baseKg, none.endKg, none.gapKg, none.baseWhy]).toEqual([null, null, null, 'no bills for 2021 in the records'])
    expect(targetSums({ ...t, baseYear: 2023 }, actuals, [], 2025).baseWhy).toBe('the records hold 5 of 12 months of 2023')
    expect(targetSums({ ...t, typedBaseKg: H.base, baseSource: "last year's report" }, [actuals[2]], [cut], 2025).gapKg).toBe(H.gap)
  })
  it('a year with energy that could not be counted is not used', () => {
    const s = targetSums(t, [{ ...actuals[0], why: '1 energy or refrigerant line is not counted' }, actuals[2]], [], 2025)
    expect([s.baseKg, s.baseWhy]).toEqual([null, '1 energy or refrigerant line is not counted in 2022'])
  })
  it('a cut already saving in the latest full year is not taken off twice', () => {
    const s = targetSums(t, actuals, [{ ...cut, from: '2024-01-01' }], 2025)
    expect([s.cutsKg, s.whereKg, s.already.length]).toEqual(['0', H.actual2024, 1])
  })
})
