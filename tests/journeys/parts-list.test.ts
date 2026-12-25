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
    const { reading, file } = await open(id)
    expect([reading.kind, reading.columns, reading.unused]).toEqual([null, [], ['Bezeichnung', 'Anzahl', 'Preis']])
    expect(reading.sure).toBe('We could not tell what this file is. Say what it is, then check each column.')
    expect(file.stage).toBe('needs you')
    const bom = reading.kinds.find((k: any) => k.kind === 'bom')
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
})
