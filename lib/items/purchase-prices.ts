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
import { grouped, purchasedItems, purchaseLabelPrefix, purchasePrice, purchaseYear, rowsWords, usd, type PurchasedItem, type PurchaseLine } from './purchase-lines'

export { PRICE_PLACES, purchasedItems, purchaseLabel, purchaseLabelPrefix, purchasePrice, purchaseYear, rowsWords, type PurchasedItem, type PurchaseLine } from './purchase-lines'

const D = (x: Decimal.Value) => new Decimal(x)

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
 * since), so a price a person set after the purchases were confirmed stands until they are confirmed again. Returns how
 * many items it matched (and so priced or kept).
 */
export async function pricePurchases(conn: Conn, orgId: number, file: PurchasesFile, put: PutPrice, opts: { onlyWaiting?: boolean } = {}): Promise<number> {
  const year = purchaseYear(file.values)
  let matched = 0
  for (const it of purchasedItems(file.lines)) {
    if (it.price == null) continue
    const name = nameOf(file, it)
    if (opts.onlyWaiting) {
      const [w] = await rowsOf(conn, `SELECT 1 AS ok FROM item_identities WHERE org_id = ? AND kind = 'invoice_text' AND vendor_id IS NULL AND item_id IS NULL AND name_norm = ?`, [orgId, normName(it.name)])
      if (!w) continue
    }
    const itemId = await itemForName(conn, orgId, name)
    if (itemId != null) { matched++; await put(itemId, purchasePrice(file.name, it, year), file.name) }
  }
  return matched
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
