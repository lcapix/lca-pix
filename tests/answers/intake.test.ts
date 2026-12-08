/**
 * Stage C1's gate (06-build-stages.md): reader (b), the intake's fixed rules
 * (lib/intake), on the 14 structured answer-set files. For each: kind right,
 * every total and value exact, roles right with no person, every line read and
 * none invented, every question covered, at most three asked, no false flag,
 * no must-never. Then: answers remembered, so the next file of the layout asks
 * nothing; the same file kept once; and a forced red.
 *
 *   pnpm test:answers     (reads ../corpus; not part of pnpm test)
 */
import { describe, expect, it, afterAll } from 'vitest'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Expected, Reading, Score } from '@/lib/answers/types'
import { scoreReading } from '@/lib/answers/score'
import { gateProblems as c1Gate } from '@/lib/answers/gate'
import { readWithIntake, toReading } from '@/lib/answers/intake-reader'
import { answer, confirmReading, intake, LAYOUT_MEMORY, MemoryAnswers, type IntakeContext } from '@/lib/intake'
import { HeldReadingError, odooModel, partsListModel } from '@/lib/intake/map'
import { allRows, readPdfText } from '@/lib/intake/pdf'
import { confirmedIntake } from './confirm'
import { evaluate, explode } from '@/lib/model/engine'
import Decimal from 'decimal.js'

const ROOT = process.cwd()
const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(ROOT, '..', 'corpus')
const DIR = path.join(ROOT, 'tests', 'answers')
const C1 = [
  'rover-parts-list', 'rover-digikey', 'odoo-bom', 'odoo-operations', 'odoo-work-centers', 'odoo-products', 'odoo-manufacturing-orders', 'odoo-work-center-time',
  'itac-workbook', 'green-button', 'peppol-base', 'ubl-invoice', 'dbna-invoice', 'emanifest-scenario1',
]
const expected: Record<string, Expected> = Object.fromEntries(
  C1.map((id) => [id, JSON.parse(readFileSync(path.join(DIR, 'expected', `${id}.json`), 'utf8')) as Expected]),
)
const fileOf = (e: Expected) => path.join(e.file.root === 'repo' ? ROOT : CORPUS, e.file.path)
const fresh = (): IntakeContext => ({ company: 'answers', memory: new MemoryAnswers(), kept: new Set() })

const table: string[] = ['file | kind | lines | roles | totals | values | covered | asked | flags | gate']
afterAll(() => {
  mkdirSync(path.join(DIR, 'out'), { recursive: true })
  writeFileSync(path.join(DIR, 'out', 'scores-intake.md'), table.join('\n') + '\n')
  console.log(table.join('\n'))
})

describe('stage C1 gate: reader (b) on the structured files', () => {
  it.each(C1)('%s', async (id) => {
    const e = expected[id]
    const { reading } = await readWithIntake(e, readFileSync(fileOf(e)), path.basename(e.file.path), fresh())
    const s = scoreReading(e, reading)
    const red = c1Gate(e, s, reading)
    const frac = (a: string[], b: string[]) => (a.length + b.length ? `${a.length}/${a.length + b.length}` : '-')
    table.push([id, reading.kind ?? '?', `${s.linesRead}/${e.lines ?? '-'}`, frac(s.rolesRight, s.rolesWrong), frac(s.totalsRight, s.totalsWrong),
      frac(s.valuesRight, s.valuesWrong), JSON.stringify(reading.questions), String(s.asked), reading.flags.join(',') || '-', red.length ? `RED: ${red.join('; ')}` : 'pass'].join(' | '))
    expect(red).toEqual([])
  }, 120_000)
})

describe('stage C1: the files rebuild stage B', () => {
  // 60 lines name 58 parts: 1120-0002-0072 (drive wheel, body) and 1116-0024-0040 (rocker bogie, body) are on two lines each.
  it('the rover from parts_list.csv with the pack answer: 60 lines of 58 parts in 5 assemblies, $1,330.38, 172 purchase units, 792 pieces', async () => {
    const e = expected['rover-parts-list']
    // A new layout: the person confirms its kind and columns as proposed (C2.11), then it is read and stated.
    const r = await confirmedIntake(readFileSync(fileOf(e)), 'parts_list.csv', fresh())
    expect(r.status).toBe('stated')
    const model = partsListModel(r, { pack: 'packs' }, { id: 'rover', name: 'Open Source Rover' })
    const res = evaluate(model, 'rover', { asOf: '2026-11-13' })
    expect(new Decimal(res.cost).toDecimalPlaces(2).toFixed(2)).toBe('1330.38')
    expect(res.operations[0].inputs.filter((i) => i.made).length).toBe(5)
    expect(Object.values(model.recipes).reduce((a, rc) => a + rc.operations.reduce((b, o) => b + o.inputs.filter((i) => !model.items[i.itemId].category.startsWith('made')).length, 0), 0)).toBe(60)
    const ex = explode(model, 'rover', '2026-11-13').items
    const purchase = Object.values(ex).reduce((a, v) => a.plus(v.quantity), new Decimal(0))
    const pieces = Object.entries(ex).reduce((a, [id, v]) => a.plus(new Decimal(v.quantity).times(v.unit === 'pack' ? model.items[id].perPurchase! : '1')), new Decimal(0))
    expect([Object.keys(ex).length, purchase.toFixed(), pieces.toFixed()]).toEqual([58, '172', '792'])
  })
  it("Odoo's four exports together: the table explodes as in stage B and rolls up to $223.68 (Table Top $113.56, Wood Panel $40.00)", async () => {
    const read = async (id: string) => intake(readFileSync(fileOf(expected[id])), path.basename(expected[id].file.path), fresh())
    const model = odooModel({ boms: await read('odoo-bom'), operations: await read('odoo-operations'), workCentres: await read('odoo-work-centers'), items: await read('odoo-products') }, { allocate: 'the first operation' })
    const roll = (id: string) => new Decimal(evaluate(model, id, { asOf: '2026-11-13' }).cost).toDecimalPlaces(2).toFixed(2)
    expect([roll('wood-panel'), roll('table-top'), roll('table')]).toEqual(['40.00', '113.56', '223.68'])
    const ex = explode(model, 'table', '2026-11-13').items
    // A BOM line keeps Odoo's own unit word, "Units" (a piece to the engine), since cea0b8d kept BOM and price units.
    expect(Object.fromEntries(Object.entries(ex).map(([k, v]) => [k, `${new Decimal(v.quantity).toFixed()} ${v.unit}`]))).toEqual({
      'ply-layer': '6 Units', 'wear-layer': '2 Units', 'table-leg': '4 Units', bolt: '4 Units', screw: '10 Units', 'wc-assembly-1': '180 min',
    })
  })
})

describe('stage C1: questions, memory and keeping', () => {
  it('after the answers, the next file of each layout asks nothing', async () => {
    const memory = new MemoryAnswers()
    for (const id of C1) {
      const e = expected[id]
      const buf = readFileSync(fileOf(e))
      const first = await intake(buf, path.basename(e.file.path), { company: 'acme', memory, kept: new Set(), plantId: e.plantId })
      // The person accepts each proposal (or types a value where nothing is proposed).
      answer({ company: 'acme', memory, kept: new Set() }, first, Object.fromEntries(first.asked.map((q) => [q.code, q.proposed || 'answered'])))
      // A second file of the same layout: a new file to keep, the same company's answers.
      const second = await intake(buf, path.basename(e.file.path), { company: 'acme', memory, kept: new Set(), plantId: e.plantId })
      expect([id, second.asked.length, second.status]).toEqual([id, 0, 'stated'])
      // The confirmation of a new layout is applied (the columns it confirmed are read), not answered again.
      expect(second.remembered.length).toBe(first.asked.filter((q) => q.code !== 'confirm_columns').length)
    }
  }, 300_000)
  it('another company is asked again: answers are per company', async () => {
    const e = expected['rover-parts-list']
    const memory = new MemoryAnswers()
    const buf = readFileSync(fileOf(e))
    const first = await intake(buf, 'parts_list.csv', { company: 'acme', memory, kept: new Set() })
    answer({ company: 'acme', memory, kept: new Set() }, first, { pack: 'packs' })
    expect((await intake(buf, 'parts_list.csv', { company: 'other', memory, kept: new Set() })).asked.map((q) => q.code)).toEqual(['confirm_columns', 'pack'])
  })
  it('must never: the same file counted twice (kept once, by its sha256)', async () => {
    const e = expected['peppol-base']
    const ctx = fresh()
    const buf = readFileSync(fileOf(e))
    await intake(buf, 'base-example.xml', ctx)
    const again = toReading(await intake(buf, 'base-example.xml', ctx))
    expect([again.outcome, again.linesRead, Object.keys(again.totals).length]).toEqual(['refused', 0, 0])
  })
  it('forced red: the rover list with one pack row stripped of its pack evidence leaves the pack gate red', async () => {
    const e = expected['rover-parts-list']
    const text = readFileSync(fileOf(e), 'utf8')
    // 2805-0004-0108: "Hurricane Nut for goRAIL - 25 Pack - goBILDA", link ".../hurricane-nut-for-gorail-25-pack/".
    const line = text.split('\n').find((l) => l.includes('2805-0004-0108'))!
    const bare = line.replace(/ - 25 Pack/gi, '').replace(/-25-pack/gi, '')
    expect([/pack/i.test(line), /pack/i.test(bare)]).toEqual([true, false])
    const stripped = text.replace(line, bare)
    const r = toReading(await intake(Buffer.from(stripped), 'parts_list.csv', fresh()))
    expect(c1Gate(e, scoreReading(e, r), r)).toContain('pack: 1 not covered')
  })
})

// ---- C2.6: a table layout the rules are not sure of is confirmed once, then read (3xosc, seen in batch 2) ----
describe('stage C2.6: a new table layout asks once, then is read and remembered', () => {
  const file = path.join(CORPUS, 'heldout-2', '3xosc_BOM.csv')
  const confirmed = JSON.stringify({ kind: 'bom', roles: { Qty: 'quantity', Value: 'name', 'Component/Footprint': 'description', Reference: 'reference_designators' } })
  it('first read: one confirm_columns question with a proposal for every column, and nothing read or invented', async () => {
    const r = await intake(readFileSync(file), '3xosc_BOM.csv', fresh())
    expect(r.asked.map((q) => q.code)).toEqual(['confirm_columns'])
    expect(Object.keys(r.asked[0].proposals ?? {})).toEqual(['#', 'Reference', 'Qty', 'Value', 'Component/Footprint', 'Notes'])
    expect(r.read.lines).toEqual([])
    expect(r.read.totals).toEqual({})
  })
  it('after the answer: 29 lines on 2 boards, 124 parts; the next file of the layout asks nothing; another company is asked', async () => {
    const ctx = fresh()
    const first = await intake(readFileSync(file), '3xosc_BOM.csv', ctx)
    answer(ctx, first, { confirm_columns: confirmed })
    const again = await intake(readFileSync(file), '3xosc_BOM copy.csv', { ...ctx, kept: new Set() })
    expect(again.asked).toEqual([])
    expect(again.read.lines).toHaveLength(29)
    expect(again.read.totals.units).toBe(124)
    expect(again.read.values.groups).toBe(2)
    expect(again.read.lines.every((l) => l.fields.unit_price === undefined)).toBe(true)
    const other = await intake(readFileSync(file), '3xosc_BOM.csv', { ...fresh(), company: 'another' })
    expect(other.asked.map((q) => q.code)).toEqual(['confirm_columns'])
  })
})

// ---- C2.7: what held-out batch 4 showed (TK1, seen in batch 4), and the model's kind as a proposal only ----
describe('stage C2.7: a header below metadata rows, a confirmed answer that does not fit, the model proposing a kind', () => {
  const tk1 = path.join(CORPUS, 'heldout-4', 'tillitis_tk1_bom.csv')
  const roles = { Ref: 'reference_designators', Qnty: 'quantity', Value: 'name', Description: 'description', 'Manufacturer Part Number': 'part_number', 'Supplier Part Number': 'supplier_part_number' }
  it('TK1: the header is found under its five metadata rows, and the confirmed answer reads 20 lines, 47 parts', async () => {
    const ctx = fresh()
    const first = await intake(readFileSync(tk1), 'tk1.csv', ctx)
    expect(first.asked.map((q) => q.code)).toEqual(['confirm_columns'])
    expect(Object.keys(first.asked[0].proposals ?? {})).toEqual(['Ref', 'Qnty', 'Value', 'Footprint', 'Description', 'Manufacturer', 'Manufacturer Part Number', 'Supplier', 'Supplier Part Number'])
    answer(ctx, first, { confirm_columns: JSON.stringify({ kind: 'bom', roles }) })
    const again = await intake(readFileSync(tk1), 'tk1 copy.csv', { ...ctx, kept: new Set() })
    expect(again.read.lines).toHaveLength(20)
    expect(again.read.totals.units).toBe(47)
  })
  it('a remembered answer whose columns are not in the file is not applied: asked again, never a throw', async () => {
    const ctx = fresh()
    const first = await intake(readFileSync(tk1), 'tk1.csv', ctx)
    answer(ctx, first, { confirm_columns: JSON.stringify({ kind: 'bom', roles: { ...roles, 'Qty per board': 'quantity' } }) })
    const again = await intake(readFileSync(tk1), 'tk1 copy.csv', { ...ctx, kept: new Set() })
    expect(again.asked.map((q) => q.code)).toEqual(['confirm_columns'])
    expect(again.asked[0].reason).toContain('Qty per board')
    expect(again.read.lines).toEqual([])
  })
  it('the model\'s kind is shown as the proposal and never taken; without a model the question is as before', async () => {
    const file = path.join(CORPUS, 'heldout-2', '3xosc_BOM.csv')
    const withModel = await intake(readFileSync(file), '3xosc_BOM.csv', { ...fresh(), proposeKind: async () => 'bom' })
    expect(JSON.parse(withModel.asked[0].proposed).kind).toBe('bom')
    expect(withModel.asked[0].reason).toContain('the local model proposes "bom" (shown, not taken)')
    expect(withModel.kind.value).toBe('unknown')
    expect(withModel.read.lines).toEqual([])
    const down = await intake(readFileSync(file), '3xosc_BOM.csv', { ...fresh(), proposeKind: async () => { throw new Error('services not running') } })
    expect(JSON.parse(down.asked[0].proposed).kind).toBeNull()
  })
})

describe('stage C2.8: the local model proposes printed values, shown in the question, never taken', () => {
  const files = [path.join(CORPUS, 'heldout-5', 'loctite_243_sds_us.pdf'), path.join(CORPUS, 'heldout-5', 'scs_epd_10116_steel_door_frame.pdf')]
  it.each(files)('%s: the reading is the same with or without proposals, and every proposal is printed on its page', async (file) => {
    const buf = readFileSync(file)
    const without = await intake(buf, path.basename(file), fresh())
    // A stand-in for the model that always takes the first printed option: the most a pick could ever change.
    const withModel = await intake(buf, path.basename(file), { ...fresh(), proposeValue: async (_o, _q, _e, options) => options[0] })
    expect(withModel.read.open?.length).toBeGreaterThan(0)
    expect(withModel.read.values).toEqual(without.read.values)
    expect(withModel.read.totals).toEqual(without.read.totals)
    expect(withModel.read.lines).toEqual(without.read.lines)
    expect(withModel.read.flags).toEqual(without.read.flags)
    expect(withModel.kind).toEqual(without.kind)
    expect(withModel.asked.map((q) => [q.code, q.text, q.covers])).toEqual(without.asked.map((q) => [q.code, q.text, q.covers]))
    const proposals = withModel.asked.flatMap((q) => Object.values(q.proposals ?? {}))
    expect(proposals.length).toBeGreaterThan(0)
    const rows = allRows(await readPdfText(buf))
    for (const p of proposals) {
      const page = Number(/page (\d+)/.exec(p.reason)![1])
      expect(rows.some((r) => r.page === page && r.text.replace(/\s+/g, ' ').includes(p.value))).toBe(true)
    }
  })
  it('a pick outside the printed options leaves no proposal; a model that is down leaves the questions as before', async () => {
    const buf = readFileSync(files[0])
    const outside = await intake(buf, 'loctite.pdf', { ...fresh(), proposeValue: async () => 'a figure printed nowhere' })
    expect(outside.asked.flatMap((q) => Object.keys(q.proposals ?? {}))).toEqual([])
    const down = await intake(buf, 'loctite.pdf', { ...fresh(), proposeValue: async () => { throw new Error('services not running') } })
    expect(down.asked.flatMap((q) => Object.keys(q.proposals ?? {}))).toEqual([])
  })
  it('C2.9, narrowed: a GWP result and the declared unit get no proposal; the model is never asked about them', async () => {
    const asked: string[] = []
    const scs = await intake(readFileSync(files[1]), 'scs.pdf', { ...fresh(), proposeValue: async (o, _q, _e, options) => { asked.push(o.type); return options[0] } })
    const open = (scs.read.open ?? []).map((o) => o.type)
    expect(open).toEqual(expect.arrayContaining(['gwp', 'unit']))
    expect(asked).not.toContain('gwp')
    expect(asked).not.toContain('unit')
    const proposed = scs.asked.flatMap((q) => Object.keys(q.proposals ?? {}))
    expect(proposed.some((c) => /global warming|declared unit/.test(c))).toBe(false)
    expect(proposed.length).toBeGreaterThan(0)
  })
})

describe('stage C2.10: the four fixes held-out batch 6 showed (seen files)', () => {
  const h6 = (f: string) => path.join(CORPUS, 'heldout-6', f)
  it('GSY Beam: the four "which one?" options can be told apart', async () => {
    const r = await intake(readFileSync(h6('epddanmark_gsy_beam.pdf')), 'gsy.pdf', fresh())
    const which = r.asked.find((q) => q.code === 'which_formula')!
    const captions = which.covers.map((c) => c.replace(/^gsy\.pdf page \d+ /, ''))
    expect(new Set(captions).size).toBe(4)
    expect(captions.filter((c) => /PAINTED$/.test(c))).toHaveLength(2)
    expect(captions.filter((c) => /GALVANISED$/.test(c))).toHaveLength(2)
  })
  it('GSY Beam: the standard is the amended one the document states, not the bare "EN 15804" of its page header', async () => {
    const r = await intake(readFileSync(h6('epddanmark_gsy_beam.pdf')), 'gsy.pdf', fresh())
    expect(r.read.values.standard).toBe('EN 15804+A2')
  })
  it('AENOR: the back cover (no text layer, nothing taken from it) is noted, not flagged; a scanned invoice keeps its flag', async () => {
    const aenor = await intake(readFileSync(h6('aenor_globalepd_en15804_168_gonvarri_coil.pdf')), 'aenor.pdf', fresh())
    expect(aenor.read.flags.map((f) => f.code)).not.toContain('ocr')
    expect(aenor.read.notes).toContain('page 18 has no text layer; the local OCR read it, and nothing was taken from it')
    const grainger = await intake(readFileSync(fileOf(expected['grainger-scan'] ?? JSON.parse(readFileSync(path.join(DIR, 'expected', 'grainger-scan.json'), 'utf8')))), 'grainger.pdf', fresh())
    expect(grainger.read.flags.map((f) => f.code)).toContain('ocr')
  })
  it('LG-Yeet BOM: no quantity column, so one part per designator: 401 lines, 401 parts; key labels are never counts', async () => {
    const ctx = fresh()
    const first = await intake(readFileSync(h6('lg_yeet_keyboard_bom.csv')), 'lg.csv', ctx)
    expect(first.asked.map((q) => q.code)).toEqual(['confirm_columns'])
    expect(first.asked[0].proposals?.Designator?.value).toBe('reference_designators')
    answer(ctx, first, { confirm_columns: JSON.stringify({ kind: 'bom', roles: { Designator: 'reference_designators', Comment: 'name', 'JLCPCB Part #': 'supplier_part_number' } }) })
    const again = await intake(readFileSync(h6('lg_yeet_keyboard_bom.csv')), 'lg copy.csv', { ...ctx, kept: new Set() })
    expect(again.read.lines).toHaveLength(401)
    expect(again.read.totals.units).toBe(401)
    expect(again.read.lines.every((l) => l.fields.quantity === 1)).toBe(true)
  })
})

describe('stage C2.11: confirm first on new layouts (seen files)', () => {
  const h7 = (f: string) => path.join(CORPUS, 'heldout-7', f)
  it('a held reading never builds a model: the rover list unconfirmed is refused', async () => {
    const r = await intake(readFileSync(fileOf(expected['rover-parts-list'])), 'parts_list.csv', fresh())
    expect(r.status).toBe('held')
    expect(() => partsListModel(r, { pack: 'packs' })).toThrow(HeldReadingError)
  })
  it('CARES: the EPD is held, every value shown beside its source, and the person\'s correction is what is stated', async () => {
    const r = await intake(readFileSync(h7('cares_epd_0039_ezz_suez_hrc.pdf')), 'cares.pdf', fresh())
    expect(r.status).toBe('held')
    const q = r.asked.find((x) => x.code === 'confirm_reading')!
    expect(q.proposals?.['cares.pdf: declaration_number']).toEqual({ value: '00', reason: 'page 1, "EPD No.": 00 (printed once)' })
    expect(Object.values(q.proposals ?? {}).every((p) => p.reason !== 'no source')).toBe(true)
    const done = confirmReading(r, JSON.stringify({ declaration_number: 'CARES EPD 0039' }))
    expect([done.status, done.read.values.declaration_number, done.asked.some((x) => x.code === 'confirm_reading')]).toEqual(['stated', 'CARES EPD 0039', false])
  })
  it('ERGOS: the rules are sure of the sheet, yet it is held until its columns are confirmed; then 2,545.49 from the cells\' values', async () => {
    const ctx = fresh()
    const first = await intake(readFileSync(h7('ergos_robot_bom.xlsx')), 'ergos.xlsx', ctx)
    expect([first.status, first.asked[0].code]).toEqual(['held', 'confirm_columns'])
    const again = await confirmedIntake(readFileSync(h7('ergos_robot_bom.xlsx')), 'ergos.xlsx', fresh())
    expect([again.status, again.read.lines.length, again.read.totals.units, again.read.totals.amount]).toEqual(['stated', 15, 49, 2545.49])
  })
  it("an Odoo export is a trusted format: stated as read, nothing to confirm", async () => {
    const r = await intake(readFileSync(fileOf(expected['odoo-work-centers'])), 'work_centers.csv', fresh())
    expect([r.status, r.asked.some((q) => q.code === 'confirm_columns'), r.read.lines.length]).toEqual(['stated', false, 3])
  })
})

describe('stage C2.12: layout memory for documents, and the three reds (seen files)', () => {
  const ex = (id: string) => JSON.parse(readFileSync(path.join(DIR, 'expected', `${id}.json`), 'utf8')) as Expected
  const read = async (id: string, ctx: IntakeContext, name?: string) => { const e = ex(id); return intake(readFileSync(fileOf(e)), name ?? path.basename(e.file.path), ctx) }
  it.skipIf(!LAYOUT_MEMORY)('IBU: once thyssenkrupp is confirmed as read, Würth (IBU\'s template too) is taken as that layout and stated, every value right', async () => {
    const ctx = fresh()
    confirmReading(await read('epd-thyssenkrupp', ctx), 'confirm', ctx)
    const w = await read('heldout2-epd-wuerth', ctx)
    expect([w.status, w.layoutId]).toEqual(['stated', 'L1'])
    for (const [k, v] of Object.entries(ex('heldout2-epd-wuerth').values)) expect([k, w.read.values[k]]).toEqual([k, v])
  })
  it.skipIf(!LAYOUT_MEMORY)('CARES: a field the person corrected is not trusted, so another copy of the layout is held again, never stated', async () => {
    const ctx = fresh()
    confirmReading(await read('heldout7-epd-cares-ezz-suez', ctx), JSON.stringify({ declaration_number: 'CARES EPD 0039' }), ctx)
    const again = await read('heldout7-epd-cares-ezz-suez', { ...ctx, kept: new Set() }, 'cares copy.pdf')
    expect([again.layoutId, again.status]).toEqual(['L1', 'held'])
    expect(again.asked.find((q) => q.code === 'confirm_reading')?.reason).toContain('declaration_number')
  })
  it('a document of another layout is not taken as a kept one: CARES after thyssenkrupp is new, and held', async () => {
    const ctx = fresh()
    confirmReading(await read('epd-thyssenkrupp', ctx), 'confirm', ctx)
    const c = await read('heldout7-epd-cares-ezz-suez', ctx)
    expect([c.layoutId, c.status]).toEqual([undefined, 'held'])
  })
  it('contact printer: the extrusion rows are lengths (mm), not parts: 220 parts after its columns are confirmed', async () => {
    const e = ex('heldout5-bom-contact-printer')
    const ctx = fresh()
    const first = await intake(readFileSync(fileOf(e)), 'contact.csv', ctx)
    answer(ctx, first, { confirm_columns: JSON.stringify(e.confirmColumns) })
    const r = await intake(readFileSync(fileOf(e)), 'contact copy.csv', { ...ctx, kept: new Set() })
    expect([r.read.lines.length, r.read.totals.units, r.read.values.groups]).toEqual([39, 220, 13])
    expect(r.read.lines.filter((l) => l.fields.quantity_unit === 'mm').map((l) => l.fields.quantity)).toEqual([1040, 840])
  })
  it('GALVASPAN: all six thicknesses read, each option captioned by its own table title', async () => {
    const r = await read('heldout5-epd-australasia-galvaspan', fresh())
    expect(Object.entries(r.read.values).filter(([k]) => k.startsWith('gwp_total')).map(([, v]) => v)).toEqual([24.1, 28.2, 34.4, 42.6, 52.9, 65.2])
    const which = r.asked.find((q) => q.code === 'which_formula')!
    expect(which.covers.map((c) => c.replace(/^.*page \d+ /, ''))).toEqual(['1.00', '1.20', '1.50', '1.90', '2.40', '3.00'].map((t) => `Results for 1 m2 of GALVASPAN steel in ${t}mm`))
  })
  it('ERGOS: MECHANICAL and ELECTRICAL carry a subtotal and still start their sections: 3 groups', async () => {
    const r = await confirmedIntake(readFileSync(path.join(CORPUS, 'heldout-7', 'ergos_robot_bom.xlsx')), 'ergos.xlsx', fresh())
    expect([r.read.values.groups, [...new Set(r.read.lines.map((l) => l.fields.group))]]).toEqual([3, ['MECHANICAL', 'ELECTRICAL', 'SOFTWARE']])
  })
})
