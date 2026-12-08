/**
 * Stage C2's gate (06-build-stages.md), steps C2.2 and C2.3: reader (b) on
 * documents and scans (the two EPDs, the two safety data sheets, the Grainger
 * scan) and on the goBILDA spec records; then the rover's mass and carbon
 * rebuilt from files. The
 * same gates as C1 (kind, values, lines, questions, flags, must-nevers), and
 * every value must say where it was read. Scans need the local services
 * (`~/lca/lcapix-services/serve.py`); when they are down this fails and says so.
 *
 *   pnpm test:answers     (reads ../corpus; not part of pnpm test)
 */
import { afterAll, describe, expect, it } from 'vitest'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Expected } from '@/lib/answers/types'
import { scoreReading } from '@/lib/answers/score'
import { gateProblems } from '@/lib/answers/gate'
import { readWithIntake, toReading } from '@/lib/answers/intake-reader'
import { intake, MemoryAnswers, type IntakeContext, type IntakeResult } from '@/lib/intake'
import { applySpecs, partsListModel, type MovedAnswer } from '@/lib/intake/map'
import { factorOfMatch, isMatch, suggestFor } from '@/lib/factors/materials'
import { materialClass } from '@/lib/intake/specs'
import { confirmedIntake } from './confirm'
import { evaluate, explode } from '@/lib/model/engine'
import type { Model, ProductResult } from '@/lib/model/types'
import Decimal from 'decimal.js'

const ROOT = process.cwd()
const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(ROOT, '..', 'corpus')
const DIR = path.join(ROOT, 'tests', 'answers')
const C2 = ['epd-steel-dynamics', 'epd-thyssenkrupp', 'sds-benjamin-moore', 'sds-nydot', 'grainger-scan', 'gobilda-specs', 'epd-steel-dynamics-644']
const expected: Record<string, Expected> = Object.fromEntries(
  C2.map((id) => [id, JSON.parse(readFileSync(path.join(DIR, 'expected', `${id}.json`), 'utf8')) as Expected]),
)
const fileOf = (e: Expected) => path.join(e.file.root === 'repo' ? ROOT : CORPUS, e.file.path)
const fresh = (): IntakeContext => ({ company: 'answers', memory: new MemoryAnswers(), kept: new Set() })

const results: Record<string, IntakeResult> = {}
const table: string[] = ['file | kind | lines | values | flags | notes | gate']
afterAll(() => {
  mkdirSync(path.join(DIR, 'out'), { recursive: true })
  writeFileSync(path.join(DIR, 'out', 'scores-documents.md'), table.join('\n') + '\n')
  // Every value beside where it was read, every flag and note: to look at, not only to score.
  const look = Object.fromEntries(Object.entries(results).map(([id, r]) => [id, {
    kind: r.kind, values: r.read.values, totals: r.read.totals, refs: r.read.refs, lines: r.read.lines,
    flags: r.read.flags, notes: r.read.notes, asked: r.asked,
  }]))
  writeFileSync(path.join(DIR, 'out', 'readings-documents.json'), JSON.stringify(look, null, 2) + '\n')
  console.log(table.join('\n'))
})

describe('stage C2 gate: reader (b) on documents and scans', () => {
  it.each(C2)('%s', async (id) => {
    const e = expected[id]
    const { reading, result } = await readWithIntake(e, readFileSync(fileOf(e)), path.basename(e.file.path), fresh())
    results[id] = result
    const s = scoreReading(e, reading)
    const red = gateProblems(e, s, reading)
    const frac = (a: string[], b: string[]) => (a.length + b.length ? `${a.length}/${a.length + b.length}` : '-')
    table.push([id, reading.kind ?? '?', `${s.linesRead}/${e.lines ?? '-'}`, frac(s.valuesRight, s.valuesWrong),
      reading.flags.join(',') || '-', String(result.read.notes?.length ?? 0), red.length ? `RED: ${red.join('; ')}` : 'pass'].join(' | '))
    expect(red).toEqual([])
  }, 300_000)
})

describe('stage C2: what the scores do not show', () => {
  it('every value and total of every document says where it was read', () => {
    for (const id of C2) {
      const r = results[id].read
      for (const k of Object.keys(r.values)) expect(r.refs?.[k], `${id} ${k}`).toBeTruthy()
      for (const k of Object.keys(r.totals)) expect(r.refs?.[`total:${k}`], `${id} total ${k}`).toBeTruthy()
    }
  })

  it('Steel Dynamics is flagged on exactly its three untied rows: high and low radioactive waste, and ADPe', () => {
    const untied = results['epd-steel-dynamics'].read.flags.filter((f) => f.code === 'module_totals_do_not_tie').map((f) => f.text)
    expect(untied).toHaveLength(3)
    expect(untied.some((t) => /High radioactive/i.test(t))).toBe(true)
    expect(untied.some((t) => /Low radioactive/i.test(t))).toBe(true)
    expect(untied.some((t) => /ADPe/.test(t))).toBe(true)
  })

  it('thyssenkrupp ties in every column, its D/1 to D/3 and C3/1 to C4/3 scenarios kept apart', () => {
    expect(results['epd-thyssenkrupp'].read.flags.filter((f) => f.code === 'module_totals_do_not_tie')).toEqual([])
  })

  // The copier's layer prints "439." and "55" 1.4 pt apart (a fifth of its 9 pt type): one word by geometry, so it
  // reads 439.55; stage A's "439. 55" came from an extraction that put a space between every piece. Its subtotal is
  // garbled ("439^5"): that must be said, not skipped.
  it("the Grainger scan: the copier's own layer agrees on the number, date and amount due, and says it could not read \"439^5\"", () => {
    const r = results['grainger-scan'].read
    const summary = r.notes?.find((n) => n.includes('second opinion')) ?? ''
    expect(summary).toMatch(/agrees on .*number.*issue_date.*payable/)
    expect(summary).toContain('439^5')
    expect(r.flags.map((f) => f.code)).not.toContain('ocr_layers_disagree')
  })

  it('nothing personal from the Grainger page is read into its values, lines or sources', () => {
    const r = results['grainger-scan'].read
    const text = JSON.stringify({ v: r.values, l: r.lines, refs: r.refs, n: r.notes })
    expect(text).not.toMatch(/PIZZ|JEFF/i)
  })

  it('forced red: NYDOT with its OCR layer made visible ("3 Tr" to "0 Tr") reads unlabelled, and the must-never fires', async () => {
    const e = expected['sds-nydot']
    const bytes = readFileSync(fileOf(e))
    const changed = Buffer.from(bytes.toString('latin1').replace(/(?<![0-9.])3 Tr\b/g, '0 Tr'), 'latin1')
    expect(changed.length).toBe(bytes.length)
    const r = toReading(await intake(changed, 'nydot-visible-layer.pdf', fresh()))
    const s = scoreReading(e, r)
    expect(s.mustNever).toContain('ocr_read_without_saying_so')
    expect(gateProblems(e, s, r).length).toBeGreaterThan(0)
  }, 300_000)
})

// ---- C2.3: the material class, and the rover rebuilt from files ----

/** The six moved 25-pack pages, as 03b records them read from their parent pages on 2026-11-11 (all steel). */
const MOVED_03B: Record<string, string> = {
  '2801-0004-0008': '0.29', '2812-0004-0007': '0.78', '2800-0004-0008': '1.7', '2800-0004-0010': '1.8', '2800-0004-0012': '2.0', '2800-0004-0016': '2.3',
}
const r3 = (x: string | Decimal, dp: number) => new Decimal(x).toDecimalPlaces(dp).toFixed(dp)
function uncountedMass(res: ProductResult, times = new Decimal(1)): Decimal {
  let m = new Decimal(0)
  for (const o of res.operations)
    for (const i of o.inputs) {
      if (i.made) m = m.plus(uncountedMass(i.made, times.times(i.quantity!)))
      else if (!i.factor && i.massKg) m = m.plus(new Decimal(i.massKg).times(times))
    }
  return m
}

describe('stage C2.3: material class and the rover from files', () => {
  it('the material-class rules give 03b\'s class and basis on all 52 pages, and never a class where none is stated', () => {
    const key = JSON.parse(readFileSync(path.join(DIR, 'keys', 'material-class.json'), 'utf8')) as { pages: Record<string, { material: string | null; class: string; basis: string }> }
    const wrong = Object.entries(key.pages).filter(([, p]) => {
      const c = materialClass(p.material)
      return c.class !== p.class || c.basis !== p.basis
    })
    expect(wrong).toEqual([])
    expect(Object.values(key.pages).filter((p) => p.class === 'none_stated').length).toBe(3)
  })

  async function rover(withMovedAnswers: boolean) {
    const list = await confirmedIntake(readFileSync(path.join(ROOT, 'tests', 'fixtures', 'import', 'nasa-jpl-osr', 'parts_list.csv')), 'parts_list.csv', fresh())
    const specs = await intake(readFileSync(fileOf(expected['gobilda-specs'])), 'gobilda-specs-2026-11-11.jsonl', fresh())
    const urlOf = new Map(list.read.lines.map((l) => [String(l.fields.part_number), String(l.fields.url)]))
    const moved: Record<string, MovedAnswer> = {}
    if (withMovedAnswers) for (const [sku, g] of Object.entries(MOVED_03B)) moved[urlOf.get(sku)!] = { weight_g: g, material: 'Steel', source: '03b, read from the parent product page on 2026-11-11' }
    const model = applySpecs(partsListModel(list, { pack: 'packs' }, { id: 'rover', name: 'Open Source Rover' }), list, specs, { moved_page: moved })
    return { model, specs, res: evaluate(model, 'rover', { asOf: '2026-11-13' }) }
  }
  /** A person uses every held suggestion (R1): each part's spec-sheet material read to its USLCI dataset. */
  function useEverySuggestion(model: Model): Model {
    const items = Object.fromEntries(Object.entries(model.items).map(([id, it]) => {
      if (it.category !== 'part' || it.factors.length) return [id, it]
      const s = suggestFor(it)
      return [id, s && isMatch(s) ? { ...it, factors: [factorOfMatch(s)] } : it]
    }))
    return { ...model, items }
  }

  // R1: a spec sheet gives a weight and a material, never a factor; the factor waits for a person to use the suggestion.
  it('parts_list.csv, the spec records and the answers give 792 pieces and 9.284 kg, and no carbon until a suggestion is used', async () => {
    const { model, specs, res } = await rover(true)
    expect(specs.asked.map((q) => q.code)).toEqual(['moved_page'])
    const ex = explode(model, 'rover', '2026-11-13')
    const pieces = Object.entries(ex.items).reduce((a, [id, v]) => a.plus(new Decimal(v.quantity).times(v.unit === 'pack' ? model.items[id].perPurchase! : '1')), new Decimal(0))
    expect(pieces.toFixed()).toBe('792')
    expect(r3(res.massKg!, 3)).toBe('9.284')
    expect(Object.values(model.items).filter((i) => i.category === 'part').every((i) => i.factors.length === 0)).toBe(true)
    expect(new Decimal(res.kg).isZero()).toBe(true)
  })

  // Worked by hand from the raw files, apart from the app's code: research/v2/redesign/answer-sets/r1-factors/rover-hand.py
  // (it first reproduces 03b's 9.284 kg, 26.69, 32.92 and 3.130 kg with the old class factors). USLCI per kg, IPCC AR6:
  // aluminium ingot mix 4.64662441, hot-rolled steel 1.55114872, stainless 304 coil 7.78626241, ABS 3.11734334, GFRP 4.22087872.
  it('every suggestion used: 15.35 kg CO2e direct, 15.96 with the three stand-ins, 5.228 kg uncounted (56.3%)', async () => {
    const { model } = await rover(true)
    const used = useEverySuggestion(model)
    const res = evaluate(used, 'rover', { asOf: '2026-11-13' })
    expect(r3(res.massKg!, 3)).toBe('9.284')
    const direct = new Decimal(res.kgByRule.supplier).plus(res.kgByRule.industry).plus(res.kgByRule.global)
    expect(r3(direct, 6)).toBe('15.352152')
    expect(r3(res.kgByRule.proxy, 6)).toBe('0.608620')
    expect(r3(res.kg, 6)).toBe('15.960772')
    const unc = uncountedMass(res)
    expect(r3(unc, 5)).toBe('5.22844')
    expect(r3(unc.div(res.massKg!).times(100), 1)).toBe('56.3')
    // The stand-ins say so (fault 15): the two pillow-block pages and the hinge, read at their first-named material.
    const proxies = Object.values(used.items).filter((i) => i.factors[0]?.rule === 'proxy')
    expect(proxies.map((i) => i.id).sort()).toEqual(['1604-0043-0032', '1608-0001-0001', '2902-0003-0001'])
    for (const p of proxies) expect(p.factors[0].source.label).toMatch(/^stand-in: USLCI: /)
    // Every other category is carried with it (R1): acidification over the rover is a sum of mass x each dataset's value.
    expect(new Decimal(res.impacts.acid).gt(0)).toBe(true)
    expect(res.carbonOnly).toEqual([])
  })

  it('what is not suggested says why: the wheels\' plastic is not named, nylon has no USLCI dataset, the motors state no material', async () => {
    const { model } = await rover(true)
    const said = (sku: string) => suggestFor(model.items[sku])
    expect(said('3616-0014-0144')).toMatchObject({ on: 'spec_sheet', answer: expect.stringMatching(/plastic is not named/) })
    expect(said('2911-0014-0001')).toMatchObject({ on: 'spec_sheet', answer: expect.stringMatching(/no nylon/) })
    expect(said('5203-2402-0027')).toBeNull()
  })

  it('every part with a weight has its page or an answer behind it, and every counted factor a cited source', async () => {
    const { model } = await rover(true)
    for (const it of Object.values(model.items).filter((i) => i.category === 'part')) {
      if (it.weightKg) expect(it.weightSource?.label, it.id).toBeTruthy()
      for (const f of it.factors) expect(f.source.label, it.id).toBeTruthy()
    }
    const motor = model.items['5203-2402-0027']
    expect(motor.factors).toEqual([])
    expect(motor.weightKg).toBe('0.437')
  })

  it('without the answer for the six moved pages the mass comes up short and the question stays open, never filled in', async () => {
    const { model, specs, res } = await rover(false)
    expect(specs.asked[0].covers).toHaveLength(6)
    for (const sku of Object.keys(MOVED_03B)) expect(model.items[sku].weightKg ?? null).toBeNull()
    expect(res.massKg == null || new Decimal(res.massKg).lt('9.284')).toBe(true)
  })
})

