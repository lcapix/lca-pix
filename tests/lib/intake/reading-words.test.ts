/**
 * INT-1 (UI-6): a new layout's reading in plain words, on NYCHA's real log of 12 electricity bills
 * (tests/fixtures/bills). The answer set was worked from the file by hand before the words were written: row 2 is the
 * first bill (vendor NEW YORK POWER AUTHORITY, bill 13674495, 116,927 kWh); on every row current_charges is
 * kwh_charges + kw_charges + other_charges to the cent (row 2: 5,900.14 + 2,299.21 + 9,939.35 = 18,138.70), and the
 * twelve totals add up to $272,765.48. Fifteen of the file's 27 columns are not used. The mismatch is planted in a copy,
 * one row's total changed by a dollar.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { intake, type IntakeContext } from '@/lib/intake'
import { toTable } from '@/lib/intake/table'
import { readingInWords, roleWords } from '@/lib/intake/words'
import { effectWords } from '@/lib/workspace/sql'

const FILE = path.join(process.cwd(), 'tests/fixtures/bills/nycha-electric-bills-holmes-towers-2024.csv')

async function proposal(buf: Buffer) {
  const mem = new Map<string, string>()
  const ctx: IntakeContext = { company: 'c', kept: new Set(), memory: { get: (c, l, q) => mem.get(`${c}|${l}|${q}`), set: (c, l, q, a) => void mem.set(`${c}|${l}|${q}`, a) } }
  const r = await intake(buf, 'nycha.csv', ctx)
  const q = r.asked.find((x) => x.code === 'confirm_columns')!
  return { q, p: JSON.parse(q.proposed) as { kind: string; roles: Record<string, string> } }
}

describe('a bill log read in words (UI-6)', () => {
  it("NYCHA's log: each column used, what it is read as and row 2's value; the 15 not used by name; the totals tie on 12 of 12 rows", async () => {
    const buf = readFileSync(FILE)
    const { q, p } = await proposal(buf)
    const w = readingInWords(toTable(buf, 'nycha.csv'), p.roles, 'a log of bills', q.reason)
    expect(w.row).toBe(2)
    expect(w.columns.map((c) => [c.column, c.as, c.row1])).toEqual([
      ['vendor_name', 'the utility', 'NEW YORK POWER AUTHORITY'],
      ['umis_bill_id', 'the bill number', '13674495'],
      ['service_start_date', 'the first day of the service period', '2024-01-23T00:00:00.000'],
      ['service_end_date', 'the end of the service period', '2024-02-22T00:00:00.000'],
      ['meter_number', 'the meter number', '4496525'],
      ['estimated', 'whether the reading was estimated', 'N'],
      ['current_charges', 'the bill total', '18138.7'],
      ['consumption_kwh', 'energy used, in kWh', '116927'],
      ['kwh_charges', 'the charge for energy used', '5900.14'],
      ['consumption_kw', 'peak demand, in kW', '208.64'],
      ['kw_charges', 'the charge for peak demand', '2299.21'],
      ['other_charges', 'other charges', '9939.35'],
    ])
    expect(w.unused).toEqual(['development_name', 'borough', 'account_name', 'location', 'meter_amr', 'meter_scope', 'tds', 'edp', 'rc_code', 'funding_source', 'amp', 'revenue_month', 'days', 'rate_class', 'bill_analyzed'])
    expect(w.sure).toBe('On all 12 rows "current_charges" is "kwh_charges", "kw_charges" and "other_charges" added up ($272,765.48 in all), so the charges are read as proposed. The layout is new to this company, so you check it once.')
    // Never a role's internal name or the raw proposal.
    expect(JSON.stringify(w)).not.toMatch(/energy_amount|demand_kw|other_amount|period_start|"amount"/)
  })

  it('a total that is not the charges added up on one row (planted: 18138.7 typed as 18139.7) says so and asks for a check', async () => {
    const buf = readFileSync(FILE)
    const { q, p } = await proposal(buf)
    const planted = Buffer.from(buf.toString('utf8').replace('"18138.7"', '"18139.7"'))
    const w = readingInWords(toTable(planted, 'nycha.csv'), p.roles, 'a log of bills', q.reason)
    expect(w.sure).toBe('"current_charges" is "kwh_charges", "kw_charges" and "other_charges" added up on 11 of 12 rows only: check which column holds the bill total before confirming.')
  })
})

describe('what a post changed, in words (INT-1 Effect)', () => {
  const e = { bills: 12, quantity: '1669416', unit: 'kWh', service: 'electricity', from: '2024-01-23', to: '2025-01-23', site: 'Holmes Towers', region: 'NYCW', scope: 2, byYear: [{ year: 2024, kg: '700011.681', counted: true }, { year: 2025, kg: '39195.956', counted: true }] }
  it('the bills, their energy, their period and the site; scope 2 for each year they reach', () => {
    expect(effectWords(e)).toBe('12 bills, 1,669,416 kWh of electricity, 23 Jan 2024 to 23 Jan 2025, at Holmes Towers. Scope 2 (location-based) for 2024 is now 700.0 t CO2e; for 2025, 39.2 t.')
  })
  it('no grid region: scope 2 not counted yet, and where to set it; water: no carbon', () => {
    expect(effectWords({ ...e, region: null })).toMatch(/Holmes Towers\. Scope 2 is not counted yet: the site has no grid region \(set it on Site, Carbon\)\.$/)
    expect(effectWords({ ...e, service: 'water', unit: 'gal', scope: null, byYear: [] })).toMatch(/1,669,416 gal of water, .* No carbon: water is not counted in scope 1 or 2\.$/)
  })
})

describe("a column's words by the kind of file (Stage Z re-run, 2026-12-04)", () => {
  it("a parts list's quantity is how many go into one, an order's how many were ordered, never a bill's energy used", () => {
    expect(roleWords('quantity', 'bom')).toBe('how many of the part go into one')
    expect(roleWords('quantity', 'distributor_order')).toBe('how many were ordered')
    expect(roleWords('quantity', 'utility_bill')).toBe('energy used')
    expect(roleWords('unit_price', 'bom')).toBe('the price of one')
  })
})

describe('the columns not used', () => {
  const unused = (...rows: string[]) => readingInWords(toTable(Buffer.from(rows.join('\n')), 'a.tsv'), { Part: 'name', Qty: 'quantity' }, 'a parts list', 'a parts list').unused
  it('a column with no heading and nothing in it is not named: one line had a tab too many', () => {
    expect(unused('Part\tQty\tSource', 'Rail\t2\tshop\t', 'Clip\t4\tshop')).toEqual(['Source'])
  })
  it('one with no heading and something in it is, and so is an empty one with a heading', () => {
    expect(unused('Part\tQty\tSource\t', 'Rail\t2\t\t', 'Clip\t4\t\tblue')).toEqual(['Source', 'Column 4'])
  })
})
