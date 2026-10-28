/**
 * Held drafts (Phase 11.3). The lines are Peppol BIS Billing 3.0 base-example,
 * the published invoice. Approving posts that bill once, through enterBill.
 * Approving again is refused. Rejecting posts nothing. Another organisation
 * cannot see the draft. The posted lines carry the document id.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { connect, rows } from './support/db'
import { createAccount } from './support/world'
import { openFiscalYear, seedChart } from '@/lib/ledger/books'
import { BooksError } from '@/lib/ledger/books'
import { seedSite } from '@/lib/ledger/sites'
import { addParty, ensureControlAccounts } from '@/lib/ledger/payables'
import { keepOriginal } from '@/lib/books/document-store'
import { approveDraft, holdDraft, rejectDraft } from '@/lib/books/drafts'
import { BASE_EXAMPLE, billLines } from '../fixtures/standards/peppol-examples'

type Conn = Awaited<ReturnType<typeof connect>>
let conn: Conn
let userId: number
let orgId: number
let otherOrg: number
const acct: Record<string, number> = {}

async function inBooks<T>(org: number, fn: () => Promise<T>): Promise<T> {
  await conn.beginTransaction()
  try {
    await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(org), String(userId)])
    const out = await fn()
    await conn.commit()
    return out
  } catch (error) {
    await conn.rollback().catch(() => {})
    throw error
  }
}

async function asApp<T>(org: number, fn: () => Promise<T>): Promise<T> {
  await conn.beginTransaction()
  try {
    await conn.query(`SET LOCAL ROLE lcapix_app`)
    await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(org), String(userId)])
    const out = await fn()
    await conn.rollback()
    return out
  } catch (error) {
    await conn.rollback().catch(() => {})
    throw error
  }
}

beforeAll(async () => {
  conn = await connect()
  await conn.query(readFileSync(path.join(process.cwd(), 'db/pg/roles/app-role.sql'), 'utf8'))
  userId = await createAccount(conn, 'drafts')
  orgId = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [userId]))[0].current_org_id
  otherOrg = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [await createAccount(conn, 'drafts-b')]))[0].current_org_id
  await inBooks(orgId, async () => {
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

describe('a held draft', () => {
  it('approves Peppol base-example once, refuses a second approval, and the lines carry the document', async () => {
    const xml = readFileSync(path.join(process.cwd(), '../corpus/peppol/base-example.xml'))
    const { documentId, draftId, billId } = await inBooks(orgId, async () => {
      const vendor = (await addParty(conn as any, orgId, 'vendor', { name: BASE_EXAMPLE.supplier })).id
      const kept = await keepOriginal(conn as any, orgId, userId, { name: 'base-example.xml', bytes: xml })
      const draft = await holdDraft(conn as any, orgId, {
        documentId: kept.document.document_id,
        becomes: 'bill',
        reader: 'peppol-bis-billing-3.0',
        vendor_id: vendor,
        bill_number: BASE_EXAMPLE.id,
        bill_date: BASE_EXAMPLE.issueDate,
        due_date: BASE_EXAMPLE.dueDate,
        currency: BASE_EXAMPLE.currency,
        header_from: { bill_number: { page: null, text: BASE_EXAMPLE.id } },
        lines: billLines(BASE_EXAMPLE, { goods: acct['5000'], charges: acct['6200'], tax: acct['5000'] }).map((l) => ({
          description: l.description,
          amount: l.amount,
          quantity: 'quantity' in l && typeof l.quantity === 'number' ? l.quantity : null,
          unit: 'unit' in l && typeof l.unit === 'string' ? l.unit : null,
          account_id: l.account_id,
          source_text: l.description,
        })),
      })
      const approved = await approveDraft(conn as any, orgId, userId, draft.draft_id)
      return { documentId: kept.document.document_id, draftId: draft.draft_id, billId: approved.posted_id }
    })
    const [bill] = await rows(conn, `SELECT document_id, total::text AS total FROM bills WHERE bill_id = ?`, [billId])
    expect(Number(bill.document_id)).toBe(documentId)
    expect(bill.total).toBe(BASE_EXAMPLE.payableAmount)
    const lines = await rows(conn, `SELECT document_id FROM journal_lines WHERE entry_id = (SELECT entry_id FROM bills WHERE bill_id = ?)`, [billId])
    expect(lines.length).toBeGreaterThan(0)
    expect(lines.every((l) => Number(l.document_id) === documentId)).toBe(true)
    const [event] = await rows(conn, `SELECT action, subject_id FROM books_events WHERE org_id = ? AND action = 'draft.approved'`, [orgId])
    expect(Number(event.subject_id)).toBe(draftId)
    const again = await inBooks(orgId, () => approveDraft(conn as any, orgId, userId, draftId)).catch((error) => error)
    expect(again).toBeInstanceOf(BooksError)
    expect(again.message).toBe('This draft was already approved.')
    expect((await rows(conn, `SELECT count(*)::int AS n FROM bills WHERE org_id = ? AND document_id = ?`, [orgId, documentId]))[0].n).toBe(1)
  })

  it('a rejection posts nothing, and another organisation cannot see the draft', async () => {
    const before = (await rows(conn, `SELECT count(*)::int AS n FROM bills WHERE org_id = ?`, [orgId]))[0].n
    const draftId = await inBooks(orgId, async () => {
      const vendor = (await addParty(conn as any, orgId, 'vendor', { name: 'SupplierTradingName Ltd. credit' })).id
      const kept = await keepOriginal(conn as any, orgId, userId, { name: 'note.txt', bytes: Buffer.from('held, not posted\n') })
      const draft = await holdDraft(conn as any, orgId, {
        documentId: kept.document.document_id,
        becomes: 'bill',
        reader: 'held',
        vendor_id: vendor,
        bill_number: 'NOT-POSTED',
        bill_date: '2017-11-13',
        currency: 'EUR',
        lines: [{ description: 'not posted', amount: '1.00', account_id: acct['5000'], source_text: 'not posted' }],
      })
      const rejected = await rejectDraft(conn as any, orgId, userId, draft.draft_id, 'The plant did not receive this.')
      return rejected.draft_id
    })
    expect((await rows(conn, `SELECT count(*)::int AS n FROM bills WHERE org_id = ?`, [orgId]))[0].n).toBe(before)
    expect((await rows(conn, `SELECT status, reject_reason FROM document_drafts WHERE draft_id = ?`, [draftId]))[0]).toMatchObject({
      status: 'rejected',
      reject_reason: 'The plant did not receive this.',
    })
    const seen = await asApp(otherOrg, () => rows(conn, `SELECT draft_id FROM document_drafts`))
    expect(seen).toEqual([])
    const own = await asApp(orgId, () => rows(conn, `SELECT count(*)::int AS n FROM document_drafts`))
    expect(own[0].n).toBe(2)
  })
})
