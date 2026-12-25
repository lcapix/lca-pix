/**
 * A cited factor typed for any item (EXP-4): one value per a unit the engine converts, with source, year, geography and
 * primary or secondary; primary is the supplier rule, secondary industry (or global when it holds anywhere). Every factor
 * says which it is in plain words, and each product its primary share of the counted carbon.
 */
import { describe, expect, it } from 'vitest'
import { evaluate } from '@/lib/model/engine'
import type { Model } from '@/lib/model/types'
import { factorQuality, howSure, primaryShare } from '@/lib/workspace/insight'
import { setCitedFactor, setLibraryPrice } from '@/lib/workspace/products'
import type { Workspace } from '@/lib/workspace/types'

const src = { label: 'test record', kind: 'typed' as const }
/** Paint per 100 L: 60 L of binder, 40 kg of pigment. */
const model = (): Model => ({
  items: {
    paint: { id: 'paint', name: 'Paint', category: 'made', recipeId: 'r', prices: [], factors: [] },
    binder: { id: 'binder', name: 'Binder', category: 'material', prices: [{ value: '2', perUnit: 'L', source: src }], factors: [] },
    pigment: { id: 'pigment', name: 'Pigment', category: 'material', prices: [{ value: '5', perUnit: 'kg', source: src }], factors: [{ value: '9', perUnit: 'kg', rule: 'industry', source: src }] },
  },
  recipes: {
    r: { id: 'r', itemId: 'paint', version: '1', baseQuantity: '100', unit: 'L', unallocated: [], operations: [
      { id: 'o', seq: 10, name: 'Mix', inputs: [
        { id: 'b', itemId: 'binder', label: 'Binder', kind: 'component', quantity: '60', unit: 'L', source: src },
        { id: 'p', itemId: 'pigment', label: 'Pigment', kind: 'component', quantity: '40', unit: 'kg', source: src },
      ] },
    ] },
  },
})
const ws = (): Workspace => ({
  version: 1, company: { name: 'Test' }, files: [], library: {}, plan: { status: {} }, forecast: { years: 1, outlook: 'reference' }, memory: {}, site: {},
  products: [{ id: 'p', name: 'Paint', itemId: 'paint', versions: [{ version: 1, savedAt: '2026-12-01T00:00:00Z', note: '', model: model() }], draft: [], positions: {}, files: [], answers: {} }],
})
const latest = (w: Workspace) => w.products[0].versions.at(-1)!.model
const binderEpd = { itemId: 'binder', value: '2', perUnit: 'L', kind: 'primary', geography: 'US', year: '2024', source: "the binder supplier's EPD" }

describe('typing a cited factor', () => {
  it('primary is the supplier rule, with its year and geography kept; the product takes it in a new version', () => {
    const w = ws()
    const r = setCitedFactor(w, binderEpd)
    expect(r.products).toEqual(['p'])
    expect(r.factor).toMatchObject({ value: '2', perUnit: 'L', rule: 'supplier', region: 'US', source: { label: "the binder supplier's EPD: 2 kg CO2e per L, US, 2024", kind: 'typed', year: 2024 } })
    expect([w.products[0].versions.length, w.products[0].versions.at(-1)!.note]).toEqual([2, "Binder: primary factor typed from the binder supplier's EPD"])
    expect(factorQuality(latest(w).items.binder.factors[0]).said).toBe('primary, 2024, US')
  })
  it('secondary is industry, or global when it holds anywhere; a tonne is put per kg; it replaces only the figure of its own rule', () => {
    const w = ws()
    // 1,500 kg CO2e a tonne is 1.5 a kg; the industry 9 a kg it replaces is gone, nothing else changes.
    const r = setCitedFactor(w, { itemId: 'pigment', value: '1500', perUnit: 't', kind: 'secondary', geography: 'Europe', year: '2023', source: 'industry average, association report' })
    expect([r.factor.rule, r.factor.value, r.factor.perUnit]).toEqual(['industry', '1.5', 'kg'])
    expect(latest(w).items.pigment.factors.map((f) => [f.rule, f.value])).toEqual([['industry', '1.5']])
    expect(setCitedFactor(ws(), { ...binderEpd, kind: 'secondary', geography: 'GLO' }).factor.rule).toBe('global')
    expect(factorQuality(r.factor).said).toBe('secondary (industry average), 2023, Europe')
  })
  it('refuses a range, zero, an unknown unit, no kind, no or a future year, no or a long geography, no source, an open draft; saves nothing', () => {
    const w = ws()
    for (const [bad, why] of [
      [{ value: '1.8 to 2.2' }, /is a range/], [{ value: '0' }, /more than zero/], [{ perUnit: 'bag' }, /per bag: a factor is per a unit/],
      [{ kind: '' }, /primary .* or secondary/], [{ year: '' }, /year of its source/], [{ year: '2099' }, /no later than this year/],
      [{ geography: ' ' }, /where it holds/], [{ geography: 'the north-eastern United States' }, /up to 20 letters/], [{ source: '' }, /where it comes from/],
    ] as const) expect(() => setCitedFactor(w, { ...binderEpd, ...bad }), JSON.stringify(bad)).toThrow(why)
    w.products[0].draft = [{ kind: 'operation.remove', operationId: 'x', note: 'open' }]
    expect(() => setCitedFactor(w, binderEpd)).toThrow(/has an open draft/)
    expect([w.products[0].versions.length, latest(w).items.binder.factors]).toEqual([1, []])
  })
})

// The Stage 2 check put USGS unit values on bought minerals (a material from a recipe, not a Library item).
describe("pricing a bought item (one a product's recipe holds, not the Library)", () => {
  it('a price per t costs the kg the recipe uses: the product takes it in a new version, with its source', () => {
    const w = ws()
    const r = setLibraryPrice(w, { itemId: 'pigment', value: '3200', perUnit: 't', source: 'USGS MCS 2026, US 2025' })
    expect([r.products, r.price.perUnit, latest(w).items.pigment.prices.map((x) => [x.value, x.perUnit])]).toEqual([['p'], 't', [['3200', 't'], ['5', 'kg']]])
    expect(w.products[0].versions.length).toBe(2)
    // The new price is the one in force: 40 kg at 3,200 a t is 128, and the binder 60 L at 2 is 120, so 248 per 100 L,
    // which is 2.48 per L (a product is costed per one of its unit).
    expect(evaluate(latest(w), 'paint', { asOf: '2026-12-02' }).cost).toBe('2.48')
  })
  it('refuses a unit the engine does not know, and a product with an open draft; saves nothing', () => {
    const w = ws()
    expect(() => setLibraryPrice(w, { itemId: 'pigment', value: '3200', perUnit: 'bag', source: 'x' })).toThrow(/per bag: a price is per a unit/)
    w.products[0].draft = [{ kind: 'operation.remove', operationId: 'x', note: 'open' }]
    expect(() => setLibraryPrice(w, { itemId: 'pigment', value: '3200', perUnit: 't', source: 'x' })).toThrow(/has an open draft/)
    expect([w.products[0].versions.length, latest(w).items.pigment.prices.map((x) => x.value)]).toEqual([1, ['5']])
  })
})

describe("a product's primary share (EXP-4)", () => {
  it('the binder primary at 2 a litre, the pigment secondary at 1.5 a kg: 120 of 180 kg CO2e per 100 L, 66.7% primary', () => {
    const w = ws()
    setCitedFactor(w, binderEpd)
    setCitedFactor(w, { itemId: 'pigment', value: '1.5', perUnit: 'kg', kind: 'secondary', geography: 'US', year: '2022', source: 'USLCI pigment' })
    const res = evaluate(latest(w), 'paint', { asOf: '2026-12-02' })
    // Per L: 0.6 L x 2 = 1.2 primary, 0.4 kg x 1.5 = 0.6 secondary; 1.8 in all.
    expect([res.kg, res.kgByRule.supplier, primaryShare(res)]).toEqual(['1.8', '1.2', '66.7'])
    expect(howSure(res).sharesSaid).toBe("66.7% of the counted carbon on primary figures (the company's own records, its suppliers' EPDs or footprints), 33.3% on industry averages")
  })
  it('none counted, no share (never a 0% that reads as measured)', () => {
    const m = model()
    m.items.pigment.factors = []
    expect(primaryShare(evaluate(m, 'paint', { asOf: '2026-12-02' }))).toBeNull()
  })
})

describe('a part a product uses by the metre', () => {
  /** 0.35 m of cable in one lead: $1.00 a metre is $0.35, 0.05 kg CO2e a metre is 0.0175 kg. */
  const lead = (): Workspace => {
    const w = ws(), m = w.products[0].versions[0].model
    m.items.binder = { id: 'binder', name: 'Cable', category: 'part', prices: [], factors: [] }
    m.recipes.r = { ...m.recipes.r, baseQuantity: '1', unit: undefined, operations: [{ id: 'o', seq: 10, name: 'Fit', inputs: [{ id: 'b', itemId: 'binder', label: 'Cable', kind: 'component', quantity: '0.35', unit: 'm', source: src }] }] }
    return w
  }
  it('takes a price and a factor a metre', () => {
    const w = lead()
    setLibraryPrice(w, { itemId: 'binder', value: '1.00', perUnit: 'm', source: 'a price list' })
    setCitedFactor(w, { ...binderEpd, value: '0.05', perUnit: 'm' })
    const r = evaluate(latest(w), 'paint', { asOf: '2026-12-25' })
    expect([r.cost, r.kg, r.notCounted.length]).toEqual(['0.35', '0.0175', 0])
  })
  it('still refuses a unit nothing uses it in', () => {
    expect(() => setLibraryPrice(lead(), { itemId: 'binder', value: '1.00', perUnit: 'reel', source: 'a price list' })).toThrow(/per reel/)
    expect(() => setCitedFactor(lead(), { ...binderEpd, perUnit: 'reel' })).toThrow(/per reel/)
  })
})
