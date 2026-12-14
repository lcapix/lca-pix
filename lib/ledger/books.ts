// The books (V2 Phase 2c): the ledger core on migrate-202. Every call runs
// in one transaction acting for one organisation (withOrg: row-level security
// reads app.org_id) and one person (app.user_id, which the posting trigger
// records). Every query also names the organisation itself: row-level
// security is the second wall, and a superuser connection (local development,
// the test suites) skips it. The rules live in Postgres, so this module
// cannot break them: it shapes requests, keeps money exact (lib/exact-money)
// and turns the database's refusals into sentences.

import type { PoolConnection } from '@/lib/db'
import { money, sum, toDb, type Money } from '@/lib/exact-money'
import { withOrg } from '@/lib/org'
import { STARTING_CHART } from './starting-chart'

export type Conn = PoolConnection

/**
 * Run `fn` as `userId` in `orgId`'s books. `overrideReason` is the reason the
 * organisation's named role gives for posting into a closed period; the
 * database logs it with the entry.
 */
export async function withBooks<T>(
  userId: number,
  orgId: number,
  fn: (conn: Conn) => Promise<T>,
  opts: { overrideReason?: string } = {},
): Promise<T> {
  return withOrg(orgId, async (conn) => {
    await conn.query(`SELECT set_config('app.user_id', ?, true)`, [String(userId)])
    if (opts.overrideReason) await conn.query(`SELECT set_config('app.override_reason', ?, true)`, [opts.overrideReason])
    return fn(conn)
  })
}

/** A boolean as the db layer answers it (true, or 1 under the MySQL-shaped runner). */
const flag = (v: unknown) => v === true || Number(v) === 1

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}

/** True when the organisation's books are set up (it has a chart). */
export async function hasChart(conn: Conn, orgId: number): Promise<boolean> {
  return (await rowsOf(conn, `SELECT 1 AS ok FROM gl_accounts WHERE org_id = ? LIMIT 1`, [orgId])).length > 0
}

/** Counts that say whether the books are set up and in use. */
export async function booksStatus(conn: Conn, orgId: number) {
  const [c] = await rowsOf(
    conn,
    `SELECT (SELECT COUNT(*)::int FROM gl_accounts WHERE org_id = ?) AS accounts,
            (SELECT COUNT(*)::int FROM fiscal_periods WHERE org_id = ?) AS periods,
            (SELECT COUNT(*)::int FROM fiscal_periods WHERE org_id = ? AND NOT is_closed) AS open_periods,
            (SELECT COUNT(*)::int FROM journal_entries WHERE org_id = ?) AS entries`,
    [orgId, orgId, orgId, orgId],
  )
  return { set_up: c.accounts > 0, accounts: c.accounts, periods: c.periods, open_periods: c.open_periods, entries: c.entries }
}

const ACCOUNT_COLUMNS = `account_id, account_number, account_name, account_type, normal_balance, gaap_element, form_1125a_line, cost_category, cash_flow_class, is_active`

/** The chart of accounts in number order (or one account, by id). */
export async function listAccounts(conn: Conn, orgId: number, accountId?: number) {
  const rows = await rowsOf(
    conn,
    `SELECT ${ACCOUNT_COLUMNS} FROM gl_accounts
      WHERE org_id = ? AND (?::integer IS NULL OR account_id = ?::integer)
      ORDER BY account_number COLLATE "C"`,
    [orgId, accountId ?? null, accountId ?? null],
  )
  return rows.map((r) => ({
    ...r,
    account_id: Number(r.account_id),
    form_1125a_line: r.form_1125a_line === null ? null : Number(r.form_1125a_line),
    is_active: flag(r.is_active),
  }))
}

/** Create the starting chart, unless the organisation has accounts already. Returns how many were added. */
export async function seedChart(conn: Conn, orgId: number): Promise<number> {
  if (await hasChart(conn, orgId)) return 0
  for (const acc of STARTING_CHART) {
    await conn.query(
      `INSERT INTO gl_accounts (org_id, account_number, account_name, account_type, normal_balance, gaap_element, form_1125a_line, cost_category, cash_flow_class)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [orgId, acc.number, acc.name, acc.type, acc.normal, acc.gaap, acc.form1125a ?? null, acc.category ?? null, acc.cashFlow ?? null],
    )
  }
  return STARTING_CHART.length
}

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()

/**
 * The twelve monthly periods of the fiscal year that starts in `startMonth`
 * of `year` (org_settings.fiscal_year_start_month). Months, as ERPNext's
 * accounting periods and a monthly utility bill both run.
 */
export function fiscalYearMonths(year: number, startMonth: number): Array<{ starts_on: string; ends_on: string }> {
  return Array.from({ length: 12 }, (_, i) => {
    const m0 = startMonth - 1 + i
    const y = year + Math.floor(m0 / 12)
    const m = (m0 % 12) + 1
    return { starts_on: iso(y, m, 1), ends_on: iso(y, m, lastDay(y, m)) }
  })
}

/** The fiscal year (named by the calendar year it starts in) that holds `date`. */
export async function fiscalYearOf(conn: Conn, orgId: number, date: Date): Promise<number> {
  const [settings] = await rowsOf(conn, `SELECT fiscal_year_start_month FROM org_settings WHERE org_id = ?`, [orgId])
  const start = Number(settings?.fiscal_year_start_month ?? 1)
  const y = date.getUTCFullYear()
  return date.getUTCMonth() + 1 >= start ? y : y - 1
}

export interface Period {
  period_id: number
  starts_on: string
  ends_on: string
  is_closed: boolean
  /** When it was last closed, and by whom: kept when it is reopened (the books' history has every close and reopen). */
  closed_at: string | null
  closed_by: number | null
}

/** The organisation's periods, oldest first (or one, by id). */
export async function listPeriods(conn: Conn, orgId: number, periodId?: number): Promise<Period[]> {
  const rows = await rowsOf(
    conn,
    `SELECT period_id, starts_on::text AS starts_on, ends_on::text AS ends_on, is_closed, closed_at, closed_by
       FROM fiscal_periods WHERE org_id = ? AND (?::integer IS NULL OR period_id = ?::integer) ORDER BY starts_on`,
    [orgId, periodId ?? null, periodId ?? null],
  )
  return rows.map((r) => ({ ...r, period_id: Number(r.period_id), is_closed: flag(r.is_closed), closed_by: r.closed_by === null ? null : Number(r.closed_by) }))
}

/** Open the fiscal year's monthly periods that do not exist yet. Returns how many were added. */
export async function openFiscalYear(conn: Conn, orgId: number, year: number): Promise<number> {
  const [settings] = await rowsOf(conn, `SELECT fiscal_year_start_month FROM org_settings WHERE org_id = ?`, [orgId])
  const start = Number(settings?.fiscal_year_start_month ?? 1)
  let added = 0
  for (const p of fiscalYearMonths(year, start)) {
    // Not ON CONFLICT: the overlap trigger runs before a conflict is seen, so
    // a month that exists is skipped here instead.
    const [r] = await conn.query(
      `INSERT INTO fiscal_periods (org_id, starts_on, ends_on)
       SELECT ?, ?::date, ?::date WHERE NOT EXISTS (SELECT 1 FROM fiscal_periods WHERE org_id = ? AND starts_on = ?::date)`,
      [orgId, p.starts_on, p.ends_on, orgId, p.starts_on],
    )
    added += Number((r as any).affectedRows ?? 0)
  }
  return added
}

export interface LineInput {
  accountId: number
  /** The cost centre (its facility comes with it); none: the organisation's default (migrate-203). */
  costCenterId?: number | null
  /** The job the line is for (work in process; migrate-209). */
  jobId?: number | null
  /** The initiative (an improvement or capital project) the line is for (migrate-214). */
  initiativeId?: number | null
  debit?: string | number
  credit?: string | number
  currency?: string
  quantity?: number | null
  unit?: string | null
  kgCo2e?: number | null
  memo?: string | null
  sourceLineKey?: string | null
}

export interface EntryInput {
  postingDate: string
  memo?: string | null
  documentId?: number | null
  isOpening?: boolean
  /** A year-end closing entry (migrate-218). The generic entry route never sets this. */
  isClosing?: boolean
  lines: LineInput[]
}

/** A request the books refuse, in words a person can act on. */
export class BooksError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BooksError'
  }
}

/** Cents exactly: 12.5 and '12.50' are $12.50; 0.005 is refused, never rounded. */
export function cents(v: unknown, what: string): Money {
  let m: Money | null
  try {
    m = money(v ?? 0)
  } catch {
    throw new BooksError(`${what}: not an amount`)
  }
  if (m === null) return money(0)!
  if (m.isNegative()) throw new BooksError(`${what}: a debit or credit is never negative`)
  if (m.decimalPlaces() > 2) throw new BooksError(`${what}: an amount in the books keeps cents (${m.toString()} has more places)`)
  // Every money column in the books is numeric(18,2); past it Postgres refuses the write and the route answered 500.
  if (m.greaterThan(BOOKS_AMOUNT_MAX)) throw new BooksError(`${what}: an amount in the books is at most ${BOOKS_AMOUNT_MAX}`)
  return m
}

/** The largest amount a numeric(18,2) column holds: sixteen digits and the cents. */
export const BOOKS_AMOUNT_MAX = '9999999999999999.99'

/** The organisation's books currency (org_settings.currency); what a document or entry takes when it names none. */
export async function orgCurrency(conn: Conn, orgId: number): Promise<string> {
  const [s] = await rowsOf(conn, `SELECT currency FROM org_settings WHERE org_id = ?`, [orgId])
  return String(s?.currency ?? 'USD').trim().toUpperCase()
}

/**
 * Post one balanced entry; returns its id. The database dates it into its
 * period, refuses a closed one (unless the named role gives a reason), and
 * checks the balance when the transaction commits.
 */
export async function postEntry(conn: Conn, orgId: number, input: EntryInput): Promise<number> {
  if (!input.lines.length) throw new BooksError('An entry needs at least two lines.')
  // A line that names no currency is in the books' own (not always USD).
  const home = input.lines.some((l) => !l.currency) ? await orgCurrency(conn, orgId) : 'USD'
  const lines = input.lines.map((l, i) => ({ ...l, currency: l.currency ?? home, debit: cents(l.debit, `line ${i + 1} debit`), credit: cents(l.credit, `line ${i + 1} credit`) }))
  // Checked here too, so the person hears which currency is off before the database refuses at commit.
  for (const cur of new Set(lines.map((l) => (l.currency ?? 'USD').toUpperCase()))) {
    const of = lines.filter((l) => (l.currency ?? 'USD').toUpperCase() === cur)
    const d = sum(of.map((l) => l.debit))!
    const c = sum(of.map((l) => l.credit))!
    if (!d.equals(c)) throw new BooksError(`The entry does not balance in ${cur}: debits ${toDb(d, 2)}, credits ${toDb(c, 2)}.`)
  }
  const [r] = await conn.query(
    `INSERT INTO journal_entries (org_id, posting_date, period_id, memo, document_id, is_opening, is_closing)
     VALUES (?, ?, 0, ?, ?, ?, ?)`,
    [orgId, input.postingDate, input.memo ?? null, input.documentId ?? null, !!input.isOpening, !!input.isClosing],
  )
  const entryId = Number((r as any).insertId)
  for (const l of lines) {
    await conn.query(
      `INSERT INTO journal_lines (entry_id, org_id, account_id, cost_center_id, job_id, initiative_id, debit, credit, currency, quantity, unit, kg_co2e, memo, source_line_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entryId, orgId, l.accountId, l.costCenterId ?? null, l.jobId ?? null, l.initiativeId ?? null, toDb(l.debit, 2), toDb(l.credit, 2), (l.currency ?? 'USD').toUpperCase(),
        l.quantity ?? null, l.quantity == null ? null : l.unit ?? null, l.kgCo2e ?? null, l.memo ?? null, l.sourceLineKey ?? null,
      ],
    )
  }
  return entryId
}

/**
 * Reverse a posted entry: a new entry with every line's debit and credit
 * swapped (quantities and carbon negated), dated `postingDate`; the original
 * and its lines are marked cancelled, which frees their source lines for a
 * corrected posting. Returns the reversal's id.
 */
export async function reverseEntry(
  conn: Conn,
  orgId: number,
  entryId: number,
  postingDate: string,
  memo?: string,
  opts: { closing?: boolean } = {},
): Promise<number | null> {
  const [entry] = await rowsOf(conn, `SELECT entry_id, is_cancelled, reverses_entry_id, is_closing, memo FROM journal_entries WHERE entry_id = ? AND org_id = ?`, [
    entryId,
    orgId,
  ])
  if (!entry) return null
  if (flag(entry.is_cancelled)) throw new BooksError('This entry is already reversed.')
  if (entry.reverses_entry_id !== null) throw new BooksError('This entry is a reversal; post a new entry instead.')
  if (flag(entry.is_closing) && !opts.closing) throw new BooksError('This entry closed a year: reopen the year, which reverses it.')
  // Stock and the asset register stay equal to the ledger: their entries are answered by their own records.
  const [owned] = await rowsOf(
    conn,
    `SELECT 'stock' AS by FROM stock_moves WHERE org_id = ? AND entry_id = ?
     UNION ALL SELECT 'stock' FROM stock_revaluations WHERE org_id = ? AND entry_id = ?
     UNION ALL SELECT 'asset' FROM asset_depreciation WHERE org_id = ? AND entry_id = ?
     UNION ALL SELECT 'asset' FROM assets WHERE org_id = ? AND disposal_entry_id = ?
     UNION ALL SELECT 'job' FROM job_charges WHERE org_id = ? AND entry_id = ?
     UNION ALL SELECT 'job' FROM job_closings WHERE org_id = ? AND (entry_id = ? OR reopen_entry_id = ?) LIMIT 1`,
    [orgId, entryId, orgId, entryId, orgId, entryId, orgId, entryId, orgId, entryId, orgId, entryId, entryId],
  )
  if ((await rowsOf(conn, `SELECT 1 AS ok FROM opening_balances WHERE org_id = ? AND entry_id = ?`, [orgId, entryId])).length) {
    throw new BooksError('This is the opening: it is never reversed. Correct it with an adjusting entry after the cut-over.')
  }
  if (owned?.by === 'stock') throw new BooksError('A stock move posted this entry: record a return, a count or scrap instead, so the stock and the ledger stay equal.')
  if (owned?.by === 'asset') throw new BooksError('The asset register posted this entry (depreciation or a disposal): it is not reversed by hand, so the register and the ledger stay equal.')
  if (owned) throw new BooksError("Job costing posted this entry (hours charged, a job closed or reopened): it is not reversed by hand; reopen the job instead.")
  const lines = await rowsOf(
    conn,
    `SELECT account_id, cost_center_id, job_id, initiative_id, debit, credit, currency, quantity, unit, kg_co2e, memo FROM journal_lines WHERE entry_id = ? AND org_id = ? ORDER BY line_id`,
    [entryId, orgId],
  )
  const [r] = await conn.query(
    `INSERT INTO journal_entries (org_id, posting_date, period_id, memo, reverses_entry_id, is_closing)
     VALUES (?, ?, 0, ?, ?, ?)`,
    [orgId, postingDate, memo ?? `Reversal of entry ${entryId}${entry.memo ? `: ${entry.memo}` : ''}`.slice(0, 500), entryId, !!opts.closing],
  )
  const reversalId = Number((r as any).insertId)
  for (const l of lines) {
    await conn.query(
      `INSERT INTO journal_lines (entry_id, org_id, account_id, cost_center_id, job_id, initiative_id, debit, credit, currency, quantity, unit, kg_co2e, memo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        reversalId, orgId, l.account_id, l.cost_center_id, l.job_id, l.initiative_id, l.credit, l.debit, l.currency,
        l.quantity === null ? null : -Number(l.quantity), l.unit, l.kg_co2e === null ? null : -Number(l.kg_co2e), l.memo,
      ],
    )
  }
  await conn.query(`UPDATE journal_entries SET is_cancelled = true WHERE entry_id = ? AND org_id = ?`, [entryId, orgId])
  await conn.query(`UPDATE journal_lines SET is_cancelled = true WHERE entry_id = ? AND org_id = ?`, [entryId, orgId])
  return reversalId
}

export interface EntryView {
  entry_id: number
  posting_date: string
  memo: string | null
  document_id: number | null
  is_opening: boolean
  is_cancelled: boolean
  reverses_entry_id: number | null
  posted_by: number | null
  lines: Array<{
    line_id: number
    account_id: number
    account_number: string
    account_name: string
    facility_id: number
    cost_center_id: number
    cost_center_code: string
    job_id: number | null
    debit: string
    credit: string
    currency: string
    quantity: number | null
    unit: string | null
    kg_co2e: number | null
    memo: string | null
    source_line_key: string | null
    is_cancelled: boolean
  }>
}

/** Entries with their lines, newest first: between `from` and `to` (inclusive), or one by id. At most 500. */
export async function listEntries(conn: Conn, orgId: number, opts: { from?: string | null; to?: string | null; entryId?: number }): Promise<EntryView[]> {
  const entries = await rowsOf(
    conn,
    `SELECT entry_id, posting_date::text AS posting_date, memo, document_id, is_opening, is_cancelled, reverses_entry_id, posted_by
       FROM journal_entries
      WHERE org_id = ? AND (?::integer IS NULL OR entry_id = ?::integer)
        AND (?::date IS NULL OR posting_date >= ?::date)
        AND (?::date IS NULL OR posting_date <= ?::date)
      ORDER BY posting_date DESC, entry_id DESC
      LIMIT 500`,
    [orgId, opts.entryId ?? null, opts.entryId ?? null, opts.from ?? null, opts.from ?? null, opts.to ?? null, opts.to ?? null],
  )
  if (!entries.length) return []
  const lines = await rowsOf(
    conn,
    `SELECT l.entry_id, l.line_id, l.account_id, a.account_number, a.account_name, l.facility_id, l.cost_center_id,
            c.code AS cost_center_code, l.job_id, l.debit, l.credit, l.currency,
            l.quantity, l.unit, l.kg_co2e, l.memo, l.source_line_key, l.is_cancelled
       FROM journal_lines l JOIN gl_accounts a ON a.account_id = l.account_id
       JOIN cost_centers c ON c.cost_center_id = l.cost_center_id
      WHERE l.org_id = ? AND l.entry_id = ANY(?::integer[]) ORDER BY l.line_id`,
    [orgId, entries.map((e) => Number(e.entry_id))],
  )
  return entries.map((e) => ({
    entry_id: Number(e.entry_id),
    posting_date: String(e.posting_date),
    memo: e.memo ?? null,
    document_id: e.document_id === null ? null : Number(e.document_id),
    is_opening: flag(e.is_opening),
    is_cancelled: flag(e.is_cancelled),
    reverses_entry_id: e.reverses_entry_id === null ? null : Number(e.reverses_entry_id),
    posted_by: e.posted_by === null ? null : Number(e.posted_by),
    lines: lines
      .filter((l) => Number(l.entry_id) === Number(e.entry_id))
      .map((l) => ({
        line_id: Number(l.line_id),
        account_id: Number(l.account_id),
        account_number: String(l.account_number),
        account_name: String(l.account_name),
        facility_id: Number(l.facility_id),
        cost_center_id: Number(l.cost_center_id),
        cost_center_code: String(l.cost_center_code),
        job_id: l.job_id === null ? null : Number(l.job_id),
        debit: toDb(money(l.debit), 2)!,
        credit: toDb(money(l.credit), 2)!,
        currency: String(l.currency),
        quantity: l.quantity === null ? null : Number(l.quantity),
        unit: l.unit ?? null,
        kg_co2e: l.kg_co2e === null ? null : Number(l.kg_co2e),
        memo: l.memo ?? null,
        source_line_key: l.source_line_key ?? null,
        is_cancelled: flag(l.is_cancelled),
      })),
  }))
}

export interface TrialBalanceRow {
  account_id: number
  account_number: string
  account_name: string
  account_type: string
  currency: string
  debit: string
  credit: string
  /** Debit minus credit, exact. */
  balance: string
}

/** Every account's debits, credits and balance by currency, to `asOf` (inclusive) when given. */
export async function trialBalance(conn: Conn, orgId: number, asOf?: string): Promise<{ rows: TrialBalanceRow[]; nets: Record<string, string> }> {
  const rows = await rowsOf(
    conn,
    `SELECT a.account_id, a.account_number, a.account_name, a.account_type, l.currency,
            SUM(l.debit) AS debit, SUM(l.credit) AS credit, SUM(l.debit) - SUM(l.credit) AS balance
       FROM journal_lines l
       JOIN journal_entries e ON e.entry_id = l.entry_id
       JOIN gl_accounts a ON a.account_id = l.account_id
      WHERE l.org_id = ? AND (?::date IS NULL OR e.posting_date <= ?::date)
      GROUP BY a.account_id, a.account_number, a.account_name, a.account_type, l.currency
      ORDER BY a.account_number COLLATE "C", l.currency`,
    [orgId, asOf ?? null, asOf ?? null],
  )
  const nets: Record<string, string> = {}
  for (const cur of new Set(rows.map((r) => String(r.currency)))) {
    nets[cur] = toDb(sum(rows.filter((r) => r.currency === cur).map((r) => r.balance)), 2)!
  }
  return {
    rows: rows.map((r) => ({
      account_id: Number(r.account_id),
      account_number: String(r.account_number),
      account_name: String(r.account_name),
      account_type: String(r.account_type),
      currency: String(r.currency),
      debit: toDb(money(r.debit), 2)!,
      credit: toDb(money(r.credit), 2)!,
      balance: toDb(money(r.balance), 2)!,
    })),
    nets,
  }
}
