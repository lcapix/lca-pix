import { describe, expect, it } from 'vitest'
import { STARTING_CHART, UNCATEGORISED_TRANSFERS } from '@/lib/ledger/starting-chart'

describe('starting chart cost categories', () => {
  it('gives every expense account a category except the two transfers', () => {
    const bare = STARTING_CHART.filter((a) => a.type === 'expense' && !a.category).map((a) => a.number)
    expect(bare.sort()).toEqual([...UNCATEGORISED_TRANSFERS].sort())
    expect(STARTING_CHART.find((a) => a.number === '5050')?.category).toBeUndefined()
    expect(STARTING_CHART.find((a) => a.number === '5900')?.category).toBeUndefined()
    expect(STARTING_CHART.find((a) => a.number === '5200')?.category).toBe('electricity')
    expect(STARTING_CHART.find((a) => a.number === '1000')?.category).toBeUndefined()
  })
})
