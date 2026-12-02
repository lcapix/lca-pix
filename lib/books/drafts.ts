// A kept file, held until a person approves it (V2 Phase 11.3, 11.6, 11.7).
// A person reads the draft beside its original, edits what was read, and
// approves or rejects it. Approving posts through the code that already
// posts a bill or a utility bill. Approving twice is refused. Rejecting
// posts nothing. Edits and both decisions are kept in the history.

import { z } from 'zod'
import type { Conn } from '@/lib/ledger/books'
import { BooksError } from '@/lib/ledger/books'
import { money, sum, toDb } from '@/lib/exact-money'
import { enterBill, listParties } from '@/lib/ledger/payables'
import { BOOK_CURRENCIES, CHARGE_TYPES, enterUtilityBill, type ChargeType } from '@/lib/ledger/utility-bills'
import { getOriginal, keepOriginal, type KeptDocument } from './document-store'
import { chooseVendor, draftFrom } from './read-invoice'
import { suggestLines, vendorMemory } from './vendor-memory'
import { keepsLedger } from '@/lib/ledger/settings'
import { nameCodesOnBill } from '@/lib/items/identities'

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
  /** The bill whose account and cost centre were offered for this line. */
  suggested_from?: number | null
  /** On an edit: the line already on the draft that this one is. */
  line_id?: number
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
  /** The total the document states; an edited draft must still come to it. */
  stated_total?: string | null
  meter_id?: number | null
  service_start?: string | null
  service_end?: string | null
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
  vendor_id: number | null
  bill_number: string | null
  bill_date: string | null
  currency: string | null
  stated_total: string | null
  checks: string[]
  posted_id: number | null
}

export interface DraftLine {
  line_id: number
  line_no: number
  description: string | null
  amount: string | null
  quantity: number | null
  unit: string | null
  charge_type: string | null
  account_id: number | null
  cost_center_id: number | null
  job_id: number | null
  kg_co2e: number | null
  page: number | null
  source_text: string | null
  suggested_from: number | null
}

export interface DraftDetail extends DraftRow {
  due_date: string | null
  memo: string | null
  meter_id: number | null
  service_start: string | null
  service_end: string | null
  header_from: Record<string, { page: number | null; text: string | null }>
  reject_reason: string | null
  document: { file_name: string | null; media_type: string; recognised: string }
  lines: DraftLine[]
  /** The lines' sum, to set beside the stated total. */
  lines_total: string
}

const jsonOf = (v: unknown, empty: unknown) => (typeof v === 'string' ? JSON.parse(v) : (v ?? empty))
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v))

const ROW_SQL = `SELECT draft_id, document_id, becomes, status, reader, vendor_id, bill_number, bill_date::text AS bill_date, currency,
                        stated_total::text AS stated_total, checks, posted_id
                   FROM document_drafts`

function present(row: any): DraftRow {
  return {
    draft_id: Number(row.draft_id),
    document_id: Number(row.document_id),
    becomes: row.becomes,
    status: row.status,
    reader: String(row.reader),
    vendor_id: num(row.vendor_id),
    bill_number: row.bill_number ?? null,
    bill_date: row.bill_date ?? null,
    currency: row.currency ?? null,
    stated_total: row.stated_total ?? null,
    checks: jsonOf(row.checks, []),
    posted_id: num(row.posted_id),
  }
}

async function oneRow(conn: Conn, orgId: number, draftId: number): Promise<DraftRow> {
  const [row] = await rowsOf(conn, `${ROW_SQL} WHERE org_id = ? AND draft_id = ?`, [orgId, draftId])
  return present(row)
}

async function insertLines(conn: Conn, orgId: number, draftId: number, lines: DraftLineInput[]) {
  for (const [i, line] of lines.entries()) {
    await conn.query(
      `INSERT INTO document_draft_lines (draft_id, org_id, line_no, description, amount, quantity, unit, charge_type, account_id, cost_center_id, meter_id, job_id, kg_co2e, page, source_text, checks, suggested_from)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?)`,
      [draftId, orgId, i + 1, line.description ?? null, line.amount ?? null, line.quantity ?? null, line.unit ?? null, line.charge_type ?? null,
        line.account_id ?? null, line.cost_center_id ?? null, line.meter_id ?? null, line.job_id ?? null, line.kg_co2e ?? null,
        line.page ?? null, line.source_text ?? null, JSON.stringify(line.checks ?? []), line.suggested_from ?? null],
    )
  }
}

/** Lines of an edit: a line already on the draft is updated where it is (keeping its id), a new one inserted, one left out deleted. */
async function saveLines(conn: Conn, orgId: number, draftId: number, lines: DraftLineInput[]) {
  const kept = lines.map((l) => l.line_id).filter((v): v is number => v != null)
  await conn.query(`DELETE FROM document_draft_lines WHERE org_id = ? AND draft_id = ? AND NOT (line_id = ANY(?::integer[]))`, [orgId, draftId, kept])
  // Out of the way of the (draft, line number) key while the lines are renumbered.
  await conn.query(`UPDATE document_draft_lines SET line_no = -line_no WHERE org_id = ? AND draft_id = ?`, [orgId, draftId])
  for (const [i, line] of lines.entries()) {
    if (line.line_id == null) {
      await conn.query(
        `INSERT INTO document_draft_lines (draft_id, org_id, line_no, description, amount, quantity, unit, charge_type, account_id, cost_center_id, meter_id, job_id, kg_co2e, page, source_text, checks, suggested_from)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?)`,
        [draftId, orgId, i + 1, line.description ?? null, line.amount ?? null, line.quantity ?? null, line.unit ?? null, line.charge_type ?? null,
          line.account_id ?? null, line.cost_center_id ?? null, line.meter_id ?? null, line.job_id ?? null, line.kg_co2e ?? null,
          null, null, '[]', line.suggested_from ?? null],
      )
      continue
    }
    await conn.query(
      `UPDATE document_draft_lines SET line_no = ?, description = ?, amount = ?, quantity = ?, unit = ?, charge_type = ?, account_id = ?, cost_center_id = ?,
              job_id = ?, kg_co2e = ?, suggested_from = ?
        WHERE org_id = ? AND draft_id = ? AND line_id = ?`,
      [i + 1, line.description ?? null, line.amount ?? null, line.quantity ?? null, line.unit ?? null, line.charge_type ?? null, line.account_id ?? null,
        line.cost_center_id ?? null, line.job_id ?? null, line.kg_co2e ?? null, line.suggested_from ?? null, orgId, draftId, line.line_id],
    )
  }
}

/** Hold a draft for a document already kept. One draft per document. Lines with no account take the vendor's last bill's. */
export async function holdDraft(conn: Conn, orgId: number, input: HoldDraftInput): Promise<DraftRow> {
  const [doc] = await rowsOf(conn, `SELECT document_id FROM documents WHERE org_id = ? AND document_id = ?`, [orgId, input.documentId])
  if (!doc) throw new BooksError('That document is not in these books.')
  const utility = input.becomes === 'utility_bill'
  const memory = input.vendor_id ? await vendorMemory(conn, orgId, input.vendor_id, { utility }) : null
  const [inserted] = await conn.query(
    `INSERT INTO document_drafts (org_id, document_id, becomes, reader, vendor_id, bill_number, bill_date, due_date, currency, memo, header_from, checks,
                                  stated_total, meter_id, service_start, service_end)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?::jsonb, ?, ?, ?, ?)`,
    [orgId, input.documentId, input.becomes, input.reader.slice(0, 40), input.vendor_id ?? null, input.bill_number ?? null,
      input.bill_date ?? null, input.due_date ?? null, input.currency ?? null, input.memo ?? null, JSON.stringify(input.header_from ?? {}),
      JSON.stringify(input.checks ?? []), input.stated_total ?? null, input.meter_id ?? (utility ? memory?.meter_id ?? null : null),
      input.service_start ?? null, input.service_end ?? null],
  )
  const draftId = Number((inserted as any).insertId)
  // A utility bill's charges default by the meter's service kind, so only bills take accounts from memory.
  await insertLines(conn, orgId, draftId, utility ? input.lines : suggestLines(input.lines, memory))
  return oneRow(conn, orgId, draftId)
}

/**
 * Hold, on a review row that so far keeps only the intake's reading (plan 08 P2: a PDF or scanned bill V2's own readers
 * do not read), the bill that reading states: its head and lines filled as holdDraft fills a new draft, the reading kept
 * beside them as evidence, held until a person approves it.
 */
export async function holdOnReading(conn: Conn, orgId: number, draftId: number, input: Omit<HoldDraftInput, 'documentId'>): Promise<DraftRow> {
  const utility = input.becomes === 'utility_bill'
  const memory = input.vendor_id ? await vendorMemory(conn, orgId, input.vendor_id, { utility }) : null
  const [r] = await conn.query(
    `UPDATE document_drafts SET becomes = ?, status = 'held', reader = ?, vendor_id = ?, bill_number = ?, bill_date = ?, due_date = ?, currency = ?, memo = ?,
            header_from = ?::jsonb, checks = ?::jsonb, stated_total = ?, meter_id = ?, service_start = ?, service_end = ?, decided_by = NULL, decided_at = NULL
      WHERE org_id = ? AND draft_id = ? AND becomes = 'reading'`,
    [input.becomes, input.reader.slice(0, 40), input.vendor_id ?? null, input.bill_number ?? null, input.bill_date ?? null, input.due_date ?? null,
      input.currency ?? null, input.memo ?? null, JSON.stringify(input.header_from ?? {}), JSON.stringify(input.checks ?? []), input.stated_total ?? null,
      input.meter_id ?? (utility ? memory?.meter_id ?? null : null), input.service_start ?? null, input.service_end ?? null, orgId, draftId],
  )
  if (!Number((r as any).affectedRows ?? (r as any).rowCount ?? 0)) throw new BooksError('That review row is not a reading waiting to become a bill.')
  await insertLines(conn, orgId, draftId, utility ? input.lines : suggestLines(input.lines, memory))
  return oneRow(conn, orgId, draftId)
}

/**
 * Keep a file, and when a reader knows its kind, hold the draft it reads as:
 * the vendor matched by tax id then name, the document's total kept beside
 * the lines. The same bytes again are the document already kept, with no
 * second draft. A file no reader knows is only kept.
 */
export async function keepAndHold(
  conn: Conn,
  orgId: number,
  userId: number,
  file: { name: string | null; bytes: Buffer },
): Promise<{ document: KeptDocument; duplicate: boolean; draft: DraftRow | null }> {
  const saved = await keepOriginal(conn, orgId, userId, file)
  if (saved.duplicate) return { ...saved, draft: null }
  let read = null
  try {
    read = draftFrom(saved.document.recognised, file.bytes)
  } catch {
    read = null
  }
  if (!read) return { ...saved, draft: null }
  const draft = await holdRead(conn, orgId, saved.document.document_id, read)
  return { document: (await getOriginal(conn, orgId, saved.document.document_id))!, duplicate: false, draft }
}

/**
 * Hold the draft a reader made of a kept document: the vendor matched by tax id then name, the document's total kept
 * beside the lines (keepAndHold's second half; plan 08 P2 has the /w area hold its ledger files the same way).
 */
export async function holdRead(conn: Conn, orgId: number, documentId: number, read: NonNullable<ReturnType<typeof draftFrom>>): Promise<DraftRow> {
  const parties = await listParties(conn, orgId, 'vendor')
  const chosen = chooseVendor(
    parties.map((p) => ({ vendor_id: p.id, vendor_name: p.name, tax_id: p.tax_id })),
    { name: read.supplier_name, tax_id: read.supplier_tax_id },
  )
  return holdDraft(conn, orgId, {
    documentId,
    becomes: read.becomes,
    reader: read.reader,
    vendor_id: chosen.vendor_id,
    bill_number: read.number,
    bill_date: read.issue_date,
    due_date: read.due_date,
    currency: read.currency,
    stated_total: read.payable,
    service_start: read.service_start ?? null,
    service_end: read.service_end ?? null,
    checks: read.checks,
    header_from: {
      supplier: { page: null, text: chosen.offered_vendor ?? read.supplier_name },
      ...(read.supplier_tax_id ? { supplier_tax_id: { page: null, text: read.supplier_tax_id } } : {}),
    },
    lines: read.lines,
  })
}

/** One draft with its lines and what the document is, for the review screen. Null when it is not in these books. */
export async function getDraft(conn: Conn, orgId: number, draftId: number): Promise<DraftDetail | null> {
  const [row] = await rowsOf(
    conn,
    `SELECT d.draft_id, d.document_id, d.becomes, d.status, d.reader, d.vendor_id, d.bill_number, d.bill_date::text AS bill_date, d.currency,
            d.stated_total::text AS stated_total, d.checks, d.posted_id, d.due_date::text AS due_date, d.memo, d.meter_id,
            d.service_start::text AS service_start, d.service_end::text AS service_end, d.header_from, d.reject_reason,
            doc.file_name, f.media_type, f.recognised
       FROM document_drafts d
       JOIN documents doc ON doc.document_id = d.document_id AND doc.org_id = d.org_id
       LEFT JOIN document_files f ON f.document_id = d.document_id AND f.org_id = d.org_id
      WHERE d.org_id = ? AND d.draft_id = ?`,
    [orgId, draftId],
  )
  if (!row) return null
  const lines = await rowsOf(
    conn,
    `SELECT line_id, line_no, description, amount::text AS amount, quantity, unit, charge_type, account_id, cost_center_id, job_id, kg_co2e, page, source_text, suggested_from
       FROM document_draft_lines WHERE org_id = ? AND draft_id = ? ORDER BY line_no`,
    [orgId, draftId],
  )
  return {
    ...present(row),
    due_date: row.due_date ?? null,
    memo: row.memo ?? null,
    meter_id: num(row.meter_id),
    service_start: row.service_start ?? null,
    service_end: row.service_end ?? null,
    header_from: jsonOf(row.header_from, {}),
    reject_reason: row.reject_reason ?? null,
    document: { file_name: row.file_name ?? null, media_type: String(row.media_type ?? 'application/octet-stream'), recognised: String(row.recognised ?? 'unknown') },
    lines: lines.map((l) => ({
      line_id: Number(l.line_id),
      line_no: Number(l.line_no),
      description: l.description ?? null,
      amount: l.amount ?? null,
      quantity: num(l.quantity),
      unit: l.unit ?? null,
      charge_type: l.charge_type ?? null,
      account_id: num(l.account_id),
      cost_center_id: num(l.cost_center_id),
      job_id: num(l.job_id),
      kg_co2e: num(l.kg_co2e),
      page: num(l.page),
      source_text: l.source_text ?? null,
      suggested_from: num(l.suggested_from),
    })),
    lines_total: toDb(sum(lines.map((l) => l.amount ?? '0')) ?? money(0)!, 2)!,
  }
}

async function lockHeld(conn: Conn, orgId: number, draftId: number) {
  const [row] = await rowsOf(
    conn,
    `SELECT draft_id, document_id, becomes, status, reader, vendor_id, bill_number, bill_date::text AS bill_date, due_date::text AS due_date, currency, memo,
            stated_total::text AS stated_total, checks, meter_id, service_start::text AS service_start, service_end::text AS service_end
       FROM document_drafts WHERE org_id = ? AND draft_id = ? FOR UPDATE`,
    [orgId, draftId],
  )
  if (!row) return null
  if (row.status !== 'held') {
    throw new BooksError(row.status === 'approved' ? 'This draft was already approved.' : 'This draft was already rejected.')
  }
  return row
}

async function recordEvent(conn: Conn, orgId: number, userId: number, action: 'draft.approved' | 'draft.rejected' | 'draft.edited', draftId: number, reason: string | null, details: Record<string, unknown>) {
  await conn.query(
    `INSERT INTO books_events (org_id, user_id, action, subject_id, reason, details) VALUES (?, ?, ?, ?, ?, ?::jsonb)`,
    [orgId, userId, action, draftId, reason, JSON.stringify(details)],
  )
}

/** What keeps a draft from being approved once a person has edited it: a currency the books do not hold, or lines that do not come to the document's total. */
export function checksFor(currency: string | null, statedTotal: string | null, lines: Array<{ amount?: string | null }>): string[] {
  const checks: string[] = []
  if (currency && !BOOK_CURRENCIES.has(currency)) checks.push(`These books do not hold ${currency}.`)
  const want = money(statedTotal)
  const got = sum(lines.map((l) => l.amount ?? '0')) ?? money(0)!
  if (want && !got.equals(want)) checks.push(`The lines come to ${toDb(got, 2)}, not the document's total ${toDb(want, 2)}.`)
  return checks
}

const amount = z.union([z.string().trim().regex(/^-?\d+(\.\d+)?$/, 'an amount such as 120.40'), z.number().finite()])
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD')
const id = z.number().int().positive()

export const DraftEditBody = z
  .object({
    vendor_id: id.nullable().optional(),
    bill_number: z.string().trim().min(1).max(60).optional(),
    bill_date: date.optional(),
    due_date: date.nullable().optional(),
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    memo: z.string().trim().max(500).nullable().optional(),
    meter_id: id.nullable().optional(),
    service_start: date.nullable().optional(),
    service_end: date.nullable().optional(),
    lines: z
      .array(
        z
          .object({
            /** A line already on the draft keeps where it was read from. */
            line_id: id.optional(),
            description: z.string().trim().max(500).nullable().optional(),
            amount,
            quantity: z.number().finite().nullable().optional(),
            unit: z.string().trim().min(1).max(20).nullable().optional(),
            charge_type: z.enum(CHARGE_TYPES).nullable().optional(),
            account_id: id.nullable().optional(),
            cost_center_id: id.nullable().optional(),
            job_id: id.nullable().optional(),
            kg_co2e: z.number().finite().nullable().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(500)
      .optional(),
  })
  .strict()

const HEADER_FIELDS = ['vendor_id', 'bill_number', 'bill_date', 'due_date', 'currency', 'memo', 'meter_id', 'service_start', 'service_end'] as const

/**
 * Save a person's edits to a held draft: header fields named in the edit,
 * and the lines when given (they replace the lines, in order). A vendor set
 * here offers its last bill's accounts to lines that have none. The checks
 * are worked out again, and the edit is kept in the history.
 */
export async function editDraft(conn: Conn, orgId: number, userId: number, draftId: number, edit: z.infer<typeof DraftEditBody>): Promise<DraftDetail> {
  const row = await lockHeld(conn, orgId, draftId)
  if (!row) throw new BooksError('Draft not found')
  const next: Record<string, unknown> = {}
  for (const f of HEADER_FIELDS) next[f] = edit[f] !== undefined ? edit[f] : row[f]
  if ((next.service_start == null) !== (next.service_end == null)) throw new BooksError('A service period has both dates, or neither.')
  const changed = HEADER_FIELDS.filter((f) => edit[f] !== undefined && String(edit[f] ?? '') !== String(row[f] ?? ''))
  const utility = row.becomes === 'utility_bill'

  let lines: DraftLineInput[]
  const old = await rowsOf(
    conn,
    `SELECT line_id, description, amount::text AS amount, quantity, unit, charge_type, account_id, cost_center_id, job_id, kg_co2e, page, source_text, suggested_from
       FROM document_draft_lines WHERE org_id = ? AND draft_id = ? ORDER BY line_no`,
    [orgId, draftId],
  )
  if (edit.lines) {
    const seen = new Set<number>()
    lines = edit.lines.map((l) => {
      // A line id named twice is the same line once; the second is a new line.
      const was = l.line_id && !seen.has(l.line_id) ? old.find((o) => Number(o.line_id) === l.line_id) : undefined
      if (was) seen.add(Number(was.line_id))
      // The offer stands while the person keeps the account and cost centre it set.
      const kept = was && was.suggested_from != null && num(was.account_id) === (l.account_id ?? null) && num(was.cost_center_id) === (l.cost_center_id ?? null)
      return {
        line_id: was ? Number(was.line_id) : undefined,
        description: l.description ?? null,
        amount: toDb(money(l.amount), 2),
        quantity: l.quantity ?? null,
        unit: l.quantity == null ? null : l.unit ?? null,
        charge_type: l.charge_type ?? null,
        account_id: l.account_id ?? null,
        cost_center_id: l.cost_center_id ?? null,
        job_id: l.job_id ?? null,
        kg_co2e: l.kg_co2e ?? null,
        page: was ? num(was.page) : null,
        source_text: was ? was.source_text ?? null : null,
        suggested_from: kept ? Number(was.suggested_from) : null,
      }
    })
  } else {
    lines = old.map((o) => ({ ...o, line_id: Number(o.line_id), quantity: num(o.quantity), account_id: num(o.account_id), cost_center_id: num(o.cost_center_id), job_id: num(o.job_id), kg_co2e: num(o.kg_co2e), page: num(o.page), suggested_from: num(o.suggested_from) }))
  }
  if (!utility && next.vendor_id && changed.includes('vendor_id')) {
    lines = suggestLines(lines, await vendorMemory(conn, orgId, Number(next.vendor_id), { utility: false }))
  }
  if (utility && next.vendor_id && next.meter_id == null) {
    next.meter_id = (await vendorMemory(conn, orgId, Number(next.vendor_id), { utility: true }))?.meter_id ?? null
  }
  const checks = checksFor((next.currency as string | null) ?? null, row.stated_total ?? null, lines)
  await conn.query(
    `UPDATE document_drafts SET vendor_id = ?, bill_number = ?, bill_date = ?, due_date = ?, currency = ?, memo = ?, meter_id = ?, service_start = ?, service_end = ?,
            checks = ?::jsonb, edited_by = ?, edited_at = now()
      WHERE org_id = ? AND draft_id = ?`,
    [next.vendor_id ?? null, next.bill_number ?? null, next.bill_date ?? null, next.due_date ?? null, next.currency ?? null, next.memo ?? null,
      next.meter_id ?? null, next.service_start ?? null, next.service_end ?? null, JSON.stringify(checks), userId, orgId, draftId],
  )
  await saveLines(conn, orgId, draftId, lines)
  await recordEvent(conn, orgId, userId, 'draft.edited', draftId, null, {
    document_id: Number(row.document_id),
    changed: [...changed, ...(edit.lines ? ['lines'] : [])],
  })
  return (await getDraft(conn, orgId, draftId))!
}

/**
 * Approve a held draft. A bill or credit memo posts through enterBill, a
 * utility bill through enterUtilityBill, in this transaction, and the draft
 * is marked approved with it. A second approval is refused.
 */
export async function approveDraft(conn: Conn, orgId: number, userId: number, draftId: number, how: { ledger?: boolean } = {}): Promise<{ draft: DraftRow; posted_id: number; ledger: boolean }> {
  // ACT-1: a company that keeps its books elsewhere confirms a bill as activity, with no journal entry, whichever screen
  // approves it (the review queue as much as Records).
  how = { ledger: how.ledger ?? (await keepsLedger(conn, orgId)) }
  const row = await lockHeld(conn, orgId, draftId)
  if (!row) throw new BooksError('Draft not found')
  if (row.becomes !== 'bill' && row.becomes !== 'credit_memo' && row.becomes !== 'utility_bill') {
    throw new BooksError('This draft is not a bill yet. Its reader has not filled one in.')
  }
  const list = jsonOf(row.checks, [])
  if (Array.isArray(list) && list.length) throw new BooksError('This draft has a check that has not been cleared.')
  if (!row.vendor_id || !row.bill_number || !row.bill_date) throw new BooksError('This draft is missing the vendor, the number or the date.')
  const lines = await rowsOf(
    conn,
    `SELECT description, amount::text AS amount, quantity, unit, charge_type, account_id, cost_center_id, job_id, kg_co2e
       FROM document_draft_lines WHERE org_id = ? AND draft_id = ? ORDER BY line_no`,
    [orgId, draftId],
  )
  if (!lines.length || lines.some((l) => l.amount == null)) throw new BooksError('A line is missing its amount.')
  // The stated total is checked again here, in case the lines changed without an edit.
  const tie = checksFor(null, row.stated_total ?? null, lines)
  if (tie.length) throw new BooksError(tie[0])
  let postedId: number
  if (row.becomes === 'utility_bill') {
    if (!row.meter_id) throw new BooksError('Name the meter this utility bill is for.')
    const bad = lines.findIndex((l) => !(CHARGE_TYPES as readonly string[]).includes(String(l.charge_type)))
    if (bad >= 0) throw new BooksError(`Line ${bad + 1}: name its charge type.`)
    postedId = await enterUtilityBill(conn, orgId, userId, {
      vendor_id: Number(row.vendor_id),
      meter_id: Number(row.meter_id),
      bill_number: String(row.bill_number),
      bill_date: String(row.bill_date),
      due_date: row.due_date ?? null,
      service_start: row.service_start ?? null,
      service_end: row.service_end ?? null,
      document_id: Number(row.document_id),
      memo: row.memo ?? null,
      lines: lines.map((l) => ({
        charge_type: l.charge_type as ChargeType,
        amount: String(l.amount),
        quantity: l.quantity === null ? null : Number(l.quantity),
        unit: l.quantity === null ? null : l.unit ?? null,
        description: l.description ?? null,
        ...(l.account_id == null ? {} : { account_id: Number(l.account_id) }),
        cost_center_id: num(l.cost_center_id),
      })),
    }, how)
  } else {
    if (lines.some((l) => l.account_id == null)) throw new BooksError('A line is missing its account or its amount.')
    postedId = await enterBill(conn, orgId, userId, {
      vendor_id: Number(row.vendor_id),
      kind: row.becomes,
      bill_number: String(row.bill_number),
      bill_date: String(row.bill_date),
      due_date: row.due_date ?? null,
      currency: row.currency ?? undefined,
      document_id: Number(row.document_id),
      memo: row.memo ?? null,
      lines: lines.map((l) => ({
        account_id: Number(l.account_id),
        cost_center_id: num(l.cost_center_id),
        job_id: num(l.job_id),
        amount: String(l.amount),
        description: l.description ?? null,
        quantity: num(l.quantity),
        unit: l.quantity === null ? null : l.unit ?? null,
        kg_co2e: num(l.kg_co2e),
      })),
    }, undefined, undefined, how)
    await nameCodesOnBill(conn, orgId, draftId, postedId)
  }
  await conn.query(
    `UPDATE document_drafts SET status = 'approved', decided_by = ?, decided_at = now(), posted_id = ? WHERE org_id = ? AND draft_id = ?`,
    [userId, postedId, orgId, draftId],
  )
  await recordEvent(conn, orgId, userId, 'draft.approved', draftId, null, {
    document_id: Number(row.document_id),
    posted_id: postedId,
    becomes: row.becomes,
    number: row.bill_number,
  })
  return { draft: await oneRow(conn, orgId, draftId), posted_id: postedId, ledger: how.ledger !== false }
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
  await recordEvent(conn, orgId, userId, 'draft.rejected', draftId, text.slice(0, 500), { document_id: Number(row.document_id) })
  return oneRow(conn, orgId, draftId)
}

export async function listDrafts(conn: Conn, orgId: number): Promise<DraftRow[]> {
  const rows = await rowsOf(conn, `${ROW_SQL} WHERE org_id = ? ORDER BY draft_id`, [orgId])
  return rows.map(present)
}
