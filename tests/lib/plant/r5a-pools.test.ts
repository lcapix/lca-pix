// R5a (doc 14): where a spend line is proposed to go (a person confirms every one), and a place's capacity figure.
import { describe, expect, it } from 'vitest'
import Decimal from 'decimal.js'
import { capacityFigure, propose } from '@/lib/plant/pools'

const places = [
  { id: '1', name: 'Plant', kind: 'site', machine: false },
  { id: '7', name: 'Machining', kind: 'operation', machine: true },
  { id: '8', name: 'Assembly and test', kind: 'operation', machine: false },
]

describe('proposals for spend lines', () => {
  const p = (name: string, type = 'Expense', o: { payroll?: string; assets?: string } = {}) => propose('spend_by_account', { account: 'x', name, type, amount: 1 }, places, o.payroll ?? null, o.assets ?? null)
  it('income and balance-sheet accounts are outside; utilities are in the bills; materials in the parts', () => {
    expect(p('Sales', 'Income').placed).toBe('outside')
    expect(p('Electricity').placed).toBe('bills')
    expect(p('Natural gas').placed).toBe('bills')
    expect(p('Materials, parts, containers and supplies').placed).toBe('parts')
    expect(p('Advertising and promotion').placed).toBe('outside')
  })
  it('wages go to the payroll file when there is one, else the rest; depreciation to the asset list, else the one machine place', () => {
    expect(p('Production wages', 'Expense', { payroll: 'payroll.xlsx' })).toMatchObject({ placed: 'file' })
    expect(p('Production wages').placed).toBe('rest')
    expect(p('Depreciation', 'Expense', { assets: 'assets.csv' })).toMatchObject({ placed: 'file' })
    expect(p('Depreciation')).toMatchObject({ placed: 'place', placeId: '7' })
    expect(p('Machinery repairs')).toMatchObject({ placed: 'place', placeId: '7' })
    expect(p('Rent').placed).toBe('rest')
  })
  it("a payroll department named as a place goes to it; another department to the site's rest", () => {
    const d = (department: string) => propose('payroll_summary', { department, name: department, amount: 1 }, places, null)
    expect(d('Machining')).toMatchObject({ placed: 'place', placeId: '7' })
    expect(d('Salaried staff').placed).toBe('rest')
  })
})

describe("a place's capacity", () => {
  it('rate x used hours is charged; the rest of the pool is unused, never charged', () => {
    const pool = { amount: new Decimal('1000000.00'), lines: 3, files: ['pl.xlsx'], simulated: true }
    const f = capacityFigure(pool, { hours: '40000', source: 's' }, new Decimal('30000'), '25', false)
    expect(f).toMatchObject({ pool: '1000000.00', hours: '40000', rate: '25', usedHours: '30000', usedCost: '750000.00', unusedHours: '10000', unusedCost: '250000.00', typed: false })
  })
  it('a typed rate in force: the pool is shown, its rate is not used, and nothing is said unused in dollars', () => {
    const pool = { amount: new Decimal('1000.00'), lines: 1, files: ['pl.xlsx'], simulated: false }
    expect(capacityFigure(pool, undefined, new Decimal('10'), null, true)).toMatchObject({ rate: null, usedCost: null, unusedCost: null, hours: null, typed: true })
  })
})
