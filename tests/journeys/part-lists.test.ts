/**
 * A part's own list, on the database: matched when a product is made from its parts list, joined only where the person
 * said yes, or added later as a new version. The lists are made up here, in the shape of LulzBot's and Connect-1's.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { company, query, request, type Company } from './support'

const call = (ctx: Company, method: 'GET' | 'POST', p: string, body?: unknown, file?: { buf: Buffer; name: string }): Promise<any> => { const [path, qs] = p.split('?'); return request(ctx, { method, path: path.split('/').filter(Boolean), body, query: Object.fromEntries(new URLSearchParams(qs ?? '')), ...(file ? { file } : {}) } as any) }
const ok = (res: any) => { expect(res.status, JSON.stringify(res.json)).toBe(200); return res.json as any }
let co: Company
/** Drop a list, confirm the columns as they are proposed, and say the amounts inside an assembly are for one of it. */
async function drop(name: string, ...rows: string[]): Promise<string> {
  const id = ok(await call(co, 'POST', '/files', undefined, { buf: Buffer.from(rows.join('\n')), name })).file.id as string, { reading } = ok(await call(co, 'GET', `/files/${id}`))
  const read = reading ? ok(await call(co, 'POST', `/files/${id}/answers`, { answers: { confirm_columns: JSON.stringify({ kind: reading.kind, roles: reading.roles }) } })).result : null
  if (read?.asked.some((q: any) => q.code === 'inside_amounts')) ok(await call(co, 'POST', `/files/${id}/answers`, { answers: { inside_amounts: 'for one of it' } }))
  return id
}
const page = (id: string) => call(co, 'GET', `/products/${id}`).then(ok)
const cost = async (id: string) => Number((await page(id)).answer.saved.cost)
const files = (key: string) => query(co, `SELECT d.document_id, d.role FROM product_documents d JOIN products p ON p.item_id = d.item_id WHERE p.org_id = ? AND p.product_key = ? ORDER BY d.seq`, [co.orgId, key])
const HEAD = 'Part Number,Description,Qty,Unit Price'

describe("a part's own list", () => {
  let main: string, harness: string, other: string
  beforeAll(async () => {
    co = await company('Part lists')
    main = await drop('gate.csv', HEAD, 'FR-100,Steel frame,1,40.00', 'WH-200,Wire harness,5,9.00', 'BT-300,Hex bolt M6,12,0.10')
    harness = await drop('WH-200 harness.csv', 'Part Number,Description,Qty,Unit Price,Maker', 'CN-1,Connector housing,2,0.50,A', 'PN-2,Crimp pin,8,0.05,B', 'BT-300,Hex bolt M6,1,0.10,C')
    other = await drop('lamp.csv', 'Part Number,Description,Qty,Unit Price,Colour', 'LP-1,Lamp body,1,6.00,Red', 'LP-2,Lamp cover,1,2.00,Blue', 'LP-3,Lamp bulb,1,1.00,Clear')
  })

  it('is put forward by its number, with what joining it would do, and is not joined unless the person says so', async () => {
    const o = ok(await call(co, 'GET', `/joins?list=${main}`))
    expect(o.parts.map((p: any) => [p.code, p.takes, p.by.map((b: any) => [b.on, b.choice.fileId, b.lines, b.pieces])])).toEqual([['WH-200', '5', [['number', harness, 3, 11]]]])
    expect(o.parts[0].by[0].said[0]).toBe('its parts come to $1.50, counted in place of its own $9.00')
    expect(o.lists.map((l: any) => l.fileId).sort()).toEqual([harness, other].sort())
    const left = ok(await call(co, 'POST', '/products', { from: 'parts-list', name: 'Gate, left whole', listFileId: main })).products[0].id
    expect([await cost(left), (await files(left)).length]).toEqual([86.2, 1])
    const joined = ok(await call(co, 'POST', '/products', { from: 'parts-list', name: 'Gate, joined', listFileId: main, joins: [{ itemId: o.parts[0].itemId, fileId: harness }] })).products[0].id
    // 40 + 5 x (2 x 0.50 + 8 x 0.05 + 0.10) + 12 x 0.10
    expect(await cost(joined)).toBe(48.7)
    expect((await files(joined)).map((f: any) => [`d${f.document_id}`, f.role])).toEqual([[main, 'built_from'], [harness, 'built_from']])
    expect((await page(joined)).versions[0].note).toBe('built from gate.csv; the parts of Wire harness from WH-200 harness.csv')
    // The other product still takes the harness whole: one product's join is not the other's.
    expect(await cost(left)).toBe(86.2)
  })

  it('is added later as a new version, once, by the person who read the product last', async () => {
    const id = ok(await call(co, 'POST', '/products', { from: 'parts-list', name: 'Gate, later', listFileId: main })).products[0].id, before = await page(id)
    const o = ok(await call(co, 'GET', `/joins?product=${id}`)), itemId = o.parts[0].itemId
    expect(ok(await call(co, 'GET', `/joins?product=${id}&item=${encodeURIComponent(itemId)}&file=${harness}`))).toMatchObject({ lines: 3, pieces: 11 })
    const out = ok(await call(co, 'POST', `/products/${id}/join`, { itemId, fileId: harness, rev: before.product.revision }))
    expect([Number(out.answer.saved.cost), out.versions.at(-1).version, out.versions.at(-1).note]).toEqual([48.7, 2, 'added the parts of Wire harness from WH-200 harness.csv'])
    expect(await cost(id)).toBe(48.7)
    expect((await files(id)).map((f: any) => [`d${f.document_id}`, f.role])).toEqual([[main, 'built_from'], [harness, 'built_from']])
    const stale = await call(co, 'POST', `/products/${id}/join`, { itemId, fileId: other, rev: before.product.revision })
    expect([stale.status, stale.json.error]).toEqual([409, expect.stringContaining('changed since you opened it')])
    // Again, now that it is in: it is named as in the product already, not put forward, and asking by hand is refused.
    const again = ok(await call(co, 'GET', `/joins?product=${id}`))
    expect([again.parts, again.lists.find((l: any) => l.fileId === harness).aside]).toEqual([[], 'in this product already'])
    const made = again.others.find((x: any) => x.code === 'WH-200').itemId
    const twice = await call(co, 'POST', `/products/${id}/join`, { itemId: made, fileId: harness })
    expect([twice.status, twice.json.error]).toEqual([400, 'all 3 parts on WH-200 harness.csv are already inside Wire harness, so joining it would count them twice'])
  })

  it('waits for an open draft to be saved or discarded', async () => {
    const id = ok(await call(co, 'POST', '/products', { from: 'parts-list', name: 'Gate, drafted', listFileId: main })).products[0].id, p = await page(id), input = p.answer.saved.operations[0].inputs[0]
    ok(await call(co, 'POST', `/products/${id}/edit`, { action: 'setQuantity', args: { inputId: input.inputId, quantity: '2' } }))
    const res = await call(co, 'POST', `/products/${id}/join`, { itemId: ok(await call(co, 'GET', `/joins?product=${id}`)).parts[0].itemId, fileId: harness })
    expect([res.status, res.json.error]).toEqual([400, 'Gate, drafted has an open draft: save or discard it first'])
  })

  it('goes into an assembly that holds only its bare board, and into every product that makes the same one', async () => {
    const levels = await drop('radio.csv', 'Level,Part Number,Description,Qty', '1,RD-1,Radio,1', '2,PA-10,Main PCBA,2', '3,PB-10,Main PCB,1', '2,CS-1,Case,1', '2,SC-1,Case screw,4'), board = await drop('main board.csv', 'Reference,Part Number,Description,Qty', '"R1,R2",RS-1,Resistor 10k,2', '"C1,C2,C3",CP-1,Capacitor 1uF,3', 'U1,IC-1,Voltage regulator,1')
    const make = async (name: string) => ok(await call(co, 'POST', '/products', { from: 'parts-list', name, listFileId: levels })).products[0].id as string
    const a = await make('Radio A'), b = await make('Radio B'), o = ok(await call(co, 'GET', `/joins?product=${a}`)), pcba = o.parts.find((p: any) => p.code === 'PA-10')
    // Nothing on the board's list says it is this board's: the part is named, and the list is the person's to choose.
    expect([pcba.by, pcba.inside]).toEqual([[], 1])
    const what = ok(await call(co, 'GET', `/joins?product=${a}&item=${pcba.itemId}&file=${board}`))
    expect([what.lines, what.pieces, what.said.at(-1)]).toEqual([3, 6, 'Radio B makes this part too, and gets the same parts as a new version'])
    const out = ok(await call(co, 'POST', `/products/${a}/join`, { itemId: pcba.itemId, fileId: board }))
    expect(out.alsoSaved).toEqual(['Radio B'])
    for (const id of [a, b]) {
      const p = await page(id), inside = Object.values<any>(p.model.recipes).find((r) => r.itemId === pcba.itemId).operations[0].inputs.map((i: any) => [i.label, Number(i.quantity)])
      expect([p.versions.length, inside]).toEqual([2, [['Main PCB', 1], ['Resistor 10k', 2], ['Capacitor 1uF', 3], ['Voltage regulator', 1]]])
    }
  })

  it('a list that still asks something is named as waiting, and joining it is refused in words', async () => {
    const id = ok(await call(co, 'POST', '/files', undefined, { buf: Buffer.from('Part Number,Description,Qty,Unit Price,Bin\nAA-1,Spacer,2,0.10,4\nAA-2,Washer,3,0.10,5\nAA-3,Clip,1,0.10,6'), name: 'spacers.csv' })).file.id
    expect(ok(await call(co, 'GET', `/joins?list=${main}`)).waiting.map((w: any) => w.file)).toEqual(['spacers.csv'])
    const res = await call(co, 'POST', '/products', { from: 'parts-list', name: 'Gate, too soon', listFileId: main, joins: [{ itemId: 'WH-200', fileId: id }] })
    expect([res.status, res.json.error]).toEqual([400, expect.stringContaining('spacers.csv is waiting for its confirmation')])
  })
})
