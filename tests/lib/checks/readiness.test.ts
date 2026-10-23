// The readiness verdicts (lib/checks/readiness.ts), as RIGOUR.md 4 defines
// them: usable (60% or more), partial (under 60%), drifting (usable for some
// meters or facilities, empty for others), subset (absent), dead (present,
// none usable).
import { describe, expect, it } from 'vitest'
import { NEEDS, verdictOf } from '@/lib/checks/readiness'

describe('verdicts', () => {
  it('subset when there is nothing, or the field is never filled', () => {
    expect(verdictOf(0, 0, 0, [])).toBe('subset')
    expect(verdictOf(12, 0, 0, [])).toBe('subset')
  })
  it('dead when the field is there and none of it is usable', () => {
    expect(verdictOf(12, 12, 0, [])).toBe('dead')
  })
  it('usable from 60%, partial under it', () => {
    expect(verdictOf(10, 10, 6, [])).toBe('usable')
    expect(verdictOf(10, 10, 5, [])).toBe('partial')
  })
  it('drifting when one meter is rich and another empty, whatever the total', () => {
    expect(verdictOf(24, 24, 12, [{ records: 12, usable: 12 }, { records: 12, usable: 0 }])).toBe('drifting')
    expect(verdictOf(24, 24, 20, [{ records: 12, usable: 12 }, { records: 12, usable: 8 }])).toBe('usable')
  })
  it('a forecast model needs service periods and quantities; scope 2 needs quantities and the grid region', () => {
    expect(NEEDS.forecast_model).toEqual(['bill.service_period', 'bill.energy_quantity'])
    expect(NEEDS.scope_2).toEqual(['bill.energy_quantity', 'facility.region_code'])
  })
})
