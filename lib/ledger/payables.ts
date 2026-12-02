// Payables and receivables (V2 Phase 2e, migrate-204). A bill posts its lines
// against accounts payable, an invoice posts receivables against its lines,
// a payment recorded from the bank posts against the bank's account and is
// allocated to the documents it settles. Money moves at the bank (D1): these
// are the records of it. Postgres refuses a duplicate bill, an
// over-allocation, a credit larger than what is open, and any edit to a
// posted document but a void; this module shapes the entries and says why.

import { z } from 'zod'
import { money, sum, toDb, type Money } from '@/lib/exact-money'
import { BooksError, cents, fiscalYearOf, openFiscalYear, orgCurrency, postEntry, reverseEntry, type Conn, type LineInput } from './books'
import { taxDue } from './tax'
import { budgetCheck, type BudgetFinding } from '@/lib/projects/initiatives'
import { nameBillLines } from '@/lib/items/identities'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const flag = (v: unknown) => v === true || Number(v) === 1

/** Point the control accounts at the starting chart's (2000 payable, 1100 receivable) when they are unset. */
export async function ensureControlAccounts(conn: Conn, orgId: number): Promise<void> {
  await conn.query(
    `UPDATE org_settings s SET
       payable_account_id = coalesce(s.payable_account_id, (SELECT account_id FROM gl_accounts WHERE org_id = s.org_id AND account_number = '2000')),
       receivable_account_id = coalesce(s.receivable_account_id, (SELECT account_id FROM gl_accounts WHERE org_id = s.org_id AND account_number = '1100'))
     WHERE s.org_id = ?`,
    [orgId],
  )
}

async function controlAccount(conn: Conn, orgId: number, which: 'payable' | 'receivable'): Promise<number> {
  const [s] = await rowsOf(conn, `SELECT payable_account_id, receivable_account_id FROM org_settings WHERE org_id = ?`, [orgId])
  const id = s?.[`${which}_account_id`]
  if (id === null || id === undefined) throw new BooksError(`These books have no ${which === 'payable' ? 'accounts payable' : 'accounts receivable'} account set.`)
  return Number(id)
}

// ── parties ───────────────────────────────────────────────────────────────

export const PartyBody = z.object({ name: z.string().trim().min(1).max(200), tax_id: z.string().trim().min(1).max(40).nullable().optional() }).strict()

export async function listParties(conn: Conn, orgId: number, kind: 'vendor' | 'customer', id?: number) {
  const t = kind === 'vendor' ? 'vendors' : 'customers'
  const rows = await rowsOf(
    conn,
    `SELECT ${kind}_id AS id, ${kind}_name AS name, tax_id, is_active FROM ${t}
      WHERE org_id = ? AND (?::integer IS NULL OR ${kind}_id = ?::integer) ORDER BY ${kind}_name`,
    [orgId, id ?? null, id ?? null],
  )
  return rows.map((r) => ({ id: Number(r.id), name: String(r.name), tax_id: r.tax_id ?? null, is_active: flag(r.is_active) }))
}

export async function addParty(conn: Conn, orgId: number, kind: 'vendor' | 'customer', body: z.infer<typeof PartyBody>) {
  const t = kind === 'vendor' ? 'vendors' : 'customers'
  const [r] = await conn.query(`INSERT INTO ${t} (org_id, ${kind}_name, tax_id) VALUES (?, ?, ?)`, [orgId, body.name, body.tax_id ?? null])
  return (await listParties(conn, orgId, kind, Number((r as any).insertId)))[0]
}

// ── bills and invoices ────────────────────────────────────────────────────

const amount = z.union([z.string().regex(/^-?\d+(\.\d+)?$/, 'an amount such as 120.40'), z.number()])
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD')
const DocLine = z
  .object({
    account_id: z.number().int().positive(),
    cost_center_id: z.number().int().positive().nullable().optional(),
    // The job the line is for (migrate-211): a direct cost on a bill, revenue on an invoice.
    job_id: z.number().int().positive().nullable().optional(),
    // A bill's line against a purchase order line, and the initiative it is for (migrate-214).
    po_line_id: z.number().int().positive().nullable().optional(),
    initiative_id: z.number().int().positive().nullable().optional(),
    description: z.string().trim().max(500).nullable().optional(),
    amount,
    quantity: z.number().finite().nullable().optional(),
    unit: z.string().trim().min(1).max(20).nullable().optional(),
    kg_co2e: z.number().finite().nullable().optional(),
  })
  .strict()

export const BillBody = z
  .object({
    vendor_id: z.number().int().positive(),
    kind: z.enum(['bill', 'credit_memo']).optional(),
    bill_number: z.string().trim().min(1).max(60),
    bill_date: date,
    due_date: date.nullable().optional(),
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    applies_to_bill_id: z.number().int().positive().nullable().optional(),
    document_id: z.number().int().positive().nullable().optional(),
    memo: z.string().max(500).nullable().optional(),
    override_reason: z.string().trim().min(1).max(500).optional(),
    lines: z.array(DocLine).min(1).max(500),
  })
  .strict()

export const InvoiceBody = z
  .object({
    customer_id: z.number().int().positive(),
    kind: z.enum(['invoice', 'credit_note']).optional(),
    invoice_number: z.string().trim().min(1).max(60),
    invoice_date: date,
    due_date: date.nullable().optional(),
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    applies_to_invoice_id: z.number().int().positive().nullable().optional(),
    document_id: z.number().int().positive().nullable().optional(),
    memo: z.string().max(500).nullable().optional(),
    override_reason: z.string().trim().min(1).max(500).optional(),
    lines: z
      .array(DocLine.omit({ kg_co2e: true }).extend({ tax_code_id: z.number().int().positive().nullable().optional() }).strict())
      .min(1)
      .max(500),
  })
  .strict()

/** A line's signed amount in cents exactly (a negative bill line is a return or a correction). */
function signed(v: unknown, what: string): Money {
  let m: Money | null
  try {
    m = money(v)
  } catch {
    throw new BooksError(`${what}: not an amount`)
  }
  if (m === null || m.isZero()) throw new BooksError(`${what}: an amount other than zero`)
  if (m.decimalPlaces() > 2) throw new BooksError(`${what}: an amount in the books keeps cents (${m.toString()} has more places)`)
  return m
}

/**
 * The journal lines a document posts. A bill debits each line's account
 * (a negative line credits it) and credits payable with the total; a credit
 * memo is the mirror. An invoice debits receivable and credits each line;
 * a credit note the mirror.
 */
function documentEntryLines(
  side: 'payable' | 'receivable',
  credit: boolean,
  control: number,
  currency: string,
  ref: string,
  lines: Array<z.infer<typeof DocLine> & { money: Money }>,
  total: Money,
): LineInput[] {
  // On a bill, a positive line is a debit; on an invoice, a credit; a credit document flips both.
  const lineDebits = (side === 'payable') !== credit
  const out: LineInput[] = lines.map((l, i) => {
    const debit = lineDebits === !l.money.isNegative()
    const abs = toDb(l.money.abs(), 2)!
    return {
      accountId: l.account_id,
      costCenterId: l.cost_center_id ?? null,
      jobId: l.job_id ?? null,
      initiativeId: (l as any).initiative_id ?? null,
      debit: debit ? abs : undefined,
      credit: debit ? undefined : abs,
      currency,
      quantity: l.quantity ?? null,
      unit: l.unit ?? null,
      kgCo2e: (l as any).kg_co2e ?? null,
      memo: l.description ?? null,
      sourceLineKey: `${ref} line ${i + 1}`,
    }
  })
  const controlDebit = !lineDebits
  out.push({
    accountId: control,
    debit: controlDebit ? toDb(total, 2)! : undefined,
    credit: controlDebit ? undefined : toDb(total, 2)!,
    currency,
    memo: ref,
    sourceLineKey: `${ref} ${side}`,
  })
  return out
}

function totalOf(lines: Array<{ amount: unknown }>): { lines: Array<{ money: Money }>; total: Money } {
  const withMoney = lines.map((l, i) => ({ ...l, money: signed(l.amount, `line ${i + 1} amount`) }))
  const total = sum(withMoney.map((l) => l.money))!
  if (!total.isPositive() || total.isZero()) throw new BooksError('The lines come to zero or less: a document needs a positive total (a credit is its own kind).')
  return { lines: withMoney, total }
}

/** The bill already in the books with the same vendor, kind, number and total, if any. */
async function duplicateBill(conn: Conn, orgId: number, b: { vendor_id: number; kind: string; bill_number: string }, total: Money) {
  const [d] = await rowsOf(
    conn,
    `SELECT bill_id, bill_date::text AS bill_date, total FROM bills
      WHERE org_id = ? AND vendor_id = ? AND kind = ? AND bill_number = ? AND total = ?::numeric AND NOT is_void`,
    [orgId, b.vendor_id, b.kind, b.bill_number, toDb(total, 2)],
  )
  return d ?? null
}

/** A bill entered twice: the first is named, so the person can open it. */
export class DuplicateDocument extends BooksError {
  constructor(public readonly first: { bill_id: number; bill_date: string; total: string }) {
    super(`This bill is in the books already: entered for ${first.bill_date}, ${first.total}.`)
    this.name = 'DuplicateDocument'
  }
}

/** A utility bill's own fields (migrate-206), set when it is entered: a posted bill changes only by a void. */
export interface UtilityFields {
  meter_id: number
  service_start: string | null
  service_end: string | null
  estimated_read: boolean
  /** One per line, in order. */
  charge_types: string[]
}

/** Enter and post a bill or a credit memo. Returns its id. */
export async function enterBill(
  conn: Conn,
  orgId: number,
  userId: number,
  b: z.infer<typeof BillBody>,
  utility?: UtilityFields,
  /** Budget findings that warn (a stop refuses the bill), for the caller to show. */
  out?: { findings: BudgetFinding[] },
  /**
   * ACT-1: false records the bill as activity with no journal entry (a company that keeps its books elsewhere); the
   * ledger's own routes always post one.
   */
  how: { ledger?: boolean } = {},
): Promise<number> {
  const ledger = how.ledger !== false
  const kind = b.kind ?? 'bill'
  const currency = b.currency ?? (await orgCurrency(conn, orgId))
  const { lines, total } = totalOf(b.lines)
  const dup = await duplicateBill(conn, orgId, { ...b, kind }, total)
  if (dup) throw new DuplicateDocument({ bill_id: Number(dup.bill_id), bill_date: dup.bill_date, total: toDb(money(dup.total), 2)! })
  const ref = `${kind === 'bill' ? 'Bill' : 'Credit memo'} ${b.bill_number}`
  // A line against a purchase order takes the order's initiative; the order is the vendor's, open, in this currency.
  const poLines = b.lines.filter((l) => l.po_line_id != null).map((l) => Number(l.po_line_id))
  const orders = poLines.length
    ? await rowsOf(
        conn,
        `SELECT pl.po_line_id, po.vendor_id, po.status, po.currency, po.initiative_id, po.po_number FROM po_lines pl
           JOIN purchase_orders po ON po.po_id = pl.po_id AND po.org_id = pl.org_id WHERE pl.org_id = ? AND pl.po_line_id = ANY(?::integer[])`,
        [orgId, poLines],
      )
    : []
  for (const id of poLines) {
    const o = orders.find((x) => Number(x.po_line_id) === id)
    if (!o) throw new BooksError(`Purchase order line ${id} is not in these books.`)
    if (Number(o.vendor_id) !== b.vendor_id) throw new BooksError(`Purchase order ${o.po_number} is another vendor's.`)
    if (String(o.status) !== 'open') throw new BooksError(`Purchase order ${o.po_number} is closed.`)
    if (String(o.currency) !== currency) throw new BooksError(`Purchase order ${o.po_number} is in ${o.currency}; this bill is in ${currency}.`)
  }
  b = {
    ...b,
    lines: b.lines.map((l) => {
      const o = l.po_line_id != null ? orders.find((x) => Number(x.po_line_id) === Number(l.po_line_id)) : null
      return { ...l, initiative_id: l.initiative_id ?? (o && o.initiative_id !== null ? Number(o.initiative_id) : null) }
    }),
  }
  const entryId = ledger
    ? await postEntry(conn, orgId, {
        postingDate: b.bill_date,
        memo: `${ref}${b.memo ? `: ${b.memo}` : ''}`.slice(0, 500),
        documentId: b.document_id ?? null,
        lines: documentEntryLines('payable', kind === 'credit_memo', await controlAccount(conn, orgId, 'payable'), currency, ref,
          b.lines.map((l, i) => ({ ...l, money: lines[i].money })), total),
      })
    : null
  const [r] = await conn.query(
    `INSERT INTO bills (org_id, vendor_id, kind, bill_number, bill_date, due_date, currency, total, applies_to_bill_id, document_id, entry_id, memo, created_by,
                        meter_id, service_start, service_end, estimated_read)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, b.vendor_id, kind, b.bill_number, b.bill_date, b.due_date ?? null, currency, toDb(total, 2), b.applies_to_bill_id ?? null,
      b.document_id ?? null, entryId, b.memo ?? null, userId,
      utility?.meter_id ?? null, utility?.service_start ?? null, utility?.service_end ?? null, utility?.estimated_read ?? false],
  )
  const billId = Number((r as any).insertId)
  for (const [i, l] of b.lines.entries()) {
    await conn.query(
      `INSERT INTO bill_lines (bill_id, org_id, line_no, account_id, cost_center_id, job_id, po_line_id, initiative_id, description, amount, quantity, unit, kg_co2e, charge_type)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [billId, orgId, i + 1, l.account_id, l.cost_center_id ?? null, l.job_id ?? null, l.po_line_id ?? null, l.initiative_id ?? null, l.description ?? null, toDb(lines[i].money, 2),
        l.quantity ?? null, l.quantity == null ? null : l.unit ?? null, l.kg_co2e ?? null, utility?.charge_types[i] ?? null],
    )
  }
  // S8: a purchase bill's lines name their items (matched by rule, or waiting for a person); a meter's bill is energy.
  if (!utility) await nameBillLines(conn, orgId, billId)
  // Budget checks at the actual and cumulatively, for each initiative the bill touches (a credit memo only lowers them).
  if (kind === 'bill') {
    for (const initiativeId of new Set(b.lines.map((l) => l.initiative_id).filter((v): v is number => v != null))) {
      for (const which of ['actual', 'cumulative'] as const) {
        const f = await budgetCheck(conn, orgId, initiativeId, which, money(0)!, b.bill_date)
        if (f && out) out.findings.push(f)
      }
    }
  }
  return billId
}

/**
 * ACT-1: the books turned on in LCAPIX. Each confirmed bill kept as activity (no journal entry, not void) is entered in
 * the ledger on its bill date, as it would have been had the books been kept here when it came in. Returns their ids.
 */
export async function ledgerActivity(conn: Conn, orgId: number): Promise<number[]> {
  const bills = await rowsOf(
    conn,
    `SELECT bill_id, kind, bill_number, bill_date::text AS bill_date, currency, document_id, memo FROM bills
      WHERE org_id = ? AND entry_id IS NULL AND NOT is_void ORDER BY bill_date, bill_id`,
    [orgId],
  )
  if (!bills.length) return []
  const control = await controlAccount(conn, orgId, 'payable')
  for (const b of bills) {
    await openFiscalYear(conn, orgId, await fiscalYearOf(conn, orgId, new Date(`${b.bill_date}T12:00:00Z`)))
    const lines = (await rowsOf(
      conn,
      `SELECT account_id, cost_center_id, job_id, initiative_id, description, amount::text AS amount, quantity::text AS quantity, unit, kg_co2e::text AS kg_co2e
         FROM bill_lines WHERE org_id = ? AND bill_id = ? ORDER BY line_no`,
      [orgId, b.bill_id],
    )).map((l) => ({
      account_id: Number(l.account_id),
      cost_center_id: l.cost_center_id === null ? null : Number(l.cost_center_id),
      job_id: l.job_id === null ? null : Number(l.job_id),
      initiative_id: l.initiative_id === null ? null : Number(l.initiative_id),
      description: l.description ?? null,
      amount: String(l.amount),
      quantity: l.quantity ?? null,
      unit: l.unit ?? null,
      kg_co2e: l.kg_co2e ?? null,
      money: money(String(l.amount))!,
    }))
    const kind = String(b.kind)
    const ref = `${kind === 'bill' ? 'Bill' : 'Credit memo'} ${b.bill_number}`
    const entryId = await postEntry(conn, orgId, {
      postingDate: String(b.bill_date),
      memo: `${ref}${b.memo ? `: ${b.memo}` : ''}`.slice(0, 500),
      documentId: b.document_id === null ? null : Number(b.document_id),
      lines: documentEntryLines('payable', kind === 'credit_memo', control, String(b.currency).trim(), ref, lines as any, sum(lines.map((l) => l.money))!),
    })
    await conn.query(`UPDATE bills SET entry_id = ? WHERE bill_id = ? AND org_id = ?`, [entryId, b.bill_id, orgId])
  }
  return bills.map((b) => Number(b.bill_id))
}

/** Enter and post an invoice or a credit note. Returns its id. */
export async function enterInvoice(conn: Conn, orgId: number, userId: number, v: z.infer<typeof InvoiceBody>): Promise<number> {
  const kind = v.kind ?? 'invoice'
  const currency = v.currency ?? (await orgCurrency(conn, orgId))
  const { lines, total: net } = totalOf(v.lines)
  // Sales tax per code named on the lines (migrate-205): a liability, credited
  // on an invoice and debited on a credit note.
  const taxes = await taxDue(conn, orgId, v.invoice_date, v.lines.map((l, i) => ({ tax_code_id: l.tax_code_id, money: lines[i].money })))
  const total = sum([net, ...taxes.map((t) => t.amount)])!
  const control = await controlAccount(conn, orgId, 'receivable')
  const ref = `${kind === 'invoice' ? 'Invoice' : 'Credit note'} ${v.invoice_number}`
  const taxLines: LineInput[] = taxes
    .filter((t) => !t.amount.isZero())
    .map((t) => ({
      accountId: t.account_id,
      currency,
      memo: `${ref} tax at ${t.rate.times(100).toString()}% on ${toDb(t.base, 2)}`,
      sourceLineKey: `${ref} tax ${t.tax_code_id}`,
      ...(kind === 'invoice' ? { credit: toDb(t.amount.abs(), 2)! } : { debit: toDb(t.amount.abs(), 2)! }),
    }))
  const entryId = await postEntry(conn, orgId, {
    postingDate: v.invoice_date,
    memo: `${ref}${v.memo ? `: ${v.memo}` : ''}`.slice(0, 500),
    documentId: v.document_id ?? null,
    lines: [
      ...documentEntryLines('receivable', kind === 'credit_note', control, currency, ref,
        v.lines.map((l, i) => ({ ...l, money: lines[i].money })), total),
      ...taxLines,
    ],
  })
  const [r] = await conn.query(
    `INSERT INTO invoices (org_id, customer_id, kind, invoice_number, invoice_date, due_date, currency, total, applies_to_invoice_id, document_id, entry_id, memo, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, v.customer_id, kind, v.invoice_number, v.invoice_date, v.due_date ?? null, currency, toDb(total, 2), v.applies_to_invoice_id ?? null,
      v.document_id ?? null, entryId, v.memo ?? null, userId],
  )
  const invoiceId = Number((r as any).insertId)
  for (const t of taxes) {
    await conn.query(`INSERT INTO tax_lines (org_id, invoice_id, tax_code_id, base, rate, amount) VALUES (?, ?, ?, ?, ?, ?)`, [
      orgId, invoiceId, t.tax_code_id, toDb(t.base, 2), toDb(t.rate, 6), toDb(t.amount, 2),
    ])
  }
  for (const [i, l] of v.lines.entries()) {
    await conn.query(
      `INSERT INTO invoice_lines (invoice_id, org_id, line_no, account_id, cost_center_id, job_id, description, amount, quantity, unit)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [invoiceId, orgId, i + 1, l.account_id, l.cost_center_id ?? null, l.job_id ?? null, l.description ?? null, toDb(lines[i].money, 2),
        l.quantity ?? null, l.quantity == null ? null : l.unit ?? null],
    )
  }
  return invoiceId
}

/**
 * Void a bill or invoice: its entry is reversed on `date` (the reversal's id), or, for a bill kept as activity with no
 * entry, it is only marked void (reversal null). Null when it is not in these books.
 */
export async function voidDocument(conn: Conn, orgId: number, kind: 'bill' | 'invoice', id: number, date: string): Promise<{ reversal: number | null } | null> {
  const t = kind === 'bill' ? 'bills' : 'invoices'
  const [d] = await rowsOf(conn, `SELECT entry_id, is_void, opening_id FROM ${t} WHERE ${kind}_id = ? AND org_id = ?`, [id, orgId])
  if (!d) return null
  if (flag(d.is_void)) throw new BooksError(`This ${kind} is void already.`)
  // Its entry is the opening (migrate-216): what was open at the cut-over is settled by payment or credited, never voided.
  if (d.opening_id !== null) throw new BooksError(`This ${kind} came in open at the cut-over: settle it with a payment or ${kind === 'bill' ? 'a credit memo' : 'a credit note'}; it is not voided.`)
  // ACT-1: a bill kept as activity, with no entry, is marked void (its carbon is taken back by the next run).
  if (d.entry_id === null) {
    await conn.query(`UPDATE ${t} SET is_void = true WHERE ${kind}_id = ? AND org_id = ?`, [id, orgId])
    return { reversal: null }
  }
  const reversal = await reverseEntry(conn, orgId, Number(d.entry_id), date, `Void of ${kind} ${id}`)
  await conn.query(`UPDATE ${t} SET is_void = true, void_entry_id = ? WHERE ${kind}_id = ? AND org_id = ?`, [reversal, id, orgId])
  return { reversal }
}

/** Bills (or invoices) with what is open on each, newest first. */
export async function listDocuments(conn: Conn, orgId: number, kind: 'bill' | 'invoice', id?: number) {
  const party = kind === 'bill' ? 'vendor' : 'customer'
  const rows = await rowsOf(
    conn,
    kind === 'bill'
      ? `SELECT b.bill_id AS id, b.kind, b.bill_number AS number, b.bill_date::text AS date, b.due_date::text AS due_date, b.currency, b.total,
                lcapix_bill_open(b.bill_id) AS open, b.vendor_id AS party_id, v.vendor_name AS party_name, b.applies_to_bill_id AS applies_to,
                b.entry_id, b.is_void
           FROM bills b JOIN vendors v ON v.vendor_id = b.vendor_id AND v.org_id = b.org_id
          WHERE b.org_id = ? AND (?::integer IS NULL OR b.bill_id = ?::integer)
          ORDER BY b.bill_date DESC, b.bill_id DESC LIMIT 500`
      : `SELECT i.invoice_id AS id, i.kind, i.invoice_number AS number, i.invoice_date::text AS date, i.due_date::text AS due_date, i.currency, i.total,
                lcapix_invoice_open(i.invoice_id) AS open, i.customer_id AS party_id, c.customer_name AS party_name, i.applies_to_invoice_id AS applies_to,
                i.entry_id, i.is_void
           FROM invoices i JOIN customers c ON c.customer_id = i.customer_id AND c.org_id = i.org_id
          WHERE i.org_id = ? AND (?::integer IS NULL OR i.invoice_id = ?::integer)
          ORDER BY i.invoice_date DESC, i.invoice_id DESC LIMIT 500`,
    [orgId, id ?? null, id ?? null],
  )
  return rows.map((r) => ({
    [`${kind}_id`]: Number(r.id),
    kind: String(r.kind),
    number: String(r.number),
    date: String(r.date),
    due_date: r.due_date ?? null,
    currency: String(r.currency),
    total: toDb(money(r.total), 2)!,
    open: toDb(money(r.open), 2)!,
    [`${party}_id`]: Number(r.party_id),
    [`${party}_name`]: String(r.party_name),
    applies_to: r.applies_to === null ? null : Number(r.applies_to),
    entry_id: Number(r.entry_id),
    is_void: flag(r.is_void),
  }))
}

// ── payments ──────────────────────────────────────────────────────────────

export const PaymentBody = z
  .object({
    direction: z.enum(['out', 'in']),
    vendor_id: z.number().int().positive().optional(),
    customer_id: z.number().int().positive().optional(),
    bank_account_id: z.number().int().positive(),
    payment_date: date,
    amount,
    reference: z.string().trim().min(1).max(60).nullable().optional(),
    memo: z.string().max(500).nullable().optional(),
    override_reason: z.string().trim().min(1).max(500).optional(),
    /** What it settles; what is left is a prepayment (or a customer's deposit). */
    allocations: z
      .array(
        z
          .object({
            bill_id: z.number().int().positive().optional(),
            invoice_id: z.number().int().positive().optional(),
            amount,
          })
          .strict(),
      )
      .max(500)
      .optional(),
  })
  .strict()
  .refine((p) => (p.vendor_id === undefined) !== (p.customer_id === undefined), { message: 'a vendor or a customer, one of them' })

/**
 * Record a payment made or received at the bank, post it, and allocate it.
 * Out to a vendor debits payable; in from a customer credits receivable;
 * the refunds go the other way. The bank's account takes the other side.
 */
export async function recordPayment(conn: Conn, orgId: number, userId: number, p: z.infer<typeof PaymentBody>): Promise<number> {
  const total = cents(p.amount, 'amount')
  if (total.isZero()) throw new BooksError('amount: a payment of more than zero')
  const [bank] = await rowsOf(conn, `SELECT gl_account_id, currency, account_name FROM bank_accounts WHERE bank_account_id = ? AND org_id = ?`, [
    p.bank_account_id,
    orgId,
  ])
  if (!bank) throw new BooksError('The bank account is not in these books.')
  const control = await controlAccount(conn, orgId, p.vendor_id !== undefined ? 'payable' : 'receivable')
  const currency = String(bank.currency)
  const amountText = toDb(total, 2)!
  const ref = `Payment ${p.direction} ${p.reference ?? ''}`.trim()
  // Out: the bank is credited; in: debited. The control account takes the other side.
  const bankLine: LineInput = { accountId: Number(bank.gl_account_id), currency, memo: ref, ...(p.direction === 'out' ? { credit: amountText } : { debit: amountText }) }
  const partyLine: LineInput = { accountId: control, currency, memo: ref, ...(p.direction === 'out' ? { debit: amountText } : { credit: amountText }) }
  const entryId = await postEntry(conn, orgId, { postingDate: p.payment_date, memo: (p.memo ?? ref).slice(0, 500), lines: [partyLine, bankLine] })
  const [r] = await conn.query(
    `INSERT INTO payments (org_id, direction, vendor_id, customer_id, bank_account_id, payment_date, amount, currency, reference, entry_id, memo, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, p.direction, p.vendor_id ?? null, p.customer_id ?? null, p.bank_account_id, p.payment_date, amountText, currency,
      p.reference ?? null, entryId, p.memo ?? null, userId],
  )
  const paymentId = Number((r as any).insertId)
  for (const [i, a] of (p.allocations ?? []).entries()) await allocate(conn, orgId, paymentId, a, `allocation ${i + 1}`)
  return paymentId
}

/** Allocate part of a payment to a bill or invoice (the database refuses an over-allocation). */
export async function allocate(conn: Conn, orgId: number, paymentId: number, a: { bill_id?: number; invoice_id?: number; amount: unknown }, what = 'allocation') {
  if ((a.bill_id === undefined) === (a.invoice_id === undefined)) throw new BooksError(`${what}: a bill or an invoice, one of them`)
  const amt = cents(a.amount, `${what} amount`)
  if (amt.isZero()) throw new BooksError(`${what}: an amount of more than zero`)
  await conn.query(`INSERT INTO payment_allocations (org_id, payment_id, bill_id, invoice_id, amount) VALUES (?, ?, ?, ?, ?)`, [
    orgId, paymentId, a.bill_id ?? null, a.invoice_id ?? null, toDb(amt, 2),
  ])
}

export async function listPayments(conn: Conn, orgId: number, id?: number) {
  const rows = await rowsOf(
    conn,
    `SELECT p.payment_id, p.direction, p.vendor_id, p.customer_id, p.bank_account_id, p.payment_date::text AS payment_date, p.amount, p.currency,
            p.reference, p.entry_id,
            coalesce((SELECT sum(a.amount) FROM payment_allocations a WHERE a.payment_id = p.payment_id), 0) AS allocated
       FROM payments p WHERE p.org_id = ? AND (?::integer IS NULL OR p.payment_id = ?::integer)
      ORDER BY p.payment_date DESC, p.payment_id DESC LIMIT 500`,
    [orgId, id ?? null, id ?? null],
  )
  return rows.map((r) => {
    const amt = money(r.amount)!
    const allocated = money(r.allocated)!
    return {
      payment_id: Number(r.payment_id),
      direction: String(r.direction),
      vendor_id: r.vendor_id === null ? null : Number(r.vendor_id),
      customer_id: r.customer_id === null ? null : Number(r.customer_id),
      bank_account_id: Number(r.bank_account_id),
      payment_date: String(r.payment_date),
      amount: toDb(amt, 2)!,
      currency: String(r.currency),
      reference: r.reference ?? null,
      entry_id: Number(r.entry_id),
      allocated: toDb(allocated, 2)!,
      /** Not yet allocated: a prepayment or a deposit. */
      unallocated: toDb(amt.minus(allocated), 2)!,
    }
  })
}

// ── bank accounts ─────────────────────────────────────────────────────────

export const BankAccountBody = z
  .object({
    account_name: z.string().trim().min(1).max(120),
    /** The books' asset account it is, such as 1000 Cash at bank. */
    gl_account_id: z.number().int().positive(),
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  })
  .strict()

export async function listBankAccounts(conn: Conn, orgId: number, id?: number) {
  const rows = await rowsOf(
    conn,
    `SELECT b.bank_account_id, b.account_name, b.gl_account_id, a.account_number, b.currency, b.bank_id, b.account_last4, b.is_active
       FROM bank_accounts b JOIN gl_accounts a ON a.account_id = b.gl_account_id AND a.org_id = b.org_id
      WHERE b.org_id = ? AND (?::integer IS NULL OR b.bank_account_id = ?::integer) ORDER BY b.account_name`,
    [orgId, id ?? null, id ?? null],
  )
  return rows.map((r) => ({
    bank_account_id: Number(r.bank_account_id),
    account_name: String(r.account_name),
    gl_account_id: Number(r.gl_account_id),
    account_number: String(r.account_number),
    currency: String(r.currency),
    bank_id: r.bank_id ?? null,
    account_last4: r.account_last4 ?? null,
    is_active: flag(r.is_active),
  }))
}

export async function addBankAccount(conn: Conn, orgId: number, b: z.infer<typeof BankAccountBody>) {
  const [gl] = await rowsOf(conn, `SELECT account_type FROM gl_accounts WHERE account_id = ? AND org_id = ?`, [b.gl_account_id, orgId])
  if (!gl) throw new BooksError('The account is not in these books.')
  if (gl.account_type !== 'asset') throw new BooksError('A bank account is an asset account (such as 1000 Cash at bank).')
  const [r] = await conn.query(`INSERT INTO bank_accounts (org_id, account_name, gl_account_id, currency) VALUES (?, ?, ?, ?)`, [
    orgId, b.account_name, b.gl_account_id, b.currency ?? (await orgCurrency(conn, orgId)),
  ])
  return (await listBankAccounts(conn, orgId, Number((r as any).insertId)))[0]
}
