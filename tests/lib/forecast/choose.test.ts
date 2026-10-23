// The best set under a cash budget (lib/forecast/choose.ts) on WV0661's 11
// recommendations (DOE ITAC, FY2024: cost, and the assessors' savings a year),
// with the $16,677 the plant spent on the seven it implemented. The answer is
// checked against every one of the 2,048 subsets (the hand solution, by
// exhaustion), and set beside what the plant chose.
import { describe, expect, it } from 'vitest'
import { bestSet, type Candidate } from '@/lib/forecast/choose'
import { WV0661 } from '../../fixtures/wv0661'

const candidates: Candidate[] = WV0661.recommendations.map((r) => ({
  id: r.superId,
  cost: r.costCents!,
  value: r.resources.reduce((t, x) => t + (x.savedCents ?? 0), 0),
}))
const spent = WV0661.recommendations.filter((r) => r.implemented).reduce((t, r) => t + r.costCents!, 0)

function byExhaustion(budget: number) {
  let best = { value: -1, cost: 0, set: [] as string[] }
  for (let mask = 0; mask < 1 << candidates.length; mask++) {
    const inSet = candidates.filter((_, i) => (mask >> i) & 1)
    const cost = inSet.reduce((t, c) => t + c.cost, 0)
    if (cost > budget) continue
    const value = inSet.reduce((t, c) => t + c.value, 0)
    if (value > best.value || (value === best.value && cost < best.cost)) best = { value, cost, set: inSet.map((c) => c.id).sort() }
  }
  return best
}

describe("the plant's own cash, $16,677, spent best", () => {
  it('saves $8,529 a year on $15,384: seven recommendations, matching every subset tried', () => {
    expect(spent).toBe(1667700)
    const got = bestSet(candidates, spent)
    const hand = byExhaustion(spent)
    expect([got.value, got.cost, got.chosen]).toEqual([hand.value, hand.cost, hand.set])
    expect([got.value, got.cost]).toEqual([852900, 1538400])
    expect(got.chosen).toEqual(['WV066102', 'WV066105', 'WV066106', 'WV066108', 'WV066109', 'WV066110', 'WV066111'])
  })
  it('what the plant chose saves $5,769 a year for the same money', () => {
    const chose = WV0661.recommendations.filter((r) => r.implemented).reduce((t, r) => t + r.resources.reduce((s, x) => s + (x.savedCents ?? 0), 0), 0)
    expect(chose).toBe(576900)
  })
  it('agrees with exhaustion at every budget from $0 to all eleven, in $1,000 steps', () => {
    const all = candidates.reduce((t, c) => t + c.cost, 0)
    for (let b = 0; b <= all + 100000; b += 100000) {
      const got = bestSet(candidates, b)
      const hand = byExhaustion(b)
      expect([got.value, got.cost], `budget ${b}`).toEqual([hand.value, hand.cost])
    }
  })
})
