// The year-end close (V2 Phase 9b, migrate-218). One closing entry per
// currency, dated the fiscal year's last day, reverses each income and
// expense balance into retained earnings (3100, unless the books name
// another equity account). Closing lines carry no kg CO2e. The profit and
// loss leaves the entry out, so the year reads as it did. A closed year
// refuses every later posting until the owner reopens it, which posts the
// exact reversal.

import { money, toDb, type Money } from '@/lib/exact-money'
import { BooksError, fiscalYearMonths, openFiscalYear, postEntry, reverseEntry, type Conn } from './books'
import { balanceSheet } from './reports'
import { BOOKS_ONLY } from '@/lib/costing/list-rows'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const zero = () => money(0)!

export interface CloseLine {
  account_id: number
  account_number: string
  account_name: string
  debit: string
  credit: string
}

export interface CloseEntryPreview {
  currency: string
  net_income: string
  lines: CloseLine[]
}

export interface YearClosePreview {
  fiscal_year: number
  starts_on: string
  ends_on: string
  closed: boolean
  blockers: string[]
  warnings: string[]
  entries: CloseEntryPreview[]
}

async function bounds(conn: Conn, orgId: number, fiscalYear: number) {
  const [s] = await rowsOf(conn, `SELECT fiscal_year_start_month FROM org_settings WHERE org_id = ?`, [orgId])
  const start = Number(s?.fiscal_year_start_month ?? 1)
  const months = fiscalYearMonths(fiscalYear, start)
  return { start, months, starts_on: months[0].starts_on, ends_on: months[11].ends_on }
}

async function retainedEarnings(conn: Conn, orgId: number): Promise<{ account_id: number; account_number: string; account_name: string } | null> {
  const [named] = await rowsOf(
    conn,
    `SELECT a.account_id, a.account_number, a.account_name, a.account_type
       FROM org_settings s JOIN gl_accounts a ON a.account_id = s.retained_earnings_account_id AND a.org_id = s.org_id
      WHERE s.org_id = ?`,
    [orgId],
  )
  const [fallback] = named
    ? [named]
    : await rowsOf(
        conn,
        `SELECT account_id, account_number, account_name, account_type FROM gl_accounts WHERE org_id = ? AND account_number = '3100'`,
        [orgId],
      )
  if (!fallback || fallback.account_type !== 'equity') return null
  return { account_id: Number(fallback.account_id), account_number: String(fallback.account_number), account_name: String(fallback.account_name) }
}

/** Income and expense balances through the year end, per currency, skipping accounts that are already zero. */
async function nominal(conn: Conn, orgId: number, endsOn: string) {
  return rowsOf(
    conn,
    `SELECT a.account_id, a.account_number, a.account_name, l.currency, SUM(l.debit) AS debit, SUM(l.credit) AS credit
       FROM journal_lines l
       JOIN journal_entries e ON e.entry_id = l.entry_id AND e.org_id = l.org_id
       JOIN gl_accounts a ON a.account_id = l.account_id AND a.org_id = l.org_id
      WHERE l.org_id = ? AND e.posting_date <= ?::date AND a.account_type IN ('income', 'expense')
      GROUP BY a.account_id, a.account_number, a.account_name, l.currency
     HAVING SUM(l.debit) <> SUM(l.credit)
      ORDER BY l.currency, a.account_number COLLATE "C"`,
    [orgId, endsOn],
  )
}

function previewEntries(re: { account_id: number; account_number: string; account_name: string }, nominalRows: any[]): CloseEntryPreview[] {
  const by = new Map<string, any[]>()
  for (const r of nominalRows) {
    const list = by.get(String(r.currency)) ?? []
    list.push(r)
    by.set(String(r.currency), list)
  }
  return [...by].map(([currency, rows]) => {
    const lines: Array<CloseLine & { debitM: Money; creditM: Money }> = []
    for (const r of rows) {
      const bal = money(String(r.debit))!.minus(money(String(r.credit))!)
      const debitM = bal.isNegative() ? bal.negated() : zero()
      const creditM = bal.isNegative() ? zero() : bal
      lines.push({
        account_id: Number(r.account_id),
        account_number: String(r.account_number),
        account_name: String(r.account_name),
        debit: toDb(debitM, 2)!,
        credit: toDb(creditM, 2)!,
        debitM,
        creditM,
      })
    }
    const ni = rows.reduce((t: Money, r: { debit: string; credit: string }) => t.plus(money(String(r.credit))!.minus(money(String(r.debit))!)), zero())
    // A profit credits retained earnings. A loss debits it. The nominal lines above are the other side.
    const reDebit = ni.isNegative() ? ni.negated() : zero()
    const reCredit = ni.isNegative() ? zero() : ni
    if (!reDebit.isZero() || !reCredit.isZero()) {
      lines.push({
        account_id: re.account_id,
        account_number: re.account_number,
        account_name: re.account_name,
        debit: toDb(reDebit, 2)!,
        credit: toDb(reCredit, 2)!,
        debitM: reDebit,
        creditM: reCredit,
      })
    }
    return {
      currency,
      net_income: toDb(ni, 2)!,
      lines: lines.map(({ debitM: _d, creditM: _c, ...l }) => l),
    }
  })
}

async function activeCloses(conn: Conn, orgId: number, fiscalYear: number) {
  return rowsOf(
    conn,
    `SELECT c.year_close_id, c.currency, c.entry_id, c.starts_on::text AS starts_on, c.ends_on::text AS ends_on
       FROM year_closes c
      WHERE c.org_id = ? AND c.fiscal_year = ? AND c.kind = 'close'
        AND NOT EXISTS (SELECT 1 FROM year_closes r WHERE r.org_id = c.org_id AND r.reverses_close_id = c.year_close_id)
      ORDER BY c.currency`,
    [orgId, fiscalYear],
  )
}

/** What would be closed, what blocks it, and what only warns. */
export async function previewYearClose(conn: Conn, orgId: number, fiscalYear: number): Promise<YearClosePreview> {
  const { months, starts_on, ends_on } = await bounds(conn, orgId, fiscalYear)
  const periods = await rowsOf(conn, `SELECT starts_on::text AS starts_on, ends_on::text AS ends_on, is_closed FROM fiscal_periods WHERE org_id = ?`, [orgId])
  const blockers: string[] = []
  for (const m of months) {
    const p = periods.find((x) => x.starts_on === m.starts_on)
    if (!p) blockers.push(`No period covers ${m.starts_on} to ${m.ends_on}.`)
    else if (!(p.is_closed === true || Number(p.is_closed) === 1)) blockers.push(`${m.starts_on} to ${m.ends_on} is still open.`)
  }
  const earlier = await rowsOf(
    conn,
    `SELECT DISTINCT CASE WHEN EXTRACT(MONTH FROM e.posting_date)::int >= ? THEN EXTRACT(YEAR FROM e.posting_date)::int
                          ELSE EXTRACT(YEAR FROM e.posting_date)::int - 1 END AS fiscal_year
       FROM journal_entries e WHERE e.org_id = ? AND e.posting_date < ?::date`,
    [(await bounds(conn, orgId, fiscalYear)).start, orgId, starts_on],
  )
  for (const y of earlier.map((r) => Number(r.fiscal_year)).sort((a, b) => a - b)) {
    if (!(await activeCloses(conn, orgId, y)).length) blockers.push(`Close ${y} first.`)
  }
  const sheets = await balanceSheet(conn, orgId, ends_on)
  for (const s of sheets) {
    if (s.difference !== '0.00') blockers.push(`The trial balance does not balance in ${s.currency}.`)
  }
  const re = await retainedEarnings(conn, orgId)
  if (!re) blockers.push('These books have no retained earnings account (3100).')
  const nominalRows = await nominal(conn, orgId, ends_on)
  const entries = re ? previewEntries(re, nominalRows) : []

  const warnings: string[] = []
  const [bank] = await rowsOf(
    conn,
    `SELECT COUNT(*)::int AS n FROM bank_statement_lines s
      WHERE s.org_id = ? AND s.posted_on BETWEEN ?::date AND ?::date
        AND abs(s.amount) > coalesce((SELECT SUM(m.amount) FROM bank_matches m WHERE m.org_id = s.org_id AND m.statement_line_id = s.statement_line_id), 0)`,
    [orgId, starts_on, ends_on],
  )
  if (Number(bank?.n) > 0) warnings.push(`${bank.n} bank line${Number(bank.n) === 1 ? '' : 's'} in the year ${Number(bank.n) === 1 ? 'is' : 'are'} not fully matched.`)
  const [depr] = await rowsOf(
    conn,
    `SELECT COUNT(*)::int AS n FROM assets a
      WHERE a.org_id = ? AND a.status = 'in_service' AND a.placed_in_service <= ?::date AND ${BOOKS_ONLY('a')}
        AND NOT EXISTS (
          SELECT 1 FROM asset_depreciation d WHERE d.org_id = a.org_id AND d.asset_id = a.asset_id AND d.period_end >= ?::date
        )`,
    [orgId, ends_on, ends_on],
  )
  if (Number(depr?.n) > 0) warnings.push(`${depr.n} asset${Number(depr.n) === 1 ? '' : 's'} in service ${Number(depr.n) === 1 ? 'has' : 'have'} no depreciation through the year end.`)
  const [bills] = await rowsOf(
    conn,
    `SELECT COUNT(*)::int AS n FROM bills b
      WHERE b.org_id = ? AND NOT b.is_void AND b.meter_id IS NOT NULL AND b.service_start IS NULL
        AND b.bill_date BETWEEN ?::date AND ?::date`,
    [orgId, starts_on, ends_on],
  )
  if (Number(bills?.n) > 0) warnings.push(`${bills.n} utility bill${Number(bills.n) === 1 ? '' : 's'} in the year ${Number(bills.n) === 1 ? 'has' : 'have'} no service period.`)
  const [jobs] = await rowsOf(
    conn,
    `SELECT COUNT(*)::int AS n FROM jobs WHERE org_id = ? AND status = 'open' AND opened_on <= ?::date`,
    [orgId, ends_on],
  )
  if (Number(jobs?.n) > 0) warnings.push(`${jobs.n} job${Number(jobs.n) === 1 ? '' : 's'} still open.`)

  return {
    fiscal_year: fiscalYear,
    starts_on,
    ends_on,
    closed: (await activeCloses(conn, orgId, fiscalYear)).length > 0,
    blockers,
    warnings,
    entries,
  }
}

/** Close the year. Refused while a blocker remains, or when it is already closed. */
export async function closeYear(conn: Conn, orgId: number, fiscalYear: number): Promise<YearClosePreview & { entry_ids: number[] }> {
  const preview = await previewYearClose(conn, orgId, fiscalYear)
  if (preview.closed) throw new BooksError(`${fiscalYear} is already closed.`)
  if (preview.blockers.length) throw new BooksError(preview.blockers[0])
  const entryIds: number[] = []
  for (const entry of preview.entries) {
    const id = await postEntry(conn, orgId, {
      postingDate: preview.ends_on,
      memo: `Close ${fiscalYear} (${entry.currency})`,
      isClosing: true,
      lines: entry.lines.map((l) => ({ accountId: l.account_id, debit: l.debit, credit: l.credit, currency: entry.currency })),
    })
    entryIds.push(id)
    await conn.query(
      `INSERT INTO year_closes (org_id, fiscal_year, starts_on, ends_on, currency, entry_id, kind)
       VALUES (?, ?, ?::date, ?::date, ?, ?, 'close')`,
      [orgId, fiscalYear, preview.starts_on, preview.ends_on, entry.currency, id],
    )
  }
  if (!preview.entries.length) {
    const [s] = await rowsOf(conn, `SELECT currency FROM org_settings WHERE org_id = ?`, [orgId])
    await conn.query(
      `INSERT INTO year_closes (org_id, fiscal_year, starts_on, ends_on, currency, entry_id, kind)
       VALUES (?, ?, ?::date, ?::date, ?, NULL, 'close')`,
      [orgId, fiscalYear, preview.starts_on, preview.ends_on, String(s?.currency ?? 'USD')],
    )
  }
  await openFiscalYear(conn, orgId, fiscalYear + 1)
  return { ...preview, closed: true, entry_ids: entryIds }
}

/** The owner reopens a closed year: the exact reversal of each closing entry, with a reason. */
export async function reopenYear(conn: Conn, orgId: number, fiscalYear: number, reason: string): Promise<{ reversal_ids: number[] }> {
  const why = reason.trim()
  if (!why) throw new BooksError('Reopening a closed year needs a reason; it is kept in the books\' history.')
  const closes = await activeCloses(conn, orgId, fiscalYear)
  if (!closes.length) throw new BooksError(`${fiscalYear} is not closed.`)
  const reversalIds: number[] = []
  for (const c of closes) {
    let reversal: number | null = null
    if (c.entry_id !== null) {
      reversal = await reverseEntry(conn, orgId, Number(c.entry_id), String(c.ends_on), `Reopen ${fiscalYear} (${c.currency})`, { closing: true })
      if (reversal === null) throw new BooksError(`The closing entry for ${c.currency} is not in these books.`)
      reversalIds.push(reversal)
    }
    await conn.query(
      `INSERT INTO year_closes (org_id, fiscal_year, starts_on, ends_on, currency, entry_id, kind, reverses_close_id, reason)
       VALUES (?, ?, ?::date, ?::date, ?, ?, 'reopen', ?, ?)`,
      [orgId, fiscalYear, c.starts_on, c.ends_on, c.currency, reversal, c.year_close_id, why.slice(0, 500)],
    )
  }
  return { reversal_ids: reversalIds }
}
