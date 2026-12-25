/**
 * What the reader already knew before it learned to read an ordinary parts list (T3, 2026-12-25): every other kind of
 * table keeps its kind, its columns, its lines and its totals. Written and passing on the code before the change. The
 * real files are fixtures of this repository; the small tables are made here, their totals added up by hand.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { answer, intake, type IntakeContext } from '@/lib/intake'

const context = (): IntakeContext => {
  const mem = new Map<string, string>()
  return { company: 'c', kept: new Set(), memory: { get: (c, l, q) => mem.get(`${c}|${l}|${q}`), set: (c, l, q, a) => void mem.set(`${c}|${l}|${q}`, a) } }
}
const table = (rows: string[]) => Buffer.from(rows.join('\n'))
const fixture = (p: string) => readFileSync(path.join(process.cwd(), 'tests/fixtures', p))

/** The first reading, and the reading once its proposal is confirmed as it stands. */
async function both(buf: Buffer, name: string) {
  const ctx = context()
  const first = await intake(buf, name, ctx)
  const q = first.asked.find((x) => x.code === 'confirm_columns')
  if (!q) return { first, roles: {}, read: first }
  answer(ctx, first, { confirm_columns: q.proposed })
  return { first, roles: JSON.parse(q.proposed).roles as Record<string, string>, read: await intake(buf, name, { ...ctx, kept: new Set() }) }
}

const CASES: Array<{ what: string; file: string; buf: Buffer; kind: string; sure: boolean; roles: Record<string, string>; lines: number; totals: Record<string, number> }> = [
  {
    what: "a log of bills (NYCHA's 12 electricity bills)", file: 'nycha.csv', buf: fixture('bills/nycha-electric-bills-holmes-towers-2024.csv'), kind: 'utility_bill', sure: false,
    roles: {
      vendor_name: 'vendor', umis_bill_id: 'bill_number', service_start_date: 'period_start', service_end_date: 'period_end', meter_number: 'meter_number', estimated: 'estimated',
      current_charges: 'amount', consumption_kwh: 'quantity', kwh_charges: 'energy_amount', consumption_kw: 'demand_kw', kw_charges: 'demand_amount', other_charges: 'other_amount',
    }, lines: 12, totals: { quantity: 1669416, amount: 272765.48 },
  },
  {
    what: 'a log of bills with its service and unit in columns', file: 'bills.csv', kind: 'utility_bill', sure: false,
    buf: table(['Service,Service start,Service end,Quantity,Unit,Energy charges,Other charges,Current charges', 'Electricity,2024-01-01,2024-02-01,1000,kWh,100,20,120', 'Natural gas,2024-01-01,2024-02-01,50,therm,40,10,50']),
    roles: { Service: 'service', 'Service start': 'period_start', 'Service end': 'period_end', Quantity: 'quantity', Unit: 'unit', 'Energy charges': 'energy_amount', 'Other charges': 'other_amount', 'Current charges': 'amount' },
    lines: 2, totals: { quantity: 1050, amount: 170 },
  },
  {
    what: 'a production log', file: 'made.csv', kind: 'production_log', sure: false,
    buf: table(['Product,Fiscal year,Production level,Units', 'Valve body,2023,64000,pieces', 'Bracket,2023,12000,pieces']),
    roles: { Product: 'product', 'Fiscal year': 'year', 'Production level': 'quantity', Units: 'unit' }, lines: 2, totals: { units: 76000 },
  },
  {
    what: "a distributor's order (Digi-Key, JPL's rover)", file: 'order.csv', buf: fixture('import/nasa-jpl-osr/digikey_bom.csv'), kind: 'distributor_order', sure: true,
    roles: { 'Manufacturer Part Number': 'manufacturer_part_number', 'Part Number': 'supplier_part_number', 'Extended Price USD': 'extended_price', 'Unit Price': 'unit_price', Quantity: 'quantity', Description: 'description' },
    lines: 34, totals: { units: 220, amount: 90.8 },
  },
  {
    what: 'a purchases ledger', file: 'purchases.csv', kind: 'purchases', sure: false,
    buf: table(['Date,Bill no.,Vendor,Account,Item,Quantity,Unit,Rate,Amount', '2023-01-05,A-1,Steel supplier,5000,Steel bar,100,kg,2.5,250', '2023-02-05,B-7,Box maker,5010,Corrugated box,50,kg,2.4,120']),
    roles: { Date: 'date', 'Bill no.': 'bill_number', Vendor: 'vendor', Account: 'account', Item: 'item', Quantity: 'quantity', Unit: 'unit', Rate: 'unit_price', Amount: 'amount' },
    lines: 2, totals: { amount: 370, 'account:5000': 250, 'account:5010': 120, 'kg:Steel bar': 100, 'kg:Corrugated box': 50 },
  },
  {
    what: 'spend by account', file: 'accounts.csv', kind: 'spend_by_account', sure: false,
    buf: table(['Account,Account name,Type,Amount', '5000,Materials,Cost of goods sold,1000', '6100,Rent,Expense,250']),
    roles: { Account: 'account', 'Account name': 'account_name', Type: 'type', Amount: 'amount' }, lines: 2, totals: { amount: 1250 },
  },
  {
    what: 'payroll by department', file: 'payroll.csv', kind: 'payroll_summary', sure: false,
    buf: table(['Department,Employees,Hours paid,Gross wages,Benefits and payroll taxes', 'Machining,10,20000,500000,100000', 'Assembly,5,10000,200000,40000']),
    roles: { Department: 'department', Employees: 'employees', 'Hours paid': 'hours', 'Gross wages': 'wages', 'Benefits and payroll taxes': 'benefits' },
    lines: 2, totals: { wages: 700000, benefits: 140000, amount: 840000, hours: 30000 },
  },
  {
    what: 'a fixed-asset list', file: 'assets.csv', kind: 'asset_list', sure: false,
    buf: table(['Description of property,Location,Date placed in service,Cost or other basis,Recovery period,Method,Convention,Depreciation deduction', 'Lathe,Machining,2020-05-01,100000,7,SL,HY,14285', 'Press,Forming,2021-05-01,70000,7,SL,HY,10000']),
    roles: { 'Description of property': 'description', Location: 'place', 'Date placed in service': 'placed', 'Cost or other basis': 'basis', 'Recovery period': 'recovery', Method: 'method', Convention: 'convention', 'Depreciation deduction': 'depreciation' },
    lines: 2, totals: { depreciation: 24285, amount: 24285, basis: 170000 },
  },
  {
    what: "a plant's routing", file: 'routing.csv', kind: 'routing', sure: false,
    buf: table(['Product,Step,Work centre,Operation,Minutes per piece', 'Valve body,10,Lathe,Turn,12', 'Valve body,20,Mill,Drill,8']),
    roles: { Product: 'product', Step: 'sequence', 'Work centre': 'work_centre', Operation: 'operation', 'Minutes per piece': 'minutes' }, lines: 2, totals: { minutes: 20 },
  },
  {
    what: 'a parts list by product', file: 'parts.csv', kind: 'bom', sure: false,
    buf: table(['Product,Part,Quantity per piece,Unit,Used at', 'Valve body,Steel bar,2.5,kg,Turn', 'Valve body,Box,1,pieces,Pack']),
    roles: { Product: 'product', Part: 'name', 'Quantity per piece': 'quantity', Unit: 'unit', 'Used at': 'operation' }, lines: 2, totals: {},
  },
  {
    what: "a parts list with part numbers and prices (JPL's rover)", file: 'parts_list.csv', buf: fixture('import/nasa-jpl-osr/parts_list.csv'), kind: 'bom', sure: true,
    roles: { link: 'url', 'part #': 'part_number', 'assembly multiplier': 'group_multiplier', 'cost pp': 'unit_price', '# req in assy': 'quantity', assembly: 'group', 'long name': 'description', 'short name': 'name' },
    lines: 60, totals: { units: 172, amount: 1330.38 },
  },
]

describe('every kind the reader knew reads as it did', () => {
  for (const c of CASES) {
    it(c.what, async () => {
      const { first, roles, read } = await both(c.buf, c.file)
      expect([first.kind.value, first.kind.sure, first.status]).toEqual([c.kind, c.sure, 'held'])
      expect(roles).toEqual(c.roles)
      expect([read.kind.value, read.status, read.read.lines.length]).toEqual([c.kind, 'stated', c.lines])
      expect(read.read.totals).toEqual(c.totals)
    })
  }

  it("Odoo's own bill of materials is stated unasked", async () => {
    const r = await intake(fixture('paint-formulas/evonik-perfecoat-2024-guide-formulas.csv'), 'formulas.csv', context())
    expect([r.kind.value, r.kind.sure, r.status, r.read.lines.length]).toEqual(['bom', true, 'stated', 30])
    expect(r.asked.some((q) => q.code === 'confirm_columns')).toBe(false)
  })
})
