/**
 * Stage 4 (SITE-1, LNK-2): a plant's year as a workbook of two tabs, read from the files as a person drops them: the
 * DOE ITAC records of TT0355 and GT1003 (corpus/itac/*-annual-records.xlsx, written by scripts/corpus/itac-annual.mjs
 * from the ITAC database, values unchanged). The answer set is the record itself (checklist Stage 4):
 *   TT0355 energy: EC 2,948,091 kWh $220,714; ED 12,961 kW-month-year $42,890; EF $34,970; E2 6,520 MMBtu $77,507;
 *     E3 LPG 1,096 MMBtu $20,419 (total $396,500); production: Carpet Underlay 140,400 at ITAC unit code 6, 4,160 hours.
 *     Code 6 is thousand feet, linear or square not stated (discovery, 2026-12-03, answer-sets/itac-tt0355-gt1003.md).
 *   GT1003 energy: EC 2,662,800 kWh $306,919; E2 28,248 MMBtu $136,155 ($443,074); production: Truck and Agriculture
 *     Rubber Mats 141,003 with no unit, 4,300 hours.
 * Both give ITAC's fiscal year 2026 and no dates.
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { answer, intake, type IntakeContext } from '@/lib/intake'
import { workbookTabs } from '@/lib/intake/table'
import { serviceOf } from '@/lib/intake/rules'

const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(process.cwd(), '..', 'corpus')
const file = (plant: string) => path.join(CORPUS, 'itac', `${plant}-annual-records.xlsx`)
const context = (): IntakeContext => {
  const mem = new Map<string, string>()
  return { company: 'c', kept: new Set(), memory: { get: (c, l, q) => mem.get(`${c}|${l}|${q}`), set: (c, l, q, a) => void mem.set(`${c}|${l}|${q}`, a) } }
}
async function tab(plant: string, sheet: string) {
  const tabs = workbookTabs(readFileSync(file(plant)), `${plant}-annual-records.xlsx`)!
  const t = tabs.find((x) => x.sheet === sheet)!
  const buf = Buffer.from(t.csv), name = `${plant}-annual-records.xlsx › ${sheet}.csv`
  const ctx = context()
  const first = await intake(buf, name, ctx)
  const q = first.asked.find((x) => x.code === 'confirm_columns')
  if (q) answer(ctx, first, { confirm_columns: q.proposed })
  return { first, roles: q ? JSON.parse(q.proposed).roles : null, read: (await intake(buf, name, { ...ctx, kept: new Set() })).read }
}

describe.skipIf(!existsSync(file('TT0355')))('a plant year as two tabs (the ITAC gate plants)', () => {
  it("TT0355's energy tab is a log of bills whose rows name their service and give a year with no dates", async () => {
    const { first, roles, read } = await tab('TT0355', 'Energy')
    expect([first.kind.value, first.status]).toEqual(['utility_bill', 'held'])
    expect(roles).toEqual({ Stream: 'service', 'Fiscal year': 'year', Usage: 'quantity', Unit: 'unit', 'Cost ($)': 'amount' })
    const rows = read.lines.map((l) => l.fields as Record<string, any>)
    expect(rows.map((l) => [l.service_kind, l.charge, l.quantity ?? null, l.unit ?? null, l.amount, l.period_start, l.period_end, l.bill_date, l.year])).toEqual([
      ['electricity', 'energy', 2948091, 'kWh', 220714, '2026-01-01', '2026-12-31', '2026-12-31', '2026'],
      ['electricity', 'demand', 12961, 'kW-month-year', 42890, '2026-01-01', '2026-12-31', '2026-12-31', '2026'],
      ['electricity', 'fee', null, null, 34970, '2026-01-01', '2026-12-31', '2026-12-31', '2026'],
      ['naturalGas', 'energy', 6520, 'MMBtu', 77507, '2026-01-01', '2026-12-31', '2026-12-31', '2026'],
      ['lpg', 'energy', 1096, 'MMBtu', 20419, '2026-01-01', '2026-12-31', '2026-12-31', '2026'],
    ])
    expect(read.totals.amount).toBe(396500)
    expect(read.flags.map((f) => f.code)).toEqual(['year_no_dates'])
    expect(read.flags[0].text).toMatch(/gives 2026 and no dates: each row is counted over that calendar year, 1 January to 31 December/)
  })

  it("TT0355's production tab is a production log; its unit, ITAC's code 6, reads as thousand feet, linear or square not stated", async () => {
    const { first, roles, read } = await tab('TT0355', 'Production')
    expect(first.kind.value).toBe('production_log')
    expect(roles).toEqual({ Product: 'product', 'Fiscal year': 'year', 'Production level': 'quantity', 'Production level units (ITAC code)': 'unit', 'Production hours': 'hours' })
    expect(read.lines.map((l) => l.fields)).toEqual([{ product: 'Carpet Underlay', quantity: 140400, unit: 'thousand feet', unit_code: '6', period_start: '2026-01-01', period_end: '2026-12-31', year: '2026', hours: 4160 }])
    expect(read.flags.map((f) => f.code)).toEqual(['year_no_dates', 'unit_decoded'])
    expect(read.flags[1].text).toMatch(/Carpet Underlay: code 6 is thousand feet; ITAC does not say whether linear or square feet/)
  })

  it("GT1003: electricity and gas; its production has no unit, and the reading says so rather than give one", async () => {
    const energy = await tab('GT1003', 'Energy')
    expect(energy.read.lines.map((l) => [l.fields.service_kind, l.fields.quantity, l.fields.amount])).toEqual([['electricity', 2662800, 306919], ['naturalGas', 28248, 136155]])
    expect(energy.read.totals.amount).toBe(443074)
    const prod = await tab('GT1003', 'Production')
    expect(prod.read.lines.map((l) => l.fields)).toEqual([{ product: 'Truck and Agriculture Rubber Mats', quantity: 141003, period_start: '2026-01-01', period_end: '2026-12-31', year: '2026', hours: 4300 }])
    expect(prod.read.flags.map((f) => f.code)).toEqual(['year_no_dates', 'unit_missing'])
  })
})

describe("a unit that is a bare number (LNK-2)", () => {
  it("forced red: a bare number under a header that does not say ITAC stays a code, never a guessed unit", async () => {
    const buf = Buffer.from('Product,Year,Quantity made,Unit\nWidget,2026,10,6\n'), name = 'made.csv'
    const ctx = context()
    const first = await intake(buf, name, ctx)
    const q = first.asked.find((x) => x.code === 'confirm_columns')
    if (q) answer(ctx, first, { confirm_columns: q.proposed })
    const read = (await intake(buf, name, { ...ctx, kept: new Set() })).read
    expect([first.kind.value, read.lines[0].fields.unit, read.lines[0].fields.unit_code]).toEqual(['production_log', 'code 6', '6'])
    expect(read.flags.map((f) => f.code)).toEqual(['year_no_dates', 'unit_code'])
  })
})

describe('what a bill row is for, from its own words (SITE-1)', () => {
  it('ITAC streams, and a diesel bill read as fuel oil No. 2', () => {
    expect(serviceOf('Total yearly electricity consumption (kWh)')).toEqual({ service_kind: 'electricity', charge: 'energy', said: 'electricity' })
    expect(serviceOf('Total yearly electricity demand (kW-month-year)')?.charge).toBe('demand')
    expect(serviceOf('Total yearly electricity fees')?.charge).toBe('fee')
    expect(serviceOf('Total yearly natrual gas consumption costs ($)')?.service_kind).toBe('naturalGas')
    expect(serviceOf('Total yearly LPG consumption (MMBtu)')?.service_kind).toBe('lpg')
    expect(serviceOf('Diesel')).toEqual({ service_kind: 'fuelOil2', charge: 'energy', said: 'diesel, read as fuel oil No. 2' })
    expect(serviceOf('#2 fuel oil')?.service_kind).toBe('fuelOil2')
    expect(serviceOf('Propane')?.service_kind).toBe('propane')
    expect(serviceOf('Coal')).toBeNull()
  })
})
