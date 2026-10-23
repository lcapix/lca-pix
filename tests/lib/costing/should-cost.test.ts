// The should-cost sheet (lib/costing/should-cost.ts) on WV0661's real record
// (DOE ITAC, FY2024: 5,200 units, 466,871 kWh, 3,845 MMBtu, 2,080 production
// hours, $101,150 of energy) priced at EIA's 2025 US industrial averages
// (electricity 8.62 cents/kWh; natural gas $5.23/Mcf at 1,036 Btu/ft3):
// what its energy should cost per unit against what it paid.
import { describe, expect, it } from 'vitest'
import { priceSheet, type SheetLine } from '@/lib/costing/should-cost'
import { ELECTRICITY_INDUSTRIAL, NATURAL_GAS_BTU_PER_FT3, NATURAL_GAS_INDUSTRIAL } from '@/lib/costs/rate-book'
import { money, toDb } from '@/lib/exact-money'
import { WV0661 } from '../../fixtures/wv0661'

const per = (v: number) => toDb(money(v)!.div(WV0661.plant.productionLevel.value!), 8)!
const usage = (code: string) => WV0661.streams.find((s) => s.code === code)!.usage!
// $ per Mcf over MMBtu per Mcf (1,036 Btu/ft3 x 1,000 ft3).
const gasPerMMBtu = toDb(money(String(NATURAL_GAS_INDUSTRIAL.rate))!.div(money(NATURAL_GAS_BTU_PER_FT3.value)!.div(1000)), 8)!

const energy: SheetLine[] = [
  { section: 'energy', name: 'Electricity', quantity: per(usage('EC')), unit: 'kWh', price: String(ELECTRICITY_INDUSTRIAL.rate), source: ELECTRICITY_INDUSTRIAL.source },
  { section: 'energy', name: 'Natural gas', quantity: per(usage('E2')), unit: 'MMBtu', price: gasPerMMBtu, source: `${NATURAL_GAS_INDUSTRIAL.source}; ${NATURAL_GAS_BTU_PER_FT3.source}` },
]

describe("WV0661's energy at market rates", () => {
  const sheet = priceSheet({ name: 'WV0661 energy per unit', unit: '1 unit (ITAC does not say what a unit is)', lines: energy, quantity: String(WV0661.plant.productionLevel.value) })

  it('89.78288462 kWh x $0.0862 + 0.73942308 MMBtu x $5.04826255: $11.47208649 a unit', () => {
    expect(sheet.lines.map((l) => [l.quantity, l.price, l.amount])).toEqual([
      ['89.78288462', '0.0862', '7.73928465'],
      ['0.73942308', '5.04826255', '3.73280184'],
    ])
    expect(sheet.cost).toBe('11.47208649')
    expect(sheet.batch).toEqual({ quantity: '5200', cost: '59654.85', price: '59654.85' })
  })

  it('against what it paid, $19.45192308 a unit: 1.70 times the US industrial average', () => {
    const paid = money(101150)!.div(WV0661.plant.productionLevel.value!)
    expect(toDb(paid, 8)).toBe('19.45192308')
    expect(paid.div(money(sheet.cost)!).toDecimalPlaces(4).toString()).toBe('1.6956')
  })

  it('no carbon factor on the lines: both uncounted, never zero', () => {
    expect(sheet.kg_co2e).toEqual({ counted: '0.000000', uncounted_lines: ['Electricity', 'Natural gas'] })
  })

  it("production's activity rate already holds its energy: beside the energy lines, the sheet warns", () => {
    const withMachine = priceSheet({
      name: 'WV0661 per unit', unit: '1 unit',
      lines: [...energy, { section: 'machine', name: 'Production', quantity: per(WV0661.plant.productionHours.value!), unit: 'h', price: '27.03059135', source: 'allocation run: production pool over 2,080 h', includes_energy: true }],
    })
    expect(withMachine.lines[2].amount).toBe('10.81223654')
    expect(withMachine.warnings).toEqual(["A machine rate here comes from a centre whose pool holds energy: the energy lines may count it twice."])
  })
})

describe('the sheet refuses', () => {
  it('a price without a source, a fraction over one, more scrap than material', () => {
    expect(() => priceSheet({ name: 'x', unit: '1', lines: [{ ...energy[0], source: ' ' }] })).toThrow(/needs its source/)
    expect(() => priceSheet({ name: 'x', unit: '1', lines: energy, margin: { fraction: '1.5', source: 'probe' } })).toThrow(/a fraction from 0 to 1/)
    expect(() => priceSheet({ name: 'x', unit: '1', lines: [{ section: 'materials', name: 'm', quantity: '1', unit: 'kg', price: '1', source: 's', scrap_quantity: '2', scrap_price: '0' }] })).toThrow(/more scrap/)
  })
})
