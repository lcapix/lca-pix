// The factor for a bill line (lib/carbon/emissions.ts pick). Her rule, 2026-12-11: a year no loaded edition is in force
// for (NC0656's 2021; the books load eGRID2023 and the 2025 hub, in force from 2023) is counted at the nearest edition
// loaded, and the lookup says so, so screens label it.
import { describe, expect, it } from 'vitest'
import { pick, type Factor } from '@/lib/carbon/emissions'
import { money } from '@/lib/exact-money'

const f = (o: Partial<Factor> & Pick<Factor, 'factor_id' | 'activity' | 'region_code' | 'unit' | 'valid_from'>): Factor => ({
  org_id: 1, scope: 2, scope3_category: null, valid_to: null, source: 'test', basis: 'location', factor_set: null, gwp_set: 'AR6',
  gases: { co2_kg: null, ch4_kg: null, n2o_kg: null, co2e_kg: '0.269' }, per_unit: money('0.269')!, ...o,
}) as Factor

const SRVC = f({ factor_id: 1, activity: 'electricity', region_code: 'SRVC', unit: 'kWh', valid_from: '2023-01-01', factor_set: 'EPA eGRID2023 (GHG Emission Factors Hub 2025, Table 6)' })
const RFCW = f({ factor_id: 2, activity: 'electricity', region_code: 'RFCW', unit: 'kWh', valid_from: '2023-01-01', factor_set: 'EPA eGRID2023 (GHG Emission Factors Hub 2025, Table 6)' })
const GAS = f({ factor_id: 3, activity: 'naturalGas', scope: 1, region_code: null, unit: 'MMBtu', valid_from: '2023-01-01', factor_set: 'EPA GHG Emission Factors Hub 2025' })

describe('pick: the factor in force, else the nearest edition loaded', () => {
  it('a 2023 bill takes the edition in force, with no label', () => {
    const got = pick([SRVC, RFCW], { activity: 'electricity', region: 'SRVC', unit: 'kWh', day: '2023-03-01' })
    expect('factor' in got && got.factor.factor_id).toBe(1)
    expect('factor' in got && got.nearest).toBeUndefined()
  })
  it("a 2021 bill takes its own region's nearest edition and names it", () => {
    const got = pick([SRVC, RFCW], { activity: 'electricity', region: 'SRVC', unit: 'kWh', day: '2021-01-01' })
    expect('factor' in got && got.factor.factor_id).toBe(1)
    expect('factor' in got && got.nearest).toBe('EPA eGRID2023, the nearest edition loaded (none in force on 2021-01-01)')
  })
  it('a 2021 fuel line takes the hub edition loaded and names it', () => {
    const got = pick([GAS], { activity: 'naturalGas', region: null, unit: 'MMBtu', day: '2021-06-01' })
    expect('factor' in got && got.factor.factor_id).toBe(3)
    expect('factor' in got && got.nearest).toBe('EPA GHG Emission Factors Hub 2025, the nearest edition loaded (none in force on 2021-06-01)')
  })
  it('the edition nearest in time wins when two are loaded', () => {
    const old = f({ ...SRVC, factor_id: 4, valid_from: '2019-01-01', valid_to: '2019-12-31', factor_set: 'EPA eGRID2019' })
    const got = pick([old, SRVC], { activity: 'electricity', region: 'SRVC', unit: 'kWh', day: '2021-01-01' })
    expect('factor' in got && got.factor.factor_id).toBe(4)
  })
  it('a region with no edition at all still says why', () => {
    const got = pick([SRVC], { activity: 'electricity', region: 'NWPP', unit: 'kWh', day: '2021-01-01' })
    expect(got).toEqual({ reason: 'no electricity factor in force on 2021-01-01 for NWPP' })
  })
})
