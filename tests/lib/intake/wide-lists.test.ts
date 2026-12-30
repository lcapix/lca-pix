/**
 * A very wide parts list, as a car's teardown is kept: over thirty columns with sentences for headings, a mark in every cell
 * nobody filled, parts numbered inside one another with a letter on each assembly ("4.A"), steps of the work among them, a set
 * of columns for each material of a part, and costs that add up over every row, the assemblies' too. The scooter is made up,
 * small enough to add up by hand; no real list's rows are copied here.
 */
import { describe, expect, it } from 'vitest'
import { answer, intake, type IntakeContext } from '@/lib/intake'
import { partsListModel } from '@/lib/intake/map'
import { evaluate } from '@/lib/model/engine'
import { coverage } from '@/lib/workspace/plausibility'
import { notCountedAll } from '@/lib/workspace/products'
import type { ProductResult } from '@/lib/model/types'

const NOTES = Array.from({ length: 18 }, (_, i) => `Notes ${i + 1}, what the person taking it apart saw of how this part is held in its place, what it is joined to and what was new about it`)
const HEAD = ['Item', 'Mfg. PN / OP Sequence #', 'MOR Class', 'Part Name/Description or Operation Description', 'Qty', 'Unit Mass "kg"', 'Mass Total (Per Row) "kg"', 'Material 1', 'Material 1 Spec', 'Material 1 Mass "kg"', 'Material 2', 'Material 2 Spec', 'Material 2 Mass "kg"',
  'Labor Cost', 'Total Direct Cost', 'Total Indirect Cost', 'Total Mfg Cost', 'Database PN ID "Please Read"', ...NOTES]
type P = [no: string, cls: string, name: string, qty: number, kg: number | null, cost: number, ...of: Array<[string, string?, number?]>]
const steel: [string] = ['Steel_Carbon_Wrought'], alu: [string] = ['Aluminum_Layer']
const ROWS: P[] = [
  ['1', 'Fstnr', 'Bolt_Rear Shield', 4, 0.01, 0.4, steel],
  ['2', 'T1-Cmp', 'Rear Shield', 1, 0.5, 2, ['Polymer_Thermoplastic_PP', 'PP-GF40']],
  ['OP', 'OEM - OP', 'Disconnect the harness', 1, null, 0],
  ['3.M', 'OE-Asy', 'Deck', 1, 5, 1.5],
  ['3.1', 'T1-Cmp', 'Deck Plate', 1, 4, 10, alu],
  ['3.2', 'T1-Cmp', 'Grip Tape', 1, 0.2, 1, ['Polymer_Thermoplastic_PA', 'PA6']],
  ['3.3', 'Fstnr', 'Deck Screw', 8, 0.1, 0.8, steel],
  // Two wheels of 1.5 kg; the lines inside weigh one wheel, 1.0 + 0.5.
  ['4.A', 'T1-Asy', 'Wheel', 2, 1.5, 2],
  ['4.1', 'T1-Cmp', 'Tyre', 1, 1, 5, ['Rubber', undefined, 0.8], ['Steel_Carbon_Wrought', undefined, 0.2]],
  ['4.2', 'T1-Cmp', 'Hub', 1, 0.5, 3, alu],
  // Three packs of 1 kg; the lines inside weigh all three, 12 x 0.2 + 6 x 0.1.
  ['5.A', 'T1-Asy', 'Cell Holder', 3, 1, 0.6],
  ['5.1', 'T1-Cmp', 'Cell Sleeve', 12, 0.2, 24, alu],
  ['5.2', 'T1-Cmp', 'Strap', 6, 0.1, 0.6, steel],
  ['6.A', 'T1-Asy', 'Handlebar', 1, 2, 0.5],
  ['6.1', 'T1-Cmp', 'Bar', 1, 1.2, 6, alu],
  ['6.2', 'T1-Cmp', 'Grip', 2, 0.1, 1, ['Rubber']],
  ['6.3', 'T1-Cmp', 'Lever', 2, 0.1, 3, alu],
  ['6.4', 'T1-Cmp', 'Clamp', 1, 0.2, 1, alu],
  ['6.5', 'T1-Cmp', 'Brake Line', 1, 0.2, 2, steel],
  ['7', 'T1-Cmp', 'Bell', 1, 0.1, 1, steel],
  ['8', 'T1-Cmp', 'Mudguard', 1, 0.2, 4, ['Polymer_Thermoplastic_PP', 'PP']],
  ['9', 'T1-Cmp', 'Stand', 1, 0.5, 3, steel],
]
const SUM = 72.4 // every row's cost, the assemblies' too: 2.4 + 13.3 + 10 + 25.2 + 13.5 + 8
const MARK = '-----'
function sheet(rows = ROWS): Buffer {
  const q = (s: unknown) => `"${String(s).replace(/"/g, '""')}"`
  const line = (i: number, [no, cls, name, qty, kg, cost, a, b]: P) => {
    const m = (x: [string, string?, number?] | undefined, all: number) => (x ? [x[0], x[1] ?? MARK, x[2] ?? all] : [MARK, MARK, 0])
    return [i, no, cls, name, qty, kg ?? 0, qty * (kg ?? 0), ...m(a, qty * (kg ?? 0)), ...m(b, 0), 0, (cost * 0.75).toFixed(4), (cost * 0.25).toFixed(4), cost.toFixed(4), `SC_${i}_00`, ...NOTES.map(() => MARK)].map(q).join(',')
  }
  const total = rows.reduce((n, r) => n + r[5], 0)
  return Buffer.from([HEAD.map(q).join(','), line(1, ['M', 'OE-Asy', 'Scooter S1', 1, 14.4, total]), ...rows.map((r, i) => line(i + 2, r))].join('\n'))
}

/** Read as a person does: the columns confirmed as proposed, then the rows asked about, each as proposed or as said. */
async function read(buf: Buffer, say?: string) {
  const mem = new Map<string, string>()
  // As the database keeps an answer: its layout in 2,000 letters.
  const key = (c: string, l: string, q: string) => { if (l.length > 2000) throw new Error('longer than the database keeps'); return `${c}|${l}|${q}` }
  const ctx: IntakeContext = { company: 'c', kept: new Set(), memory: { get: (c, l, q) => mem.get(key(c, l, q)), set: (c, l, q, a) => void mem.set(key(c, l, q), a) } }
  const again = () => intake(buf, 'scooter.csv', { ...ctx, kept: new Set() })
  const first = await again()
  answer(ctx, first, { confirm_columns: first.asked.find((x) => x.code === 'confirm_columns')!.proposed })
  let r = await again()
  const odd = r.asked.find((x) => x.code.startsWith('odd_rows'))
  if (odd) { answer(ctx, r, { [odd.code]: say ?? odd.proposed }); r = await again() }
  return { first, r, odd }
}
/** What one product takes of each part, down through its assemblies, and the weight and cost of it all. */
function built(r: Awaited<ReturnType<typeof read>>['r']) {
  const model = partsListModel(r, {}, { id: 'p', name: 'Scooter' }), res = evaluate(model, 'p', { asOf: '2026-12-30' }), n: Record<string, number> = {}
  const walk = (x: ProductResult, by: number) => { for (const i of x.operations.flatMap((o) => o.inputs)) { const q = by * Number(i.quantity); if (i.made) { n[i.label] = (n[i.label] ?? 0) + q; walk(i.made, q) } else n[i.label] = Number(((n[i.label] ?? 0) + q).toFixed(6)) } }
  walk(res, 1)
  return { model, res, n }
}

describe('a list of over thirty columns', () => {
  it('is known for a parts list, and its layout is confirmed once: the answer is found again however long the headings are', async () => {
    const { first, r, odd } = await read(sheet())
    expect([HEAD.join('|').length > 2000, first.kind.value, first.asked.map((q) => q.code)]).toEqual([true, 'bom', ['confirm_columns']])
    expect(first.asked[0].text).toMatch(/^This table's layout is new \(36 columns\)/)
    expect([odd, r.asked]).toEqual([undefined, []])
    expect(r.read.whole).toMatchObject({ name: 'Scooter S1', weighs_kg: 14.4 })
  })
  it('another list of the same length and start is another layout', async () => {
    const one = await read(sheet()), two = Buffer.from(sheet().toString().replace(/Notes 18, what/g, 'Notes 18, who'))
    expect((await read(two)).r.layout).not.toBe(one.r.layout)
    expect(one.r.layout.length).toBeLessThanOrEqual(2000)
  })
  it('a letter after the number is an assembly; a step of the work with no weight and no cost is no part', async () => {
    const { r } = await read(sheet())
    expect(r.read.lines.map((l) => l.fields.name)).not.toContain('Disconnect the harness')
    expect(r.read.notes?.join(' ')).toMatch(/left out, a step of the work and not a part, with no weight and no cost: row 5/)
    expect(r.read.assemblies?.map((a) => [a.name, a.times])).toEqual([['Deck', 1], ['Wheel', 2], ['Cell Holder', 3], ['Handlebar', 1]])
  })
  it('amounts inside an assembly are for one of it or for all of them, by which of the two its weight says', async () => {
    const { r } = await read(sheet()), { n } = built(r)
    expect([n.Tyre, n.Hub, n['Cell Sleeve'], n.Strap]).toEqual([2, 2, 12, 6])
    // 0.04 + 0.5 + 5 + 2 x 1.5 + 3 + 2 + 0.1 + 0.2 + 0.5
    expect(Number(built(r).res.massKg)).toBeCloseTo(14.34, 6)
  })
  it('the cost is every row added up, as the list\'s own total is, though a wheel\'s lines are for one of the two', async () => {
    const { r } = await read(sheet())
    expect([r.read.totals.amount, Number(Number(built(r).res.cost).toFixed(6))]).toEqual([SUM, SUM])
  })
  it('a part of two materials is counted by each one\'s weight; one material and its grade are its own', async () => {
    const { r } = await read(sheet()), { n, model } = built(r)
    expect(r.read.lines.find((l) => l.fields.name === 'Tyre')!.mix).toEqual([{ material: 'Rubber', share: '0.8' }, { material: 'Steel Carbon Wrought', share: '0.2' }])
    // Two tyres of 1 kg.
    expect([n.Rubber, n['Steel Carbon Wrought']]).toEqual([1.6, 0.4])
    const of = (name: string) => Object.values(model.items).find((i) => i.name === name)?.material
    expect([of('Rear Shield'), of('Mudguard'), of('Hub')]).toEqual(['Polymer Thermoplastic PP (PP-GF40)', 'Polymer Thermoplastic PP', 'Aluminum Layer'])
  })
  it('a part of two materials has one price for all of it, so neither material is said to have none', async () => {
    const { r } = await read(sheet()), { res, model } = built(r)
    const c = coverage(res, model), missing = (x: ProductResult) => notCountedAll(x).filter((i) => /no price/.test(i.why)).map((i) => i.label)
    expect([c.notCosted, c.costShare, missing(res)]).toEqual([[], '100.0', []])
    // With no price on the tyre itself, both of its materials are missing one.
    const tyre = Object.values(model.items).find((i) => i.name === 'Tyre, bought whole')!, bare = { ...model, items: { ...model.items, [tyre.id]: { ...tyre, prices: [] } } }, without = evaluate(bare, 'p', { asOf: '2026-12-30' })
    expect(missing(without)).toEqual(['Rubber', 'Steel Carbon Wrought', 'Tyre, bought whole'])
    expect(coverage(without, bare).notCosted).toEqual(['Rubber', 'Steel Carbon Wrought', 'Tyre, bought whole'])
  })
  it('a row numbered as a step and filed as a part is asked about: a part where it costs something, not one where it costs nothing', async () => {
    // Four more steps: five of the six are filed as work, so the sixth is told apart by it.
    const steps = Array.from({ length: 4 }, (_, i): P => ['OP', 'OEM - OP', `Set down panel ${i + 1}`, 1, null, 0])
    const why = 'the list numbers it as a step of the work and files it as a part, and gives it no weight'
    const one = async (name: string, cost: number) => { const { odd, r } = await read(sheet([...ROWS, ...steps, ['OP', 'T1-Cmp', name, 1, null, cost]])); return [...Object.values(odd?.proposals ?? {}).map((v) => [v.value, v.reason]), r.read.lines.some((l) => l.fields.name === name)] }
    expect(await one('Control Unit', 12)).toEqual([['a part', `Control Unit, amount 1: ${why}`], true])
    expect(await one('Clip for the panel', 0)).toEqual([['not a part', `Clip for the panel, amount 1: ${why} and no cost`], false])
  })
  it('steps can be numbered of their own (OP.1, OP.2), and filed with the parts by a list that has no word for work', async () => {
    const steps = Array.from({ length: 5 }, (_, i): P => [`OP.${i + 1}`, 'T1-Cmp', `Twist clip ${i + 1} out`, 1, null, 0])
    const { r, odd } = await read(sheet([...ROWS.map((x): P => (x[0] === 'OP' ? ['OP.1', 'T1-Cmp', 'Disconnect the harness', 1, null, 0] : x)), ...steps]))
    expect([odd, r.read.lines.filter((l) => /^(Twist|Disconnect)/.test(String(l.fields.name)))]).toEqual([undefined, []])
    expect(r.read.notes?.join(' ')).toMatch(/left out, a step of the work and not a part, with no weight and no cost: 6 rows: 5, 25 to 29/)
    expect(r.read.flags?.join(' ') ?? '').not.toMatch(/nothing one level up|one part number on parts of different names/)
  })
  it('a line under the list that says the total again does not hide what the total is made of', async () => {
    const list = sheet().toString(), cells = HEAD.map((h) => (h === 'Total Mfg Cost' ? SUM.toFixed(4) : h === 'Item' ? 'Check to level' : ''))
    const { r } = await read(Buffer.from(`${list}\n${cells.map((c) => `"${c}"`).join(',')}`), undefined)
    expect([r.read.totals.amount, Number(Number(built(r).res.cost).toFixed(6))]).toEqual([SUM, SUM])
  })
})
