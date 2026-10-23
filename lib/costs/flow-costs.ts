// Costs follow the inventory (2026-10-22). When a step's flows change, its
// material and energy costs are worked out again from the flows (one engine,
// lib/costs/price-flows, published rates only) wherever the cost is built from
// the flows or is empty. A cost a person typed, looked up for a driver, or a
// document stated is never overwritten: the Cost view offers the flows'
// number beside it instead. Callers run this in the same transaction as the
// flow change, so the flow and its step's cost change together or not at all.

import { money, sameMoney, type MoneyText } from '@/lib/exact-money'
import { REFERENCE_VINTAGE } from '@/lib/integrations/reference-rates'
import { COST_COLUMN, type CostLine } from './cost-basis'
import { FROM_FLOWS } from './from-flows'
import { priceFlows } from './price-flows'

/** Runs one statement and returns its rows (a transaction's connection, or the pool). */
export type Exec = (sql: string, params: unknown[]) => Promise<any[]>

/** The adapter for a transaction's connection (conn.query resolves to [rows, fields]). */
export const execOn = (conn: { query: (sql: string, params?: unknown[]) => Promise<any> }): Exec => async (sql, params) => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}

/** How a cost built this way is described where it is shown. */
export const FLOW_COST_SOURCE = "Published prices for the step's flows"

export type FlowCostKind = 'material' | 'energy'
export type FlowCostAction = 'write' | 'clear' | 'keep'

/**
 * What to do with one kind of cost. `basis` is its stored explanation (null
 * when it has none); `total` what the flows price to (null when none prices).
 */
export function flowCostAction(
  stored: MoneyText | number | null,
  basis: { rate_code: string | null } | null,
  total: MoneyText | null,
): FlowCostAction {
  // The cost columns keep eight places (migrate-201), so a part that costs
  // half a cent is stored as such; only a total of exactly zero is no price.
  const priced = total !== null && !money(total)!.isZero() ? total : null
  if (basis?.rate_code === FROM_FLOWS) return priced === null ? 'clear' : 'write'
  if (!basis && stored === null && priced !== null) return 'write'
  return 'keep'
}

/** Store a cost built from flows, with one line per priced flow. */
export async function writeFlowCost(
  exec: Exec,
  componentId: number,
  kind: FlowCostKind,
  amount: MoneyText,
  lines: CostLine[],
  userId: number | null,
): Promise<void> {
  await exec(`UPDATE component SET ${COST_COLUMN[kind]} = ? WHERE component_id = ?`, [amount, componentId])
  await exec(
    `INSERT INTO component_cost_basis
       (component_id, cost_kind, driver_quantity, driver_unit, rate, rate_unit, rate_label, rate_code,
        region, source_kind, source_name, vintage, cost_lines, updated_by)
     VALUES (?, ?, NULL, NULL, NULL, NULL, NULL, ?, NULL, 'reference', ?, ?, ?, ?)
     ON CONFLICT (component_id, cost_kind) DO UPDATE SET driver_quantity = NULL, driver_unit = NULL, rate = NULL, rate_unit = NULL,
       rate_label = NULL, rate_code = EXCLUDED.rate_code, region = NULL, source_kind = EXCLUDED.source_kind,
       source_name = EXCLUDED.source_name, vintage = EXCLUDED.vintage, cost_lines = EXCLUDED.cost_lines,
       updated_by = EXCLUDED.updated_by`,
    [componentId, kind, FROM_FLOWS, FLOW_COST_SOURCE, REFERENCE_VINTAGE, JSON.stringify(lines), userId],
  )
}

/** Work a step's flow-built costs out again; returns what changed. */
export async function refreshFlowCosts(
  exec: Exec,
  componentId: number,
  userId: number | null,
): Promise<Array<{ kind: FlowCostKind; action: Exclude<FlowCostAction, 'keep'>; amount: MoneyText | null }>> {
  const flows = await exec(
    `SELECT f.flow_id, s.substance_name, f.flow_type, f.quantity, f.unit
       FROM flows f LEFT JOIN substances s ON s.substance_id = f.substance_id
      WHERE f.component_id = ? ORDER BY f.flow_id`,
    [componentId],
  )
  const [step] = await exec(`SELECT material_cost, energy_cost FROM component WHERE component_id = ?`, [componentId])
  if (!step) return []
  const bases = await exec(
    `SELECT cost_kind, rate_code FROM component_cost_basis WHERE component_id = ? AND cost_kind IN ('material', 'energy')`,
    [componentId],
  )
  const pricing = priceFlows(
    flows.map((r: any) => ({
      flowId: Number(r.flow_id),
      substance: String(r.substance_name ?? ''),
      direction: r.flow_type === 'output' ? 'output' : 'input',
      quantity: r.quantity === null || r.quantity === undefined ? null : Number(r.quantity),
      unit: String(r.unit ?? ''),
    })),
  )
  const changed: Array<{ kind: FlowCostKind; action: Exclude<FlowCostAction, 'keep'>; amount: MoneyText | null }> = []
  for (const kind of ['material', 'energy'] as const) {
    const raw = step[COST_COLUMN[kind]]
    const stored: MoneyText | null = raw === null || raw === undefined ? null : String(raw)
    const basis = bases.find((b: any) => b.cost_kind === kind) ?? null
    const total = pricing.totals[kind]
    const action = flowCostAction(stored, basis, total)
    if (action === 'write' && total !== null) {
      if (basis && stored !== null && sameMoney(stored, total)) continue
      await writeFlowCost(exec, componentId, kind, total, pricing.priced.filter((p) => p.kind === kind).map((p) => p.line), userId)
      changed.push({ kind, action, amount: total })
    } else if (action === 'clear') {
      await exec(`UPDATE component SET ${COST_COLUMN[kind]} = NULL WHERE component_id = ?`, [componentId])
      await exec(`DELETE FROM component_cost_basis WHERE component_id = ? AND cost_kind = ?`, [componentId, kind])
      changed.push({ kind, action, amount: null })
    }
  }
  return changed
}
