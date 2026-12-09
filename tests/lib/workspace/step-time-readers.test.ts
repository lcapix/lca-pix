// R4 root cause (doc 14, R4 build notes iii and viii): a step's known time is the basis its place's rates and drivers
// act on, so its line has no cost or carbon of its own. Readers that took a null cost or kg for "not counted" called
// the time missing: the report and PACT (iii), How sure and the coverage lines (viii). Every reader that judges a
// product's inputs is run here over one product whose step has a known time, and one whose time is not known yet.
import { describe, expect, it } from 'vitest'
import { evaluate, isStepTimeBasis } from '@/lib/model/engine'
import type { Item, Model } from '@/lib/model/types'
import { coverage } from '@/lib/workspace/plausibility'
import { howSure } from '@/lib/workspace/insight'
import { notCountedAll } from '@/lib/workspace/products'

const src = { label: 'test', kind: 'typed' as const }
const item = (o: Partial<Item> & { id: string; name: string; category: Item['category'] }): Item => ({ prices: [], factors: [], ...o })
const electricity = item({ id: 'electricity', name: 'Electricity', category: 'energy', prices: [{ value: '0.1', perUnit: 'kWh', source: src }], factors: [{ value: '0.4', perUnit: 'kWh', rule: 'global', source: src }] })
// Priced and with a factor; and one with a factor but no price (CC0015's aluminium), whose carbon IS counted.
const steel = item({ id: 'steel', name: 'Steel', category: 'material', prices: [{ value: '2', perUnit: 'kg', source: src }], factors: [{ value: '1.5', perUnit: 'kg', rule: 'global', source: src }] })
const alu = item({ id: 'alu', name: 'Aluminium', category: 'material', factors: [{ value: '4.6', perUnit: 'kg', rule: 'industry', source: src }] })

const model = (time: string | null): Model => ({
  items: { electricity, steel, alu, top: item({ id: 'top', name: 'Top', category: 'made', recipeId: 'top-v1' }) },
  recipes: {
    'top-v1': { id: 'top-v1', itemId: 'top', version: '1', baseQuantity: '1', unallocated: [], operations: [{
      id: 'op10', seq: 10, name: 'Mill', workCentre: 'Machining', placeId: '7',
      inputs: [
        { id: 'in1', itemId: 'steel', label: 'steel', kind: 'component', quantity: '1', unit: 'kg', source: src },
        { id: 'in2', itemId: 'alu', label: 'aluminium', kind: 'component', quantity: '0.3', unit: 'kg', source: src },
        { id: 'in3', itemId: '', label: 'Time at the step', kind: 'time', quantity: time, unit: 'min', source: src },
      ],
    }] },
  },
  places: {
    '7': { id: '7', name: 'Machining', kind: 'operation', parentId: '1', path: ['Plant'], drivers: [
      { id: 'd1', basis: 'hour', label: 'Machine power', item: electricity, quantity: '10', unit: 'kWh', source: src },
      { id: 'd2', basis: 'hour', label: 'Machinist', amount: '20', currency: 'USD', source: src },
    ] },
    '1': { id: '1', name: 'Plant', kind: 'line', parentId: null, path: [], drivers: [] },
  },
})

describe("a step's known time is never an input not counted (R4 root cause)", () => {
  const known = evaluate(model('12'), 'top', { asOf: '2026-01-01' })
  const timeLine = known.operations[0].inputs.find((i) => i.kind === 'time')!

  it('the engine gives the time line no cost and no carbon, and the predicate names it as the basis', () => {
    expect([timeLine.cost, timeLine.kg, timeLine.notCounted]).toEqual([null, null, []])
    expect(isStepTimeBasis(timeLine)).toBe(true)
  })

  it('coverage: the time is not one of the inputs (steel, aluminium, machine power, machinist)', () => {
    const c = coverage(known, model('12'))
    expect([c.inputs, c.carboned]).toEqual([4, 4])
    expect(c.notCarboned).toEqual([])
    expect(c.notCosted).toEqual(['aluminium'])
  })

  it('How sure and the not-counted list: nothing missing for carbon; the unpriced aluminium is the cost\'s gap only', () => {
    expect(notCountedAll(known, [], undefined, 'carbon')).toEqual([])
    expect(notCountedAll(known).map((x) => x.label)).toEqual(['aluminium'])
    const sure = howSure(known)
    expect(sure.improveFirst?.input).not.toBe('aluminium')
    expect(sure.improveFirst?.why ?? '').not.toMatch(/its carbon is not counted/)
  })

  it('a time not known yet stays not counted: nothing along it can be', () => {
    const unknown = evaluate(model(null), 'top', { asOf: '2026-01-01' })
    const t = unknown.operations[0].inputs.find((i) => i.kind === 'time')!
    expect(isStepTimeBasis(t)).toBe(false)
    expect(coverage(unknown, model(null)).notCarboned).toContain('Time at the step')
    expect(notCountedAll(unknown, [], undefined, 'carbon').map((x) => x.label)).toContain('Time at the step')
  })
})
