/**
 * R2 (doc 14): the plant model's places as the engine reads them. A place is a cost_centers row (migrate-249: site, line,
 * stage, operation, task, nested); its drivers are its current place_drivers rows (migrate-284), each a resource (a
 * Library item, priced and factored by it) or a rate. Read live on every load and attached to each product's model, never
 * written with it: a place's edit reaches every product that has a step there.
 */
import Decimal from 'decimal.js'
import type { PoolConnection } from '@/lib/db'
import type { Item, Model, Place, PlaceDriver, Source } from '@/lib/model/types'
import { isWasteItem } from '@/lib/model/engine'
import { wasteCostSaid, wasteOverhead } from './waste-overhead'

type Conn = PoolConnection
const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => { const [r] = await conn.query(sql, params); return r as any[] }
/** A stored number as the model writes it (no trailing zeros), as lib/workspace/sql.ts reads them. */
const num = (v: unknown): string | null => (v == null ? null : new Decimal(String(v)).toFixed())

export const sourceOfRow = (label: string, kind: Source['kind'], url: string | null, year: number | null): Source => ({
  label, kind, ...(url ? { url } : {}), ...(year != null ? { year: Number(year) } : {}),
})

export interface PlaceRow {
  id: number
  facilityId: number
  name: string
  code: string
  kind: Place['kind']
  parentId: number | null
  active: boolean
  /** The books' own centre (the default for lines that name none, "General" from seedSite), not a place a person made. */
  books: boolean
}

/** Every place of the company (retired ones too: steps may still name them), in the order they were made. */
export async function placeRows(conn: Conn, orgId: number): Promise<PlaceRow[]> {
  return (await rowsOf(conn, `SELECT cost_center_id, facility_id, center_name, code, center_kind, place_kind, parent_id, is_active FROM cost_centers WHERE org_id = ? ORDER BY cost_center_id`, [orgId]))
    .map((r) => ({ id: Number(r.cost_center_id), facilityId: Number(r.facility_id), name: String(r.center_name), code: String(r.code), kind: r.place_kind, parentId: r.parent_id == null ? null : Number(r.parent_id), active: !!r.is_active, books: r.center_kind === 'administration' && r.place_kind !== 'site' }))
}

/** A place's path: the places above it, nearest first, by name. */
export function pathOf(rows: Map<number, PlaceRow>, id: number): string[] {
  const out: string[] = []
  let at = rows.get(id)?.parentId ?? null
  for (let hops = 0; at != null && hops < 64; hops++) {
    const p = rows.get(at)
    if (!p) break
    out.push(p.name)
    at = p.parentId
  }
  return out
}

/** The current drivers of every place, each resource with its Library item (by the item's row id). */
export async function loadPlaces(conn: Conn, orgId: number, itemOf: (itemId: number) => Item | undefined): Promise<Record<string, Place>> {
  const rows = await placeRows(conn, orgId)
  const byId = new Map(rows.map((r) => [r.id, r]))
  const drivers = await rowsOf(conn, `SELECT * FROM place_drivers WHERE org_id = ? AND ended_at IS NULL ORDER BY driver_id`, [orgId])
  const out: Record<string, Place> = {}
  for (const r of rows) {
    out[String(r.id)] = { id: String(r.id), name: r.name, kind: r.kind, parentId: r.parentId == null ? null : String(r.parentId), path: pathOf(byId, r.id), ...(r.active ? {} : { retired: true }), ...(r.books ? { books: true } : {}), drivers: [] }
  }
  for (const d of drivers) {
    const place = out[String(d.cost_center_id)]
    if (!place) continue
    const item = d.item_id == null ? undefined : itemOf(Number(d.item_id))
    const driver: PlaceDriver = {
      id: `d${d.driver_id}`, basis: d.basis, label: d.label,
      ...(d.item_id != null ? { ...(item ? { item: structuredClone(item) } : {}), quantity: num(d.quantity)!, unit: d.unit } : d.minutes != null ? { minutes: num(d.minutes)! } : { amount: num(d.amount)!, currency: d.currency }),
      source: sourceOfRow(d.source, d.source_kind, d.source_url, d.source_year),
    }
    // A resource whose item cannot be read (it should always be): left off, never counted as nothing.
    if (d.item_id != null && !item) continue
    place.drivers.push(driver)
  }
  // R6.14 item 3: a waste's step carries its carbon at $0; its cost line says which P&L line holds the hauler's dollars.
  const wastes = Object.values(out).flatMap((p) => p.drivers).filter((d) => isWasteItem(d.item))
  if (wastes.length) {
    const said = wasteCostSaid(await wasteOverhead(conn, orgId))
    for (const d of wastes) d.item!.wasteCost = said
  }
  return out
}

/**
 * A product model with the company's places and the site's grid (read live; persist never writes them). Every place is
 * attached, one shared object, so a draft that moves a step to a place no product uses yet still finds its drivers; the
 * model a screen is sent carries only the places it uses (placesUsed).
 */
export function withPlant(model: Model, places: Record<string, Place>, grid: Model['grid'] | null, batches?: Model['batches']): Model {
  if (Object.keys(places).length) model.places = places
  else delete model.places
  if (grid) model.grid = grid
  else delete model.grid
  if (batches && Object.keys(batches).length) model.batches = batches
  else delete model.batches
  return model
}

/**
 * R5a: runs and units made in the year per product, from the production orders read into the workspace (each order is
 * one run; a year's production log is not, so a plant that keeps only a yearly log states no runs, and says so). Keyed
 * by the model's item id.
 */
export async function batchesOf(conn: Conn, orgId: number, year: number | null, itemOf: (itemId: number) => Item | undefined): Promise<NonNullable<Model['batches']>> {
  if (year == null) return {}
  const rows = await rowsOf(
    conn,
    `SELECT j.item_id, count(*)::text AS runs, sum(j.quantity)::text AS units FROM jobs j
       JOIN document_drafts d ON d.document_id = j.document_id AND d.org_id = j.org_id AND d.intake_kind = 'production_orders'
      WHERE j.org_id = ? AND j.item_id IS NOT NULL AND j.quantity > 0 AND extract(year FROM j.opened_on) = ?
      GROUP BY j.item_id`,
    [orgId, year],
  )
  const out: NonNullable<Model['batches']> = {}
  for (const r of rows) {
    const item = itemOf(Number(r.item_id))
    if (item) out[item.id] = { runs: String(r.runs), units: String(Number(r.units)), year }
  }
  return out
}

/** The model as a screen is sent it: only the places its steps and versions are done at. */
export function placesUsed(model: Model): Model {
  if (!model.places) return model
  const used: Record<string, Place> = {}
  for (const r of Object.values(model.recipes)) {
    for (const op of r.operations) if (op.placeId && model.places[op.placeId]) used[op.placeId] = model.places[op.placeId]
    if (r.madeAt && model.places[r.madeAt]) used[r.madeAt] = model.places[r.madeAt]
  }
  const { places: _all, ...rest } = model
  return Object.keys(used).length ? { ...rest, places: used } : rest
}
