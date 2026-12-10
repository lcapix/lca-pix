import { describe, expect, it } from 'vitest'
import Decimal from 'decimal.js'
import { applyChanges, convert, evaluate, inForce, modelOf } from '@/lib/model/engine'
import type { Item, Model } from '@/lib/model/types'

const src = { label: 'test', kind: 'typed' as const }
const part = (over: Partial<Item> = {}): Item => ({ id: 'p', name: 'Part', category: 'part', prices: [], factors: [], ...over })
const q = (x: string) => new Decimal(x)
const value = (c: ReturnType<typeof convert>) => ('value' in c ? c.value.toFixed() : c.problem)

describe('convert', () => {
  it('within a family by the unit table', () => {
    expect(value(convert(q('500'), 'g', 'kg', part()))).toBe('0.5')
    expect(value(convert(q('90'), 'min', 'h', part()))).toBe('1.5')
  })
  it('packs to pieces by the pieces per pack, and asks when that is unknown', () => {
    expect(value(convert(q('2'), 'pack', 'piece', part({ perPurchase: '25' })))).toBe('50')
    const unknown = convert(q('2'), 'pack', 'piece', part({ perPurchase: null }))
    expect(unknown).toMatchObject({ question: 'pack:p' })
  })
  it('pieces to mass by the weight per piece, and asks when that is unknown', () => {
    expect(value(convert(q('3'), 'piece', 'kg', part({ weightKg: '0.0017' })))).toBe('0.0051')
    expect(value(convert(q('1'), 'pack', 'g', part({ perPurchase: '25', weightKg: '0.0013' })))).toBe('32.5')
    expect(convert(q('3'), 'piece', 'kg', part())).toMatchObject({ question: 'weight:p' })
  })
  it('never multiplies across families', () => {
    expect(value(convert(q('1'), 'kWh', 'kg', part()))).toMatch(/cannot be expressed/)
  })
})

describe('inForce', () => {
  const prices = [
    { value: '1', perUnit: 'kg', validTo: '2026-11-10', source: src },
    { value: '2', perUnit: 'kg', validFrom: '2026-11-11', source: src },
  ]
  it('takes the value in force on the date, open ends allowed', () => {
    expect(inForce(prices, '2026-11-10')[0].value).toBe('1')
    expect(inForce(prices, '2026-11-11')[0].value).toBe('2')
  })
})

describe('evaluate', () => {
  const model = (): Model => ({
    items: {
      steel: part({ id: 'steel', name: 'Steel', category: 'material', prices: [{ value: '2', perUnit: 'kg', source: src }], factors: [{ value: '1.5', perUnit: 'kg', rule: 'global', source: src }] }),
      sub: part({ id: 'sub', name: 'Sub', category: 'made', recipeId: 'sub-v1' }),
      top: part({ id: 'top', name: 'Top', category: 'made', recipeId: 'top-v1' }),
    },
    recipes: {
      'sub-v1': { id: 'sub-v1', itemId: 'sub', version: '1', baseQuantity: '2', unallocated: [], operations: [
        { id: 's10', seq: 10, name: 'Cut', inputs: [{ id: 'a', itemId: 'steel', label: 'steel', kind: 'component', quantity: '1', unit: 'kg', source: src }] },
      ] },
      'top-v1': { id: 'top-v1', itemId: 'top', version: '1', baseQuantity: '1', unallocated: [], operations: [
        { id: 't10', seq: 10, name: 'Join', inputs: [{ id: 'b', itemId: 'sub', label: 'sub', kind: 'component', quantity: '3', unit: 'piece', source: src }] },
      ] },
    },
  })
  it('rolls a made sub-item per its base quantity: 3 x (1 kg / 2) of steel', () => {
    const res = evaluate(model(), 'top', { asOf: '2026-01-01' })
    expect([res.cost, res.kg, res.massKg]).toEqual(['3', '2.25', '1.5'])
  })
  it('a change applies on top and leaves the base as it was', () => {
    const base = model()
    const res = evaluate(base, 'top', { asOf: '2026-01-01', changes: [{ kind: 'input.quantity', inputId: 'a', quantity: '2', note: 'double' }] })
    expect(res.kg).toBe('4.5')
    expect(base.recipes['sub-v1'].operations[0].inputs[0].quantity).toBe('1')
  })
  it('a typed quantity says so and names the record it replaced (the step panel showed a typed amount as the file row)', () => {
    const base = model()
    const was = base.recipes['sub-v1'].operations[0].inputs[0].source
    const once = applyChanges(base, [{ kind: 'input.quantity', inputId: 'a', quantity: '2', note: 'double' }])
    const typed = once.recipes['sub-v1'].operations[0].inputs[0].source
    expect(typed.kind).toBe('typed')
    expect(typed.label).toBe(was.kind === 'typed' ? was.label : `entered in the editor, replacing ${was.label}`)
    const twice = applyChanges(base, [{ kind: 'input.quantity', inputId: 'a', quantity: '2', note: '' }, { kind: 'input.quantity', inputId: 'a', quantity: '3', note: '' }])
    expect(twice.recipes['sub-v1'].operations[0].inputs[0].source).toEqual(typed)
  })
})

describe("one product's part of a model", () => {
  const part = (id: string): Item => ({ id, name: id, category: 'part', prices: [{ value: '1', perUnit: 'piece', source: { label: 'test', kind: 'record' } }], factors: [] })
  const made = (id: string, recipeId: string): Item => ({ ...part(id), category: 'made', recipeId, prices: [] })
  const input = (id: string, itemId: string) => ({ id, itemId, label: itemId, kind: 'component' as const, quantity: '1', unit: 'piece', source: { label: 'test', kind: 'record' as const } })
  const recipe = (id: string, itemId: string, inputs: string[], validFrom?: string) => ({ id, itemId, version: id, baseQuantity: '1', ...(validFrom ? { validFrom } : {}), operations: [{ id: `${id}-op`, seq: 10, name: 'op', inputs: inputs.map((i) => input(`${id}-${i}`, i)) }], unallocated: [] })
  // Two products sharing a sub-assembly, the sub-assembly with a dated second version, and an item nothing uses.
  const company: Model = {
    items: { A: made('A', 'rA'), B: made('B', 'rB'), SUB: made('SUB', 'rSUB'), P1: part('P1'), P2: part('P2'), P3: part('P3'), SPARE: part('SPARE') },
    recipes: { rA: recipe('rA', 'A', ['SUB', 'P1']), rB: recipe('rB', 'B', ['P3']), rSUB: recipe('rSUB', 'SUB', ['P2']), rSUB2: recipe('rSUB2', 'SUB', ['P2', 'P3'], '2026-06-01') },
  }

  it('holds its own tree, every dated version of what it reaches, and nothing else; it costs the same as the company model', () => {
    const a = modelOf(company, 'A')
    expect([Object.keys(a.items).sort(), Object.keys(a.recipes).sort()]).toEqual([['A', 'P1', 'P2', 'P3', 'SUB'], ['rA', 'rSUB', 'rSUB2']])
    expect(Object.keys(modelOf(company, 'B').items).sort()).toEqual(['B', 'P3'])
    // Before June the sub-assembly is P2 alone; from June its second version adds P3.
    expect(['2026-01-01', '2026-07-01'].map((asOf) => [evaluate(a, 'A', { asOf }).cost, evaluate(company, 'A', { asOf }).cost].map(Number))).toEqual([[2, 2], [3, 3]])
    // A copy: changing the product's part leaves the company model as it was.
    a.items.P1.prices[0].value = '9'
    expect(company.items.P1.prices[0].value).toBe('1')
  })
})
