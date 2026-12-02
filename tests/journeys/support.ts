/**
 * The journeys on the database (plan 08, P1): each happy path is a company of its own in the throwaway lcapix_t_*
 * database the database suite builds (db/pg baseline and every migration), and each call is one request through
 * serveWorkspace in its own org-scoped transaction, as the HTTP route makes it.
 */
import { connect, rows } from '../db/support/db'
import { createAccount } from '../db/support/world'
import type { ApiRequest, ApiResponse } from '@/lib/workspace/api'
import { serveWorkspace, WorkspaceConflict, WorkspaceRollback } from '@/lib/workspace/sql'

export interface Company { orgId: number; userId: number; label: string }

let conn: Awaited<ReturnType<typeof connect>> | null = null
async function db() {
  conn ??= await connect()
  return conn
}

/**
 * A new person with their own company, as signing up makes one: its books kept elsewhere (ACT-1, migrate-243), unless
 * the path is about a company that keeps them in LCAPIX (books: 'lcapix', as turning them on in Settings sets it).
 */
export async function company(label: string, o: { books?: 'lcapix' } = {}): Promise<Company> {
  const c = await db()
  // The label names the test account, whose email must be an address: no spaces.
  const userId = await createAccount(c as any, label.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30))
  const [row] = await rows<any>(c as any, `SELECT current_org_id FROM account WHERE id = ?`, [userId])
  const orgId = Number(row.current_org_id)
  if (o.books) await (c as any).query(`UPDATE org_settings SET books_kept_in = ? WHERE org_id = ?`, [o.books, orgId])
  return { orgId, userId, label }
}

/** One request, committed when it is answered, rolled back when it is refused (400 and up), 409 when stale. */
export async function request(co: Company, req: ApiRequest): Promise<ApiResponse> {
  const c = (await db()) as any
  await c.beginTransaction()
  try {
    await c.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(co.orgId), String(co.userId)])
    const out = await serveWorkspace(c, co.orgId, co.userId, req)
    await c.commit()
    return out
  } catch (e) {
    await c.rollback().catch(() => {})
    if (e instanceof WorkspaceRollback) return e.response
    if (e instanceof WorkspaceConflict) return { status: 409, json: { error: e.message }, changed: false }
    throw e
  }
}

/** Read the company's rows directly (what is stored, for the checks that look behind the API). */
export async function query<T = any>(co: Company, sql: string, params: unknown[] = []): Promise<T[]> {
  const c = (await db()) as any
  return rows<T>(c, sql, params)
}
