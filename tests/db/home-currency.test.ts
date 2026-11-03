/**
 * A document or entry that names no currency is in the books' own currency
 * (org_settings.currency), not USD (pilot fix, 2026-11-03). Peppol's
 * base-example is in EUR; a plant keeping its books in EUR enters it without
 * typing the currency.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { connect, rows } from './support/db'
import { createAccount } from './support/world'
import { openFiscalYear, postEntry, seedChart } from '@/lib/ledger/books'
import { seedSite } from '@/lib/ledger/sites'
import { addParty, enterBill, ensureControlAccounts } from '@/lib/ledger/payables'
import { addPurchaseOrder } from '@/lib/projects/initiatives'
import { BASE_EXAMPLE } from '../fixtures/standards/peppol-examples'

type Conn = Awaited<ReturnType<typeof connect>>
let conn: Conn
let userId: number
let orgId: number
const acct: Record<string, number> = {}

async function inBooks<T>(fn: () => Promise<T>): Promise<T> {
  await conn.beginTransaction()
  try {
    await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(orgId), String(userId)])
    const out = await fn()
    await conn.commit()
    return out
  } catch (error) {
    await conn.rollback().catch(() => {})
    throw error
  }
}

beforeAll(async () => {
  conn = await connect()
  userId = await createAccount(conn, 'home-currency')
  orgId = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [userId]))[0].current_org_id
  await inBooks(async () => {
    // Set before the books hold an entry: after that the currency is locked.
    await conn.query(`UPDATE org_settings SET currency = 'EUR' WHERE org_id = ?`, [orgId])
    await seedChart(conn as any, orgId)
    await seedSite(conn as any, orgId)
    await ensureControlAccounts(conn as any, orgId)
    await openFiscalYear(conn as any, orgId, 2017)
  })
  for (const r of await rows(conn, `SELECT account_id, account_number FROM gl_accounts WHERE org_id = ?`, [orgId])) acct[r.account_number] = r.account_id
})

afterAll(async () => {
  await conn?.end()
})

describe("the books' own currency", () => {
  it('a bill, an entry and a purchase order with no currency named are in EUR', async () => {
    const { billId, entryId, poId } = await inBooks(async () => {
      const vendor = (await addParty(conn as any, orgId, 'vendor', { name: BASE_EXAMPLE.supplier })).id
      const billId = await enterBill(conn as any, orgId, userId, {
        vendor_id: vendor,
        bill_number: BASE_EXAMPLE.id,
        bill_date: BASE_EXAMPLE.issueDate,
        lines: [{ account_id: acct['5000'], amount: BASE_EXAMPLE.payableAmount, description: 'base-example, as one line' }],
      })
      const entryId = await postEntry(conn as any, orgId, {
        postingDate: BASE_EXAMPLE.issueDate,
        memo: 'paid',
        lines: [
          { accountId: acct['2000'], debit: BASE_EXAMPLE.payableAmount },
          { accountId: acct['1000'], credit: BASE_EXAMPLE.payableAmount },
        ],
      })
      const po = await addPurchaseOrder(conn as any, orgId, userId, {
        vendor_id: vendor,
        po_number: 'PO-1',
        po_date: BASE_EXAMPLE.issueDate,
        lines: [{ description: 'item name', account_id: acct['5000'], kind: 'other', amount: '100.00' }],
      })
      return { billId, entryId, poId: po.po_id }
    })
    expect((await rows(conn, `SELECT currency FROM bills WHERE bill_id = ?`, [billId]))[0].currency).toBe('EUR')
    expect((await rows(conn, `SELECT DISTINCT currency FROM journal_lines WHERE entry_id = ?`, [entryId])).map((r) => r.currency)).toEqual(['EUR'])
    expect((await rows(conn, `SELECT currency FROM purchase_orders WHERE po_id = ?`, [poId]))[0].currency).toBe('EUR')
  })
})
