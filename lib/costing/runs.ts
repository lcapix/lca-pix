// Allocation runs on the books (V2 Phase 3b and 3c, migrate-208): the
// period's pool read from the ledger (expense lines by cost centre and
// account, less lines a job carries directly and the accounts that move cost
// to jobs; kg CO2e for a carbon run), the organisation's active rules for the
// basis in their order, the allocation (lib/costing/allocate.ts), and each
// centre's activity rate where it has a practical capacity in force: its
// pool over the capacity for the months of the period, with the capacity it
// did not use (the hours or kWh its lines record in the driver's unit) as
// unused capacity. The run is kept as it came out, reconciliation included.

import { z } from 'zod'
import { money, toDb } from '@/lib/exact-money'
import { BooksError, type Conn } from '@/lib/ledger/books'
import { activityRate, allocate, type PoolLine, type Rule } from './allocate'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD')

export const RuleBody = z
  .object({
    basis: z.enum(['cost', 'carbon']),
    run_order: z.number().int().min(1).max(10000),
    rule_name: z.string().trim().min(1).max(160),
    from_center_id: z.number().int().positive(),
    account_ids: z.array(z.number().int().positive()).min(1).max(200).nullable().optional(),
    key_kind: z.enum(['area', 'headcount', 'kWh', 'peak_share', 'labor_h', 'machine_h', 'fixed_share', 'other']),
    key_source: z.string().trim().min(1).max(255),
    shares: z.array(z.object({ to_center_id: z.number().int().positive(), key_quantity: z.number().positive() }).strict()).min(1).max(200),
  })
  .strict()

export const CapacityBody = z
  .object({
    cost_center_id: z.number().int().positive(),
    driver: z.string().trim().min(1).max(20),
    valid_from: date,
    valid_to: date.nullable().optional(),
    practical_capacity: z.number().positive(),
    per_months: z.number().int().min(1).max(120).optional(),
    source: z.string().trim().min(1).max(255),
  })
  .strict()

export const RunBody = z.object({ basis: z.enum(['cost', 'carbon']).optional(), period_from: date, period_to: date }).strict()

export async function addRule(conn: Conn, orgId: number, r: z.infer<typeof RuleBody>): Promise<number> {
  if (new Set(r.shares.map((s) => s.to_center_id)).size !== r.shares.length) throw new BooksError('A rule names each receiving centre once.')
  const [res] = await conn.query(
    `INSERT INTO allocation_rules (org_id, basis, run_order, rule_name, from_center_id, account_ids, key_kind, key_source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, r.basis, r.run_order, r.rule_name, r.from_center_id, r.account_ids ?? null, r.key_kind, r.key_source],
  )
  const ruleId = Number((res as any).insertId)
  for (const s of r.shares) {
    await conn.query(`INSERT INTO allocation_rule_shares (org_id, rule_id, to_center_id, key_quantity) VALUES (?, ?, ?, ?)`, [orgId, ruleId, s.to_center_id, s.key_quantity])
  }
  return ruleId
}

export async function listRules(conn: Conn, orgId: number, basis?: 'cost' | 'carbon') {
  const rules = await rowsOf(
    conn,
    `SELECT rule_id, basis, run_order, rule_name, from_center_id, account_ids, key_kind, key_source, is_active FROM allocation_rules
      WHERE org_id = ? AND (?::text IS NULL OR basis = ?::text)
        -- R5a: a site's rest key (basis cost or carbon, no receiving centre) is the shares run's, not a Books rule.
        AND NOT (basis IN ('cost', 'carbon') AND NOT EXISTS (SELECT 1 FROM allocation_rule_shares s WHERE s.org_id = allocation_rules.org_id AND s.rule_id = allocation_rules.rule_id))
      ORDER BY basis, run_order`,
    [orgId, basis ?? null, basis ?? null],
  )
  const shares = await rowsOf(conn, `SELECT rule_id, to_center_id, key_quantity FROM allocation_rule_shares WHERE org_id = ? ORDER BY share_id`, [orgId])
  return rules.map((r) => ({
    ...r,
    rule_id: Number(r.rule_id),
    from_center_id: Number(r.from_center_id),
    account_ids: r.account_ids ? (r.account_ids as any[]).map(Number) : null,
    is_active: r.is_active === true || Number(r.is_active) === 1,
    shares: shares.filter((s) => Number(s.rule_id) === Number(r.rule_id)).map((s) => ({ to_center_id: Number(s.to_center_id), key_quantity: Number(s.key_quantity) })),
  }))
}

export async function addCapacity(conn: Conn, orgId: number, c: z.infer<typeof CapacityBody>): Promise<number> {
  const [res] = await conn.query(
    `INSERT INTO center_capacity (org_id, cost_center_id, driver, valid_from, valid_to, practical_capacity, per_months, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, c.cost_center_id, c.driver, c.valid_from, c.valid_to ?? null, c.practical_capacity, c.per_months ?? 1, c.source],
  )
  return Number((res as any).insertId)
}

export async function listCapacity(conn: Conn, orgId: number) {
  const rows = await rowsOf(
    conn,
    `SELECT capacity_id, cost_center_id, driver, valid_from::text AS valid_from, valid_to::text AS valid_to, practical_capacity, per_months, source
       FROM center_capacity WHERE org_id = ? ORDER BY cost_center_id, driver, valid_from`,
    [orgId],
  )
  return rows.map((r) => ({ ...r, capacity_id: Number(r.capacity_id), cost_center_id: Number(r.cost_center_id), practical_capacity: Number(r.practical_capacity), per_months: Number(r.per_months) }))
}

/** Whole months from the first day to the last, inclusive (2024-01-01 to 2024-12-31 is 12). */
export function monthsIn(from: string, to: string): number {
  const [fy, fm] = from.split('-').map(Number)
  const [ty, tm] = to.split('-').map(Number)
  return (ty - fy) * 12 + (tm - fm) + 1
}

/** Which ISO 14044 allocation step a key is: a physical relationship (energy, machine or labour time, area, the peak) or another (headcount, a fixed share). */
export const ISO_STEP: Readonly<Record<string, 'physical relationship' | 'other relationship'>> = {
  kWh: 'physical relationship',
  peak_share: 'physical relationship',
  machine_h: 'physical relationship',
  labor_h: 'physical relationship',
  area: 'physical relationship',
  headcount: 'other relationship',
  fixed_share: 'other relationship',
  other: 'other relationship',
}

/**
 * Accounts that only move cost between a centre and its jobs (cost applied to
 * jobs, jobs delivered): never part of a centre's pool, or a run after the
 * charges would count them against it.
 */
export async function transferAccounts(conn: Conn, orgId: number): Promise<number[]> {
  const [s] = await rowsOf(conn, `SELECT applied_cost_account_id, jobs_delivered_account_id FROM org_settings WHERE org_id = ?`, [orgId])
  return [s?.applied_cost_account_id, s?.jobs_delivered_account_id].filter((v) => v !== null && v !== undefined).map(Number)
}

/** Run the allocation for a period and keep it. Returns the stored run. */
export async function runAllocation(conn: Conn, orgId: number, userId: number, body: z.infer<typeof RunBody>) {
  const basis = body.basis ?? 'cost'
  if (body.period_from > body.period_to) throw new BooksError('The period ends before it starts.')
  const pool: PoolLine[] = (
    await rowsOf(
      conn,
      basis === 'cost'
        ? `SELECT l.cost_center_id, l.account_id, l.currency, SUM(l.debit) - SUM(l.credit) AS amount
             FROM journal_lines l JOIN journal_entries e ON e.entry_id = l.entry_id JOIN gl_accounts a ON a.account_id = l.account_id
            WHERE l.org_id = ? AND a.account_type = 'expense' AND e.posting_date BETWEEN ?::date AND ?::date AND NOT e.is_opening
              AND l.job_id IS NULL AND l.account_id <> ALL(?::integer[])
            GROUP BY l.cost_center_id, l.account_id, l.currency`
        : // Expense lines only, as for cost: carbon still in stock or in a job's work in process is not the period's to allocate.
          `SELECT l.cost_center_id, l.account_id, 'kg CO2e' AS currency, SUM(l.kg_co2e) AS amount
             FROM journal_lines l JOIN journal_entries e ON e.entry_id = l.entry_id JOIN gl_accounts a ON a.account_id = l.account_id
            WHERE l.org_id = ? AND a.account_type = 'expense' AND l.kg_co2e IS NOT NULL AND e.posting_date BETWEEN ?::date AND ?::date AND NOT e.is_opening
              AND l.job_id IS NULL AND l.account_id <> ALL(?::integer[])
            GROUP BY l.cost_center_id, l.account_id`,
      [orgId, body.period_from, body.period_to, await transferAccounts(conn, orgId)],
    )
  )
    .map((r) => ({ cost_center_id: Number(r.cost_center_id), account_id: Number(r.account_id), currency: String(r.currency), amount: toDb(money(String(r.amount)), basis === 'cost' ? 2 : 3)! }))
    .filter((l) => !money(l.amount)!.isZero())
  const active = (await listRules(conn, orgId, basis)).filter((r) => r.is_active)
  const keyKind = new Map(active.map((r) => [r.rule_id, String(r.key_kind)]))
  const rules: Rule[] = active
    .map((r) => ({ rule_id: r.rule_id, from_center_id: r.from_center_id, account_ids: r.account_ids, shares: r.shares.map((s: { to_center_id: number; key_quantity: number }) => ({ to_center_id: s.to_center_id, key: s.key_quantity })) }))
  const result = allocate(pool, rules, basis === 'cost' ? 2 : 3)
  // Activity rates (money, or kg CO2e for a carbon run), where a centre has a capacity in force at the period's end.
  const rates: unknown[] = []
  {
    const months = monthsIn(body.period_from, body.period_to)
    const caps = (await listCapacity(conn, orgId)).filter((c) => c.valid_from <= body.period_to && (c.valid_to === null || c.valid_to >= body.period_to))
    for (const c of caps) {
      for (const cur of [...new Set(result.lines.filter((l) => l.cost_center_id === c.cost_center_id).map((l) => l.currency))]) {
        const poolAmt = result.lines.filter((l) => l.cost_center_id === c.cost_center_id && l.currency === cur).reduce((t, l) => t.plus(money(l.amount)!), money(0)!)
        const [used] = await rowsOf(
          conn,
          `SELECT coalesce(SUM(l.quantity), 0) AS used FROM journal_lines l JOIN journal_entries e ON e.entry_id = l.entry_id
            WHERE l.org_id = ? AND l.cost_center_id = ? AND l.unit = ? AND l.debit > 0 AND e.posting_date BETWEEN ?::date AND ?::date AND NOT e.is_opening`,
          [orgId, c.cost_center_id, c.driver, body.period_from, body.period_to],
        )
        try {
          const places = basis === 'cost' ? 2 : 3
          rates.push(activityRate({ cost_center_id: c.cost_center_id, currency: cur, pool: toDb(poolAmt, places)! }, { driver: c.driver, practical_capacity: (c.practical_capacity * months) / c.per_months, used: Number(used.used) }, places))
        } catch (e: any) {
          rates.push({ cost_center_id: c.cost_center_id, currency: cur, driver: c.driver, error: String(e.message) })
        }
      }
    }
  }
  const reconciled = result.reconciliation.every((r) => money(r.difference)!.isZero())
  // ISO 14044 4.3.4.2: avoid allocation by subdividing, then allocate by physical relationships, then by
  // other relationships (such as economic value). A carbon run says which step each of its keys is.
  const iso = basis === 'carbon' ? rules.map((r) => ({ rule_id: r.rule_id, key_kind: keyKind.get(r.rule_id), step: ISO_STEP[keyKind.get(r.rule_id) ?? 'other'] })) : undefined
  const stored = { ...result, activity_rates: rates, ...(iso ? { iso_14044: iso } : {}) }
  const [res] = await conn.query(
    `INSERT INTO allocation_runs (org_id, basis, period_from, period_to, result, reconciled, run_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [orgId, basis, body.period_from, body.period_to, JSON.stringify(stored), reconciled, userId],
  )
  return { run_id: Number((res as any).insertId), basis, period_from: body.period_from, period_to: body.period_to, reconciled, ...stored }
}

// The cost and carbon runs of the allocation rules; a site's shares run (basis 'both', its lines as rows, S13) is read
// by lib/workspace/shares.ts and has no result of this shape.
export async function listRuns(conn: Conn, orgId: number) {
  const rows = await rowsOf(
    conn,
    `SELECT run_id, basis, period_from::text AS period_from, period_to::text AS period_to, reconciled, run_at, result FROM allocation_runs
      WHERE org_id = ? AND basis <> 'both' ORDER BY run_at DESC, run_id DESC LIMIT 100`,
    [orgId],
  )
  return rows.map((r) => ({ ...r, run_id: Number(r.run_id), reconciled: r.reconciled === true || Number(r.reconciled) === 1 }))
}
