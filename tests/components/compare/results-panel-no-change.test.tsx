// @vitest-environment jsdom
/**
 * V1's fix 30a68f9, carried to V2 (2026-11-03): Compare's change chart draws
 * no bar for a category with no change to compute. A base of zero has no
 * percentage change; it was drawn as 0%, which reads as "no change". It is
 * now named under the chart instead.
 */
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ResultsPanel } from '@/components/lcapix/compare/results-panel'

// The chart measures its box; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as any

const run = { runId: 1, method: 'TRACI 2.1', region: 'US', runDate: '2026-11-03', reason: 'latest', stale: false, perFuScale: 1, functionalUnit: null, hasSnapshot: true, resultsSource: 'snapshot', costsSource: 'run' }
const caseOf = (caseId: string, name: string, isBase: boolean, totals: Array<[string, number]>) =>
  ({
    caseId, name, type: isBase ? 'base' : 'comparative', isBase, run, status: 'complete',
    totals: totals.map(([category, value]) => ({ category, unit: 'kg CO2 eq', value, flowCount: 1 })),
    byStep: [], flows: [], costs: [],
  }) as any

describe('the change chart', () => {
  it('names a category whose base is zero under the chart, and does not draw it', () => {
    const cases = [caseOf('b', 'Base', true, [['Global warming', 10], ['Ozone depletion', 0]]), caseOf('c', 'Copy', false, [['Global warming', 8], ['Ozone depletion', 5]])]
    render(<ResultsPanel cases={cases} baseId="b" />)
    expect(screen.getByText(/Not drawn, no change to compute .*: Ozone depletion\./)).toBeTruthy()
  })
})
