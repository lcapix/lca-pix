// What a step-level change would do to cost and to climate impact (2026-10-22,
// Magic Insights). Candidates come from the case itself: for the flows that
// carry the most climate impact, use 10% less of it, or swap it for another
// substance in its family (the catalogue's variant_of). Each candidate is
// worked out by the real engine: inside one database transaction, the change
// is applied under a savepoint, the case is calculated, and the savepoint is
// rolled back, so the impact is exactly what a run would report and nothing
// is kept. The cost side uses the one pricing engine (published rates only).
//
// A swap whose substance has no climate factor in the method, or whose unit
// does not convert, would look like a saving only because the flow drops out
// of the count: it is not offered, and the reason is returned instead.

import type { Connection } from '@/lib/db'
import { calculateCaseImpacts, type LCAResult } from '@/lib/lca-engine'
import { isPriced, priceFlow } from '@/lib/costs/price-flows'
import { money, toNumber, type Money } from '@/lib/exact-money'
import { execOn, type Exec } from '@/lib/costs/flow-costs'
import { isClimate } from '@/lib/workspace/inventory'

export type ChangeKind = 'cut' | 'swap'

/** One change to one flow: use `share` less of it, or swap its substance. */
export interface Change {
  kind: ChangeKind
  flow_id: number
  /** cut: the fraction taken off (0.1 = 10% less). */
  share?: number
  /** swap: the substance put in its place (same family). */
  to_substance_id?: number
}

export interface ChangeCandidate extends Change {
  label: string
  step: { id: number; name: string }
  substance: string
  to_substance?: string
}

export interface ChangeResult extends ChangeCandidate {
  impact: { before: number; after: number; delta: number; unit: string; category: string }
  /** Dollars at published prices; null where either side has no price, with the reason. */
  cost: { before: number | null; after: number | null; delta: number | null; note: string | null }
  /** Dollars per tonne CO2e avoided (negative: the change saves money too); null when it cannot be said. */
  per_tonne: number | null
}

export interface SkippedChange {
  label: string
  reason: string
}

/** The most-impact flows that get candidates, and the siblings tried per flow. */
export const TOP_FLOWS = 6
export const SWAPS_PER_FLOW = 4
export const CUT_SHARE = 0.1

type FlowRow = {
  flow_id: number
  component_id: number
  component_name: string
  substance_id: number
  substance_name: string
  variant_of: number | null
  flow_type: 'input' | 'output'
  quantity: number | null
  unit: string
}

const execOf = (conn: Connection): Exec => execOn(conn as any)

/** The case's climate total, and each flow's climate contribution, from one engine pass. */
function climateOf(result: LCAResult): { total: number; unit: string; category: string; byFlow: Map<number, number>; excluded: Set<number> } {
  const total = result.total_impacts.find((t) => isClimate(t.category_name))
  const byFlow = new Map<number, number>()
  const excluded = new Set<number>()
  for (const r of result.component_results) {
    for (const id of r.excluded_flow_ids ?? []) excluded.add(Number(id))
    for (const c of r.flow_contributions) {
      if (isClimate(c.category_name)) byFlow.set(c.flow_id, (byFlow.get(c.flow_id) ?? 0) + c.impact_contribution)
    }
  }
  return {
    total: total?.impact_value ?? 0,
    unit: total?.unit ?? 'kg CO2 eq',
    category: total?.category_name ?? 'Global warming',
    byFlow,
    excluded,
  }
}

/** A flow's cost at published prices, or the reason it has none. */
function costOf(f: { substance: string; direction: 'input' | 'output'; quantity: number | null; unit: string }): { amount: Money | null; reason: string | null } {
  const p = priceFlow(f)
  if (!p) return { amount: null, reason: 'not a cost' }
  return isPriced(p) ? { amount: money(p.amount), reason: null } : { amount: null, reason: `${p.substance}: ${p.reason}` }
}

/**
 * Every candidate change for the case, worked out by the engine. `conn` must
 * be inside a transaction the caller rolls back.
 */
export async function whatIf(
  conn: Connection,
  caseId: number,
  opts: { method: string; regionCode: string },
): Promise<{ before: { total: number; unit: string; category: string }; changes: ChangeResult[]; skipped: SkippedChange[] }> {
  const exec = execOf(conn)
  const base = climateOf(await calculateCaseImpacts(caseId, conn, opts))

  const flows = (await exec(
    `SELECT f.flow_id, f.component_id, c.component_name, f.substance_id, s.substance_name, s.variant_of,
            f.flow_type, f.quantity, f.unit
       FROM flows f
       JOIN component c ON c.component_id = f.component_id
       JOIN substances s ON s.substance_id = f.substance_id
      WHERE c.case_id = ?
      ORDER BY f.flow_id`,
    [caseId],
  )) as FlowRow[]

  // The inputs that carry the most climate impact.
  const top = flows
    .filter((f) => f.flow_type === 'input' && f.quantity !== null && Number(f.quantity) > 0 && (base.byFlow.get(f.flow_id) ?? 0) > 0)
    .sort((a, b) => (base.byFlow.get(b.flow_id) ?? 0) - (base.byFlow.get(a.flow_id) ?? 0))
    .slice(0, TOP_FLOWS)

  const candidates: ChangeCandidate[] = []
  for (const f of top) {
    const step = { id: Number(f.component_id), name: String(f.component_name) }
    candidates.push({
      kind: 'cut',
      flow_id: f.flow_id,
      share: CUT_SHARE,
      label: `Use ${CUT_SHARE * 100}% less ${f.substance_name} in ${step.name}`,
      step,
      substance: f.substance_name,
    })
    const family = f.variant_of ?? f.substance_id
    const siblings = await exec(
      `SELECT substance_id, substance_name FROM substances
        WHERE (variant_of = ? OR substance_id = ?) AND substance_id <> ? AND is_custom = 0
        ORDER BY substance_id LIMIT ?`,
      [family, family, f.substance_id, SWAPS_PER_FLOW],
    )
    for (const s of siblings) {
      candidates.push({
        kind: 'swap',
        flow_id: f.flow_id,
        to_substance_id: Number(s.substance_id),
        label: `Swap ${f.substance_name} for ${s.substance_name} in ${step.name}`,
        step,
        substance: f.substance_name,
        to_substance: String(s.substance_name),
      })
    }
  }

  const changes: ChangeResult[] = []
  const skipped: SkippedChange[] = []
  for (const cand of candidates) {
    const flow = flows.find((f) => f.flow_id === cand.flow_id)!
    await exec('SAVEPOINT what_if', [])
    let after: ReturnType<typeof climateOf>
    try {
      await applyChange(exec, cand)
      after = climateOf(await calculateCaseImpacts(caseId, conn, opts))
    } finally {
      await exec('ROLLBACK TO SAVEPOINT what_if', [])
    }
    if (cand.kind === 'swap') {
      if (after.excluded.has(cand.flow_id)) {
        skipped.push({ label: cand.label, reason: `${cand.to_substance} cannot be counted in ${flow.unit}` })
        continue
      }
      if (!(after.byFlow.get(cand.flow_id) ?? 0)) {
        skipped.push({ label: cand.label, reason: `no climate factor for ${cand.to_substance} in ${opts.method}` })
        continue
      }
    }
    const qty = Number(flow.quantity)
    const beforeCost = costOf({ substance: flow.substance_name, direction: 'input', quantity: qty, unit: flow.unit })
    const afterCost =
      cand.kind === 'cut'
        ? { amount: beforeCost.amount === null ? null : beforeCost.amount.times(money(1)!.minus(money(cand.share ?? CUT_SHARE)!)), reason: beforeCost.reason }
        : costOf({ substance: cand.to_substance!, direction: 'input', quantity: qty, unit: flow.unit })
    const delta = after.total - base.total
    // Exact to here; numbers only in the answer.
    const costDelta = beforeCost.amount !== null && afterCost.amount !== null ? afterCost.amount.minus(beforeCost.amount) : null
    const tonnes = /kg CO2/i.test(base.unit) ? -delta / 1000 : null
    changes.push({
      ...cand,
      impact: { before: base.total, after: after.total, delta, unit: base.unit, category: base.category },
      cost: {
        before: toNumber(beforeCost.amount),
        after: toNumber(afterCost.amount),
        delta: toNumber(costDelta),
        note: costDelta === null ? [...new Set([beforeCost.reason, afterCost.reason].filter(Boolean))].join('; ') || null : null,
      },
      per_tonne: costDelta !== null && tonnes !== null && tonnes > 0 ? toNumber(costDelta.div(money(tonnes)!)) : null,
    })
  }

  // Most climate saved first.
  changes.sort((a, b) => a.impact.delta - b.impact.delta)
  return { before: { total: base.total, unit: base.unit, category: base.category }, changes, skipped }
}

/** Apply one change to the database (inside the caller's transaction or savepoint). */
export async function applyChange(exec: Exec, change: Change): Promise<void> {
  if (change.kind === 'cut') {
    const share = change.share ?? CUT_SHARE
    if (!(share > 0 && share < 1)) throw new Error('share: between 0 and 1')
    await exec('UPDATE flows SET quantity = quantity * ? WHERE flow_id = ?', [1 - share, change.flow_id])
    return
  }
  if (!change.to_substance_id) throw new Error('to_substance_id: the substance to swap in')
  await exec('UPDATE flows SET substance_id = ? WHERE flow_id = ?', [change.to_substance_id, change.flow_id])
}
