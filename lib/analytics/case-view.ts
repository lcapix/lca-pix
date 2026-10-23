// The per-case analytics page in the new design (V2 Phase 2h; Shreya,
// 2026-10-22: the commercial version keeps per-case analysis): what the page
// shows for one assessed case, worked out here so it can be tested without a
// screen. Impacts keep their sign; a total shares out only over what it is
// made of, and a cost of zero is shown as zero, not left out.

import { findGwpCategory, gwpUnit } from './derive'
import type { AssessmentData, CostBreakdown } from './types'

export interface Hotspot {
  name: string
  type: string
  value: number
  /** Of the case's climate result, 0 to 1 (RIGOUR.md 2.8); null when the result is 0. */
  share: number | null
}

/** The steps that carry the climate result, largest magnitude first. */
export function climateHotspots(d: AssessmentData, top = 8): { unit: string; total: number; rows: Hotspot[] } {
  const gwp = findGwpCategory(d.categories)
  const unit = gwpUnit(d.categories)
  if (!gwp) return { unit, total: 0, rows: [] }
  const rows = d.components
    .map((c) => ({ name: c.component_name, type: c.component_type, value: c.impacts.find((i) => i.category_name === gwp.category_name)?.impact_value ?? 0 }))
    .filter((r) => r.value !== 0)
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
    .slice(0, top)
    .map((r) => ({ ...r, share: gwp.impact_value ? r.value / gwp.impact_value : null }))
  return { unit, total: gwp.impact_value, rows }
}

export const COST_KINDS: Array<{ key: keyof CostBreakdown; label: string }> = [
  { key: 'material', label: 'Material' },
  { key: 'labor', label: 'Labor' },
  { key: 'energy', label: 'Energy' },
  { key: 'transport', label: 'Transport' },
  { key: 'equipment', label: 'Equipment' },
  { key: 'overhead', label: 'Overhead' },
]

/** The case's cost by kind, each with its share of the total; empty when nothing is costed. */
export function costRows(c: CostBreakdown): Array<{ label: string; amount: number; share: number | null }> {
  const total = COST_KINDS.reduce((t, k) => t + (Number(c[k.key]) || 0), 0)
  if (!total) return []
  return COST_KINDS.map((k) => {
    const amount = Number(c[k.key]) || 0
    return { label: k.label, amount, share: amount / total }
  })
}

/** Climate result per dollar of cost, when both are there ("2.81 kg CO₂-eq per $"). */
export function carbonPerDollar(d: AssessmentData): number | null {
  const cost = COST_KINDS.reduce((t, k) => t + (Number(d.costs[k.key]) || 0), 0)
  return cost > 0 && d.totalScore ? d.totalScore / cost : null
}
