/**
 * The USLCI catalogue in the database (migrate-283, doc 14 R1): searched by name, read as a factor, and the record of
 * each suggestion made for an item (item_factor_suggestions: held until a person uses it or says "not this").
 *
 * The catalogue is reference data, the same for every company; a suggestion belongs to the company whose item it is.
 * An item is named by its key (the workspace's id for it): a key may stand for more than one stock row (a product's own
 * copy, S6), and a suggestion's decision is kept on each of them.
 */
import type { PoolConnection } from '@/lib/db'
import { IMPACT_CODES, isImpactCode, type ImpactCode } from '@/lib/model/impacts'
import type { CatalogueDataset } from './materials'

type Conn = PoolConnection
async function q(conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> {
  const [r] = await conn.query(sql, params)
  return r as any[]
}

export interface CatalogueRow {
  id: string
  name: string
  unit: string
  location: string | null
  year: number | null
  type: string
  carbon: string
  note: string | null
}

/** Datasets whose name holds every word asked for, carbon beside each (the eGRID rows have no carbon of their own here). */
export async function searchCatalogue(conn: Conn, words: string, limit = 30): Promise<CatalogueRow[]> {
  const terms = words.split(/\s+/).map((w) => w.trim()).filter((w) => w.length >= 2).slice(0, 6)
  if (!terms.length) return []
  // The ci collation is nondeterministic: LIKE needs a deterministic one ("C"), and ILIKE then ignores case.
  const rows = await q(
    conn,
    `SELECT d.dataset_id, d.name, d.unit, d.location, d.data_year, d.process_type, d.note, i.value::text AS carbon
       FROM lci_datasets d JOIN lci_dataset_impacts i ON i.dataset_id = d.dataset_id AND i.method = 'IPCC AR6' AND i.category = 'gwp'
      WHERE ${terms.map(() => `d.name COLLATE "C" ILIKE ?`).join(' AND ')}
      ORDER BY length(d.name), d.name COLLATE "C" LIMIT ${Math.max(1, Math.min(100, Math.floor(limit)))}`,
    terms.map((t) => `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`),
  )
  return rows.map((r) => ({
    id: String(r.dataset_id), name: String(r.name), unit: String(r.unit), location: r.location ?? null,
    year: r.data_year == null ? null : Number(r.data_year), type: String(r.process_type), carbon: String(r.carbon), note: r.note ?? null,
  }))
}

/** One dataset with carbon (IPCC AR6) and every TRACI 2.1 category, or null when the catalogue has no such dataset. */
export async function catalogueDataset(conn: Conn, id: string): Promise<(CatalogueDataset & { note: string | null; type: string }) | null> {
  const [d] = await q(conn, `SELECT dataset_id, name, unit, location, location_code, data_year, source_url, note, process_type FROM lci_datasets WHERE dataset_id = ?`, [id])
  if (!d) return null
  const rows = await q(conn, `SELECT method, category, value::text AS value FROM lci_dataset_impacts WHERE dataset_id = ?`, [id])
  const carbon = rows.find((r) => r.method === 'IPCC AR6' && r.category === 'gwp')
  if (!carbon) return null
  const impacts = {} as Record<ImpactCode, string>
  for (const r of rows) if (r.method === 'TRACI 2.1' && isImpactCode(String(r.category))) impacts[r.category as ImpactCode] = String(r.value)
  if (!IMPACT_CODES.every((k) => impacts[k] != null)) return null
  return {
    id: String(d.dataset_id), name: String(d.name), unit: String(d.unit), location: String(d.location ?? ''), locationCode: String(d.location_code ?? ''),
    year: d.data_year == null ? null : Number(d.data_year), url: String(d.source_url ?? ''), carbon: String(carbon.value), impacts,
    note: d.note ?? null, type: String(d.process_type),
  }
}

/** These datasets' results in one method (R8), by dataset and category, each value as kept. */
export async function methodValues(conn: Conn, method: string, ids: string[]): Promise<Map<string, Record<string, string>>> {
  const out = new Map<string, Record<string, string>>()
  if (!ids.length) return out
  for (const r of await q(conn, `SELECT dataset_id, category, value::text AS value FROM lci_dataset_impacts WHERE method = ? AND dataset_id = ANY(?)`, [method, ids])) {
    const row = out.get(String(r.dataset_id)) ?? {}
    row[String(r.category)] = String(r.value)
    out.set(String(r.dataset_id), row)
  }
  return out
}

export type SuggestionStatus = 'held' | 'used' | 'declined'
/** One suggestion for one item: the stock keys it goes by (its own id, and '<product>/<id>' for a product's own copy). */
export interface SuggestionRecord { keys: string[]; datasetId: string; on: 'name' | 'spec_sheet'; text: string; why: string; standIn: boolean }

/** Every decision kept, by stock key and dataset: declined wins over used, used over held. */
export async function suggestionStates(conn: Conn, orgId: number): Promise<Map<string, Map<string, SuggestionStatus>>> {
  const out = new Map<string, Map<string, SuggestionStatus>>()
  const rank: Record<SuggestionStatus, number> = { held: 0, used: 1, declined: 2 }
  for (const r of await q(
    conn,
    `SELECT s.item_key, f.dataset_id, f.status FROM item_factor_suggestions f
       JOIN stock_items s ON s.item_id = f.item_id AND s.org_id = f.org_id
      WHERE f.org_id = ? AND s.item_key IS NOT NULL`,
    [orgId],
  )) {
    const by = out.get(String(r.item_key)) ?? new Map<string, SuggestionStatus>()
    const st = r.status as SuggestionStatus
    if (!by.has(r.dataset_id) || rank[st] > rank[by.get(r.dataset_id)!]) by.set(r.dataset_id, st)
    out.set(String(r.item_key), by)
  }
  return out
}

/** Suggestions made: kept as held on each stock row of the item, once (a later listing adds nothing). */
export async function holdSuggestions(conn: Conn, orgId: number, list: SuggestionRecord[]): Promise<void> {
  // A stock key and what is suggested for it, a row each, a few hundred to a statement: a car's list has thousands.
  const rows = list.flatMap((s) => s.keys.map((k) => [k, s.datasetId, s.on, s.text.slice(0, 255), s.why.slice(0, 500), s.standIn]))
  for (let k = 0; k < rows.length; k += MANY) {
    const part = rows.slice(k, k + MANY)
    await conn.query(
      `INSERT INTO item_factor_suggestions (org_id, item_id, dataset_id, matched_on, matched_text, why, stand_in)
       SELECT s.org_id, s.item_id, v.dataset_id, v.matched_on, v.matched_text, v.why, v.stand_in
         FROM (VALUES ${part.map(() => '(?::text, ?::text, ?::text, ?::text, ?::text, ?::boolean)').join(', ')}) AS v(item_key, dataset_id, matched_on, matched_text, why, stand_in)
         JOIN stock_items s ON s.org_id = ? AND s.item_key = v.item_key
       ON CONFLICT (org_id, item_id, dataset_id) DO NOTHING`,
      [...part.flat(), orgId],
    )
  }
}
const MANY = 1000

/** A person's decisions on suggestions, by whom and when, on each stock row of each item; the rows they changed. */
export async function decideSuggestions(conn: Conn, orgId: number, userId: number, list: Array<{ s: SuggestionRecord; status: 'used' | 'declined' }>): Promise<number> {
  await holdSuggestions(conn, orgId, list.map((x) => x.s))
  // One decision for a stock key and a dataset, the last one said.
  const rows = [...new Map(list.flatMap(({ s, status }) => s.keys.map((k) => [`${k}\n${s.datasetId}`, [k, s.datasetId, status]] as const))).values()]
  let changed = 0
  for (let k = 0; k < rows.length; k += MANY) {
    const part = rows.slice(k, k + MANY)
    const [r] = await conn.query(
      `UPDATE item_factor_suggestions f SET status = v.status, decided_by = ?, decided_at = now()
         FROM stock_items s JOIN (VALUES ${part.map(() => '(?::text, ?::text, ?::text)').join(', ')}) AS v(item_key, dataset_id, status) ON v.item_key = s.item_key
        WHERE f.org_id = ? AND f.dataset_id = v.dataset_id AND s.org_id = f.org_id AND s.item_id = f.item_id`,
      [userId || null, ...part.flat(), orgId],
    )
    changed += Number((r as any).affectedRows ?? (r as any).rowCount ?? 0)
  }
  return changed
}
