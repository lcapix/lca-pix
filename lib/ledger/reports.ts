// The financial statements (V2 Phase 2f): profit and loss for a period and
// the balance sheet at a date, built from the books' posted lines, exact to
// the cent, per currency. Each account reports under its US GAAP taxonomy
// element (lib/ledger/starting-chart.ts), and the statements group by it, so
// they read in the standard's lines. Income and expense not yet closed into
// retained earnings show on the balance sheet as the period's earnings, so
// assets equal liabilities plus equity to the cent, or the books are broken.

import { money, sum, toDb, type Money } from '@/lib/exact-money'
import type { Conn } from './books'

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
}

export interface BalanceSheet {
  currency: string
  as_of: string
  assets: StatementLine[]
  liabilities: StatementLine[]
  equity: StatementLine[]
  /** Income less expense to the date, not yet closed into retained earnings. */
  earnings: string
  total_assets: string
  total_liabilities_and_equity: string
  /** Assets less liabilities, equity and earnings: zero, or the books are broken. */
  difference: string
}

type Row = { account_number: string; account_name: string; account_type: string; gaap_element: string | null; currency: string; debit: string; credit: string }

async function balances(conn: Conn, orgId: number, from: string | null, to: string): Promise<Row[]> {
  const [rows] = await conn.query(
    `SELECT a.account_number, a.account_name, a.account_type, a.gaap_element, l.currency, SUM(l.debit) AS debit, SUM(l.credit) AS credit
       FROM journal_lines l
       JOIN journal_entries e ON e.entry_id = l.entry_id
       JOIN gl_accounts a ON a.account_id = l.account_id
      WHERE l.org_id = ? AND e.posting_date <= ?::date AND (?::date IS NULL OR e.posting_date >= ?::date)
      GROUP BY a.account_number, a.account_name, a.account_type, a.gaap_element, l.currency
      ORDER BY a.account_number COLLATE "C"`,
    [orgId, to, from, from],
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

/** Profit and loss for `from`..`to` (inclusive), one per currency. */
export async function profitAndLoss(conn: Conn, orgId: number, from: string, to: string): Promise<ProfitAndLoss[]> {
  const rows = await balances(conn, orgId, from, to)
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
    }
  })
}

/** The balance sheet at `asOf`, one per currency. */
export async function balanceSheet(conn: Conn, orgId: number, asOf: string): Promise<BalanceSheet[]> {
  const rows = await balances(conn, orgId, null, asOf)
  return [...new Set(rows.map((r) => r.currency))].map((currency) => {
    const of = rows.filter((r) => r.currency === currency)
    const assets = group(of.filter((r) => r.account_type === 'asset'), false)
    const liabilities = group(of.filter((r) => r.account_type === 'liability'), true)
    const equity = group(of.filter((r) => r.account_type === 'equity'), true)
    const income = group(of.filter((r) => r.account_type === 'income'), true)
    const expense = group(of.filter((r) => r.account_type === 'expense'), false)
    const earnings = income.total.minus(expense.total)
    const right = liabilities.total.plus(equity.total).plus(earnings)
    return {
      currency, as_of: asOf,
      assets: assets.lines, liabilities: liabilities.lines, equity: equity.lines,
      earnings: toDb(earnings, 2)!,
      total_assets: toDb(assets.total, 2)!,
      total_liabilities_and_equity: toDb(right, 2)!,
      difference: toDb(assets.total.minus(right), 2)!,
    }
  })
}
