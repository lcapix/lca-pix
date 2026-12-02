/**
 * The names an item goes by (S7, LNK-6) and the item a purchase line names (S8, LNK-4), migrate-245.
 *
 * The names are real: KRONOS 2310 and ACTICIDE MV as Evonik's PERFECOAT guide formulations name them
 * (tests/fixtures/paint-formulas: "ACTICIDE MV" on the matt, row 16, "Acticide MV" on the trim, row 30); Odoo's demo
 * item number CONS_25630 (the Odoo demo export's bills of materials); and the one line of Grainger invoice 9485733381
 * of 2025-04-24 (corpus/bills/hingham-grainger, read by eye: ITEM# 802Z52, a 50-pint dehumidifier, 1 at $439.55). The steel sheet's price and factor are the ones tests/db/inventory.test.ts cites (the Census import price,
 * worldsteel's global average of 1.92 kg CO2e a kg).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { connect, rows } from './support/db'
import { createAccount } from './support/world'
import { seedChart } from '@/lib/ledger/books'
import { seedSite } from '@/lib/ledger/sites'
import { addParty, enterBill, ensureControlAccounts } from '@/lib/ledger/payables'
import { confirmName, itemForName, keepOwnName, keepSpelling, matchByRule, nameByCode, waitingNames } from '@/lib/items/identities'
import { runEmissions } from '@/lib/carbon/emissions'

type Conn = Awaited<ReturnType<typeof connect>>
let conn: Conn
let userId: number
let orgId: number
const c = () => conn as any
async function inBooks<T>(fn: () => Promise<T>): Promise<T> {
  await conn.beginTransaction()
  try {
    await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(orgId), String(userId)])
    const out = await fn()
    await conn.commit()
    return out
  } catch (e) {
    await conn.rollback().catch(() => {})
    throw e
  }
}
const item = (name: string, key: string, category = 'material', library = false) =>
  inBooks(async () => Number((await c().query(`INSERT INTO stock_items (org_id, item_name, stock_unit, category, stocked, item_key, library) VALUES (?, ?, 'kg', ?, false, ?, ?)`, [orgId, name, category, key, library]))[0].insertId))
const acct: Record<string, number> = {}
let grainger: number

beforeAll(async () => {
  conn = await connect()
  userId = await createAccount(conn, 'item-identities')
  orgId = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [userId]))[0].current_org_id
  await inBooks(async () => {
    await seedChart(c(), orgId)
    await seedSite(c(), orgId)
    await ensureControlAccounts(c(), orgId)
    grainger = (await addParty(c(), orgId, 'vendor', { name: 'W.W. Grainger' })).id
  })
  for (const r of await rows(conn, `SELECT account_id, account_number FROM gl_accounts WHERE org_id = ?`, [orgId])) acct[r.account_number] = Number(r.account_id)
})
afterAll(async () => { await conn?.end() })

describe('the rules (LNK-6)', () => {
  it('the same name once case and spaces are normalised: an invoice saying "kronos  2310 " is the formula\'s KRONOS 2310', async () => {
    const kronos = await item('KRONOS 2310', 'kronos-2310')
    await inBooks(() => keepOwnName(c(), orgId, kronos, { kind: 'formula_name', name: 'KRONOS 2310', foundAt: 'evonik-perfecoat-2024-guide-formulas.csv row 5' }))
    expect(await inBooks(() => matchByRule(c(), orgId, { kind: 'invoice_text', name: ' kronos  2310 ' }))).toEqual({ itemId: kronos, rule: 'name', tied: [] })
    // A name is not an item number: the number rule compares only numbers.
    expect((await inBooks(() => matchByRule(c(), orgId, { kind: 'sap_number', name: 'KRONOS 2310' }))).itemId).toBeNull()
  })
  it('the same company item number: CONS_25630', async () => {
    const bolt = await item('Bolt', 'bolt', 'part')
    await inBooks(() => keepOwnName(c(), orgId, bolt, { kind: 'sap_number', name: 'CONS_25630' }))
    expect(await inBooks(() => matchByRule(c(), orgId, { kind: 'sap_number', name: 'cons_25630' }))).toEqual({ itemId: bolt, rule: 'sap_number', tied: [] })
  })
  it("each spelling is kept: the matt's \"ACTICIDE MV\" (row 16) and the trim's \"Acticide MV\" (row 30) are one item's two names", async () => {
    const acticide = await item('ACTICIDE MV', 'acticide-mv', 'part')
    const CSV = 'evonik-perfecoat-2024-guide-formulas.csv'
    await inBooks(() => keepOwnName(c(), orgId, acticide, { kind: 'formula_name', name: 'ACTICIDE MV', foundAt: `${CSV} row 16` }))
    await inBooks(() => keepSpelling(c(), orgId, acticide, { kind: 'formula_name', name: 'Acticide MV', foundAt: `${CSV} row 30` }))
    // Kept once: the same spelling again adds nothing.
    await inBooks(() => keepSpelling(c(), orgId, acticide, { kind: 'formula_name', name: 'Acticide MV', foundAt: `${CSV} row 30` }))
    const names = await rows(conn, `SELECT name, found_at, matched_by, rule FROM item_identities WHERE org_id = ? AND item_id = ? ORDER BY identity_id`, [orgId, acticide])
    expect(names.map((n) => [n.name, n.found_at, n.matched_by, n.rule])).toEqual([
      ['ACTICIDE MV', `${CSV} row 16`, 'own', null],
      ['Acticide MV', `${CSV} row 30`, 'rule', 'name'],
    ])
    expect((await inBooks(() => matchByRule(c(), orgId, { kind: 'invoice_text', name: 'acticide mv' }))).itemId).toBe(acticide)
  })
  it('two items of one name: no rule picks; the name waits for a person, both its candidates', async () => {
    const a = await item('Solvent', 'solvent-a', 'consumable'), b = await item('Solvent', 'solvent-b', 'consumable')
    await inBooks(async () => { await keepOwnName(c(), orgId, a, { kind: 'formula_name', name: 'Solvent' }); await keepOwnName(c(), orgId, b, { kind: 'formula_name', name: 'Solvent' }) })
    expect(await inBooks(() => matchByRule(c(), orgId, { kind: 'invoice_text', name: 'SOLVENT' }))).toEqual({ itemId: null, rule: null, tied: [a, b] })
  })
})

describe("a purchase line names its item (S8): Grainger's invoice 9485733381", () => {
  const LINE = 'DEHUMIDIFIER,50 PT,12" D,23-1/4" H,15"'
  let billId: number
  it('no item has its text or its code: the line is entered with no item, and waits for a person as one question (its code with it), no candidates', async () => {
    billId = await inBooks(() => enterBill(c(), orgId, userId, {
      vendor_id: grainger, bill_number: '9485733381', bill_date: '2025-04-24',
      lines: [{ account_id: acct['5700'], amount: '439.55', quantity: 1, description: LINE }],
    }, undefined, undefined, { ledger: false }))
    // The invoice's ITEM# column, read on its own: kept as Grainger's code, matching nothing yet.
    expect(await inBooks(() => nameByCode(c(), orgId, billId, 1, '802Z52'))).toBeNull()
    const [l] = await rows(conn, `SELECT item_id FROM bill_lines WHERE bill_id = ?`, [billId])
    expect(l.item_id).toBeNull()
    const w = (await inBooks(() => waitingNames(c(), orgId))).filter((x) => x.name === LINE || x.name === '802Z52')
    expect(w.map((x) => [x.kind, x.supplier, x.foundAt, x.lines, x.amount, x.candidates, x.code])).toEqual([['invoice_text', 'W.W. Grainger', 'line 1', 1, '439.55', [], '802Z52']])
  })
  it('a person makes it a new Library item (a made item is refused): kept as theirs, with when; the line names it; nothing waits', async () => {
    const [w] = (await inBooks(() => waitingNames(c(), orgId))).filter((x) => x.name === LINE)
    // Evonik's interior matt paint is made by the company, never what a purchase line is.
    await item('Interior matt paint (Evonik guide formulation)', 'matt-paint', 'made')
    await expect(inBooks(() => confirmName(c(), orgId, userId, w.id, { item: 'matt-paint' }))).rejects.toThrow(/made item/)
    const out = await inBooks(() => confirmName(c(), orgId, userId, w.id, { newItem: { name: 'Dehumidifier, 50 pint', category: 'part' } }))
    expect(out.bills).toEqual([billId])
    // Both names on the line are the person's match, with who and when: the text, and Grainger's code.
    const kept = await rows(conn, `SELECT kind, name, item_id, matched_by, confirmed_by, confirmed_at IS NOT NULL AS dated FROM item_identities WHERE org_id = ? AND kind IN ('invoice_text', 'supplier_code') AND item_id = ? ORDER BY kind`, [orgId, out.itemId])
    expect(kept.map((i) => [i.kind, i.name, i.matched_by, Number(i.confirmed_by), Boolean(i.dated)])).toEqual([
      ['invoice_text', LINE, 'person', userId, true],
      ['supplier_code', '802Z52', 'person', userId, true],
    ])
    // Its price is the invoice's: $439.55 a piece (1 bought), from the invoice's date, citing it.
    const prices = await rows(conn, `SELECT price::text AS price, per_unit, valid_from::text AS day, source, source_kind FROM item_prices WHERE org_id = ? AND item_id = ?`, [orgId, out.itemId])
    expect(prices.map((p) => [Number(p.price).toFixed(2), p.per_unit, p.day, p.source, p.source_kind])).toEqual([['439.55', 'piece', '2025-04-24', 'W.W. Grainger invoice 9485733381, line 1: 1 piece for 439.55', 'record']])
    const [s] = await rows(conn, `SELECT item_key, library FROM stock_items WHERE item_id = ?`, [out.itemId])
    expect([s.item_key, Boolean(s.library)]).toEqual(['dehumidifier-50-pint', true])
    expect((await rows(conn, `SELECT item_id FROM bill_lines WHERE bill_id = ?`, [billId]))[0].item_id).toBe(out.itemId)
    expect((await inBooks(() => waitingNames(c(), orgId))).filter((x) => x.name === LINE)).toEqual([])
    // The same text from the same supplier names the item from now on (its row says a person matched it).
    expect(await inBooks(() => itemForName(c(), orgId, { kind: 'invoice_text', name: LINE.toLowerCase(), vendorId: grainger }))).toBe(out.itemId)
  })
  it("a supplier's code is that supplier's: Grainger's 802Z52 names the dehumidifier on Grainger's next invoice, whatever its text; not on another supplier's", async () => {
    const other = (await inBooks(() => addParty(c(), orgId, 'vendor', { name: 'McMaster-Carr' }))).id
    const [dehumidifier] = await rows(conn, `SELECT item_id FROM stock_items WHERE org_id = ? AND item_key = 'dehumidifier-50-pint'`, [orgId])
    expect(await inBooks(() => matchByRule(c(), orgId, { kind: 'supplier_code', name: '802z52', vendorId: grainger }))).toEqual({ itemId: dehumidifier.item_id, rule: 'supplier_code', tied: [] })
    expect((await inBooks(() => matchByRule(c(), orgId, { kind: 'supplier_code', name: '802Z52', vendorId: other }))).itemId).toBeNull()
    // A second Grainger line, the code with a shorter text: the code names the item, and the text with it (by the rule).
    const again = await inBooks(() => enterBill(c(), orgId, userId, {
      vendor_id: grainger, bill_number: 'second', bill_date: '2025-05-01',
      lines: [{ account_id: acct['5700'], amount: '439.55', quantity: 1, description: 'DEHUMIDIFIER 50 PT' }],
    }, undefined, undefined, { ledger: false }))
    expect(await inBooks(() => nameByCode(c(), orgId, again, 1, '802Z52'))).toBe(Number(dehumidifier.item_id))
    expect((await rows(conn, `SELECT item_id FROM bill_lines WHERE bill_id = ?`, [again]))[0].item_id).toBe(Number(dehumidifier.item_id))
    const [t] = await rows(conn, `SELECT item_id, matched_by, rule FROM item_identities WHERE org_id = ? AND kind = 'invoice_text' AND name = 'DEHUMIDIFIER 50 PT'`, [orgId])
    expect([Number(t.item_id), t.matched_by, t.rule]).toEqual([Number(dehumidifier.item_id), 'rule', 'supplier_code'])
    expect((await inBooks(() => waitingNames(c(), orgId))).filter((x) => /DEHUMIDIFIER/.test(x.name))).toEqual([])
  })
})

describe('a purchase counts at its item\'s factor (LNK-4)', () => {
  it("100 kg of steel sheet bought at the Census price: 192 kg CO2e at worldsteel's factor, scope 3 category 1, not from spend", async () => {
    const steel = await inBooks(async () => {
      const id = Number((await c().query(`INSERT INTO stock_items (org_id, item_name, stock_unit, category, stocked, item_key, library) VALUES (?, 'Steel sheet, 2 mm cold-rolled', 'kg', 'material', false, 'steel-sheet', true)`, [orgId]))[0].insertId)
      await keepOwnName(c(), orgId, id, { kind: 'library_name', name: 'Steel sheet, 2 mm cold-rolled' })
      const f = Number((await c().query(`INSERT INTO ghg_factors (org_id, activity, scope, scope3_category, unit, co2e_kg, valid_from, source, factor_set) VALUES (?, 'steel-sheet', 3, 1, 'kg', 1.92, '1900-01-01', 'worldsteel Sustainability Indicators 2025, global average', 'worldsteel')`, [orgId]))[0].insertId)
      await c().query(`INSERT INTO item_factors (org_id, item_id, factor_id, rule, source_kind, source_year) VALUES (?, ?, ?, 'global', 'published', 2024)`, [orgId, id, f])
      // The account the line is on is mapped to a NAICS code: the item's own factor still comes first.
      await c().query(`INSERT INTO account_naics (org_id, account_id, naics_code) VALUES (?, ?, '331110')`, [orgId, acct['5000']])
      return id
    })
    const bill = await inBooks(() => enterBill(c(), orgId, userId, {
      vendor_id: grainger, bill_number: 'steel 1', bill_date: '2024-03-20',
      lines: [{ account_id: acct['5000'], amount: '127.87', quantity: 100, unit: 'kg', description: 'steel sheet, 2 mm  cold-rolled' }],
    }, undefined, undefined, { ledger: false }))
    // Matched by the same name (case and spaces), so the line names the steel.
    expect((await rows(conn, `SELECT item_id FROM bill_lines WHERE bill_id = ?`, [bill]))[0].item_id).toBe(steel)
    const run = await inBooks(() => runEmissions(c(), orgId, userId, { period_from: '2024-01-01', period_to: '2024-12-31' }))
    const mine = run.posted.filter((p: any) => p.activity === `item:${steel}`)
    expect(mine.map((p: any) => [p.month, p.scope, p.quantity, p.unit, p.kg_co2e])).toEqual([['2024-03', 3, '100.000000', 'kg', '192.000']])
    expect(run.posted.some((p: any) => String(p.activity).startsWith('spend:') && p.bill_line_id === mine[0].bill_line_id)).toBe(false)
    const [p] = await rows(conn, `SELECT scope3_category FROM emission_postings WHERE org_id = ? AND activity = ? AND reversed_by_run_id IS NULL`, [orgId, `item:${steel}`])
    expect(Number(p.scope3_category)).toBe(1)
    // Run again: nothing posted twice.
    const again = await inBooks(() => runEmissions(c(), orgId, userId, { period_from: '2024-01-01', period_to: '2024-12-31' }))
    expect(again.posted).toEqual([])
  })
})
