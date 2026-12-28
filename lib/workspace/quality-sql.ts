/**
 * V2 sprint, R11a: what the data quality rules (quality.ts) read beside a product: what a supplier's accepted answer says
 * of its own data, which datasets were taken as the nearest and not the thing itself, and the scores people gave
 * (input_quality_ratings, migrate-302). A score a person changes ends its row and starts the next: nothing is overwritten.
 */
import Decimal from 'decimal.js'
import type { PoolConnection } from '@/lib/db'
import { WorkspaceError } from './files'
import { latestModel, productAnswer, productById } from './products'
import { WorkspaceConflict } from './sql'
import { checkedRating, INDICATORS, INDICATOR_WORDS, productQuality, type Indicator, type QualityRecords } from './quality'
import type { Workspace } from './types'

type Conn = PoolConnection
const q = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => { const [r] = await conn.query(sql, params); return r as any[] }

/** One product's scores, or (the reports) every product's. */
export async function loadQuality(conn: Conn, orgId: number, ws: Workspace, itemIdOf: (productId: string) => number | undefined): Promise<QualityRecords> {
  const out: QualityRecords = { answers: {}, nearest: [], ratings: {} }
  // The latest accepted answer for an item, as its share of primary data is read (lib/suppliers/shares.ts).
  for (const r of await q(conn, `SELECT q.item_key, p.decided_value::text AS value, p.decided_amount::text AS amount, p.decided_unit AS unit, p.primary_share::text AS share, p.period_end::text AS period_end, p.issued_on::text AS issued_on
      FROM supplier_replies p JOIN supplier_requests q ON q.org_id = p.org_id AND q.request_id = p.request_id
     WHERE p.org_id = ? AND p.decision = 'accepted' AND p.decided_value IS NOT NULL ORDER BY p.decided_at`, [orgId])) {
    out.answers[String(r.item_key)] = { perOne: new Decimal(r.value).div(r.amount).toFixed(), unit: String(r.unit), share: r.share == null ? null : new Decimal(r.share).toFixed(), periodEnd: r.period_end ?? null, issuedOn: r.issued_on ?? null }
  }
  // The suggestion's own words say when it is a stand-in for a thing the catalogue does not have.
  out.nearest = (await q(conn, `SELECT DISTINCT s.item_key, f.dataset_id FROM item_factor_suggestions f JOIN stock_items s ON s.item_id = f.item_id AND s.org_id = f.org_id
     WHERE f.org_id = ? AND f.status = 'used' AND s.item_key IS NOT NULL AND f.why COLLATE "C" LIKE '%nearest USLCI has%'`, [orgId])).map((r) => `${r.item_key}|${r.dataset_id}`)
  const byItem = new Map(ws.products.map((p) => [itemIdOf(p.id), p.id]))
  for (const r of await q(conn, `SELECT r.item_id, r.input_key, r.indicator, r.score, r.reason, r.factor_said, r.added_at::date::text AS day, a.full_name AS by_name
      FROM input_quality_ratings r LEFT JOIN account a ON a.id = r.added_by WHERE r.org_id = ? AND r.ended_at IS NULL ORDER BY r.rating_id`, [orgId])) {
    const id = byItem.get(Number(r.item_id))
    if (id) (out.ratings[id] ??= []).push({ key: String(r.input_key), indicator: r.indicator as Indicator, score: Number(r.score), reason: String(r.reason), factorSaid: String(r.factor_said), by: r.by_name ?? null, at: r.day })
  }
  return out
}

/** A person's score for one input, or (clear) back to the rule's. What it did, in words. */
export async function rateInput(conn: Conn, orgId: number, userId: number, ws: Workspace, itemIdOf: (productId: string) => number | undefined, productId: string, body: any, asOf: string): Promise<string> {
  const p = productById(ws, productId)
  const itemId = itemIdOf(p.id)
  if (itemId == null) throw new WorkspaceError(`${p.name} is not saved yet`)
  if (body.rev == null) throw new WorkspaceError('say which revision of the product this change was made on')
  if (Number(body.rev) !== (p.revision ?? 0)) throw new WorkspaceConflict(`${p.name} changed since you opened it (another person or tab saved first): reload it and make the change again`)
  const quality = productQuality(ws, p, productAnswer({ ...p, draft: [] }, asOf).saved, latestModel(p), asOf)
  const end = async (key: string, k: Indicator): Promise<number> => ((await conn.query(`UPDATE input_quality_ratings SET ended_at = now(), ended_by = ? WHERE org_id = ? AND item_id = ? AND input_key = ? AND indicator = ? AND ended_at IS NULL`, [userId, orgId, itemId, key, k]))[0] as any).affectedRows
  let said: string
  if (body.clear === true) {
    const k = INDICATORS.find((x) => x === body.indicator)
    if (!k) throw new WorkspaceError('Say which score: technology, place or time')
    if (!(await end(String(body.input ?? ''), k))) throw new WorkspaceError('Nobody has changed that score, so there is nothing to undo')
    said = `${INDICATOR_WORDS[k]} is by the rule again.`
  } else {
    const { row, indicator, score, reason } = checkedRating(quality, body)
    await end(row.key, indicator)
    await conn.query(
      `INSERT INTO input_quality_ratings (org_id, item_id, input_key, indicator, score, reason, rule_score, factor_said, added_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [orgId, itemId, row.key, indicator, score, reason, row.ratings[indicator].rule.score, row.factorSaid, userId],
    )
    said = `Saved. ${INDICATOR_WORDS[indicator]} for ${row.label} is ${score}.`
  }
  p.revision = (p.revision ?? 0) + 1
  ws.quality = await loadQuality(conn, orgId, ws, itemIdOf)
  return said
}
