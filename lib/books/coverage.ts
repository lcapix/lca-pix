// What the books hold in a period (V2 Phase 10b). Computed from posted lines.
// Openings, closings, kilogram-only lines, the costing transfers (5050 and
// 5900) and an entry together with its reversal in the same period are left out. A category with
// no amount names the document that would fill it and the screen that takes
// that document, from the factory cost map (ROADMAP_2026-10-24.md section 2).

import { money, toDb, type Money } from '@/lib/exact-money'
import { type Conn } from '@/lib/ledger/books'
import { COST_CATEGORIES, type CostCategory } from '@/lib/ledger/starting-chart'

export type MarginBasis = 'energy_only' | 'without_labour' | 'without_materials' | 'complete'

/** Neither materials nor labour: the margin is not a full margin. */
export function marginBasis(present: ReadonlySet<CostCategory>): MarginBasis {
  const materials = present.has('materials')
  const labour = present.has('production_labour') || present.has('indirect_labour')
  if (materials && labour) return 'complete'
  if (materials) return 'without_labour'
  if (labour) return 'without_materials'
  return 'energy_only'
}

const FILLS: Record<CostCategory, { documents: string; screen: string; screen_path: string }> = {
  materials: { documents: 'Supplier invoice', screen: 'Bills and payments', screen_path: '/books/payables' },
  outside_processing: { documents: 'Supplier invoice', screen: 'Bills and payments', screen_path: '/books/payables' },
  freight: { documents: 'Carrier invoice', screen: 'Bills and payments', screen_path: '/books/payables' },
  production_labour: { documents: 'Payroll journal', screen: 'Utilities, waste and payroll', screen_path: '/books/intake' },
  indirect_labour: { documents: 'Payroll journal', screen: 'Utilities, waste and payroll', screen_path: '/books/intake' },
  electricity: { documents: 'Utility bill', screen: 'Utilities, waste and payroll', screen_path: '/books/intake' },
  fuels: { documents: 'Utility bill', screen: 'Utilities, waste and payroll', screen_path: '/books/intake' },
  water_and_sewer: { documents: 'Utility bill', screen: 'Utilities, waste and payroll', screen_path: '/books/intake' },
  waste: { documents: 'Hazardous-waste manifest', screen: 'Utilities, waste and payroll', screen_path: '/books/intake' },
  permits_and_lab_tests: { documents: 'Permit invoice', screen: 'Bills and payments', screen_path: '/books/payables' },
  maintenance: { documents: 'Supplier invoice', screen: 'Bills and payments', screen_path: '/books/payables' },
  depreciation: { documents: 'Asset register', screen: 'Fixed assets', screen_path: '/books/assets' },
  rent_and_property: { documents: 'Lease', screen: 'Bills and payments', screen_path: '/books/payables' },
  insurance: { documents: 'Policy invoice', screen: 'Bills and payments', screen_path: '/books/payables' },
  professional_fees: { documents: 'Supplier invoice', screen: 'Bills and payments', screen_path: '/books/payables' },
  office_and_other: { documents: 'Supplier invoice', screen: 'Bills and payments', screen_path: '/books/payables' },
  bank_charges: { documents: 'Bank statement', screen: 'Bank', screen_path: '/w/records/bank' },
  bad_debts: { documents: 'Customer invoice', screen: 'Bills and payments', screen_path: '/books/payables' },
  interest: { documents: 'Lender statement', screen: 'Bills and payments', screen_path: '/books/payables' },
  other: { documents: 'Supplier invoice', screen: 'Bills and payments', screen_path: '/books/payables' },
  income_tax: { documents: 'Tax bill', screen: 'Bills and payments', screen_path: '/books/payables' },
}

export interface CoverageCategory {
  category: CostCategory
  label: string
  amount: string
  share: string
  present: boolean
  documents: string
  screen: string
  screen_path: string
}

export interface Coverage {
  currency: string
  from: string
  to: string
  categories: CoverageCategory[]
  uncategorised: Array<{ account_number: string; account_name: string; amount: string }>
  total: string
  /** Income in the same period, credit less debit. Energy over this is the plant's energy share of sales. */
  sales: string
  margin_basis: MarginBasis
  /** The panel's sentence, computed from which categories are present. */
  summary: string
}

const SPOKEN: Partial<Record<CostCategory, string>> = {
  electricity: 'electricity',
  fuels: 'natural gas',
  depreciation: 'depreciation',
  materials: 'materials',
  water_and_sewer: 'water',
  waste: 'waste',
  rent_and_property: 'rent',
  insurance: 'insurance',
  freight: 'freight',
  outside_processing: 'outside processing',
}

const joinList = (names: string[]): string =>
  names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`

const BASIS_WORDS: Record<MarginBasis, string> = {
  energy_only: 'energy-only margins',
  without_labour: 'margins without labour',
  without_materials: 'margins without materials',
  complete: 'complete margins',
}

/** What the panel says. The words come from the categories present, not from a stored sentence. */
export function coverageSummary(present: ReadonlySet<CostCategory>, basis: MarginBasis): string {
  const held = (['electricity', 'fuels', 'depreciation', 'materials', 'insurance'] as const)
    .filter((id) => present.has(id))
    .map((id) => SPOKEN[id]!)
  for (const [id, word] of Object.entries(SPOKEN) as Array<[CostCategory, string]>) {
    if (present.has(id) && !held.includes(word)) held.push(word)
  }
  const labour = present.has('production_labour') || present.has('indirect_labour')
  const missing = [
    !present.has('materials') ? 'materials' : '',
    !labour ? 'labour' : '',
    !present.has('water_and_sewer') ? 'water' : '',
    !present.has('waste') ? 'waste' : '',
    !present.has('rent_and_property') ? 'rent' : '',
    !present.has('insurance') ? 'insurance' : '',
    !present.has('freight') ? 'freight' : '',
    !present.has('outside_processing') ? 'outside processing' : '',
  ].filter(Boolean)
  const hold = held.length ? `These books hold ${joinList(held)}.` : 'These books hold none of these costs.'
  if (!missing.length) return `${hold} The margins below are ${BASIS_WORDS[basis]}.`
  // Materials and labour are in, so the margin is not named after a gap; a cost left out still flatters it.
  if (basis === 'complete') return `${hold} Not entered: ${joinList(missing)}. If the plant pays for any of them, its costs are higher than shown.`
  const gap = `${missing[0][0].toUpperCase()}${missing[0].slice(1)}${missing.length > 1 ? `, ${joinList(missing.slice(1))}` : ''} are not entered, so the margins below are ${BASIS_WORDS[basis]}.`
  return `${hold} ${gap}`
}

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}

const shareOf = (amount: Money, total: Money): string =>
  toDb(total.isZero() ? money(0)! : amount.div(total).times(100), 2)!

/**
 * An entry and its reversal are left out only when both fall in the period. One reversed in a later period (a cost set
 * aside at month end) counts in each, as the profit and loss counts it (T9): the two never disagree on one screen.
 */
const NO_PAIR = `NOT EXISTS (
          SELECT 1 FROM journal_entries o WHERE o.org_id = e.org_id AND o.posting_date BETWEEN ?::date AND ?::date
             AND (o.reverses_entry_id = e.entry_id OR o.entry_id = e.reverses_entry_id))`

/** One coverage per currency that has a counted cost in the period. */
export async function coverage(conn: Conn, orgId: number, from: string, to: string): Promise<Coverage[]> {
  const rows = await rowsOf(
    conn,
    `SELECT a.account_number, a.account_name, a.cost_category, l.currency,
            SUM(l.debit) AS debit, SUM(l.credit) AS credit
       FROM journal_lines l
       JOIN journal_entries e ON e.entry_id = l.entry_id AND e.org_id = l.org_id
       JOIN gl_accounts a ON a.account_id = l.account_id AND a.org_id = l.org_id
      WHERE l.org_id = ?
        AND e.posting_date BETWEEN ?::date AND ?::date
        AND NOT e.is_opening AND NOT e.is_closing
        AND ${NO_PAIR}
        AND a.account_type = 'expense'
        AND a.account_number NOT IN ('5050', '5900')
        AND NOT (l.debit = 0 AND l.credit = 0)
      GROUP BY a.account_number, a.account_name, a.cost_category, l.currency
      ORDER BY l.currency, a.account_number COLLATE "C"`,
    [orgId, from, to, from, to]
  )

  const salesRows = await rowsOf(
    conn,
    `SELECT l.currency, SUM(l.credit) - SUM(l.debit) AS sales
       FROM journal_lines l
       JOIN journal_entries e ON e.entry_id = l.entry_id AND e.org_id = l.org_id
       JOIN gl_accounts a ON a.account_id = l.account_id AND a.org_id = l.org_id
      WHERE l.org_id = ?
        AND e.posting_date BETWEEN ?::date AND ?::date
        AND NOT e.is_opening AND NOT e.is_closing
        AND ${NO_PAIR}
        AND a.account_type = 'income'
        AND NOT (l.debit = 0 AND l.credit = 0)
      GROUP BY l.currency`,
    [orgId, from, to, from, to],
  )
  const salesOf = new Map(salesRows.map((r) => [String(r.currency), money(String(r.sales))!]))

  const byCurrency = new Map<string, typeof rows>()
  for (const r of rows) {
    const list = byCurrency.get(r.currency) ?? []
    list.push(r)
    byCurrency.set(r.currency, list)
  }

  return [...byCurrency.entries()].map(([currency, lines]) => {
    const amounts = new Map<CostCategory, Money>()
    const uncategorised: Coverage['uncategorised'] = []
    let total = money(0)!
    for (const line of lines) {
      const amount = money(line.debit)!.minus(money(line.credit)!)
      if (amount.isZero()) continue
      total = total.plus(amount)
      if (line.cost_category) {
        const id = line.cost_category as CostCategory
        amounts.set(id, (amounts.get(id) ?? money(0)!).plus(amount))
      } else {
        uncategorised.push({ account_number: line.account_number, account_name: line.account_name, amount: toDb(amount, 2)! })
      }
    }
    const present = new Set<CostCategory>([...amounts.keys()])
    const basis = marginBasis(present)
    const categories: CoverageCategory[] = COST_CATEGORIES.map(([category, label]) => {
      const amount = amounts.get(category) ?? money(0)!
      const fill = FILLS[category]
      return {
        category,
        label,
        amount: toDb(amount, 2)!,
        share: shareOf(amount, total),
        present: !amount.isZero(),
        documents: fill.documents,
        screen: fill.screen,
        screen_path: fill.screen_path,
      }
    })
    return {
      currency,
      from,
      to,
      categories,
      uncategorised,
      total: toDb(total, 2)!,
      sales: toDb(salesOf.get(currency) ?? money(0)!, 2)!,
      margin_basis: basis,
      summary: coverageSummary(present, basis),
    }
  })
}
