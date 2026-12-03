/**
 * The grounding check, on the payload built from the real Odoo files: an answer is kept only where it rests on what
 * the agent was given. The answers below are hand-written model answers (the shape the API returns), naming the files'
 * own names; each test breaks one rule.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { plantNames } from '@/lib/agent/names'
import { buildPayload, type AgentPayload, type PayloadKey } from '@/lib/agent/payload'
import { ground, type AgentOutput } from '@/lib/agent/ground'
import { odooFiles } from './real-files'

let payload: AgentPayload
let key: PayloadKey
beforeAll(async () => {
  ;({ payload, key } = buildPayload(plantNames(await odooFiles())))
})

const n = (name: string) => payload.names.find((x) => x.name === name)!
type Placed = AgentOutput['placed'][number]
const place = (name: string, tier: Placed['tier'], parent: string | null, serves: string[] = [], rows?: string[]): Placed => ({
  id: n(name).id, name, tier, parent: parent ? n(parent).id : 'SITE', parent_name: parent ?? 'the site',
  serves: serves.map((s) => n(s).id), rows: rows ?? n(name).rows.slice(0, 1), why: 'printed on the same row',
})
const run = (placed: Placed[], questions: AgentOutput['questions'] = []) => ground({ placed, questions }, payload, key)
const keptNames = (g: ReturnType<typeof run>) => g.placed.map((p) => p.name.name).sort()

describe('the grounding check', () => {
  it('keeps a placement that rests on the rows it was given, with the sightings it cites', () => {
    const g = run([place('Assembly 1', 'line', null, ['Drawer']), place('Testing', 'operation', 'Assembly 1', ['Drawer']), place('Drawer', 'product', null)])
    expect(g.dropped).toEqual([])
    expect(keptNames(g)).toEqual(['Assembly 1', 'Drawer', 'Testing'])
    const testing = g.placed.find((p) => p.name.name === 'Testing')!
    expect(testing.parent).toBe(n('Assembly 1').id)
    expect(testing.serves).toEqual([n('Drawer').id])
    expect(testing.rows.map((s) => s.ref)).toEqual(['odoo-demo-exports-as-tabs.xlsx › operations.csv row 4'])
    expect(testing.rows[0].printed).toBe('Testing')
  })

  it('drops a name it was not given, and counts it as invented', () => {
    const g = run([{ id: 'N999', name: 'Main line', tier: 'line', parent: 'SITE', parent_name: 'the site', serves: [], rows: ['F1 row 2'], why: '' }])
    expect(g.placed).toEqual([])
    expect(g.dropped).toEqual([expect.objectContaining({ id: 'N999', name: 'Main line', invented: true })])
  })

  it('drops a given id carrying another name, as invented', () => {
    const g = run([{ ...place('Testing', 'operation', 'Assembly 1'), name: 'Testing station' }, place('Assembly 1', 'line', null)])
    expect(g.dropped).toEqual([expect.objectContaining({ name: 'Testing station', invented: true })])
    expect(keptNames(g)).toEqual(['Assembly 1'])
  })

  it("drops an item that cites a row its name is not printed at (another name's row)", () => {
    const g = run([place('Assembly 1', 'line', null), place('Testing', 'operation', 'Assembly 1', [], n('Packing').rows)])
    expect(g.dropped).toEqual([expect.objectContaining({ name: 'Testing', invented: false })])
    expect(g.dropped[0].why).toContain('is not printed at')
    // Left unanswered, it comes back as a plain question.
    expect(g.questions.map((q) => q.name.name)).toContain('Testing')
  })

  it('drops an item that cites no row', () => {
    const g = run([place('Assembly 1', 'line', null, [], [])])
    expect(g.dropped).toEqual([expect.objectContaining({ name: 'Assembly 1', why: 'Assembly 1 cites no row' })])
  })

  it('drops an item whose parent is not a given name, or whose parent name does not match its id', () => {
    const invented = run([{ ...place('Testing', 'operation', null), parent: 'N999', parent_name: 'Line A' }])
    expect(invented.dropped).toEqual([expect.objectContaining({ name: 'Testing', invented: true })])
    const mismatched = run([place('Assembly 1', 'line', null), { ...place('Testing', 'operation', 'Assembly 1'), parent_name: 'Assembly 3' }])
    expect(mismatched.dropped).toEqual([expect.objectContaining({ name: 'Testing', invented: true })])
  })

  it('drops an item that serves a product it was not given', () => {
    const g = run([{ ...place('Assembly 1', 'line', null), serves: ['N999'] }])
    expect(g.dropped).toEqual([expect.objectContaining({ name: 'Assembly 1', invented: true })])
  })

  it('turns a placement under something that is not a place above it into a question, and whatever sat under it too', () => {
    // Testing under a product; Assembly under Testing is then unsettled as well; an operation under an operation is not higher.
    const g = run([
      place('Drawer', 'product', null), place('Testing', 'operation', 'Drawer'), place('Assembly 1', 'line', null),
      place('Packing', 'operation', 'Assembly 1'), place('Manual Assembly', 'operation', 'Packing'),
    ])
    expect(keptNames(g)).toEqual(['Assembly 1', 'Drawer', 'Packing'])
    const asked = g.questions.filter((q) => ['Testing', 'Manual Assembly'].includes(q.name.name))
    expect(asked.map((q) => q.question)).toEqual([
      'Where does Testing sit? The files link it to Drawer, which is not a place above it on the map.',
      'Where does Manual Assembly sit? The files link it to Packing, which is not a place above it on the map.',
    ])
  })

  it('keeps only products among what a place serves', () => {
    const g = run([place('Assembly 1', 'line', null, ['Drawer', 'Testing']), place('Testing', 'operation', 'Assembly 1'), place('Drawer', 'product', null)])
    expect(g.placed.find((p) => p.name.name === 'Assembly 1')!.serves).toEqual([n('Drawer').id])
  })

  it('makes every name it left out a plain question, so each given name is answered once', () => {
    const g = run([place('Assembly 1', 'line', null)])
    const answered = [...g.placed.map((p) => p.id), ...g.questions.map((q) => q.id)].sort()
    expect(answered).toEqual(payload.names.map((x) => x.id).sort())
    expect(g.questions.find((q) => q.name.name === 'Drill 1')!.question).toBe('Where does Drill 1 go on the plant map? It was not placed.')
  })

  it("keeps the agent's own question, citing the name's own rows", () => {
    const g = run([], [{ id: n('Assembly 2').id, name: 'Assembly 2', question: 'Nothing in the files runs on Assembly 2. Is it still in use?', rows: n('Assembly 2').rows }])
    const q = g.questions.find((x) => x.name.name === 'Assembly 2')!
    expect(q.question).toBe('Nothing in the files runs on Assembly 2. Is it still in use?')
    expect(q.rows.map((s) => s.printed)).toEqual(['Assembly 2'])
  })

  it('keeps the first answer for a name and drops a second one', () => {
    const g = run([place('Assembly 1', 'line', null), place('Assembly 1', 'stage', null)])
    expect(g.placed.filter((p) => p.name.name === 'Assembly 1').map((p) => p.tier)).toEqual(['line'])
    expect(g.dropped).toEqual([expect.objectContaining({ name: 'Assembly 1', invented: false })])
  })
})
