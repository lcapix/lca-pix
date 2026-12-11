/**
 * Plan item 2, machines kept in `assets` (2026-12-10, Shreya: "yes store machines in assets", then "Now" for migrate-293).
 *
 * Each line of a fixed-asset list confirmed on Records is one row of `assets`, tagged `list:d<document>:r<row>`, so a list
 * confirmed again updates its rows and never adds them twice. The row holds everything the machines read:
 *  - its name, the place it sits at (cost_center_id: the place, or the site itself for the site's rest), its basis, the
 *    day placed in service, its MACRS class;
 *  - method 'macrs': the tax book only (no book life is invented; the list states only its tax method);
 *  - its rated kW, load factor and share of its place's hours, its maintenance plan and what that costs a year;
 *  - the file and row it came from (document_id, source).
 * Its Pub 946 schedule is written to `asset_depreciation` as 'tax' rows, one a tax year, never posted (no journal entry:
 * the plant's depreciation for the year is in its profit and loss). The books' readers read 'book' rows and leave the
 * 'macrs' method out, so nothing here can land in a ledger.
 *
 * A line whose method is not MACRS GDS (Table A-1, half-year), or that sits at no place yet, has no row and stays read
 * from the file, with why.
 */
import Decimal from 'decimal.js'
import type { PoolConnection } from '@/lib/db'
import type { Workspace } from '@/lib/workspace/types'
import { fileState } from '@/lib/workspace/files'
import { isListSql, LIST_TAG } from '@/lib/costing/list-rows'
import { macrs, type MacrsClass } from '@/lib/costing/depreciation'
import { locationPlace, placesLite, poolRowsLite, readNumber, spendLinesOf, tableOf, withExtras } from './machines'

type Conn = PoolConnection
const D = (x: Decimal.Value) => new Decimal(x)
async function q(conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> {
  const [r] = await conn.query(sql, params)
  return r as any[]
}

export { LIST_TAG } from '@/lib/costing/list-rows'
/** A list line's tag: its document and its row in the file (the row is the line's identity; names may repeat). */
export function listTag(documentId: number, ref: string): string | null {
  const row = ref.match(/ row (\d+)$/)?.[1]
  return row ? `${LIST_TAG}d${documentId}:r${row}` : null
}

/** What the row's book is: said wherever the machine is shown. */
export const TAX_BOOK = (klass: MacrsClass) =>
  `Tax book only: MACRS ${klass} by IRS Publication 946 Table A-1 (half-year). No book life: the list states none`

/** A row of `assets` made from a list line, with its tax schedule. */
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
  macrsClass: MacrsClass
  ratedKw: string | null
  loadFactor: string | null
  hoursShare: string | null
  maintenancePlan: string | null
  maintenancePerYear: string | null
  source: string | null
  /** Its Pub 946 years, from its 'tax' rows of asset_depreciation. */
  schedule: Array<{ year: number; amount: string }>
}

const dec = (v: unknown) => (v == null ? null : D(String(v)).toFixed())

/** Every row made from a list (written since migrate-293: it names its file), by tag, with its tax years. */
export async function listRows(conn: Conn, orgId: number): Promise<Map<string, ListRow>> {
  const rows = await q(
    conn,
    `SELECT a.asset_id, a.tag, a.asset_name, a.cost_center_id, c.place_kind, a.cost::text AS cost, a.placed_in_service::text AS pis, a.macrs_class,
            a.rated_kw::text AS rated_kw, a.load_factor::text AS load_factor, a.hours_share::text AS hours_share, a.maintenance_plan,
            a.maintenance_per_year::text AS maintenance_per_year, a.document_id, a.source
       FROM assets a JOIN cost_centers c ON c.cost_center_id = a.cost_center_id AND c.org_id = a.org_id
      WHERE a.org_id = ? AND ${isListSql('a')} AND a.document_id IS NOT NULL ORDER BY a.asset_id`,
    [orgId],
  )
  const years = new Map<number, Array<{ year: number; amount: string }>>()
  for (const r of await q(
    conn,
    `SELECT d.asset_id, EXTRACT(YEAR FROM d.period_start)::int AS y, d.amount::text AS amount FROM asset_depreciation d
       JOIN assets a ON a.asset_id = d.asset_id AND a.org_id = d.org_id
      WHERE d.org_id = ? AND d.book = 'tax' AND ${isListSql('a')} ORDER BY d.asset_id, d.period_start`,
    [orgId],
  )) (years.get(Number(r.asset_id)) ?? years.set(Number(r.asset_id), []).get(Number(r.asset_id))!).push({ year: Number(r.y), amount: D(r.amount).toFixed(2) })
  const out = new Map<string, ListRow>()
  for (const r of rows) {
    const m = String(r.tag).match(/^list:d(\d+):r(\d+)$/)
    if (!m) continue
    out.set(String(r.tag), {
      assetId: Number(r.asset_id), tag: String(r.tag), documentId: Number(m[1]), row: Number(m[2]), name: String(r.asset_name),
      placeId: r.place_kind === 'site' ? null : String(r.cost_center_id), costCenterId: String(r.cost_center_id),
      basis: D(r.cost).toFixed(2), placedInService: String(r.pis), macrsClass: r.macrs_class,
      ratedKw: dec(r.rated_kw), loadFactor: dec(r.load_factor), hoursShare: dec(r.hours_share),
      maintenancePlan: r.maintenance_plan ?? null, maintenancePerYear: r.maintenance_per_year == null ? null : D(r.maintenance_per_year).toFixed(2),
      source: r.source ?? null, schedule: years.get(Number(r.asset_id)) ?? [],
    })
  }
  return out
}

/** A basis's tax years by Pub 946 Table A-1 (macrs(): each year to the cent, the last year what rounding left). */
export function taxSchedule(basis: string, placedInService: string, klass: MacrsClass): Array<{ year: number; amount: string }> {
  return macrs(basis, klass, Number(placedInService.slice(0, 4))).map((x) => ({ year: x.tax_year, amount: x.amount }))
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
): { tag: string; values: RowValues } | { tag: string | null; why: string } {
  const fl = l.fields
  const tag = listTag(documentId, l.ref)
  if (!tag) return { tag: null, why: `${l.ref} names no row of the file` }
  const name = String(fl.description ?? '').trim()
  const t = tableOf(fl.recovery == null ? null : String(fl.recovery), fl.method == null ? null : String(fl.method), fl.convention == null ? null : String(fl.convention))
  if (!('rates' in t)) return { tag, why: `no MACRS class read: ${t.why}` }
  const years = t.table.match(/^Table A-1, (\d+)-year$/)?.[1]
  if (!years) return { tag, why: `${t.table} is not MACRS GDS (Table A-1, half-year), the tax book a row keeps: read from the file` }
  const klass = `${years}-year` as MacrsClass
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
  const n = (v: unknown, dp: number) => { const x = readNumber(v); return x && x.gt(0) ? x.toDecimalPlaces(dp, Decimal.ROUND_HALF_UP).toFixed() : null }
  const share = n(fl.hours_share, 18), lf = n(fl.load_factor, 4)
  return { tag, values: {
    name: name.slice(0, 200), costCenterId: Number(cc), basis: basis.toFixed(2), day, klass,
    ratedKw: n(fl.power_kw, 4), loadFactor: lf && D(lf).lte(1) ? lf : null, hoursShare: share && D(share).lte(1) ? share : null,
    maintenancePlan: fl.maintenance_plan ? String(fl.maintenance_plan).trim().slice(0, 500) : null,
    maintenancePerYear: fl.maintenance_year == null || readNumber(fl.maintenance_year) == null ? null : readNumber(fl.maintenance_year)!.toFixed(2),
    source: l.ref.slice(0, 255),
  } }
}

/** What a list line's row holds. */
export interface RowValues {
  name: string; costCenterId: number; basis: string; day: string; klass: MacrsClass
  ratedKw: string | null; loadFactor: string | null; hoursShare: string | null; maintenancePlan: string | null; maintenancePerYear: string | null; source: string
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
  const taxYears: Array<{ assetId: number; year: number; amount: string }> = []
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
        // The adapter returns the row's id as insertId, updated or inserted (it adds RETURNING asset_id).
        const [got] = await conn.query(
          `INSERT INTO assets (org_id, asset_name, tag, cost_center_id, cost_account_id, accumulated_account_id, expense_account_id, acquired_on, placed_in_service,
                               cost, salvage, method, life_months, macrs_class, rated_kw, load_factor, hours_share, maintenance_plan, maintenance_per_year,
                               document_id, source, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?::date, ?::date, ?, 0, 'macrs', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (org_id, tag) DO UPDATE SET asset_name = EXCLUDED.asset_name, cost_center_id = EXCLUDED.cost_center_id, acquired_on = EXCLUDED.acquired_on,
             placed_in_service = EXCLUDED.placed_in_service, cost = EXCLUDED.cost, method = 'macrs', life_months = NULL, macrs_class = EXCLUDED.macrs_class,
             rated_kw = EXCLUDED.rated_kw, load_factor = EXCLUDED.load_factor, hours_share = EXCLUDED.hours_share, maintenance_plan = EXCLUDED.maintenance_plan,
             maintenance_per_year = EXCLUDED.maintenance_per_year, document_id = EXCLUDED.document_id, source = EXCLUDED.source`,
          [orgId, v.name, r.tag, v.costCenterId, acc.cost, acc.accumulated, acc.expense, v.day, v.day, v.basis, v.klass, v.ratedKw, v.loadFactor, v.hoursShare,
           v.maintenancePlan, v.maintenancePerYear, f.documentId, v.source, userId],
        )
        taxYears.push(...taxSchedule(v.basis, v.day, v.klass).map((x) => ({ assetId: Number((got as any).insertId), ...x })))
        keep.push(r.tag)
        written++
      }
    }
  }
  // Each row's tax years, written again whole (one row a tax year, never posted).
  const ids = [...new Set(taxYears.map((x) => x.assetId))]
  if (ids.length) {
    await conn.query(`DELETE FROM asset_depreciation WHERE org_id = ? AND book = 'tax' AND asset_id = ANY(?::integer[])`, [orgId, ids])
    for (let i = 0; i < taxYears.length; i += 400) {
      const part = taxYears.slice(i, i + 400)
      await conn.query(
        `INSERT INTO asset_depreciation (org_id, asset_id, period_start, period_end, amount, book) VALUES ${part.map(() => `(?, ?, ?::date, ?::date, ?, 'tax')`).join(', ')}`,
        part.flatMap((x) => [orgId, x.assetId, `${x.year}-01-01`, `${x.year}-12-31`, x.amount]),
      )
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
    // Its tax years go with it; a row something else points at (a posted year, usage, maintenance) stays.
    const free = `a.org_id = ? AND a.asset_id = ANY(?::integer[]) AND a.status = 'in_service' AND a.opening_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM asset_depreciation d WHERE d.org_id = a.org_id AND d.asset_id = a.asset_id AND d.book = 'book')
          AND NOT EXISTS (SELECT 1 FROM asset_usage u WHERE u.org_id = a.org_id AND u.asset_id = a.asset_id)
          AND NOT EXISTS (SELECT 1 FROM maintenance_events m WHERE m.org_id = a.org_id AND m.asset_id = a.asset_id)`
    await conn.query(`DELETE FROM asset_depreciation x WHERE x.org_id = ? AND x.book = 'tax' AND x.asset_id IN (SELECT a.asset_id FROM assets a WHERE ${free})`, [orgId, orgId, gone])
    const [res] = await conn.query(`DELETE FROM assets a WHERE ${free}`, [orgId, gone])
    removed = Number((res as any)?.affectedRows ?? (res as any)?.rowCount ?? 0)
  }
  return { written, removed, held }
}

/**
 * Lists confirmed before rows were kept (or before migrate-293 gave rows their fields) get them on first read: a
 * confirmed list that no row names is written now, as its confirm would have, by the person who confirmed it. Nothing
 * is written once each list has its rows.
 */
export async function ensureListAssets(conn: Conn, orgId: number, ws: Workspace): Promise<boolean> {
  const docs = ws.files.filter((f) => fileState(f) === 'stated' && f.result.kind.value === 'asset_list').map((f) => Number(f.id.replace(/^d/, '')))
  if (!docs.length) return false
  // A list is written when no row names it: confirmed before rows were kept, or kept before migrate-293 (no document_id).
  const have = new Set((await q(conn, `SELECT DISTINCT a.document_id FROM assets a WHERE a.org_id = ? AND ${isListSql('a')} AND a.document_id IS NOT NULL`, [orgId])).map((r) => Number(r.document_id)))
  const missing = docs.filter((d) => !have.has(d))
  if (!missing.length) return false
  const [by] = await q(conn, `SELECT decided_by FROM document_drafts WHERE org_id = ? AND document_id = ? AND decided_by IS NOT NULL ORDER BY draft_id DESC LIMIT 1`, [orgId, missing[0]])
  const out = await syncListAssets(conn, orgId, by?.decided_by == null ? null : Number(by.decided_by), ws)
  return out.written > 0
}
