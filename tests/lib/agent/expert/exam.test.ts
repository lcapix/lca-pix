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
    for (const f of ['plants.ts', 'run.ts']) {
      expect(read(f).replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, ''), f).not.toMatch(/answers|RECC|ARC2|assessor/i)
    }
    expect(read('plants.ts')).not.toMatch(/node:fs|readFile/)
    expect(read('run.ts').match(/readFileSync\(/g)).toHaveLength(1)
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
  it('the engine\'s own list is ten changes with figures from the plant\'s bills', () => {
    const l = engineList(plant)
    expect(l.top).toHaveLength(10)
    expect(Object.keys(l.figures).length).toBeGreaterThan(100)
  })
})
