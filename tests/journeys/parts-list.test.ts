/**
 * T3: an ordinary parts list from its drop on Records to a product, on the database: proposed, confirmed, put right by
 * the person when the app could not tell, and a list with no price makes a product whose cost is not known, never $0.
 * The mains lead is made up here.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { company, request, type Company } from './support'

const call = (ctx: Company, method: 'GET' | 'POST', p: string, body?: unknown, file?: { buf: Buffer; name: string }): Promise<any> => request(ctx, { method, path: p.split('/').filter(Boolean), body, query: {}, ...(file ? { file } : {}) } as any)
const ok = (res: any) => { expect(res.status, JSON.stringify(res.json)).toBe(200); return res.json as any }
let co: Company
const drop = async (name: string, ...rows: string[]) => ok(await call(co, 'POST', '/files', undefined, { buf: Buffer.from(rows.join('\n')), name })).file.id as string
const open = (id: string) => call(co, 'GET', `/files/${id}`).then(ok)
const confirm = (id: string, kind: string, roles: Record<string, string>) => call(co, 'POST', `/files/${id}/answers`, { answers: { confirm_columns: JSON.stringify({ kind, roles }) } })

describe('an ordinary parts list on Records', () => {
  beforeAll(async () => { co = await company('Lists') })

  it('no price: read, confirmed, and a product whose cost is not known', async () => {
    const id = await drop('lead.tsv', 'Id\tDescription\tQty\tUnit\tDesignators', '1\tCable\t0.75\tm\tW1', '2\tPlug\t2\t\tP1, P2')
    const { reading } = await open(id)
    expect([reading.kind, reading.cells.Qty]).toEqual(['bom', '0.75'])
    for (const role of ['quantity', 'unit', 'unit_price', 'extended_price', 'part_number', 'group']) expect(reading.choices.map((c: any) => c.role)).toContain(role)
    expect(reading.columns.map((c: any) => c.as)).not.toContain('energy used')
    expect(ok(await confirm(id, reading.kind, reading.roles)).result.read.lines.length).toBe(2)
    const made = ok(await call(co, 'POST', '/products', { from: 'parts-list', name: 'Mains lead', listFileId: id })).products[0].id
    const row = ok(await call(co, 'GET', '/products')).products.find((p: any) => p.id === made)
    expect([row.cost, row.check.figures.cost.said, row.notCounted]).toEqual([null, 'no cost counted', 2])
    const page = ok(await call(co, 'GET', `/products/${made}`))
    expect(page.answer.saved.operations[0].inputs.map((i: any) => [i.label, i.quantity, i.unit, i.cost])).toEqual([['Cable', '0.75', 'm', null], ['Plug', '2', 'piece', null]])
  })

  it('a file the app could not tell is asked about: nothing is proposed, and the person says what it is and what each column holds', async () => {
    const id = await drop('stueckliste.csv', 'Bezeichnung,Anzahl,Preis', 'Schraube,4,0.10', 'Mutter,2,0.05')
    const { reading, kinds, file } = await open(id)
    expect([reading.kind, reading.columns, reading.unused]).toEqual([null, [], ['Bezeichnung', 'Anzahl', 'Preis']])
    expect(reading.sure).toBe('We could not tell what this file is. Say what it is, then check each column.')
    expect(file.stage).toBe('needs you')
    const bom = kinds.find((k: any) => k.kind === 'bom')
    expect(bom.words).toBe('a parts list')
    const short = await confirm(id, 'bom', { Bezeichnung: 'name' })
    expect([short.status, short.json.error]).toEqual([400, 'Say which column holds how many of the part go into one.'])
    const read = ok(await confirm(id, 'bom', { Bezeichnung: 'name', Anzahl: 'quantity', Preis: 'unit_price' })).result.read
    expect([read.lines.length, read.totals]).toEqual([2, { units: 6, amount: 0.5 }])
    const made = ok(await call(co, 'POST', '/products', { from: 'parts-list', name: 'Fixing set', listFileId: id })).products[0].id
    // 4 x 0.10 + 2 x 0.05
    expect(ok(await call(co, 'GET', `/products/${made}`)).answer.saved.cost).toBe('0.5')
  })

  it('a second file of the same columns is read as the person said, unasked', async () => {
    const f = await open(await drop('stueckliste-2.csv', 'Bezeichnung,Anzahl,Preis', 'Dübel,10,0.02'))
    expect([f.reading, f.result.kind.value, f.result.read.totals]).toEqual([null, 'bom', { units: 10, amount: 0.2 }])
  })

  it('a file that is none of the kinds is kept, and nothing is read from it', async () => {
    const id = await drop('colours.csv', 'Name,Count', 'Red,4', 'Blue,5')
    const out = ok(await confirm(id, 'unknown', {}))
    expect([out.result.kind.value, out.result.read.lines.length, out.file.stage]).toEqual(['unknown', 0, 'received'])
  })

  it('a row with no name goes by what else it says, and a row that says nothing is asked about before a product is made', async () => {
    const head = 'Qty,Value,Part No,Designators,Mfr Part No,Description,Unit Price'
    const id = await drop('board.csv', head, '2,,,"C1, C2",,,0.10', '4,,BR-7,"D1, D2, D3, D4",,,0.05', '1,,-,-,LM317T,,0.60', '3,10k,n/a,,,Resistor,0.02', '5,,,,,,0.30', '15,,,,,,')
    const { reading } = await open(id)
    const read = ok(await confirm(id, reading.kind, reading.roles)).result
    expect(read.asked.map((q: any) => [q.text, q.proposed])).toEqual([
      ['Row 6 has a quantity of 5 and does not say what the part is. What is it called?', ''],
      ['Row 7 has a quantity of 15 and does not say what the part is. What is it called?', 'not a part'],
    ])
    const make = (name: string) => call(co, 'POST', '/products', { from: 'parts-list', name, listFileId: id })
    const early = await make('Board')
    expect([early.status, early.json.error]).toEqual([400, 'board.csv does not say what the part is on rows 6, 7. Open it on Records and say what each one is called, then make the product'])
    const say = (answers: Record<string, string>) => call(co, 'POST', `/files/${id}/answers`, { answers }).then(ok)
    // A blank is no answer: the row is still asked about.
    expect((await say({ [read.asked[0].code]: ' ' })).result.asked.length).toBe(2)
    const after = (await say({ [read.asked[0].code]: 'Spacer', [read.asked[1].code]: 'Not a part.' })).result
    expect([after.asked, after.read.lines.length, after.read.totals.units]).toEqual([[], 5, 15])
    const page = ok(await call(co, 'GET', `/products/${ok(await make('Board')).products[0].id}`)).answer.saved
    expect(page.operations[0].inputs.map((i: any) => [i.label, i.quantity])).toEqual([['C1, C2', '2'], ['BR-7', '4'], ['LM317T', '1'], ['10k', '3'], ['Spacer', '5']])
    // By hand: 2 x 0.10 + 4 x 0.05 + 1 x 0.60 + 3 x 0.02 + 5 x 0.30 = 0.20 + 0.20 + 0.60 + 0.06 + 1.50
    expect(page.cost).toBe('2.56')
    // The next board of the same columns has its own part on row 6, so it is asked again.
    const next = await open(await drop('board-2.csv', head, '1,,,R1,,,0.01', '1,,,R2,,,0.01', '1,,,R3,,,0.01', '1,,,R4,,,0.01', '2,,,,,,0.20'))
    expect(next.result.asked.map((q: any) => q.text)).toEqual(['Row 6 has a quantity of 2 and does not say what the part is. What is it called?'])
  })

  it('rows unlike the others are asked about before a product is made, and what the person leaves out is in no figure', async () => {
    const id = await drop('feeder.csv', 'Quantity,Part Number,Part Name,Description,Unit Cost', '1,2001,Top,Top cover,2.20', '2,2002,Foot,Rubber foot,0.10', '1,2003,Plug,End plug,0.05', '1,2004,Plate,Front plate,3.50', '4,2005,Screw,M3 x 8,0.02', '1,,,Freight Front Plate,0.50', '1,freight,,,6.00')
    const { reading } = await open(id)
    const read = ok(await confirm(id, reading.kind, reading.roles)).result
    expect(read.asked.map((q: any) => [q.text, q.proposed])).toEqual([['2 rows do not look like the others on this list. Which are parts of the product?', 'not a part: 7, 8']])
    const make = () => call(co, 'POST', '/products', { from: 'parts-list', name: 'Feeder', listFileId: id })
    const early = await make()
    expect([early.status, early.json.error]).toEqual([400, 'feeder.csv has 2 rows that do not look like the others. Open it on Records and say which are parts, then make the product'])
    const after = ok(await call(co, 'POST', `/files/${id}/answers`, { answers: { [read.asked[0].code]: read.asked[0].proposed } })).result
    expect([after.asked, after.read.notes]).toEqual([[], ['left out, as the person said: row 7 (Freight Front Plate), row 8 (freight)']])
    const page = ok(await call(co, 'GET', `/products/${ok(await make()).products[0].id}`)).answer.saved
    expect(page.operations[0].inputs.map((i: any) => [i.label, i.quantity])).toEqual([['Top', '1'], ['Foot', '2'], ['Plug', '1'], ['Plate', '1'], ['Screw', '4']])
    // By hand: 2.20 + 2 x 0.10 + 0.05 + 3.50 + 4 x 0.02 = 6.03, and none of the 6.50 of freight.
    expect(page.cost).toBe('6.03')
  })

  it('a list with levels: asked once what the amounts inside an assembly are for, and the next file of the layout is not', async () => {
    const head = 'Level,Part Number,Description,Qty,Unit Price', cart = ['1,W-1,Wheel set,4,', '2,W-2,Tyre,1,3.00', '2,W-3,Bearing,2,0.50', '1,F-5,Deck,1,9.00']
    const id = await drop('cart.csv', head, ...cart)
    const { reading } = await open(id)
    const read = ok(await confirm(id, reading.kind, reading.roles)).result
    expect(read.asked.map((q: any) => [q.code, q.proposed])).toEqual([['inside_amounts', 'for one of it']])
    const make = (name: string, listFileId: string) => call(co, 'POST', '/products', { from: 'parts-list', name, listFileId })
    const early = await make('Cart', id)
    expect([early.status, early.json.error]).toEqual([400, 'cart.csv takes more than one of an assembly. Open it on Records and say whether the amounts inside it are for one assembly or for all of them, then make the product'])
    const after = ok(await call(co, 'POST', `/files/${id}/answers`, { answers: { inside_amounts: read.asked[0].proposed } })).result
    expect([after.asked, after.read.totals]).toEqual([[], { units: 13, amount: 25 }])
    const products = ok(await make('Cart', id)).products
    const page = ok(await call(co, 'GET', `/products/${products[products.length - 1].id}`)).answer.saved
    expect(page.operations[0].inputs.map((i: any) => [i.label, i.quantity, i.cost])).toEqual([['Deck', '1', '9'], ['Wheel set', '4', '16']])
    // By hand: 4 x (3.00 + 2 x 0.50) + 9.00
    expect(page.cost).toBe('25')
    const next = await open(await drop('cart-2.csv', head, ...cart.map((r) => r.replace('Wheel set,4', 'Wheel set,6'))))
    expect([next.result.asked, next.result.read.totals]).toEqual([[], { units: 19, amount: 33 }])
  })
})
