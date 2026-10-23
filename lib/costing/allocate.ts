// Allocation and activity rates (V2 Phase 3b and 3c; ARCHITECTURE.md 5 steps
// 2 and 3; decision D11: cost and carbon may allocate by different keys).
//
// A period's cost sits on the cost centres its journal lines name. A rule
// moves one centre's cost (all of it, or one account's, such as demand
// charges) to other centres in proportion to a key: floor area, headcount,
// metered kWh, a share of the monthly peak, labour hours. A share kept on the
// source centre stays there (base load stays on the facility). Rules run in
// order, so a service centre that receives cost passes it on (step-down).
//
// Exact: each share is the pool times its key over the keys' total, rounded
// half up to the cent, and the last share takes what rounding left, so the
// parts add to the whole. After every run the centres add back to the ledger
// in every currency, or the run says by how much they do not (a bug, shown,
// never a rounding note).
//
// An activity rate is a centre's pool over its practical capacity (Kaplan's
// time-driven ABC: what the centre can do, not what it did); the capacity it
// did not use, at that rate, is unused capacity and stays its own line.

import { money, sum, toDb, type Money } from '@/lib/exact-money'

export interface PoolLine {
  cost_center_id: number
  account_id: number
  currency: string
  /** Debits less credits on the centre and account in the period, exact text. */
  amount: string
}

export interface Rule {
  rule_id: number
  from_center_id: number
  /** Null: everything on the centre; else only these accounts' cost. */
  account_ids: number[] | null
  /** Key quantities per receiving centre (the source itself may keep a share). */
  shares: Array<{ to_center_id: number; key: number }>
}

export interface Moved {
  rule_id: number
  from_center_id: number
  to_center_id: number
  account_id: number
  currency: string
  amount: string
}

export interface AllocationResult {
  lines: PoolLine[]
  moved: Moved[]
  /** Per currency: the ledger's total, the centres' total after, and the difference (zero, or a bug). */
  reconciliation: Array<{ currency: string; ledger: string; allocated: string; difference: string }>
}

const key = (c: number, a: number, cur: string) => `${c}|${a}|${cur}`

/** Split `amount` by the keys, exact to the cent, the last share taking the rounding. */
export function splitByKeys(amount: Money, keys: number[], places = 2): Money[] {
  const total = keys.reduce((t, k) => t + k, 0)
  if (!(total > 0)) throw new Error('A rule needs keys that add to more than zero.')
  let given = money(0)!
  return keys.map((k, i) => {
    const part = i === keys.length - 1 ? amount.minus(given) : amount.times(money(k)!).div(money(total)!).toDecimalPlaces(places)
    given = given.plus(part)
    return part
  })
}

/** Apply the rules in order to the period's pool: money to the cent, or kg CO2e (carbon runs) to the gram (`places` 3). */
export function allocate(pool: PoolLine[], rules: Rule[], places = 2): AllocationResult {
  const book = new Map<string, Money>()
  for (const l of pool) {
    const k = key(l.cost_center_id, l.account_id, l.currency)
    book.set(k, (book.get(k) ?? money(0)!).plus(money(l.amount)!))
  }
  const moved: Moved[] = []
  for (const r of rules) {
    for (const [k, amt] of [...book]) {
      const [c, a, cur] = k.split('|')
      if (Number(c) !== r.from_center_id) continue
      if (r.account_ids && !r.account_ids.includes(Number(a))) continue
      if (amt.isZero()) continue
      const parts = splitByKeys(amt, r.shares.map((s) => s.key), places)
      book.set(k, money(0)!)
      r.shares.forEach((s, i) => {
        const to = key(s.to_center_id, Number(a), cur)
        book.set(to, (book.get(to) ?? money(0)!).plus(parts[i]))
        if (s.to_center_id !== r.from_center_id) {
          moved.push({ rule_id: r.rule_id, from_center_id: r.from_center_id, to_center_id: s.to_center_id, account_id: Number(a), currency: cur, amount: toDb(parts[i], places)! })
        }
      })
    }
  }
  const lines = [...book]
    .filter(([, v]) => !v.isZero())
    .map(([k, v]) => {
      const [c, a, cur] = k.split('|')
      return { cost_center_id: Number(c), account_id: Number(a), currency: cur, amount: toDb(v, places)! }
    })
  const currencies = [...new Set(pool.map((l) => l.currency))]
  const reconciliation = currencies.map((cur) => {
    const ledger = sum(pool.filter((l) => l.currency === cur).map((l) => l.amount)) ?? money(0)!
    const allocated = sum(lines.filter((l) => l.currency === cur).map((l) => l.amount)) ?? money(0)!
    return { currency: cur, ledger: toDb(ledger, places)!, allocated: toDb(allocated, places)!, difference: toDb(ledger.minus(allocated), places)! }
  })
  return { lines, moved, reconciliation }
}

export interface ActivityRate {
  cost_center_id: number
  currency: string
  pool: string
  driver: string
  practical_capacity: number
  used: number
  /** Pool over practical capacity, per unit of the driver, eight places. */
  rate: string
  /** What the used capacity carries, and what the rest costs (unused capacity). */
  used_cost: string
  unused_cost: string
}

/**
 * A centre's activity rate and unused capacity. Used above capacity is
 * refused: the capacity is wrong, and a negative unused cost would hide it
 * (RIGOUR.md 2.9: no silent floors).
 */
export function activityRate(
  centre: { cost_center_id: number; currency: string; pool: string },
  capacity: { driver: string; practical_capacity: number; used: number },
  /** Money to the cent; kg CO2e (a carbon run) to the gram. */
  places = 2,
): ActivityRate {
  if (!(capacity.practical_capacity > 0)) throw new Error('Practical capacity is more than zero.')
  if (capacity.used > capacity.practical_capacity) {
    throw new Error(`The centre used ${capacity.used} ${capacity.driver} of a practical capacity of ${capacity.practical_capacity}: the capacity is too low.`)
  }
  const pool = money(centre.pool)!
  const rate = pool.div(money(capacity.practical_capacity)!)
  const used = rate.times(money(capacity.used)!).toDecimalPlaces(places)
  return {
    cost_center_id: centre.cost_center_id,
    currency: centre.currency,
    pool: toDb(pool, places)!,
    driver: capacity.driver,
    practical_capacity: capacity.practical_capacity,
    used: capacity.used,
    rate: toDb(rate)!,
    used_cost: toDb(used, places)!,
    unused_cost: toDb(pool.minus(used), places)!,
  }
}
