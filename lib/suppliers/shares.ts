import Decimal from 'decimal.js'
import type { Conn } from '@/lib/ledger/books'

const rows = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => (await conn.query(sql, params as any[]))[0] as any[]

/** For a report's share of primary data: each item whose latest accepted answer states one. */
export async function supplierShares(conn: Conn, orgId: number): Promise<Record<string, { perOne: string; unit: string; share: string }>> {
  const out: Record<string, { perOne: string; unit: string; share: string }> = {}
  for (const r of await rows(conn, `SELECT q.item_key, p.decided_value::text AS value, p.decided_amount::text AS amount, p.decided_unit AS unit, p.primary_share::text AS share
      FROM supplier_replies p JOIN supplier_requests q ON q.org_id = p.org_id AND q.request_id = p.request_id
     WHERE p.org_id = ? AND p.decision = 'accepted' AND p.primary_share IS NOT NULL ORDER BY p.decided_at`, [orgId]))
    out[String(r.item_key)] = { perOne: new Decimal(r.value).div(r.amount).toFixed(), unit: String(r.unit), share: new Decimal(r.share).toFixed() }
  return out
}
