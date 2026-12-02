// The books' settings (V2 Phases 3d, 3e and 5), on org_settings: budget checks (stop, warn or ignore); whether stock
// may go below zero (off unless the organisation turns it on; RIGOUR.md 3),
// the accounts stock posts to, and the capitalisation threshold (by default
// $2,500, the IRS de minimis safe harbor per invoice or item for a taxpayer
// without an applicable financial statement; $5,000 with one). Phase 8 (D8):
// who posts into a closed period, which roles see wage-level detail (the
// owner always does; only the owner changes it), and whether payroll
// journals are kept line by line or as totals by account and cost centre.

import { z } from 'zod'
import { money, toDb } from '@/lib/exact-money'
import { BooksError, type Conn } from './books'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const id = z.number().int().positive()

export const SettingsBody = z
  .object({
    allow_negative_stock: z.boolean().optional(),
    grni_account_id: id.optional(),
    stock_adjustment_account_id: id.optional(),
    wip_account_id: id.optional(),
    capitalization_threshold: z.union([z.string(), z.number()]).optional(),
    // Budget checks at a purchase order, at an actual and cumulatively (Phase 5): stop, warn or ignore.
    budget_check_po: z.enum(['stop', 'warn', 'ignore']).optional(),
    budget_check_actual: z.enum(['stop', 'warn', 'ignore']).optional(),
    budget_check_cumulative: z.enum(['stop', 'warn', 'ignore']).optional(),
    closed_period_role: z.enum(['owner', 'admin', 'accountant']).optional(),
    wage_roles: z.array(z.enum(['owner', 'admin', 'accountant'])).min(1).max(3).optional(),
    payroll_detail: z.enum(['lines', 'totals']).optional(),
    // Where the books are kept (plan 08 P4): in LCAPIX, or in an ERP the person names (its ledger screens read-only here),
    // or elsewhere (ACT-1: an accountant, QuickBooks, Excel; bills are activity with no journal entry, the books hidden).
    books_kept_in: z.enum(['lcapix', 'erp', 'elsewhere']).optional(),
    books_erp: z.string().trim().min(1).max(60).nullable().optional(),
  })
  .strict()

export async function booksSettings(conn: Conn, orgId: number) {
  const [s] = await rowsOf(
    conn,
    `SELECT allow_negative_stock, grni_account_id, stock_adjustment_account_id, wip_account_id, default_cost_center_id, capitalization_threshold, fiscal_year_start_month,
            budget_check_po, budget_check_actual, budget_check_cumulative, closed_period_role, wage_roles, payroll_detail, books_kept_in, books_erp
       FROM org_settings WHERE org_id = ?`,
    [orgId],
  )
  const n = (v: unknown) => (v === null || v === undefined ? null : Number(v))
  return {
    allow_negative_stock: s?.allow_negative_stock === true || Number(s?.allow_negative_stock) === 1,
    grni_account_id: n(s?.grni_account_id),
    stock_adjustment_account_id: n(s?.stock_adjustment_account_id),
    wip_account_id: n(s?.wip_account_id),
    default_cost_center_id: n(s?.default_cost_center_id),
    capitalization_threshold: toDb(money(s ? String(s.capitalization_threshold) : '2500'), 2)!,
    fiscal_year_start_month: Number(s?.fiscal_year_start_month ?? 1),
    budget_checks: { po: String(s?.budget_check_po ?? 'warn'), actual: String(s?.budget_check_actual ?? 'warn'), cumulative: String(s?.budget_check_cumulative ?? 'warn') },
    closed_period_role: String(s?.closed_period_role ?? 'owner'),
    wage_roles: (Array.isArray(s?.wage_roles) ? s.wage_roles : ['owner', 'admin']).map(String) as string[],
    payroll_detail: String(s?.payroll_detail ?? 'lines') as 'lines' | 'totals',
    books_kept_in: String(s?.books_kept_in ?? 'lcapix') as 'lcapix' | 'erp' | 'elsewhere',
    books_erp: s?.books_erp == null ? null : String(s.books_erp),
  }
}

/**
 * ACT-1: whether the company keeps a ledger here (its books in LCAPIX, or its ERP's read into LCAPIX). One that keeps
 * its books elsewhere records a confirmed bill as activity, with no journal entry.
 */
export async function keepsLedger(conn: Conn, orgId: number): Promise<boolean> {
  const [s] = await rowsOf(conn, `SELECT books_kept_in FROM org_settings WHERE org_id = ?`, [orgId])
  return String(s?.books_kept_in ?? 'lcapix') !== 'elsewhere'
}

/** Whether a role sees wage-level detail (payroll lines and their words, payroll files). */
export async function seesWages(conn: Conn, orgId: number, role: string): Promise<boolean> {
  return (await booksSettings(conn, orgId)).wage_roles.includes(role)
}

/** What a payroll line's words read as for a role that does not see wages. */
export const WAGE_DETAIL_HIDDEN = 'Payroll detail: for the roles that see wages'

/** Entries as a role may read them: a payroll entry's line words hidden from a role that does not see wages (its amounts by account and cost centre stay). */
export async function hideWageDetail<T extends { entry_id: number; lines: Array<{ memo: string | null }> }>(conn: Conn, orgId: number, role: string, entries: T[]): Promise<T[]> {
  if (!entries.length || (await seesWages(conn, orgId, role))) return entries
  const payroll = new Set(
    (await rowsOf(conn, `SELECT entry_id FROM payroll_runs WHERE org_id = ? AND entry_id = ANY(?::integer[])`, [orgId, entries.map((e) => e.entry_id)])).map((r) => Number(r.entry_id)),
  )
  return entries.map((e) => (payroll.has(e.entry_id) ? { ...e, lines: e.lines.map((l) => ({ ...l, memo: l.memo === null ? null : WAGE_DETAIL_HIDDEN })) } : e))
}

export async function setBooksSettings(conn: Conn, orgId: number, b: z.infer<typeof SettingsBody>) {
  let threshold: string | null = null
  if (b.wage_roles !== undefined && !b.wage_roles.includes('owner')) throw new BooksError('wage_roles: the owner always sees wages.')
  if (b.books_kept_in === 'erp' && !b.books_erp) throw new BooksError('books_erp: name the ERP the books are kept in (SAP S/4HANA, say).')
  if (b.capitalization_threshold !== undefined) {
    let m
    try {
      m = money(b.capitalization_threshold)
    } catch {
      m = null
    }
    if (m === null || m.isNegative() || m.decimalPlaces() > 2) throw new BooksError('capitalization_threshold: an amount in cents, zero or more.')
    threshold = toDb(m, 2)
  }
  await conn.query(
    `UPDATE org_settings SET
       allow_negative_stock = coalesce(?::boolean, allow_negative_stock),
       grni_account_id = coalesce(?::integer, grni_account_id),
       stock_adjustment_account_id = coalesce(?::integer, stock_adjustment_account_id),
       wip_account_id = coalesce(?::integer, wip_account_id),
       capitalization_threshold = coalesce(?::numeric, capitalization_threshold),
       budget_check_po = coalesce(?::text, budget_check_po),
       budget_check_actual = coalesce(?::text, budget_check_actual),
       budget_check_cumulative = coalesce(?::text, budget_check_cumulative),
       closed_period_role = coalesce(?::text, closed_period_role),
       wage_roles = coalesce(?::text[], wage_roles),
       payroll_detail = coalesce(?::text, payroll_detail),
       books_kept_in = coalesce(?::text, books_kept_in),
       books_erp = CASE WHEN ?::text IN ('lcapix', 'elsewhere') THEN NULL ELSE coalesce(?::text, books_erp) END
     WHERE org_id = ?`,
    [
      b.allow_negative_stock ?? null, b.grni_account_id ?? null, b.stock_adjustment_account_id ?? null, b.wip_account_id ?? null, threshold,
      b.budget_check_po ?? null, b.budget_check_actual ?? null, b.budget_check_cumulative ?? null,
      b.closed_period_role ?? null, b.wage_roles ? [...new Set(b.wage_roles)] : null, b.payroll_detail ?? null,
      b.books_kept_in ?? null, b.books_kept_in ?? null, b.books_erp ?? null, orgId,
    ],
  )
}
