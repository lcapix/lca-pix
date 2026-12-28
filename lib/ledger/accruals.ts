// A cost set aside for a bill that is late (T9; an accrual). At a month end
// the cost goes to its account against accrued liabilities, and the exact
// reversal is posted on the first day of the next month, so the late bill,
// entered as it arrives, leaves only the difference in the month it comes.
// Both entries post together: nothing has to be remembered. The entry is an
// estimate of money only; it carries no quantity and no kg CO2e, so a
// product's cost and carbon, which are built from the bills and their
// periods, never move because of it.
//
// No table of its own: the entry's lines name it (source_line_key), and the
// journal keeps the rest.

import { z } from 'zod'
import { money, toDb } from '@/lib/exact-money'
import { BooksError, cents, fiscalYearOf, openFiscalYear, postEntry, reverseEntry, type Conn } from './books'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD')

export const AccrualBody = z
  .object({
    /** The month's last day. */
    month_end: date,
    vendor_id: z.number().int().positive(),
    account_id: z.number().int().positive(),
    cost_center_id: z.number().int().positive().nullable().optional(),
    amount: z.union([z.string().regex(/^\d+(\.\d+)?$/, 'an amount such as 120.40'), z.number().positive()]),
    /** How the amount was arrived at: kept in the books with the entry. */
    basis: z.string().trim().min(1).max(200),
    override_reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict()

const KEY = 'set aside'
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)
export const isMonthEnd = (d: string) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d) && nextDay(d).endsWith('-01')
const monthWords = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })

async function accruedAccount(conn: Conn, orgId: number): Promise<number> {
  const [a] = await rowsOf(
    conn,
    `SELECT account_id FROM gl_accounts WHERE org_id = ? AND account_type = 'liability' AND is_active
        AND (account_number = '2100' OR gaap_element = 'AccruedLiabilitiesCurrent') ORDER BY (account_number = '2100') DESC, account_number LIMIT 1`,
    [orgId],
  )
  if (!a) throw new BooksError('These books have no accrued liabilities account (2100): add one under Settings, Chart of accounts.')
  return Number(a.account_id)
}

/** Set a cost aside at a month end and turn it back on the next day. Returns the entry and its reversal. */
export async function setAside(conn: Conn, orgId: number, b: z.infer<typeof AccrualBody>): Promise<{ entry_id: number; reversal_id: number }> {
  if (!isMonthEnd(b.month_end)) throw new BooksError('Choose the last day of a month: a cost is set aside at a month end.')
  const amount = cents(b.amount, 'amount')
  if (amount.isZero()) throw new BooksError('amount: more than zero')
  const [vendor] = await rowsOf(conn, `SELECT vendor_name FROM vendors WHERE vendor_id = ? AND org_id = ?`, [b.vendor_id, orgId])
  if (!vendor) throw new BooksError('The vendor is not in these books.')
  const [account] = await rowsOf(conn, `SELECT account_type FROM gl_accounts WHERE account_id = ? AND org_id = ?`, [b.account_id, orgId])
  if (!account) throw new BooksError('The account is not in these books.')
  if (!['expense', 'asset'].includes(String(account.account_type))) throw new BooksError('Choose the cost account the bill will go to.')
  const key = `${KEY} ${b.month_end} vendor ${b.vendor_id}`
  const already = (await listSetAside(conn, orgId, b.month_end)).find((x) => x.vendor_id === b.vendor_id)
  if (already) throw new BooksError(`${vendor.vendor_name} already has ${already.amount} set aside for ${monthWords(b.month_end)}: take that back first.`)
  const back = nextDay(b.month_end)
  await openFiscalYear(conn, orgId, await fiscalYearOf(conn, orgId, new Date(`${b.month_end}T12:00:00Z`)))
  await openFiscalYear(conn, orgId, await fiscalYearOf(conn, orgId, new Date(`${back}T12:00:00Z`)))
  const text = toDb(amount, 2)!
  const memo = `Set aside for ${vendor.vendor_name}'s late bill, ${monthWords(b.month_end)}: ${b.basis}`.slice(0, 500)
  const entryId = await postEntry(conn, orgId, {
    postingDate: b.month_end,
    memo,
    lines: [
      { accountId: b.account_id, costCenterId: b.cost_center_id ?? null, debit: text, memo: b.basis, sourceLineKey: key },
      { accountId: await accruedAccount(conn, orgId), credit: text, memo: b.basis, sourceLineKey: key },
    ],
  })
  const reversalId = await reverseEntry(conn, orgId, entryId, back, `Turned back: ${memo}`.slice(0, 500))
  return { entry_id: entryId, reversal_id: reversalId! }
}

export interface SetAside {
  entry_id: number
  month_end: string
  turned_back_on: string
  vendor_id: number
  vendor_name: string
  account_id: number
  account: string
  amount: string
  currency: string
  basis: string | null
}

/** What is set aside at a month end (every month end without one), less what was taken back. */
export async function listSetAside(conn: Conn, orgId: number, monthEnd?: string): Promise<SetAside[]> {
  const rows = await rowsOf(
    conn,
    `SELECT e.entry_id, e.posting_date::text AS month_end, r.posting_date::text AS back, v.vendor_id, v.vendor_name, a.account_id, a.account_number, a.account_name,
            l.debit::text AS amount, trim(l.currency) AS currency, l.memo
       FROM journal_entries e
       JOIN journal_lines l ON l.entry_id = e.entry_id AND l.org_id = e.org_id AND l.debit > 0 AND l.source_line_key COLLATE "C" LIKE '${KEY} %'
       JOIN journal_entries r ON r.reverses_entry_id = e.entry_id AND r.org_id = e.org_id
       JOIN vendors v ON v.org_id = e.org_id AND v.vendor_id = split_part(l.source_line_key COLLATE "C", ' ', 5)::integer
       JOIN gl_accounts a ON a.account_id = l.account_id AND a.org_id = l.org_id
      WHERE e.org_id = ? AND (?::date IS NULL OR e.posting_date = ?::date)
        AND NOT EXISTS (SELECT 1 FROM journal_lines t WHERE t.org_id = e.org_id AND t.source_line_key = 'taken back ' || e.entry_id)
      ORDER BY e.posting_date DESC, v.vendor_name`,
    [orgId, monthEnd ?? null, monthEnd ?? null],
  )
  return rows.map((r) => ({
    entry_id: Number(r.entry_id), month_end: String(r.month_end), turned_back_on: String(r.back), vendor_id: Number(r.vendor_id), vendor_name: String(r.vendor_name),
    account_id: Number(r.account_id), account: `${r.account_number} ${r.account_name}`, amount: toDb(money(String(r.amount)), 2)!, currency: String(r.currency), basis: r.memo ?? null,
  }))
}

/**
 * Take a cost set aside back (the bill came before the close, or the amount was wrong): the opposite entry on the same
 * month end, turned back on the same next day. The journal keeps all four. Null when it is not in these books.
 */
export async function takeBack(conn: Conn, orgId: number, entryId: number): Promise<{ entry_id: number } | null> {
  const found = (await listSetAside(conn, orgId)).find((x) => x.entry_id === entryId)
  if (!found) return null
  const lines = await rowsOf(conn, `SELECT account_id, cost_center_id, debit::text AS debit, credit::text AS credit, trim(currency) AS currency FROM journal_lines WHERE org_id = ? AND entry_id = ? ORDER BY line_id`, [orgId, entryId])
  const id = await postEntry(conn, orgId, {
    postingDate: found.month_end,
    memo: `Taken back: set aside for ${found.vendor_name}, ${monthWords(found.month_end)}`.slice(0, 500),
    lines: lines.map((l) => ({ accountId: Number(l.account_id), costCenterId: l.cost_center_id === null ? null : Number(l.cost_center_id), debit: String(l.credit), credit: String(l.debit), currency: String(l.currency), sourceLineKey: `taken back ${entryId}` })),
  })
  await reverseEntry(conn, orgId, id, found.turned_back_on, `Turned back: taken back, ${found.vendor_name}`.slice(0, 500))
  return { entry_id: id }
}

export interface MissingBill {
  vendor_id: number
  vendor_name: string
  last_date: string
  last_total: string
  currency: string
  account_id: number | null
}

/**
 * Bills that may be late: a vendor who billed in the month before and has no bill dated in this month, nor one whose
 * service period reaches into it. A question for the person, never an entry by itself.
 */
export async function maybeLate(conn: Conn, orgId: number, monthEnd: string): Promise<MissingBill[]> {
  const rows = await rowsOf(
    conn,
    `SELECT DISTINCT ON (v.vendor_name, v.vendor_id) v.vendor_id, v.vendor_name, b.bill_date::text AS last_date, b.total::text AS total, trim(b.currency) AS currency,
            (SELECT l.account_id FROM bill_lines l WHERE l.org_id = b.org_id AND l.bill_id = b.bill_id ORDER BY l.amount DESC, l.line_no LIMIT 1) AS account_id
       FROM bills b JOIN vendors v ON v.vendor_id = b.vendor_id AND v.org_id = b.org_id
      WHERE b.org_id = ? AND NOT b.is_void AND b.kind = 'bill'
        AND b.bill_date >= date_trunc('month', ?::date) - interval '1 month' AND b.bill_date < date_trunc('month', ?::date)
        AND NOT EXISTS (
          SELECT 1 FROM bills n WHERE n.org_id = b.org_id AND n.vendor_id = b.vendor_id AND NOT n.is_void AND n.kind = 'bill'
             AND (n.bill_date BETWEEN date_trunc('month', ?::date) AND ?::date
                  OR (n.service_end IS NOT NULL AND n.service_start <= ?::date AND n.service_end >= date_trunc('month', ?::date))))
      ORDER BY v.vendor_name, v.vendor_id, b.bill_date DESC, b.bill_id DESC`,
    [orgId, monthEnd, monthEnd, monthEnd, monthEnd, monthEnd, monthEnd],
  )
  return rows.map((r) => ({
    vendor_id: Number(r.vendor_id), vendor_name: String(r.vendor_name), last_date: String(r.last_date), last_total: toDb(money(String(r.total)), 2)!, currency: String(r.currency),
    account_id: r.account_id === null ? null : Number(r.account_id),
  }))
}
