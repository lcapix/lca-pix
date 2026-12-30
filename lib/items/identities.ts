// The names an item goes by (S7, LNK-6) and the item a purchase line names (S8).
//
// An item is known by its Library name, its name on a formula or parts list, the company's own item number (an SAP
// number, say), a supplier's code and the text on an invoice line. Each is a row of item_identities, with the document
// and the place in it the name came from (migrate-245). A new name is matched by rule: the same company item number,
// the same supplier code from the same supplier, or the same name once case and spaces are normalised. A rule that finds
// one item matches; a name no rule settles has no item and "needs you": a person picks the item (or makes a new one),
// and who and when is kept. The agent proposing matches is Stage 5's, not here.

import { BooksError, type Conn } from '@/lib/ledger/books'
import { money, toDb } from '@/lib/exact-money'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}

export type NameKind = 'formula_name' | 'invoice_text' | 'sap_number' | 'supplier_code' | 'library_name'
export type Rule = 'sap_number' | 'supplier_code' | 'name'
/** The kinds in words (UI-3: no codes on screen). */
export const KIND_WORDS: Record<NameKind, string> = {
  formula_name: 'name on a formula or parts list', invoice_text: 'text on an invoice line', sap_number: "the company's own item number",
  supplier_code: "a supplier's code", library_name: 'Library name',
}
const RULE_WORDS: Record<Rule, string> = { sap_number: 'the same item number', supplier_code: "the same supplier's code", name: 'the same name' }

/** migrate-245's name_norm, in SQL: lower case, trimmed, each run of spaces one space. */
const NORM = (p: string) => `lower(regexp_replace(btrim(${p}), '\\s+', ' ', 'g'))`
/** The same in TypeScript (for words on the screen; matching is always the database's). */
export const normName = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * The rules (LNK-6), in order: the same company item number, the same supplier code from the same supplier, the same
 * name once case and spaces are normalised (any name kind against any other: a Library name, a formula's, an invoice's).
 * A rule that finds exactly one item matches; one that finds several leaves the name for a person, with those items as
 * its candidates; one that finds none hands on to the next.
 */
export async function matchByRule(conn: Conn, orgId: number, n: { kind: NameKind; name: string; vendorId?: number | null }): Promise<{ itemId: number | null; rule: Rule | null; tied: number[] }> {
  const tries: Array<[Rule, string, unknown[]]> = []
  if (n.kind === 'sap_number') tries.push(['sap_number', `kind = 'sap_number'`, []])
  if (n.kind === 'supplier_code' && n.vendorId != null) tries.push(['supplier_code', `kind = 'supplier_code' AND vendor_id = ?`, [n.vendorId]])
  if (n.kind === 'formula_name' || n.kind === 'invoice_text' || n.kind === 'library_name') tries.push(['name', `kind IN ('formula_name', 'invoice_text', 'library_name')`, []])
  for (const [rule, where, ps] of tries) {
    const items = (await rowsOf(
      conn,
      `SELECT DISTINCT item_id FROM item_identities WHERE org_id = ? AND item_id IS NOT NULL AND name_norm = ${NORM('?::text')} AND ${where} ORDER BY item_id`,
      [orgId, n.name, ...ps],
    )).map((r) => Number(r.item_id))
    if (items.length === 1) return { itemId: items[0], rule, tied: [] }
    if (items.length > 1) return { itemId: null, rule: null, tied: items }
  }
  return { itemId: null, rule: null, tied: [] }
}

export interface NameIn {
  kind: NameKind
  name: string
  vendorId?: number | null
  documentId?: number | null
  /** Where in the document, as it names the place: "row 5", "line 1". */
  foundAt?: string | null
}

/** The row a name already has (kind, supplier and text, normalised), the one with an item first. */
async function keptName(conn: Conn, orgId: number, n: NameIn): Promise<{ identity_id: number; item_id: number | null } | null> {
  const [r] = await rowsOf(
    conn,
    `SELECT identity_id, item_id FROM item_identities
      WHERE org_id = ? AND kind = ? AND coalesce(vendor_id, 0) = coalesce(?::integer, 0) AND name_norm = ${NORM('?::text')}
      ORDER BY (item_id IS NULL), identity_id LIMIT 1`,
    [orgId, n.kind, n.vendorId ?? null, n.name],
  )
  return r ? { identity_id: Number(r.identity_id), item_id: r.item_id == null ? null : Number(r.item_id) } : null
}

/** The document a name came from: as given, else the file its place names (a recipe line's source starts with its file's name). */
async function documentOf(conn: Conn, orgId: number, n: NameIn): Promise<number | null> {
  if (n.documentId != null || !n.foundAt) return n.documentId ?? null
  const [d] = await rowsOf(conn, `SELECT document_id FROM documents WHERE org_id = ? AND strpos(?::text, file_name COLLATE "C") > 0 ORDER BY document_id DESC LIMIT 1`, [orgId, n.foundAt])
  return d ? Number(d.document_id) : null
}

/** An item's own name, kept when the item is made (its Library name, its name on the recipe it came in, its number). */
export async function keepOwnName(conn: Conn, orgId: number, itemId: number, n: NameIn): Promise<void> {
  if (!n.name.trim()) return
  await conn.query(
    `INSERT INTO item_identities (org_id, item_id, kind, name, vendor_id, document_id, found_at, matched_by) VALUES (?, ?, ?, ?, ?, ?, ?, 'own') ON CONFLICT DO NOTHING`,
    [orgId, itemId, n.kind, n.name.trim().slice(0, 255), n.vendorId ?? null, await documentOf(conn, orgId, n), n.foundAt?.slice(0, 255) ?? null],
  )
}

/** The same for many items at once (a car's parts list brings 1,900): a call for every few hundred names, not two for each. */
export async function keepOwnNames(conn: Conn, orgId: number, names: Array<NameIn & { itemId: number }>): Promise<void> {
  const list = names.filter((n) => n.name.trim())
  for (let k = 0; k < list.length; k += 500) {
    const part = list.slice(k, k + 500)
    await conn.query(
      `INSERT INTO item_identities (org_id, item_id, kind, name, vendor_id, document_id, found_at, matched_by) VALUES ${part.map(() =>
        `(?, ?, ?, ?, ?, coalesce(?::integer, (SELECT document_id FROM documents WHERE org_id = ? AND strpos(?::text, file_name COLLATE "C") > 0 ORDER BY document_id DESC LIMIT 1)), ?, 'own')`).join(', ')} ON CONFLICT DO NOTHING`,
      part.flatMap((n) => [orgId, n.itemId, n.kind, n.name.trim().slice(0, 255), n.vendorId ?? null, n.documentId ?? null, orgId, n.foundAt ?? null, n.foundAt?.slice(0, 255) ?? null]),
    )
  }
}

/**
 * Another spelling of a name an item goes by, from a second formula or list that uses the item (Evonik's matt says
 * "ACTICIDE MV", its trim "Acticide MV": one item), kept with the row it came from (migrate-246). The same name once case
 * and spaces are normalised is the name rule's match; any other is the list's own name for the item. A spelling the item
 * has already is not kept twice; a made item and work-centre time are not bought, so they keep no names.
 */
export async function keepSpelling(conn: Conn, orgId: number, itemId: number, n: NameIn): Promise<void> {
  const name = n.name.trim()
  if (!name) return
  const [it] = await rowsOf(conn, `SELECT category FROM stock_items WHERE org_id = ? AND item_id = ?`, [orgId, itemId])
  if (!it || it.category === 'made' || it.category === 'labour') return
  const [has] = await rowsOf(conn, `SELECT 1 AS ok FROM item_identities WHERE org_id = ? AND item_id = ? AND kind = ? AND name COLLATE "C" = ?::text COLLATE "C"`, [orgId, itemId, n.kind, name])
  if (has) return
  const [same] = await rowsOf(
    conn,
    `SELECT 1 AS ok FROM item_identities WHERE org_id = ? AND item_id = ? AND kind IN ('formula_name', 'invoice_text', 'library_name') AND name_norm = ${NORM('?::text')}`,
    [orgId, itemId, name],
  )
  await conn.query(
    `INSERT INTO item_identities (org_id, item_id, kind, name, vendor_id, document_id, found_at, matched_by, rule) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    [orgId, itemId, n.kind, name.slice(0, 255), n.vendorId ?? null, await documentOf(conn, orgId, n), n.foundAt?.slice(0, 255) ?? null, same ? 'rule' : 'own', same ? 'name' : null],
  )
}

/**
 * The item a name names: the item it was matched to before (by a rule or a person), else the rules' item, else none
 * (it needs a person). The name is kept either way, with where it came from. A name that waited for a person and that a
 * rule now settles (a Library item of that name was made since) is matched, and every line waiting on it takes the item.
 */
export async function itemForName(conn: Conn, orgId: number, n: NameIn): Promise<number | null> {
  const kept = await keptName(conn, orgId, n)
  if (kept?.item_id != null) return kept.item_id
  const m = await matchByRule(conn, orgId, n)
  if (kept) {
    if (m.itemId == null) return null
    await conn.query(`UPDATE item_identities SET item_id = ?, matched_by = 'rule', rule = ? WHERE org_id = ? AND identity_id = ?`, [m.itemId, m.rule, orgId, kept.identity_id])
    await fillLines(conn, orgId, kept.identity_id)
    return m.itemId
  }
  await conn.query(
    `INSERT INTO item_identities (org_id, item_id, kind, name, vendor_id, document_id, found_at, matched_by, rule) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    [orgId, m.itemId, n.kind, n.name.trim().slice(0, 255), n.vendorId ?? null, n.documentId ?? null, n.foundAt?.slice(0, 255) ?? null, m.itemId == null ? null : 'rule', m.rule],
  )
  return m.itemId
}

/**
 * S8: a purchase bill's lines name their items. Each line's text is a name (invoice text, with the bill's supplier, its
 * document and the line) matched as any name is. A meter's bill is energy, not items: its lines are not named.
 */
export async function nameBillLines(conn: Conn, orgId: number, billId: number): Promise<{ matched: number; waiting: number }> {
  const lines = await rowsOf(
    conn,
    `SELECT bl.bill_line_id, bl.line_no, bl.description, b.vendor_id, b.document_id FROM bill_lines bl JOIN bills b ON b.bill_id = bl.bill_id AND b.org_id = bl.org_id
      WHERE bl.org_id = ? AND bl.bill_id = ? AND b.meter_id IS NULL AND bl.item_id IS NULL AND bl.description IS NOT NULL AND btrim(bl.description) <> ''
      ORDER BY bl.line_no`,
    [orgId, billId],
  )
  let matched = 0
  for (const l of lines) {
    const itemId = await itemForName(conn, orgId, { kind: 'invoice_text', name: String(l.description), vendorId: Number(l.vendor_id), documentId: l.document_id == null ? null : Number(l.document_id), foundAt: `line ${l.line_no}` })
    if (itemId == null) continue
    await conn.query(`UPDATE bill_lines SET item_id = ? WHERE org_id = ? AND bill_line_id = ?`, [itemId, orgId, Number(l.bill_line_id)])
    matched++
  }
  return { matched, waiting: lines.length - matched }
}

/**
 * A purchase line's supplier code, read in its own column (Grainger's ITEM# 802Z52): kept as that supplier's code, with
 * the document and the line. A code the rule (the same supplier's code) or a person matched before names the line's
 * item, and the line's text, waiting on the same line, names it too (matched by the supplier's code). A code no rule
 * settles waits beside the line's text, as one question (waitingNames shows them together, confirmName answers both).
 */
export async function nameByCode(conn: Conn, orgId: number, billId: number, lineNo: number, code: string): Promise<number | null> {
  const c = code.trim()
  if (!c) return null
  const [l] = await rowsOf(
    conn,
    `SELECT bl.bill_line_id, bl.item_id, bl.description, b.vendor_id, b.document_id FROM bill_lines bl JOIN bills b ON b.bill_id = bl.bill_id AND b.org_id = bl.org_id
      WHERE bl.org_id = ? AND bl.bill_id = ? AND bl.line_no = ? AND b.meter_id IS NULL AND b.vendor_id IS NOT NULL`,
    [orgId, billId, lineNo],
  )
  if (!l) return null
  const vendorId = Number(l.vendor_id)
  const itemId = await itemForName(conn, orgId, { kind: 'supplier_code', name: c, vendorId, documentId: l.document_id == null ? null : Number(l.document_id), foundAt: `line ${lineNo}` })
  if (itemId == null || l.item_id != null) return itemId
  await conn.query(`UPDATE bill_lines SET item_id = ? WHERE org_id = ? AND bill_line_id = ?`, [itemId, orgId, Number(l.bill_line_id)])
  if (l.description) {
    const texts = await rowsOf(
      conn,
      `SELECT identity_id FROM item_identities WHERE org_id = ? AND kind = 'invoice_text' AND item_id IS NULL AND coalesce(vendor_id, 0) = ? AND name_norm = ${NORM('?::text')}`,
      [orgId, vendorId, String(l.description)],
    )
    for (const t of texts) {
      await conn.query(`UPDATE item_identities SET item_id = ?, matched_by = 'rule', rule = 'supplier_code' WHERE org_id = ? AND identity_id = ?`, [itemId, orgId, Number(t.identity_id)])
      await fillLines(conn, orgId, Number(t.identity_id))
    }
  }
  return itemId
}

/**
 * S7, S8: the supplier codes a held reading states (an invoice's own item-number column, Grainger's ITEM#), named on the
 * bill its draft became, whichever screen approved it (Records or the Review queue). A line is named only while the bill
 * line at the same place still says what the reading says (a line changed or removed on review is left to the rules).
 */
export async function nameCodesOnBill(conn: Conn, orgId: number, draftId: number, billId: number): Promise<void> {
  const [r] = await rowsOf(conn, `SELECT COALESCE(reading #> '{result,read,lines}', '[]'::jsonb) AS lines FROM document_drafts WHERE org_id = ? AND draft_id = ?`, [orgId, draftId])
  const read: Array<{ fields?: Record<string, unknown> }> = typeof r?.lines === 'string' ? JSON.parse(r.lines) : r?.lines ?? []
  if (!read.some((l) => typeof l.fields?.sku === 'string')) return
  const lines = await rowsOf(conn, `SELECT line_no, description FROM bill_lines WHERE org_id = ? AND bill_id = ?`, [orgId, billId])
  const said = new Map(lines.map((l) => [Number(l.line_no), String(l.description ?? '')]))
  for (const [i, l] of read.entries()) {
    const sku = l.fields?.sku, text = String(l.fields?.description ?? l.fields?.name ?? '').slice(0, 500)
    if (typeof sku === 'string' && sku.trim() && said.get(i + 1) === text) await nameByCode(conn, orgId, billId, i + 1, sku)
  }
}

/** Every purchase line still waiting on an invoice text the item it now names: returns the bills touched. */
async function fillLines(conn: Conn, orgId: number, identityId: number): Promise<number[]> {
  const rows = await rowsOf(
    conn,
    `SELECT bl.bill_line_id, bl.bill_id, ii.item_id FROM item_identities ii
       JOIN bill_lines bl ON bl.org_id = ii.org_id AND bl.item_id IS NULL AND bl.description IS NOT NULL AND ${NORM('bl.description COLLATE "C"')} = ii.name_norm
       JOIN bills b ON b.org_id = bl.org_id AND b.bill_id = bl.bill_id AND b.meter_id IS NULL AND coalesce(b.vendor_id, 0) = coalesce(ii.vendor_id, 0)
      WHERE ii.org_id = ? AND ii.identity_id = ? AND ii.kind = 'invoice_text' AND ii.item_id IS NOT NULL`,
    [orgId, identityId],
  )
  if (rows.length) await conn.query(`UPDATE bill_lines SET item_id = ? WHERE org_id = ? AND bill_line_id = ANY(?::integer[])`, [Number(rows[0].item_id), orgId, rows.map((r) => Number(r.bill_line_id))])
  return [...new Set(rows.map((r) => Number(r.bill_id)))]
}

const LIBRARY_CATEGORIES = ['material', 'consumable', 'packaging', 'energy', 'labour', 'charge', 'part'] as const

/**
 * A person says which item a waiting name is: an item the company has (by its key), or a new Library item made from it.
 * Kept as the person's match, with who and when; every purchase line waiting on the name takes the item. Returns the
 * bills whose lines changed (their carbon is run again).
 */
export async function confirmName(conn: Conn, orgId: number, userId: number, identityId: number, to: { item?: string; newItem?: { name: string; category?: string } }): Promise<{ itemId: number; bills: number[] }> {
  const [id] = await rowsOf(conn, `SELECT identity_id, kind, name, vendor_id, item_id, document_id, found_at FROM item_identities WHERE org_id = ? AND identity_id = ? FOR UPDATE`, [orgId, identityId])
  if (!id) throw new BooksError('Name not found')
  let itemId: number
  if (to.newItem) {
    const name = String(to.newItem.name ?? '').trim()
    if (!name) throw new BooksError('a new item has a name')
    if (name.length > 200) throw new BooksError('an item name is at most 200 characters')
    const category = LIBRARY_CATEGORIES.find((c) => c === (to.newItem!.category ?? 'part'))
    if (!category) throw new BooksError(`an item is a ${LIBRARY_CATEGORIES.slice(0, -1).join(', ')} or ${LIBRARY_CATEGORIES[LIBRARY_CATEGORIES.length - 1]}`)
    const [same] = await rowsOf(conn, `SELECT item_name FROM stock_items WHERE org_id = ? AND library AND ${NORM('item_name COLLATE "C"')} = ${NORM('?::text')}`, [orgId, name])
    if (same) throw new BooksError(`the Library has ${same.item_name} already: pick it`)
    // The key as the Library makes one (lib/workspace/products.ts addLibraryItem): the name in lower case, joined by "-".
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'item'
    let key = base
    for (let k = 2; (await rowsOf(conn, `SELECT 1 AS ok FROM stock_items WHERE org_id = ? AND item_key = ?`, [orgId, key])).length; k++) key = `${base}-${k}`
    const [r] = await conn.query(
      `INSERT INTO stock_items (org_id, item_name, category, stock_unit, stocked, item_key, library) VALUES (?, ?, ?, 'piece', false, ?, true)`,
      [orgId, name, category, key],
    )
    itemId = Number((r as any).insertId)
    await keepOwnName(conn, orgId, itemId, { kind: 'library_name', name })
  } else {
    const key = String(to.item ?? '').trim()
    const [it] = key ? await rowsOf(conn, `SELECT item_id, category FROM stock_items WHERE org_id = ? AND item_key = ?`, [orgId, key]) : []
    if (!it) throw new BooksError(`no item ${key || '(none named)'}: pick one of the candidates, or make a new item`)
    if (it.category === 'made') throw new BooksError('a made item is a product of the company: pick an item it buys')
    itemId = Number(it.item_id)
  }
  // The same name already kept for this item (a second invoice that said it): the waiting row goes, the kept one stands.
  const [twin] = await rowsOf(
    conn,
    `SELECT identity_id FROM item_identities t WHERE t.org_id = ? AND t.item_id = ? AND t.identity_id <> ?
        AND (t.kind, coalesce(t.vendor_id, 0), t.name_norm) = (SELECT kind, coalesce(vendor_id, 0), name_norm FROM item_identities WHERE org_id = ? AND identity_id = ?)`,
    [orgId, itemId, identityId, orgId, identityId],
  )
  if (twin) await conn.query(`DELETE FROM item_identities WHERE org_id = ? AND identity_id = ?`, [orgId, identityId])
  const kept = twin ? Number(twin.identity_id) : identityId
  await conn.query(
    `UPDATE item_identities SET item_id = ?, matched_by = 'person', rule = NULL, confirmed_by = ?, confirmed_at = now() WHERE org_id = ? AND identity_id = ?`,
    [itemId, userId, orgId, kept],
  )
  // The supplier's code read on the same line waited with it (one question): the person's answer is its match too.
  if (id.kind === 'invoice_text') {
    const codes = await rowsOf(
      conn,
      `SELECT identity_id, name FROM item_identities WHERE org_id = ? AND kind = 'supplier_code' AND item_id IS NULL AND coalesce(vendor_id, 0) = coalesce(?::integer, 0)
          AND document_id IS NOT DISTINCT FROM ?::integer AND found_at IS NOT DISTINCT FROM ?::text`,
      [orgId, id.vendor_id, id.document_id, id.found_at],
    )
    for (const c of codes) {
      const [had] = await rowsOf(conn, `SELECT 1 AS ok FROM item_identities WHERE org_id = ? AND item_id = ? AND kind = 'supplier_code' AND coalesce(vendor_id, 0) = coalesce(?::integer, 0) AND name COLLATE "C" = ?::text COLLATE "C"`, [orgId, itemId, id.vendor_id, c.name])
      if (had) await conn.query(`DELETE FROM item_identities WHERE org_id = ? AND identity_id = ?`, [orgId, Number(c.identity_id)])
      else await conn.query(`UPDATE item_identities SET item_id = ?, matched_by = 'person', rule = NULL, confirmed_by = ?, confirmed_at = now() WHERE org_id = ? AND identity_id = ?`, [itemId, userId, orgId, Number(c.identity_id)])
    }
  }
  const bills = await fillLines(conn, orgId, kept)
  // A new item made from an invoice line takes the price the invoice states: its latest line that says how many, per
  // its unit (a count with no unit is pieces), from the bill's date, citing the supplier, invoice and line.
  if (to.newItem) {
    const [p] = await rowsOf(
      conn,
      `SELECT bl.amount::text AS amount, bl.quantity::text AS quantity, bl.unit, bl.line_no, b.bill_date::text AS day, b.bill_number, b.currency, v.vendor_name
         FROM bill_lines bl JOIN bills b ON b.bill_id = bl.bill_id AND b.org_id = bl.org_id LEFT JOIN vendors v ON v.vendor_id = b.vendor_id AND v.org_id = b.org_id
        WHERE bl.org_id = ? AND bl.item_id = ? AND bl.quantity > 0 AND NOT b.is_void AND b.kind = 'bill' ORDER BY b.bill_date DESC, bl.bill_line_id DESC LIMIT 1`,
      [orgId, itemId],
    )
    if (p) {
      const unit = p.unit ? String(p.unit) : 'piece'
      const each = money(p.amount)!.div(money(p.quantity)!)
      await conn.query(
        `INSERT INTO item_prices (org_id, item_id, price, currency, per_unit, valid_from, source, source_kind, source_year) VALUES (?, ?, ?, ?, ?, ?, ?, 'record', ?)`,
        [orgId, itemId, toDb(each, 6), String(p.currency ?? 'USD').trim(), unit, p.day,
          `${p.vendor_name ?? 'supplier'} invoice ${p.bill_number}, line ${p.line_no}: ${toDb(money(p.quantity)!, 6)!.replace(/\.?0+$/, '')} ${unit} for ${toDb(money(p.amount)!, 2)}`.slice(0, 500), Number(String(p.day).slice(0, 4))],
      )
    }
  }
  return { itemId, bills }
}

export interface WaitingName {
  id: number
  kind: NameKind
  kindWords: string
  name: string
  supplier: string | null
  file: string | null
  foundAt: string | null
  /** The purchase lines waiting on it: how many, and their amount. */
  lines: number
  amount: string | null
  /** Items it may be, each with why: the same name (several items share it), or the words they share. */
  candidates: Array<{ key: string; name: string; why: string }>
  /** The bills it is on (by their document's file, for the Records screen). */
  documents: number[]
  /** The supplier's code read on the same line, waiting with it (answered with it). */
  code: string | null
}

const words = (s: string) => new Set(normName(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !/^\d+$/.test(w)))

/** The names waiting for a person, with their candidates (worked out now, never stored). */
export async function waitingNames(conn: Conn, orgId: number): Promise<WaitingName[]> {
  const waiting = await rowsOf(
    conn,
    `SELECT ii.identity_id, ii.kind, ii.name, ii.vendor_id, v.vendor_name, d.file_name, ii.found_at,
            (SELECT count(*)::int FROM bill_lines bl JOIN bills b ON b.bill_id = bl.bill_id AND b.org_id = bl.org_id
              WHERE bl.org_id = ii.org_id AND ii.kind = 'invoice_text' AND bl.item_id IS NULL AND b.meter_id IS NULL AND NOT b.is_void
                AND coalesce(b.vendor_id, 0) = coalesce(ii.vendor_id, 0) AND ${NORM('bl.description COLLATE "C"')} = ii.name_norm) AS lines,
            (SELECT sum(bl.amount)::text FROM bill_lines bl JOIN bills b ON b.bill_id = bl.bill_id AND b.org_id = bl.org_id
              WHERE bl.org_id = ii.org_id AND ii.kind = 'invoice_text' AND bl.item_id IS NULL AND b.meter_id IS NULL AND NOT b.is_void
                AND coalesce(b.vendor_id, 0) = coalesce(ii.vendor_id, 0) AND ${NORM('bl.description COLLATE "C"')} = ii.name_norm) AS amount,
            (SELECT array_agg(DISTINCT b.document_id) FROM bill_lines bl JOIN bills b ON b.bill_id = bl.bill_id AND b.org_id = bl.org_id
              WHERE bl.org_id = ii.org_id AND ii.kind = 'invoice_text' AND bl.item_id IS NULL AND b.meter_id IS NULL AND b.document_id IS NOT NULL
                AND coalesce(b.vendor_id, 0) = coalesce(ii.vendor_id, 0) AND ${NORM('bl.description COLLATE "C"')} = ii.name_norm) AS documents,
            (SELECT t.name FROM item_identities t WHERE t.org_id = ii.org_id AND ii.kind = 'invoice_text' AND t.kind = 'supplier_code' AND t.item_id IS NULL
                AND coalesce(t.vendor_id, 0) = coalesce(ii.vendor_id, 0) AND t.document_id IS NOT DISTINCT FROM ii.document_id AND t.found_at IS NOT DISTINCT FROM ii.found_at
              ORDER BY t.identity_id LIMIT 1) AS code
       FROM item_identities ii
       LEFT JOIN vendors v ON v.vendor_id = ii.vendor_id AND v.org_id = ii.org_id
       LEFT JOIN documents d ON d.document_id = ii.document_id AND d.org_id = ii.org_id
      WHERE ii.org_id = ? AND ii.item_id IS NULL
        -- A supplier's code waiting beside its line's text is asked with it, not on its own.
        AND NOT (ii.kind = 'supplier_code' AND EXISTS (SELECT 1 FROM item_identities t WHERE t.org_id = ii.org_id AND t.kind = 'invoice_text' AND t.item_id IS NULL
                   AND coalesce(t.vendor_id, 0) = coalesce(ii.vendor_id, 0) AND t.document_id IS NOT DISTINCT FROM ii.document_id AND t.found_at IS NOT DISTINCT FROM ii.found_at))
      ORDER BY ii.identity_id`,
    [orgId],
  )
  if (!waiting.length) return []
  // The items a name may be: those named the same (a rule that found several), then those sharing the most words.
  const known = await rowsOf(
    conn,
    `SELECT DISTINCT s.item_id, s.item_key, s.item_name, ii.name_norm FROM item_identities ii JOIN stock_items s ON s.item_id = ii.item_id AND s.org_id = ii.org_id
      WHERE ii.org_id = ? AND s.item_key IS NOT NULL AND s.category IS DISTINCT FROM 'made'`,
    [orgId],
  )
  return waiting.map((w) => {
    const mine = words(String(w.name)), norm = normName(String(w.name))
    const score = new Map<number, { key: string; name: string; same: boolean; shared: Set<string> }>()
    for (const k of known) {
      const shared = [...words(String(k.name_norm))].filter((x) => mine.has(x))
      const same = String(k.name_norm) === norm
      if (!same && !shared.length) continue
      const at = score.get(Number(k.item_id)) ?? { key: String(k.item_key), name: String(k.item_name), same: false, shared: new Set<string>() }
      at.same ||= same
      for (const x of shared) at.shared.add(x)
      score.set(Number(k.item_id), at)
    }
    const candidates = [...score.values()]
      .sort((a, b) => Number(b.same) - Number(a.same) || b.shared.size - a.shared.size || a.name.localeCompare(b.name))
      .slice(0, 5)
      .map((c) => ({ key: c.key, name: c.name, why: c.same ? 'the same name' : `shares ${[...c.shared].slice(0, 3).map((x) => `"${x}"`).join(', ')}` }))
    return {
      id: Number(w.identity_id), kind: w.kind, kindWords: KIND_WORDS[w.kind as NameKind] ?? String(w.kind), name: String(w.name),
      supplier: w.vendor_name ?? null, file: w.file_name ?? null, foundAt: w.found_at ?? null,
      lines: Number(w.lines ?? 0), amount: w.amount ?? null, candidates,
      documents: (w.documents ?? []).filter((x: unknown) => x != null).map(Number),
      code: w.code ?? null,
    }
  })
}

/** How a name was matched, in words (for an item's names on the screen). */
export const matchedWords = (r: { matched_by: string | null; rule: string | null; confirmed_at?: string | null }) =>
  r.matched_by === 'own' ? 'its own name' : r.matched_by === 'rule' ? `matched by ${RULE_WORDS[r.rule as Rule] ?? 'a rule'}` : r.matched_by === 'person' ? `confirmed by a person${r.confirmed_at ? ` on ${String(r.confirmed_at).slice(0, 10)}` : ''}` : 'needs you'
