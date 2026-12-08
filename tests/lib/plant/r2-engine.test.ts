// R2 (doc 14): a step's place and its drivers in the engine, the step's time (its own, or an ERP routing's one
// work-centre time), the site's grid for electricity (fault 17), and the production log's job numbers.
import { describe, expect, it } from 'vitest'
import { applyChanges, evaluate, stepHours, stepTimeInput } from '@/lib/model/engine'
import type { Item, Model, Place } from '@/lib/model/types'
import { jobNumberOf } from '@/lib/workspace/sql'

const src = { label: 'test', kind: 'typed' as const }
const item = (o: Partial<Item> & { id: string; name: string; category: Item['category'] }): Item => ({ prices: [], factors: [], ...o })
const electricity = item({ id: 'electricity', name: 'Electricity', category: 'energy', prices: [{ value: '0.1', perUnit: 'kWh', source: src }], factors: [{ value: '0.4', perUnit: 'kWh', rule: 'global', source: src }] })
const steel = item({ id: 'steel', name: 'Steel', category: 'material', prices: [{ value: '2', perUnit: 'kg', source: src }], factors: [{ value: '1.5', perUnit: 'kg', rule: 'global', source: src }] })
const setter = item({ id: 'setter', name: 'Setter time', category: 'labour', prices: [{ value: '30', perUnit: 'h', source: src }], factors: [] })

const machining = (): Place => ({
  id: '7', name: 'Machining', kind: 'operation', parentId: '1', path: ['Line A', 'Plant'],
  drivers: [
    { id: 'd1', basis: 'hour', label: 'Machine power', item: electricity, quantity: '10', unit: 'kWh', source: src },
    { id: 'd2', basis: 'hour', label: 'Machinist', amount: '20', currency: 'USD', source: src },
    { id: 'd3', basis: 'piece', label: 'Wash', item: electricity, quantity: '0.5', unit: 'kWh', source: src },
    { id: 'd4', basis: 'year', label: 'Lighting', item: electricity, quantity: '1000', unit: 'kWh', source: src },
  ],
})

/** One product, base quantity 2, one step at Machining with 30 min for the two (15 min each) and 1 kg of steel. */
const model = (o: { time?: string | null; noTime?: boolean; grid?: boolean; workCentre?: string } = {}): Model => {
  const place = machining()
  return {
    items: { electricity, steel, top: item({ id: 'top', name: 'Top', category: 'made', recipeId: 'top-v1' }) },
    recipes: {
      'top-v1': { id: 'top-v1', itemId: 'top', version: '1', baseQuantity: '2', unallocated: [], operations: [{
        id: 'op10', seq: 10, name: 'Mill', workCentre: o.workCentre ?? 'Machining', placeId: '7',
        inputs: [
          { id: 'in1', itemId: 'steel', label: 'steel', kind: 'component', quantity: '1', unit: 'kg', source: src },
          ...(o.noTime ? [] : [{ id: 'in2', itemId: '', label: 'Time at Machining', kind: 'time' as const, quantity: o.time === undefined ? '30' : o.time, unit: 'min', source: src }]),
        ],
      }] },
    },
    places: { '7': place, '1': { id: '1', name: 'Line A', kind: 'line', parentId: null, path: ['Plant'], drivers: [] } },
    ...(o.grid ? { grid: { value: '0.25', perUnit: 'kWh', rule: 'region', region: 'SRVC', source: { label: 'eGRID2023 SRVC', kind: 'published' as const } } as any } : {}),
  }
}

describe('stepTimeInput', () => {
  const op = (inputs: any[]) => ({ id: 'o', seq: 10, name: 'x', inputs })
  const items = { setter, electricity }
  it("takes the step's own time first", () => {
    const own = { id: 't', itemId: '', label: 't', kind: 'time', quantity: '5', unit: 'min', source: src }
    expect(stepTimeInput(op([{ id: 'l', itemId: 'setter', label: 'l', kind: 'driver', quantity: '1', unit: 'h', source: src }, own]) as any, items)?.id).toBe('t')
  })
  it("else an ERP routing's one labour time in a unit of time", () => {
    const o = op([{ id: 'l', itemId: 'setter', label: 'l', kind: 'driver', quantity: '90', unit: 'min', source: src }, { id: 'e', itemId: 'electricity', label: 'e', kind: 'driver', quantity: '3', unit: 'kWh', source: src }])
    expect(stepTimeInput(o as any, items)?.id).toBe('l')
    expect(stepHours(o as any, items)?.toFixed()).toBe('1.5')
  })
  it('names no time when two labour times could be it, or the labour is not in time', () => {
    expect(stepTimeInput(op([{ id: 'a', itemId: 'setter', label: 'a', kind: 'driver', quantity: '1', unit: 'h', source: src }, { id: 'b', itemId: 'setter', label: 'b', kind: 'driver', quantity: '2', unit: 'h', source: src }]) as any, items)).toBeUndefined()
    expect(stepTimeInput(op([{ id: 'a', itemId: 'setter', label: 'a', kind: 'driver', quantity: '1', unit: 'piece', source: src }]) as any, items)).toBeUndefined()
    expect(stepTimeInput(op([{ id: 'a', itemId: 'setter', label: 'a', kind: 'driver', quantity: '1', unit: 'h', source: src }]) as any)).toBeUndefined()
  })
})

describe("a step's place in the engine", () => {
  const opOf = (m: Model, changes: any[] = []) => evaluate(m, 'top', { asOf: '2026-01-01', changes }).operations.find((o) => o.operationId === 'op10')!
  it('per hour: a resource along the time, a rate as money; per piece: per one made; per year: carried by no product', () => {
    const op = opOf(model())
    // 15 min a piece: 0.25 h x 10 kWh = 2.5 kWh ($0.25, 1 kg); 0.25 h x $20 = $5; the wash 0.5 kWh ($0.05, 0.2 kg).
    const line = (id: string) => op.inputs.find((i) => i.inputId === `op10@${id}`)!
    expect([line('d1').quantity, line('d1').unit, line('d1').cost, line('d1').kg]).toEqual(['2.5', 'kWh', '0.25', '1'])
    expect([line('d2').kind, line('d2').cost, line('d2').kg]).toEqual(['rate', '5', '0'])
    expect([line('d3').quantity, line('d3').cost, line('d3').kg]).toEqual(['0.5', '0.05', '0.2'])
    expect(op.inputs.some((i) => i.inputId === 'op10@d4')).toBe(false)
    expect(line('d1').fromPlace).toMatchObject({ placeId: '7', place: 'Machining', basis: 'hour', per: '10', unit: 'kWh' })
    expect(op.place).toMatchObject({ id: '7', name: 'Machining', path: ['Line A', 'Plant'] })
    const res = evaluate(model(), 'top', { asOf: '2026-01-01' })
    // Steel 0.5 kg a piece ($1, 0.75 kg) plus the place's lines.
    expect([res.cost, res.kg, res.costByCategory.rate]).toEqual(['6.3', '1.95', '5'])
  })
  it('a missing time asks once and keeps the per-hour drivers out; the per-piece ones still count', () => {
    const op = opOf(model({ time: null }))
    expect(op.inputs.find((i) => i.inputId === 'op10@time')).toMatchObject({ kind: 'time' })
    expect(op.inputs.some((i) => i.inputId === 'op10@d1' || i.inputId === 'op10@d2')).toBe(false)
    expect(op.inputs.find((i) => i.inputId === 'op10@d3')?.cost).toBe('0.05')
  })
  it("electricity at a place takes the site's grid (fault 17)", () => {
    const op = opOf(model({ grid: true }))
    expect(op.inputs.find((i) => i.inputId === 'op10@d1')?.kg).toBe('0.625')
  })
  it('moving a step re-resolves its place by name; an empty place clears it', () => {
    const moved = applyChanges(model(), [{ kind: 'operation.update', operationId: 'op10', patch: { workCentre: 'line a' }, note: 'move' }])
    expect(moved.recipes['top-v1'].operations[0].placeId).toBe('1')
    const cleared = applyChanges(model(), [{ kind: 'operation.update', operationId: 'op10', patch: { workCentre: '' }, note: 'clear' }])
    expect(cleared.recipes['top-v1'].operations[0].placeId).toBeUndefined()
    expect(opOf(cleared).inputs.some((i) => i.fromPlace)).toBe(false)
  })
})

describe('jobNumberOf', () => {
  it('keeps a short name whole', () => {
    expect(jobNumberOf('Widget', '2023')).toBe('Widget 2023')
  })
  it('keeps two long names that differ late apart, each at most 40 characters', () => {
    const a = jobNumberOf('Aerospace filtration, product 1', '2023'), b = jobNumberOf('Aerospace filtration, product 2', '2023')
    expect(a).not.toBe(b)
    for (const j of [a, b]) { expect(j.length).toBeLessThanOrEqual(40); expect(j.endsWith(' 2023')).toBe(true) }
    expect(jobNumberOf('Aerospace filtration, product 1', '2023')).toBe(a)
  })
})
