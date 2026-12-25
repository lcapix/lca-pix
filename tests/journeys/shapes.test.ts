/**
 * V2 sprint, T8: an item's weight from its 3D file, on the database. The files are the simulated simple shapes whose volumes
 * were worked out on paper (tests/fixtures/shapes/paper.tsv); the factor is made up for the arithmetic.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import * as XLSX from 'xlsx'
import { beforeAll, describe, expect, it } from 'vitest'
import { company, query, request, type Company } from './support'

const call = (ctx: Company, method: 'GET' | 'POST', p: string, body?: unknown, q: Record<string, string> = {}): Promise<any> => request(ctx, { method, path: p.split('/').filter(Boolean), body, query: q } as any)
const ok = (res: any) => { expect(res.status, JSON.stringify(res.json)).toBe(200); return res.json as any }
const fixture = (name: string) => readFileSync(path.join(__dirname, '..', 'fixtures', 'shapes', `${name}.step`))
const drop = (ctx: Company, name: string, as = `${name}.step`, buf = fixture(name)): Promise<any> => request(ctx, { method: 'POST', path: ['files'], file: { buf, name: as } } as any)

let co: Company, other: Company, id: string, bracket: string, blockFile: string
const AL = { material: 'al-6061' }
const save = (body: Record<string, unknown>) => call(co, 'POST', '/library/shape', { itemId: bracket, materials: [AL], ...body })
const now = async () => { const d = ok(await call(co, 'GET', '/library')); return d.items.find((i: any) => i.id === bracket) }
const carbon = async () => Number(ok(await call(co, 'GET', '/products')).products.find((p: any) => p.id === id).kg)
const rows = () => query(co, `SELECT file_name, body_no, copies, volume_mm3::text AS mm3, material, density_g_cm3::text AS d, weight_kg::text AS kg, simulated, ended_at IS NULL AS now FROM part_shapes WHERE org_id = ? ORDER BY part_shape_id`, [co.orgId])

describe('a weight from a 3D file, on the database (T8)', () => {
  beforeAll(async () => {
    co = await company('Shapes'); other = await company('Shapes other')
    bracket = ok(await call(co, 'POST', '/library/items', { name: 'Bracket', category: 'part' })).item.id
    ok(await call(co, 'POST', '/library/cited-factor', { itemId: bracket, value: '2', perUnit: 'kg', source: 'made up for a test', year: '2025', geography: 'global', kind: 'secondary' }))
    ok(await call(co, 'POST', '/library/price', { itemId: bracket, value: '4', perUnit: 'piece', source: 'made up for a test' }))
    ok(await call(co, 'POST', '/library/weight', { itemId: bracket, value: '0.1', unit: 'kg', source: 'the old drawing' }))
    id = ok(await call(co, 'POST', '/products', { from: 'blank', name: 'Frame' })).products[0].id
    const d = ok(await call(co, 'POST', `/products/${id}/edit`, { action: 'addOperation', args: { name: 'Fit', seq: 10 } }))
    ok(await call(co, 'POST', `/products/${id}/edit`, { action: 'addFromLibrary', args: { operationId: d.model.recipes[d.recipeId].operations[0].id, itemId: bracket, quantity: '3', unit: 'piece' } }))
    ok(await call(co, 'POST', `/products/${id}/save`, { note: 'three brackets' }))
  })

  it('a dropped STEP file is known for what it is, says its volume, and picks no material', async () => {
    const r = ok(await drop(co, 'drilled-block-mm'))
    blockFile = r.file.id
    // 60 x 40 x 10 mm less a hole 12 across: 24,000 - 360 pi = 22,869.027 mm3 (paper.tsv).
    expect([r.file.kind, r.file.stage, r.file.stageSaid]).toEqual(['part_3d', 'ready', 'say which item it is and what it is made of'])
    expect(r.result.message).toBe('One body, 22.869 cm³ in all, drawn in millimeters.')
    const s = ok(await call(co, 'GET', `/library/shape/${blockFile}`))
    expect(Number(s.bodies[0].volumeMm3)).toBeCloseTo(24000 - 360 * Math.PI, 2)
    expect(s.simulated).toBe(true)
    expect(JSON.stringify(s.bodies)).not.toMatch(/material|density/i)
    expect((await save({ fileId: blockFile, materials: [null], was: '0.1', replace: true })).json.error).toBe('Say what it is made of.')
    expect((await save({ fileId: blockFile, materials: [], was: '0.1', replace: true })).json.error).toBe('Say what it is made of')
  })

  it('a weight already there is not replaced until the person says so, and not from an old page', async () => {
    const no = await save({ fileId: blockFile, was: '0.1' })
    expect(no.status).toBe(400)
    expect(no.json.error).toBe('Bracket already weighs 0.1 kg (the old drawing: 0.1 kg a piece). This file makes it 0.061746 kg, 38.3% less. Say that it replaces the one there.')
    expect((await save({ fileId: blockFile, was: '0.2', replace: true })).status).toBe(409)
    expect([(await now()).weightKg, (await rows()).length]).toEqual(['0.1', 0])
  })

  // Before: 3 brackets x 0.1 kg x 2 = 0.6 kg CO2e. After: 22.869027 cm3 x 2.70 = 61.74637 g, so 3 x 0.061746 x 2 = 0.370476.
  it('saved, the weight says where it came from and the carbon follows it', async () => {
    expect(await carbon()).toBeCloseTo(0.6, 9)
    const out = ok(await save({ fileId: blockFile, was: '0.1', replace: true }))
    expect(out.said).toBe('Saved. Bracket weighs 0.061746 kg a piece; new versions of frame.')
    const i = await now()
    expect([i.weightKg, i.weightSource.kind]).toEqual(['0.061746', 'simulated'])
    expect(i.weightSource.label).toBe('Simulated. Weight from a 3D file, drilled-block-mm.step: 22.869 cm³ x 2.70 g/cm³ (aluminum 6061, PNNL-15870 Rev. 2): 0.061746 kg a piece')
    expect(await carbon()).toBeCloseTo(0.370476, 9)
    const f = ok(await call(co, 'GET', '/files')).files.find((x: any) => x.id === blockFile)
    expect([f.stage, f.usedBy]).toEqual(['in the numbers', ['Bracket']])
    const p = ok(await call(co, 'GET', `/products/${id}`))
    expect(JSON.stringify(p.versions)).toContain('Bracket: weight 0.061746 kg a piece (Simulated. Weight from a 3D file, drilled-block-mm.step')
    const rep = ok(await call(co, 'GET', `/reports/product/${id}`))
    expect(rep.restsOn.find((r: any) => /Bracket/.test(r.input))).toMatchObject({ rests: '0.061746 kg each', simulated: true, source: i.weightSource.label })
    const html = await call(co, 'GET', `/reports/product/${id}`, undefined, { format: 'html' })
    expect(String(html.body)).toContain('SIMULATED')
    expect(String(html.body)).toContain('Weight from a 3D file, drilled-block-mm.step: 22.869 cm³ x 2.70 g/cm³ (aluminum 6061, PNNL-15870 Rev. 2)')
  })

  it('several bodies, each of its own material, copies counted; the earlier rows end and stay', async () => {
    const r = ok(await drop(co, 'plate-and-pins-mm'))
    const s = ok(await call(co, 'GET', `/library/shape/${r.file.id}`))
    const materials = s.bodies.map((b: any) => (b.copies > 1 ? { name: 'Peg wood', density: '0.65', source: 'the supplier' } : AL))
    const grams = s.bodies.reduce((n: number, b: any, i: number) => n + (Number(b.volumeMm3) / 1000) * b.copies * (materials[i].density ? 0.65 : 2.7), 0)
    ok(await save({ fileId: r.file.id, materials, was: '0.061746', replace: true }))
    expect(Number((await now()).weightKg)).toBeCloseTo(grams / 1000, 6)
    const all = await rows()
    expect(all.filter((x) => !x.now).map((x) => x.file_name)).toEqual(['drilled-block-mm.step'])
    const live = all.filter((x) => x.now)
    expect(live).toHaveLength(s.bodies.length)
    expect(live.reduce((n, x) => n + Number(x.kg), 0)).toBeCloseTo(grams / 1000, 8)
    // Typed by hand after: the file no longer says what it weighs.
    ok(await call(co, 'POST', '/library/weight', { itemId: bracket, value: '80', unit: 'g', source: 'weighed on a scale' }))
    expect((await rows()).filter((x) => x.now)).toEqual([])
  })

  it('a file with no unit asks, and reads in the unit the person says', async () => {
    const buf = Buffer.from(fixture('drilled-block-mm').toString('latin1').replace('( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) )', '( NAMED_UNIT(*) RATIO_UNIT() SI_UNIT($,.STERADIAN.) )'), 'latin1')
    const r = ok(await drop(co, 'x', 'no-unit.step', buf))
    expect(r.file.stage).toBe('needs you')
    expect((await save({ fileId: r.file.id, was: '0.08', replace: true })).json.error).toMatch(/unit/)
    ok(await call(co, 'POST', `/files/${r.file.id}/answers`, { answers: { length_unit: 'cm' } }))
    const s = ok(await call(co, 'GET', `/library/shape/${r.file.id}`))
    expect(Number(s.bodies[0].volumeMm3) / 1000).toBeCloseTo(22869.0266, 1)
    expect(s.message).toContain('(you said so)')
  })

  it('a file whose volume cannot be trusted is kept with the reason and gives no weight', async () => {
    const r = ok(await drop(co, 'faces-only-mm'))
    expect(r.file.stage).toBe('received')
    expect(r.result.message).toMatch(/^Its volume cannot be read\./)
    expect((await save({ fileId: r.file.id, was: '0.08', replace: true })).json.error).toMatch(/gave no volume/)
  })

  it('a zip says to unzip it', async () => {
    const zip = XLSX.CFB.utils.cfb_new({ type: 'zip' } as any)
    XLSX.CFB.utils.cfb_add(zip, '/bracket.step', fixture('block-mm'))
    const whole = Buffer.from(XLSX.CFB.write(zip, { type: 'buffer', fileType: 'zip' } as any) as any)
    const r = await drop(co, 'x', 'part.zip', whole)
    expect([r.status, r.json.error]).toEqual([400, 'part.zip is a zip file, and a zip is not opened here. Nothing was kept. Unzip it and drop the 3D file (.step or .stp) inside.'])
    // Cut short, it is refused too: before, the workbook reader never came back from one.
    expect((await drop(co, 'x', 'part.zip', whole.subarray(0, 60))).json.error).toMatch(/cut short/)
  })

  it("another company sees none of it, by the database's own rule", async () => {
    expect((await call(other, 'GET', `/library/shape/${blockFile}`)).status).toBeGreaterThanOrEqual(400)
    const [t] = await query(co, `SELECT relrowsecurity AS on, relforcerowsecurity AS forced FROM pg_class WHERE relname = 'part_shapes'`)
    expect([Boolean(t.on), Boolean(t.forced)]).toEqual([true, true])
  })
})
