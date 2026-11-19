// What the forecast reads besides the ledger (V2 Phase 6, migrate-215): the
// plant's operating budgets (revisions approved on dates, frozen once
// approved), its volume plans, and scenarios as layers of overrides. A
// scenario can be made from an initiative's planned savings: each saved
// quantity (ITAC's kWh, kW-months, MMBtu) lowers the driver on the utility
// accounts that carry it, so several bill parts move at once.

import { z } from 'zod'
import { money, toDb } from '@/lib/exact-money'
import { BooksError, type Conn } from '@/lib/ledger/books'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const id = z.number().int().positive()
const month = z.string().regex(/^\d{4}-\d{2}$/, 'a month as YYYY-MM')
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD')
const cents = z.union([z.string(), z.number()])

export const OperatingBudgetBody = z
  .object({
    budget_name: z.string().trim().min(1).max(120),
    source: z.string().trim().min(1).max(255),
    approved_on: date.nullable().optional(),
    lines: z.array(z.object({ month, account_id: id, cost_center_id: id.nullable().optional(), amount: cents }).strict()).min(1).max(5000),
  })
  .strict()

/** A new revision of a budget (its next number), approved now or later. */
export async function addOperatingBudget(conn: Conn, orgId: number, userId: number, b: z.infer<typeof OperatingBudgetBody>): Promise<number> {
  const [last] = await rowsOf(conn, `SELECT coalesce(MAX(revision), 0) AS r FROM operating_budgets WHERE org_id = ? AND budget_name = ?`, [orgId, b.budget_name])
  // Lines first, approval after: an approved revision's lines never change.
  const [r] = await conn.query(`INSERT INTO operating_budgets (org_id, budget_name, revision, source, created_by) VALUES (?, ?, ?, ?, ?)`, [orgId, b.budget_name, Number(last.r) + 1, b.source, userId])
  const budgetId = Number((r as any).insertId)
  for (const [i, l] of b.lines.entries()) {
    let m
    try {
      m = money(l.amount)
    } catch {
      m = null
    }
    if (m === null || m.decimalPlaces() > 2) throw new BooksError(`Line ${i + 1}: an amount in cents.`)
    await conn.query(`INSERT INTO operating_budget_lines (org_id, budget_id, month, account_id, cost_center_id, amount) VALUES (?, ?, ?, ?, ?, ?)`, [
      orgId, budgetId, `${l.month}-01`, l.account_id, l.cost_center_id ?? null, toDb(m, 2),
    ])
  }
  if (b.approved_on) await conn.query(`UPDATE operating_budgets SET approved_on = ?, approved_by = ? WHERE budget_id = ? AND org_id = ?`, [b.approved_on, userId, budgetId, orgId])
  return budgetId
}

export async function approveOperatingBudget(conn: Conn, orgId: number, userId: number, budgetId: number, approvedOn: string): Promise<boolean> {
  const [b] = await rowsOf(conn, `SELECT approved_on FROM operating_budgets WHERE budget_id = ? AND org_id = ?`, [budgetId, orgId])
  if (!b) return false
  if (b.approved_on !== null) throw new BooksError('That revision is approved already: add a new revision to change it.')
  await conn.query(`UPDATE operating_budgets SET approved_on = ?, approved_by = ? WHERE budget_id = ? AND org_id = ?`, [approvedOn, userId, budgetId, orgId])
  return true
}

export async function listOperatingBudgets(conn: Conn, orgId: number) {
  const rows = await rowsOf(
    conn,
    `SELECT b.budget_id, b.budget_name, b.revision, b.source, b.approved_on::text AS approved_on, COUNT(l.line_id)::int AS lines, coalesce(SUM(l.amount), 0) AS total
       FROM operating_budgets b LEFT JOIN operating_budget_lines l ON l.budget_id = b.budget_id AND l.org_id = b.org_id
      WHERE b.org_id = ? GROUP BY b.budget_id ORDER BY b.budget_name, b.revision`,
    [orgId],
  )
  return rows.map((r) => ({ budget_id: Number(r.budget_id), budget_name: String(r.budget_name), revision: Number(r.revision), source: String(r.source), approved_on: r.approved_on ?? null, lines: Number(r.lines), total: toDb(money(String(r.total)), 2)! }))
}

export const VolumeBody = z.object({ month, cost_center_id: id.nullable().optional(), factor: z.number().min(0).max(100), source: z.string().trim().min(1).max(255) }).strict()

export async function addVolume(conn: Conn, orgId: number, userId: number, b: z.infer<typeof VolumeBody>) {
  await conn.query(`INSERT INTO volume_plans (org_id, month, cost_center_id, factor, source, created_by) VALUES (?, ?, ?, ?, ?, ?)`, [orgId, `${b.month}-01`, b.cost_center_id ?? null, b.factor, b.source, userId])
}

export async function listVolumes(conn: Conn, orgId: number) {
  const rows = await rowsOf(conn, `SELECT plan_id, to_char(month, 'YYYY-MM') AS month, cost_center_id, factor, source FROM volume_plans WHERE org_id = ? ORDER BY month, cost_center_id NULLS FIRST`, [orgId])
  return rows.map((r) => ({ plan_id: Number(r.plan_id), month: String(r.month), cost_center_id: r.cost_center_id === null ? null : Number(r.cost_center_id), factor: String(r.factor), source: String(r.source) }))
}

const Override = z
  .object({
    kind: z.enum(['driver_per_year', 'driver_per_month', 'rate', 'volume']),
    account_id: id.nullable().optional(),
    cost_center_id: id.nullable().optional(),
    unit: z.string().trim().min(1).max(20).nullable().optional(),
    value: z.union([z.string(), z.number()]),
    from_month: month.nullable().optional(),
    to_month: month.nullable().optional(),
    source: z.string().trim().min(1).max(255),
  })
  .strict()

export const ScenarioBody = z
  .object({ scenario_name: z.string().trim().min(1).max(160), description: z.string().trim().min(1).max(500).nullable().optional(), initiative_id: id.nullable().optional(), overrides: z.array(Override).max(200).optional() })
  .strict()

async function addOverride(conn: Conn, orgId: number, scenarioId: number, o: z.infer<typeof Override>) {
  await conn.query(
    `INSERT INTO scenario_overrides (org_id, scenario_id, kind, account_id, cost_center_id, unit, value, from_month, to_month, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, scenarioId, o.kind, o.account_id ?? null, o.cost_center_id ?? null, o.unit ?? null, String(o.value), o.from_month ? `${o.from_month}-01` : null, o.to_month ? `${o.to_month}-01` : null, o.source],
  )
}

export async function addScenario(conn: Conn, orgId: number, userId: number, b: z.infer<typeof ScenarioBody>): Promise<number> {
  const [r] = await conn.query(`INSERT INTO scenarios (org_id, scenario_name, description, initiative_id, created_by) VALUES (?, ?, ?, ?, ?)`, [orgId, b.scenario_name, b.description ?? null, b.initiative_id ?? null, userId])
  const scenarioId = Number((r as any).insertId)
  for (const o of b.overrides ?? []) await addOverride(conn, orgId, scenarioId, o)
  return scenarioId
}

export async function listScenarios(conn: Conn, orgId: number, scenarioId?: number) {
  const rows = await rowsOf(conn, `SELECT scenario_id, scenario_name, description, initiative_id FROM scenarios WHERE org_id = ? AND (?::integer IS NULL OR scenario_id = ?::integer) ORDER BY scenario_id`, [orgId, scenarioId ?? null, scenarioId ?? null])
  const overrides = await rowsOf(
    conn,
    `SELECT scenario_id, kind, account_id, cost_center_id, unit, value, to_char(from_month, 'YYYY-MM') AS from_month, to_char(to_month, 'YYYY-MM') AS to_month, source FROM scenario_overrides WHERE org_id = ? ORDER BY override_id`,
    [orgId],
  )
  return rows.map((r) => ({
    scenario_id: Number(r.scenario_id),
    scenario_name: String(r.scenario_name),
    description: r.description ?? null,
    initiative_id: r.initiative_id === null ? null : Number(r.initiative_id),
    overrides: overrides
      .filter((o) => Number(o.scenario_id) === Number(r.scenario_id))
      .map((o) => ({ kind: String(o.kind), account_id: o.account_id === null ? null : Number(o.account_id), cost_center_id: o.cost_center_id === null ? null : Number(o.cost_center_id), unit: o.unit ?? null, value: String(o.value), from_month: o.from_month ?? null, to_month: o.to_month ?? null, source: String(o.source) })),
  }))
}

/** ITAC resource codes to the utility lines that carry them: a meter's service, a bill line's charge type, the unit ITAC conserves in. */
const RESOURCE_LINES: Readonly<Record<string, { service: string; charge: string; unit: string }>> = {
  EC: { service: 'electricity', charge: 'energy', unit: 'kWh' },
  ED: { service: 'electricity', charge: 'demand', unit: 'kW-month' },
  E2: { service: 'naturalGas', charge: 'energy', unit: 'MMBtu' },
}

export const FromInitiativeBody = z.object({ initiative_id: id, scenario_name: z.string().trim().min(1).max(160).optional() }).strict()

/**
 * A scenario from an initiative's planned savings: each saved quantity lowers
 * its driver, a year at a time, on the account and centre whose utility lines
 * carry it (in proportion to what each carried, when several do). A saving
 * with no quantity, or no line to land on, is listed as not modelled.
 */
/**
 * The overrides an initiative's planned savings make: each saved quantity lowers its driver, a year at a time, on the
 * account and centre whose utility lines carry it (in proportion, when several do); a saving with no quantity, or no
 * line to land on, is listed as not modelled. scenarioFromInitiative's rule, shared (plan 08 P2: the plan's changes done).
 */
export async function initiativeOverrides(conn: Conn, orgId: number, initiativeId: number) {
  const savings = await rowsOf(conn, `SELECT resource, quantity, unit, method FROM initiative_savings WHERE org_id = ? AND initiative_id = ? AND kind = 'planned' ORDER BY saving_id`, [orgId, initiativeId])
  const overrides: Array<z.infer<typeof Override>> = []
  const notModelled: Array<{ resource: string; reason: string }> = []
  for (const sv of savings) {
    const map = RESOURCE_LINES[String(sv.resource)]
    if (!map || sv.quantity === null) {
      notModelled.push({ resource: String(sv.resource), reason: map ? 'no quantity saved is given' : 'not a utility driver these books model' })
      continue
    }
    const carriers = await rowsOf(
      conn,
      `SELECT jl.account_id, jl.cost_center_id, SUM(bl.quantity) AS q FROM bills b JOIN bill_lines bl ON bl.bill_id = b.bill_id AND bl.org_id = b.org_id
         JOIN meters m ON m.meter_id = b.meter_id AND m.org_id = b.org_id
         JOIN journal_lines jl ON jl.entry_id = b.entry_id AND jl.org_id = b.org_id
          AND jl.source_line_key = (CASE WHEN b.kind = 'bill' THEN 'Bill ' ELSE 'Credit memo ' END) || b.bill_number || ' line ' || bl.line_no
        WHERE b.org_id = ? AND NOT b.is_void AND m.service_kind = ? AND bl.charge_type = ? AND bl.unit = ? GROUP BY jl.account_id, jl.cost_center_id`,
      [orgId, map.service, map.charge, map.unit],
    )
    const total = carriers.reduce((t, c) => t.plus(money(String(c.q))!), money(0)!)
    if (!total.greaterThan(0)) {
      notModelled.push({ resource: String(sv.resource), reason: `no ${map.service} ${map.charge} line in ${map.unit} to land on` })
      continue
    }
    for (const c of carriers) {
      overrides.push({
        kind: 'driver_per_year', account_id: Number(c.account_id), cost_center_id: Number(c.cost_center_id), unit: map.unit,
        value: toDb(money(String(sv.quantity))!.negated().times(money(String(c.q))!).div(total), 6)!, source: `${sv.method}: ${sv.quantity} ${map.unit} saved a year`,
      })
    }
  }
  return { overrides, notModelled }
}

export async function scenarioFromInitiative(conn: Conn, orgId: number, userId: number, b: z.infer<typeof FromInitiativeBody>) {
  const [i] = await rowsOf(conn, `SELECT initiative_name FROM initiatives WHERE initiative_id = ? AND org_id = ?`, [b.initiative_id, orgId])
  if (!i) return null
  const { overrides, notModelled } = await initiativeOverrides(conn, orgId, b.initiative_id)
  const scenarioId = await addScenario(conn, orgId, userId, { scenario_name: b.scenario_name ?? `${i.initiative_name}: planned savings`, initiative_id: b.initiative_id, overrides })
  return { scenario_id: scenarioId, overrides, not_modelled: notModelled }
}

/**
 * One scenario from several initiatives' planned savings (the plan's changes done, say), by its name, its overrides
 * replaced in full each time so it follows the initiatives' statuses.
 */
export async function scenarioFromInitiatives(conn: Conn, orgId: number, userId: number, b: { initiative_ids: number[]; scenario_name: string; description?: string }) {
  const [known] = await rowsOf(conn, `SELECT scenario_id FROM scenarios WHERE org_id = ? AND scenario_name = ? AND item_id IS NULL`, [orgId, b.scenario_name])
  const scenarioId = known ? Number(known.scenario_id) : await addScenario(conn, orgId, userId, { scenario_name: b.scenario_name, description: b.description ?? null, overrides: [] })
  if (known) await conn.query(`DELETE FROM scenario_overrides WHERE org_id = ? AND scenario_id = ?`, [orgId, scenarioId])
  const overrides: Array<z.infer<typeof Override>> = []
  const notModelled: Array<{ initiative_id: number; resource: string; reason: string }> = []
  for (const id of b.initiative_ids) {
    const one = await initiativeOverrides(conn, orgId, id)
    for (const o of one.overrides) { await addOverride(conn, orgId, scenarioId, o); overrides.push(o) }
    for (const n of one.notModelled) notModelled.push({ initiative_id: id, ...n })
  }
  return { scenario_id: scenarioId, overrides, not_modelled: notModelled }
}
