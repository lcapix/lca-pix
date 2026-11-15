/**
 * The painted steel bracket (03b section B), every input with its source.
 * Quantities are the bracket study's (illustrative, tests/fixtures/bracket-study.ts,
 * corrected in 03b: cure electricity once, steel on the operation that cuts it);
 * prices, rates and factors are cited.
 */
import type { Item, Model, Source } from '@/lib/model/types'

const study = (what: string): Source => ({ label: `bracket study quantity, ${what} (illustrative)`, kind: 'typed' })
const bls = (soc: string, title: string): Source => ({ label: `BLS OEWS May 2025, ${soc} ${title}, mean hourly wage`, kind: 'published', year: 2025 })

export const STEEL_PRICE = '1.27872297' // 1,637,002 / 1,280,185 ($1,000s per tonne, so $ per kg), 8 places

export const BRACKET_ITEMS: Record<string, Item> = {
  steel: {
    id: 'steel', name: 'Steel sheet, 2 mm cold-rolled', category: 'material',
    prices: [{ value: STEEL_PRICE, perUnit: 'kg', source: { label: 'U.S. Census Bureau FT-900A supplement, imports of cold-rolled sheet, Dec 2025: $1,637,002k / 1,280,185 t', kind: 'published', year: 2025 } }],
    factors: [{ value: '1.92', perUnit: 'kg', rule: 'global', source: { label: 'worldsteel Sustainability Indicators 2025, global average', kind: 'published', year: 2024 } }],
  },
  powder: {
    id: 'powder', name: 'Polyester powder coating', category: 'material',
    prices: [{ value: '22.13', perUnit: 'kg', source: { label: 'Prismatic Powders product page, $10.04/lb (retail, weak)', kind: 'published', year: 2026 } }],
    factors: [{ value: '4.90', perUnit: 'kg', rule: 'supplier', source: { label: 'Sherwin-Williams EPD11149, POWDURA 3000 polyester, A1-A3', kind: 'published', year: 2025 } }],
  },
  argon: {
    id: 'argon', name: 'Argon', category: 'consumable',
    prices: [{ value: '1.50', perUnit: 'kg', source: { label: 'typed in the stored study ($0.03 for 0.02 kg); no public price found', kind: 'typed' } }],
    factors: [{ value: '1.25', perUnit: 'kg', rule: 'industry', source: { label: 'BAFA (Germany) CO2 factors v3.4, argon', kind: 'published' } }],
  },
  electricity: {
    id: 'electricity', name: 'Electricity', category: 'energy',
    prices: [{ value: '0.0862', perUnit: 'kWh', source: { label: 'EIA Electric Power Monthly, industrial average', kind: 'published', year: 2025 } }],
    factors: [{ value: '0.350', perUnit: 'kWh', rule: 'global', source: { label: 'EPA eGRID 2023, US average (the site grid replaces it once the product has a site)', kind: 'published', year: 2023 } }],
  },
  welder: { id: 'welder', name: 'Labour, welders and cutters', category: 'labour', prices: [{ value: '27.29', perUnit: 'h', source: bls('51-4121', 'welders, cutters, solderers and brazers') }], factors: [] },
  machinist: { id: 'machinist', name: 'Labour, machinists', category: 'labour', prices: [{ value: '28.52', perUnit: 'h', source: bls('51-4041', 'machinists') }], factors: [] },
  production: { id: 'production', name: 'Labour, production occupations', category: 'labour', prices: [{ value: '24.81', perUnit: 'h', source: bls('51-0000', 'production occupations') }], factors: [] },
  tape: {
    id: 'tape', name: 'Carton sealing tape, 2 in x 110 yd', category: 'packaging', prices: [],
    factors: [{ value: '0.004124', perUnit: 'm', rule: 'industry', source: { label: 'ACC / Franklin Associates 2021, polypropylene resin 1.548 kg/kg x Uline S-423 roll 0.268 kg per 100.6 m', kind: 'published', year: 2021 } }],
  },
  bracket: { id: 'bracket', name: 'Painted steel bracket', category: 'made', recipeId: 'bracket-v1', prices: [], factors: [] },
}

export function bracketModel(): Model {
  return {
    items: structuredClone(BRACKET_ITEMS),
    recipes: {
      'bracket-v1': {
        id: 'bracket-v1', itemId: 'bracket', version: '1', validFrom: '2026-11-01', baseQuantity: '1', unallocated: [],
        operations: [
          { id: 'op10', seq: 10, name: 'Cut blank', group: 'Fabrication line', workCentre: 'Shear', outputs: 'blank 0.68 kg to welding; offcut scrap 0.12 kg (yield 85%)', inputs: [
            { id: 'i-steel', itemId: 'steel', label: 'Steel sheet 2 mm', kind: 'component', quantity: '0.80', unit: 'kg', source: study('blank mass') },
            { id: 'i-e10', itemId: 'electricity', label: 'Electricity (shear, deburr)', kind: 'driver', quantity: '0.0513', unit: 'kWh', source: study('shear and deburr energy') },
            { id: 'i-shear', itemId: 'welder', label: 'Labour, shear', kind: 'driver', quantity: '0.0033', unit: 'h', source: study('shear time') },
            { id: 'i-deburr', itemId: 'machinist', label: 'Labour, deburr', kind: 'driver', quantity: '0.0022', unit: 'h', source: study('deburr time') },
          ] },
          { id: 'op20', seq: 20, name: 'Weld tab', group: 'Fabrication line', workCentre: 'Welder', inputs: [
            { id: 'i-weld', itemId: 'welder', label: 'Labour, weld', kind: 'driver', quantity: '0.015', unit: 'h', source: study('weld time') },
            { id: 'i-e20', itemId: 'electricity', label: 'Electricity (welder)', kind: 'driver', quantity: '0.12', unit: 'kWh', source: study('weld energy') },
            { id: 'i-argon', itemId: 'argon', label: 'Argon', kind: 'component', quantity: '0.02', unit: 'kg', source: study('shielding gas') },
            { id: 'i-tab', itemId: 'steel', label: 'Tab (steel)', kind: 'component', quantity: null, unit: 'kg', source: study('tab: no mass recorded') },
          ] },
          { id: 'op30', seq: 30, name: 'Powder coat and cure', group: 'Coating line', workCentre: 'Oven', remark: 'oven time not recorded', inputs: [
            { id: 'i-powder', itemId: 'powder', label: 'Powder coating', kind: 'component', quantity: '0.03', unit: 'kg', source: study('powder per bracket') },
            { id: 'i-e30', itemId: 'electricity', label: 'Electricity (oven, share of a batch)', kind: 'driver', quantity: '0.40', unit: 'kWh', source: study('cure energy, counted once') },
            { id: 'i-spray', itemId: 'production', label: 'Labour, spray', kind: 'driver', quantity: '0.0042', unit: 'h', source: study('spray time') },
          ] },
          { id: 'op40', seq: 40, name: 'Pack and ship', group: 'Dispatch', workCentre: 'Dispatch bench', inputs: [
            { id: 'i-pack', itemId: 'production', label: 'Labour, pack', kind: 'driver', quantity: '0.0042', unit: 'h', source: study('pack time') },
            { id: 'i-tape', itemId: 'tape', label: 'Packaging tape', kind: 'component', quantity: null, unit: 'm', source: study('tape: metres per box not measured') },
          ] },
        ],
      },
    },
  }
}
