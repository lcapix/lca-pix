/** R9a, R9b and one change of a parameter: figures from docs/testing/v2-sprint/T3-hand.md. */
import Decimal from 'decimal.js'
import { describe, expect, it } from 'vitest'
import { evaluate } from '@/lib/model/engine'
import { addToScenario, afterUse, checkedParameter, checkedSplit, compareScenarios, endParameter, linesFor, setCoProducts, setFormula, setParameter, yearOf, type Parameter } from '@/lib/workspace/modelling'
import { latestModel } from '@/lib/workspace/products'
import type { Change } from '@/lib/model/types'
import { bracket, bracketModel } from './bracket'

const day = '2026-12-24'
const ws: any = { library: bracketModel().items, products: [], files: [] }
const make = (p: any, bodies: any[]) => bodies.reduce((cs: Change[], b) => addToScenario(ws, p, cs, b), [] as Change[])
const quantities = (p: any) => Object.fromEntries(latestModel(p).recipes[Object.keys(latestModel(p).recipes)[0]].operations.flatMap((o) => o.inputs.map((i) => [i.id, i.quantity])))

describe('scenarios side by side (R9a)', () => {
  const p = bracket()
  const list = [
    { id: 1, name: 'Lighter sheet', initiativeId: null, changes: make(p, [{ what: 'amount', inputId: 'l-steel', value: '1.2' }]) },
    { id: 2, name: 'Recycled sheet', initiativeId: null, changes: make(p, [{ what: 'price', inputId: 'l-steel', value: '2.70', source: 'a quote' }, { what: 'factor', inputId: 'l-steel', value: '0.7', source: 'an EPD' }]) },
    { id: 3, name: 'No paint', initiativeId: null, changes: make(p, [{ what: 'remove', inputId: 'l-paint' }, { what: 'amount', inputId: 'l-power', value: '1.0' }]) },
  ]
  const { base, columns } = compareScenarios(p, list, day)
  it('equals the hand answer', () => {
    expect([base.cost, base.carbon]).toEqual(['4.796', '3.77'])
    expect(columns.map((c) => [c.cost, c.carbon, c.difference.cost, c.difference.carbon])).toEqual([['4.076', '3.14', '-0.72', '-0.63'], ['5.246', '1.67', '0.45', '-2.1'], ['4.37', '3.68', '-0.426', '-0.09']])
  })
  it('leaves the product as it was', () => { expect(p.draft).toEqual([]); expect(p.versions).toHaveLength(1) })
  it('a year of it', () => {
    expect(yearOf(columns[0], '1,000')).toEqual({ saved: '720.00', carbon: '630' })
    expect(() => yearOf(columns[0], '')).toThrow('say how many are made a year')
  })
  it('says why when its line has gone from the product', () => {
    const [c] = compareScenarios(p, [{ id: 9, name: 'Old', initiativeId: null, changes: [{ kind: 'input.remove', inputId: 'gone', note: 'x' } as Change] }], day).columns
    expect([c.cost, c.carbon]).toEqual([null, null]); expect(c.why).toMatch(/The product has changed since/)
  })
  it('refuses a figure with no source', () => expect(() => make(p, [{ what: 'price', inputId: 'l-steel', value: '2' }])).toThrow('say where the figure comes from'))
})

describe('after use (R9b)', () => {
  const treat = { recycling: '0.04', landfill: '0.02', burning: '0.5' } as const
  const row = (route: keyof typeof treat, share: string, credit?: string) => ({ route, share, factor: treat[route], source: 'made up for a test', ...(credit ? { credit, creditSource: 'made up for a test' } : {}) })
  const rows = [...checkedSplit('steel', [row('recycling', '80', '1.2'), row('landfill', '20')]), ...checkedSplit(null, [row('landfill', '70'), row('burning', '30')])]
  const res = evaluate(bracketModel(), 'BR', { asOf: day })
  it('equals the hand answer, and the kilograms balance exactly', () => {
    const a = afterUse(res, rows)
    expect(a.kg).toEqual({ recycling: '1.2', landfill: '0.475', burning: '0.075' })
    expect([a.total, a.routed, a.balances, a.carbon, a.credit]).toEqual(['1.75', '1.75', true, '0.095', '1.44'])
    const steel = a.replace.find((r) => r.part === 'steel')!
    expect([steel.cost, steel.carbon, a.whole.cost, a.whole.carbon, steel.savesCost, steel.savesCarbon]).toEqual(['3.6', '3.204', '4.796', '3.865', '1.196', '0.661'])
  })
  it('a split that does not divide evenly still balances', () => {
    const m = bracketModel(); m.recipes.r.operations = [m.recipes.r.operations[0]]; m.recipes.r.operations[0].inputs[0].quantity = '1'
    const a = afterUse(evaluate(m, 'BR', { asOf: day }), checkedSplit(null, [row('recycling', '33.333333'), row('landfill', '33.333333'), row('burning', '33.333334')]))
    expect([a.balances, a.routed]).toEqual([true, '1'])
    expect(new Decimal(a.kg.recycling).plus(a.kg.landfill).plus(a.kg.burning).toFixed()).toBe('1')
  })
  it('takes a published figure at nine places, and refuses more', () => {
    const r = (factor: string) => checkedSplit(null, [{ route: 'recycling', share: '100', factor, source: 'EPA' }])
    expect(r('0.253531603')[0].factor).toBe('0.253531603')
    expect(() => r('0.2535316031')).toThrow('has at most 9 decimals')
  })
  it('refuses shares that do not add to 100, and gives no total with a part missing', () => {
    expect(() => checkedSplit(null, [row('landfill', '70'), row('burning', '29')])).toThrow('the shares add up to 99%')
    const a = afterUse(res, rows.filter((r) => r.part === 'steel'))
    expect([a.carbon, a.why]).toEqual([null, 'no split for Paint, Carton'])
  })
})

describe('after use of a product with no weights and no prices', () => {
  it('has no total, says which part and why, and a new one costs "not known", never $0', () => {
    const m = bracketModel()
    for (const i of Object.values(m.items)) i.prices = []
    m.recipes.r.operations = [m.recipes.r.operations[2]]
    Object.assign(m.recipes.r.operations[0].inputs[0], { label: 'Cable', quantity: '0.35', unit: 'm' })
    const a = afterUse(evaluate(m, 'BR', { asOf: day }), checkedSplit(null, [{ route: 'landfill', share: '100', factor: '0.02', source: 'made up for a test' }]))
    expect([a.carbon, a.parts, a.whole.cost, a.why]).toEqual([null, [], null, 'no weight for Cable (used by the metre: a weight is for one piece)'])
  })
})

describe('parameters (R9c)', () => {
  const ps = (): Parameter[] => Object.entries({ length: '2.4', width: '0.6', thick: '1.5', density: '7.85', scrap: '0.08', coats: '2' }).map(([name, value]) => ({ name, value, unit: null, source: 'a test' }))
  it('one change moves only what uses it, as one version', () => {
    const p = bracket()
    setFormula(ws, p, 'l-steel', 'length*width*thick*density*(1+scrap)', ps())
    setFormula(ws, p, 'l-paint', 'coats*0.12', ps())
    expect(quantities(p)).toEqual({ 'l-steel': '18.31248', 'l-power': '0.8', 'l-paint': '0.24', 'l-carton': '0.2' })
    const n = p.versions.length
    expect(setParameter(ws, p, ps(), checkedParameter({ name: 'scrap', value: '0.10', source: 'a test' })).moved).toEqual(['Steel sheet'])
    expect(quantities(p)).toEqual({ 'l-steel': '18.6516', 'l-power': '0.8', 'l-paint': '0.24', 'l-carton': '0.2' })
    expect(p.versions.length).toBe(n + 1)
  })
  it('a broken formula or value keeps the last saved amount', () => {
    const p = bracket()
    setFormula(ws, p, 'l-steel', 'length/width', ps())
    expect(() => setFormula(ws, p, 'l-steel', 'length*', ps())).toThrow(/The last saved amount stays/)
    expect(() => setParameter(ws, p, ps(), checkedParameter({ name: 'width', value: '0', source: 'x' }))).toThrow(/divides by zero/)
    expect(() => checkedParameter({ name: 'scrap', value: 'scrap*2', source: 'x' })).toThrow('scrap is a number')
    expect(() => endParameter(p, ps(), 'width')).toThrow(/used by Steel sheet/)
    expect([quantities(p)['l-steel'], p.draft]).toEqual(['4', []])
  })
})

describe('a co-product saved on a step (R9e)', () => {
  it('is a version, and is refused without a reason', () => {
    const p = bracket()
    const outputs = [{ label: 'Painted bracket', massKg: '1.2' }, { label: 'Offcuts', massKg: '0.3' }]
    expect(() => setCoProducts(ws, p, 'cut', { basis: 'mass', reason: '', outputs })).toThrow('say why mass is the fair way')
    setCoProducts(ws, p, 'cut', { basis: 'mass', reason: 'the same steel', outputs })
    const r = evaluate(latestModel(p), 'BR', { asOf: day })
    expect([p.versions.length, r.cost, r.kg]).toEqual([2, '4.0568', '3.084'])
  })
})

describe('a product whose item names no recipe (one made from a real parts list)', () => {
  it('uses the recipe in force for it, as the engine does', () => {
    const p = bracket()
    delete (p.versions[0].model.items.BR as any).recipeId
    expect(linesFor(p).map((l) => [l.label, l.part])).toEqual([['Steel sheet', null], ['Electricity', null], ['Paint', null], ['Carton', null]])
  })
})

describe('a part made for two products', () => {
  it('takes no formula, since it would follow one product\'s parameters', () => {
    const two = (id: string) => {
      const p = bracket(); p.id = id; p.name = id
      const m = p.versions[0].model
      m.items.TOP = { id: 'TOP', name: id, category: 'made', recipeId: `r-${id}`, prices: [], factors: [] } as any
      m.recipes[`r-${id}`] = { id: `r-${id}`, itemId: 'TOP', version: '1', baseQuantity: '1', unallocated: [], operations: [{ id: `top-${id}`, seq: 10, name: 'Assemble', inputs: [{ id: `i-${id}`, itemId: 'BR', label: 'Painted bracket', kind: 'component', quantity: '1', unit: 'piece', source: { label: 'x', kind: 'typed' } }] }] } as any
      p.itemId = 'TOP'
      return p
    }
    const a = two('A'), b = two('B'), both: any = { ...ws, products: [a, b] }
    const ps = [{ name: 'coats', value: '2', unit: null, source: 'x' }]
    expect(() => setFormula(both, a, 'l-paint', 'coats*0.12', ps)).toThrow('Painted bracket is made for B too')
    expect([a.versions.length, a.draft]).toEqual([1, []])
    setFormula({ ...both, products: [a] }, a, 'l-paint', 'coats*0.12', ps)
    expect(linesFor(a).find((l) => l.id === 'l-paint')).toMatchObject({ perOne: '0.24', part: 'Painted bracket' })
  })
})
