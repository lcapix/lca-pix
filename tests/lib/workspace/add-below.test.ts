/**
 * V1's fix 02499d3 (1.4), carried to V2 (2026-11-03): the step menu names
 * the tier it adds, and the lowest tier (an elemental task) offers none. It
 * offered "Add a task below" on every step, the lowest included.
 */
import { describe, expect, it } from 'vitest'
import { addBelowLabel } from '@/lib/workspace/tier-layout'

describe("the step menu's add item", () => {
  it('names the next tier down, and the lowest tier adds none', () => {
    expect(addBelowLabel('product')).toBe('Add a machine / line below')
    expect(addBelowLabel('operation')).toBe('Add an elemental task below')
    expect(addBelowLabel('elemental_task')).toBeNull()
  })
})
