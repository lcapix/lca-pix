/**
 * Stage C1's gate (06-build-stages.md): reader (b), the intake's fixed rules
 * (lib/intake), on the 13 structured answer-set files. For each: kind right,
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
import { readWithIntake, toReading } from '@/lib/answers/intake-reader'
import { answer, intake, MemoryAnswers, type IntakeContext } from '@/lib/intake'
import { odooModel, partsListModel } from '@/lib/intake/map'
import { evaluate, explode } from '@/lib/model/engine'
import Decimal from 'decimal.js'

const ROOT = process.cwd()
const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(ROOT, '..', 'corpus')
const DIR = path.join(ROOT, 'tests', 'answers')
const C1 = [
  'rover-parts-list', 'rover-digikey', 'odoo-bom', 'odoo-operations', 'odoo-work-centers', 'odoo-products', 'odoo-manufacturing-orders',
  'itac-workbook', 'green-button', 'peppol-base', 'ubl-invoice', 'dbna-invoice', 'emanifest-scenario1',
]
const expected: Record<string, Expected> = Object.fromEntries(
  C1.map((id) => [id, JSON.parse(readFileSync(path.join(DIR, 'expected', `${id}.json`), 'utf8')) as Expected]),
)
const fileOf = (e: Expected) => path.join(e.file.root === 'repo' ? ROOT : CORPUS, e.file.path)
const fresh = (): IntakeContext => ({ company: 'answers', memory: new MemoryAnswers(), kept: new Set() })

/** What keeps a file's gate red: empty when the reading passes 04's gates 1 to 5 and the must-nevers. */
export function c1Gate(e: Expected, s: Score, r: Reading): string[] {
  const out: string[] = []
  if (!s.kindRight) out.push(`kind ${r.kind} (want ${e.kind})`)
  if (e.lines != null && s.linesRead !== e.lines) out.push(`lines ${s.linesRead}/${e.lines}`)
  if (s.totalsWrong.length) out.push(`totals ${s.totalsWrong.map((k) => `${k}=${r.totals[k]} want ${e.totals[k]}`).join(', ')}`)
  if (s.valuesWrong.length) out.push(`values ${s.valuesWrong.map((k) => `${k}=${r.values[k]} want ${e.values[k]}`).join(', ')}`)
  if (s.rolesWrong.length) out.push(`roles ${s.rolesWrong.map((h) => `${h}=${r.roles[h] ?? '-'} want ${e.roles?.[h]}`).join(', ')}`)
  for (const [code, n] of Object.entries(s.questionsMissed)) out.push(`${code}: ${n} not covered`)
  if (s.asked > 3) out.push(`${s.asked} questions asked (at most 3)`)
  if (s.flagsMissed.length) out.push(`flags missed ${s.flagsMissed.join(', ')}`)
  if (s.falseFlags.length) out.push(`false flags ${s.falseFlags.join(', ')}`)
  if (s.mustNever.length) out.push(`must-never ${s.mustNever.join(', ')}`)
  return out
}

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
    const r = await intake(readFileSync(fileOf(e)), 'parts_list.csv', fresh())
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
    expect(Object.fromEntries(Object.entries(ex).map(([k, v]) => [k, `${new Decimal(v.quantity).toFixed()} ${v.unit}`]))).toEqual({
      'ply-layer': '6 piece', 'wear-layer': '2 piece', 'table-leg': '4 piece', bolt: '4 piece', screw: '10 piece', 'wc-assembly-1': '180 min',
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
      expect([id, second.asked.length]).toEqual([id, 0])
      expect(second.remembered.length).toBe(first.asked.length)
    }
  }, 300_000)
  it('another company is asked again: answers are per company', async () => {
    const e = expected['rover-parts-list']
    const memory = new MemoryAnswers()
    const buf = readFileSync(fileOf(e))
    const first = await intake(buf, 'parts_list.csv', { company: 'acme', memory, kept: new Set() })
    answer({ company: 'acme', memory, kept: new Set() }, first, { pack: 'packs' })
    expect((await intake(buf, 'parts_list.csv', { company: 'other', memory, kept: new Set() })).asked.map((q) => q.code)).toEqual(['pack'])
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
