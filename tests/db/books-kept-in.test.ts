/**
 * Where the company keeps its books (plan 08 P4, migrate-238; ACT-1, migrate-243): stored on V2's org_settings, read by
 * booksSettings, an ERP named whenever it is chosen (by the setting and by the table), and back to LCAPIX clearing the
 * name. A company made from migrate-243 on keeps its books elsewhere: a confirmed bill is activity with no journal
 * entry, which the table refuses only while the books are kept in LCAPIX; turning the books on enters those bills in
 * the ledger. Which routes the ERP setting locks is lib/ledger/erp-lock.ts's (tests/lib/ledger/erp-lock.test.ts).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { connect, rows } from './support/db'
import { createAccount } from './support/world'
import { booksSettings, keepsLedger, setBooksSettings } from '@/lib/ledger/settings'
import { openFiscalYear, seedChart } from '@/lib/ledger/books'
import { seedSite } from '@/lib/ledger/sites'
import { addParty, ensureControlAccounts, ledgerActivity, voidDocument } from '@/lib/ledger/payables'
import { enterUtilityBill } from '@/lib/ledger/utility-bills'

type Conn = Awaited<ReturnType<typeof connect>>
let conn: Conn
let userId: number
let orgId: number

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
const c = () => conn as any

beforeAll(async () => {
  conn = await connect()
  userId = await createAccount(conn, 'books-kept-in')
  orgId = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [userId]))[0].current_org_id
})
afterAll(async () => { await conn?.end() })

describe('where the books are kept', () => {
  it('a new company keeps them elsewhere until the person says otherwise', async () => {
    const s = await inBooks(() => booksSettings(c(), orgId))
    expect([s.books_kept_in, s.books_erp]).toEqual(['elsewhere', null])
    expect(await inBooks(() => keepsLedger(c(), orgId))).toBe(false)
  })
  it('an ERP is named: refused unnamed by the setting, and by the table', async () => {
    await expect(inBooks(() => setBooksSettings(c(), orgId, { books_kept_in: 'erp' }))).rejects.toThrow(/name the ERP/)
    await expect(inBooks(() => conn.query(`UPDATE org_settings SET books_kept_in = 'erp' WHERE org_id = ?`, [orgId]))).rejects.toThrow(/org_settings_books_erp_named/)
    await inBooks(() => setBooksSettings(c(), orgId, { books_kept_in: 'erp', books_erp: 'SAP S/4HANA' }))
    const s = await inBooks(() => booksSettings(c(), orgId))
    expect([s.books_kept_in, s.books_erp]).toEqual(['erp', 'SAP S/4HANA'])
  })
  it('back to LCAPIX clears the name; other settings are left as they were', async () => {
    await inBooks(() => setBooksSettings(c(), orgId, { payroll_detail: 'totals' }))
    expect((await inBooks(() => booksSettings(c(), orgId))).books_erp).toBe('SAP S/4HANA')
    await inBooks(() => setBooksSettings(c(), orgId, { books_kept_in: 'lcapix' }))
    const s = await inBooks(() => booksSettings(c(), orgId))
    expect([s.books_kept_in, s.books_erp, s.payroll_detail]).toEqual(['lcapix', null, 'totals'])
  })
})

describe('a bill kept as activity (ACT-1)', () => {
  let other: number
  let otherUser: number
  let meter: number
  let vendor: number
  const at = async <T,>(fn: () => Promise<T>) => {
    await conn.beginTransaction()
    try {
      await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(other), String(otherUser)])
      const out = await fn()
      await conn.commit()
      return out
    } catch (e) {
      await conn.rollback().catch(() => {})
      throw e
    }
  }
  const bill = (n: string, how: { ledger?: boolean } = {}) =>
    at(() =>
      enterUtilityBill(c(), other, otherUser, {
        vendor_id: vendor, meter_id: meter, bill_number: n, bill_date: '2024-02-22', service_start: '2024-01-23', service_end: '2024-02-22',
        lines: [{ charge_type: 'energy', amount: '5900.14', quantity: 116927, unit: 'kWh' }],
      }, how),
    )
  beforeAll(async () => {
    otherUser = await createAccount(conn, 'books-kept-in-activity')
    other = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [otherUser]))[0].current_org_id
    await at(async () => {
      await seedChart(c(), other)
      await seedSite(c(), other)
      await ensureControlAccounts(c(), other)
      vendor = (await addParty(c(), other, 'vendor', { name: 'Consolidated Edison' })).id
    })
    const [f] = await rows(conn, `SELECT facility_id FROM facilities WHERE org_id = ? ORDER BY facility_id LIMIT 1`, [other])
    meter = Number(((await conn.query(`INSERT INTO meters (org_id, facility_id, service_kind, unit) VALUES (?, ?, 'electricity', 'kWh')`, [other, f.facility_id]))[0] as any).insertId)
  })

  it('is entered with no journal entry and no fiscal year opened', async () => {
    const id = await bill('activity 1', { ledger: false })
    const [b] = await rows(conn, `SELECT entry_id FROM bills WHERE bill_id = ?`, [id])
    expect(b.entry_id).toBeNull()
    expect(await rows(conn, `SELECT 1 FROM fiscal_periods WHERE org_id = ?`, [other])).toHaveLength(0)
  })
  it('is voided without a reversal', async () => {
    const id = await bill('activity void', { ledger: false })
    expect(await at(() => voidDocument(c(), other, 'bill', id, '2024-03-01'))).toEqual({ reversal: null })
    expect(Boolean((await rows(conn, `SELECT is_void FROM bills WHERE bill_id = ?`, [id]))[0].is_void)).toBe(true)
  })
  it('turning the books on enters it in the ledger on its bill date; then a bill with no entry is refused', async () => {
    await at(() => setBooksSettings(c(), other, { books_kept_in: 'lcapix' }))
    const entered = await at(async () => { await openFiscalYear(c(), other, 2024); return ledgerActivity(c(), other) })
    expect(entered).toHaveLength(1)
    const [b] = await rows(
      conn,
      `SELECT b.bill_number, e.posting_date::text AS posted FROM bills b JOIN journal_entries e ON e.entry_id = b.entry_id WHERE b.bill_id = ?`,
      [entered[0]],
    )
    expect(b).toEqual({ bill_number: 'activity 1', posted: '2024-02-22' })
    await expect(bill('activity 2', { ledger: false })).rejects.toThrow(/keeps its books in LCAPIX/)
    const ledgered = await bill('ledgered 1')
    expect((await rows(conn, `SELECT entry_id FROM bills WHERE bill_id = ?`, [ledgered]))[0].entry_id).not.toBeNull()
  })
})
