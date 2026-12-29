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

/** Its frame, its board and its cables are three lists, and none names another. */
describe("a product's other lists", () => {
  const said = (to: Record<string, string>, lists: unknown[], joins: unknown[] = []) => call(co, 'GET', `/joins?${new URLSearchParams({ ...to, lists: JSON.stringify(lists), joins: JSON.stringify(joins) })}`).then((r) => ok(r).lists as any[])
  let frame: string, board: string, face: string, cables: string
  beforeAll(async () => {
    co = await company('Side lists')
    frame = await drop('rover frame.csv', HEAD, 'FR-1,Steel frame,1,40.00', 'WL-1,Wheel,4,5.00', 'M3-8,Screw M3x8,12,0.10')
    board = await drop('BOM_control-board.csv', 'Part Number,Description,Qty,Unit Price,Maker', 'C-1,Capacitor 100nF,6,0.02,A', 'R-1,Resistor 10k,4,0.01,A', 'U-1,Driver chip,1,2.00,B', 'J-1,Header 5 pin,2,0.30,C', 'Q-1,Mosfet,6,0.50,C')
    face = await drop('board top.csv', 'Part Number,Description,Qty,Unit Price,Side', 'C-1,Capacitor 100nF,2,0.02,top', 'R-1,Resistor 10k,1,0.01,top', 'U-1,Driver chip,1,2.00,top', 'J-1,Header 5 pin,2,0.30,top', 'Q-1,Mosfet,3,0.50,top')
    cables = await drop('cables.csv', 'Part Number,Description,Qty,Colour', 'CB-1,Cable to motor,4,red', 'CB-2,Cable to battery,1,black', 'CB-3,Cable to panel,2,blue')
  })
  const boardList = (over = {}) => ({ fileId: board, name: 'Control board', amount: '1', ...over })

  it('are offered by name, and none goes in unless it is ticked', async () => {
    const o = ok(await call(co, 'GET', `/joins?list=${frame}`))
    expect([o.parts, o.lists.map((l: any) => l.called)]).toEqual([[], ['Control board', 'Board top', 'Cables']])
    const alone = ok(await call(co, 'POST', '/products', { from: 'parts-list', name: 'Rover, frame only', listFileId: frame })).products[0].id
    expect([await cost(alone), (await files(alone)).length]).toEqual([61.2, 1])
  })

  it('are said before they are added, each weighed against the ones ticked before it, and go in as assemblies', async () => {
    const lists = [boardList({ amount: '2' }), { fileId: face, name: 'Board top', amount: '1' }, { fileId: cables, name: 'Cables', amount: '1' }]
    const what = await said({ list: frame }, lists)
    expect(what.map((w) => [w.lines, w.pieces, w.not ?? null])).toEqual([[5, 19, null], [0, 0, 'all 5 parts on board top.csv are in Control board already, in the same amounts or more, so adding it would count them twice'], [3, 7, null]])
    expect(what[2].said).toEqual(['none of its parts has a price, so it adds nothing to the cost until they do'])
    const refused = await call(co, 'POST', '/products', { from: 'parts-list', name: 'Rover, twice', listFileId: frame, lists })
    expect([refused.status, refused.json.error]).toEqual([400, what[1].not])
    const id = ok(await call(co, 'POST', '/products', { from: 'parts-list', name: 'Rover', listFileId: frame, lists: [lists[0], lists[2]] })).products[0].id, p = await page(id)
    // 40 + 20 + 1.20, and 2 x (0.12 + 0.04 + 2.00 + 0.60 + 3.00)
    expect(await cost(id)).toBe(72.72)
    expect(p.versions[0].note).toBe('built from rover frame.csv; 2 of Control board from BOM_control-board.csv; Cables from cables.csv')
    expect((await files(id)).map((f: any) => `d${f.document_id}`)).toEqual([frame, board, cables])
    expect([p.explosion.pieces, p.explosion.rows.length]).toEqual([String(17 + 38 + 7), 11])
  })

  it('one is added later as a new version, once, and a stale page or an open draft is refused', async () => {
    const id = ok(await call(co, 'POST', '/products', { from: 'parts-list', name: 'Rover, later', listFileId: frame })).products[0].id, rev = (await page(id)).product.revision
    const out = ok(await call(co, 'POST', `/products/${id}/list`, { ...boardList(), rev }))
    expect([Number(out.answer.saved.cost), out.versions.at(-1).version, out.versions.at(-1).note, out.alsoSaved]).toEqual([66.96, 2, 'added Control board from BOM_control-board.csv', []])
    expect(await cost(id)).toBe(66.96)
    const stale = await call(co, 'POST', `/products/${id}/list`, { fileId: cables, name: 'Cables', amount: '1', rev }), again = await call(co, 'POST', `/products/${id}/list`, boardList({ name: 'Second board' }))
    expect([stale.status, again.status, again.json.error]).toEqual([409, 400, 'BOM_control-board.csv is in this product already'])
    for (const [over, why] of [[{ fileId: cables, name: ' ' }, 'say what cables.csv is a list of'], [{ fileId: cables, name: 'Cables', amount: '0' }, 'say how many of Cables go into one product, as a whole number'], [{ fileId: cables, name: 'Wheel' }, 'the product has a part called Wheel already. If this is its list, put it inside that part; if it is not, give it another name']] as const) {
      const res = await call(co, 'POST', `/products/${id}/list`, { ...boardList(), ...over })
      expect([res.status, res.json.error]).toEqual([400, why])
    }
    const input = (await page(id)).answer.saved.operations[0].inputs[0]
    ok(await call(co, 'POST', `/products/${id}/edit`, { action: 'setQuantity', args: { inputId: input.inputId, quantity: '2' } }))
    const drafted = await call(co, 'POST', `/products/${id}/list`, { fileId: cables, name: 'Cables', amount: '1' })
    expect([drafted.status, drafted.json.error]).toEqual([400, 'Rover, later has an open draft: save or discard it first'])
    expect((await page(id)).versions.length).toBe(2)
  })

  it('two products may each have a control board of their own, and one is not the other', async () => {
    const make = async (name: string, fileId: string) => ok(await call(co, 'POST', '/products', { from: 'parts-list', name, listFileId: frame, lists: [{ fileId, name: 'Main board', amount: '1' }] })).products[0].id as string
    const a = await make('Rover A', board), b = await make('Rover B', face)
    expect([await cost(a), await cost(b)]).toEqual([66.96, 65.35])
    const out = ok(await call(co, 'POST', `/products/${b}/list`, { fileId: cables, name: 'Cables', amount: '1' }))
    expect([out.alsoSaved, await cost(a), await cost(b), (await page(a)).versions.length]).toEqual([[], 66.96, 65.35, 1])
  })

  it('a list matched to a part is not also added beside it', async () => {
    const main = await drop('gate.csv', 'Part Number,Description,Qty,Unit Price,Finish', 'GT-1,Gate frame,1,30.00,zinc', 'CB-9,Control board,1,9.00,none', 'BT-3,Hex bolt,8,0.10,zinc')
    const itemId = ok(await call(co, 'GET', `/joins?list=${main}`)).parts.find((p: any) => p.code === 'CB-9')?.itemId ?? ok(await call(co, 'GET', `/joins?list=${main}`)).others.find((p: any) => p.code === 'CB-9').itemId
    expect((await said({ list: main }, [boardList({ name: 'Board' })], [{ itemId, fileId: board }]))[0].not).toBe('BOM_control-board.csv is in this product already')
    expect((await said({ list: main }, [boardList()]))[0].not).toContain('the product has a part called Control board already')
  })
})
