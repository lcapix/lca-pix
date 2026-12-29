/**
 * Found by the third closed file (docs/testing/v2-sprint/T6-closed-file-3.md): a parts list that gives several models a column
 * each. A line whose cell was no plain number was dropped with no word of it in the reports, and a part with 0 of it was made
 * an input. The tables here are made up, with their answers worked by hand first.
 */
import { describe, expect, it } from 'vitest'
import { answer, intake, type IntakeContext } from '@/lib/intake'
import { odooModel, partsListModel } from '@/lib/intake/map'
import { amountIn } from '@/lib/intake/parts-list'
import { evaluate } from '@/lib/model/engine'

const table = (...rows: string[]) => Buffer.from(rows.join('\n'))
async function read(buf: Buffer, roles: Record<string, string>) {
  const mem = new Map<string, string>()
  const ctx: IntakeContext = { company: 'c', kept: new Set(), memory: { get: (c, l, q) => mem.get(`${c}|${l}|${q}`), set: (c, l, q, a) => void mem.set(`${c}|${l}|${q}`, a) } }
  const first = await intake(buf, 'a.csv', ctx)
  if (first.status === 'held') answer(ctx, first, { confirm_columns: JSON.stringify({ kind: 'bom', roles }) })
  return intake(buf, 'a.csv', { ...ctx, kept: new Set() })
}
const inputsOf = (r: Awaited<ReturnType<typeof read>>) => {
  const m = partsListModel(r, { pack: 'pieces' }, { id: 'p', name: 'P' })
  return evaluate(m, 'p', { asOf: '2026-12-25' }).operations[0].inputs
}

// By hand, for the model "Small": sheet, tape and paint have no amount, the rail is 300 mm, 4 screws and 1 fan. The foot is 0, so
// it is not in it; the clip is blank for Small while Large has 2; the insert is blank for both, and has a link.
const LIST = table(
  'Description,Part Number,Link,Small,Large',
  '---,---,---,---,---',
  'Sheet metal,5052-A,,See drawing,See drawing',
  'Rail,R-1,,300mm L,450mm L',
  'Tape,T-1,,TBD,TBD',
  'Paint,,https://example.com/paint,lbs. TBD,lbs. TBD',
  'Screw,S-4,,4,8',
  'Foot,F-9,,0,4',
  'Clip,C-2,,,2',
  'Insert,,https://example.com/insert,,',
  'Fan,N-1,,1,3',
)
const ROLES = { Description: 'description', 'Part Number': 'part_number', Link: 'url', Small: 'quantity' }

describe('a parts list whose amounts are not all numbers', () => {
  it('keeps a part whose amount is words or blank, with no amount; a length is a length; a part with 0 of it is no input', async () => {
    const r = await read(LIST, ROLES)
    expect(inputsOf(r).map((i) => [i.label, i.quantity ?? null, i.unit])).toEqual([
      ['Sheet metal', null, 'piece'], ['Rail', '300', 'mm'], ['Tape', null, 'piece'], ['Paint', null, 'piece'],
      ['Screw', '4', 'piece'], ['Insert', null, 'piece'], ['Fan', '1', 'piece'],
    ])
    expect(r.read.totals.units).toBe(5)
  })
  it('says why each has no amount, and never "no factor" or 0', async () => {
    const tape = inputsOf(await read(LIST, ROLES)).find((i) => i.label === 'Tape')!
    expect([tape.kg, tape.cost, tape.notCounted]).toEqual([null, null, ['quantity not known yet']])
  })
  it('the reading names every row it kept with no amount, and every row it left out and why', async () => {
    const r = await read(LIST, ROLES)
    expect(r.read.flags.map((f) => f.text)).toEqual([
      'a quantity of 0, so not a part of this product, on row 8',
      'no amount in the file, so kept in the product as not known, and not counted, on row 3 ("See drawing"), row 5 ("TBD"), row 6 ("lbs. TBD"), row 10',
      'blank here while another column gives a number, so left out as not in this product, on row 9 (Clip)',
    ])
  })
  it('the other model, by its own column', async () => {
    const r = await read(LIST, { ...ROLES, Small: '', Large: 'quantity' })
    expect(inputsOf(r).map((i) => [i.label, i.quantity ?? null])).toEqual([
      ['Sheet metal', null], ['Rail', '450'], ['Tape', null], ['Paint', null], ['Screw', '8'], ['Foot', '4'], ['Clip', '2'], ['Insert', null], ['Fan', '3']])
  })
  it('a row with a name and a price only, and no amount, is no part: a heading, a total or a charge, and it is named', async () => {
    const r = await read(table('Part No,Description,Qty,Unit Price', 'B-1,Bolt,2,0.10', ',Shipping,,20.00', ',Estimated total,,20.20', 'B-2,Glue,,3.00'), { 'Part No': 'part_number', Description: 'description', Qty: 'quantity', 'Unit Price': 'unit_price' })
    expect(inputsOf(r).map((i) => [i.label, i.quantity ?? null])).toEqual([['Bolt', '2'], ['Glue', null]])
    expect(r.read.flags.map((f) => f.text)).toContain('no amount and nothing but a name, so left out as no part, on row 3 (Shipping), row 4 (Estimated total)')
  })
  it('a column with no amount in it at all is the wrong column: nothing is read from it', async () => {
    const r = await read(table('Part No,Description,Vendor,Qty', 'B-1,Bolt,Acme,2', 'B-2,Glue,Zenith,1'), { 'Part No': 'part_number', Description: 'description', Vendor: 'quantity' })
    expect(r.read.lines).toEqual([])
  })
  it('a list that counts by marks keeps the part that has none on the drawing', async () => {
    const r = await read(table('Comment,Designator,Footprint,JLCPCB Part', '100nF,"C1, C2",0402,C1525', 'Bare board,,100x80,PCB-7'), { Comment: 'name', Designator: 'reference_designators', 'JLCPCB Part': 'supplier_part_number' })
    expect(inputsOf(r).map((i) => [i.label, i.quantity ?? null])).toEqual([['100nF', '2'], ['Bare board', null]])
  })
})

describe('a length with its word for length', () => {
  it.each([['325.4mm L', 325.4, 'mm'], ['2 m long', 2, 'm'], ['12 in. length', 12, 'in'], ['L=40 mm', 40, 'mm'], ['1.5 m', 1.5, 'm']])('%s', (cell, n, unit) => expect(amountIn(cell)).toEqual({ n, unit }))
  it.each([['1 kit', 1, 'kit'], ['4*\n4X5mm + bushings\nor\n4X3mm without bushing', 4, ''], ['6*\nor\n(4 x 5mm)\n+ (2 X 3mm)', 6, ''], ['2\npcs', 2, ''], ['100\nmm', 100, 'mm']])('%s', (cell, n, unit) => expect(amountIn(cell)).toEqual({ n, unit }))
  it.each(['1\n2\n3', '2\nor 3', '2 or\n3', '5\nm of cable', 'see note\n4'])('%s: more than one number, or a unit further on, is not read', (cell) => expect(amountIn(cell)).toBeNull())
  it.each(['TBD', '2 or 3', 'lbs. TBD', 'M3', '5 L long', 'as needed'])('%s is no amount', (cell) => expect(amountIn(cell)).toBeNull())
})

describe('one list of several products', () => {
  it('takes a part\'s description when no column holds its name, an amount with its unit, and no part with 0', async () => {
    const r = await read(table('Product,Description,Qty,Unit', 'Lamp,Shade,1,', 'Lamp,Cable,1.5 m,', 'Lamp,Spare bulb,0,', 'Lamp,Glue,TBD,', 'Stand,Foot,3 pcs,'), { Product: 'product', Description: 'description', Qty: 'quantity', Unit: 'unit' })
    const m = odooModel({ boms: r as any }, {})
    const said = (id: string) => { const x = evaluate(m, id, { asOf: '2026-12-25' }); return [...x.operations.flatMap((o) => o.inputs), ...x.unallocated].map((i) => [i.label, i.quantity ?? null, i.unit]) }
    expect(said('lamp')).toEqual([['Shade', '1', 'piece'], ['Cable', '1.5', 'm'], ['Glue', null, 'piece']])
    expect(said('stand')).toEqual([['Foot', '3', 'piece']])
    expect(r.read.flags.map((f) => f.text)).toEqual(['a quantity of 0, so not a part of the product, on row 4 (Spare bulb)', 'no quantity stated, so not counted: a.csv row 5: Glue ("TBD")'])
  })
})
