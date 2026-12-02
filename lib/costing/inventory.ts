// Stock and jobs on the books (V2 Phase 3d, migrate-209): items, locations,
// receipts and the other moves, each valued by its chain (lib/costing/stock.ts)
// and posted to the ledger:
//
//   receipt        inventory          against goods received, not billed
//                  (the vendor's bill later debits that account and clears it)
//   issue          work in process (the job) or the item's consumption
//                  account (a cost centre)   against inventory
//   scrap, count   stock adjustments  against inventory
//   return         goods received, not billed   against inventory
//   customer's     nothing: tracked, never valued
//
// A move dated before others of its item and location recomputes the chain;
// each later move whose value or carbon changes gets a new entry for the
// difference, dated on its own date (a closed period refuses it, unless the
// named role gives a reason), logged in stock_revaluations. Every query names
// the organisation, as in lib/ledger/books.ts.

import { z } from 'zod'
import { money, toDb, type Money } from '@/lib/exact-money'
import { BooksError, postEntry, type Conn, type LineInput } from '@/lib/ledger/books'
import { booksSettings } from '@/lib/ledger/settings'
import { averages, StockError, valueMoves, type MoveIn, type MoveKind, type Valued } from './stock'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const flag = (v: unknown) => v === true || Number(v) === 1
const id = z.number().int().positive()
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD')
const centsText = z.union([z.string(), z.number()])
const zero = () => money(0)!

// ── settings ──────────────────────────────────────────────────────────────

/** Point the stock accounts at the starting chart's (2110, 5010, 1210) where they are not set. */
export async function ensureStockAccounts(conn: Conn, orgId: number): Promise<void> {
  await conn.query(
    `UPDATE org_settings s SET
       grni_account_id = coalesce(s.grni_account_id, (SELECT account_id FROM gl_accounts WHERE org_id = s.org_id AND account_number = '2110')),
       stock_adjustment_account_id = coalesce(s.stock_adjustment_account_id, (SELECT account_id FROM gl_accounts WHERE org_id = s.org_id AND account_number = '5010')),
       wip_account_id = coalesce(s.wip_account_id, (SELECT account_id FROM gl_accounts WHERE org_id = s.org_id AND account_number = '1210'))
     WHERE s.org_id = ?`,
    [orgId],
  )
}

async function accounts(conn: Conn, orgId: number) {
  await ensureStockAccounts(conn, orgId)
  const s = await booksSettings(conn, orgId)
  const need = (v: number | null, what: string) => {
    if (v === null) throw new BooksError(`These books have no ${what} account set (Books settings, stock).`)
    return v
  }
  return {
    allowNegative: s.allow_negative_stock,
    grni: need(s.grni_account_id, 'goods received, not billed'),
    adjustment: need(s.stock_adjustment_account_id, 'inventory adjustments'),
    wip: need(s.wip_account_id, 'work in process'),
  }
}

// ── items and locations (jobs: lib/costing/jobs.ts) ──────────────────────

export const ItemBody = z
  .object({
    item_name: z.string().trim().min(1).max(200),
    sku: z.string().trim().min(1).max(60).nullable().optional(),
    stock_unit: z.string().trim().min(1).max(20),
    purchase_unit: z.string().trim().min(1).max(20).nullable().optional(),
    stock_per_purchase: z.number().positive().nullable().optional(),
    owner: z.enum(['plant', 'customer']).optional(),
    customer_id: id.nullable().optional(),
    inventory_account_id: id.nullable().optional(),
    consumption_account_id: id.nullable().optional(),
    kg_co2e_per_unit: z.number().min(0).nullable().optional(),
    carbon_source: z.string().trim().min(1).max(255).nullable().optional(),
  })
  .strict()

export async function addItem(conn: Conn, orgId: number, b: z.infer<typeof ItemBody>): Promise<number> {
  const owner = b.owner ?? 'plant'
  if ((b.purchase_unit == null) !== (b.stock_per_purchase == null)) throw new BooksError('A purchase unit comes with how many stock units it holds.')
  if ((b.kg_co2e_per_unit == null) !== (b.carbon_source == null)) throw new BooksError('A carbon figure comes with its source (an EPD, a dataset, the supplier).')
  if (owner === 'customer') {
    if (b.customer_id == null) throw new BooksError("A customer's material names its customer.")
    if (b.inventory_account_id != null || b.consumption_account_id != null || b.kg_co2e_per_unit != null) {
      throw new BooksError("A customer's material is tracked, never valued: no accounts and no carbon.")
    }
  } else if (b.customer_id != null) {
    throw new BooksError("The plant's own stock has no customer; set owner to customer for a customer's material.")
  }
  const byNumber = async (n: string) => {
    const [a] = await rowsOf(conn, `SELECT account_id FROM gl_accounts WHERE org_id = ? AND account_number = ?`, [orgId, n])
    return a ? Number(a.account_id) : null
  }
  const inventory = owner === 'plant' ? (b.inventory_account_id ?? (await byNumber('1200'))) : null
  const consumption = owner === 'plant' ? (b.consumption_account_id ?? (await byNumber('5000'))) : null
  if (owner === 'plant' && (inventory === null || consumption === null)) throw new BooksError('Name the item\'s inventory and consumption accounts (the starting chart\'s 1200 and 5000 are not in these books).')
  const [r] = await conn.query(
    `INSERT INTO stock_items (org_id, item_name, sku, stock_unit, purchase_unit, stock_per_purchase, owner, customer_id, inventory_account_id, consumption_account_id, kg_co2e_per_unit, carbon_source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, b.item_name, b.sku ?? null, b.stock_unit, b.purchase_unit ?? null, b.stock_per_purchase ?? null, owner, b.customer_id ?? null, inventory, consumption, b.kg_co2e_per_unit ?? null, b.carbon_source ?? null],
  )
  return Number((r as any).insertId)
}

/**
 * The plant's items. stockedOnly (UI-1): what the plant keeps in stock, the items the books added and the product items
 * stock has moved; not the starter Library or a product's parts that never came into stock (they stay for a receipt).
 */
export async function listItems(conn: Conn, orgId: number, itemId?: number, opts: { stockedOnly?: boolean } = {}) {
  const rows = await rowsOf(
    conn,
    `SELECT s.item_id, s.item_name, s.sku, s.stock_unit, s.purchase_unit, s.stock_per_purchase, s.owner, s.customer_id, s.inventory_account_id, s.consumption_account_id,
            s.kg_co2e_per_unit, s.carbon_source, s.is_active,
            -- LNK-6: the price and factor in force today, from the item's one dated history (what the Library and products read).
            (SELECT p.price::text || '|' || p.per_unit || '|' || p.source FROM item_prices p
              WHERE p.org_id = s.org_id AND p.item_id = s.item_id AND coalesce(p.valid_from, '-infinity'::date) <= current_date AND (p.valid_to IS NULL OR p.valid_to >= current_date)
              ORDER BY p.valid_from DESC NULLS LAST, p.price_id DESC LIMIT 1) AS price_now,
            (SELECT g.co2e_kg::text || '|' || g.unit || '|' || g.source || ' (' || l.rule || ' factor)' FROM item_factors l JOIN ghg_factors g ON g.factor_id = l.factor_id AND g.org_id = l.org_id
              WHERE l.org_id = s.org_id AND l.item_id = s.item_id AND g.valid_from <= current_date AND (g.valid_to IS NULL OR g.valid_to >= current_date)
              ORDER BY array_position(ARRAY['supplier', 'industry', 'global', 'proxy']::text[], l.rule::text), l.link_id DESC LIMIT 1) AS factor_now
       FROM stock_items s WHERE s.org_id = ? AND (?::integer IS NULL OR s.item_id = ?::integer) AND (NOT ?::boolean OR s.item_key IS NULL OR s.stocked) ORDER BY s.item_name`,
    [orgId, itemId ?? null, itemId ?? null, !!opts.stockedOnly],
  )
  // A stored number as it was stated (1.92, not 1.920000000000000000).
  const trim = (n: string) => (n.includes('.') ? n.replace(/0+$/, '').replace(/\.$/, '') : n)
  const split3 = (v: unknown) => { if (v == null) return null; const [a, b, ...c] = String(v).split('|'); return { value: trim(a), per_unit: b, source: c.join('|') } }
  const n = (v: unknown) => (v === null ? null : Number(v))
  return rows.map((r) => ({
    item_id: Number(r.item_id),
    item_name: String(r.item_name),
    sku: r.sku ?? null,
    stock_unit: String(r.stock_unit),
    purchase_unit: r.purchase_unit ?? null,
    stock_per_purchase: r.stock_per_purchase === null ? null : String(r.stock_per_purchase),
    owner: String(r.owner) as 'plant' | 'customer',
    customer_id: n(r.customer_id),
    inventory_account_id: n(r.inventory_account_id),
    consumption_account_id: n(r.consumption_account_id),
    kg_co2e_per_unit: r.kg_co2e_per_unit === null ? null : String(r.kg_co2e_per_unit),
    carbon_source: r.carbon_source ?? null,
    is_active: flag(r.is_active),
    price: split3(r.price_now),
    factor: split3(r.factor_now),
  }))
}

const RULE_ORDER = ['supplier', 'industry', 'global', 'proxy']

/**
 * LNK-6: the item's factor in force on a day, per its stock unit, from its one dated factor history (the most specific
 * rule first, as the product engine takes it), with where it comes from; null when it has none for that unit.
 */
export async function itemFactorOn(conn: Conn, orgId: number, itemId: number, unit: string, day: string): Promise<{ kg_per_unit: string; source: string } | null> {
  const rows = await rowsOf(
    conn,
    `SELECT l.rule, g.co2e_kg, g.source FROM item_factors l JOIN ghg_factors g ON g.factor_id = l.factor_id AND g.org_id = l.org_id
      WHERE l.org_id = ? AND l.item_id = ? AND lower(g.unit) = lower(?) AND g.valid_from <= ?::date AND (g.valid_to IS NULL OR g.valid_to >= ?::date)`,
    [orgId, itemId, unit, day, day],
  )
  const pick = RULE_ORDER.map((r) => rows.find((x) => String(x.rule) === r)).find(Boolean)
  return pick ? { kg_per_unit: String(pick.co2e_kg), source: `${pick.source} (${pick.rule} factor)` } : null
}

export const LocationBody = z.object({ location_name: z.string().trim().min(1).max(160), cost_center_id: id.optional() }).strict()

export async function addLocation(conn: Conn, orgId: number, b: z.infer<typeof LocationBody>): Promise<number> {
  const centre = b.cost_center_id ?? (await booksSettings(conn, orgId)).default_cost_center_id
  if (centre === null) throw new BooksError('Name the cost centre that holds this stock.')
  const [r] = await conn.query(`INSERT INTO stock_locations (org_id, location_name, cost_center_id) VALUES (?, ?, ?)`, [orgId, b.location_name, centre])
  return Number((r as any).insertId)
}

export async function listLocations(conn: Conn, orgId: number) {
  const rows = await rowsOf(
    conn,
    `SELECT l.location_id, l.location_name, l.cost_center_id, c.facility_id, l.is_active
       FROM stock_locations l JOIN cost_centers c ON c.cost_center_id = l.cost_center_id AND c.org_id = l.org_id
      WHERE l.org_id = ? ORDER BY l.location_name`,
    [orgId],
  )
  return rows.map((r) => ({ location_id: Number(r.location_id), location_name: String(r.location_name), cost_center_id: Number(r.cost_center_id), facility_id: Number(r.facility_id), is_active: flag(r.is_active) }))
}

// ── the chain ─────────────────────────────────────────────────────────────

interface ItemRow {
  item_id: number
  item_name: string
  stock_unit: string
  purchase_unit: string | null
  stock_per_purchase: string | null
  owner: 'plant' | 'customer'
  inventory_account_id: number | null
  consumption_account_id: number | null
  kg_co2e_per_unit: string | null
  carbon_source: string | null
  is_active: boolean
}

/**
 * The item, locked for this transaction, so two moves on it never value against each other's half-written chain. S6: a
 * stock move is allowed on any plant item; the first move of one the model keeps (a part, a material) brings it into
 * stock with the starting chart's inventory and consumption accounts (1200 and 5000), as an item added here gets.
 */
async function lockItem(conn: Conn, orgId: number, itemId: number): Promise<ItemRow> {
  const read = async () => (await rowsOf(
    conn,
    `SELECT item_id, item_name, stock_unit, purchase_unit, stock_per_purchase, owner, inventory_account_id, consumption_account_id, kg_co2e_per_unit, carbon_source, is_active, stocked
       FROM stock_items WHERE item_id = ? AND org_id = ? FOR UPDATE`,
    [itemId, orgId],
  ))[0]
  let r = await read()
  if (!r) throw new BooksError(`Item ${itemId} is not in these books.`)
  if (!flag(r.stocked) && String(r.owner) === 'plant') {
    const byNumber = async (n: string) => (await rowsOf(conn, `SELECT account_id FROM gl_accounts WHERE org_id = ? AND account_number = ?`, [orgId, n]))[0]?.account_id ?? null
    const inventory = r.inventory_account_id ?? (await byNumber('1200'))
    const consumption = r.consumption_account_id ?? (await byNumber('5000'))
    if (inventory == null || consumption == null) throw new BooksError(`${r.item_name} has no stores yet, and the starting chart's 1200 and 5000 are not in these books to keep it in.`)
    await conn.query(`UPDATE stock_items SET stocked = true, inventory_account_id = ?, consumption_account_id = ? WHERE item_id = ? AND org_id = ?`, [inventory, consumption, itemId, orgId])
    r = await read()
  }
  return {
    ...r,
    item_id: Number(r.item_id),
    owner: String(r.owner) as 'plant' | 'customer',
    inventory_account_id: r.inventory_account_id === null ? null : Number(r.inventory_account_id),
    consumption_account_id: r.consumption_account_id === null ? null : Number(r.consumption_account_id),
    stock_per_purchase: r.stock_per_purchase === null ? null : String(r.stock_per_purchase),
    kg_co2e_per_unit: r.kg_co2e_per_unit === null ? null : String(r.kg_co2e_per_unit),
    is_active: flag(r.is_active),
  }
}

async function locationCentre(conn: Conn, orgId: number, locationId: number): Promise<number> {
  const [l] = await rowsOf(conn, `SELECT cost_center_id FROM stock_locations WHERE location_id = ? AND org_id = ?`, [locationId, orgId])
  if (!l) throw new BooksError(`Location ${locationId} is not in these books.`)
  return Number(l.cost_center_id)
}

/** A quantity as entered, in stock units: the stock unit itself, or the purchase unit by its stored conversion. */
function inStockUnits(item: ItemRow, quantity: number, unit: string | null | undefined): Money {
  const q = money(quantity)!
  if (unit == null || unit.toLowerCase() === item.stock_unit.toLowerCase()) return q
  if (item.purchase_unit && unit.toLowerCase() === item.purchase_unit.toLowerCase()) return q.times(money(item.stock_per_purchase)!).toDecimalPlaces(6)
  throw new BooksError(`${item.item_name} is kept in ${item.stock_unit}${item.purchase_unit ? ` and bought in ${item.purchase_unit}` : ''}, not ${unit}.`)
}

interface MoveRow {
  move_id: number
  kind: MoveKind
  move_date: string
  quantity: string
  counted_quantity: string | null
  value: string | null
  kg_co2e: string | null
  uncounted_quantity: string
  correction_value: string
  correction_kg: string
  qty_after: string
  value_after: string | null
  kg_after: string | null
  uncounted_after: string
  negative_stock: boolean
  job_id: number | null
  cost_center_id: number | null
}

async function chainOf(conn: Conn, orgId: number, itemId: number, locationId: number): Promise<MoveRow[]> {
  const rows = await rowsOf(
    conn,
    `SELECT move_id, kind, move_date::text AS move_date, quantity, counted_quantity, value, kg_co2e, uncounted_quantity, correction_value, correction_kg,
            qty_after, value_after, kg_after, uncounted_after, negative_stock, job_id, cost_center_id
       FROM stock_moves WHERE org_id = ? AND item_id = ? AND location_id = ? ORDER BY move_date, move_id`,
    [orgId, itemId, locationId],
  )
  const s = (v: unknown) => (v === null || v === undefined ? null : String(v))
  return rows.map((r) => ({
    move_id: Number(r.move_id),
    kind: String(r.kind) as MoveKind,
    move_date: String(r.move_date),
    quantity: String(r.quantity),
    counted_quantity: s(r.counted_quantity),
    value: s(r.value),
    kg_co2e: s(r.kg_co2e),
    uncounted_quantity: String(r.uncounted_quantity),
    correction_value: String(r.correction_value),
    correction_kg: String(r.correction_kg),
    qty_after: String(r.qty_after),
    value_after: s(r.value_after),
    kg_after: s(r.kg_after),
    uncounted_after: String(r.uncounted_after),
    negative_stock: flag(r.negative_stock),
    job_id: r.job_id === null ? null : Number(r.job_id),
    cost_center_id: r.cost_center_id === null ? null : Number(r.cost_center_id),
  }))
}

interface Ctx {
  item: ItemRow
  centre: number
  grni: number
  adjustment: number
  wip: number
}

interface Bucket {
  accountId: number
  costCenterId: number
  jobId: number | null
  /** Debit positive, credit negative. */
  amount: Money
  kg: Money
  /** Stock units, on the inventory line. */
  quantity: Money
}

/** The ledger lines a move stands for, from its figures (stored or recomputed). Balanced in money by construction. */
function linesFor(m: { kind: MoveKind; quantity: string; value: string | null; kg: string | null; correction_value: string; correction_kg: string; job_id: number | null; cost_center_id: number | null }, c: Ctx): Bucket[] {
  if (c.item.owner === 'customer' || m.value === null) return []
  const inv = c.item.inventory_account_id!
  const v = money(m.value)!
  const k = money(m.kg) ?? zero()
  const q = money(m.quantity)!
  const out: Bucket[] = []
  const pair = (other: { accountId: number; costCenterId: number; jobId: number | null }, amount: Money, kg: Money, quantity: Money) => {
    out.push({ accountId: inv, costCenterId: c.centre, jobId: null, amount, kg, quantity })
    out.push({ ...other, amount: amount.negated(), kg: kg.negated(), quantity: zero() })
  }
  switch (m.kind) {
    case 'receipt':
      // Inventory takes the receipt's value and carbon; goods received, not billed takes the value only.
      out.push({ accountId: inv, costCenterId: c.centre, jobId: null, amount: v, kg: k, quantity: q })
      out.push({ accountId: c.grni, costCenterId: c.centre, jobId: null, amount: v.negated(), kg: zero(), quantity: zero() })
      if (!money(m.correction_value)!.isZero() || !money(m.correction_kg)!.isZero()) {
        pair({ accountId: c.adjustment, costCenterId: c.centre, jobId: null }, money(m.correction_value)!, money(m.correction_kg)!, zero())
      }
      break
    case 'issue':
      pair(
        m.job_id !== null
          ? { accountId: c.wip, costCenterId: m.cost_center_id ?? c.centre, jobId: m.job_id }
          : { accountId: c.item.consumption_account_id!, costCenterId: m.cost_center_id!, jobId: null },
        v,
        k,
        q,
      )
      break
    case 'scrap':
    case 'count':
      pair({ accountId: c.adjustment, costCenterId: m.cost_center_id ?? c.centre, jobId: null }, v, k, q)
      break
    case 'opening':
      // Stock on hand at the cut-over: the opening entry carries its value and carbon (lib/ledger/opening.ts).
      break
    case 'return':
      // Back to the vendor: the value against goods received, not billed (the credit memo clears it); its carbon leaves with it.
      out.push({ accountId: inv, costCenterId: c.centre, jobId: null, amount: v, kg: k, quantity: q })
      out.push({ accountId: c.grni, costCenterId: c.centre, jobId: null, amount: v.negated(), kg: zero(), quantity: zero() })
      break
    default:
      break
  }
  return out
}

/** New lines less old ones, by account, centre and job: what a revaluation posts. */
function difference(next: Bucket[], prev: Bucket[]): Bucket[] {
  const key = (b: Bucket) => `${b.accountId}|${b.costCenterId}|${b.jobId ?? ''}`
  const map = new Map<string, Bucket>()
  for (const [sign, list] of [[1, next], [-1, prev]] as const) {
    for (const b of list) {
      const k = key(b)
      const cur = map.get(k) ?? { ...b, amount: zero(), kg: zero(), quantity: zero() }
      cur.amount = sign === 1 ? cur.amount.plus(b.amount) : cur.amount.minus(b.amount)
      cur.kg = sign === 1 ? cur.kg.plus(b.kg) : cur.kg.minus(b.kg)
      cur.quantity = sign === 1 ? cur.quantity.plus(b.quantity) : cur.quantity.minus(b.quantity)
      map.set(k, cur)
    }
  }
  return [...map.values()].filter((b) => !b.amount.isZero() || !b.kg.isZero() || !b.quantity.isZero())
}

function toLines(buckets: Bucket[], unit: string, memo: string): LineInput[] {
  return buckets
    .filter((b) => !b.amount.isZero() || !b.kg.isZero())
    .map((b) => ({
      accountId: b.accountId,
      costCenterId: b.costCenterId,
      jobId: b.jobId,
      debit: b.amount.greaterThan(0) ? toDb(b.amount, 2)! : 0,
      credit: b.amount.isNegative() ? toDb(b.amount.negated(), 2)! : 0,
      // kg CO2e follows the line's side (positive with a debit), a figure kept beside the money.
      kgCo2e: b.kg.isZero() ? null : b.kg.toNumber(),
      quantity: b.quantity.isZero() ? null : b.quantity.toNumber(),
      unit: b.quantity.isZero() ? null : unit,
      memo,
    }))
}

/**
 * Recompute an item's chain at one location after new moves, store the
 * figures, post every later move's change, and return the new moves' lines
 * for their own entry. `causedBy` is the new move the revaluations name.
 */
async function rechain(conn: Conn, orgId: number, userId: number, item: ItemRow, locationId: number, fresh: Set<number>, causedBy: number): Promise<Map<number, Bucket[]>> {
  const acc = item.owner === 'plant' ? await accounts(conn, orgId) : { allowNegative: false, grni: 0, adjustment: 0, wip: 0 }
  const ctx: Ctx = { item, centre: await locationCentre(conn, orgId, locationId), grni: acc.grni, adjustment: acc.adjustment, wip: acc.wip }
  const chain = await chainOf(conn, orgId, item.item_id, locationId)
  let valued: Valued[]
  try {
    valued = valueMoves(
      chain.map((m): MoveIn => ({ move_id: m.move_id, kind: m.kind, quantity: m.quantity, counted: m.counted_quantity, value: m.value, kg: m.kg_co2e })),
      { allowNegative: acc.allowNegative, customerOwned: item.owner === 'customer', label: item.item_name },
    )
  } catch (e) {
    if (e instanceof StockError) throw new BooksError(e.message)
    throw e
  }
  const fresh_lines = new Map<number, Bucket[]>()
  for (let i = 0; i < chain.length; i++) {
    const old = chain[i]
    const v = valued[i]
    const isFresh = fresh.has(old.move_id)
    const figures = { kind: old.kind, job_id: old.job_id, cost_center_id: old.cost_center_id }
    const next = linesFor({ ...figures, quantity: v.quantity, value: v.value, kg: v.kg, correction_value: v.correction_value, correction_kg: v.correction_kg }, ctx)
    const same =
      old.quantity === v.quantity && old.value === v.value && old.kg_co2e === v.kg && old.uncounted_quantity === v.uncounted &&
      old.correction_value === v.correction_value && old.correction_kg === v.correction_kg && old.qty_after === v.qty_after &&
      old.value_after === v.value_after && old.kg_after === v.kg_after && old.uncounted_after === v.uncounted_after && old.negative_stock === v.negative
    if (!same || isFresh) {
      await conn.query(
        `UPDATE stock_moves SET quantity = ?, value = ?, kg_co2e = ?, uncounted_quantity = ?, correction_value = ?, correction_kg = ?,
                qty_after = ?, value_after = ?, kg_after = ?, uncounted_after = ?, negative_stock = ?
          WHERE move_id = ? AND org_id = ?`,
        [v.quantity, v.value, v.kg, v.uncounted, v.correction_value, v.correction_kg, v.qty_after, v.value_after, v.kg_after, v.uncounted_after, v.negative, old.move_id, orgId],
      )
    }
    if (isFresh) {
      fresh_lines.set(old.move_id, next)
      continue
    }
    const prev = linesFor({ ...figures, quantity: old.quantity, value: old.value, kg: old.kg_co2e, correction_value: old.correction_value, correction_kg: old.correction_kg }, ctx)
    const diff = difference(next, prev)
    if (!diff.length) continue
    const memo = `Revaluation of stock move ${old.move_id} (${item.item_name}) after move ${causedBy}`
    const lines = toLines(diff, item.stock_unit, memo)
    const entryId = lines.length ? await postEntry(conn, orgId, { postingDate: old.move_date, memo, lines }) : null
    await conn.query(
      `INSERT INTO stock_revaluations (org_id, move_id, caused_by_move_id, old_value, new_value, old_kg, new_kg, entry_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [orgId, old.move_id, causedBy, old.value, v.value, old.kg_co2e, v.kg, entryId, userId],
    )
  }
  return fresh_lines
}

// ── receipts ──────────────────────────────────────────────────────────────

export const ReceiptBody = z
  .object({
    move_date: date,
    location_id: id,
    vendor_id: id.nullable().optional(),
    receipt_ref: z.string().trim().min(1).max(100).nullable().optional(),
    lines: z
      .array(
        z
          .object({
            item_id: id,
            quantity: z.number().positive(),
            unit: z.string().trim().min(1).max(20).nullable().optional(),
            amount: centsText,
            // The lot's own figure (a supplier's EPD); else the item's factor; else uncounted.
            kg_co2e: z.number().min(0).nullable().optional(),
            carbon_source: z.string().trim().min(1).max(255).nullable().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(200),
    // Freight-in, spread over the lines by value or by quantity (lines in one stock unit).
    freight: z
      .object({
        amount: centsText,
        kg_co2e: z.number().min(0).nullable().optional(),
        carbon_source: z.string().trim().min(1).max(255).nullable().optional(),
        basis: z.enum(['value', 'quantity']),
      })
      .strict()
      .nullable()
      .optional(),
    memo: z.string().trim().min(1).max(500).nullable().optional(),
    // Into a closed period: the organisation's named role, with its reason (logged).
    override_reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict()

/** Split `amount` over the keys exactly at `places`, the last part taking the rounding. */
export function spread(amount: Money, keys: Money[], places: number): Money[] {
  const total = keys.reduce((s, k) => s.plus(k), zero())
  if (!total.greaterThan(0)) throw new BooksError('Freight is spread over lines with a value or quantity above zero.')
  let given = zero()
  return keys.map((k, i) => {
    const part = i === keys.length - 1 ? amount.minus(given) : amount.times(k).div(total).toDecimalPlaces(places)
    given = given.plus(part)
    return part
  })
}

function amountOf(v: unknown, what: string): Money {
  let m: Money | null
  try {
    m = money(v)
  } catch {
    throw new BooksError(`${what}: not an amount`)
  }
  if (m === null || m.isNegative()) throw new BooksError(`${what}: an amount, zero or more`)
  if (m.decimalPlaces() > 2) throw new BooksError(`${what}: keeps cents (${m.toString()} has more places)`)
  return m
}

/** Receive stock: one move per line, one entry for the receipt. Returns the moves and the entry. */
export async function receiveStock(conn: Conn, orgId: number, userId: number, b: z.infer<typeof ReceiptBody>) {
  const items = new Map<number, ItemRow>()
  for (const itemId of [...new Set(b.lines.map((l) => l.item_id))].sort((x, y) => x - y)) items.set(itemId, await lockItem(conn, orgId, itemId))
  const lines = b.lines.map((l, i) => {
    const item = items.get(l.item_id)!
    if (!item.is_active) throw new BooksError(`${item.item_name} is inactive.`)
    if (item.owner !== 'plant') throw new BooksError(`${item.item_name} is a customer's material: record it as delivered by the customer (customer_in), not received.`)
    if ((l.kg_co2e == null) !== (l.carbon_source == null)) throw new BooksError(`Line ${i + 1}: a carbon figure comes with its source.`)
    const qty = inStockUnits(item, l.quantity, l.unit)
    const value = amountOf(l.amount, `Line ${i + 1} amount`)
    return { l, item, qty, value, kg: null as Money | null, source: null as string | null }
  })
  // LNK-6: a line with no carbon figure of its own reads the item's factor in force on the receipt's day (the one factor
  // history the Library and the products read), per the item's stock unit; else the figure the books keep on the item.
  for (const x of lines) {
    const f = x.l.kg_co2e == null ? await itemFactorOn(conn, orgId, x.item.item_id, x.item.stock_unit, b.move_date) : null
    const kg = x.l.kg_co2e != null ? money(x.l.kg_co2e)! : f ? x.qty.times(money(f.kg_per_unit)!) : x.item.kg_co2e_per_unit !== null ? x.qty.times(money(x.item.kg_co2e_per_unit)!) : null
    x.source = x.l.kg_co2e != null ? x.l.carbon_source! : f ? f.source : x.item.kg_co2e_per_unit !== null ? x.item.carbon_source : null
    x.kg = kg === null ? null : kg.toDecimalPlaces(3)
  }
  if (b.freight) {
    const f = b.freight
    if ((f.kg_co2e == null) !== (f.carbon_source == null)) throw new BooksError("The freight's carbon comes with its source.")
    if (f.kg_co2e != null && lines.some((x) => x.kg === null)) {
      throw new BooksError("A receipt with an uncounted line cannot carry the freight's carbon: that line's carbon would read as complete. Give the line's carbon, or leave the freight's out.")
    }
    if (f.basis === 'quantity' && new Set(lines.map((x) => x.item.stock_unit.toLowerCase())).size > 1) {
      throw new BooksError('Freight spreads by quantity only over lines in one unit; spread it by value.')
    }
    const keys = lines.map((x) => (f.basis === 'value' ? x.value : x.qty))
    const fv = spread(amountOf(f.amount, 'Freight amount'), keys, 2)
    const fk = f.kg_co2e != null ? spread(money(f.kg_co2e)!.toDecimalPlaces(3), keys, 3) : null
    lines.forEach((x, i) => {
      x.value = x.value.plus(fv[i])
      if (fk && x.kg !== null) {
        x.kg = x.kg.plus(fk[i])
        x.source = `${x.source}; freight: ${f.carbon_source}`
      }
    })
  }
  const moveIds: number[] = []
  for (const x of lines) {
    const [r] = await conn.query(
      `INSERT INTO stock_moves (org_id, item_id, location_id, move_date, kind, entered_quantity, entered_unit, quantity, value, kg_co2e, uncounted_quantity,
                                vendor_id, receipt_ref, carbon_source, memo, created_by)
       VALUES (?, ?, ?, ?, 'receipt', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        orgId, x.item.item_id, b.location_id, b.move_date, x.l.quantity, x.l.unit ?? x.item.stock_unit, toDb(x.qty, 6), toDb(x.value, 2),
        x.kg === null ? null : toDb(x.kg, 3), x.kg === null ? toDb(x.qty, 6) : '0', b.vendor_id ?? null, b.receipt_ref ?? null, x.source,
        b.memo ?? null, userId,
      ],
    )
    moveIds.push(Number((r as any).insertId))
  }
  // Each item's chain once, with all of its new moves.
  const got = new Map<number, Bucket[]>()
  for (const item of items.values()) {
    const ids = moveIds.filter((_, i) => lines[i].item.item_id === item.item_id)
    for (const [k, v] of await rechain(conn, orgId, userId, item, b.location_id, new Set(ids), ids[0])) got.set(k, v)
  }
  const memo = `Receipt${b.receipt_ref ? ` ${b.receipt_ref}` : ''}${b.memo ? `: ${b.memo}` : ''}`.slice(0, 500)
  const entryLines = lines.flatMap((x, i) => toLines(got.get(moveIds[i]) ?? [], x.item.stock_unit, `${x.item.item_name}${x.kg === null ? ' (carbon uncounted)' : ''}`.slice(0, 500)))
  const entryId = entryLines.length ? await postEntry(conn, orgId, { postingDate: b.move_date, memo, lines: entryLines }) : null
  if (entryId !== null) await conn.query(`UPDATE stock_moves SET entry_id = ? WHERE org_id = ? AND move_id = ANY(?::integer[])`, [entryId, orgId, moveIds])
  return { move_ids: moveIds, entry_id: entryId }
}

// ── the other moves ───────────────────────────────────────────────────────

export const MoveBody = z
  .object({
    kind: z.enum(['issue', 'scrap', 'count', 'return', 'customer_in', 'customer_out']),
    move_date: date,
    item_id: id,
    location_id: id,
    // How much moves (a count: how much is on the shelf).
    quantity: z.number().min(0),
    unit: z.string().trim().min(1).max(20).nullable().optional(),
    job_id: id.nullable().optional(),
    cost_center_id: id.nullable().optional(),
    vendor_id: id.nullable().optional(),
    memo: z.string().trim().min(1).max(500).nullable().optional(),
    override_reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict()

/** Issue, scrap, count, return, or a customer's material in or out. Returns the move and its entry. */
export async function recordMove(conn: Conn, orgId: number, userId: number, b: z.infer<typeof MoveBody>) {
  const item = await lockItem(conn, orgId, b.item_id)
  if (!item.is_active) throw new BooksError(`${item.item_name} is inactive.`)
  if (b.kind !== 'count' && !(b.quantity > 0)) throw new BooksError('A move has a quantity above zero.')
  const customers = b.kind === 'customer_in' || b.kind === 'customer_out'
  if (customers !== (item.owner === 'customer') && b.kind !== 'count') {
    throw new BooksError(customers ? `${item.item_name} is the plant's own stock, not a customer's.` : `${item.item_name} is a customer's material: it only comes in from and goes back to its customer.`)
  }
  if (b.kind === 'issue' && b.job_id == null && b.cost_center_id == null) throw new BooksError('An issue goes to a job or a cost centre.')
  if (b.job_id != null && !['issue', 'customer_in', 'customer_out'].includes(b.kind)) throw new BooksError('Only an issue, or a customer\'s material, names a job.')
  if (b.vendor_id != null && b.kind !== 'return') throw new BooksError('Only a return names a vendor.')
  if (b.job_id != null) {
    const [j] = await rowsOf(conn, `SELECT status FROM jobs WHERE job_id = ? AND org_id = ?`, [b.job_id, orgId])
    if (j && String(j.status) === 'closed') throw new BooksError('That job is closed; reopen it to add to it.')
  }
  const qty = inStockUnits(item, b.quantity, b.unit)
  const out = ['issue', 'scrap', 'return', 'customer_out'].includes(b.kind)
  const [r] = await conn.query(
    `INSERT INTO stock_moves (org_id, item_id, location_id, move_date, kind, entered_quantity, entered_unit, counted_quantity, quantity, value, kg_co2e,
                              job_id, cost_center_id, vendor_id, memo, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?)`,
    [
      orgId, b.item_id, b.location_id, b.move_date, b.kind, b.quantity, b.unit ?? item.stock_unit,
      b.kind === 'count' ? toDb(qty, 6) : null, b.kind === 'count' ? '0' : toDb(out ? qty.negated() : qty, 6),
      b.job_id ?? null, b.cost_center_id ?? null, b.vendor_id ?? null, b.memo ?? null, userId,
    ],
  )
  const moveId = Number((r as any).insertId)
  const got = await rechain(conn, orgId, userId, item, b.location_id, new Set([moveId]), moveId)
  const label = { issue: 'Issue', scrap: 'Scrap', count: 'Count', return: 'Return to vendor', customer_in: "Customer's material in", customer_out: "Customer's material out" }[b.kind]
  const memo = `${label}: ${item.item_name}${b.memo ? `, ${b.memo}` : ''}`.slice(0, 500)
  const lines = toLines(got.get(moveId) ?? [], item.stock_unit, memo)
  const entryId = lines.length ? await postEntry(conn, orgId, { postingDate: b.move_date, memo, lines }) : null
  if (entryId !== null) await conn.query(`UPDATE stock_moves SET entry_id = ? WHERE move_id = ? AND org_id = ?`, [entryId, moveId, orgId])
  return { move_id: moveId, entry_id: entryId }
}

// ── opening stock ─────────────────────────────────────────────────────────

export interface OpeningStockLine {
  item_id: number
  location_id: number
  quantity: string
  value: string
  kg_co2e: string | null
  carbon_source: string | null
}

/**
 * Stock on hand at the cut-over (migrate-216): one move of kind 'opening' per
 * item and location, dated the cut-over, valued as the old books held it and
 * answered by the opening entry (lib/ledger/opening.ts), which carries its
 * value and carbon on the inventory account. Moves after it average against it.
 */
export async function addOpeningStock(conn: Conn, orgId: number, userId: number, entryId: number, asOf: string, lines: OpeningStockLine[]) {
  const out: Array<{ move_id: number; item_id: number; inventory_account_id: number }> = []
  for (const l of lines) {
    const item = await lockItem(conn, orgId, l.item_id)
    if (item.owner !== 'plant') throw new BooksError(`${item.item_name} is a customer's material: it is not on the plant's trial balance.`)
    await locationCentre(conn, orgId, l.location_id)
    const [r] = await conn.query(
      `INSERT INTO stock_moves (org_id, item_id, location_id, move_date, kind, entered_quantity, entered_unit, quantity, value, kg_co2e, carbon_source, memo, entry_id, created_by)
       VALUES (?, ?, ?, ?, 'opening', ?, ?, ?, ?, ?, ?, 'On hand at the cut-over', ?, ?)`,
      [orgId, l.item_id, l.location_id, asOf, l.quantity, item.stock_unit, l.quantity, l.value, l.kg_co2e, l.carbon_source, entryId, userId],
    )
    const moveId = Number((r as any).insertId)
    await rechain(conn, orgId, userId, item, l.location_id, new Set([moveId]), moveId)
    out.push({ move_id: moveId, item_id: item.item_id, inventory_account_id: item.inventory_account_id! })
  }
  return out
}

/** The stock items named, with their owner and inventory account (for the opening's tie). */
export async function itemsById(conn: Conn, orgId: number, itemIds: number[]) {
  if (!itemIds.length) return []
  const rows = await rowsOf(conn, `SELECT item_id, item_name, owner, inventory_account_id, stock_unit FROM stock_items WHERE org_id = ? AND item_id = ANY(?::integer[])`, [orgId, itemIds])
  return rows.map((r) => ({
    item_id: Number(r.item_id),
    item_name: String(r.item_name),
    owner: String(r.owner),
    stock_unit: String(r.stock_unit),
    inventory_account_id: r.inventory_account_id === null ? null : Number(r.inventory_account_id),
  }))
}

// ── reading ───────────────────────────────────────────────────────────────

export async function listMoves(conn: Conn, orgId: number, f: { item_id?: number | null; location_id?: number | null; job_id?: number | null }) {
  const rows = await rowsOf(
    conn,
    `SELECT move_id, item_id, location_id, move_date::text AS move_date, kind, entered_quantity, entered_unit, counted_quantity, quantity, value, kg_co2e,
            uncounted_quantity, correction_value, correction_kg, qty_after, value_after, kg_after, uncounted_after, negative_stock, job_id,
            cost_center_id, vendor_id, receipt_ref, carbon_source, memo, entry_id
       FROM stock_moves
      WHERE org_id = ? AND (?::integer IS NULL OR item_id = ?::integer) AND (?::integer IS NULL OR location_id = ?::integer)
        AND (?::integer IS NULL OR job_id = ?::integer)
      ORDER BY item_id, location_id, move_date, move_id LIMIT 2000`,
    [orgId, f.item_id ?? null, f.item_id ?? null, f.location_id ?? null, f.location_id ?? null, f.job_id ?? null, f.job_id ?? null],
  )
  const s = (v: unknown) => (v === null || v === undefined ? null : String(v))
  const n = (v: unknown) => (v === null || v === undefined ? null : Number(v))
  return rows.map((r) => {
    const after = { qty_after: String(r.qty_after), value_after: s(r.value_after), kg_after: s(r.kg_after) }
    const avg = averages(after)
    return {
      move_id: Number(r.move_id),
      item_id: Number(r.item_id),
      location_id: Number(r.location_id),
      move_date: String(r.move_date),
      kind: String(r.kind),
      entered: { quantity: String(r.entered_quantity), unit: String(r.entered_unit) },
      counted_quantity: s(r.counted_quantity),
      quantity: String(r.quantity),
      value: s(r.value),
      kg_co2e: s(r.kg_co2e),
      uncounted_quantity: String(r.uncounted_quantity),
      correction: { value: String(r.correction_value), kg_co2e: String(r.correction_kg) },
      after: { quantity: after.qty_after, value: after.value_after, kg_co2e: after.kg_after, uncounted_quantity: String(r.uncounted_after), average_cost: avg.cost, average_kg_co2e: avg.kg },
      negative_stock: flag(r.negative_stock),
      job_id: n(r.job_id),
      cost_center_id: n(r.cost_center_id),
      vendor_id: n(r.vendor_id),
      receipt_ref: s(r.receipt_ref),
      carbon_source: s(r.carbon_source),
      memo: s(r.memo),
      entry_id: n(r.entry_id),
    }
  })
}

/**
 * Stock on hand at a date (today when none), by item and location, at its
 * average cost and carbon; and each inventory account's stock value against
 * its ledger balance. A difference is shown, never hidden: something posted to
 * the account outside a stock move (a bill coded straight to inventory).
 */
export async function onHand(conn: Conn, orgId: number, asOf?: string | null) {
  const rows = await rowsOf(
    conn,
    `SELECT DISTINCT ON (m.item_id, m.location_id) m.item_id, i.item_name, i.stock_unit, i.owner, i.inventory_account_id, m.location_id,
            m.qty_after, m.value_after, m.kg_after, m.uncounted_after, m.negative_stock, m.move_date::text AS last_move
       FROM stock_moves m JOIN stock_items i ON i.item_id = m.item_id AND i.org_id = m.org_id
      WHERE m.org_id = ? AND m.move_date <= coalesce(?::date, current_date)
      ORDER BY m.item_id, m.location_id, m.move_date DESC, m.move_id DESC`,
    [orgId, asOf ?? null],
  )
  const stock = rows.map((r) => {
    const after = { qty_after: String(r.qty_after), value_after: r.value_after === null ? null : String(r.value_after), kg_after: r.kg_after === null ? null : String(r.kg_after) }
    const avg = averages(after)
    return {
      item_id: Number(r.item_id),
      item_name: String(r.item_name),
      unit: String(r.stock_unit),
      customer_owned: String(r.owner) === 'customer',
      inventory_account_id: r.inventory_account_id === null ? null : Number(r.inventory_account_id),
      location_id: Number(r.location_id),
      quantity: after.qty_after,
      value: after.value_after,
      kg_co2e: after.kg_after,
      uncounted_quantity: String(r.uncounted_after),
      average_cost: avg.cost,
      average_kg_co2e: avg.kg,
      below_zero: flag(r.negative_stock),
      last_move: String(r.last_move),
    }
  })
  const accountIds = [...new Set(stock.filter((x) => x.inventory_account_id !== null).map((x) => x.inventory_account_id!))]
  const ledger = accountIds.length
    ? await rowsOf(
        conn,
        `SELECT l.account_id, SUM(l.debit) - SUM(l.credit) AS balance FROM journal_lines l JOIN journal_entries e ON e.entry_id = l.entry_id AND e.org_id = l.org_id
          WHERE l.org_id = ? AND l.account_id = ANY(?::integer[]) AND e.posting_date <= coalesce(?::date, current_date) GROUP BY l.account_id`,
        [orgId, accountIds, asOf ?? null],
      )
    : []
  const reconciliation = accountIds.map((a) => {
    const stockValue = stock.filter((x) => x.inventory_account_id === a).reduce((s, x) => s.plus(money(x.value) ?? zero()), zero())
    const row = ledger.find((l) => Number(l.account_id) === a)
    const book = money(row ? String(row.balance) : '0')!
    return { account_id: a, stock_value: toDb(stockValue, 2)!, ledger_balance: toDb(book, 2)!, difference: toDb(book.minus(stockValue), 2)! }
  })
  return { as_of: asOf ?? null, stock, reconciliation }
}
