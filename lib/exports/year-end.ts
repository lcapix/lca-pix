// The accountant's year-end set (V2 Phase 8): the fiscal year's books in the
// AICPA's Audit Data Standards (the General Ledger Standard of July 2015,
// with the Base Standard's flat-file rules: pipe-delimited UTF-8 text, a
// header record of the standard's field names, dates as CCYYMMDD, numbers
// with a period for the decimal point and a leading minus sign, no currency
// symbols or thousands separators), so an auditor's or accountant's tools
// read it as they read any system's:
//
//   GL_Detail_<from>_<to>        every journal line of the year
//   Trial_Balance_<from>_<to>    each account's balance at the year's start
//                                and end
//   Chart_Of_Accounts, Source_Listing, User_Listing,
//   Business_Unit_Listing, Segment01_Listing (cost centres),
//   Segment02_Listing (jobs)     the lists the detail refers to
//
// and beside them, outside the standard, the fixed-asset schedule (both
// books) and each vendor's totals for the year. The standard's profiling
// tests (line count, debit and credit totals, entries that do not balance,
// accounts missing from the trial balance, each account's roll-forward) are
// run and returned, so the export proves itself. A payroll line's words are
// hidden from a role that does not see wages, as everywhere (D8).
//
// Field names are the standard's, as its July 2015 tables list them (read
// from XBRL Japan's translation of the standard; the AICPA's own copy sits
// behind a sign-in). Fields V2 cannot give are named in the README, as the
// standard asks.

import { money, sum, toDb, type Money } from '@/lib/exact-money'
import { cashFlow } from '@/lib/ledger/cash-flow'
import { fiscalYearMonths, type Conn } from '@/lib/ledger/books'
import { booksSettings, seesWages, WAGE_DETAIL_HIDDEN } from '@/lib/ledger/settings'
import { assetDetail } from '@/lib/costing/assets'
import { BOOKS_ONLY } from '@/lib/costing/list-rows'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const zero = () => money(0)!

export const ADS_VERSION = 'AICPA Audit Data Standards, General Ledger Standard (July 2015), Base Standard flat-file format'

/** A TEXT field: no pipe (the delimiter), no line break, no leading or trailing space. */
const text = (v: unknown) => (v === null || v === undefined ? '' : String(v).replace(/\|/g, '/').replace(/[\r\n\t]+/g, ' ').trim())
const ccyymmdd = (d: string | null) => (d ? d.slice(0, 10).replace(/-/g, '') : '')
const pipe = (header: readonly string[], rows: unknown[][]) => [header.join('|'), ...rows.map((r) => r.map(text).join('|'))].join('\r\n') + '\r\n'
const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
const csv = (header: readonly string[], rows: unknown[][]) => [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'

export const GL_DETAIL_FIELDS = [
  'Journal_ID', 'Journal_ID_Line_Number', 'JE_Header_Description', 'JE_Line_Description', 'Source', 'Business_Unit_Code', 'Effective_Date',
  'Fiscal_Year', 'Period', 'GL_Account_Number', 'Amount', 'Amount_Credit_Debit_Indicator', 'Amount_Currency', 'Entered_By', 'Entered_Date',
  'Entered_Time', 'Reversal_Indicator', 'Reversal_Journal_ID', 'Segment01', 'Segment02',
] as const
export const TRIAL_BALANCE_FIELDS = ['GL_Account_Number', 'Business_Unit_Code', 'Balance_AsOf_Date', 'Fiscal_Year', 'Period', 'Amount_Beginning', 'Amount_Currency', 'Amount_Ending'] as const
export const CHART_FIELDS = ['GL_Account_Number', 'GL_Account_Name', 'Account_Type', 'Account_Subtype', 'FS_Caption', 'GL_Account_Description', 'Business_Unit_Code', 'Parent_GL_Account_Number'] as const
export const SOURCE_FIELDS = ['Source', 'Source_Description', 'ERP_Subledger_Module', 'System_Manual_Identifier'] as const
export const USER_FIELDS = ['User_ID', 'User_Active_Status', 'First_Name', 'Last_Name', 'Title', 'Department', 'Role_Responsibility'] as const

/** Where an entry came from: the standard's Source, its description, its subledger, and whether a person typed it (M) or V2 made it (S). */
export const SOURCES: Readonly<Record<string, [string, string, 'S' | 'M']>> = {
  OPENING: ['Opening balances brought in at the cut-over', 'Opening balances', 'S'],
  AP: ['Vendor bills and credit memos', 'Payables', 'S'],
  AR: ['Customer invoices and credit notes', 'Receivables', 'S'],
  PAY: ['Payments out and receipts in at the bank', 'Cash', 'S'],
  PAYROLL: ["Payroll journals from the plant's provider", 'Payroll', 'S'],
  STOCK: ['Stock receipts, issues, counts, scrap, returns and revaluations', 'Inventory', 'S'],
  ASSETS: ['Depreciation runs and disposals', 'Fixed assets', 'S'],
  JOBS: ['Hours charged to jobs; jobs closed and reopened', 'Job costing', 'S'],
  CARBON: ['Emission runs (kg CO2e only; no amounts)', 'Carbon', 'S'],
  CLOSE: ['Year-end closing entries into retained earnings', 'General ledger', 'S'],
  REVERSAL: ['Reversals of posted entries', 'General ledger', 'M'],
  MANUAL: ['Journal entries made by hand', 'General ledger', 'M'],
}

const SOURCE_SQL = `CASE
  WHEN e.reverses_entry_id IS NOT NULL THEN 'REVERSAL'
  WHEN e.is_closing THEN 'CLOSE'
  WHEN EXISTS (SELECT 1 FROM opening_balances x WHERE x.org_id = e.org_id AND x.entry_id = e.entry_id) THEN 'OPENING'
  WHEN EXISTS (SELECT 1 FROM bills x WHERE x.org_id = e.org_id AND (x.entry_id = e.entry_id OR x.void_entry_id = e.entry_id)) THEN 'AP'
  WHEN EXISTS (SELECT 1 FROM invoices x WHERE x.org_id = e.org_id AND (x.entry_id = e.entry_id OR x.void_entry_id = e.entry_id)) THEN 'AR'
  WHEN EXISTS (SELECT 1 FROM payments x WHERE x.org_id = e.org_id AND x.entry_id = e.entry_id) THEN 'PAY'
  WHEN EXISTS (SELECT 1 FROM payroll_runs x WHERE x.org_id = e.org_id AND x.entry_id = e.entry_id) THEN 'PAYROLL'
  WHEN EXISTS (SELECT 1 FROM stock_moves x WHERE x.org_id = e.org_id AND x.entry_id = e.entry_id)
    OR EXISTS (SELECT 1 FROM stock_revaluations x WHERE x.org_id = e.org_id AND x.entry_id = e.entry_id) THEN 'STOCK'
  WHEN EXISTS (SELECT 1 FROM asset_depreciation x WHERE x.org_id = e.org_id AND x.entry_id = e.entry_id)
    OR EXISTS (SELECT 1 FROM assets x WHERE x.org_id = e.org_id AND x.disposal_entry_id = e.entry_id) THEN 'ASSETS'
  WHEN EXISTS (SELECT 1 FROM job_charges x WHERE x.org_id = e.org_id AND x.entry_id = e.entry_id)
    OR EXISTS (SELECT 1 FROM job_closings x WHERE x.org_id = e.org_id AND (x.entry_id = e.entry_id OR x.reopen_entry_id = e.entry_id)) THEN 'JOBS'
  WHEN EXISTS (SELECT 1 FROM emission_runs x WHERE x.org_id = e.org_id AND x.entry_id = e.entry_id) THEN 'CARBON'
  ELSE 'MANUAL' END`

const ADS_TYPE: Record<string, string> = { asset: 'Asset', liability: 'Liability', equity: 'Equity', income: 'Revenue', expense: 'Expense' }

export async function yearEnd(conn: Conn, orgId: number, role: string, fiscalYear: number) {
  const settings = await booksSettings(conn, orgId)
  const months = fiscalYearMonths(fiscalYear, settings.fiscal_year_start_month)
  const from = months[0].starts_on
  const to = months[11].ends_on
  const tag = `${ccyymmdd(from)}_${ccyymmdd(to)}`
  const [org] = await rowsOf(conn, `SELECT org_name FROM organizations WHERE org_id = ?`, [orgId])
  const bu = `ORG${orgId}`
  const period = (d: string) => `M${months.findIndex((m) => d >= m.starts_on && d <= m.ends_on) + 1}`
  const wages = await seesWages(conn, orgId, role)

  const lines = await rowsOf(
    conn,
    `SELECT e.entry_id, e.posting_date::text AS posting_date, e.memo AS header, e.posted_by, to_char(e.posted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS entered_date,
            to_char(e.posted_at AT TIME ZONE 'UTC', 'HH24MI') AS entered_time, e.reverses_entry_id,
            (SELECT r.entry_id FROM journal_entries r WHERE r.org_id = e.org_id AND r.reverses_entry_id = e.entry_id) AS reversed_by,
            (SELECT 1 FROM payroll_runs p WHERE p.org_id = e.org_id AND p.entry_id = e.entry_id) AS payroll,
            ${SOURCE_SQL} AS source,
            l.line_id, l.debit, l.credit, l.currency, l.memo, a.account_number, cc.code AS centre, j.job_number
       FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.entry_id AND l.org_id = e.org_id
       JOIN gl_accounts a ON a.account_id = l.account_id AND a.org_id = l.org_id
       LEFT JOIN cost_centers cc ON cc.cost_center_id = l.cost_center_id AND cc.org_id = l.org_id
       LEFT JOIN jobs j ON j.job_id = l.job_id AND j.org_id = l.org_id
      WHERE e.org_id = ? AND e.posting_date BETWEEN ?::date AND ?::date AND (l.debit <> 0 OR l.credit <> 0)
      ORDER BY e.entry_id, l.line_id`,
    [orgId, from, to],
  )
  const lineNo = new Map<number, number>()
  const detail = lines.map((l) => {
    const n = (lineNo.get(Number(l.entry_id)) ?? 0) + 1
    lineNo.set(Number(l.entry_id), n)
    const debit = money(String(l.debit))!
    const amount = debit.greaterThan(0) ? debit : money(String(l.credit))!
    return {
      entry_id: Number(l.entry_id),
      account: String(l.account_number),
      currency: String(l.currency),
      signed: debit.greaterThan(0) ? amount : amount.negated(),
      source: String(l.source),
      row: [
        l.entry_id, n, l.header, l.payroll !== null && !wages && l.memo !== null ? WAGE_DETAIL_HIDDEN : l.memo, l.source, bu, ccyymmdd(l.posting_date), fiscalYear,
        period(String(l.posting_date)), l.account_number, toDb(amount, 2), debit.greaterThan(0) ? 'D' : 'C', l.currency, l.posted_by, ccyymmdd(l.entered_date), l.entered_time,
        l.reverses_entry_id !== null ? '2' : l.reversed_by !== null ? '1' : '', l.reversed_by ?? '', l.centre, l.job_number,
      ],
    }
  })

  // The trial balance at the year's start and end, by account and currency (debit positive, credit negative).
  const tbRows = await rowsOf(
    conn,
    `SELECT a.account_number, l.currency,
            coalesce(SUM(CASE WHEN e.posting_date < ?::date THEN l.debit - l.credit END), 0) AS beginning,
            coalesce(SUM(l.debit - l.credit), 0) AS ending
       FROM journal_lines l JOIN journal_entries e ON e.entry_id = l.entry_id AND e.org_id = l.org_id
       JOIN gl_accounts a ON a.account_id = l.account_id AND a.org_id = l.org_id
      WHERE l.org_id = ? AND e.posting_date <= ?::date
      GROUP BY a.account_number, l.currency ORDER BY a.account_number COLLATE "C", l.currency`,
    [from, orgId, to],
  )
  const tb = tbRows.map((r) => ({ account: String(r.account_number), currency: String(r.currency), beginning: money(String(r.beginning))!, ending: money(String(r.ending))! }))

  // The standard's profiling tests (section 1.5), each currency on its own:
  // V2 never translates, so dollars and euros are never added together.
  const currencies = [...new Set([...detail.map((d) => d.currency), ...tb.map((t) => t.currency)])].sort()
  const byCurrency = currencies.map((currency) => {
    const of = detail.filter((d) => d.currency === currency)
    return {
      currency,
      lines: of.length,
      debits: toDb(sum(of.filter((d) => d.signed.greaterThan(0)).map((d) => d.signed)) ?? zero(), 2)!,
      credits: toDb(sum(of.filter((d) => d.signed.isNegative()).map((d) => d.signed.negated())) ?? zero(), 2)!,
      trial_balance_accounts: tb.filter((t) => t.currency === currency).length,
      trial_balance_ending_total: toDb(sum(tb.filter((t) => t.currency === currency).map((t) => t.ending)) ?? zero(), 2)!,
    }
  })
  const byEntry = new Map<string, Money>()
  for (const d of detail) byEntry.set(`${d.entry_id}|${d.currency}`, (byEntry.get(`${d.entry_id}|${d.currency}`) ?? zero()).plus(d.signed))
  const nonbalancing = [...byEntry.entries()].filter(([, v]) => !v.isZero()).map(([k]) => Number(k.split('|')[0]))
  const inTb = new Set(tb.map((t) => `${t.account}|${t.currency}`))
  const missing = [...new Set(detail.filter((d) => !inTb.has(`${d.account}|${d.currency}`)).map((d) => d.account))]
  const rollForward = tb
    .map((t) => {
      const activity = detail.filter((d) => d.account === t.account && d.currency === t.currency).reduce((s, d) => s.plus(d.signed), zero())
      return { account: t.account, currency: t.currency, difference: toDb(t.beginning.plus(activity).minus(t.ending), 2)! }
    })
    .filter((r) => r.difference !== '0.00')
  const bySource = Object.values(
    detail.reduce<Record<string, { source: string; currency: string; lines: number; net: Money }>>((acc, d) => {
      const s = (acc[`${d.source}|${d.currency}`] ??= { source: d.source, currency: d.currency, lines: 0, net: zero() })
      s.lines++
      s.net = s.net.plus(d.signed)
      return acc
    }, {}),
  ).map((v) => ({ source: v.source, currency: v.currency, lines: v.lines, net: toDb(v.net, 2)! }))
  const control = {
    date_range: { effective: detail.length ? [detail[0].row[6], detail.reduce((m, d) => (String(d.row[6]) > m ? String(d.row[6]) : m), String(detail[0].row[6]))] : null },
    lines: detail.length,
    by_currency: byCurrency,
    nonbalancing_entries: nonbalancing,
    by_source: bySource,
    accounts_missing_from_trial_balance: missing,
    roll_forward_differences: rollForward,
  }

  const accounts = await rowsOf(conn, `SELECT account_number, account_name, account_type, normal_balance, gaap_element, form_1125a_line FROM gl_accounts WHERE org_id = ? ORDER BY account_number COLLATE "C"`, [orgId])
  const centres = await rowsOf(conn, `SELECT c.code, c.center_name, f.facility_name FROM cost_centers c JOIN facilities f ON f.facility_id = c.facility_id AND f.org_id = c.org_id WHERE c.org_id = ? ORDER BY c.code`, [orgId])
  const jobs = await rowsOf(conn, `SELECT job_number, description FROM jobs WHERE org_id = ? ORDER BY job_number`, [orgId])
  const users = await rowsOf(
    conn,
    `SELECT a.id, a.full_name, a.username, m.org_role FROM account a LEFT JOIN org_members m ON m.user_id = a.id AND m.org_id = ?
      WHERE m.org_id IS NOT NULL OR a.id = ANY(?::integer[]) ORDER BY a.id`,
    [orgId, [...new Set(lines.map((l) => Number(l.posted_by)).filter((n) => Number.isFinite(n)))]],
  )
  const split = (name: string) => {
    const i = name.lastIndexOf(' ')
    return i < 0 ? ['', name] : [name.slice(0, i), name.slice(i + 1)]
  }

  // Outside the standard: the fixed-asset schedule (both books) and the vendors' year.
  const assetIds = await rowsOf(conn, `SELECT asset_id FROM assets a WHERE org_id = ? AND placed_in_service <= ?::date AND (disposed_on IS NULL OR disposed_on >= ?::date) AND ${BOOKS_ONLY('a')} ORDER BY asset_id`, [orgId, to, from])
  const assetRows: unknown[][] = []
  for (const { asset_id } of assetIds) {
    const d = (await assetDetail(conn, orgId, Number(asset_id)))!
    const posted = await rowsOf(conn, `SELECT period_end::text AS period_end, amount FROM asset_depreciation WHERE org_id = ? AND asset_id = ?`, [orgId, asset_id])
    const before = posted.filter((p) => String(p.period_end) < from).reduce((t, p) => t.plus(money(String(p.amount))!), zero())
    const year = posted.filter((p) => String(p.period_end) >= from && String(p.period_end) <= to).reduce((t, p) => t.plus(money(String(p.amount))!), zero())
    const a = d.asset
    const disposedInYear = a.disposed_on !== null && a.disposed_on >= from && a.disposed_on <= to
    const end = disposedInYear ? zero() : before.plus(year)
    const taxYear = d.tax?.schedule?.find((r) => r.tax_year === fiscalYear)
    assetRows.push([
      a.asset_id, a.asset_name, a.tag, a.placed_in_service, a.cost, toDb(before, 2), toDb(year, 2), disposedInYear ? a.disposed_on : '', disposedInYear ? a.disposal_proceeds : '',
      toDb(end, 2), disposedInYear ? '0.00' : toDb(money(a.cost)!.minus(end), 2), a.method, a.life_months ?? '', a.macrs_class ?? '', taxYear?.amount ?? (d.tax?.note ? 'see note' : ''),
    ])
  }
  const vendors = await rowsOf(
    conn,
    `SELECT v.vendor_id, v.vendor_name, v.tax_id,
            (SELECT coalesce(SUM(CASE WHEN b.kind = 'credit_memo' THEN -b.total ELSE b.total END), 0) FROM bills b WHERE b.org_id = v.org_id AND b.vendor_id = v.vendor_id AND NOT b.is_void AND b.bill_date BETWEEN ?::date AND ?::date) AS billed,
            (SELECT coalesce(SUM(p.amount), 0) FROM payments p WHERE p.org_id = v.org_id AND p.vendor_id = v.vendor_id AND p.direction = 'out' AND p.payment_date BETWEEN ?::date AND ?::date) AS paid
       FROM vendors v WHERE v.org_id = ? ORDER BY v.vendor_name`,
    [from, to, from, to, orgId],
  )

  const readme = [
    `Year-end export for ${org?.org_name ?? `organisation ${orgId}`}, fiscal year ${fiscalYear} (${from} to ${to}), from LCAPIX V2.`,
    '',
    `Format: ${ADS_VERSION}. Pipe-delimited UTF-8 text, a header record of the standard's field names, CRLF line ends; dates CCYYMMDD; numbers with a period for the decimal point, a leading minus sign, no currency symbols or separators. A pipe inside a text value is written as "/".`,
    '',
    'Conventions:',
    `- Business_Unit_Code is ${bu}, the organisation (Business_Unit_Listing). Segment01 is the cost centre, Segment02 the job (Segment01_Listing, Segment02_Listing).`,
    `- Fiscal_Year names the fiscal year by the calendar year it starts in; Period is M1 to M12 from its first month (month ${settings.fiscal_year_start_month}).`,
    '- GL_Detail: Amount is positive with Amount_Credit_Debit_Indicator D or C. Journal_ID_Line_Number counts from 1 within each entry. Lines that carry only kg CO2e (no amount) are left out: they are not financial.',
    '- Trial_Balance: Amount_Beginning and Amount_Ending are debit positive, credit negative, before and at the year end. Amount_Beginning plus the year\'s GL_Detail equals Amount_Ending for every account (see the control totals).',
    '- Source CLOSE is a year-end closing entry (income and expense into retained earnings, dated the last day, no kg CO2e). The profit and loss leaves it out; the trial balance includes it, so the roll-forward still ties.',
    '- Reversal_Indicator: 1 for an entry that was reversed (Reversal_Journal_ID names its reversal), 2 for a reversal. A posted entry is never edited in V2: a correction is a reversal.',
    '- Entered_By is the V2 user id (User_Listing); Entered_Date and Entered_Time are when V2 posted the entry, in UTC.',
    wages ? '- Payroll line descriptions are included.' : `- Payroll line descriptions read "${WAGE_DETAIL_HIDDEN}": the role that made this export does not see wage-level detail.`,
    '',
    'Fields of the standard not given (V2 has no such record): Approved_By, Approved_Date, Last_Modified_By, Last_Modified_Date (entries are never modified), Reporting_Amount and Local_Amount with their currencies (no translation), Parent_GL_Account_Number (a flat chart), Title and Department (User_Listing).',
    '',
    'Outside the standard: Fixed_Asset_Schedule.csv (the management book posted in V2, the tax book by IRS Publication 946 Table A-1 beside it), Vendor_Totals.csv (bills less credit memos dated in the year, payments out in the year), and Cash_Flow.csv (the indirect statement, ASC 230, which is not part of the ADS journal). Tax treatment stays with the accountant.',
    '',
  ].join('\r\n')

  const files: Array<{ name: string; text: string }> = [
    { name: 'README.txt', text: readme },
    { name: `GL_Detail_${tag}.txt`, text: pipe(GL_DETAIL_FIELDS, detail.map((d) => d.row)) },
    {
      name: `Trial_Balance_${tag}.txt`,
      text: pipe(TRIAL_BALANCE_FIELDS, tb.map((t) => [t.account, bu, ccyymmdd(to), fiscalYear, 'M12', toDb(t.beginning, 2), t.currency, toDb(t.ending, 2)])),
    },
    {
      name: 'Chart_Of_Accounts.txt',
      text: pipe(
        CHART_FIELDS,
        accounts.map((a) => {
          const natural = ['asset', 'expense'].includes(String(a.account_type)) ? 'debit' : 'credit'
          return [
            a.account_number, a.account_name, ADS_TYPE[String(a.account_type)], String(a.normal_balance) !== natural ? 'Contra' : '', a.gaap_element,
            a.form_1125a_line ? `IRS Form 1125-A line ${a.form_1125a_line}` : '', bu, '',
          ]
        }),
      ),
    },
    { name: 'Source_Listing.txt', text: pipe(SOURCE_FIELDS, Object.entries(SOURCES).map(([k, [d, m, s]]) => [k, d, m, s])) },
    {
      name: 'User_Listing.txt',
      text: pipe(USER_FIELDS, users.map((u) => {
        const [first, last] = split(String(u.full_name ?? u.username))
        return [u.id, u.org_role ? 'Active' : 'Inactive', first, last, '', '', u.org_role ?? 'no longer a member']
      })),
    },
    { name: 'Business_Unit_Listing.txt', text: pipe(['Business_Unit_Code', 'Business_Unit_Description'], [[bu, org?.org_name ?? '']]) },
    { name: 'Segment01_Listing.txt', text: pipe(['Segment01_Value', 'Segment01_Description'], centres.map((c) => [c.code, `${c.center_name} (${c.facility_name})`])) },
    { name: 'Segment02_Listing.txt', text: pipe(['Segment02_Value', 'Segment02_Description'], jobs.map((j) => [j.job_number, j.description ?? ''])) },
    {
      name: 'Fixed_Asset_Schedule.csv',
      text: csv(
        ['asset_id', 'asset', 'tag', 'placed_in_service', 'cost', 'accumulated_at_start', 'depreciation_for_year', 'disposed_on', 'disposal_proceeds', 'accumulated_at_end', 'net_book_value_at_end', 'method', 'life_months', 'macrs_class', 'macrs_for_tax_year'],
        assetRows,
      ),
    },
    {
      name: 'Vendor_Totals.csv',
      text: csv(['vendor_id', 'vendor', 'tax_id', 'billed_in_year', 'paid_in_year'], vendors.map((v) => [v.vendor_id, v.vendor_name, v.tax_id ?? '', toDb(money(String(v.billed)), 2), toDb(money(String(v.paid)), 2)])),
    },
    {
      name: 'Cash_Flow.csv',
      text: csv(
        ['currency', 'net_income', 'operating', 'investing', 'financing', 'net_increase', 'beginning_cash', 'ending_cash', 'difference', 'working_capital'],
        (await cashFlow(conn, orgId, from, to)).map((s) => [s.currency, s.net_income, s.operating, s.investing, s.financing, s.net_increase, s.beginning_cash, s.ending_cash, s.difference, s.working_capital]),
      ),
    },
  ]
  return { fiscal_year: fiscalYear, from, to, files, control }
}
