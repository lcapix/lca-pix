/**
 * The product model in the database (migrate-233; stage B3). Items are Books'
 * stock_items; factors are rows of the one library (ghg_factors) linked by rule;
 * labour and tariff prices can come from Books' rate cards; recipes, operations,
 * inputs, dated prices and frozen runs are the product side. saveModel writes
 * a model, loadModel reads back everything one item needs, freezeRun keeps a
 * result with what it used. Every call runs inside the caller's org-scoped
 * transaction (app.org_id set), so row-level security holds.
 */
import type { PoolConnection } from '@/lib/db'
import type { DatedValue, FactorValue, Input, Item, Model, Operation, ProductResult, Recipe, Source } from './types'

export type Conn = PoolConnection

/** ghg_factors.valid_from is required; an open start is kept as this date and read back as it. */
export const OPEN_START = '1900-01-01'

async function rows(conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> {
  const [r] = await conn.query(sql, params)
  return r as any[]
}
async function insert(conn: Conn, sql: string, params: unknown[]): Promise<number> {
  const [r] = await conn.query(sql, params)
  return Number((r as any).insertId)
}
const day = (d: unknown): string | null => (d == null ? null : d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10))
const sourceCols = (s: Source) => [s.label.slice(0, 255), s.url ?? null, s.kind, s.year ?? null]
const sourceOf = (r: any): Source => ({
  label: r.source,
  kind: r.source_kind,
  ...(r.source_url ? { url: r.source_url } : {}),
  ...(r.source_year != null ? { year: Number(r.source_year) } : {}),
})

/** The unit an item is stocked in: pieces when it is bought in packs, else the unit it is priced or factored per. */
function stockUnit(item: Item): string {
  if (item.perPurchase && item.perPurchase !== '1') return 'piece'
  return item.prices[0]?.perUnit ?? item.factors[0]?.perUnit ?? 'piece'
}

/** Scope of a factor row in the library: grid electricity 2, fuels 1, everything bought 3 (category 1). */
function scopeOf(item: Item, f: FactorValue): [number, number | null] {
  if (item.category === 'energy') return f.perUnit.toLowerCase() === 'kwh' ? [2, null] : [1, null]
  return [3, 1]
}

async function workCentre(conn: Conn, orgId: number, name: string): Promise<number> {
  const [found] = await rows(conn, `SELECT cost_center_id FROM cost_centers WHERE org_id = ? AND center_name = ?`, [orgId, name])
  if (found) return Number(found.cost_center_id)
  const [site] = await rows(conn, `SELECT facility_id FROM facilities WHERE org_id = ? ORDER BY facility_id LIMIT 1`, [orgId])
  if (!site) throw new Error('a work centre needs a site: the company has none')
  const code = `WC-${name.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 14)}`
  return insert(conn, `INSERT INTO cost_centers (org_id, facility_id, code, center_name, center_kind) VALUES (?, ?, ?, ?, 'production')`, [orgId, site.facility_id, code, name.slice(0, 120)])
}

/** Write a model; returns the database id of each model item. */
export async function saveModel(conn: Conn, orgId: number, model: Model): Promise<Record<string, number>> {
  const itemIds: Record<string, number> = {}
  const factorIds = new Map<string, number>()
  // Library rows this model adds are named product-<n>, after the ones the company already has.
  const [{ n: had }] = await rows(conn, `SELECT count(*) AS n FROM ghg_factors WHERE org_id = ? AND activity COLLATE "C" LIKE 'product-%'`, [orgId])
  let n = Number(had)
  for (const item of Object.values(model.items)) {
    const pack = item.perPurchase && item.perPurchase !== '1' ? item.perPurchase : null
    const id = await insert(
      conn,
      // Not stock (no stores, no inventory account) until Books takes the item into stock.
      `INSERT INTO stock_items (org_id, item_name, sku, stock_unit, purchase_unit, stock_per_purchase, category, weight_kg, weight_source, material, stocked)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, false)`,
      [orgId, item.name.slice(0, 200), item.id.slice(0, 60), stockUnit(item), pack ? 'pack' : null, pack, item.category,
       item.weightKg ?? null, item.weightKg != null ? (item.weightSource?.label ?? 'not stated').slice(0, 500) : null, item.material ?? null],
    )
    itemIds[item.id] = id
    for (const p of item.prices) {
      await conn.query(
        `INSERT INTO item_prices (org_id, item_id, price, per_unit, valid_from, valid_to, source, source_url, source_kind, source_year) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [orgId, id, p.value, p.perUnit, p.validFrom ?? null, p.validTo ?? null, ...sourceCols(p.source)],
      )
    }
    for (const f of item.factors) {
      // One library row per distinct factor; items sharing a factor share the row.
      const key = [f.value, f.perUnit, f.source.label, f.validFrom ?? '', f.validTo ?? ''].join('|')
      let fid = factorIds.get(key)
      if (fid == null) {
        const [scope, cat] = scopeOf(item, f)
        fid = await insert(
          conn,
          `INSERT INTO ghg_factors (org_id, activity, scope, scope3_category, unit, co2e_kg, valid_from, valid_to, source, source_url, factor_set)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [orgId, `product-${++n}`, scope, cat, f.perUnit, f.value, f.validFrom ?? OPEN_START, f.validTo ?? null, f.source.label.slice(0, 255), f.source.url ?? null, f.source.label.slice(0, 120)],
        )
        factorIds.set(key, fid)
      }
      await conn.query(`INSERT INTO item_factors (org_id, item_id, factor_id, rule) VALUES (?, ?, ?, ?)`, [orgId, id, fid, f.rule])
    }
  }
  for (const r of Object.values(model.recipes)) {
    const rid = await insert(
      conn,
      `INSERT INTO recipes (org_id, item_id, version, valid_from, valid_to, base_quantity, source) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [orgId, itemIds[r.itemId], r.version.slice(0, 60), r.validFrom ?? null, r.validTo ?? null, r.baseQuantity, `recipe version ${r.version}`.slice(0, 255)],
    )
    const saveInput = async (i: Input, opId: number | null) =>
      conn.query(
        `INSERT INTO recipe_inputs (org_id, recipe_id, operation_id, item_id, label, kind, quantity, unit, placed, source, source_url, source_kind, source_year, carries_item_id, distance_km)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [orgId, rid, opId, itemIds[i.itemId], i.label.slice(0, 200), i.kind, i.quantity, i.unit, i.placed ?? 'named', ...sourceCols(i.source), i.leg ? itemIds[i.leg.carries] : null, i.leg?.distanceKm ?? null],
      )
    for (const op of r.operations) {
      const wc = op.workCentre ? await workCentre(conn, orgId, op.workCentre) : null
      const oid = await insert(
        conn,
        `INSERT INTO operations (org_id, recipe_id, seq, operation_name, work_centre_id, group_label, outputs, remark) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [orgId, rid, op.seq, op.name.slice(0, 160), wc, op.group ?? null, op.outputs ?? null, op.remark ?? null],
      )
      for (const i of op.inputs) await saveInput(i, oid)
    }
    for (const i of r.unallocated) await saveInput(i, null)
  }
  return itemIds
}

/** Read back everything one item needs: it, its recipe versions, and every item they consume, all the way down. */
export async function loadModel(conn: Conn, orgId: number, itemId: number): Promise<Model> {
  const items: Record<string, Item> = {}
  const recipes: Record<string, Recipe> = {}
  const queue = [itemId]
  while (queue.length) {
    const id = queue.shift()!
    if (items[String(id)]) continue
    const [row] = await rows(conn, `SELECT * FROM stock_items WHERE org_id = ? AND item_id = ?`, [orgId, id])
    if (!row) throw new Error(`item ${id} not found`)
    const prices: DatedValue[] = (await rows(conn, `SELECT * FROM item_prices WHERE org_id = ? AND item_id = ? ORDER BY price_id`, [orgId, id])).map((p) => ({
      value: p.price, perUnit: p.per_unit, validFrom: day(p.valid_from), validTo: day(p.valid_to), source: sourceOf(p),
    }))
    if (row.rate_card_id != null) {
      // A labour or tariff item: each version of its rate card is a dated price (the wage, or the energy rate).
      for (const v of await rows(
        conn,
        `SELECT v.valid_from, v.valid_to, v.source, v.source_url, p.price, p.per_unit
           FROM rate_card_versions v JOIN rate_card_parts p ON p.version_id = v.version_id AND p.org_id = v.org_id
          WHERE v.org_id = ? AND v.rate_card_id = ? AND p.part_kind IN ('wage', 'energy') AND p.band IS NULL
          ORDER BY v.valid_from`,
        [orgId, row.rate_card_id],
      )) {
        prices.push({ value: v.price, perUnit: v.per_unit, validFrom: day(v.valid_from), validTo: day(v.valid_to), source: { label: v.source, kind: 'published', ...(v.source_url ? { url: v.source_url } : {}) } })
      }
    }
    const factors: FactorValue[] = (await rows(
      conn,
      `SELECT l.rule, f.co2e_kg, f.unit, f.valid_from, f.valid_to, f.source, f.source_url
         FROM item_factors l JOIN ghg_factors f ON f.factor_id = l.factor_id AND f.org_id = l.org_id
        WHERE l.org_id = ? AND l.item_id = ? ORDER BY l.link_id`,
      [orgId, id],
    )).map((f) => ({
      value: f.co2e_kg, perUnit: f.unit, rule: f.rule, validFrom: day(f.valid_from), validTo: day(f.valid_to),
      source: { label: f.source, kind: f.rule === 'proxy' ? 'proxy' : 'published', ...(f.source_url ? { url: f.source_url } : {}) },
    }))
    items[String(id)] = {
      id: String(id), name: row.item_name, category: row.category ?? 'part',
      perPurchase: row.stock_per_purchase ?? (row.purchase_unit ? null : '1'),
      weightKg: row.weight_kg ?? null,
      ...(row.weight_source ? { weightSource: { label: row.weight_source, kind: 'published' as const } } : {}),
      material: row.material ?? null,
      prices,
      factors,
    }
    for (const r of await rows(conn, `SELECT * FROM recipes WHERE org_id = ? AND item_id = ? ORDER BY recipe_id`, [orgId, id])) {
      const ops = await rows(conn, `SELECT o.*, c.center_name FROM operations o LEFT JOIN cost_centers c ON c.cost_center_id = o.work_centre_id AND c.org_id = o.org_id WHERE o.org_id = ? AND o.recipe_id = ? ORDER BY o.seq`, [orgId, r.recipe_id])
      const inputs = await rows(conn, `SELECT * FROM recipe_inputs WHERE org_id = ? AND recipe_id = ? ORDER BY input_id`, [orgId, r.recipe_id])
      const toInput = (i: any): Input => ({
        id: `i${i.input_id}`, itemId: String(i.item_id), label: i.label, kind: i.kind, quantity: i.quantity, unit: i.unit,
        placed: i.placed, source: sourceOf(i),
        ...(i.carries_item_id != null ? { leg: { carries: String(i.carries_item_id), distanceKm: String(Number(i.distance_km)) } } : {}),
      })
      const operations: Operation[] = ops.map((o) => ({
        id: `o${o.operation_id}`, seq: Number(o.seq), name: o.operation_name,
        ...(o.center_name ? { workCentre: o.center_name } : {}),
        ...(o.group_label ? { group: o.group_label } : {}),
        ...(o.outputs ? { outputs: o.outputs } : {}),
        ...(o.remark ? { remark: o.remark } : {}),
        inputs: inputs.filter((i) => Number(i.operation_id) === Number(o.operation_id)).map(toInput),
      }))
      recipes[`r${r.recipe_id}`] = {
        id: `r${r.recipe_id}`, itemId: String(id), version: r.version, validFrom: day(r.valid_from), validTo: day(r.valid_to),
        baseQuantity: r.base_quantity, operations, unallocated: inputs.filter((i) => i.operation_id == null).map(toInput),
      }
      for (const i of inputs) queue.push(Number(i.item_id))
    }
  }
  return { items, recipes }
}

/** Keep a result with everything it used. A frozen run is never changed (migrate-233's trigger). */
export async function freezeRun(conn: Conn, orgId: number, userId: number | null, result: ProductResult, opts: { scenarioId?: number } = {}): Promise<number> {
  return insert(
    conn,
    `INSERT INTO product_runs (org_id, item_id, recipe_id, as_of, scenario_id, cost, kg_co2e, result, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, Number(result.itemId), Number(result.recipeId.replace(/^r/, '')), result.asOf, opts.scenarioId ?? null, result.cost, result.kg, JSON.stringify(result), userId],
  )
}
