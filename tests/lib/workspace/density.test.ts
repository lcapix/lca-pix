/**
 * Stating a density (MOD-2): one value with where it comes from, in kg/L or lb/gal converted exactly; a range is a
 * question, never averaged; every product using the item takes it in a new version. And the declared unit in PACT's
 * words (a product per L is 1 liter, per mL 0.001 liter).
 */
import { describe, expect, it } from 'vitest'
import { setDensity, setWeight } from '@/lib/workspace/products'
import { evaluate } from '@/lib/model/engine'
import { massCheck } from '@/lib/workspace/plausibility'
import { pactUnit } from '@/lib/workspace/reports'
import type { Model } from '@/lib/model/types'
import type { Workspace } from '@/lib/workspace/types'

const src = { label: 'test record', kind: 'typed' as const }
const model = (): Model => ({
  items: {
    paint: { id: 'paint', name: 'Paint', category: 'made', recipeId: 'r', prices: [], factors: [] },
    binder: { id: 'binder', name: 'Binder', category: 'material', prices: [{ value: '3', perUnit: 'kg', source: src }], factors: [] },
  },
  recipes: {
    r: { id: 'r', itemId: 'paint', version: '1', baseQuantity: '100', unit: 'L', unallocated: [], operations: [
      { id: 'o', seq: 10, name: 'Mix', inputs: [{ id: 'b', itemId: 'binder', label: 'Binder', kind: 'component', quantity: '100', unit: 'L', source: src }] },
    ] },
  },
})
const ws = (): Workspace => ({
  version: 1, company: { name: 'Test' }, files: [], library: {}, classFactors: {} as any, plan: { status: {} }, forecast: { years: 1, outlook: 'reference' }, memory: {}, site: {},
  products: [{ id: 'p', name: 'Paint', itemId: 'paint', versions: [{ version: 1, savedAt: '2026-12-01T00:00:00Z', note: '', model: model() }], draft: [], positions: {}, files: [], answers: {} }],
})

describe('stating a density', () => {
  it('in kg/L: the product takes it in a new version, and the binder is counted (forced red: uncounted without it)', () => {
    const w = ws()
    const r = setDensity(w, { itemId: 'binder', value: '1.1', source: 'Binder SDS section 9', year: '2025' })
    expect(r).toEqual({ densityKgPerL: '1.1', products: ['p'] })
    const p = w.products[0]
    expect([p.versions.length, p.versions.at(-1)!.note]).toEqual([2, 'Binder: density 1.1 kg/L (Binder SDS section 9)'])
    expect(p.versions.at(-1)!.model.items.binder.densitySource).toMatchObject({ label: 'Binder SDS section 9: 1.1 kg/L', kind: 'typed', year: 2025 })
  })
  it('in lb/gal, converted exactly (10 lb/gal = 4.5359237 / 3.785411784 kg/L)', () => {
    expect(setDensity(ws(), { itemId: 'binder', value: '10', unit: 'lb/gal', source: 'datasheet' }).densityKgPerL).toBe('1.198264')
  })
  it('refuses a range, a missing source, an impossible value and a bad year, and saves nothing', () => {
    const w = ws()
    expect(() => setDensity(w, { itemId: 'binder', value: '1.27 to 1.29', source: 'SDS' })).toThrow(/is a range: which value does the company use/)
    expect(() => setDensity(w, { itemId: 'binder', value: '1.27-1.29', source: 'SDS' })).toThrow(/range/)
    expect(() => setDensity(w, { itemId: 'binder', value: '1.1', source: ' ' })).toThrow(/needs where it comes from/)
    expect(() => setDensity(w, { itemId: 'binder', value: '1100', source: 'SDS' })).toThrow(/denser than any material/)
    expect(() => setDensity(w, { itemId: 'binder', value: '1.1', source: 'SDS', year: '25' })).toThrow(/four digits/)
    expect(w.products[0].versions.length).toBe(1)
  })
})

/** A product made by the piece whose own weight is a placeholder: 4 legs at 0.5 kg for one stool recorded at 0.01 kg. */
const stool = (): Workspace => ({
  ...ws(),
  products: [{ id: 's', name: 'Stool', itemId: 'stool', versions: [{ version: 1, savedAt: '2026-12-01T00:00:00Z', note: '', model: {
    items: {
      stool: { id: 'stool', name: 'Stool', category: 'made', recipeId: 'r', weightKg: '0.01', weightSource: { label: 'products.csv Weight', kind: 'record' }, prices: [], factors: [] },
      leg: { id: 'leg', name: 'Leg', category: 'part', weightKg: '0.5', weightSource: src, prices: [{ value: '2', perUnit: 'piece', source: src }], factors: [] },
    },
    recipes: { r: { id: 'r', itemId: 'stool', version: '1', baseQuantity: '1', unallocated: [], operations: [
      { id: 'o', seq: 10, name: 'Assemble', inputs: [{ id: 'l', itemId: 'leg', label: 'Leg', kind: 'component', quantity: '4', unit: 'piece', source: src }] },
    ] } },
  } }], draft: [], positions: {}, files: [], answers: {} }],
})

describe('stating what one piece weighs', () => {
  const gate = (w: Workspace) => { const m = w.products[0].versions.at(-1)!.model; return massCheck(evaluate(m, 'stool', { asOf: '2026-12-01' }), m, 'Stool') }
  it("corrects a placeholder weight on the product itself: the mass check fails at 200 times, then passes (the leg's 2 kg for 2 kg)", () => {
    const w = stool()
    expect(gate(w).status).toBe('fails')
    expect(gate(w).said).toMatch(/What one weighs comes from its weight 0.01 kg a piece \(products.csv Weight\)\. No number is shown until these rows or that weight are fixed/)
    expect(setWeight(w, { itemId: 'stool', value: '2', source: 'weighed on the shop scale', year: '2026' })).toEqual({ weightKg: '2', products: ['s'] })
    expect([w.products[0].versions.length, w.products[0].versions.at(-1)!.note]).toEqual([2, 'Stool: weight 2 kg a piece (weighed on the shop scale)'])
    expect(gate(w)).toMatchObject({ status: 'passes', partsKg: '2', productKg: '2' })
  })
  it('in g or lb, converted exactly (2 lb = 2 x 0.45359237 kg)', () => {
    expect(setWeight(stool(), { itemId: 'leg', value: '500', unit: 'g', source: 'drawing' }).weightKg).toBe('0.5')
    expect(setWeight(stool(), { itemId: 'leg', value: '2', unit: 'lb', source: 'datasheet' }).weightKg).toBe('0.907185')
  })
  it('refuses a range, a missing source, zero, an unknown unit and an open draft, and saves nothing', () => {
    const w = stool()
    expect(() => setWeight(w, { itemId: 'leg', value: '0.4 to 0.6', source: 'drawing' })).toThrow(/is a range/)
    expect(() => setWeight(w, { itemId: 'leg', value: '0.5', source: '' })).toThrow(/needs where it comes from/)
    expect(() => setWeight(w, { itemId: 'leg', value: '0', source: 'drawing' })).toThrow(/more than zero/)
    expect(() => setWeight(w, { itemId: 'leg', value: '0.5', unit: 'oz', source: 'drawing' })).toThrow(/kg, g or lb/)
    w.products[0].draft = [{ kind: 'operation.remove', operationId: 'x', note: 'open' }]
    expect(() => setWeight(w, { itemId: 'leg', value: '0.5', source: 'drawing' })).toThrow(/has an open draft/)
    expect(w.products[0].versions.length).toBe(1)
  })
})

describe("the declared unit in PACT's words", () => {
  it('liter, kilogram, cubic meter or piece with the amount; anything else has no word', () => {
    expect([pactUnit('L'), pactUnit('mL'), pactUnit('kg'), pactUnit('g'), pactUnit('m3'), pactUnit('piece'), pactUnit('m')]).toEqual([
      { unit: 'liter', amount: '1' }, { unit: 'liter', amount: '0.001' }, { unit: 'kilogram', amount: '1' }, { unit: 'kilogram', amount: '0.001' },
      { unit: 'cubic meter', amount: '1' }, { unit: 'piece', amount: '1' }, null,
    ])
  })
})
