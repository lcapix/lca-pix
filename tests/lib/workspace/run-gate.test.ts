import { describe, expect, it } from 'vitest'
import { FU_REASON, functionalUnitSet, workspaceRunGate } from '@/lib/workspace/run-gate'

describe('one run rule (2026-10-22)', () => {
  it('a blank or whitespace functional unit is not set', () => {
    expect(functionalUnitSet('1 bike frame')).toBe(true)
    for (const v of ['', '   ', null, undefined]) expect(functionalUnitSet(v)).toBe(false)
  })

  it('the functional unit comes first, then a step, then a counted flow', () => {
    expect(workspaceRunGate({ fuSet: false, stepCount: 3, countedFlows: 5 })).toEqual({
      canRun: false,
      blocker: 'functional-unit',
      reason: FU_REASON,
    })
    expect(workspaceRunGate({ fuSet: true, stepCount: 0, countedFlows: 0 }).reason).toBe('Add a step first')
    expect(workspaceRunGate({ fuSet: true, stepCount: 2, countedFlows: 0 }).reason).toBe('Add a counted flow first')
    expect(workspaceRunGate({ fuSet: true, stepCount: 2, countedFlows: 1 })).toEqual({ canRun: true, blocker: null, reason: null })
  })
})
