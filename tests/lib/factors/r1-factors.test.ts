/**
 * R1 (doc 14): material suggestions read from names and spec sheets (never price), USLCI datasets as factors with every
 * TRACI 2.1 category, the EPD override per category, the TRACI rows of an EPD table, a catalogue unit as an item's unit,
 * suggestions held until used, several used at once in one version, and a factor kept but outranked said so.
 */
import { describe, expect, it } from 'vitest'
import { evaluate, withCategories } from '@/lib/model/engine'
import type { FactorValue, Item, Model } from '@/lib/model/types'
import { IMPACT_CODES } from '@/lib/model/impacts'
import { factorOfMatch, factorOfPick, factorUnit, isMatch, matchMaterial, suggestFor, suggestFromMaterial } from '@/lib/factors/materials'
import { offersFor } from '@/lib/factors/offers'
import { PICKED } from '@/lib/factors/uslci-picked'
import { traciCategory } from '@/lib/intake/documents'
import { putFactors, setCitedFactor } from '@/lib/workspace/products'
import { NO_MATERIAL, recordOf, suggestionItems, suggestionRows } from '@/lib/workspace/suggestions'
import type { Workspace } from '@/lib/workspace/types'
import type { SuggestionStatus } from '@/lib/factors/catalogue'

const pick = (t: string | null) => { const m = matchMaterial(t); return isMatch(m) ? m.pick : m ? m.answer : null }

describe('a material read from words, most specific first', () => {
  it.each([
    ['Steel sheet, 2 mm cold-rolled', 'steel_crc'],
    ['304 stainless plate', 'stainless_plate'],
    ['SS316L tube', 'stainless_coil'],
    ['Hot-dip galvanised channel', 'steel_hdg'],
    ['Hex bolt, zinc plated', 'steel_hdg'],
    ['A36 plate', 'steel_plate'],
    ['Copper-plated steel wire', 'steel_hrc'],
    ['Mild steel bracket', 'steel_hrc'],
    ['Aluminum 6061-T6 extrusion', 'al_extrusion'],
    ['Alloy 6061 bar', 'al_ingot_mix'],
    ['5052-H32 panel', 'al_cold_rolled'],
    ['ABS housing', 'abs'],
    ['Corrugated shipping box', 'corrugated'],
    ['Steel pallet', 'steel_hrc'],
    ['Pallet', 'pallet'],
  ])('%s reads as %s', (text, key) => expect(pick(text)).toBe(key))

  it('a year or a part number is not an alloy, and how a part is packed is not what it is made of', () => {
    expect([pick('Bracket, 2024 model year'), pick('Screw 1100'), pick('Screws, carton of 100'), pick('Washer (25 pack)')]).toEqual([null, null, null, null])
  })
  it('a material USLCI has no data for gets a plain answer, never a nearby dataset; an unnamed plastic asks which', () => {
    expect(pick('Brass fitting')).toMatch(/^USLCI has no brass or bronze in this release/)
    expect(pick('Nylon spacer')).toMatch(/^USLCI has no nylon/)
    // A nylon-insert locknut is a steel nut with a nylon ring (Arrow Air's Quiver list, row 129).
    expect(matchMaterial('Nylon-Insert Locknut M3')).toBeNull()
    expect(offersFor({ name: 'Nylon-Insert Locknut M3' }).offers.map((o) => o.pick)[0]).toBe('steel_hdg')
    expect(pick('Polyester powder coating')).toMatch(/^USLCI has no paint or powder coating/)
    expect(pick('Plastic cap')).toBe('the plastic is not named: say which (ABS, PP, PE, PVC, PET, polystyrene) and its dataset is offered')
    expect([pick(''), pick(null), pick('Motor')]).toEqual([null, null, null])
  })
  it('a mix reads at its first-named material as a stand-in, said so; one material reads as itself', () => {
    const mix = suggestFromMaterial('Aluminum Housing, High-Carbon Steel Bearing')
    expect(isMatch(mix) && [mix.pick, mix.standIn, mix.why]).toEqual(['al_ingot_mix', true, expect.stringMatching(/^a mix \(Aluminum Housing; High-Carbon Steel Bearing\): the first-named/)])
    const one = suggestFromMaterial('Steel')
    expect(isMatch(one) && [one.pick, one.standIn]).toEqual(['steel_hrc', undefined])
  })
  it("the spec sheet's stated material is read before the item's own name", () => {
    expect(suggestFor({ name: 'Aluminium spacer', material: 'Stainless Steel' })).toMatchObject({ pick: 'stainless_coil', on: 'spec_sheet', text: 'Stainless Steel' })
    expect(suggestFor({ name: 'Aluminium spacer' })).toMatchObject({ pick: 'al_ingot_mix', on: 'name' })
  })
})

describe('a USLCI dataset as a factor', () => {
  it('carbon at AR6 and all eight TRACI 2.1 categories, with source, year and region; a stand-in is the proxy rule', () => {
    const f = factorOfPick('steel_crc')
    expect([f.value, f.perUnit, f.rule, f.region, f.dataset, f.source.year, f.source.label]).toEqual(['1.97347326', 'kg', 'industry', 'RNA', PICKED.steel_crc.id, 2018, 'USLCI: Steel; cold rolled coil; at plant (Northern America, 2018 data), FLCAC 1.2026-11.0'])
    expect(IMPACT_CODES.every((k) => f.impacts?.[k] === PICKED.steel_crc.impacts[k])).toBe(true)
    const mix = suggestFromMaterial('Aluminum Housing, High-Carbon Steel Bearing')
    const s = factorOfMatch(mix as any)
    expect([s.rule, s.value, s.source.label]).toEqual(['proxy', PICKED.al_ingot_mix.carbon, expect.stringMatching(/^stand-in: USLCI: /)])
  })
  it("a catalogue unit as an item's unit: Item(s) is a piece; a distance carried (t*km, p*km) is no item's unit", () => {
    // R5a: a transport dataset (t*km) may sit on an item a transport leg uses; people travelling (p*km) may not.
    expect(['kg', 'm3', 'Item(s)', 't*km', 'p*km'].map(factorUnit)).toEqual(['kg', 'm3', 'piece', 't*km', null])
  })
})

describe("the EPD override per category: the factor in force gives what it reports, the next in force the rest", () => {
  const usl = factorOfPick('steel_crc')
  const epd: FactorValue = { value: '1.4', perUnit: 'kg', rule: 'supplier', impacts: { acid: '0.00604', eutro: '0.000136', smog: '0.0372', odp: '1.61e-12' }, source: { label: 'Steel Dynamics EPD', kind: 'record', year: 2023 } }
  const item = (factors: FactorValue[]): Item => ({ id: 'steel', name: 'Steel', category: 'material', prices: [], factors })
  it("an EPD's own categories are kept; particulate and the three toxicity ones come from USLCI, each saying so", () => {
    const f = withCategories(item([epd, usl]), epd, '2026-12-08')
    expect([f.value, f.impacts!.acid, f.impacts!.odp, f.impacts!.pm, f.impacts!.ecotox]).toEqual(['1.4', '0.00604', '1.61e-12', usl.impacts!.pm, usl.impacts!.ecotox])
    expect([f.impactSources?.acid, f.impactSources?.pm]).toEqual([undefined, `${usl.source.label} (the supplier factor does not give it)`])
  })
  it('a factor with every category is used as it is; a factor per another unit fills nothing', () => {
    expect(withCategories(item([usl]), usl, '2026-12-08')).toBe(usl)
    const perPiece = { ...usl, perUnit: 'piece' }
    expect(withCategories(item([epd, perPiece]), epd, '2026-12-08').impacts!.pm).toBeUndefined()
  })
})

describe("an EPD table's TRACI 2.1 rows, read by label and unit together", () => {
  it.each([
    ['Acidification potential', 'kg SO2 eq', 'acid'],
    ['Ozone depletion potential', 'kg CFC-11 eq', 'odp'],
    ['Eutrophication potential', 'kg N eq', 'eutro'],
    ['Smog formation potential', 'kg O3 eq', 'smog'],
    ['Particulate matter', 'kg PM2.5 eq', 'pm'],
    ['Acidification', 'mol H+ eq', null],
    ['Global warming potential', 'kg CO2 eq', null],
  ])('%s in %s is %s', (label, unit, code) => expect(traciCategory(label, unit)).toBe(code))
})

const src = { label: 'test record', kind: 'typed' as const }
/** A part of 0.5 kg of steel, 2 aluminium spacers of 0.1 kg each, and a motor, all with no factor. */
const model = (): Model => ({
  items: {
    part: { id: 'part', name: 'Part', category: 'made', recipeId: 'r', prices: [], factors: [] },
    steel: { id: 'steel', name: 'Mild steel sheet', category: 'material', prices: [], factors: [] },
    spacer: { id: 'spacer', name: 'Spacer', category: 'part', material: 'Aluminum', weightKg: '0.1', prices: [], factors: [] } as Item,
    motor: { id: 'motor', name: 'Motor', category: 'part', weightKg: '1', prices: [], factors: [] } as Item,
  },
  recipes: {
    r: { id: 'r', itemId: 'part', version: '1', baseQuantity: '1', unit: 'piece', unallocated: [], operations: [
      { id: 'o', seq: 10, name: 'Make', inputs: [
        { id: 's', itemId: 'steel', label: 'Steel', kind: 'component', quantity: '0.5', unit: 'kg', source: src },
        { id: 'a', itemId: 'spacer', label: 'Spacer', kind: 'component', quantity: '2', unit: 'piece', source: src },
        { id: 'm', itemId: 'motor', label: 'Motor', kind: 'component', quantity: '1', unit: 'piece', source: src },
      ] },
    ] },
  },
})
const ws = (): Workspace => ({
  version: 1, company: { name: 'Test' }, files: [], library: {}, plan: { status: {} }, forecast: { years: 1, outlook: 'reference' }, memory: {}, site: {},
  products: [{ id: 'p', name: 'Part', itemId: 'part', versions: [{ version: 1, savedAt: '2026-12-01T00:00:00Z', note: '', model: model() }], draft: [], positions: {}, files: [], answers: {} }],
})
const latest = (w: Workspace) => w.products[0].versions.at(-1)!.model

describe('suggestions held until a person uses them', () => {
  it('each bought item with no factor: its dataset and why, or what is needed instead; held until decided', () => {
    const w = ws()
    const rows = suggestionRows(w)
    // In name order: Mild steel sheet (its name), Motor (nothing names a material), Spacer (its spec sheet).
    expect(rows.map((r) => [r.itemId, r.on, r.dataset?.id ?? null, r.answer, r.status])).toEqual([
      ['steel', 'name', PICKED.steel_hrc.id, null, 'held'],
      ['motor', null, null, NO_MATERIAL, 'held'],
      ['spacer', 'spec_sheet', PICKED.al_ingot_mix.id, null, 'held'],
    ])
    expect(recordOf(w, latest(w).items.spacer)!.keys).toEqual(['spacer', 'p/spacer'])
    // A decision kept on either key (the item's own, or the product's copy) is its state; declined outranks used.
    const states = new Map<string, Map<string, SuggestionStatus>>([['p/spacer', new Map([[PICKED.al_ingot_mix.id, 'used']])], ['spacer', new Map([[PICKED.al_ingot_mix.id, 'declined']])]])
    expect(suggestionRows(w, states).find((r) => r.itemId === 'spacer')!.status).toBe('declined')
  })
  it('several used at once: one new version holding them all, the carbon by hand, and none suggested again', () => {
    const w = ws()
    const out = putFactors(w, ['steel', 'spacer'].map((id) => ({ itemId: id, factor: factorOfMatch(recordOf(w, latest(w).items[id])!.match), note: `${id}: dataset used` })))
    expect([out.products, out.outranked, w.products[0].versions.length]).toEqual([['p'], [], 2])
    // 0.5 kg x 1.55114872 + 2 x 0.1 kg x 4.64662441 = 0.77557436 + 0.929324882 = 1.704899242; the motor not counted.
    const res = evaluate(latest(w), 'part', { asOf: '2026-12-08' })
    expect(res.kg).toBe('1.70489924')
    expect(suggestionItems(w).map((x) => x.item.id)).toEqual(['motor'])
  })
  it('a factor kept but outranked is said: a typed global average under a USLCI industry one', () => {
    const w = ws()
    putFactors(w, [{ itemId: 'steel', factor: factorOfPick('steel_hrc'), note: 'steel: dataset used' }])
    const r = setCitedFactor(w, { itemId: 'steel', value: '1.92', perUnit: 'kg', kind: 'secondary', geography: 'global', year: '2024', source: 'worldsteel Sustainability Indicators 2025' })
    expect([r.factor.rule, r.outrankedBy]).toEqual(['global', `${factorOfPick('steel_hrc').source.label} (an industry or regional average) comes first`])
    expect(evaluate(latest(w), 'part', { asOf: '2026-12-08' }).kg).toBe('0.77557436')
  })
})
