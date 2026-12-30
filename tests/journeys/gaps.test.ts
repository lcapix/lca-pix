/**
 * A product from a parts list to a carbon total (her yes of 2026-12-30), on the database: nothing shown under 95% of its
 * weight, then its weight, its parts' weights in one Save, its gaps filled in one confirm each, what is not part of it taken
 * off, and many parts weighed from 3D files read in the browser. Every sum is worked out on paper beside it.
 */
import { PICKED } from '@/lib/factors/uslci-picked'
import { pickOf } from '@/lib/workspace/weights'
import * as XLSX from 'xlsx'
import { beforeAll, describe, expect, it } from 'vitest'
import { company, query, request, type Company } from './support'

const call = (ctx: Company, method: 'GET' | 'POST', p: string, body?: unknown): Promise<any> => request(ctx, { method, path: p.split('/').filter(Boolean), body, query: {} } as any)
const ok = (res: any) => { expect(res.status, JSON.stringify(res.json)).toBe(200); return res.json as any }

let co: Company, id: string
const gaps = async () => ok(await call(co, 'GET', `/products/${id}/gaps`))
const part = (g: any, name: string) => g.parts.find((p: any) => p.name === name)
const versions = async () => ok(await call(co, 'GET', `/products/${id}`)).versions.length
const listed = async () => ok(await call(co, 'GET', '/products')).products.find((p: any) => p.id === id)

/** A product from a parts list dropped as a workbook, its questions answered as proposed. */
async function fromList(name: string, list: unknown[][]): Promise<string> {
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(list), 'BOM')
  const f = ok(await request(co, { method: 'POST', path: ['files'], file: { buf: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }), name: `${name}-bom.xlsx` } } as any))
  if (f.result.asked.length) ok(await call(co, 'POST', `/files/${f.file.id}/answers`, { answers: Object.fromEntries(f.result.asked.map((q: any) => [q.code, q.proposed])) }))
  return ok(await call(co, 'POST', '/products', { from: 'parts-list', listFileId: f.file.id, name })).products[0].id
}

describe('from a parts list to a carbon total, on the database', () => {
  beforeAll(async () => {
    co = await company('Gaps')
    const list = [['Part Number', 'Description', 'Quantity', 'Material'], ['1001', 'Frame', 2, 'Aluminum'], ['1002', 'Battery pack', 1, ''], ['1003', 'Drive motor', 4, ''], ['1004', 'Cover', 1, 'PETG-CF'], ['1005', 'Battery charger case', 1, ''], ['1006', 'Bracket plate', 6, 'Aluminum']]
    id = await fromList('Rover', list)
  })

  it('nothing counted, and each gap says what could fill it', async () => {
    const g = await gaps()
    expect([g.ready.ready, g.ready.why, g.ownKg, g.estimates]).toEqual([false, 'unmeasured', null, null])
    expect([part(g, 'Battery pack').fills[0].id, part(g, 'Drive motor').fills[0].id, part(g, 'Cover').fills[0].id, part(g, 'Frame').fills[0].kind]).toEqual(['battery_li', 'motor', 'cf_plastic', 'dataset'])
    expect(g.groups.find((x: any) => x.fill.kind === 'dataset').itemIds.length).toBe(2)
  })

  it('weights in one Save: one new version, a wrong one refuses them all, and the product\'s own goes the same way', async () => {
    const g = await gaps(), before = await versions()
    const w = (name: string, value: string, unit = 'kg') => ({ itemId: part(g, name).itemId, value, unit })
    expect((await call(co, 'POST', '/library/weights', { source: 'scale', rows: [w('Frame', '2'), w('Cover', 'heavy')] })).json.error).toBe('Cover: a weight is a number, such as 0.25')
    expect(await versions()).toBe(before)
    expect((await call(co, 'POST', '/library/weights', { rows: [w('Frame', '2')] })).json.error).toMatch(/needs where it comes from/)
    ok(await call(co, 'POST', '/library/weights', { source: 'scale', rows: [w('Frame', '2'), w('Battery pack', '5'), w('Drive motor', '500', 'g'), w('Cover', '1'), { itemId: g.itemId, value: '10.2', unit: 'kg' }] }))
    expect(await versions()).toBe(before + 1)
    const now = await gaps()
    // 2 x 2 + 5 + 4 x 0.5 + 1 = 12 kg of parts, on a product said to weigh 10.2: the larger measures the share.
    expect([now.ownKg, now.knownKg, now.countedKg, now.restKg]).toEqual(['10.2', '12', '0', '0'])
    ok(await call(co, 'POST', '/library/weights', { source: 'scale', rows: [{ itemId: g.itemId, value: '12.1', unit: 'kg' }] }))
    expect([(await gaps()).ownKg, (await gaps()).restKg]).toEqual(['12.1', '0.1'])
  })

  it('one group filled: 4 of 12.1 kg counted, and no carbon is shown anywhere', async () => {
    const g = await gaps(), metal = g.groups.find((x: any) => x.fill.kind === 'dataset')
    ok(await call(co, 'POST', '/library/fill', { items: metal.itemIds.map((itemId: string) => ({ itemId, datasetId: metal.fill.id })) }))
    const now = await gaps()
    // 4 / 12.1 = 33.05%.
    expect([now.countedKg, now.ready.why, now.ready.short]).toEqual(['4', 'weight', 'not ready: 33% of the weight counted'])
    expect((await listed()).kg).toBeNull()
    const d = ok(await call(co, 'GET', `/products/${id}`))
    expect(d.check.shows.carbon).toBe(false)
  })

  it('a study is an estimate: used for many at once, said as one, with the range it gives the total', async () => {
    const g = await gaps()
    expect((await call(co, 'POST', '/library/fill', { items: [{ itemId: part(g, 'Cover').itemId, study: 'unobtainium' }] })).json.error).toBe('no study unobtainium')
    const before = await versions()
    ok(await call(co, 'POST', '/library/fill', { items: [{ itemId: part(g, 'Battery pack').itemId, study: 'battery_li' }, { itemId: part(g, 'Drive motor').itemId, study: 'motor' }, { itemId: part(g, 'Cover').itemId, study: 'cf_plastic' }] }))
    expect(await versions()).toBe(before + 1)
    const now = await gaps()
    // 12 of 12.1 kg is 99.1%; the charger case and the plates have no weight, so the 0.1 kg left is theirs.
    expect([now.countedKg, part(now, 'Drive motor').state, part(now, 'Battery pack').carbon]).toEqual(['12', 'estimate', '51.9'])
    // 5 x 10.38 + 2 x 9.56 + 1 x 9.46 = 80.48 of estimates: low 5 x 6.31 + 2 x 3.27 + 6.37 = 44.46, high 75.5 + 21.6 + 11.7 = 108.8.
    const metal = Number(part(now, 'Frame').carbon)
    expect(now.estimates.parts).toBe(3)
    expect(Number(now.estimates.low)).toBeCloseTo(metal + 44.46, 6)
    expect(Number(now.estimates.high)).toBeCloseTo(metal + 108.8, 6)
    expect(now.ready.ready).toBe(true)
    expect(Number((await listed()).kg)).toBeCloseTo(metal + 80.48, 6)
    // A supplier's own figure takes its place, and the estimate is no longer in the total.
    ok(await call(co, 'POST', '/library/cited-factor', { itemId: part(now, 'Cover').itemId, value: '5', perUnit: 'kg', source: 'supplier EPD (made up for a test)', year: '2025', geography: 'US', kind: 'primary' }))
    expect([part(await gaps(), 'Cover').state, (await gaps()).estimates.parts]).toEqual(['counted', 2])
  })

  it('what is not part of it is taken off in one version, and an old page cannot do it', async () => {
    const g = await gaps(), before = await versions()
    const lines = part(g, 'Battery charger case').lines
    expect((await call(co, 'POST', `/products/${id}/not-part`, { inputIds: lines, rev: g.rev + 7 })).status).toBe(409)
    expect((await call(co, 'POST', `/products/${id}/not-part`, { inputIds: ['nothing'], rev: g.rev })).json.error).toMatch(/is not in this product now/)
    ok(await call(co, 'POST', `/products/${id}/not-part`, { inputIds: lines, rev: (await gaps()).rev }))
    expect([part(await gaps(), 'Battery charger case'), await versions()]).toEqual([undefined, before + 1])
  })

  it('weighed from a 3D file read in the browser: six placed, one weighed, and what the sum was made of is kept', async () => {
    const plate = part(await gaps(), 'Bracket plate')
    const file = { name: 'rover.step', sha256: 'a'.repeat(64), unit: 'millimeters', unitSaidBy: 'file', simulated: false, bodies: [{ name: 'Plate', copies: 4, volumeMm3: '1000' }, { name: 'Plate (1)', copies: 2, volumeMm3: '1000' }, { name: 'Other', copies: 1, volumeMm3: '9' }] }
    const row = { itemId: plate.itemId, file: 0, bodies: [0, 1], pieces: 6, material: { material: 'al-6061' }, was: null }
    expect((await call(co, 'POST', '/library/shapes', { files: [file], rows: [{ ...row, material: null }] })).json.error).toBe('Bracket plate: Say what it is made of.')
    expect((await call(co, 'POST', '/library/shapes', { files: [file], rows: [{ ...row, bodies: [7] }] })).json.error).toBe('Bracket plate: a body in its file has no volume')
    expect((await call(co, 'POST', '/library/shapes', { files: [file], rows: [{ ...row, was: '3' }] })).status).toBe(409)
    // 1 cm3 at 2.70 is 2.7 g a piece, six of them 16.2 g.
    expect(ok(await call(co, 'POST', '/library/shapes', { files: [file], rows: [row] })).saved).toEqual([{ itemId: plate.itemId, name: 'Bracket plate', weightKg: '0.0027' }])
    expect(part(await gaps(), 'Bracket plate').kg).toBe('0.0162')
    const kept = () => query(co, 'SELECT file_name, body_no, copies, volume_mm3::float AS v, material, weight_kg::float AS kg, document_id, ended_at IS NULL AS now FROM part_shapes')
    expect(await kept()).toEqual([{ file_name: 'rover.step', body_no: 1, copies: 1, v: 1000, material: 'aluminum 6061', kg: 0.0027, document_id: null, now: 1 }])
    // Typed over in the same bulk Save: the 3D file's row ends.
    ok(await call(co, 'POST', '/library/weights', { source: 'scale', rows: [{ itemId: plate.itemId, value: '3', unit: 'g' }] }))
    expect((await kept())[0].now).toBe(0)
  })

  it('what a part is made of is said once: picked to weigh it, it is its material where the list gave none, and its factor is offered', async () => {
    const it2 = await fromList('Mast', [['Part Number', 'Description', 'Quantity', 'Material'], ['2001', 'Joint', 2, ''], ['2002', 'Top cap', 1, 'PETG-CF']])
    const now = async () => ok(await call(co, 'GET', `/products/${it2}/gaps`))
    const was = await now(), joint = part(was, 'Joint'), cap = part(was, 'Top cap')
    expect([joint.material, joint.fills]).toEqual([null, []])
    const file = { name: 'mast.step', sha256: 'b'.repeat(64), unit: 'millimeters', unitSaidBy: 'file', simulated: false, bodies: [{ name: 'Joint', copies: 2, volumeMm3: '1000' }, { name: 'Cap', copies: 1, volumeMm3: '1000' }] }
    ok(await call(co, 'POST', '/library/shapes', { files: [file], rows: [joint, cap].map((p, i) => ({ itemId: p.itemId, file: 0, bodies: [i], pieces: 2 - i, material: { material: 'al-6061' }, was: null })) }))
    const g = await now()
    expect([part(g, 'Joint').material, part(g, 'Joint').fills[0].name]).toEqual(['aluminum 6061', expect.stringMatching(/^Aluminum/)])
    // The list's own word is never changed by it.
    expect([part(g, 'Top cap').material, part(g, 'Top cap').fills[0].id]).toEqual(['PETG-CF', 'cf_plastic'])
  })
  it('nothing says what a part is: a person picks what it is most like, and it counts as a stand-in', async () => {
    const rail = await fromList('Rail', [['Part Number', 'Description', 'Quantity'], ['3001', 'Linear block H20B', 6]])
    const now = async () => ok(await call(co, 'GET', `/products/${rail}/gaps`))
    const g = await now(), block = part(g, 'Linear block H20B')
    expect([block.fills, g.datasets.length > 20]).toEqual([[], true])
    // Every one the list shows is taken; one it does not show is refused.
    expect(g.datasets.every((d: any) => pickOf(d.id) != null && d.unit === 'kg')).toBe(true)
    expect((await call(co, 'POST', '/library/fill', { items: [{ itemId: block.itemId, datasetId: PICKED.mdf.id }] })).json.error).toBe('that dataset is not one to choose for Linear block H20B: pick one from its list')
    ok(await call(co, 'POST', '/library/weights', { source: 'HIWIN data sheet', rows: [{ itemId: block.itemId, value: '0.3', unit: 'kg' }] }))
    ok(await call(co, 'POST', '/library/fill', { items: [{ itemId: block.itemId, datasetId: PICKED.steel_hrc.id }] }))
    const after = part(await now(), 'Linear block H20B')
    // 6 x 0.3 = 1.8 kg at the dataset's own figure.
    expect([after.state, after.kg]).toEqual(['counted', '1.8'])
    expect(Number(after.carbon)).toBeCloseTo(1.8 * Number(PICKED.steel_hrc.carbon), 6)
    expect(after.factor).toMatch(/^stand-in: USLCI: Steel; hot rolled coil/)
  })
})

describe('an assembly counted whole, on the database', () => {
  it('one figure takes the place of its parts\', its cost stays, and it goes back to its parts', async () => {
    co = await company('Whole')
    id = await fromList('Scooter', [['Level', 'Part Number', 'Description', 'Quantity', 'Unit Weight (kg)', 'Unit Price', 'Material'], [0, 'S-0', 'Scooter', 1, 9, '', ''],
      [1, 'S-2', 'Battery Pack', 1, 4, '', ''], [2, 'S-3', 'Housing_Battery Pack', 1, 1.5, 6, 'Aluminum'], [2, 'S-4', 'Cell Core', 40, 0.05, 2, ''], [2, 'S-5', 'Filler', 1, 0.5, 1, ''], [1, 'S-1', 'Frame', 1, 5, 20, 'Aluminum']])
    const at = (path: string, body: unknown) => call(co, 'POST', `/products/${id}/${path}`, body)
    const g = await gaps(), before = await versions(), metal = g.groups.find((x: any) => x.fill.kind === 'dataset')
    ok(await call(co, 'POST', '/library/fill', { items: metal.itemIds.map((itemId: string) => ({ itemId, datasetId: metal.fill.id })) }))
    const was = await gaps(), w = was.wholes[0], cost = (await listed()).cost
    // The frame and the housing are counted, 6.5 of 9 kg; the cells and the filler, 40 x 0.05 + 0.5, are not.
    expect([was.wholes.length, w.name, w.kg, w.parts, w.leftKg, w.fill.id, was.countedKg]).toEqual([1, 'Battery Pack', '4', 3, '2.5', 'battery_li', '6.5'])
    expect((await at('whole', { itemId: w.itemId, whole: false, rev: was.rev })).json.error).toBe('that is counted by its parts already')
    expect((await at('whole', { itemId: part(was, 'Frame').itemId, rev: (await gaps()).rev })).status).toBe(400)
    expect((await at('whole', { itemId: w.itemId, rev: was.rev + 7 })).status).toBe(409)
    ok(await at('whole', { itemId: w.itemId, rev: (await gaps()).rev }))
    const now = await gaps(), frame = Number(part(now, 'Frame').carbon)
    expect([now.countedKg, now.ready?.ready ?? true, part(now, 'Battery Pack').carbon, part(now, 'Battery Pack').whole, part(now, 'Housing_Battery Pack'), now.wholes[0].fill]).toEqual(['9', true, '41.52', true, undefined, null])
    // 5 kg of aluminium and 4 x 10.38; 20 + 6 + 80 + 1 is still what it costs.
    expect([Number((await listed()).kg).toFixed(6), Number((await listed()).cost), Number(cost)]).toEqual([(frame + 41.52).toFixed(6), 107, 107])
    ok(await at('whole', { itemId: w.itemId, whole: false, rev: now.rev }))
    const back = await gaps()
    expect([back.countedKg, back.wholes, back.parts]).toEqual([was.countedKg, was.wholes, was.parts])
    expect([await versions(), (await listed()).kg]).toEqual([before + 3, null])
    // And once more: what was ended the same day is used again.
    ok(await at('whole', { itemId: w.itemId, rev: back.rev }))
    expect((await gaps()).countedKg).toBe('9')
  })
})

describe('a workbook of a very wide list and hidden look-ups, on the database', () => {
  it('its columns are confirmed once, whatever is saved after, and nobody is asked about the hidden tab', async () => {
    co = await company('Wide')
    const notes = Array.from({ length: 24 }, (_, i) => `Notes ${i + 1}, what the person taking it apart saw of how this part is held in its place, what it is joined to and what was new`)
    const row = (n: number, name: string, code: string, qty: number, kg: number, cls = 'Part') => [n, code, name, cls, qty, kg, qty * kg, 'Aluminum', ...notes.map(() => '-----')]
    const list = [['Item', 'Part Number', 'Part Name/Description', 'Class', 'Qty', 'Unit Mass "kg"', 'Mass Total "kg"', 'Material', ...notes], ...Array.from({ length: 24 }, (_, i) => row(i + 1, `Bracket ${i + 1}`, `B-${100 + i}`, 1 + (i % 3), 0.25)), row(25, 'Screwdriver', 'B-200', 1, 0)]
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(list), 'BOM')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Zone', 'Rank', 'Tint'], ['a', 1, 'red'], ['b', 2, 'blue'], ['c', 3, 'green']]), 'Lists')
    wb.Workbook = { Sheets: [{ name: 'BOM', Hidden: 0 }, { name: 'Lists', Hidden: 1 }] } as any
    const book = ok(await request(co, { method: 'POST', path: ['files'], file: { buf: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }), name: 'bracket-set.xlsx' } } as any))
    const files = async () => ok(await call(co, 'GET', '/files')).files as any[]
    const bom = (await files()).find((f) => /BOM\.csv$/.test(f.name)), hidden = (await files()).find((f) => /Lists\.csv$/.test(f.name))
    expect([book.result.asked, hidden.state, bom.state]).toEqual([[], 'nothing read', 'needs you'])
    const one = async () => ok(await call(co, 'GET', `/files/${bom.id}`)), asked = async () => (await one()).result.asked as any[]
    expect(notes.join('').length).toBeGreaterThan(2000)
    expect((await asked()).map((q) => q.code)).toEqual(['confirm_columns'])
    ok(await call(co, 'POST', `/files/${bom.id}/answers`, { answers: { confirm_columns: (await asked())[0].proposed } }))
    const odd = (await asked()).find((q) => q.code.startsWith('odd_rows'))
    expect(odd.proposed).toMatch(/not a part: 26/)
    // Saved after it, the rows' answer does not lose the columns'.
    ok(await call(co, 'POST', `/files/${bom.id}/answers`, { answers: { [odd.code]: odd.proposed } }))
    expect([await asked(), (await one()).result.read.lines.length]).toEqual([[], 24])
  })
})
