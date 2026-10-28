// What the books hold in a period (V2 Phase 10b). Computed from posted lines.
// Openings, closings, kilogram-only lines, the costing transfers (5050 and
// 5900) and an entry together with its reversal are left out. A category with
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
  permits_and_lab_tests: { documents: 'Permit invoice', screen: 'Projects', screen_path: '/books/projects' },
  maintenance: { documents: 'Supplier invoice', screen: 'Bills and payments', screen_path: '/books/payables' },
  depreciation: { documents: 'Asset register', screen: 'Fixed assets', screen_path: '/books/assets' },
  rent_and_property: { documents: 'Lease', screen: 'Bills and payments', screen_path: '/books/payables' },
  insurance: { documents: 'Policy invoice', screen: 'Bills and payments', screen_path: '/books/payables' },
  professional_fees: { documents: 'Supplier invoice', screen: 'Bills and payments', screen_path: '/books/payables' },
  office_and_other: { documents: 'Supplier invoice', screen: 'Bills and payments', screen_path: '/books/payables' },
  bank_charges: { documents: 'Bank statement', screen: 'Bank', screen_path: '/books/bank' },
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
  margin_basis: MarginBasis
}

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}

const shareOf = (amount: Money, total: Money): string =>
  toDb(total.isZero() ? money(0)! : amount.div(total).times(100), 2)!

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
        AND NOT e.is_opening AND NOT e.is_closing AND NOT e.is_cancelled
        AND e.reverses_entry_id IS NULL
        AND a.account_type = 'expense'
        AND a.account_number NOT IN ('5050', '5900')
        AND NOT (l.debit = 0 AND l.credit = 0)
      GROUP BY a.account_number, a.account_name, a.cost_category, l.currency
      ORDER BY l.currency, a.account_number COLLATE "C"`,
    [orgId, from, to]
  )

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
    return { currency, from, to, categories, uncategorised, total: toDb(total, 2)!, margin_basis: marginBasis(present) }
  })
}
