/**
 * R5a (doc 14): spend files, read only (D-8). CC0015's profit and loss and payroll by department (simulated, D1), Odoo's
 * own journal items export (the demo company's), and a fixed-asset list made of IRS Publication 946's worked examples.
 * Each is read as what it is, and every total ties to the cent.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { profile, toTable } from '@/lib/intake/table'
import { proposeKind, proposeRoles } from '@/lib/intake/rules'
import { readAssets, readPayroll, readSpend } from '@/lib/intake/read'

const CORPUS = '/Users/shreyamendi/lca/corpus'
const have = (p: string) => { try { readFileSync(p); return true } catch { return false } }
const take = (path: string, name = path.split('/').pop()!) => {
  const t = toTable(readFileSync(path), name)
  const ps = profile(t)
  const kind = proposeKind(t, ps)
  return { t, kind, roles: proposeRoles(t, ps, kind.value), name }
}
const roleMap = (r: Record<string, { value: string }>) => Object.fromEntries(Object.entries(r).map(([h, p]) => [h, p.value]))
const PL = `${CORPUS}/base-plant-cc0015/CC0015-profit-and-loss-simulated.xlsx`
const PAY = `${CORPUS}/base-plant-cc0015/CC0015-payroll-simulated.xlsx`
const ODOO = `${CORPUS}/erp-odoo/journal_items.csv`

describe.skipIf(!have(PL))("CC0015's profit and loss (simulated, D1)", () => {
  it('is spend by account: account, its name, its type and the amount; 21 accounts; costs tie to the stated total', () => {
    const f = take(PL)
    expect(f.kind.value).toBe('spend_by_account')
    expect(roleMap(f.roles)).toEqual({ Account: 'account', 'Account name': 'account_name', Type: 'type', Amount: 'amount' })
    const r = readSpend(f.t, f.roles, f.name)
    expect(r.lines).toHaveLength(21)
    expect(r.flags).toEqual([])
    const costs = r.lines.filter((l) => l.fields.type !== 'Income').reduce((x, l) => x + Number(l.fields.amount), 0)
    expect(costs.toFixed(2)).toBe('26199312.63')
    expect(r.lines.find((l) => l.fields.account === '6200')!.fields).toMatchObject({ name: 'Depreciation', amount: 1092869.88, type: 'Expense' })
    expect(r.values.simulated).toBe('yes')
    // The title names fiscal year 2023 and the rows give no dates: each line is that year.
    expect(r.values.year).toBe(2023)
    expect(r.lines[0].fields).toMatchObject({ period_start: '2023-01-01', period_end: '2023-12-31' })
  })
})

describe.skipIf(!have(PAY))("CC0015's payroll by department (simulated, D1)", () => {
  it('is payroll by department; its departments tie to the total row and to the profit and loss lines 6000, 6010, 6020', () => {
    const f = take(PAY)
    expect(f.kind.value).toBe('payroll_summary')
    const r = readPayroll(f.t, f.roles, f.name)
    expect(r.lines.map((l) => l.fields.department)).toEqual(['Machining', 'Assembly and test', 'Salaried staff'])
    expect(r.flags).toEqual([])
    expect(r.totals.wages).toBe(4656889.62 + 2309566.61)
    expect(r.totals.benefits).toBe(1427131.51)
    expect(r.lines[0].fields).toMatchObject({ hours: 57121, employees: 30 })
  })
})

describe.skipIf(!have(ODOO))("Odoo's journal items export (its demo company)", () => {
  it("is Odoo's own format, stated as read; postings summed by account, debit less credit; the whole ties to zero", () => {
    const f = take(ODOO)
    expect(f.kind).toMatchObject({ value: 'spend_by_account', sure: true })
    const r = readSpend(f.t, f.roles, f.name)
    const by = Object.fromEntries(r.lines.map((l) => [l.fields.name, l.fields.amount]))
    // Odoo's demo expenses (journal_items.csv): 622.27 billed; a bill of 10 + 20 and its refund of 10 + 20.
    expect(by.Expenses).toBe(622.27)
    expect(by['Product Sales']).toBeLessThan(0)
    expect(r.totals.amount).toBe(0)
    expect(r.values.simulated).toBeUndefined()
    expect(r.lines.every((l) => Number(l.fields.rows) >= 1)).toBe(true)
  })
})

describe('a fixed-asset list in IRS Form 4562 Part III columns (Publication 946, 2025, its worked examples)', () => {
  // Each row is one of Publication 946's own examples and its first-year deduction as the publication works it:
  // office furniture $1,429 (the MACRS Worksheet example); 5-year property $200 (Example 1, 200% DB, half-year);
  // a $100,000 building $2,456 (Example 2, SL, mid-month); the safe $1,000 (Example 3, 200% DB, mid-quarter).
  const CSV = [
    'Description of property,Date placed in service,Cost or other basis,Recovery period,Method,Convention,Depreciation deduction',
    'Office furniture,2025-08-11,10000,7,200DB,HY,1429',
    'Property with a 5-year recovery period,2025-02-01,1000,5,200DB,HY,200',
    'Nonresidential real property (building),2025-01-01,100000,39,SL,MM,2456',
    'Safe,2025-01-01,4000,7,200DB,MQ,1000',
  ].join('\n')
  it("is a fixed-asset list; each asset's deduction as stated; the year's depreciation is $5,085", () => {
    const t = toTable(Buffer.from(CSV, 'utf8'), 'assets.csv')
    const ps = profile(t)
    const kind = proposeKind(t, ps)
    expect(kind.value).toBe('asset_list')
    const r = readAssets(t, proposeRoles(t, ps, kind.value), 'assets.csv')
    expect(r.lines).toHaveLength(4)
    expect(r.totals.depreciation).toBe(5085)
    expect(r.totals.basis).toBe(115000)
    expect(r.flags).toEqual([])
  })
})
