// The exam's rules in code (V2 sprint T7): the expert's side cannot be given a recommendation, by any door.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { AgentFailed } from '@/lib/agent/call'
import { engineList, ExamFile, examPayload, ExamPlant, expertLists } from '../../../../scripts/expert/exam/plants'
import { goodReply, RECORDED } from './replies'

const read = (f: string) => readFileSync(path.join(process.cwd(), 'scripts/expert/exam', f), 'utf8')
/** A made-up plant in the exam's form. */
const plant: ExamPlant = { ID: 'ZZ0001', NAICS: '332710', EC_plant_usage: '2000000', EC_plant_cost: '160000', ED_plant_usage: '5000', ED_plant_cost: '60000', E2_plant_usage: '10000', E2_plant_cost: '90000', other_fuel: false }

describe('the exam', () => {
  it('refuses a plant that comes with its recommendations, their count, or anything else', () => {
    expect(ExamPlant.safeParse(plant).success).toBe(true)
    for (const extra of [{ RECC_COUNT_recc: 7 }, { ARC2: '2.7142' }, { told: ['2.7142'] }, { FY: 2024 }, { STATE: 'NC' }, { CENTER: 'NC' }]) {
      expect(ExamPlant.safeParse({ ...plant, ...extra }).success, JSON.stringify(extra)).toBe(false)
      expect(ExamFile.safeParse({ seed: 1, drawn: [{ ...plant, ...extra }], fy2026: [] }).success).toBe(false)
    }
    expect(ExamFile.safeParse({ seed: 1, drawn: [], fy2026: [], answers: {} }).success).toBe(false)
  })
  it('the side that makes the lists names no file of answers and reads one file only', () => {
    for (const f of ['plants.ts', 'run.ts', 'trial.ts']) {
      expect(read(f).replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, ''), f).not.toMatch(/answers|RECC|ARC2|assessor/i)
    }
    expect(read('plants.ts')).not.toMatch(/node:fs|readFile/)
    expect(read('run.ts').match(/readFileSync\([^)]*\)/g)).toEqual(["readFileSync(EXAM_PLANTS, 'utf8')"])
    // The trial also reads its own file, to go on after it was cut short.
    expect(read('trial.ts').match(/readFileSync\([^)]*\)/g)).toEqual(["readFileSync(plantsFile, 'utf8')", "readFileSync(out, 'utf8')"])
  })
  it('the split copies an allowed list of columns, and none is a recommendation\'s', () => {
    const allowed = /ALLOWED = \[([\s\S]*?)\]/.exec(read('split.py'))![1].match(/'([^']+)'/g)!.map((x) => x.slice(1, -1))
    expect(new Set([...allowed, 'other_fuel'])).toEqual(new Set(Object.keys(ExamPlant.shape)))
    expect(read('split.py').indexOf('isin(CLOSED)')).toBeLessThan(read('split.py').indexOf('groupby'))
  })
  it('what the expert would be sent holds neither the plant\'s id nor its year', () => {
    const sent = JSON.stringify(examPayload(plant))
    expect(sent).not.toMatch(/ZZ0001|20(1|2)\d"/)
  })
  it('stops before the amount allowed could be passed, and a reply refused twice scores as an empty list', async () => {
    const plants = [plant, { ...plant, ID: 'ZZ0002' }, { ...plant, ID: 'ZZ0003' }]
    const ask = async () => ({ json: goodReply(examPayload(plant)), servedBy: RECORDED, tokensIn: 1000, tokensOut: 400 })
    const two = await expertLists(plants, ask, 0.03, { tokensIn: 1000, tokensOut: 400 })
    expect([two.lists.length, two.spent, two.stopped]).toEqual([2, { tokensIn: 2000, tokensOut: 800 }, 'stopped after 2 plants: the next could pass the amount allowed'])
    const none = await expertLists([plant], async () => ({ json: {}, servedBy: RECORDED, tokensIn: 10, tokensOut: 5 }), 100, { tokensIn: 1, tokensOut: 1 })
    expect([none.lists[0].top, none.refused, none.spent]).toEqual([[], ['ZZ0001'], { tokensIn: 20, tokensOut: 10 }])
    expect(new AgentFailed('x').name).toBe('AgentFailed')
  })
  it('a call that failed without saying what it used is counted as the most it could take, and nothing more is asked', async () => {
    const plants = [plant, { ...plant, ID: 'ZZ0002' }, { ...plant, ID: 'ZZ0003' }], reply = { json: goodReply(examPayload(plant)), servedBy: RECORDED, tokensIn: 1000, tokensOut: 400 }
    let asked = 0
    const lost = await expertLists(plants, async () => { if (++asked === 2) throw new AgentFailed('The API could not be reached'); return reply }, 100, { tokensIn: 9000, tokensOut: 5000 })
    expect([asked, lost.lists.map((l) => l.id), lost.refused, lost.spent]).toEqual([2, ['ZZ0001'], ['ZZ0002'], { tokensIn: 10_000, tokensOut: 5400 }])
    expect(lost.stopped).toMatch(/^stopped at plant 2, a call that did not say what it used.*could not be reached$/)
    // One that says what it used is counted as that, its list is empty, and the next plant is asked.
    asked = 0
    const cut = await expertLists(plants, async () => { if (++asked === 2) throw new AgentFailed('The answer was cut off before it finished', 1000, 64_000); return reply }, 100, { tokensIn: 9000, tokensOut: 5000 })
    expect([asked, cut.stopped, cut.spent, cut.lists[1].top]).toEqual([3, null, { tokensIn: 3000, tokensOut: 64_800 }, []])
  })
  it('asks several plants at once only while every one of them could take the most and still fit', async () => {
    const plants = Array.from({ length: 6 }, (_, i) => ({ ...plant, ID: `ZZ000${i}` })), reply = { json: goodReply(examPayload(plant)), servedBy: RECORDED, tokensIn: 100, tokensOut: 100 }
    let now = 0; const seen: number[] = []
    const ask = async () => { seen.push(++now); await new Promise((go) => setTimeout(go, 5)); now--; return reply }
    const all = await expertLists(plants, ask, 100, { tokensIn: 1000, tokensOut: 1000 }, undefined, { atOnce: 4 })
    expect([Math.max(...seen), all.lists.length, all.stopped, all.asking, all.spent]).toEqual([4, 6, null, [], { tokensIn: 600, tokensOut: 600 }])
    // Room for two at the most each at first, then for one, then for none.
    seen.length = 0
    const tight = await expertLists(plants, ask, 0.048, { tokensIn: 1000, tokensOut: 1000 }, undefined, { atOnce: 4 })
    expect([Math.max(...seen), tight.lists.length]).toEqual([2, 6])
    const none = await expertLists(plants, ask, 0.03, { tokensIn: 1000, tokensOut: 1000 }, undefined, { atOnce: 4 })
    expect([none.lists.length, none.spent.tokensOut, none.stopped]).toEqual([3, 300, 'stopped after 3 plants: the next could pass the amount allowed'])
  })
  it('rests when told to: the plants being asked are waited for, and no other is started', async () => {
    const plants = Array.from({ length: 6 }, (_, i) => ({ ...plant, ID: `ZZ000${i}` })), reply = { json: goodReply(examPayload(plant)), servedBy: RECORDED, tokensIn: 100, tokensOut: 100 }
    let asked = 0
    const r = await expertLists(plants, async () => { asked++; await new Promise((go) => setTimeout(go, 5)); return reply }, 100, { tokensIn: 1000, tokensOut: 1000 }, undefined, { atOnce: 3, rest: () => asked >= 3 })
    expect([asked, r.lists.length, r.asking, r.spent.tokensIn]).toEqual([3, 3, [], 300])
    expect(r.stopped).toMatch(/^resting after \d plants/)
  })
  it('goes on after it was cut short: lists stand, a plant being asked counts as the most and is asked again', async () => {
    const plants = Array.from({ length: 3 }, (_, i) => ({ ...plant, ID: `ZZ000${i}` })), reply = { json: goodReply(examPayload(plant)), servedBy: RECORDED, tokensIn: 100, tokensOut: 50 }
    let cut: any, asked = 0
    await expertLists(plants, async () => { asked++; return reply }, 100, { tokensIn: 9000, tokensOut: 5000 }, (a) => { if (a.lists.length === 1 && a.asking.length) cut ??= structuredClone(a) })
    expect([cut.lists.map((l: any) => l.id), cut.asking]).toEqual([['ZZ0000'], ['ZZ0001']])
    asked = 0
    const on = await expertLists(plants, async () => { asked++; return reply }, 100, { tokensIn: 9000, tokensOut: 5000 }, undefined, { before: cut })
    expect([asked, on.lists.map((l) => l.id), on.spent, on.stopped]).toEqual([2, ['ZZ0000', 'ZZ0001', 'ZZ0002'], { tokensIn: 9300, tokensOut: 5150 }, null])
  })
  it('the 200 plants kept here are in the strict form, and none is a closed one', () => {
    const f = ExamFile.parse(JSON.parse(read('plants-200.json'))), closed = /^CLOSED.*? = \(([^)]*)\)/m.exec(read('split.py'))![1].match(/[A-Z]{2}\d{4}/g)!
    expect([f.seed, new Set(f.drawn.map((p) => p.ID)).size, closed.length]).toEqual([20261225, 200, 2])
    expect(f.drawn.filter((p) => closed.includes(p.ID))).toEqual([])
  })
  it('the engine\'s own list is ten changes with figures from the plant\'s bills', () => {
    const l = engineList(plant)
    expect(l.top).toHaveLength(10)
    expect(Object.keys(l.figures).length).toBeGreaterThan(100)
  })
})
