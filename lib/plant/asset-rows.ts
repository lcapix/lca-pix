/**
 * Plan item 2, machines kept in `assets` (2026-12-10, Shreya: "yes store machines in assets"; the parent's option A).
 *
 * Each line of a fixed-asset list confirmed on Records is one row of `assets`, tagged `list:d<document>:r<row>`, so a list
 * confirmed again updates its rows and never adds them twice. The row holds what the register has columns for: the
 * asset's name, the place it sits at (cost_center_id: the place, or the site itself for the site's rest), its basis, the
 * day it was placed in service and its MACRS class.
 *
 * Nothing is posted. No asset_depreciation row is written: a row with an amount must carry a journal entry (migrate-200's
 * CHECK (amount = 0 OR entry_id IS NOT NULL)), and the plant's depreciation for the year is already in its profit and loss.
 * The Pub 946 schedule is worked out from the row by macrs(). The register needs a book method, and a list states only the
 * tax method, so the row says straight line over the recovery period: an assumption the list does not state, said with the
 * row (BOOK_LIFE). A line whose class is not 5- or 7-year (the only classes the register keeps), or that sits at no place
 * yet, has no row and stays read from the file, with why. Rated kW, load factor, share of hours and the maintenance plan
 * have no column: they stay read from the file until Shreya answers the migration proposal.
 *
 * The books' own readers of `assets` (the books forecast, the depreciation run, the year-close check, the tax book's 40%
 * test, the year-end export) leave these rows out unless the company keeps its books in LCAPIX (BOOKS_ONLY), so no
 * depreciation the list made can land in a ledger beside the profit and loss's.
 */
import Decimal from 'decimal.js'
import type { PoolConnection } from '@/lib/db'
import type { Workspace } from '@/lib/workspace/types'
import { fileState } from '@/lib/workspace/files'
import { isListSql, LIST_TAG } from '@/lib/costing/list-rows'
import { macrs } from '@/lib/costing/depreciation'
import { locationPlace, placesLite, poolRowsLite, spendLinesOf, tableOf, withExtras } from './machines'

type Conn = PoolConnection
const D = (x: Decimal.Value) => new Decimal(x)
async function q(conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> {
  const [r] = await conn.query(sql, params)
  return r as any[]
}

export { LIST_TAG, BOOKS_ONLY } from '@/lib/costing/list-rows'
/** A list line's tag: its document and its row in the file (the row is the line's identity; names may repeat). */
export function listTag(documentId: number, ref: string): string | null {
  const row = ref.match(/ row (\d+)$/)?.[1]
  return row ? `${LIST_TAG}d${documentId}:r${row}` : null
}

/** What the row's book life rests on: said wherever the row is shown. */
export const BOOK_LIFE = (years: number, method: string | null, convention: string | null) =>
  `Book life ${years} years straight line, assumed: the list states only its tax method (MACRS ${[method, convention].filter(Boolean).join(' ') || 'as written'}, ${years}-year)`

/** A row of `assets` made from a list line. */
export interface ListRow {
  assetId: number
  tag: string
  documentId: number
  row: number
  name: string
  /** The place it sits at, or null for the site's rest (the row's cost centre is the site itself). */
  placeId: string | null
  costCenterId: string
  basis: string
  placedInService: string
  macrsClass: '5-year' | '7-year'
  lifeMonths: number
}

/** Every row made from a list, by tag. */
export async function listRows(conn: Conn, orgId: number): Promise<Map<string, ListRow>> {
  const rows = await q(
    conn,
    `SELECT a.asset_id, a.tag, a.asset_name, a.cost_center_id, c.place_kind, a.cost::text AS cost, a.placed_in_service::text AS pis, a.macrs_class, a.life_months
       FROM assets a JOIN cost_centers c ON c.cost_center_id = a.cost_center_id AND c.org_id = a.org_id
      WHERE a.org_id = ? AND ${isListSql('a')} ORDER BY a.asset_id`,
    [orgId],
  )
  const out = new Map<string, ListRow>()
  for (const r of rows) {
    const m = String(r.tag).match(/^list:d(\d+):r(\d+)$/)
    if (!m) continue
    out.set(String(r.tag), {
      assetId: Number(r.asset_id), tag: String(r.tag), documentId: Number(m[1]), row: Number(m[2]), name: String(r.asset_name),
      placeId: r.place_kind === 'site' ? null : String(r.cost_center_id), costCenterId: String(r.cost_center_id),
      basis: D(r.cost).toFixed(2), placedInService: String(r.pis), macrsClass: r.macrs_class, lifeMonths: Number(r.life_months),
    })
  }
  return out
}

/** A row's tax schedule by Pub 946 Table A-1 (macrs(): each year to the cent, the last year what rounding left). */
export function rowSchedule(r: Pick<ListRow, 'basis' | 'placedInService' | 'macrsClass'>): Array<{ year: number; amount: string }> {
  return macrs(r.basis, r.macrsClass, Number(r.placedInService.slice(0, 4))).map((x) => ({ year: x.tax_year, amount: x.amount }))
}

/** The starting chart's account by its number (1500, 1510, 5800), as the register's addAsset finds it. */
async function accountByNumber(conn: Conn, orgId: number, number: string): Promise<number | null> {
  const [a] = await q(conn, `SELECT account_id FROM gl_accounts WHERE org_id = ? AND account_number = ?`, [orgId, number])
  return a ? Number(a.account_id) : null
}

const dayOf = (v: unknown): string | null => {
  const s = String(v ?? '').trim()
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`
  const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  return us ? `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}` : null
}

/** Why a list line has no row (it stays read from the file), by tag. */
export type Held = Map<string, string>

/** What one list line's row is, or why it has none. */
export function rowOfLine(
  documentId: number, l: { ref: string; fields: Record<string, any> }, pooled: Array<{ documentId: number; ref: string; placed: string; placeId: string | null }>,
  places: Array<{ id: string; name: string; kind: string; machine: boolean }>, siteId: string | null,
): { tag: string; values: { name: string; costCenterId: number; basis: string; day: string; klass: '5-year' | '7-year'; lifeMonths: number } } | { tag: string | null; why: string } {
  const fl = l.fields
  const tag = listTag(documentId, l.ref)
  if (!tag) return { tag: null, why: `${l.ref} names no row of the file` }
  const name = String(fl.description ?? '').trim()
  const t = tableOf(fl.recovery == null ? null : String(fl.recovery), fl.method == null ? null : String(fl.method), fl.convention == null ? null : String(fl.convention))
  if (!('rates' in t)) return { tag, why: `no MACRS class read: ${t.why}` }
  const klass = t.table === 'Table A-1, 5-year' ? '5-year' : t.table === 'Table A-1, 7-year' ? '7-year' : null
  if (!klass) return { tag, why: `${t.table} is not a class the register keeps (MACRS 5- or 7-year): read from the file` }
  const day = dayOf(fl.placed)
  if (!day) return { tag, why: `no day placed in service read (${fl.placed ?? 'none given'})` }
  const basis = D(fl.basis ?? 0)
  if (!basis.gt(0)) return { tag, why: 'no basis read' }
  // Its place: where Pools placed its line, else where its Location says.
  const mine = pooled.filter((r) => r.documentId === documentId && r.ref === name)
  const at = mine.find((r) => r.placed === 'place') ?? mine.find((r) => r.placed === 'rest')
  let cc: string | null = null
  if (at) cc = at.placed === 'place' ? at.placeId : siteId
  else if (mine.length) return { tag, why: `placed ${mine[0].placed} on Pools, at no place` }
  else {
    const named = locationPlace(fl.place == null ? null : String(fl.place).trim() || null, places)
    if (!named) return { tag, why: fl.place ? `its Location (${fl.place}) is no place on the map: not placed yet` : 'no Location: not placed yet' }
    cc = named.placed === 'place' ? named.placeId : siteId
  }
  if (!cc) return { tag, why: 'the site has no place of its own for its rest' }
  return { tag, values: { name: name.slice(0, 200), costCenterId: Number(cc), basis: basis.toFixed(2), day, klass, lifeMonths: Number(klass.slice(0, 1)) * 12 } }
}

/**
 * Write the company's confirmed asset lists to `assets`: one row a line, updated in place by its tag when the list is
 * confirmed again, and the rows of a line or list no longer confirmed taken away (only a row nothing else points at: no
 * depreciation, usage or maintenance recorded against it). One transaction with the request that called it.
 */
export async function syncListAssets(conn: Conn, orgId: number, userId: number | null, ws: Workspace): Promise<{ written: number; removed: number; held: Held }> {
  const { assets: read } = await spendLinesOf(conn, orgId, ws)
  const stated = new Set(ws.files.filter((f) => fileState(f) === 'stated' && f.result.kind.value === 'asset_list').map((f) => Number(f.id.replace(/^d/, ''))))
  const held: Held = new Map()
  const keep: string[] = []
  const readDocs = new Set<number>()
  let written = 0
  if (read.length) {
    const places = await placesLite(conn, orgId)
    const pooled = await poolRowsLite(conn, orgId)
    const siteId = places.find((p) => p.kind === 'site')?.id ?? null
    const acc = { cost: await accountByNumber(conn, orgId, '1500'), accumulated: await accountByNumber(conn, orgId, '1510'), expense: await accountByNumber(conn, orgId, '5800') }
    for (const f of read) {
      if (!f.lines.length) continue
      readDocs.add(f.documentId)
      for (const l of await withExtras(conn, orgId, f)) {
        const r = rowOfLine(f.documentId, l, pooled, places, siteId)
        if ('why' in r) { if (r.tag) held.set(r.tag, r.why); continue }
        if (acc.cost == null || acc.accumulated == null || acc.expense == null) { held.set(r.tag, "the starting chart's 1500, 1510 and 5800 are not in these books"); continue }
        const v = r.values
        await conn.query(
          `INSERT INTO assets (org_id, asset_name, tag, cost_center_id, cost_account_id, accumulated_account_id, expense_account_id, acquired_on, placed_in_service,
                               cost, salvage, method, life_months, macrs_class, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?::date, ?::date, ?, 0, 'straight_line', ?, ?, ?)
           ON CONFLICT (org_id, tag) DO UPDATE SET asset_name = EXCLUDED.asset_name, cost_center_id = EXCLUDED.cost_center_id, acquired_on = EXCLUDED.acquired_on,
             placed_in_service = EXCLUDED.placed_in_service, cost = EXCLUDED.cost, life_months = EXCLUDED.life_months, macrs_class = EXCLUDED.macrs_class`,
          [orgId, v.name, r.tag, v.costCenterId, acc.cost, acc.accumulated, acc.expense, v.day, v.day, v.basis, v.lifeMonths, v.klass, userId],
        )
        keep.push(r.tag)
        written++
      }
    }
  }
  // Rows no longer backed: a list taken off Records (or no longer stated), or a line of a list read again that has none now.
  const gone = (await q(conn, `SELECT a.asset_id, a.tag FROM assets a WHERE a.org_id = ? AND ${isListSql('a')}`, [orgId]))
    .filter((r) => {
      const doc = Number(String(r.tag).match(/^list:d(\d+):/)?.[1] ?? NaN)
      return !stated.has(doc) || (readDocs.has(doc) && !keep.includes(String(r.tag)))
    })
    .map((r) => Number(r.asset_id))
  let removed = 0
  if (gone.length) {
    const [res] = await conn.query(
      `DELETE FROM assets a WHERE a.org_id = ? AND a.asset_id IN (${gone.map(() => '?').join(', ')}) AND a.status = 'in_service' AND a.opening_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM asset_depreciation d WHERE d.org_id = a.org_id AND d.asset_id = a.asset_id)
          AND NOT EXISTS (SELECT 1 FROM asset_usage u WHERE u.org_id = a.org_id AND u.asset_id = a.asset_id)
          AND NOT EXISTS (SELECT 1 FROM maintenance_events m WHERE m.org_id = a.org_id AND m.asset_id = a.asset_id)`,
      [orgId, ...gone],
    )
    removed = Number((res as any)?.affectedRows ?? (res as any)?.rowCount ?? 0)
  }
  return { written, removed, held }
}

/**
 * Lists confirmed before rows were kept get theirs on first read: a confirmed list with lines read and no row yet is
 * written now, as its confirm would have, by the person who confirmed it. Nothing is written once each has rows.
 */
export async function ensureListAssets(conn: Conn, orgId: number, ws: Workspace): Promise<boolean> {
  const docs = ws.files.filter((f) => fileState(f) === 'stated' && f.result.kind.value === 'asset_list').map((f) => Number(f.id.replace(/^d/, '')))
  if (!docs.length) return false
  const have = new Set((await q(conn, `SELECT a.tag FROM assets a WHERE a.org_id = ? AND ${isListSql('a')}`, [orgId])).map((r) => Number(String(r.tag).match(/^list:d(\d+):/)?.[1] ?? NaN)))
  const missing = docs.filter((d) => !have.has(d))
  if (!missing.length) return false
  const [by] = await q(conn, `SELECT decided_by FROM document_drafts WHERE org_id = ? AND document_id = ? AND decided_by IS NOT NULL ORDER BY draft_id DESC LIMIT 1`, [orgId, missing[0]])
  const out = await syncListAssets(conn, orgId, by?.decided_by == null ? null : Number(by.decided_by), ws)
  return out.written > 0
}
