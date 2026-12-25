/**
 * R11a: the ratings by fixed rules equal the hand scores of 20 real inputs (docs/testing/v2-sprint/T6-ratings.csv, worked
 * first and again by scripts/ratings/hand.py), and the products' weighted figures equal the hand's.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { evaluate } from '@/lib/model/engine'
import type { FactorValue, Item, Model } from '@/lib/model/types'
import { factorOfDataset } from '@/lib/factors/materials'
import { withSiteShare } from '@/lib/workspace/products'
import { checkedRating, INDICATORS, placeOf, qualityOf, timeScore, type Indicator, type QualityRecords } from '@/lib/workspace/quality'
import { primaryDataShare } from '@/lib/workspace/reports'
import { bracketModel } from '../modelling/bracket'

const csv = readFileSync(path.join(__dirname, '../../../docs/testing/v2-sprint/T6-ratings.csv'), 'utf8').trim().split('\n').map((l) => l.split(','))
const facts = csv.slice(1).map((r) => Object.fromEntries(csv[0].map((h, n) => [h, r[n]])))
const X1_END = '2026-12-25'

const factorFor = (r: Record<string, string>): FactorValue | null => {
  const of = (label: string, rule: FactorValue['rule'], year: string, kind: 'published' | 'typed' = 'published'): FactorValue => ({ value: r.kg_per_unit, perUnit: r.unit, rule, region: r.code || null, source: { label, kind, ...(year ? { year: Number(year) } : {}) } })
  if (r.basis === 'uslci') return factorOfDataset({ id: r.record, name: r.input, unit: r.unit, location: r.words, locationCode: r.code, year: r.data_year ? Number(r.data_year) : null, url: 'https://www.lcacommons.gov', carbon: r.kg_per_unit, impacts: {} as any })
  if (r.basis === 'egrid') return of(`EPA eGRID2023, ${r.code}, AR6`, 'industry', '2023')
  if (r.basis === 'hub') return of('EPA GHG Emission Factors Hub, Jan 2025, natural gas, AR6', 'industry', r.issued)
  if (r.basis === 'bill') return r.unit === 'kWh' ? of('EPA eGRID2023, SRVC, AR6', 'industry', '2023') : of('EPA GHG Emission Factors Hub, Jan 2025, natural gas, AR6', 'industry', '2025')
  if (r.basis === 'supplier') return of(`${r.record}: typed`, 'supplier', r.issued.slice(0, 4), 'typed')
  return null
}
/** A product whose inputs are these rows, each an item with its own factor. */
function model(rows: Array<Record<string, string>>, version: string): Model {
  const items: Record<string, Item> = { P: { id: 'P', name: 'Test product', category: 'made', recipeId: 'r', prices: [], factors: [] } }
  for (const r of rows) {
    const f = factorFor(r)
    items[`i${r.n}`] = { id: `i${r.n}`, name: r.input, category: r.basis === 'spend' ? 'charge' : r.basis === 'bill' || r.basis === 'egrid' ? 'energy' : 'part', prices: [], factors: f ? [f] : [] }
  }
  return { items, recipes: { r: { id: 'r', itemId: 'P', version, validFrom: '2020-01-01', baseQuantity: '1', unallocated: [], operations: [{ id: 'op', seq: 10, name: 'Make', inputs: rows.map((r) => ({ id: `in${r.n}`, itemId: `i${r.n}`, label: r.input, kind: 'component' as const, quantity: r.basis === 'spend' ? '1' : r.amount, unit: r.basis === 'spend' ? 'year' : r.unit, source: { label: r.record, kind: 'record' as const } })) }] } } }
}
const answers: QualityRecords['answers'] = Object.fromEntries(facts.filter((r) => r.basis === 'supplier').map((r) => [`i${r.n}`, { perOne: r.kg_per_unit, unit: r.unit, share: r.primary_share || null, periodEnd: null, issuedOn: r.issued }]))
const site: any = { site: { region: 'SRVC' }, facility: { region: 'SRVC' } }
const shareOf2023: any = { place: 'Plant', year: 2023, cost: '1000', kg: '750', billsCost: '1000', billsKg: '750', units: '100', unit: 'piece', perUnitCost: '10', perUnitKg: '7.5', why: null }

function rate(product: string, records: Partial<QualityRecords> = {}) {
  const rows = facts.filter((r) => r.product === product)
  const m = product === 'X3' ? bracketModel() : model(rows, product === 'X2' ? 'FY2023' : '1')
  const p: any = { id: 'p', itemId: product === 'X3' ? 'BR' : 'P', versions: [{ model: m }], ...(product === 'X3' ? { siteShare: shareOf2023 } : {}) }
  const res = withSiteShare(evaluate(m, p.itemId, { asOf: X1_END }), p.siteShare)
  return { rows, res, q: qualityOf({ ...site, quality: { answers, nearest: [], ratings: {}, ...records } }, { p, res, recipe: m.recipes[m.items[p.itemId].recipeId!], asOf: X1_END, fuels: true }) }
}
const three = (r: { ratings: Record<Indicator, { score: number | null }> } | undefined) => INDICATORS.map((k) => (r ? r.ratings[k].score : null))
const hand = (r: Record<string, string>) => INDICATORS.map((k) => (r[k] ? Number(r[k]) : null))

describe('twenty real inputs', () => {
  const of = { X1: rate('X1'), X2: rate('X2'), X3: rate('X3') } as const
  it.each(facts.map((r) => [`${r.n}. ${r.input}`, r] as const))('%s', (_name, r) => {
    const q = of[r.product as keyof typeof of].q
    const row = r.product === 'X3' ? q.rows.find((x) => x.key === 'site-energy') : q.rows.find((x) => x.key === `i${r.n}`)
    if (r.basis === 'spend') expect(q.without.map((x) => x.label)).toContain(r.input)
    else expect(row).toBeTruthy()
    expect(three(row)).toEqual(hand(r))
    // Never a bare score, and never a bare "not rated".
    if (row) for (const k of INDICATORS) expect(row.ratings[k].why.length).toBeGreaterThan(8)
  })
  it('the first product: 8.44126 kg; 2.90, 3.05 and 4.64, with 2.2% and 11.4% of the carbon not rated', () => {
    expect(of.X1.res.kg).toMatch(/^8\.44126/)
    expect(of.X1.q.figures).toEqual({ technology: { score: '2.90', notRated: '0' }, place: { score: '3.05', notRated: '2.2' }, time: { score: '4.64', notRated: '11.4' } })
    expect(of.X1.q.said).toBe('How well the data fit, from 1 (best) to 5: technology 2.90, place 3.05, time 4.64. Not rated, and counted as 5: 2.2% of the carbon for place, 11.4% of the carbon for time.')
  })
  it("the plant's product, for the record's own year: 3.00, 2.00 and 2.84, with 46.1% not rated", () => {
    expect(of.X2.q.to).toBe('2023-12-31')
    expect(of.X2.q.figures).toEqual({ technology: { score: '3.00', notRated: '0' }, place: { score: '2.00', notRated: '0' }, time: { score: '2.84', notRated: '46.1' } })
  })
})

describe('the rules', () => {
  it("USLCI's SE is the Southeast of the US, not Sweden; a typed SE is Sweden", () => {
    expect(placeOf('SE', true)).toEqual({ kind: 'part', said: 'SE' })
    expect(placeOf('SE', false)).toEqual({ kind: 'country', code: 'SE' })
    expect(placeOf('Germany', false)).toEqual({ kind: 'country', code: 'DE' })
    expect(placeOf('the north', false)).toEqual({ kind: 'unknown', said: 'the north' })
  })
  // Table 12's limits, each on its last day and the day after.
  it.each([['2025-12-31', 1], ['2025-12-24', 1], ['2025-12-23', 2], ['2024-12-24', 2], ['2024-12-23', 3], ['2023-12-25', 3], ['2023-12-24', 4], ['2022-12-25', 4], ['2022-12-24', 5]] as const)('data to %s score %i', (day, score) => {
    expect(timeScore(day, X1_END)).toBe(score)
  })
  it('a state is 1 when the site is in it, 5 when it is in another, and not rated when the site\'s state is not on record', () => {
    const rows = [{ ...facts[0], n: '90', code: 'US-NC', words: 'United States of America, North Carolina' }]
    const m = model(rows, '1'), p: any = { id: 'p', itemId: 'P', unitsPerYear: '10' }, res = evaluate(m, 'P', { asOf: X1_END })
    const at = (state: string | null) => qualityOf({ site: { region: 'SRVC', ...(state ? { itac: { plant: { state: { value: state } } } } : {}) } } as any, { p, res, asOf: X1_END, fuels: false }).rows[0].ratings.place.score
    expect([at('NC'), at('VA'), at(null)]).toEqual([1, 5, null])
  })
  it('nothing counted: no figure, and it says so', () => {
    const m = model([facts[18]], '1'), res = evaluate(m, 'P', { asOf: X1_END })
    const q = qualityOf(site, { p: { id: 'p', itemId: 'P' } as any, res, asOf: X1_END, fuels: false })
    expect([q.figures, q.rows, q.said]).toEqual([null, [], 'No carbon is counted yet, so there are no data to rate.'])
  })
  it('a simulated factor and a dataset that is only the nearest', () => {
    const m = model([facts[0], facts[1]], '1')
    m.items.i1.factors[0].source.kind = 'simulated'
    const res = evaluate(m, 'P', { asOf: X1_END })
    const q = qualityOf({ ...site, quality: { answers: {}, nearest: [`i2|${facts[1].record}`], ratings: {} } }, { p: { id: 'p', itemId: 'P' } as any, res, asOf: X1_END, fuels: false })
    expect(three(q.rows.find((r) => r.key === 'i1'))).toEqual([null, null, null])
    expect(three(q.rows.find((r) => r.key === 'i2'))).toEqual([4, 2, 4])
  })
})

describe("a person's score", () => {
  const { q } = rate('X1')
  const steel = q.rows.find((r) => r.key === 'i1')!
  const given = (factorSaid: string) => ({ ratings: { p: [{ key: 'i1', indicator: 'place' as const, score: 2, reason: 'The mill is in Ohio.', factorSaid, by: 'A person', at: '2026-12-25' }] } })
  it('stands in place of the rule, which stays beside it', () => {
    const r = rate('X1', given(steel.from!)).q
    expect(r.rows.find((x) => x.key === 'i1')!.ratings.place).toMatchObject({ score: 2, why: 'The mill is in Ohio.', rule: { score: 3 }, said: { by: 'A person' } })
    expect([r.changed, r.figures!.place.score]).toEqual([1, '2.69'])
  })
  it('no longer holds when the factor is another one, and says so', () => {
    const r = rate('X1', given('USLCI: another steel')).q.rows.find((x) => x.key === 'i1')!.ratings.place
    expect([r.score, r.said, r.earlier]).toEqual([3, undefined, 'A person gave 2 for an earlier factor. It no longer holds.'])
  })
  it('is refused without a reason, off the scale, for an input with no carbon, and at 1 or 2 on technology for an average', () => {
    expect(() => checkedRating(q, { input: 'i1', indicator: 'place', score: '2', reason: ' ' })).toThrow('Say why')
    for (const score of ['0', '6', '2.5', '']) expect(() => checkedRating(q, { input: 'i1', indicator: 'place', score, reason: 'x' })).toThrow('whole number')
    expect(() => checkedRating(q, { input: 'i19', indicator: 'place', score: '2', reason: 'x' })).toThrow('nothing to rate')
    expect(() => checkedRating(q, { input: 'i1', indicator: 'technology', score: '2', reason: 'x' })).toThrow("only for a maker's own data")
    expect(checkedRating(q, { input: 'i14', indicator: 'technology', score: 2, reason: 'It is all their own' }).score).toBe(2)
  })
})

/**
 * A step that makes two things. The bracket's hand case (tests/lib/modelling/coproducts.test.ts): 3.084 kg, 80% of what
 * goes in up to the Cut step kept. With the steel at 40% primary data and the rest at none, the share is steel's part of
 * 3.084, and no line of the by-product's is weighed as if it were an input.
 */
describe("a by-product's share", () => {
  const m = bracketModel()
  m.recipes.r.operations[0].coProducts = { basis: 'mass', reason: 'offcuts are the same steel', outputs: [{ label: 'Painted bracket', massKg: '1.2' }, { label: 'Offcuts', massKg: '0.3' }] }
  const res = evaluate(m, 'BR', { asOf: '2026-12-01' })
  it('is taken off each input, so the weights add up to the footprint', () => {
    const parts = primaryDataShare(res).components
    expect(parts.some((c) => c.label.startsWith('Carried by'))).toBe(false)
    expect(parts.reduce((a, c) => a + Number(c.kg), 0)).toBeCloseTo(Number(res.kg), 9)
    const q = qualityOf(site, { p: { id: 'p', itemId: 'BR' } as any, res, asOf: '2026-12-01', fuels: false })
    expect(q.rows.reduce((a, r) => a + Number(r.kg), 0)).toBeCloseTo(3.084, 9)
  })
  // Steel 1.5 kg x 2.1 = 3.15, of which 80% stays: 2.52. A supplier's figure, 40% primary: 2.52 x 40 / 3.084 = 32.68.
  it('steel at 40% primary: 32.7% of the product, not the 28.3% of the lines before the sharing', () => {
    const own = structuredClone(m)
    own.items.steel.factors[0].rule = 'supplier'
    const shares = { steel: { perOne: '2.1', unit: 'kg', share: '40' } }
    expect(primaryDataShare(evaluate(own, 'BR', { asOf: '2026-12-01' }), shares).percent).toBe('32.7')
  })
})
