/**
 * The painted steel bracket (03b section B), every input with its source.
 * Quantities are the V1 bracket study's (illustrative; its fixture left with V1, doc 18,
 * corrected in 03b: cure electricity once, steel on the operation that cuts it);
 * prices, rates and factors are cited.
 */
import type { Item, Model, Source } from '@/lib/model/types'

import { BRACKET_ITEMS, study, STEEL_PRICE } from '@/lib/workspace/library'
export { BRACKET_ITEMS, STEEL_PRICE }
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
