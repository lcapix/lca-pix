// The cash-flow statement (V2 Phase 9c, ASC 230). Indirect method is what
// the page shows. Direct-method totals are computed from every entry that
// touches cash, classified by the other side, and must agree with the
// indirect totals and with the change in cash. A difference is reported.
// Closing entries, openings outside the period, and an entry together with
// its reversal are left out when both fall in the period. An entry reversed
// in a later period (a cost set aside at month end) counts in each, as the
// profit and loss and the balance sheet count it (T9).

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
  /** Indirect operating less the direct operating total. Zero, or the statement says so. */
  methods_differ_by: string
  /** Operating working-capital change. Unpaid bills and an unpaid sale land here, not in cash. */
  working_capital: string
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

type CashSplit = {
  operating: Money
  investing: Money
  financing: Money
  unclassified: CashFlowStatement['unclassified']
}

/**
 * A payment's cash, split by the bills and invoices it is allocated to.
 * The payable or receivable line is only the control account; the class
 * comes from the document's own lines. What is not allocated stays operating
 * (a prepayment, or a customer's deposit). Absent when this entry is not a
 * payment, or the payment settles nothing yet.
 */
async function paymentSplits(conn: Conn, orgId: number, entryIds: number[]): Promise<Map<number, CashSplit>> {
  const out = new Map<number, CashSplit>()
  if (!entryIds.length) return out
  const rows = await rowsOf(
    conn,
    `SELECT p.entry_id, p.direction, p.amount::text AS payment_amount,
            a.allocation_id, a.amount::text AS alloc_amount,
            l.amount::text AS line_amount, g.account_number, g.account_name, g.cash_flow_class
       FROM payments p
       JOIN payment_allocations a ON a.payment_id = p.payment_id AND a.org_id = p.org_id
       JOIN bill_lines l ON l.bill_id = a.bill_id AND l.org_id = a.org_id
       JOIN gl_accounts g ON g.account_id = l.account_id AND g.org_id = l.org_id
      WHERE p.org_id = ? AND p.entry_id = ANY(?::integer[])
     UNION ALL
     SELECT p.entry_id, p.direction, p.amount::text AS payment_amount,
            a.allocation_id, a.amount::text AS alloc_amount,
            l.amount::text AS line_amount, g.account_number, g.account_name, g.cash_flow_class
       FROM payments p
       JOIN payment_allocations a ON a.payment_id = p.payment_id AND a.org_id = p.org_id
       JOIN invoice_lines l ON l.invoice_id = a.invoice_id AND l.org_id = a.org_id
       JOIN gl_accounts g ON g.account_id = l.account_id AND g.org_id = l.org_id
      WHERE p.org_id = ? AND p.entry_id = ANY(?::integer[])`,
    [orgId, entryIds, orgId, entryIds],
  )
  const byEntry = new Map<number, any[]>()
  for (const row of rows) {
    const id = Number(row.entry_id)
    const list = byEntry.get(id) ?? []
    list.push(row)
    byEntry.set(id, list)
  }
  for (const [entryId, list] of byEntry) {
    const direction = String(list[0].direction)
    const sign = (amount: Money) => (direction === 'out' ? amount.neg() : amount)
    const split: CashSplit = { operating: zero(), investing: zero(), financing: zero(), unclassified: [] }
    const byAlloc = new Map<number, any[]>()
    for (const row of list) {
      const id = Number(row.allocation_id)
      const lines = byAlloc.get(id) ?? []
      lines.push(row)
      byAlloc.set(id, lines)
    }
    let allocated = zero()
    for (const lines of byAlloc.values()) {
      const alloc = money(lines[0].alloc_amount)!
      allocated = allocated.plus(alloc)
      const weights = lines.map((l) => ({ line: l, weight: money(l.line_amount)!.abs() })).filter((w) => !w.weight.isZero())
      const total = weights.reduce((t, w) => t.plus(w.weight), zero())
      let used = zero()
      weights.forEach((w, i) => {
        const share = i === weights.length - 1 ? alloc.minus(used) : alloc.times(w.weight).div(total)
        used = used.plus(share)
        const signed = sign(share)
        const cls = w.line.cash_flow_class as string | null
        if (cls === 'operating' || cls === 'operating_working_capital') split.operating = split.operating.plus(signed)
        else if (cls === 'investing') split.investing = split.investing.plus(signed)
        else if (cls === 'financing') split.financing = split.financing.plus(signed)
        else split.unclassified.push({ account_number: String(w.line.account_number), account_name: String(w.line.account_name), amount: text(signed) })
      })
    }
    const leftover = money(list[0].payment_amount)!.minus(allocated)
    if (!leftover.isZero()) split.operating = split.operating.plus(sign(leftover))
    out.set(entryId, split)
  }
  return out
}

function applySplit(split: CashSplit, direct: { operating: Money; investing: Money; financing: Money }, unclassified: CashFlowStatement['unclassified']) {
  direct.operating = direct.operating.plus(split.operating)
  direct.investing = direct.investing.plus(split.investing)
  direct.financing = direct.financing.plus(split.financing)
  unclassified.push(...split.unclassified)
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
        AND NOT e.is_opening AND NOT e.is_closing
        AND NOT EXISTS (
          SELECT 1 FROM journal_entries o WHERE o.org_id = e.org_id AND o.posting_date BETWEEN ?::date AND ?::date
             AND (o.reverses_entry_id = e.entry_id OR o.entry_id = e.reverses_entry_id))
        AND NOT (l.debit = 0 AND l.credit = 0)`,
    [orgId, from, to, from, to],
  )
  const before = await rowsOf(
    conn,
    `SELECT l.currency, SUM(l.debit) - SUM(l.credit) AS cash
       FROM journal_lines l
       JOIN journal_entries e ON e.entry_id = l.entry_id AND e.org_id = l.org_id
       JOIN gl_accounts a ON a.account_id = l.account_id AND a.org_id = l.org_id
      WHERE l.org_id = ? AND e.posting_date < ?::date AND a.cash_flow_class = 'cash'
      GROUP BY l.currency`,
    [orgId, from],
  )
  const begin = new Map(before.map((r) => [String(r.currency), money(String(r.cash))!]))
  const splits = await paymentSplits(conn, orgId, [...new Set((period as Line[]).map((l) => Number(l.entry_id)))])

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
      const split = splits.get(Number(lines[0].entry_id))
      if (split) {
        const cash = lines.filter((l) => l.cash_flow_class === 'cash').reduce((t, l) => t.plus(net(l)), zero())
        cashChange = cashChange.plus(cash)
        applySplit(split, direct, unclassified)
      } else {
        const classified = classifyCash(lines)
        cashChange = cashChange.plus(classified.cash)
        for (const [cls, amount] of classified.byClass) {
          if (cls === 'operating' || cls === 'investing' || cls === 'financing') direct[cls] = direct[cls].plus(amount)
        }
        for (const l of classified.unclassified) {
          unclassified.push({ account_number: l.account_number, account_name: l.account_name, amount: text(net(l)) })
        }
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
      working_capital: text(wc),
      unclassified,
      non_cash: nonCash,
    }
  })
}
