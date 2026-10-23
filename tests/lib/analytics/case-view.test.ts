import { describe, expect, it } from 'vitest'
import { carbonPerDollar, climateHotspots, costRows } from '@/lib/analytics/case-view'
import { EMPTY_COSTS } from '@/lib/analytics/constants'
import type { AssessmentData } from '@/lib/analytics/types'

// The shape the analytics page receives for one assessed case.
const run = (gw: number, steps: Array<[string, number]>, costs: Partial<typeof EMPTY_COSTS> = {}): AssessmentData => ({
  caseId: '1',
  caseName: 'Base case',
  caseType: 'base',
  categories: [
    { category_name: 'Global Warming', impact_value: gw, unit: 'kg CO2 eq' },
    { category_name: 'Acidification', impact_value: 0.01, unit: 'kg SO2 eq' },
  ],
  components: steps.map(([name, v]) => ({ component_name: name, component_type: 'operation', impacts: [{ category_name: 'Global Warming', impact_value: v }] })),
  totalScore: gw,
  costs: { ...EMPTY_COSTS, ...costs },
})

describe('the analytics page for one case', () => {
  it('hotspots: largest magnitude first, a credit keeps its sign, shares of the case result', () => {
    const h = climateHotspots(run(1.5, [['Cut', 1.6], ['Scrap credit', -0.2], ['Pack', 0.1], ['Idle', 0]]))
    expect(h.rows.map((r) => [r.name, r.value])).toEqual([['Cut', 1.6], ['Scrap credit', -0.2], ['Pack', 0.1]])
    expect(h.rows[0].share).toBeCloseTo(1.6 / 1.5, 10)
  })

  it('a run with no climate category has no hotspots', () => {
    const d = run(1, [['Cut', 1]])
    d.categories = d.categories.filter((c) => c.category_name !== 'Global Warming')
    expect(climateHotspots(d).rows).toEqual([])
  })

  it('cost by kind with shares; nothing costed is empty; climate per dollar needs both', () => {
    const rows = costRows({ ...EMPTY_COSTS, material: 0.76, labor: 0.5 })
    expect(rows.find((r) => r.label === 'Material')).toMatchObject({ amount: 0.76 })
    expect(rows.reduce((t, r) => t + (r.share ?? 0), 0)).toBeCloseTo(1, 10)
    expect(costRows({ ...EMPTY_COSTS })).toEqual([])
    expect(carbonPerDollar(run(1.5, [], { material: 0.75 }))).toBeCloseTo(2, 10)
    expect(carbonPerDollar(run(1.5, []))).toBeNull()
  })
})
