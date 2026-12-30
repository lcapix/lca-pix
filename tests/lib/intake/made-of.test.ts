/**
 * What a parts list says each part is made of and weighs, and the list's own number beside its supplier's
 * (docs/testing/v2-sprint/T6-reader-batch.md, "The first walk from an empty company"). The tables are made up, small
 * enough to count by hand; the headings are the ones real lists have (Arrow Air's Quiver, LulzBot's Mini and TAZ).
 */
import { describe, expect, it } from 'vitest'
import { offersFor } from '@/lib/factors/offers'
import { answer, intake, type IntakeContext } from '@/lib/intake'
import { partsListModel } from '@/lib/intake/map'
import { proposeRoles } from '@/lib/intake/rules'
import { profile, toTable } from '@/lib/intake/table'
import { readingInWords } from '@/lib/intake/words'

const table = (...rows: string[]) => Buffer.from(rows.join('\n'))
const roles = (buf: Buffer) => { const t = toTable(buf, 'a.csv'); return Object.fromEntries(Object.entries(proposeRoles(t, profile(t), 'bom')).map(([h, x]) => [h, x.value])) }
const inWords = (buf: Buffer) => readingInWords(toTable(buf, 'a.csv'), roles(buf), 'a parts list', 'it has parts', 'bom')
async function items(buf: Buffer) {
  const mem = new Map<string, string>(), ctx = (): IntakeContext => ({ company: 'c', kept: new Set(), memory: { get: (c, l, q) => mem.get(`${c}|${l}|${q}`), set: (c, l, q, a) => void mem.set(`${c}|${l}|${q}`, a) } })
  let r = await intake(buf, 'a.csv', ctx())
  for (let i = 0; i < 6 && r.asked.some((q) => q.proposed); i++) { answer(ctx(), r, Object.fromEntries(r.asked.map((q) => [q.code, q.proposed]))); r = await intake(buf, 'a.csv', ctx()) }
  return Object.values(partsListModel(r, { pack: 'pieces' }, { id: 'p', name: 'P' }).items).filter((i) => i.category === 'part')
}

describe('what each part is made of', () => {
  const list = table('id,name,qty,material,supplier_part_number,unit_cost_usd', '1111,Upper Plate,1,Aluminum,,20', '1350,Foam Wrap,4,EPP foam,,1', '2111,Interface Spacer,2,PETG-CF,,3', '4005,Battery Cable,1,,B07-CBL,9', '4010,Busbar,2,Copper,BB-10,4')
  it('is read from its column and goes to the part', async () => {
    expect(roles(list)).toMatchObject({ material: 'material', name: 'name', qty: 'quantity' })
    expect((await items(list)).map((i) => [i.code, i.material ?? null])).toEqual([['1111', 'Aluminum'], ['1350', 'EPP foam'], ['2111', 'PETG-CF'], ['4005', null], ['4010', 'Copper']])
  })
  it('a dataset is offered on it, and none for a filled plastic or a foam USLCI does not have', async () => {
    const offered = (await items(list)).map((i) => offersFor(i)).map((o) => o.offers[0]?.pick ?? o.none?.material ?? null)
    expect(offered).toEqual(['al_ingot_mix', 'expanded polypropylene foam', 'plastic filled with carbon fibre', null, 'copper'])
  })
  it("a few suppliers' names under that heading are no materials", () => {
    expect(roles(table('Part No,Description,Qty,Material', 'A-10,Motor,1,Moons', 'A-11,Coupler,1,Helical', 'A-12,Bearing,8,IGUS', ...Array.from({ length: 9 }, (_, i) => `B-${20 + i},Bracket ${i},1,`)))).not.toHaveProperty('Material')
  })
})

describe('what one part weighs', () => {
  it('is read in the unit its heading gives; a 0 or "#N/A" says nothing, and the weight of the line is not taken', async () => {
    const list = table('AO Part #,Description,Qty Per,Mass each (g),Mass per Printer (g)', 'PP-GP0189,Bearing holder,2,29.78,59.56', 'PP-GP0188,Upper holder,1,30.69,30.69', 'HD-MS0054,Bumper,4,0,0', 'HD-BU0011,Bushing,2,#N/A,#N/A')
    expect(roles(list)).toEqual({ 'AO Part #': 'part_number', Description: 'description', 'Qty Per': 'quantity', 'Mass each (g)': 'weight_g' })
    expect((await items(list)).map((i) => i.weightKg ?? null)).toEqual(['0.02978', '0.03069', null, null])
  })
  it('is read in pounds, and in the unit each cell gives', async () => {
    expect((await items(table('Part No,Description,Qty,Unit Weight (lb)', 'A-1001,Frame,1,2', 'A-1002,Door,2,0.5')))[0].weightKg).toBe('0.90718474')
    expect((await items(table('Part No,Description,Qty,Weight', 'A-1001,Frame,1,1.2 kg', 'A-1002,Door,2,350 g'))).map((i) => i.weightKg)).toEqual(['1.2', '0.35'])
  })
  it('with no unit is not read, and the person is told', () => {
    const list = table('Part No,Description,Qty,Weight', 'A-1001,Frame,1,2.5', 'A-1002,Door,2,0.5')
    expect(roles(list)).not.toHaveProperty('Weight')
    expect(inWords(list).sure).toContain('"Weight" gives no unit, so no weight is read from it')
  })
  it('is never the price of one', () => {
    expect(Object.values(roles(table('AO Part #,Description,Qty Per,Mass each (g)', 'A-1001,Holder,2,29.78', 'A-1002,Bushing,2,30.69', 'A-1003,Bumper,1,18.21')))).not.toContain('unit_price')
    expect(roles(table('Part No,Description,Qty,Cost each', 'A-1001,Holder,2,29.78', 'A-1002,Bushing,2,30.69'))['Cost each']).toBe('unit_price')
  })
})

describe("the list's own number for each part", () => {
  it("goes before its supplier's, which is kept as the supplier's", () => {
    expect(roles(table('id,name,qty,supplier_part_number', '1111,Upper Plate,1,XZ-10', '2111,Spacer,2,XZ-11', '1350,Wrap,4,XZ-12'))).toMatchObject({ id: 'part_number', supplier_part_number: 'supplier_part_number' })
  })
  it('is not a column that only counts the lines, nor one that repeats', () => {
    expect(roles(table('id,name,qty,supplier_part_number', '1,Upper Plate,1,XZ-10', '2,Spacer,2,XZ-11', '3,Wrap,4,XZ-12')).supplier_part_number).toBe('part_number')
    expect(roles(table('id,name,qty,supplier_part_number', 'AA7,Upper Plate,1,XZ-10', 'AA7,Spacer,2,XZ-11', 'AB1,Wrap,4,XZ-12')).supplier_part_number).toBe('part_number')
  })
})

it('a column of levels is used, so it is never named among the columns not used', () => {
  const list = table('level,part number,description,qty,buyer', '0,P-100,Mill,1,x', '1,P-110,Frame,1,x', '2,P-111,Beam,2,x', '1,P-120,Table,1,x', '2,P-121,Plate,1,x', '2,P-122,Bolt,8,x')
  const r = inWords(list)
  expect(r.unused).toEqual(['buyer'])
  expect(r.sure).toContain('"level" shows parts inside other parts')
})
