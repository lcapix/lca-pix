// The best set of improvements under a cash budget (V2 Phase 6; finding 4:
// the barrier is cash, not return). A 0/1 choice: each candidate is in or
// out, the costs in the set stay within the budget, and the set's value (a
// year's savings, or NPV) is as large as it can be. Exact: branch and bound
// over whole cents, bounded by the best fractional fill, so tens of
// candidates solve at once; ties go to the cheaper set, then the earlier ids.

export interface Candidate {
  id: string
  /** Cost in whole cents. */
  cost: number
  /** Value in whole cents (a year's savings, or NPV); a candidate worth nothing or less is never chosen. */
  value: number
}

export function bestSet(candidates: Candidate[], budget: number): { chosen: string[]; cost: number; value: number } {
  for (const c of [...candidates, { id: 'budget', cost: budget, value: 0 }]) {
    if (!Number.isSafeInteger(c.cost) || c.cost < 0 || !Number.isSafeInteger(c.value)) throw new Error(`${c.id}: costs and values in whole cents`)
  }
  // Free and worth something: always in. Worth nothing: never.
  const free = candidates.filter((c) => c.cost === 0 && c.value > 0)
  const items = candidates
    .filter((c) => c.cost > 0 && c.value > 0 && c.cost <= budget)
    .sort((a, b) => b.value * a.cost - a.value * b.cost || a.cost - b.cost || a.id.localeCompare(b.id))
  let best = { value: -1, cost: 0, set: [] as number[] }
  const take: number[] = []
  const bound = (i: number, room: number, value: number) => {
    let v = value
    for (let k = i; k < items.length && room > 0; k++) {
      if (items[k].cost <= room) {
        room -= items[k].cost
        v += items[k].value
      } else {
        v += (items[k].value * room) / items[k].cost
        room = 0
      }
    }
    return v
  }
  const search = (i: number, room: number, value: number, cost: number) => {
    if (value > best.value || (value === best.value && cost < best.cost)) best = { value, cost, set: [...take] }
    if (i === items.length || bound(i, room, value) < best.value) return
    if (items[i].cost <= room) {
      take.push(i)
      search(i + 1, room - items[i].cost, value + items[i].value, cost + items[i].cost)
      take.pop()
    }
    search(i + 1, room, value, cost)
  }
  search(0, budget, 0, 0)
  const chosen = [...free.map((c) => c.id), ...best.set.map((k) => items[k].id)].sort()
  return { chosen, cost: best.cost, value: best.value + free.reduce((t, c) => t + c.value, 0) }
}
