// The financial statements (V2 Phase 2f): profit and loss for a period and
// the balance sheet at a date, built from the books' posted lines, exact to
// the cent, per currency. Each account reports under its US GAAP taxonomy
// element (lib/ledger/starting-chart.ts), and the statements group by it, so
// they read in the standard's lines. Income and expense not yet closed into
// retained earnings show on the balance sheet as the period's earnings, so
// assets equal liabilities plus equity to the cent, or the books are broken.

import { coverage, type MarginBasis } from '@/lib/books/coverage'
import { money, sum, toDb, type Money } from '@/lib/exact-money'
import { fiscalYearMonths, fiscalYearOf, type Conn } from './books'

export interface StatementLine {
  gaap_element: string | null
  accounts: Array<{ account_number: string; account_name: string; amount: string }>
  amount: string
}

export interface ProfitAndLoss {
  currency: string
  from: string
  to: string
  income: StatementLine[]
  expense: StatementLine[]
  total_income: string
  total_expense: string
  net_income: string
  /** Which costs this period holds. The margin is not a full margin until this is complete. */
  margin_basis: MarginBasis
  coverage_from: string
  coverage_to: string
}

export interface BalanceSheet {
  currency: string
  as_of: string
  assets: StatementLine[]
  liabilities: StatementLine[]
  equity: StatementLine[]
  /** Retained earnings from years already closed, and from earlier years still open. */
  retained_earnings: string
  /** This fiscal year's profit, leaving closing entries out. */
  current_year_earnings: string
  /** Income less expense to the date, after closing entries. Kept so earlier readers still see the plug. */
  earnings: string
  total_assets: string
  total_liabilities_and_equity: string
  /** Assets less liabilities, equity and earnings: zero, or the books are broken. */
  difference: string
}

type Row = { account_number: string; account_name: string; account_type: string; gaap_element: string | null; currency: string; debit: string; credit: string }

async function balances(conn: Conn, orgId: number, from: string | null, to: string, excludeClosing = false): Promise<Row[]> {
  const [rows] = await conn.query(
    `SELECT a.account_number, a.account_name, a.account_type, a.gaap_element, l.currency, SUM(l.debit) AS debit, SUM(l.credit) AS credit
       FROM journal_lines l
       JOIN journal_entries e ON e.entry_id = l.entry_id
       JOIN gl_accounts a ON a.account_id = l.account_id
      WHERE l.org_id = ? AND e.posting_date <= ?::date AND (?::date IS NULL OR e.posting_date >= ?::date)
        AND (NOT ?::boolean OR NOT e.is_closing)
      GROUP BY a.account_number, a.account_name, a.account_type, a.gaap_element, l.currency
      ORDER BY a.account_number COLLATE "C"`,
    [orgId, to, from, from, excludeClosing],
  )
  return rows as Row[]
}

/** Group rows by GAAP element, each amount on the type's natural side (credit for income, liabilities, equity). */
function group(rows: Row[], creditSide: boolean): { lines: StatementLine[]; total: Money } {
  const by = new Map<string, { accounts: StatementLine['accounts']; amount: Money }>()
  for (const r of rows) {
    const d = money(r.debit)!
    const c = money(r.credit)!
    const amt = creditSide ? c.minus(d) : d.minus(c)
    const key = r.gaap_element ?? ''
    const g = by.get(key) ?? { accounts: [], amount: money(0)! }
    g.accounts.push({ account_number: r.account_number, account_name: r.account_name, amount: toDb(amt, 2)! })
    g.amount = g.amount.plus(amt)
    by.set(key, g)
  }
  const lines = [...by].map(([k, g]) => ({ gaap_element: k || null, accounts: g.accounts, amount: toDb(g.amount, 2)! }))
  return { lines, total: sum([...by.values()].map((g) => g.amount)) ?? money(0)! }
}

/** Profit and loss for `from`..`to` (inclusive), one per currency. Closing entries are left out, so a closed year reads as it did. */
export async function profitAndLoss(conn: Conn, orgId: number, from: string, to: string): Promise<ProfitAndLoss[]> {
  const rows = await balances(conn, orgId, from, to, true)
  const held = await coverage(conn, orgId, from, to)
  return [...new Set(rows.map((r) => r.currency))].map((currency) => {
    const of = rows.filter((r) => r.currency === currency)
    const income = group(of.filter((r) => r.account_type === 'income'), true)
    const expense = group(of.filter((r) => r.account_type === 'expense'), false)
    return {
      currency, from, to,
      income: income.lines, expense: expense.lines,
      total_income: toDb(income.total, 2)!,
      total_expense: toDb(expense.total, 2)!,
      net_income: toDb(income.total.minus(expense.total), 2)!,
      margin_basis: held.find((r) => r.currency === currency)?.margin_basis ?? 'energy_only',
      coverage_from: from,
      coverage_to: to,
    }
  })
}

/** The day before `iso` (YYYY-MM-DD), in UTC. */
function dayBefore(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

/** The balance sheet at `asOf`, one per currency.
 * Retained earnings (the account a year closes into) is taken out of the equity
 * group and shown as prior years. Current-year earnings is that fiscal year's
 * profit with closing entries left out. The two replace the single unclosed
 * plug, and the total is unchanged to the cent. */
export async function balanceSheet(conn: Conn, orgId: number, asOf: string): Promise<BalanceSheet[]> {
  const rows = await balances(conn, orgId, null, asOf)
  const [settingRows] = await conn.query(
    `SELECT s.fiscal_year_start_month,
            coalesce(named.account_number, fallback.account_number) AS re_number
       FROM org_settings s
       LEFT JOIN gl_accounts named ON named.account_id = s.retained_earnings_account_id AND named.org_id = s.org_id
       LEFT JOIN gl_accounts fallback ON fallback.org_id = s.org_id AND fallback.account_number = '3100'
      WHERE s.org_id = ?`,
    [orgId],
  )
  const setting = (settingRows as Array<{ fiscal_year_start_month: number; re_number: string | null }>)[0]
  const startMonth = Number(setting?.fiscal_year_start_month ?? 1)
  const reNumber = setting?.re_number ?? '3100'
  const fiscalYear = await fiscalYearOf(conn, orgId, new Date(`${asOf}T00:00:00Z`))
  const months = fiscalYearMonths(fiscalYear, startMonth)
  const fyStart = months[0].starts_on
  const currentRows = await balances(conn, orgId, fyStart, asOf, true)
  const priorRows = fyStart > '0001-01-01' ? await balances(conn, orgId, null, dayBefore(fyStart)) : []
  const [closeRows] = await conn.query(
    `SELECT l.currency, coalesce(SUM(l.credit - l.debit), 0) AS amount
       FROM journal_lines l
       JOIN journal_entries e ON e.entry_id = l.entry_id AND e.org_id = l.org_id
       JOIN gl_accounts a ON a.account_id = l.account_id AND a.org_id = l.org_id
      WHERE l.org_id = ? AND a.account_number = ? AND e.is_closing AND e.reverses_entry_id IS NULL AND NOT e.is_cancelled
        AND e.posting_date BETWEEN ?::date AND ?::date
      GROUP BY l.currency`,
    [orgId, reNumber, fyStart, asOf],
  )
  const closedThisYear = new Map((closeRows as Array<{ currency: string; amount: string }>).map((r) => [r.currency, money(String(r.amount))!]))
  const ni = (of: Row[]) => {
    const income = group(of.filter((r) => r.account_type === 'income'), true)
    const expense = group(of.filter((r) => r.account_type === 'expense'), false)
    return income.total.minus(expense.total)
  }
  return [...new Set(rows.map((r) => r.currency))].map((currency) => {
    const of = rows.filter((r) => r.currency === currency)
    const assets = group(of.filter((r) => r.account_type === 'asset'), false)
    const liabilities = group(of.filter((r) => r.account_type === 'liability'), true)
    const equityAll = group(of.filter((r) => r.account_type === 'equity'), true)
    let reBalance = money(0)!
    const equityLines: StatementLine[] = []
    for (const line of equityAll.lines) {
      const kept = line.accounts.filter((a) => a.account_number !== reNumber)
      const removed = line.accounts.filter((a) => a.account_number === reNumber)
      for (const a of removed) reBalance = reBalance.plus(money(a.amount)!)
      if (!kept.length) continue
      const keptAmount = sum(kept.map((a) => money(a.amount)!)) ?? money(0)!
      equityLines.push({ gaap_element: line.gaap_element, accounts: kept, amount: toDb(keptAmount, 2)! })
    }
    const equityTotal = sum(equityLines.map((l) => money(l.amount)!)) ?? money(0)!
    const current = ni(currentRows.filter((r) => r.currency === currency))
    const priorUnclosed = ni(priorRows.filter((r) => r.currency === currency))
    const prior = reBalance.minus(closedThisYear.get(currency) ?? money(0)!).plus(priorUnclosed)
    const income = group(of.filter((r) => r.account_type === 'income'), true)
    const expense = group(of.filter((r) => r.account_type === 'expense'), false)
    const earnings = income.total.minus(expense.total)
    const right = liabilities.total.plus(equityTotal).plus(prior).plus(current)
    return {
      currency, as_of: asOf,
      assets: assets.lines, liabilities: liabilities.lines, equity: equityLines,
      retained_earnings: toDb(prior, 2)!,
      current_year_earnings: toDb(current, 2)!,
      earnings: toDb(earnings, 2)!,
      total_assets: toDb(assets.total, 2)!,
      total_liabilities_and_equity: toDb(right, 2)!,
      difference: toDb(assets.total.minus(right), 2)!,
    }
  })
}
