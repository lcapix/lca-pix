// A kept file, held until a person approves it (V2 Phase 11.3). Approving
// posts through the code that already posts a bill. Approving twice is
// refused. Rejecting posts nothing. Both decisions are kept in the history.

import type { Conn } from '@/lib/ledger/books'
import { BooksError } from '@/lib/ledger/books'
import { enterBill } from '@/lib/ledger/payables'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}

export type DraftBecomes = 'bill' | 'credit_memo' | 'utility_bill' | 'manifest' | 'payroll_run'

export interface DraftLineInput {
  description?: string | null
  amount?: string | null
  quantity?: number | null
  unit?: string | null
  charge_type?: string | null
  account_id?: number | null
  cost_center_id?: number | null
  meter_id?: number | null
  job_id?: number | null
  kg_co2e?: number | null
  page?: number | null
  source_text?: string | null
  checks?: string[]
}

export interface HoldDraftInput {
  documentId: number
  becomes: DraftBecomes
  reader: string
  vendor_id?: number | null
  bill_number?: string | null
  bill_date?: string | null
  due_date?: string | null
  currency?: string | null
  memo?: string | null
  header_from?: Record<string, { page: number | null; text: string | null }>
  /** Failed checks. A draft with any cannot be approved. */
  checks?: string[]
  lines: DraftLineInput[]
}

export interface DraftRow {
  draft_id: number
  document_id: number
  becomes: DraftBecomes
  status: 'held' | 'approved' | 'rejected'
  reader: string
  bill_number: string | null
  posted_id: number | null
}

function present(row: any): DraftRow {
  return {
    draft_id: Number(row.draft_id),
    document_id: Number(row.document_id),
    becomes: row.becomes,
    status: row.status,
    reader: String(row.reader),
    bill_number: row.bill_number ?? null,
    posted_id: row.posted_id === null || row.posted_id === undefined ? null : Number(row.posted_id),
  }
}

/** Hold a draft for a document already kept. One draft per document. */
export async function holdDraft(conn: Conn, orgId: number, input: HoldDraftInput): Promise<DraftRow> {
  const [doc] = await rowsOf(conn, `SELECT document_id FROM documents WHERE org_id = ? AND document_id = ?`, [orgId, input.documentId])
  if (!doc) throw new BooksError('That document is not in these books.')
  const [inserted] = await conn.query(
    `INSERT INTO document_drafts (org_id, document_id, becomes, reader, vendor_id, bill_number, bill_date, due_date, currency, memo, header_from, checks)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?::jsonb)`,
    [orgId, input.documentId, input.becomes, input.reader.slice(0, 40), input.vendor_id ?? null, input.bill_number ?? null,
      input.bill_date ?? null, input.due_date ?? null, input.currency ?? null, input.memo ?? null, JSON.stringify(input.header_from ?? {}),
      JSON.stringify(input.checks ?? [])],
  )
  const draftId = Number((inserted as any).insertId)
  for (const [i, line] of input.lines.entries()) {
    await conn.query(
      `INSERT INTO document_draft_lines (draft_id, org_id, line_no, description, amount, quantity, unit, charge_type, account_id, cost_center_id, meter_id, job_id, kg_co2e, page, source_text, checks)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb)`,
      [draftId, orgId, i + 1, line.description ?? null, line.amount ?? null, line.quantity ?? null, line.unit ?? null, line.charge_type ?? null,
        line.account_id ?? null, line.cost_center_id ?? null, line.meter_id ?? null, line.job_id ?? null, line.kg_co2e ?? null,
        line.page ?? null, line.source_text ?? null, JSON.stringify(line.checks ?? [])],
    )
  }
  const [row] = await rowsOf(conn, `SELECT draft_id, document_id, becomes, status, reader, bill_number, posted_id FROM document_drafts WHERE org_id = ? AND draft_id = ?`, [orgId, draftId])
  return present(row)
}

async function lockHeld(conn: Conn, orgId: number, draftId: number) {
  const [row] = await rowsOf(
    conn,
    `SELECT draft_id, document_id, becomes, status, reader, vendor_id, bill_number, bill_date::text AS bill_date, due_date::text AS due_date, currency, memo
       FROM document_drafts WHERE org_id = ? AND draft_id = ? FOR UPDATE`,
    [orgId, draftId],
  )
  if (!row) return null
  if (row.status !== 'held') {
    throw new BooksError(row.status === 'approved' ? 'This draft was already approved.' : 'This draft was already rejected.')
  }
  return row
}

async function recordDecision(conn: Conn, orgId: number, userId: number, action: 'draft.approved' | 'draft.rejected', draftId: number, reason: string | null, details: Record<string, unknown>) {
  await conn.query(
    `INSERT INTO books_events (org_id, user_id, action, subject_id, reason, details) VALUES (?, ?, ?, ?, ?, ?::jsonb)`,
    [orgId, userId, action, draftId, reason, JSON.stringify(details)],
  )
}

/**
 * Approve a held draft. A bill or credit memo posts through enterBill, in
 * this transaction, and the draft is marked approved with it. A second
 * approval is refused.
 */
export async function approveDraft(conn: Conn, orgId: number, userId: number, draftId: number): Promise<{ draft: DraftRow; posted_id: number }> {
  const row = await lockHeld(conn, orgId, draftId)
  if (!row) throw new BooksError('Draft not found')
  if (row.becomes !== 'bill' && row.becomes !== 'credit_memo') {
    throw new BooksError('This draft is not a bill yet. Its reader has not filled one in.')
  }
  const failed = await rowsOf(conn, `SELECT checks FROM document_drafts WHERE org_id = ? AND draft_id = ?`, [orgId, draftId])
  const checks = failed[0]?.checks
  const list = typeof checks === 'string' ? JSON.parse(checks) : (checks ?? [])
  if (Array.isArray(list) && list.length) throw new BooksError('This draft has a check that has not been cleared.')
  if (!row.vendor_id || !row.bill_number || !row.bill_date) throw new BooksError('This draft is missing the vendor, the number or the date.')
  const lines = await rowsOf(
    conn,
    `SELECT description, amount::text AS amount, quantity, unit, account_id FROM document_draft_lines WHERE org_id = ? AND draft_id = ? ORDER BY line_no`,
    [orgId, draftId],
  )
  if (!lines.length || lines.some((l) => l.account_id == null || l.amount == null)) throw new BooksError('A line is missing its account or its amount.')
  const postedId = await enterBill(conn, orgId, userId, {
    vendor_id: Number(row.vendor_id),
    kind: row.becomes,
    bill_number: String(row.bill_number),
    bill_date: String(row.bill_date),
    due_date: row.due_date ?? null,
    currency: row.currency ?? 'USD',
    document_id: Number(row.document_id),
    memo: row.memo ?? null,
    lines: lines.map((l) => ({
      account_id: Number(l.account_id),
      amount: String(l.amount),
      description: l.description ?? null,
      quantity: l.quantity === null ? null : Number(l.quantity),
      unit: l.unit ?? null,
    })),
  })
  await conn.query(
    `UPDATE document_drafts SET status = 'approved', decided_by = ?, decided_at = now(), posted_id = ? WHERE org_id = ? AND draft_id = ?`,
    [userId, postedId, orgId, draftId],
  )
  await recordDecision(conn, orgId, userId, 'draft.approved', draftId, null, { document_id: Number(row.document_id), posted_id: postedId, becomes: row.becomes })
  const [fresh] = await rowsOf(conn, `SELECT draft_id, document_id, becomes, status, reader, bill_number, posted_id FROM document_drafts WHERE org_id = ? AND draft_id = ?`, [orgId, draftId])
  return { draft: present(fresh), posted_id: postedId }
}

/** Reject a held draft. Nothing is posted. */
export async function rejectDraft(conn: Conn, orgId: number, userId: number, draftId: number, reason: string): Promise<DraftRow> {
  const text = reason.trim()
  if (!text) throw new BooksError('A rejection needs a reason.')
  const row = await lockHeld(conn, orgId, draftId)
  if (!row) throw new BooksError('Draft not found')
  await conn.query(
    `UPDATE document_drafts SET status = 'rejected', decided_by = ?, decided_at = now(), reject_reason = ? WHERE org_id = ? AND draft_id = ?`,
    [userId, text.slice(0, 500), orgId, draftId],
  )
  await recordDecision(conn, orgId, userId, 'draft.rejected', draftId, text.slice(0, 500), { document_id: Number(row.document_id) })
  const [fresh] = await rowsOf(conn, `SELECT draft_id, document_id, becomes, status, reader, bill_number, posted_id FROM document_drafts WHERE org_id = ? AND draft_id = ?`, [orgId, draftId])
  return present(fresh)
}

export async function listDrafts(conn: Conn, orgId: number): Promise<DraftRow[]> {
  const rows = await rowsOf(
    conn,
    `SELECT draft_id, document_id, becomes, status, reader, bill_number, posted_id FROM document_drafts WHERE org_id = ? ORDER BY draft_id`,
    [orgId],
  )
  return rows.map(present)
}
