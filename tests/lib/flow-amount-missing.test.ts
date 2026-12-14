import { describe, expect, it } from 'vitest'

import { isBlankQuantity, parseOptionalFlowQuantity } from '@/lib/flow-fields'

// The V1 engine's half (isMissingAmount, the data-quality statement) left with V1's study code (doc 18, 2026-12-14).
describe('a flow with no amount yet (migration 033)', () => {
  it('is blank when absent, null or empty text, and only then', () => {
    for (const v of [null, undefined, '', '   ']) {
      expect(isBlankQuantity(v)).toBe(true)
    }
    for (const v of [0, '0', 0.0013, 'abc', NaN]) {
      expect(isBlankQuantity(v)).toBe(false)
    }
  })

  it('parses a blank as "no amount", a number as itself, and refuses the rest', () => {
    expect(parseOptionalFlowQuantity('')).toEqual({ ok: true, value: null })
    expect(parseOptionalFlowQuantity(null)).toEqual({ ok: true, value: null })
    expect(parseOptionalFlowQuantity('0.0013')).toEqual({ ok: true, value: 0.0013 })
    expect(parseOptionalFlowQuantity(0)).toEqual({ ok: true, value: 0 })
    for (const bad of ['abc', -1, true, NaN, '1e999']) expect(parseOptionalFlowQuantity(bad)).toEqual({ ok: false })
  })
})
