/**
 * Held drafts (Phase 11.3). The lines are Peppol BIS Billing 3.0 base-example,
 * the published invoice. Approving posts that bill once, through enterBill.
 * Approving again is refused. Rejecting posts nothing. Another organisation
 * cannot see the draft. The posted lines carry the document id. The company keeps
 * its books in LCAPIX (approval follows the setting, ACT-1).
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { connect, rows } from './support/db'
import { createAccount } from './support/world'
import { openFiscalYear, seedChart } from '@/lib/ledger/books'
import { BooksError } from '@/lib/ledger/books'
import { seedSite } from '@/lib/ledger/sites'
import { setBooksSettings } from '@/lib/ledger/settings'
import { addParty, ensureControlAccounts } from '@/lib/ledger/payables'
import { keepOriginal } from '@/lib/books/document-store'
import { approveDraft, editDraft, getDraft, holdDraft, keepAndHold, rejectDraft } from '@/lib/books/drafts'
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
    // Approval follows where the company keeps its books (ACT-1); these drafts post to a ledger kept in LCAPIX.
    await setBooksSettings(conn as any, orgId, { books_kept_in: 'lcapix' })
  })
  for (const r of await rows(conn, `SELECT account_id, account_number FROM gl_accounts WHERE org_id = ?`, [orgId])) acct[r.account_number] = r.account_id
})

afterAll(async () => {
  await conn?.end()
})

describe('a held draft', () => {
  it('approves Peppol base-example once, refuses a second approval, and the lines carry the document', async () => {
    const xml = readFileSync(path.join(process.cwd(), 'tests/fixtures/standards/peppol/base-example.xml'))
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

describe('review, vendor memory and utility drafts (11.6, 11.7)', () => {
  // A third organisation, so the counts above stay as they are.
  let org: number
  const acc: Record<string, number> = {}
  let centre: number
  let job: number
  let meter: number
  const standard = (name: string) => readFileSync(path.join(process.cwd(), 'tests/fixtures/standards', name))

  beforeAll(async () => {
    org = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [await createAccount(conn, 'drafts-c')]))[0].current_org_id
    await inBooks(org, async () => {
      await seedChart(conn as any, org)
      await seedSite(conn as any, org)
      await ensureControlAccounts(conn as any, org)
      await openFiscalYear(conn as any, org, 2017)
      await openFiscalYear(conn as any, org, 2024)
    })
    for (const r of await rows(conn, `SELECT account_id, account_number FROM gl_accounts WHERE org_id = ?`, [org])) acc[r.account_number] = r.account_id
    const [site] = await rows(conn, `SELECT facility_id FROM facilities WHERE org_id = ?`, [org])
    centre = (await rows(conn, `SELECT cost_center_id FROM cost_centers WHERE org_id = ?`, [org]))[0].cost_center_id
    job = await inBooks(org, async () =>
      Number(((await conn.query(`INSERT INTO jobs (org_id, facility_id, job_number, opened_on) VALUES (?, ?, 'J-1', '2017-01-01')`, [org, site.facility_id]))[0] as any).insertId),
    )
    meter = await inBooks(org, async () =>
      Number(((await conn.query(`INSERT INTO meters (org_id, facility_id, service_kind, unit) VALUES (?, ?, 'electricity', 'kWh')`, [org, site.facility_id]))[0] as any).insertId),
    )
  })

  it('an edited Peppol draft posts its cost centre and job; lines that no longer tie are held back; the edit is in the history', async () => {
    const { draft, billId } = await inBooks(org, async () => {
      const vendor = (await addParty(conn as any, org, 'vendor', { name: 'SupplierTradingName Ltd.', tax_id: 'GB1232434' })).id
      const kept = await keepAndHold(conn as any, org, userId, { name: 'base-example.xml', bytes: standard('peppol/base-example.xml') })
      expect(kept.document).toMatchObject({ status: 'held', draft_id: kept.draft!.draft_id })
      const held = (await getDraft(conn as any, org, kept.draft!.draft_id))!
      expect(held).toMatchObject({ vendor_id: vendor, stated_total: BASE_EXAMPLE.payableAmount, lines_total: BASE_EXAMPLE.payableAmount, checks: [] })
      const lines = held.lines.map((l) => ({ line_id: l.line_id, description: l.description, amount: l.amount!, quantity: l.quantity, unit: l.unit }))
      // A cent off: saved, but the check holds it back.
      const off = await editDraft(conn as any, org, userId, held.draft_id, { lines: lines.map((l, i) => (i === 0 ? { ...l, amount: (Number(l.amount) + 0.01).toFixed(2) } : l)) })
      expect(off.checks).toEqual([`The lines come to ${(Number(BASE_EXAMPLE.payableAmount) + 0.01).toFixed(2)}, not the document's total ${BASE_EXAMPLE.payableAmount}.`])
      await expect(approveDraft(conn as any, org, userId, held.draft_id)).rejects.toThrow('This draft has a check that has not been cleared.')
      const fixed = await editDraft(conn as any, org, userId, held.draft_id, {
        lines: lines.map((l) => ({ ...l, account_id: acc['5000'], cost_center_id: centre, job_id: job })),
      })
      expect(fixed.checks).toEqual([])
      // Each line keeps what it was read from.
      expect(fixed.lines.map((l) => l.source_text)).toEqual(held.lines.map((l) => l.source_text))
      const approved = await approveDraft(conn as any, org, userId, held.draft_id)
      return { draft: held, billId: approved.posted_id }
    })
    const posted = await rows(conn, `SELECT cost_center_id, job_id FROM bill_lines WHERE bill_id = ? ORDER BY line_no`, [billId])
    expect(posted.length).toBe(draft.lines.length)
    expect(posted.every((l) => Number(l.cost_center_id) === centre && Number(l.job_id) === job)).toBe(true)
    const [{ total }] = await rows(conn, `SELECT total::text AS total FROM bills WHERE bill_id = ?`, [billId])
    expect(total).toBe(BASE_EXAMPLE.payableAmount)
    const events = await rows(conn, `SELECT action FROM books_events WHERE org_id = ? AND subject_id = ? AND action IN ('draft.edited', 'draft.approved', 'draft.rejected') ORDER BY event_id`, [org, draft.draft_id])
    expect(events.map((e) => e.action)).toEqual(['draft.edited', 'draft.edited', 'draft.approved'])
  })

  it("the vendor's next invoice takes the accounts and cost centre of its last bill, and is approved with nothing picked", async () => {
    const out = await inBooks(org, async () => {
      const kept = await keepAndHold(conn as any, org, userId, { name: 'Allowance-example.xml', bytes: standard('peppol/Allowance-example.xml') })
      const held = (await getDraft(conn as any, org, kept.draft!.draft_id))!
      const approved = await approveDraft(conn as any, org, userId, held.draft_id)
      return { held, billId: approved.posted_id }
    })
    const [first] = await rows(conn, `SELECT bill_id FROM bills WHERE org_id = ? AND bill_number = 'Snippet1' AND total = 1656.25`, [org])
    expect(out.held.lines.length).toBeGreaterThan(0)
    expect(out.held.lines.every((l) => l.account_id !== null && l.suggested_from === Number(first.bill_id) && l.cost_center_id === centre)).toBe(true)
    const [{ total }] = await rows(conn, `SELECT total::text AS total FROM bills WHERE bill_id = ?`, [out.billId])
    expect(total).toBe('6125.00')
  })

  it("a Green Button draft is approved as a utility bill on its meter, with the kWh on its energy line", async () => {
    const out = await inBooks(org, async () => {
      const utility = (await addParty(conn as any, org, 'vendor', { name: 'Imaginary Power & Light' })).id
      const kept = await keepAndHold(conn as any, org, userId, { name: 'usage.xml', bytes: standard('green-button-usage-summary-example.xml') })
      const held = (await getDraft(conn as any, org, kept.draft!.draft_id))!
      expect(held).toMatchObject({ becomes: 'utility_bill', service_start: '2024-11-09', service_end: '2024-12-10', stated_total: '68.27' })
      await expect(approveDraft(conn as any, org, userId, held.draft_id)).rejects.toThrow('This draft is missing the vendor, the number or the date.')
      await editDraft(conn as any, org, userId, held.draft_id, { vendor_id: utility, meter_id: meter, bill_number: 'GBA example' })
      return { held, billId: (await approveDraft(conn as any, org, userId, held.draft_id)).posted_id }
    })
    const [bill] = await rows(conn, `SELECT meter_id, total::text AS total, service_start::text AS s, service_end::text AS e FROM bills WHERE bill_id = ?`, [out.billId])
    expect(bill).toMatchObject({ meter_id: meter, total: '68.27', s: '2024-11-09', e: '2024-12-10' })
    const energy = await rows(conn, `SELECT quantity, unit FROM bill_lines WHERE bill_id = ? AND charge_type = 'energy'`, [out.billId])
    expect(energy).toEqual([{ quantity: 347, unit: 'kWh' }])
  })

  it('another organisation can neither read nor edit the draft', async () => {
    const [{ draft_id }] = await rows(conn, `SELECT draft_id FROM document_drafts WHERE org_id = ? ORDER BY draft_id LIMIT 1`, [org])
    expect(await asApp(otherOrg, () => getDraft(conn as any, otherOrg, Number(draft_id)))).toBeNull()
    await expect(asApp(otherOrg, () => editDraft(conn as any, otherOrg, userId, Number(draft_id), { memo: 'not theirs' }))).rejects.toThrow('Draft not found')
    // Through the database's own rule too: the app role sees no row of another organisation's drafts.
    expect(await asApp(otherOrg, () => rows(conn, `SELECT draft_id FROM document_draft_lines WHERE draft_id = ?`, [draft_id]))).toEqual([])
  })
})
