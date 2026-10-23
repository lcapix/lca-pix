// lib/costs/from-flows.ts
// What a step's material and energy cost would be from its flows: the number
// the step panel and the Cost view offer next to the cost that is stored, with
// one click to use it (E14), and what the automatic fill writes after a flow
// changes. The pricing is lib/costs/price-flows (one engine, published rates
// only); this keeps the shape the Cost view and the costs route read.

import { money, toNumber, type MoneyText } from '@/lib/exact-money'
import { priceFlows, type FlowToPrice } from './price-flows'
import type { CostLine } from './cost-basis'

export interface FlowForCost {
  substance: string
  direction: 'input' | 'output'
  quantity: number | null
  unit: string
}

export interface FlowCostSuggestion {
  kind: 'material' | 'energy'
  /** The amount from the priced flows, for showing; null when none could be priced. */
  amount: number | null
  /** The same amount exact (eight places), the one that is stored. */
  exact: MoneyText | null
  lines: CostLine[]
  /** "Argon (no published price…)": flows left out, for the person to cost by hand. */
  noPrice: string[]
}

/** rate_code on a cost built this way, so the Cost view can say where it came from. */
export const FROM_FLOWS = 'flows'

function suggestion(kind: 'material' | 'energy', flows: FlowToPrice[]): FlowCostSuggestion {
  const s = priceFlows(flows)
  return {
    kind,
    amount: toNumber(money(s.totals[kind])),
    exact: s.totals[kind],
    lines: s.priced.filter((p) => p.kind === kind).map((p) => p.line),
    noPrice: [...new Set(s.unpriced.filter((u) => u.kind === kind).map((u) => `${u.substance} (${u.reason})`))],
  }
}

export function materialFromFlows(flows: FlowForCost[]): FlowCostSuggestion {
  return suggestion('material', flows)
}

export function energyFromFlows(flows: FlowForCost[]): FlowCostSuggestion {
  return suggestion('energy', flows)
}

/** Both suggestions for a step's flows. */
export function costsFromFlows(flows: FlowForCost[]): { material: FlowCostSuggestion; energy: FlowCostSuggestion } {
  return { material: materialFromFlows(flows), energy: energyFromFlows(flows) }
}

/**
 * True when the flows' number is worth offering over the stored cost: they
 * differ by half a cent or more (the screen shows cents), or nothing is
 * stored and the flows price to anything at all (a cost under a cent is
 * kept exactly since migrate-201).
 */
export function differsFromStored(stored: number | null, suggested: number | null): boolean {
  if (suggested === null) return false
  if (stored === null) return suggested !== 0
  return Math.abs(stored - suggested) >= 0.005
}
