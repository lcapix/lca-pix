// The cash-flow statement (V2 Phase 9c, ASC 230). Indirect method is what
// the page shows. Direct-method totals are computed from every entry that
// touches cash, classified by the other side, and must agree with the
// indirect totals and with the change in cash. A difference is reported.
// Closing entries, openings outside the period, and an entry together with
// its reversal are left out.

import { money, toDb, type Money } from '@/lib/exact-money'
import type { CashFlowClass } from './starting-chart'
import type { Conn } from './books'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const zero = () => money(0)!
const text = (m: Money) => toDb(m, 2)!

export interface CashFlowStatement {
  currency: string
  from: string
  to: string
  net_income: string
  operating: string
  investing: string
  financing: string
  net_increase: string
  direct_operating: string
  direct_investing: string
  direct_financing: string
  beginning_cash: string
  ending_cash: string
  change_in_cash: string
  /** Indirect net increase less the change in cash. Zero, or the statement says so. */
  difference: string
  /** Direct operating less indirect operating. */
  methods_differ_by: string
  unclassified: Array<{ account_number: string; account_name: string; amount: string }>
  non_cash: Array<{ entry_id: number; memo: string | null; amount: string }>
}

type Line = {
  entry_id: number
  memo: string | null
  account_number: string
  account_name: string
  account_type: string
  cash_flow_class: CashFlowClass | null
  debit: string
  credit: string
  currency: string
}

const net = (l: Line) => money(l.debit)!.minus(money(l.credit)!)

function classifyCash(lines: Line[]): { cash: Money; byClass: Map<string, Money>; unclassified: Line[] } {
  const cashLines = lines.filter((l) => l.cash_flow_class === 'cash')
  const cash = cashLines.reduce((t, l) => t.plus(net(l)), zero())
  const others = lines.filter((l) => l.cash_flow_class !== 'cash')
  const weights = others
    .filter((l) => l.cash_flow_class !== 'gain_or_loss' && l.cash_flow_class !== 'non_cash_expense')
    .map((l) => ({ line: l, weight: net(l).abs() }))
    .filter((w) => !w.weight.isZero())
  const byClass = new Map<string, Money>()
  const add = (cls: string, amount: Money) => byClass.set(cls, (byClass.get(cls) ?? zero()).plus(amount))
  const unclassified: Line[] = []
  if (cash.isZero()) return { cash, byClass, unclassified }
  if (!weights.length) {
    const investing = others.some((l) => l.cash_flow_class === 'investing')
    const financing = others.some((l) => l.cash_flow_class === 'financing')
    if (investing && !financing) add('investing', cash)
    else if (financing && !investing) add('financing', cash)
    else unclassified.push(...others.filter((l) => !l.cash_flow_class))
    return { cash, byClass, unclassified }
  }
  const total = weights.reduce((t, w) => t.plus(w.weight), zero())
  for (const w of weights) {
    const cls = w.line.cash_flow_class
    const share = cash.times(w.weight).div(total)
    if (!cls) unclassified.push(w.line)
    else if (cls === 'operating' || cls === 'operating_working_capital') add('operating', share)
    else add(cls, share)
  }
  return { cash, byClass, unclassified }
}

/** Indirect cash-flow statement for `from`..`to`, one per currency, with the direct cross-check. */
export async function cashFlow(conn: Conn, orgId: number, from: string, to: string): Promise<CashFlowStatement[]> {
  const period = await rowsOf(
    conn,
    `SELECT e.entry_id, e.memo, a.account_number, a.account_name, a.account_type, a.cash_flow_class,
            l.debit::text AS debit, l.credit::text AS credit, l.currency
       FROM journal_lines l
       JOIN journal_entries e ON e.entry_id = l.entry_id AND e.org_id = l.org_id
       JOIN gl_accounts a ON a.account_id = l.account_id AND a.org_id = l.org_id
      WHERE l.org_id = ?
        AND e.posting_date BETWEEN ?::date AND ?::date
        AND NOT e.is_opening AND NOT e.is_closing AND NOT e.is_cancelled
        AND e.reverses_entry_id IS NULL
        AND NOT (l.debit = 0 AND l.credit = 0)`,
    [orgId, from, to],
  )
  const before = await rowsOf(
    conn,
    `SELECT l.currency, SUM(l.debit) - SUM(l.credit) AS cash
       FROM journal_lines l
       JOIN journal_entries e ON e.entry_id = l.entry_id AND e.org_id = l.org_id
       JOIN gl_accounts a ON a.account_id = l.account_id AND a.org_id = l.org_id
      WHERE l.org_id = ? AND e.posting_date < ?::date AND a.cash_flow_class = 'cash'
        AND NOT e.is_cancelled AND e.reverses_entry_id IS NULL
      GROUP BY l.currency`,
    [orgId, from],
  )
  const begin = new Map(before.map((r) => [String(r.currency), money(String(r.cash))!]))

  const byEntry = new Map<string, Line[]>()
  for (const row of period as Line[]) {
    const key = `${row.entry_id}|${row.currency}`
    const list = byEntry.get(key) ?? []
    list.push(row)
    byEntry.set(key, list)
  }
  const currencies = [...new Set((period as Line[]).map((l) => l.currency))].sort()
  return currencies.map((currency) => {
    const entries = [...byEntry.entries()].filter(([k]) => k.endsWith(`|${currency}`)).map(([, lines]) => lines)
    let ni = zero()
    let addBack = zero()
    let wc = zero()
    const direct = { operating: zero(), investing: zero(), financing: zero() }
    let cashChange = zero()
    const unclassified: CashFlowStatement['unclassified'] = []
    const nonCash: CashFlowStatement['non_cash'] = []
    for (const lines of entries) {
      for (const l of lines) {
        const amount = net(l)
        if (l.account_type === 'income') ni = ni.plus(amount.neg())
        else if (l.account_type === 'expense') ni = ni.minus(amount)
        if (l.cash_flow_class === 'non_cash_expense' && (l.account_type === 'expense' || l.account_type === 'income')) addBack = addBack.plus(amount)
        if (l.cash_flow_class === 'gain_or_loss') addBack = addBack.plus(amount)
        if (l.cash_flow_class === 'operating_working_capital') wc = wc.minus(amount)
      }
      const classified = classifyCash(lines)
      cashChange = cashChange.plus(classified.cash)
      for (const [cls, amount] of classified.byClass) {
        if (cls === 'operating' || cls === 'investing' || cls === 'financing') direct[cls] = direct[cls].plus(amount)
      }
      for (const l of classified.unclassified) {
        unclassified.push({ account_number: l.account_number, account_name: l.account_name, amount: text(net(l)) })
      }
      const touchesCash = lines.some((l) => l.cash_flow_class === 'cash' && !net(l).isZero())
      const nonCashLines = lines.filter((l) => l.cash_flow_class === 'investing' || l.cash_flow_class === 'financing')
      if (!touchesCash && nonCashLines.length) {
        const amount = nonCashLines.reduce((t, l) => t.plus(net(l).abs()), zero())
        nonCash.push({ entry_id: Number(lines[0].entry_id), memo: lines[0].memo, amount: text(amount) })
      }
    }
    const operating = ni.plus(addBack).plus(wc)
    const netIncrease = operating.plus(direct.investing).plus(direct.financing)
    const beginning = begin.get(currency) ?? zero()
    return {
      currency,
      from,
      to,
      net_income: text(ni),
      operating: text(operating),
      investing: text(direct.investing),
      financing: text(direct.financing),
      net_increase: text(netIncrease),
      direct_operating: text(direct.operating),
      direct_investing: text(direct.investing),
      direct_financing: text(direct.financing),
      beginning_cash: text(beginning),
      ending_cash: text(beginning.plus(cashChange)),
      change_in_cash: text(cashChange),
      difference: text(netIncrease.minus(cashChange)),
      methods_differ_by: text(operating.minus(direct.operating)),
      unclassified,
      non_cash: nonCash,
    }
  })
}
