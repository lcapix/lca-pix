/**
 * Doc 14 item 1, its pricing half: an input's price from the plant's own purchase records. A purchases ledger
 * (lib/intake/read.ts readPurchases, read only) names what was bought, how much and for what; each item bought by
 * quantity in one unit gets a price, the year's spend on it divided by the quantity bought, per that unit. The price is
 * kept on the item the purchase line names (matched through item_identities, lib/items/identities.ts), as a dated row of
 * item_prices with source kind `record`, its source naming the file, the item and the rows. A line no rule matches to an
 * item is listed, never guessed; a line with no quantity prices nothing. Nothing is posted: the profit and loss counts
 * these dollars (Pools places them), and the Site ledger follows them into the products through these prices.
 *
 * The arithmetic is pure (purchasedItems, purchaseLabel); pricePurchases matches and writes, through a price writer the
 * caller gives (lib/workspace/sql.ts putPurchasePrice), so this module never imports the workspace's store.
 */
import Decimal from 'decimal.js'
import { clip } from '@/lib/text/clip'
import { itemForName, matchByRule, normName } from './identities'
import type { Conn } from '@/lib/ledger/books'

const D = (x: Decimal.Value) => new Decimal(x)
const usd = (x: Decimal.Value) => `$${D(x).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`
const grouped = (x: Decimal.Value) => {
  const [i, f] = D(x).toFixed().split('.')
  return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${f ? `.${f}` : ''}`
}

/** A price is kept to 6 places, as an invoice's price is (lib/items/identities.ts confirmName). */
export const PRICE_PLACES = 6

export interface PurchaseLine { ref: string; fields: Record<string, unknown> }

/** One item of a purchases ledger, its lines added up. */
export interface PurchasedItem {
  /** The item as the lines name it (their item column, else their description). */
  name: string
  /** Its lines' unit and quantity, when every line gives a quantity in that one unit. */
  unit: string | null
  quantity: string | null
  amount: string
  lines: number
  /** The rows of the file its lines are on, as the reading names them ("row 5"). */
  rows: number[]
  accounts: string[]
  /** The year's spend over the quantity, to 6 places; null when the lines give no price (why says so). */
  price: string | null
  why: string | null
}

const rowOf = (ref: string) => { const m = /\brow (\d+)\s*$/.exec(ref); return m ? Number(m[1]) : null }
const text = (v: unknown) => (v == null ? '' : String(v).trim())

/** The year a purchases reading is of: its own year, else the year its first line is dated. */
export function purchaseYear(values: Record<string, unknown>): number | null {
  if (Number.isInteger(Number(values.year)) && Number(values.year) > 1900) return Number(values.year)
  const start = text(values.period_start)
  return /^\d{4}-/.test(start) ? Number(start.slice(0, 4)) : null
}

/**
 * The items of a purchases reading, each with its lines added up and, when every line gives a quantity in one unit,
 * its price. inYear: only the lines dated in that year (an undated line counts), for the Site ledger's year.
 */
export function purchasedItems(lines: PurchaseLine[], inYear?: number | null): PurchasedItem[] {
  const by = new Map<string, { name: string; amount: Decimal; qty: Decimal; units: Set<string>; unstated: number; lines: number; rows: number[]; accounts: Set<string> }>()
  for (const l of lines) {
    const f = l.fields ?? {}
    const amount = Number(f.amount)
    if (!Number.isFinite(amount)) continue
    const date = text(f.date)
    if (inYear != null && /^\d{4}-/.test(date) && Number(date.slice(0, 4)) !== inYear) continue
    const name = text(f.item) || text(f.description) || (text(f.account) ? `account ${text(f.account)}, no item named` : 'no item named')
    const k = normName(name)
    const it = by.get(k) ?? by.set(k, { name, amount: D(0), qty: D(0), units: new Set(), unstated: 0, lines: 0, rows: [], accounts: new Set() }).get(k)!
    it.amount = it.amount.plus(D(String(f.amount)))
    it.lines++
    const q = f.quantity == null || text(f.quantity) === '' ? null : Number(f.quantity)
    if (q != null && Number.isFinite(q)) { it.qty = it.qty.plus(D(String(f.quantity))); if (text(f.unit)) it.units.add(text(f.unit)); else it.unstated++ } else it.unstated++
    const row = rowOf(l.ref)
    if (row != null) it.rows.push(row)
    if (text(f.account)) it.accounts.add(text(f.account))
  }
  return [...by.values()].map((it) => {
    const oneUnit = it.units.size === 1 && !it.unstated
    const why = !text(it.name) || /no item named$/.test(it.name) ? 'its lines name no item'
      : it.unstated === it.lines ? 'its lines give no quantity (bought by the dollar)'
        : it.unstated ? `${it.unstated} of its ${it.lines} lines give no quantity and unit`
          : it.units.size > 1 ? `bought in more than one unit (${[...it.units].join(', ')})`
            : it.qty.lte(0) ? 'its quantities add up to zero'
              : null
    const priced = oneUnit && why == null
    return {
      name: it.name, unit: oneUnit ? [...it.units][0] : null, quantity: oneUnit ? it.qty.toFixed() : null, amount: it.amount.toDecimalPlaces(2).toFixed(2), lines: it.lines,
      rows: it.rows.sort((a, b) => a - b), accounts: [...it.accounts].sort(),
      price: priced ? it.amount.div(it.qty).toDecimalPlaces(PRICE_PLACES, Decimal.ROUND_HALF_UP).toFixed() : null, why,
    }
  }).sort((a, b) => a.name.localeCompare(b.name))
}

/** The rows in words: each row when they fit, else the first and last and how many. */
export function rowsWords(rows: number[], room = 120): string {
  if (!rows.length) return 'no row named'
  const all = `row${rows.length === 1 ? '' : 's'} ${rows.join(', ')}`
  return all.length <= room ? all : `rows ${rows[0]} to ${rows[rows.length - 1]} (${rows.length} lines)`
}

/** Every price from a purchases file starts with this: the file, then the item (the Site ledger finds them by it). */
export const purchaseLabelPrefix = (file: string, item: string) => `${file}: ${item}, `

/** The price's source: the file, the item, what was bought for what, and the rows ("names the file and the rows"). */
export function purchaseLabel(file: string, it: PurchasedItem, year: number | null): string {
  const head = `${purchaseLabelPrefix(file, it.name)}${grouped(it.quantity ?? 0)} ${it.unit} for ${usd(it.amount)}${year ? ` in ${year}` : ''}, the year's spend / quantity`
  return clip(`${head} (${rowsWords(it.rows, Math.max(40, 250 - head.length))})`, 255)
}

/** The price row a purchases item gives (record), in force from the start of the purchases' year. */
export function purchasePrice(file: string, it: PurchasedItem, year: number | null) {
  return {
    value: it.price!, perUnit: it.unit!, ...(year ? { validFrom: `${year}-01-01` } : {}),
    source: { label: purchaseLabel(file, it, year), kind: 'record' as const, ...(year ? { year } : {}) },
  }
}

/** Writes a record price on an item (lib/workspace/sql.ts putPurchasePrice): set, the same already, or another record kept. */
export type PutPrice = (itemId: number, price: ReturnType<typeof purchasePrice>, file: string) => Promise<{ status: 'set' | 'same' | 'kept'; kept?: string }>

export interface PricedOutcome {
  priced: Array<{ item: PurchasedItem; itemId: number; itemName: string; price: string }>
  /** Matched, and the item keeps another record's price in force (a later invoice, say): named, not replaced. */
  kept: Array<{ item: PurchasedItem; itemName: string; kept: string }>
  /** Bought by quantity and matched to no item (or to several): not priced, listed. */
  unmatched: Array<{ item: PurchasedItem; several: boolean }>
  /** Bought with no quantity in one unit: no price, whatever item they name. */
  noPrice: PurchasedItem[]
  notes: string[]
}

/** The notes this module writes on a reading begin so (they are written again on each pricing). */
const OWN_NOTES = /^(Prices from these purchases|Matches no item|Matches more than one item|Bought by the dollar|Kept the price already)/

export interface PurchasesFile { documentId: number; name: string; lines: PurchaseLine[]; values: Record<string, unknown> }

const nameOf = (file: PurchasesFile, it: PurchasedItem) =>
  ({ kind: 'invoice_text' as const, name: it.name, documentId: file.documentId, foundAt: clip(`${file.name} ${rowsWords(it.rows, 200)}`, 255) })

/**
 * Price the items a purchases reading names. Each item bought by quantity in one unit is matched as any purchase line's
 * name is (an invoice line's text: the same name, once case and spaces are normalised, as a Library name, a formula's or
 * an invoice's; a name a person matched before stands); the match is kept as a name of the item, with this document and
 * its rows. A matched item takes the price (put). onlyWaiting: only the names no item matched before (items were added
 * since), so a price a person set after the purchases were confirmed stands until they are confirmed again.
 */
export async function pricePurchases(conn: Conn, orgId: number, file: PurchasesFile, put: PutPrice, opts: { onlyWaiting?: boolean } = {}): Promise<void> {
  const year = purchaseYear(file.values)
  for (const it of purchasedItems(file.lines)) {
    if (it.price == null) continue
    const name = nameOf(file, it)
    if (opts.onlyWaiting) {
      const [w] = await rowsOf(conn, `SELECT 1 AS ok FROM item_identities WHERE org_id = ? AND kind = 'invoice_text' AND vendor_id IS NULL AND item_id IS NULL AND name_norm = ?`, [orgId, normName(it.name)])
      if (!w) continue
    }
    const itemId = await itemForName(conn, orgId, name)
    if (itemId != null) await put(itemId, purchasePrice(file.name, it, year), file.name)
  }
}

/**
 * Where each item of a purchases reading stands now, read back from the names and prices kept (so a later match, or a
 * price set since, reads as it is): priced from these lines, matched and keeping another record, matched to nothing or
 * to several, or bought with no quantity. With the notes for Records.
 */
export async function purchaseStatus(conn: Conn, orgId: number, file: PurchasesFile): Promise<PricedOutcome> {
  const out: PricedOutcome = { priced: [], kept: [], unmatched: [], noPrice: [], notes: [] }
  for (const it of purchasedItems(file.lines)) {
    if (it.price == null) { out.noPrice.push(it); continue }
    const [id] = await rowsOf(conn, `SELECT item_id FROM item_identities WHERE org_id = ? AND kind = 'invoice_text' AND vendor_id IS NULL AND item_id IS NOT NULL AND name_norm = ? ORDER BY identity_id LIMIT 1`, [orgId, normName(it.name)])
    if (!id) {
      const m = await matchByRule(conn, orgId, nameOf(file, it))
      out.unmatched.push({ item: it, several: m.tied.length > 1 })
      continue
    }
    const itemId = Number(id.item_id)
    const [p] = await rowsOf(
      conn,
      `SELECT price::text AS price, source, source_kind FROM item_prices WHERE org_id = ? AND item_id = ? AND per_unit = ? AND (valid_to IS NULL OR valid_to >= CURRENT_DATE) AND (valid_from IS NULL OR valid_from <= CURRENT_DATE)
        ORDER BY valid_from DESC NULLS LAST, price_id DESC LIMIT 1`,
      [orgId, itemId, it.unit],
    )
    const name = await itemName(conn, orgId, itemId)
    if (p && String(p.source).startsWith(purchaseLabelPrefix(file.name, it.name))) out.priced.push({ item: it, itemId, itemName: name, price: D(p.price).toFixed() })
    else out.kept.push({ item: it, itemName: name, kept: p ? `${p.source_kind} price from ${p.source}` : 'no price in force' })
  }
  out.notes = notesOf(out)
  return out
}

/** The notes for Records: what was priced, from which lines; what matched nothing; what gives no price. */
export function notesOf(o: Omit<PricedOutcome, 'notes'>): string[] {
  const notes: string[] = []
  const each = (it: PurchasedItem) => `${grouped(it.quantity ?? 0)} ${it.unit} for ${usd(it.amount)}, ${it.lines} line${it.lines === 1 ? '' : 's'}`
  if (o.priced.length) notes.push(`Prices from these purchases (the year's spend / quantity, kept on the item): ${o.priced.map((p) => `${p.itemName} $${p.price}/${p.item.unit} (${each(p.item)})`).join('; ')}`)
  if (o.kept.length) notes.push(`Kept the price already on the item: ${o.kept.map((k) => `${k.itemName} (${k.kept})`).join('; ')}`)
  const none = o.unmatched.filter((u) => !u.several), several = o.unmatched.filter((u) => u.several)
  if (none.length) notes.push(`Matches no item, so not priced (no item in the Library or on a product has the name): ${none.map((u) => `${u.item.name} (${each(u.item)})`).join('; ')}`)
  if (several.length) notes.push(`Matches more than one item, so not priced until a person says which: ${several.map((u) => `${u.item.name} (${each(u.item)})`).join('; ')}`)
  if (o.noPrice.length) {
    const total = o.noPrice.reduce((a, it) => a.plus(it.amount), D(0))
    notes.push(`Bought by the dollar, so no price (no quantity in one unit on their lines): ${o.noPrice.length} item${o.noPrice.length === 1 ? '' : 's'}, ${usd(total)}: ${o.noPrice.map((it) => it.name).join('; ')}`)
  }
  return notes
}

/** A reading's notes with this module's replaced by the new ones. */
export const withPriceNotes = (notes: string[] | undefined, fresh: string[]) => [...(notes ?? []).filter((n) => !OWN_NOTES.test(n)), ...fresh]

async function rowsOf(conn: Conn, sql: string, params: unknown[]): Promise<any[]> {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
async function itemName(conn: Conn, orgId: number, itemId: number): Promise<string> {
  const [r] = await rowsOf(conn, `SELECT item_name FROM stock_items WHERE org_id = ? AND item_id = ?`, [orgId, itemId])
  return r ? String(r.item_name) : `item ${itemId}`
}
