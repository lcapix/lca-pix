/**
 * Rows of a parts list that do not look like its others (docs/testing/v2-sprint/T6-closed-file-5.md): each is shown to the
 * person with the reader's view of it, in one question, and nothing is made from the list until they say which are parts.
 * The tables are made up, small enough to count by hand.
 */
import { describe, expect, it } from 'vitest'
import { answer, intake, type IntakeContext } from '@/lib/intake'
import { isCharge, oddAnswer, rowsDecided } from '@/lib/intake/odd'
import { partsListModel } from '@/lib/intake/map'
import { partName, told } from '@/lib/intake/parts-list'
import { profile, toTable } from '@/lib/intake/table'
import { proposeKind, proposeRoles } from '@/lib/intake/rules'

const context = (): IntakeContext => {
  const mem = new Map<string, string>()
  return { company: 'c', kept: new Set(), memory: { get: (c, l, q) => mem.get(`${c}|${l}|${q}`), set: (c, l, q, a) => void mem.set(`${c}|${l}|${q}`, a) } }
}
const table = (...rows: string[]) => Buffer.from(rows.join('\n'))
/** Read with the columns proposed; `say` answers the question about odd rows, or takes its proposals ('as proposed'). */
async function read(buf: Buffer, say?: string, name = 'a.csv') {
  const ctx = context(), again = () => intake(buf, name, { ...ctx, kept: new Set() })
  const first = await again()
  answer(ctx, first, { confirm_columns: first.asked[0].proposed })
  const second = await again(), q = second.asked.find((x) => x.code.startsWith('odd_rows'))
  if (!q || say === undefined) return { r: second, q }
  answer(ctx, second, { [q.code]: say === 'as proposed' ? q.proposed : say })
  return { r: await again(), q }
}
const names = (r: Awaited<ReturnType<typeof read>>['r']) => r.read.lines.map((l) => told(l.fields.name) || partName(l.fields))
const views = (q: Awaited<ReturnType<typeof read>>['q']) => Object.entries(q?.proposals ?? {}).map(([ref, v]) => [ref.replace('a.csv ', ''), v.value, v.reason])

describe('what a charge is called', () => {
  it('a charge or a service, in English and in other languages, by its own words', () => {
    for (const s of ['Freight', 'freight', 'Freight Injection molding', 'Shipping', 'Shipping & handling', 'Estimated shipping cost', 'DHL shipping', 'Shipping to US', 'Delivery charge', 'Sales tax (8%)', 'VAT 20%', 'Import duties', 'Labour', 'Labor cost', 'Assembly cost', 'Tooling', 'Tooling cost', 'Setup fee', 'Discount', 'Versandkosten', 'Gastos de envío', 'Mano de obra', 'Frais de port', 'IVA'])
      expect([s, isCharge(s)]).toEqual([s, true])
  })
  it('a thing whose name holds such a word is a thing', () => {
    for (const s of ['Shipping box', 'Freight container', 'Heavy duty hinge', 'PCB assembly', 'Laser cut plate', 'IC CHARGER NVDC-1 USB I2C', '3D printing resin', 'Delivery tube', 'Handle', 'Tax stamp holder', 'Raspberry Pi 4', 'Service loop clip', 'Insurance label', 'M3 screws (free shipping)', 'Assembled hot end', 'Setup screw', 'Machined corner', '', undefined])
      expect([s, isCharge(s)]).toEqual([s, false])
  })
})

/** Three parts of 3 rows of charges, one part with no amount, and a total with no word beside it. */
const FREIGHT = table('Quantity,Part Number,Part Name,Description,Unit Cost (USD),Ext. Cost (USD)',
  '1,2001,Top,Top cover,2.20,2.20', '2,2002,Foot,Rubber foot,0.10,0.20', '1,2003,Plug,End plug,0.05,0.05', '1,2004,Plate,Front plate,3.50,3.50', '4,2005,Screw,M3 x 8,0.02,0.08',
  ',2006,Knob,,,', '1,,,Freight Injection molding,0.50,0.50', '1,freight,,,0.50,0.50', ',,,,,7.03')

describe('rows unlike the others are asked about in one question', () => {
  it('a charge among the parts is shown, and left out as the person says; a part with no amount stays', async () => {
    const { r, q } = await read(FREIGHT)
    expect(q!.text).toBe('2 rows do not look like the others on this list. Which are parts of the product?')
    expect(views(q)).toEqual([
      ['row 8', 'not a part', 'Freight Injection molding, amount 1: a charge by its name, and not a part'],
      ['row 9', 'not a part', 'freight, amount 1: a charge by its name, and not a part'],
    ])
    expect(r.status).toBe('stated')
    const { r: after } = await read(FREIGHT, 'as proposed')
    expect(after.asked).toEqual([])
    expect(names(after)).toEqual(['Top', 'Foot', 'Plug', 'Plate', 'Screw', 'Knob'])
    expect(after.read.notes).toEqual(['left out, as the person said: row 8 (Freight Injection molding), row 9 (freight)', 'left out, amounts of money with no name and no quantity, as a total is: row 10'])
    expect(after.read.flags.map((f) => f.text)).toEqual(['no amount in the file, so kept in the product as not known, and not counted, on row 7'])
    // By hand: 1 + 2 + 1 + 1 + 4 = 9 pieces; 2.20 + 0.20 + 0.05 + 3.50 + 0.08 = 6.03 dollars.
    expect(after.read.totals).toMatchObject({ units: 9, amount: 6.03 })
  })

  it('the person may say otherwise, row by row, and is asked again until every row is settled', async () => {
    const { r } = await read(FREIGHT, 'a part: 9; not a part: 8')
    expect([r.asked, names(r)]).toEqual([[], ['Top', 'Foot', 'Plug', 'Plate', 'Screw', 'Knob', 'freight']])
    const half = await read(FREIGHT, 'a part: 9')
    expect(half.r.asked.map((x) => x.proposed)).toEqual(['not a part: 8; a part: 9'])
    for (const nonsense of [' ', 'yes', '{}']) expect((await read(FREIGHT, nonsense)).r.asked.map((x) => x.proposed)).toEqual(['not a part: 8, 9'])
  })

  it('a part with no number where the others have one is shown, and taken as a part unless the person says not', async () => {
    const rows = Array.from({ length: 10 }, (_, i) => `Part ${String.fromCharCode(65 + i)},P-10${i},${i + 1}`)
    const { q } = await read(table('Name,Part Number,Qty', ...rows, 'Label,,1'))
    expect(views(q)).toEqual([['row 12', 'a part', 'Label, amount 1: it has no part number, and nearly every other row has one']])
    // Where many rows have no number, having none is nothing odd.
    expect((await read(table('Name,Part Number,Qty', ...rows, 'Label,,1', 'Glue,,1', 'Tape,,1'))).q).toBeUndefined()
  })

  it('a row with a name and nothing else can be put back as a part whose amount is not known', async () => {
    const list = table('Part Name,Material,Qty,Price', 'Plate,Steel,1,2.00', 'Foot,Rubber,4,0.10', 'Arm,Steel,2,1.50', 'Lid,Steel,1,1.00', 'Rod,Steel,1,0.80', 'Paint as customer asks,,,3.00')
    const { r, q } = await read(list)
    expect(names(r)).toHaveLength(5)
    expect(views(q).map((v) => v.slice(0, 2))).toEqual([['row 7', 'not a part']])
    const { r: after } = await read(list, 'a part: 7')
    expect(after.asked).toEqual([])
    expect([names(after)[5], after.read.lines[5].fields.quantity]).toEqual(['Paint as customer asks', undefined])
    expect(after.read.flags.map((f) => f.code)).toEqual(['no_quantity'])
  })

  it('of two options the first is taken and the other shown as not a part', async () => {
    const { q } = await read(table('Name,Qty,Notes', 'OPTION A: Bearing MR85,2,', 'OPTION B: Bearing MR95,2,', 'Shaft,1,', 'Knob,1,optional extra'))
    expect(views(q).map((v) => v.slice(0, 2))).toEqual([['row 2', 'a part'], ['row 3', 'not a part']])
  })

  it('a list whose rows are all alike is not asked about, and neither is what the file itself settles', async () => {
    const { r, q } = await read(table('Name,Part Number,Qty', 'Plate,A-1,1', 'Foot,A-2,4', 'Arm,A-3,0', 'Rod,A-4,DNP', 'Shipping,,', 'Total,,5'))
    // The arm is read with its 0, which the reading says is no part of this product.
    expect([q, names(r), r.read.lines.map((l) => l.fields.quantity)]).toEqual([undefined, ['Plate', 'Foot', 'Arm'], [1, 4, 0]])
    expect(r.read.flags.map((f) => f.code).sort()).toEqual(['no_part', 'not_fitted', 'zero_quantity'])
  })
})

describe('columns and names the fifth closed file showed', () => {
  const see = (csv: string) => { const t = toTable(Buffer.from(csv), 'a.csv'), ps = profile(t); return { kind: proposeKind(t, ps), roles: Object.fromEntries(Object.entries(proposeRoles(t, ps, 'bom')).map(([h, p]) => [h, p.value])) } }

  it('the price of one is the column that says so, never a cost paid once', () => {
    const both = see('Part Number,Name,Quantity,Fixed Cost (USD),Unit Cost (USD)\nP-1,Box,1,"$1,465.00",$1.01\nP-2,Tape,1,$200.00,$0.02\nP-3,Bag,1,$90.00,$0.20')
    expect([both.roles['Unit Cost (USD)'], both.roles['Fixed Cost (USD)']]).toEqual(['unit_price', undefined])
    expect(see('Part Number,Name,Quantity,Tooling cost\nP-1,Box,1,$465.00\nP-2,Tape,1,$200.00').roles['Tooling cost']).toBeUndefined()
    expect(both.kind.reason).toBe('a parts list: it has a column of part numbers and a column of quantities')
  })

  it('a part is called by the column that names it, never by what it is made of', async () => {
    for (const head of ['Component,Material,Quantity', 'Part Name,Material,Quantity', 'Item,Colour,Quantity', 'Component,Finish,Quantity']) {
      const { r } = await read(table(head, 'Long side plate,Steel,1', 'Foot,Rubber,4', ',Brass,2'))
      expect([head, r.read.lines.slice(0, 2).map((l) => [partName(l.fields), l.fields[/Material/.test(head) ? 'material' : 'details']])]).toEqual([head, [['Long side plate', 'Steel'], ['Foot', 'Rubber']]])
      // The brass thing has no name in the file: the person is asked, and it is not called "Brass".
      expect(r.asked.map((q) => q.text)).toEqual(['Row 4 has a quantity of 2 and does not say what the part is. What is it called?'])
    }
  })

  it('one name on two rows of a column headed "Part" is two lines; one number on two rows is one part', async () => {
    const parts = async (...rows: string[]) => { const { r } = await read(table('Part,Quantity,Note', ...rows)); return partsListModel(r, { pack: 'pieces' }, { id: 'p', name: 'P' }) }
    const named = await parts('M4 x 12 screw,16,lid', 'Side plate,2,', 'M4 x 12 screw,16,base')
    expect(Object.values(named.items).filter((i) => i.category === 'part').map((i) => i.name)).toEqual(['M4 x 12 screw (row 2)', 'Side plate', 'M4 x 12 screw (row 4)'])
    const coded = await parts('AB-100,16,lid', 'AB-200,2,', 'AB-100,16,base')
    expect(Object.values(coded.items).filter((i) => i.category === 'part')).toHaveLength(2)
  })
})

it('an answer reads back as it was given', () => {
  const rows = [{ row: 31, part: false }, { row: 7, part: true }, { row: 24, part: false }]
  expect(oddAnswer(rows)).toBe('not a part: 24, 31; a part: 7')
  expect([...rowsDecided(oddAnswer(rows))].sort((a, b) => a[0] - b[0])).toEqual([[7, true], [24, false], [31, false]])
  expect(rowsDecided(undefined).size).toBe(0)
})
