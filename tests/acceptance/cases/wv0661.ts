/**
 * WV0661's unit (03b section A, P1): one operation drawing the site's FY2024
 * energy, per unit of 5,200 a year. Every quantity and amount is an ITAC cell
 * (tests/fixtures/wv0661/itac.json); prices are what was paid (amount /
 * quantity); factors are EPA's, as in the Books factor table.
 */
import Decimal from 'decimal.js'
import { UNIT_PLACES } from '@/lib/exact-money'
import type { Model, Source } from '@/lib/model/types'
import { WV0661 } from '@/tests/fixtures/wv0661'

const D = Decimal.clone({ precision: 40 })
const stream = (code: string) => {
  const s = WV0661.streams.find((x) => x.code === code)
  if (!s) throw new Error(`no ${code} stream in the WV0661 fixture`)
  return s
}
const itac = (what: string): Source => ({ label: `DOE ITAC WV0661 FY2024, ${what}`, kind: 'record', year: 2024 })
/** Price paid: the stream's amount over its quantity, to the 8 places every rate keeps (lib/exact-money UNIT_PLACES, numeric(21,8)). */
const paid = (code: string) => {
  const s = stream(code)
  return new D(s.costCents!).div(100).div(new D(s.usage!)).toDecimalPlaces(UNIT_PLACES).toFixed()
}

export function wv0661Model(): Model {
  const ec = stream('EC'), ed = stream('ED'), e2 = stream('E2'), fee = stream('EF')
  return {
    items: {
      electricity: {
        id: 'electricity', name: 'Electricity', category: 'energy',
        prices: [{ value: paid('EC'), perUnit: 'kWh', source: itac(`electricity paid ($${ec.costCents! / 100} / ${ec.usage} kWh)`) }],
        factors: [{ value: '0.415467', perUnit: 'kWh', rule: 'global', source: { label: 'EPA eGRID2023, RFC West, AR6', kind: 'published', year: 2023 } }],
      },
      demand: {
        id: 'demand', name: 'Electricity demand', category: 'charge',
        prices: [{ value: paid('ED'), perUnit: 'kW-month', source: itac(`demand paid ($${ed.costCents! / 100} / ${ed.usage} kW-months)`) }], factors: [],
      },
      fees: {
        id: 'fees', name: 'Electricity fees', category: 'charge',
        prices: [{ value: new D(fee.costCents!).div(100).toFixed(), perUnit: 'year', source: itac('electricity fees for the year') }], factors: [],
      },
      gas: {
        id: 'gas', name: 'Natural gas', category: 'energy',
        prices: [{ value: paid('E2'), perUnit: 'MMBtu', source: itac(`natural gas paid ($${e2.costCents! / 100} / ${e2.usage} MMBtu)`) }],
        factors: [{ value: '53.1143', perUnit: 'MMBtu', rule: 'global', source: { label: 'EPA GHG Emission Factors Hub, Jan 2025, natural gas, AR6', kind: 'published', year: 2025 } }],
      },
      unit: { id: 'unit', name: 'WV0661 unit (ITAC does not say what a unit is)', category: 'made', recipeId: 'unit-fy2024', prices: [], factors: [] },
    },
    recipes: {
      'unit-fy2024': {
        id: 'unit-fy2024', itemId: 'unit', version: 'FY2024', validFrom: '2024-01-01', validTo: '2024-12-31',
        // 5,200 units a year (ASSESS!L22871): every quantity below is for the year, so per unit is quantity / 5,200.
        baseQuantity: String(WV0661.plant.productionLevel.value), unallocated: [],
        operations: [{ id: 'plating', seq: 10, name: 'Plating (whole site energy, FY2024 records)', group: 'Site', inputs: [
          { id: 'i-ec', itemId: 'electricity', label: 'Electricity', kind: 'driver', quantity: String(ec.usage), unit: 'kWh', source: itac('electricity used') },
          { id: 'i-ed', itemId: 'demand', label: 'Electricity demand', kind: 'driver', quantity: String(ed.usage), unit: 'kW-month', source: itac('demand billed') },
          { id: 'i-fee', itemId: 'fees', label: 'Electricity fees', kind: 'driver', quantity: '1', unit: 'year', source: itac('one year of fees') },
          { id: 'i-e2', itemId: 'gas', label: 'Natural gas', kind: 'driver', quantity: String(e2.usage), unit: 'MMBtu', source: itac('natural gas used') },
        ] }],
      },
    },
  }
}
