/**
 * The plausibility gate (MOD-7, D-4) and the share a footprint leaves out (FB-3), on small models of a paint made per
 * L: the mass check passes within 5%, warns with the number up to double, fails with no number past that (and when the
 * parts already known weigh over double, whatever the unknown ones weigh); packaging is left out; a premix is weighed by
 * its own density. FB-3: the share is worked out by mass, else by cost; a footprint that counts nothing is refused.
 */
import { describe, expect, it } from 'vitest'
import { evaluate } from '@/lib/model/engine'
import type { Item, Model } from '@/lib/model/types'
import { coverage, massCheck } from '@/lib/workspace/plausibility'
import { productVerdict as plausibility } from '@/lib/checks/verdict'
import { pactFootprint, uncountedShare, validatePact } from '@/lib/workspace/reports'
import { setDensity } from '@/lib/workspace/products'
import type { Workspace } from '@/lib/workspace/types'

const src = { label: 'test record', kind: 'typed' as const }
const item = (over: Partial<Item>): Item => ({ id: 'x', name: 'X', category: 'material', prices: [], factors: [], ...over })
const kgPrice = (v: string) => [{ value: v, perUnit: 'kg', source: src }]
const kgFactor = (v: string) => [{ value: v, perUnit: 'kg', rule: 'industry' as const, source: src }]

/** Paint per L (1.3 kg/L): binder by the litre (1.1 kg/L), pigment by the kg, a can (packaging); per 100 L. */
const paint = (o: { pigmentKg?: string; binderDensity?: string | null; paintDensity?: string | null; pigmentFactor?: boolean; binderFactor?: boolean; canFactor?: boolean } = {}): Model => ({
  items: {
    paint: item({ id: 'paint', name: 'Paint', category: 'made', recipeId: 'r', ...(o.paintDensity === null ? {} : { densityKgPerL: o.paintDensity ?? '1.3', densitySource: src }) }),
    binder: item({ id: 'binder', name: 'Binder', prices: [{ value: '2', perUnit: 'L', source: src }], factors: o.binderFactor === false ? [] : [{ value: '1', perUnit: 'L', rule: 'industry', source: src }], ...(o.binderDensity === null ? {} : { densityKgPerL: o.binderDensity ?? '1.1', densitySource: src }) }),
    pigment: item({ id: 'pigment', name: 'Pigment', prices: kgPrice('5'), factors: o.pigmentFactor === false ? [] : kgFactor('3') }),
    can: item({ id: 'can', name: 'Can', category: 'packaging', weightKg: '0.2', weightSource: src, prices: [{ value: '1', perUnit: 'piece', source: src }], factors: o.canFactor === false ? [] : [{ value: '0.5', perUnit: 'piece', rule: 'industry', source: src }] }),
    mixer: item({ id: 'mixer', name: 'Mixer time', category: 'labour', prices: [{ value: '60', perUnit: 'h', source: src }] }),
  },
  recipes: {
    r: { id: 'r', itemId: 'paint', version: '1', baseQuantity: '100', unit: 'L', unallocated: [], operations: [
      { id: 'o', seq: 10, name: 'Mix', inputs: [
        { id: 'b', itemId: 'binder', label: 'Binder', kind: 'component', quantity: '60', unit: 'L', source: src },
        { id: 'p', itemId: 'pigment', label: 'Pigment', kind: 'component', quantity: o.pigmentKg ?? '62', unit: 'kg', source: src },
        { id: 'c', itemId: 'can', label: 'Can', kind: 'component', quantity: '100', unit: 'piece', source: src },
        { id: 'm', itemId: 'mixer', label: 'Mixer time', kind: 'driver', quantity: '60', unit: 'min', source: src },
      ] },
    ] },
  },
})
const check = (m: Model) => massCheck(evaluate(m, 'paint', { asOf: '2026-12-01' }), m, 'Paint')
const paintWs = (m: Model): Workspace => ({
  version: 1, company: { name: 'Test' }, files: [], library: {}, plan: { status: {} }, forecast: { years: 1, outlook: 'reference' }, memory: {}, site: {},
  products: [{ id: 'p', name: 'Paint', itemId: 'paint', versions: [{ version: 1, savedAt: '2026-12-01T00:00:00Z', note: '', model: m }], draft: [], positions: {}, files: [], answers: {} }],
})
const said = { exemptedWhy: 'no supplier figures yet', fossilCarbonContent: '0', crossSectoralStandards: ['ISO14067'], ipccCharacterizationFactors: ['AR6'], productCode: 'P-1' }

describe('the mass check (MOD-7)', () => {
  it('passes within 5%: 0.66 kg of binder and 0.62 kg of pigment for 1.3 kg (the can is packaging, left out)', () => {
    const c = check(paint())
    expect([c.status, c.partsKg, c.productKg, c.partsComplete]).toEqual(['passes', '1.28', '1.3', true])
    expect(c.said).toBe('Mass check passes: the parts weigh 1.28 kg for 1 L of Paint at 1.3 kg (within 5%).')
  })
  it('warns from 5% to double, naming the heaviest rows, and keeps the number', () => {
    const m = paint({ pigmentKg: '90' })
    const g = plausibility(evaluate(m, 'paint', { asOf: '2026-12-01' }), m, 'Paint', null)
    expect([g.mass.status, g.showNumber, g.mass.rows.map((r) => r.label)]).toEqual(['warning', true, ['Pigment', 'Binder']])
    expect(g.mass.said).toMatch(/^Mass check warning: the parts weigh 1.56 kg for 1 L of Paint at 1.3 kg, 20% more than it weighs\. Heaviest: Pigment 0.9 kg, Binder 0.66 kg\./)
    expect(g.warnings[0]).toBe(g.mass.said)
  })
  it('fails past double with no number (forced red: a pigment typed in grams as kilograms, 620 for 0.62)', () => {
    const m = paint({ pigmentKg: '620' })
    const g = plausibility(evaluate(m, 'paint', { asOf: '2026-12-01' }), m, 'Paint', null)
    expect([g.mass.status, g.showNumber]).toEqual(['fails', false])
    expect(g.mass.said).toMatch(/^Mass check fails: the parts weigh 6.86 kg for 1 L of Paint at 1.3 kg, 5.3 times what it weighs\. Heaviest: Pigment 6.2 kg/)
  })
  it('is not checked when a part has no mass, naming it; but fails when the known parts already weigh over double', () => {
    expect(check(paint({ binderDensity: null }))).toMatchObject({ status: 'not checked', partsComplete: false, rows: [{ label: 'Binder', kg: null }] })
    expect(check(paint({ binderDensity: null }))?.said).toBe('Mass check not done: 1 part has no mass (Binder): state a density or a weight for it.')
    expect(check(paint({ binderDensity: null, pigmentKg: '620' })).status).toBe('fails')
  })
  it('is not checked when nothing says what one L of the product weighs', () => {
    expect(check(paint({ paintDensity: null })).said).toBe('Mass check not done: no record says what 1 L of Paint weighs (state a density for it on the Library).')
  })
  it('warns when no time is counted (no routing) and when the cost is over 5% from the company\'s own', () => {
    const m = paint()
    m.recipes.r.operations[0].inputs.splice(3, 1)
    const res = evaluate(m, 'paint', { asOf: '2026-12-01' })
    // 60 L x 2 + 62 kg x 5 + 100 cans x 1, over 100 L: 5.30 a litre; SAP's standard says 5.00.
    expect(res.cost).toBe('5.3')
    const g = plausibility(res, m, 'Paint', { cost: 5, ref: 'SAP standard price' })
    expect(g.warnings).toEqual([
      // G3-6: in plain words. The recipe names one step (mixing) with no time at it.
      'No time recorded at its one step, so energy and labour are not counted for Paint, only what goes into it.',
      "The company's own cost is 5 per L (SAP standard price); the model counts 5.3, 6% over. The gap is not explained yet (see Ties).",
    ])
    expect(plausibility(res, m, 'Paint', { cost: 5.1, ref: 'SAP standard price' }).warnings).toHaveLength(1)
  })
})

// FB-9, built like SAP's FG126 and its SG22: a made part whose own record says 0.45 kg, while its three parts weigh
// 0.4 kg each. One walk weighs it by its parts, for the mass check and the coverage alike.
const kit = (): Model => ({
  items: {
    bike: item({ id: 'bike', name: 'Bike', category: 'made', recipeId: 'rb', weightKg: '1.5', weightSource: src }),
    semi: item({ id: 'semi', name: 'Frame', category: 'made', recipeId: 'rs', weightKg: '0.45', weightSource: src }),
    tube: item({ id: 'tube', name: 'Tube', weightKg: '0.4', weightSource: src, prices: [{ value: '3', perUnit: 'piece', source: src }] }),
    bolt: item({ id: 'bolt', name: 'Bolt', weightKg: '0.3', weightSource: src }),
  },
  recipes: {
    rb: { id: 'rb', itemId: 'bike', version: '1', baseQuantity: '1', unallocated: [], operations: [{ id: 'ob', seq: 10, name: 'Assemble', inputs: [
      { id: 'f', itemId: 'semi', label: 'Frame', kind: 'component', quantity: '1', unit: 'piece', source: src },
      { id: 'n', itemId: 'bolt', label: 'Bolt', kind: 'component', quantity: '1', unit: 'piece', source: src },
    ] }] },
    rs: { id: 'rs', itemId: 'semi', version: '1', baseQuantity: '1', unallocated: [], operations: [{ id: 'os', seq: 10, name: 'Weld', inputs: [
      { id: 't1', itemId: 'tube', label: 'Tube', kind: 'component', quantity: '3', unit: 'piece', source: src },
    ] }] },
  },
})

describe('one mass walk for the mass check and the coverage (FB-9)', () => {
  it("a made part is weighed by its parts, not its own record: 3 x 0.4 + 0.3 = 1.5 kg against the bike's 1.5 kg (the frame's 0.45 kg would say 0.75 kg)", () => {
    const m = kit(), res = evaluate(m, 'bike', { asOf: '2026-12-01' })
    const c = massCheck(res, m, 'Bike'), cov = coverage(res, m)
    expect([c.status, c.partsKg, c.productKg]).toEqual(['passes', '1.5', '1.5'])
    expect(c.said).toBe('Mass check passes: the parts weigh 1.5 kg for one Bike at 1.5 kg (within 5%).')
    // Both read the same parts: the coverage's 1.5 kg, of which the priced tubes are 1.2 kg (80.0%).
    expect([cov.partsKg, cov.costKg, cov.costShare]).toEqual([c.partsKg, '1.2', '80.0'])
  })
})

describe('a figure with nothing counted, and what a figure covers (G3-3, G3-5)', () => {
  const verdict = (m: Model) => plausibility(evaluate(m, 'paint', { asOf: '2026-12-01' }), m, 'Paint', null)
  it('no factor on any input: the carbon fails with no number and its reason; the cost, every input priced, passes', () => {
    const g = verdict(paint({ binderFactor: false, pigmentFactor: false, canFactor: false }))
    expect([g.verdict, g.shows, g.showNumber, g.figures.cost.verdict, g.figures.carbon.verdict]).toEqual(['fails', { cost: true, carbon: false }, false, 'passes', 'fails'])
    // The mixer's time is labour, counted at zero carbon by definition: that is not carbon counted.
    expect(g.said).toBe('No carbon counted: none of its 3 inputs besides labour and fees has a factor (labour and fees carry no carbon by definition), so no carbon is shown.')
    expect(g.covers.carbon).toBeNull()
    const m = paint({ binderFactor: false, pigmentFactor: false, canFactor: false })
    m.recipes.r.operations[0].inputs.splice(3, 1)
    expect(verdict(m).said).toBe('No carbon counted: none of its 3 inputs has a factor, so no carbon is shown.')
  })
  it('only time and energy counted: says so, never "0.0% of its mass", and (her rule of 2026-12-30) no carbon total', () => {
    const m = paint({ binderFactor: false, pigmentFactor: false, canFactor: false })
    // The mixer's electricity: energy with a grid factor, per hour of mixing.
    m.items.mixer = { ...m.items.mixer, category: 'energy', factors: [{ value: '0.4', perUnit: 'h', rule: 'industry', source: src }] }
    const g = verdict(m)
    const f = g.findings.find((x) => x.check === 'carbon_coverage')!
    expect([f.verdict, f.short, g.coversShort.carbon]).toEqual(['fails', 'not ready: 0% of the weight counted', '1 of 4 inputs, time and energy only'])
    expect(f.said).toBe('Not ready: 0% of the weight counted (0 g of the 1.3 kg one weighs). 2 parts of 2 are not counted: Binder; Pigment. A total shows at 95%.')
    expect([g.figures.carbon.verdict, g.shows.carbon, g.shows.cost]).toEqual(['fails', false, true])
  })
  it('by mass where a counted part has a weight, naming the time and energy left out', () => {
    const m = paint()
    m.items.mixer.prices = []
    const g = verdict(m)
    const f = g.findings.find((x) => x.check === 'cost_coverage')!
    // Binder 0.66 kg and pigment 0.62 kg are priced; the mixer's time is not.
    expect([f.short, g.covers.cost]).toEqual(['cost counts 100.0% of its mass, 3 of 4 inputs', 'covers 1.28 kg of the 1.28 kg its parts weigh (100.0%); 1 input of time and energy not counted'])
  })
  it('all the known weight counted beside a part of no known weight is never "100.0% of its mass"', () => {
    const m = paint({ binderDensity: null })
    m.items.binder.prices = []
    const g = verdict(m), f = g.findings.find((x) => x.check === 'cost_coverage')!
    expect(g.covers.cost).toMatch(/^covers 3 of 4 inputs: 620 g of parts; \d parts? ha(s|ve) no weight, so the share of the whole is not known$/)
    expect(g.coversShort.cost).toBe('3 of 4 inputs')
    expect(f.said).toMatch(/^The cost counts the 3 of 4 inputs with a price: 620 g of parts; /)
  })
  it('most parts with no known weight: no share of the few that do is given (the drone of the first walk, 132 of 138)', () => {
    const m = paint({ binderFactor: false })
    for (const id of ['a', 'b', 'c', 'd', 'e']) {
      m.items[`x${id}`] = item({ id: `x${id}`, name: `Unweighed ${id}` })
      m.recipes.r.operations[0].inputs.push({ id: `x${id}`, itemId: `x${id}`, label: `Unweighed ${id}`, kind: 'component', quantity: '100', unit: 'piece', source: src })
    }
    const g = verdict(m), f = g.findings.find((x) => x.check === 'carbon_coverage')!
    // The pigment's 620 g of the 1.28 kg weighed has a factor: never "covers 48.4%" with five parts of nine unweighed.
    expect(g.covers.carbon).toMatch(/^covers \d of 9 inputs: 620 g of parts; 5 parts have no weight, so the share of the whole is not known$/)
    expect(g.coversShort.carbon).toMatch(/^\d of 9 inputs$/)
    // Her rule of 2026-12-30: against what one weighs (1.3 kg, stated), so under 95% and no carbon total.
    expect([f.verdict, g.shows.carbon]).toEqual(['fails', false])
    expect(f.said).toBe('Not ready: 47.6% of the weight counted (620 g of the 1.3 kg one weighs). 6 parts of 7 are not counted: Binder; Unweighed a; Unweighed b and 3 more. A total shows at 95%.')
  })
  it('no part with a known weight: the share of the mass is not known, and it says why', () => {
    const m = paint({ binderDensity: null, pigmentFactor: false })
    m.items.pigment.prices = []
    m.recipes.r.operations[0].inputs[1].unit = 'piece'
    const g = verdict(m)
    expect(g.covers.cost).toBe('covers 3 of 4 inputs; 2 parts have no weight, so the share of the mass is not known')
  })
})

describe('the share a footprint leaves out (FB-3)', () => {
  it('by mass when every part weighs something known: the pigment 0.62 of 1.48 kg of parts (the can counted as a part)', () => {
    const res = evaluate(paint({ pigmentFactor: false }), 'paint', { asOf: '2026-12-01' })
    // Parts by mass, can included: 0.66 + 0.62 + 0.2 = 1.48 kg; the pigment 0.62: 41.89%.
    expect(uncountedShare(res)).toMatchObject({ percent: '41.89' })
  })
  it('by cost when an uncounted part has no mass: the binder (no density) 120 of 590 for 100 L', () => {
    const m = paint({ binderDensity: null, binderFactor: false })
    const res = evaluate(m, 'paint', { asOf: '2026-12-01' })
    // The binder has no mass (no density): by cost, 120 of 120 + 310 + 100 + 60 = 590 for 100 L, so 20.34%.
    expect(uncountedShare(res)).toMatchObject({ percent: '20.34', said: expect.stringMatching(/estimated by cost/) })
  })
  it('a footprint that counts nothing is refused, whatever share would be worked out (forced red: Bike R10 exported 0 at "2%")', () => {
    const out = pactFootprint(paintWs(paint({ pigmentFactor: false, binderFactor: false, canFactor: false })), 'p', said, { asOf: '2026-12-01' })
    expect(out.needs.find((n) => n.field === 'exemptedEmissionsPercent')?.why).toMatch(/^nothing in Paint is counted/)
    expect(out.doc).toBeNull()
  })
  it('a footprint under 95% of its weight is not made at all (her rule of 2026-12-30): the pigment left out', () => {
    const out = pactFootprint(paintWs(paint({ pigmentFactor: false })), 'p', said, { asOf: '2026-12-01', created: '2026-12-02T00:00:00Z' })
    expect([out.needs.map((n) => n.why), out.doc]).toEqual([['Not ready: 50.7% of the weight counted (660 g of the 1.3 kg one weighs). 1 part of 2 is not counted: Pigment. A total shows at 95%.'], null])
  })
  it('a worked share is made (valid PACT v3.0.3): per 1 liter at 0.67 kg, pCF 1.1, 1.38% left out; the same id twice, a new one once the share changes', () => {
    // 1.2 kg of pigment in 100 L that weigh 67 kg: 66 kg of binder counted is 98.2% of the weight.
    const ws = paintWs(paint({ pigmentFactor: false, pigmentKg: '1.2', paintDensity: '0.67' }))
    const out = pactFootprint(ws, 'p', said, { asOf: '2026-12-01', created: '2026-12-02T00:00:00Z' })
    // Counted for 100 L: 60 L of binder x 1 + 100 cans x 0.5 = 110 kg CO2e, so 1.1 a litre; the pigment is left out:
    // 1.2 of 66 + 1.2 + 20 = 87.2 kg of parts, 1.38%, under the Methodology's 3% (3.3.1.2).
    expect([out.needs, validatePact(out.doc), out.errors]).toEqual([[], [], []])
    const pcf = (out.doc as any).pcf
    expect([pcf.declaredUnitOfMeasurement, pcf.declaredUnitAmount, pcf.productMassPerDeclaredUnit, pcf.pcfExcludingBiogenicUptake, pcf.exemptedEmissionsPercent]).toEqual(['liter', '1', '0.67', '1.1', '1.38'])
    expect((out.doc as any).productIds).toEqual([expect.stringMatching(/^urn:pact:[a-z0-9-]+:product-id:P-1$/)])
    expect((out.doc as any).comment).toMatch(/share left out: 1\.38%, estimated by mass/)
    expect((pactFootprint(ws, 'p', said, { asOf: '2026-12-01', created: '2026-12-02T00:00:00Z' }).doc as any).id).toBe((out.doc as any).id)
    // The binder at 1.2 kg/L (a new version): 1.2 of 72 + 1.2 + 20 = 93.2 kg of parts, 1.29%; a new footprint id.
    setDensity(ws, { itemId: 'binder', value: '1.2', source: 'Binder SDS section 9' })
    const changed = pactFootprint(ws, 'p', said, { asOf: '2026-12-01', created: '2026-12-02T00:00:00Z' }).doc as any
    expect([changed.pcf.exemptedEmissionsPercent, changed.id === (out.doc as any).id]).toEqual(['1.29', false])
  })
})
