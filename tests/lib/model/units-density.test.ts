/**
 * MOD-2 and MOD-3 in the engine: litres and kilograms through an item's stated density (never guessed), a product made
 * per L or per kg declares that unit, and a made part (a premix, a base) is costed in its own unit and never dropped.
 * The records are the shape of SAP's Paint Purple (a recipe per 200 L), reduced to what each rule needs.
 */
import { describe, expect, it } from 'vitest'
import Decimal from 'decimal.js'
import { convert, evaluate, explode, ownMass } from '@/lib/model/engine'
import type { Item, Model } from '@/lib/model/types'

const src = { label: 'test record', kind: 'typed' as const }
const item = (over: Partial<Item>): Item => ({ id: 'x', name: 'X', category: 'material', prices: [], factors: [], ...over })
const value = (c: ReturnType<typeof convert>) => ('value' in c ? c.value.toFixed() : c.problem)

describe('litres and kilograms (MOD-2)', () => {
  const resin = item({ id: 'resin', name: 'Resin', densityKgPerL: '1.28', densitySource: src })
  it('convert through the stated density, both ways and across unit sizes', () => {
    expect(value(convert(new Decimal('2'), 'L', 'kg', resin))).toBe('2.56')
    expect(value(convert(new Decimal('2.56'), 'kg', 'L', resin))).toBe('2')
    expect(value(convert(new Decimal('500'), 'mL', 'g', resin))).toBe('640')
  })
  it('ask for the density when none is stated, and never treat a litre as a kilogram (forced red: 1 L was 1 kg)', () => {
    const none = convert(new Decimal('2'), 'L', 'kg', item({ id: 'resin', name: 'Resin' }))
    expect(none).toMatchObject({ question: 'density:resin' })
    expect(value(none)).toMatch(/no density for Resin/)
  })
  it('pieces to litres by the weight of a piece and the density', () => {
    const can = item({ id: 'can', name: 'Can', weightKg: '1.28', densityKgPerL: '1.28', densitySource: src })
    expect(value(convert(new Decimal('3'), 'piece', 'L', can))).toBe('3')
  })
  it("one of a product's declared unit weighs what its own record says", () => {
    expect(ownMass(resin, 'L')?.kg.toFixed()).toBe('1.28')
    expect(ownMass(resin, 'kg')?.kg.toFixed()).toBe('1')
    expect(ownMass(item({ weightKg: '0.4', weightSource: src }), 'piece')?.kg.toFixed()).toBe('0.4')
    expect(ownMass(item({}), 'L')).toBeNull()
  })
})

describe('a product per L with a premix made per kg (MOD-2, MOD-3)', () => {
  const model = (premixDensity?: string): Model => ({
    items: {
      paint: item({ id: 'paint', name: 'Paint', category: 'made', recipeId: 'paint-r', densityKgPerL: '1.3', densitySource: src }),
      premix: item({ id: 'premix', name: 'Premix', category: 'made', recipeId: 'premix-r', ...(premixDensity ? { densityKgPerL: premixDensity, densitySource: src } : {}) }),
      pigment: item({ id: 'pigment', name: 'Pigment', prices: [{ value: '4', perUnit: 'kg', source: src }], factors: [{ value: '2', perUnit: 'kg', rule: 'global', source: src }] }),
      solvent: item({ id: 'solvent', name: 'Solvent', prices: [{ value: '1', perUnit: 'L', source: src }], factors: [] }),
    },
    recipes: {
      // 100 kg of premix from 100 kg of pigment.
      'premix-r': { id: 'premix-r', itemId: 'premix', version: '1', baseQuantity: '100', unit: 'kg', unallocated: [], operations: [
        { id: 'p10', seq: 10, name: 'Mix', inputs: [{ id: 'pg', itemId: 'pigment', label: 'Pigment', kind: 'component', quantity: '100', unit: 'kg', source: src }] },
      ] },
      // 200 L of paint from 50 L of premix and 150 L of solvent.
      'paint-r': { id: 'paint-r', itemId: 'paint', version: '1', baseQuantity: '200', unit: 'L', unallocated: [], operations: [
        { id: 'q10', seq: 10, name: 'Let down', inputs: [
          { id: 'pm', itemId: 'premix', label: 'Premix', kind: 'component', quantity: '50', unit: 'L', source: src },
          { id: 'sv', itemId: 'solvent', label: 'Solvent', kind: 'component', quantity: '150', unit: 'L', source: src },
        ] },
      ] },
    },
  })

  it('is costed per L, the premix in kg through its density: (50 L x 1.2 kg/L x 4 + 150 x 1) / 200', () => {
    const res = evaluate(model('1.2'), 'paint', { asOf: '2026-12-01' })
    // 50 L of premix = 60 kg; 60 x 4 = 240; 150 x 1 = 150; 390 / 200 = 1.95 a litre. Carbon: 60 x 2 / 200 = 0.6.
    expect([res.unit, res.cost, res.kg, res.ownMassKg]).toEqual(['L', '1.95', '0.6', '1.3'])
    const pm = res.operations[0].inputs.find((i) => i.inputId === 'pm')!
    expect([pm.madeQuantity, pm.notCounted]).toEqual(['0.3', []])
    // The explosion opens the premix in kg too: 0.3 kg of premix a litre, so 0.3 kg of pigment.
    expect(explode(model('1.2'), 'paint', '2026-12-01').items.pigment.quantity).toBe('0.3')
  })

  it('a premix used by the litre with no density is named and asked, never costed at 0 or as 1 kg a litre (forced red)', () => {
    const res = evaluate(model(), 'paint', { asOf: '2026-12-01' })
    const pm = res.operations[0].inputs.find((i) => i.inputId === 'pm')!
    expect(pm.notCounted.join(' ')).toMatch(/no density for Premix/)
    expect(res.questions).toContain('density:premix')
    // Only the solvent is counted: 150 / 200.
    expect(res.cost).toBe('0.75')
  })
})
