// Rate-card pricing on published figures: the Green Button Alliance's example
// bill states each charge's unit cost, so a card with those prices must
// reproduce its charges; and BLS's ECEC burden on BLS's OEWS welder wage.
import { describe, expect, it } from 'vitest'
import { ECEC_MANUFACTURING_2026_06, loadedRate, priceUsage, type CardPart } from '@/lib/costing/rate-cards'
import { OEWS_MAY_2025 } from '@/lib/costs/rate-book'

// The example's unitCost values (hundred-thousandths of a dollar): 16288 per
// kWh of "Current Service"; 8530 and 3326 on the two fees, which their amounts
// show are fractions of the service charge (4.82116 / 56.51936 = 0.08530).
const GBA: CardPart[] = [
  { part_kind: 'energy', band: null, price: '0.16288', per_unit: 'kWh', note: 'Current Service' },
  { part_kind: 'fee', band: null, price: '0.0853', per_unit: 'fraction', note: 'Environmental Compliance Cost' },
  { part_kind: 'fee', band: null, price: '0.03326', per_unit: 'fraction', note: 'Municipal Franchise Fee' },
]

describe('a utility card priced against a month of use', () => {
  it("reproduces the Green Button example's service charge and compliance rider exactly, the franchise fee to the cent", () => {
    const lines = priceUsage(GBA, { energy: [{ band: null, quantity: 347 }] })
    expect(lines.map((l) => [l.charge_type, l.description, l.amount])).toEqual([
      ['energy', 'Current Service', '56.51936000'], // the file: 5651936 hundred-thousandths
      ['fee', 'Environmental Compliance Cost', '4.82110141'],
      ['fee', 'Municipal Franchise Fee', '1.87983391'], // the file's 187986: its unit cost is rounded
    ])
    // As billed (cents): 56.52, 4.82, 1.88, the example's own figures.
    expect(lines.map((l) => Number(l.amount).toFixed(2))).toEqual(['56.52', '4.82', '1.88'])
  })

  it('demand on the peak, a fixed charge per month, a tax on everything before it', () => {
    const parts: CardPart[] = [
      { part_kind: 'energy', band: 'on-peak', price: '0.1', per_unit: 'kWh' },
      { part_kind: 'energy', band: 'off-peak', price: '0.05', per_unit: 'kWh' },
      { part_kind: 'demand', band: null, price: '10', per_unit: 'kW' },
      { part_kind: 'fixed', band: null, price: '25', per_unit: 'month' },
      { part_kind: 'tax', band: null, price: '6', per_unit: '%' },
    ]
    const lines = priceUsage(parts, { energy: [{ band: 'on-peak', quantity: 100 }, { band: 'off-peak', quantity: 200 }], peak_kw: 5, months: 1 })
    expect(lines.map((l) => [l.charge_type, l.amount])).toEqual([
      ['energy', '10.00000000'],
      ['energy', '10.00000000'],
      ['demand', '50.00000000'],
      ['fixed', '25.00000000'],
      ['tax', '5.70000000'],
    ])
    expect(() => priceUsage(parts, { energy: [{ band: 'shoulder', quantity: 1 }] })).toThrow(/No energy price for band shoulder/)
  })
})

describe('loaded labour', () => {
  it("BLS's burden for manufacturing, June 2026: 48.62 on 32.50 of wages, 49.6% on top", () => {
    expect(ECEC_MANUFACTURING_2026_06.burden).toBe('0.49600000')
  })
  it('a welder at the OEWS May 2025 mean wage, loaded by it', () => {
    const r = loadedRate([
      { part_kind: 'wage', band: null, price: String(OEWS_MAY_2025['51-4121'].rate), per_unit: 'h' },
      { part_kind: 'burden', band: null, price: ECEC_MANUFACTURING_2026_06.burden, per_unit: 'fraction' },
    ])
    expect(r).toEqual({ wage: '27.29000000', burden: '0.49600000', loaded: '40.82584000' })
  })
})
