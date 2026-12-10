// Organisations (V2 Phase 2a, migrate-200). An organisation owns projects and,
// from the ledger on, the plant's books. Which organisation a request acts for
// comes from the signed-in person's account (their current organisation),
// checked against their membership on every call; no route takes it from the
// request (RIGOUR.md rule 12). Organisation-level tables sit under Postgres
// row-level security as well: withOrg runs a transaction with app.org_id set,
// which the policies read and which ends with the transaction.

import { query, queryOne, transaction } from '@/lib/db-helpers'
import type { PoolConnection } from '@/lib/db'

export type OrgRole = 'owner' | 'admin' | 'accountant' | 'member'

export interface OrgMembership {
  org_id: number
  org_name: string
  org_role: OrgRole
}

/** Every organisation a person belongs to, by name. */
export async function orgsOf(userId: number): Promise<OrgMembership[]> {
  const rows = await query<any>(
    `SELECT o.org_id, o.org_name, m.org_role
       FROM org_members m JOIN organizations o ON o.org_id = m.org_id
      WHERE m.user_id = ?
      ORDER BY o.org_name, o.org_id`,
    [userId],
  )
  return rows.map((r: any) => ({ org_id: Number(r.org_id), org_name: String(r.org_name), org_role: r.org_role as OrgRole }))
}

/**
 * The person's current organisation, only while they still belong to it; else
 * the first they belong to (and it becomes current). Null for no organisation.
 */
export async function currentOrg(userId: number): Promise<OrgMembership | null> {
  const row = await queryOne<any>(
    `SELECT o.org_id, o.org_name, m.org_role
       FROM account a
       JOIN org_members m ON m.org_id = a.current_org_id AND m.user_id = a.id
       JOIN organizations o ON o.org_id = m.org_id
      WHERE a.id = ?`,
    [userId],
  )
  if (row) return { org_id: Number(row.org_id), org_name: String(row.org_name), org_role: row.org_role as OrgRole }
  const [first] = await orgsOf(userId)
  if (!first) return null
  await query(`UPDATE account SET current_org_id = ? WHERE id = ?`, [first.org_id, userId])
  return first
}

/** The person's current organisation, creating their own when they have none (migrate-200 keeps that rare). */
export async function ensureOrg(userId: number): Promise<OrgMembership> {
  const current = await currentOrg(userId)
  if (current) return current
  // A page asks several things at once, so two requests can both find no organisation (right after deleting one, say).
  // The account row is the lock: the second waits, then finds the first one's organisation instead of making another.
  await transaction(async (conn) => {
    await conn.query(`SELECT id FROM account WHERE id = ? FOR UPDATE`, [userId])
    const [[member]]: any = await conn.query(`SELECT 1 AS ok FROM org_members WHERE user_id = ? LIMIT 1`, [userId])
    if (!member) await conn.query(`SELECT lcapix_own_org(a) FROM account a WHERE a.id = ?`, [userId])
  })
  const created = await currentOrg(userId)
  if (!created) throw new Error(`account ${userId} has no organisation and none could be made`)
  return created
}

/** Make another organisation current: only one the person belongs to. False when they do not. */
export async function switchOrg(userId: number, orgId: number): Promise<boolean> {
  const member = await queryOne<any>(`SELECT 1 AS ok FROM org_members WHERE org_id = ? AND user_id = ?`, [orgId, userId])
  if (!member) return false
  await query(`UPDATE account SET current_org_id = ? WHERE id = ?`, [orgId, userId])
  return true
}

/** True when the person belongs to the organisation. */
export async function isOrgMember(userId: number, orgId: number): Promise<boolean> {
  return !!(await queryOne<any>(`SELECT 1 AS ok FROM org_members WHERE org_id = ? AND user_id = ?`, [orgId, userId]))
}

/**
 * Run `fn` in one transaction acting for one organisation: row-level security
 * on organisation-level tables reads app.org_id, set here with is_local = true
 * so it ends with the transaction (safe on pooled connections).
 */
export async function withOrg<T>(orgId: number, fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  return transaction(async (conn) => {
    await conn.query(`SELECT set_config('app.org_id', ?, true)`, [String(orgId)])
    return fn(conn)
  })
}
