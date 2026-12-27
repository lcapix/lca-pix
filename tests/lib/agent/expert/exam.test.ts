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
    for (const f of ['run.ts', 'trial.ts']) expect(read(f).match(/readFileSync\(/g), f).toHaveLength(1)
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
    const two = await expertLists(plants, ask, { tokensIn: 2500, tokensOut: 10_000 }, { tokensIn: 1000, tokensOut: 400 })
    expect([two.lists.length, two.spent, two.stopped]).toEqual([2, { tokensIn: 2000, tokensOut: 800 }, 'stopped after 2 plants: the next could pass the amount allowed'])
    const none = await expertLists([plant], async () => ({ json: {}, servedBy: RECORDED, tokensIn: 10, tokensOut: 5 }), { tokensIn: 1e6, tokensOut: 1e6 }, { tokensIn: 1, tokensOut: 1 })
    expect([none.lists[0].top, none.refused, none.spent]).toEqual([[], ['ZZ0001'], { tokensIn: 20, tokensOut: 10 }])
    expect(new AgentFailed('x').name).toBe('AgentFailed')
  })
  it('a call that failed without saying what it used is counted as the most it could take, and nothing more is asked', async () => {
    const plants = [plant, { ...plant, ID: 'ZZ0002' }, { ...plant, ID: 'ZZ0003' }], reply = { json: goodReply(examPayload(plant)), servedBy: RECORDED, tokensIn: 1000, tokensOut: 400 }
    let asked = 0
    const lost = await expertLists(plants, async () => { if (++asked === 2) throw new AgentFailed('The API could not be reached'); return reply }, { tokensIn: 1e6, tokensOut: 1e6 }, { tokensIn: 9000, tokensOut: 5000 })
    expect([asked, lost.lists.map((l) => l.id), lost.refused, lost.spent]).toEqual([2, ['ZZ0001'], ['ZZ0002'], { tokensIn: 10_000, tokensOut: 5400 }])
    expect(lost.stopped).toMatch(/^stopped at plant 2, a call that did not say what it used.*could not be reached$/)
    // One that says what it used is counted as that, its list is empty, and the next plant is asked.
    asked = 0
    const cut = await expertLists(plants, async () => { if (++asked === 2) throw new AgentFailed('The answer was cut off before it finished', 1000, 64_000); return reply }, { tokensIn: 1e6, tokensOut: 1e6 }, { tokensIn: 9000, tokensOut: 5000 })
    expect([asked, cut.stopped, cut.spent, cut.lists[1].top]).toEqual([3, null, { tokensIn: 3000, tokensOut: 64_800 }, []])
  })
  it('the engine\'s own list is ten changes with figures from the plant\'s bills', () => {
    const l = engineList(plant)
    expect(l.top).toHaveLength(10)
    expect(Object.keys(l.figures).length).toBeGreaterThan(100)
  })
})
