/** R8 by hand, no database: a product read by a method, made parts opened, and what is never counted in silence. */
import { describe, expect, it } from 'vitest'
import { CATALOGUE_METHODS } from '@/lib/factors/impact-methods'
import { noFactor } from '@/lib/factors/method-gaps'
import { PICKED } from '@/lib/factors/uslci-picked'
import { evaluate } from '@/lib/model/engine'
import { methodView, refuseMixed, USUAL, usesOf, VIEW_METHODS } from '@/lib/workspace/method-view'
import { withSiteShare } from '@/lib/workspace/products'
import { bracketModel } from '../modelling/bracket'

const factor = (dataset: string | null, label = 'USLCI') => ({ value: '1', perUnit: 'kg', rule: 'industry', source: { label }, validFrom: '2020-01-01', dataset })
const input = (label: string, qty: string, f: any, more: any = {}) => ({ inputId: label, itemId: label, label, kind: 'component', operationId: 'op', quantity: qty, unit: 'kg', cost: null, kg: '1', massKg: qty, price: null, factor: f, factorQuantity: qty, notCounted: [], questions: [], trace: '', ...more })
const result = (inputs: any[]): any => ({ kg: '9', impacts: {}, carbonOnly: [], unallocated: [], operations: [{ operationId: 'op', inputs }] })
const steel = PICKED.steel_crc.id, abs = PICKED.abs.id
const flat = (n: string) => Object.fromEntries(CATALOGUE_METHODS['EF 3.1'].categories.map((c) => [c.code, n]))

describe('a product by another method', () => {
  // 2 kg steel bought, and 3 of a made part of 0.5 kg ABS each: 2 x 10 + 3 x 0.5 x 4 = 26 in every category.
  const made = { ...result([input('ABS', '0.5', factor(abs))]), unit: 'piece' }
  const res = result([input('Steel', '2', factor(steel)), input('Cover', '3', null, { made, madeQuantity: '3' }), input('Paint (EPD)', '1', factor(null, 'a supplier EPD'))])
  const view = methodView(res, 'EF 3.1', new Map([[steel, flat('10')], [abs, flat('4')]]))
  it('2 x 10 + 3 x 0.5 x 4 = 26, and the EPD input is named as left out', () => {
    expect([...new Set(view.categories.map((c) => c.value))]).toEqual(['26'])
    expect([view.counted, view.leftOut]).toEqual([2, ['Paint (EPD)']])
  })
  // R9e with R8: the bracket keeps 80% of what is made up to its Cut step, so 3.084 kg CO2e and not 3.770 (the engine's own
  // hand case, tests/lib/modelling/coproducts.test.ts). Read by any method, the same part is kept.
  it('a step that also makes something else keeps only its own part, whatever the method', () => {
    const picks = Object.values(PICKED).map((p) => p.id), values = new Map<string, Record<string, string>>()
    const m = bracketModel()
    Object.values(m.items).forEach((item: any) => item.factors.forEach((f: any) => { f.dataset = picks[values.size]; values.set(f.dataset, flat(f.value)) }))
    m.recipes.r.operations[0].coProducts = { basis: 'mass', reason: 'offcuts are the same steel', outputs: [{ label: 'Painted bracket', massKg: '1.2' }, { label: 'Offcuts', massKg: '0.3' }] }
    const r = evaluate(m, 'BR', { asOf: '2026-12-01' })
    expect([r.kg, methodView(r, 'EF 3.1', values).categories[0].value]).toEqual(['3.084', '3.084'])
  })
  // A bracket of 3.084 kg CO2e that also carries 7.5 kg of its site's bills ($1,000 and 750 kg over 100 made): 10.584 in the
  // usual figures. The bills are kg CO2e and no dataset, so another method's climate is 3.084, and the 7.5 stands beside it.
  it("the site's bills are not in another method's climate, and the kilograms and the reason stand beside the figure", () => {
    const picks = Object.values(PICKED).map((p) => p.id), values = new Map<string, Record<string, string>>()
    const m = bracketModel()
    Object.values(m.items).forEach((item: any) => item.factors.forEach((f: any) => { f.dataset = picks[values.size]; values.set(f.dataset, flat(f.value)) }))
    m.recipes.r.operations[0].coProducts = { basis: 'mass', reason: 'offcuts are the same steel', outputs: [{ label: 'Painted bracket', massKg: '1.2' }, { label: 'Offcuts', massKg: '0.3' }] }
    const share: any = { place: 'Plant', year: 2026, cost: '1000', kg: '750', billsCost: '1000', billsKg: '750', units: '100', unit: 'piece', perUnitCost: '10', perUnitKg: '7.5', why: null }
    const r = withSiteShare(evaluate(m, 'BR', { asOf: '2026-12-01' }), share), v = methodView(r, 'EF 3.1', values)
    expect([r.kg, v.categories[0].value, v.outside]).toEqual(['10.584', '3.084', { kg: '7.5', what: "the site's bills" }])
    expect(v.beside).toBe("without 7.5 kg CO2e of the site's bills: carbon only, no result by this method")
    expect(methodView(r, USUAL, values).beside).toBeNull()
  })
  // 10 kWh of the site's grid: 2.7 kg in the usual figures (what the power stations emit), 3.6 by EF 3.1 (their fuels' supply
  // chains too). With 7.5 kg of bills left out, the usual 10.2 reads 3.6: 10.2 - 7.5 + 0.9.
  it('grid electricity that counts its supply chains is said beside the figure, so the two climate figures add up', () => {
    const power = input('Machine power', '10', { ...factor(null, 'EPA eGRID2023'), region: 'SRVC', perUnit: 'kWh' }, { kg: '2.7' })
    const res2 = result([power]); res2.operations.push({ operationId: 'site-share', inputs: [input('Plant bills', '1', null, { kg: '7.5', factorQuantity: undefined })] })
    const v = methodView(res2, 'EF 3.1', new Map([['egrid2023:SRVC', flat('0.36')]]))
    expect([v.categories[0].value, v.outside?.kg, v.gridMore]).toEqual(['3.6', '7.5', '0.9'])
    expect(v.beside).toBe("without 7.5 kg CO2e of the site's bills: carbon only, no result by this method; with 0.9 kg more for grid electricity: its fuels' supply chains count here")
  })
  it('an input with carbon only is named beside the climate figure too, through made parts: 3 covers x 1 kg of ABS, and 1 kg of paint', () => {
    expect(methodView(res, 'EF 3.1', new Map([[steel, flat('10')]])).outside).toEqual({ kg: '4', what: 'Cover: ABS and Paint (EPD)' })
    expect(methodView(result([input('Steel', '2', factor(steel))]), 'EF 3.1', new Map([[steel, flat('10')]])).outside).toBeNull()
  })
  it('a dataset whose results are missing is left out by name, never counted as 0', () => {
    const v = methodView(res, 'EF 3.1', new Map([[steel, flat('10')]]))
    expect([v.categories[0].value, v.leftOut]).toEqual(['20', ['Cover: ABS', 'Paint (EPD)']])
  })
  it('nothing to read gives no figure, not 0', () => {
    expect(methodView(result([input('Paint', '1', factor(null))]), 'EF 3.1', new Map()).categories.every((c) => c.value === null)).toBe(true)
  })
  it('a category none of the emissions has a factor for is not known, not 0', () => {
    const v = methodView(result([input('Steel', '2', factor(steel))]), 'EN 15804+A2', new Map([[steel, Object.fromEntries(CATALOGUE_METHODS['EN 15804+A2'].categories.map((c) => [c.code, '0']))]]))
    const luluc = v.categories.find((c) => c.label === 'Climate change, land use')!
    expect([luluc.value, luluc.noFactor]).toEqual([null, v.emissions])
    expect(v.categories.find((c) => c.label === 'Acidification')!.value).toBe('0')
  })
  it("the site's grid is its subregion's mix", () => {
    expect(usesOf(result([input('Power', '1', { ...factor(null, 'EPA eGRID2023'), region: 'RFCW', perUnit: 'kWh' })]))[0].dataset).toBe('egrid2023:RFCW')
  })
  it('the emissions with no factor in any category are in every category\'s own list', () => {
    for (const m of Object.keys(CATALOGUE_METHODS) as Array<keyof typeof CATALOGUE_METHODS>) {
      const g = noFactor(m, [steel, abs])
      for (const names of Object.values(g.byCategory)) { const s = new Set(names); expect(g.inNone.every((n) => s.has(n))).toBe(true); expect(names.length).toBeLessThanOrEqual(g.of) }
    }
  })
  it('two methods are refused; one is not', () => {
    for (const a of VIEW_METHODS) for (const b of VIEW_METHODS) expect(refuseMixed([a, b]) === null).toBe(a === b)
  })
})
