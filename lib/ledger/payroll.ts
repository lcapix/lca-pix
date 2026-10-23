// The payroll journal (V2 Phase 2f, decision D18): payroll is run by the
// plant's provider, and arrives here as the journal the provider exports,
// one row per line (account, debit, credit, and where it gives them, hours
// and the cost centre). It is read through a column map given once per
// provider, posted as one entry, and kept as a payroll run with its hours:
// production labour lines (Form 1125-A line 3 accounts) need their hours
// for the costing in Phase 3, so a journal without them is posted and
// flagged, never filled in. The file is a document: the same journal twice
// posts once. Owner's drawings, mapped to an equity account, never count as
// labour.
//
// D8's totals-only option (Phase 8, org_settings.payroll_detail = 'totals'):
// the journal is kept as its totals by account, cost centre and side, with
// their hours; no line's words are stored, so a name in the provider's file
// never reaches the books.

import { createHash } from 'node:crypto'
import { z } from 'zod'
import { money, toDb } from '@/lib/exact-money'
import { BooksError, postEntry, type Conn, type LineInput } from './books'
import { booksSettings } from './settings'
import { csvRows } from './statements'

export const PayrollMap = z
  .object({
    account: z.string().min(1).max(100),
    debit: z.string().min(1).max(100),
    credit: z.string().min(1).max(100),
    hours: z.string().min(1).max(100).optional(),
    cost_center: z.string().min(1).max(100).optional(),
    memo: z.string().min(1).max(100).optional(),
  })
  .strict()
export type PayrollMap = z.infer<typeof PayrollMap>

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD')
export const PayrollRunFields = z
  .object({
    pay_date: date,
    period_start: date.optional(),
    period_end: date.optional(),
    provider: z.string().trim().min(1).max(60).optional(),
  })
  .strict()

export interface PayrollLine {
  row: number
  account: string
  debit: string
  credit: string
  hours: number | null
  cost_center: string | null
  memo: string | null
}

/** Read a payroll journal CSV through its column map. */
export function parsePayrollCsv(text: string, map: PayrollMap): PayrollLine[] {
  const [header, ...body] = csvRows(text)
  if (!header) throw new BooksError('The journal is empty.')
  const col = (name: string | undefined) => {
    if (!name) return -1
    const i = header.findIndex((h) => h.trim().toLowerCase() === name.trim().toLowerCase())
    if (i < 0) throw new BooksError(`The journal has no column "${name}".`)
    return i
  }
  const [cAcc, cDebit, cCredit, cHours, cCentre, cMemo] = [map.account, map.debit, map.credit, map.hours, map.cost_center, map.memo].map(col)
  const amount = (v: string | undefined, row: number, what: string) => {
    const t = (v ?? '').replace(/[$,\s]/g, '')
    if (t === '') return '0.00'
    let m
    try {
      m = money(t)
    } catch {
      throw new BooksError(`Row ${row}: the ${what} "${v}" is not an amount.`)
    }
    if (!m || m.isNegative() || m.decimalPlaces() > 2) throw new BooksError(`Row ${row}: the ${what} must be zero or more, in cents.`)
    return toDb(m, 2)!
  }
  return body.map((r, i) => {
    const row = i + 2
    const account = (r[cAcc] ?? '').trim()
    if (!account) throw new BooksError(`Row ${row}: no account.`)
    const hoursText = cHours >= 0 ? (r[cHours] ?? '').trim() : ''
    const hours = hoursText === '' ? null : Number(hoursText)
    if (hours !== null && (!Number.isFinite(hours) || hours < 0)) throw new BooksError(`Row ${row}: hours "${hoursText}" is not a number of hours.`)
    return {
      row,
      account,
      debit: amount(r[cDebit], row, 'debit'),
      credit: amount(r[cCredit], row, 'credit'),
      hours,
      cost_center: cCentre >= 0 ? (r[cCentre] ?? '').trim() || null : null,
      memo: cMemo >= 0 ? (r[cMemo] ?? '').trim().slice(0, 500) || null : null,
    }
  })
}

export interface PayrollImport {
  payroll_run_id: number | null
  document_id: number
  already_imported: boolean
  entry_id: number | null
  hours: number | null
  /** False when a production labour line came without hours. */
  hours_complete: boolean
  missing_hours: number[]
}

/**
 * Post a payroll journal. Accounts are named by number and cost centres by
 * code, as these books have them; an unknown one is refused with its row.
 */
export async function importPayroll(
  conn: Conn,
  orgId: number,
  userId: number,
  file: { name: string; bytes: Buffer },
  run: z.infer<typeof PayrollRunFields>,
  lines: PayrollLine[],
): Promise<PayrollImport> {
  const contentHash = createHash('sha256').update(file.bytes).digest('hex')
  const [[existing]] = (await conn.query(`SELECT document_id FROM documents WHERE org_id = ? AND content_hash = ?`, [orgId, contentHash])) as any
  if (existing) {
    const [[pr]] = (await conn.query(`SELECT payroll_run_id, entry_id, hours, hours_complete FROM payroll_runs WHERE document_id = ? AND org_id = ?`, [
      existing.document_id,
      orgId,
    ])) as any
    return {
      payroll_run_id: pr ? Number(pr.payroll_run_id) : null,
      document_id: Number(existing.document_id),
      already_imported: true,
      entry_id: pr ? Number(pr.entry_id) : null,
      hours: pr?.hours ?? null,
      hours_complete: pr ? pr.hours_complete === true || Number(pr.hours_complete) === 1 : false,
      missing_hours: [],
    }
  }
  const [accounts] = (await conn.query(`SELECT account_id, account_number, form_1125a_line FROM gl_accounts WHERE org_id = ?`, [orgId])) as any
  const [centres] = (await conn.query(`SELECT cost_center_id, code FROM cost_centers WHERE org_id = ?`, [orgId])) as any
  const byNumber = new Map<string, any>((accounts as any[]).map((a) => [String(a.account_number).toLowerCase(), a]))
  const byCode = new Map<string, number>((centres as any[]).map((c) => [String(c.code).toLowerCase(), Number(c.cost_center_id)]))
  const missing: number[] = []
  let hours = 0
  let anyHours = false
  const entryLines: LineInput[] = lines
    .filter((l) => l.debit !== '0.00' || l.credit !== '0.00')
    .map((l) => {
      const acc = byNumber.get(l.account.toLowerCase())
      if (!acc) throw new BooksError(`Row ${l.row}: account ${l.account} is not in these books.`)
      const centre = l.cost_center ? byCode.get(l.cost_center.toLowerCase()) : undefined
      if (l.cost_center && centre === undefined) throw new BooksError(`Row ${l.row}: cost centre ${l.cost_center} is not in these books.`)
      const productionLabour = Number(acc.form_1125a_line) === 3 && l.debit !== '0.00'
      if (productionLabour && (l.hours === null || l.hours === 0)) missing.push(l.row)
      if (l.hours !== null) {
        hours += l.hours
        anyHours = true
      }
      return {
        accountId: Number(acc.account_id),
        costCenterId: centre ?? null,
        debit: l.debit !== '0.00' ? l.debit : undefined,
        credit: l.credit !== '0.00' ? l.credit : undefined,
        quantity: l.hours,
        unit: l.hours === null ? null : 'h',
        memo: l.memo,
        sourceLineKey: `row ${l.row}`,
      }
    })
  const detail = (await booksSettings(conn, orgId)).payroll_detail
  const posted = detail === 'totals' ? totals(entryLines) : entryLines
  if (posted.length < 2) throw new BooksError('The journal has fewer than two lines with an amount.')
  const [d] = await conn.query(`INSERT INTO documents (org_id, doc_kind, content_hash, file_name, uploaded_by) VALUES (?, 'payroll_journal', ?, ?, ?)`, [
    orgId, contentHash, file.name.slice(0, 255), userId,
  ])
  const documentId = Number((d as any).insertId)
  const entryId = await postEntry(conn, orgId, {
    postingDate: run.pay_date,
    memo: `Payroll ${run.pay_date}${run.provider ? ` (${run.provider})` : ''}`,
    documentId,
    lines: posted,
  })
  const [r] = await conn.query(
    `INSERT INTO payroll_runs (org_id, document_id, pay_date, period_start, period_end, provider, entry_id, hours, hours_complete, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, documentId, run.pay_date, run.period_start ?? null, run.period_end ?? null, run.provider ?? null, entryId, anyHours ? hours : null, missing.length === 0, userId],
  )
  return {
    payroll_run_id: Number((r as any).insertId),
    document_id: documentId,
    already_imported: false,
    entry_id: entryId,
    hours: anyHours ? hours : null,
    hours_complete: missing.length === 0,
    missing_hours: missing,
  }
}

/** The journal as totals: one line per account, cost centre and side, its hours summed (unknown when any line had none), no words. */
function totals(lines: LineInput[]): LineInput[] {
  const by = new Map<string, { line: LineInput; amount: ReturnType<typeof money>; hours: number | null; anyMissing: boolean }>()
  for (const l of lines) {
    const side = l.debit !== undefined ? 'debit' : 'credit'
    const key = `${l.accountId}|${l.costCenterId ?? ''}|${side}`
    const cur = by.get(key) ?? { line: l, amount: money(0), hours: 0, anyMissing: false }
    cur.amount = cur.amount!.plus(money(side === 'debit' ? l.debit : l.credit)!)
    if (l.quantity === null || l.quantity === undefined) cur.anyMissing = true
    else cur.hours = (cur.hours ?? 0) + l.quantity
    by.set(key, cur)
  }
  return [...by.entries()].map(([key, g]) => {
    const debit = key.endsWith('|debit')
    const hours = g.anyMissing ? null : g.hours
    return {
      accountId: g.line.accountId,
      costCenterId: g.line.costCenterId ?? null,
      debit: debit ? toDb(g.amount, 2)! : undefined,
      credit: debit ? undefined : toDb(g.amount, 2)!,
      quantity: hours,
      unit: hours === null ? null : 'h',
      memo: null,
      sourceLineKey: `total ${key}`,
    }
  })
}

export async function listPayrollRuns(conn: Conn, orgId: number) {
  const [rows] = await conn.query(
    `SELECT payroll_run_id, pay_date::text AS pay_date, period_start::text AS period_start, period_end::text AS period_end, provider, entry_id, hours, hours_complete
       FROM payroll_runs WHERE org_id = ? ORDER BY pay_date DESC, payroll_run_id DESC LIMIT 500`,
    [orgId],
  )
  return (rows as any[]).map((r) => ({
    ...r,
    payroll_run_id: Number(r.payroll_run_id),
    entry_id: Number(r.entry_id),
    hours: r.hours === null ? null : Number(r.hours),
    hours_complete: r.hours_complete === true || Number(r.hours_complete) === 1,
  }))
}
