/**
 * Where the company keeps its books (plan 08 P4, migrate-238): stored on V2's org_settings, read by booksSettings, an
 * ERP named whenever it is chosen (by the setting and by the table), and back to LCAPIX clearing the name. Which
 * routes the ERP setting locks is lib/ledger/erp-lock.ts's (tests/lib/ledger/erp-lock.test.ts).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { connect, rows } from './support/db'
import { createAccount } from './support/world'
import { booksSettings, setBooksSettings } from '@/lib/ledger/settings'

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
  it('is LCAPIX until the person says otherwise', async () => {
    const s = await inBooks(() => booksSettings(c(), orgId))
    expect([s.books_kept_in, s.books_erp]).toEqual(['lcapix', null])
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
