/**
 * A supplier's file read into figures. The expected values are written by hand from what each file prints; the made-up
 * files here test the rules only (they say SIMULATED), and count for nothing as customer evidence.
 */
import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { carbonUnit, epdReading, exact, readSupplierFile } from '@/lib/suppliers/figures'
import type { Row } from '@/lib/intake/pdf'

const rows = (...text: string[]): Row[] => text.map((t, i) => ({ page: 7, y: i, frags: [], text: t }))
const book = (cells: unknown[][]) => {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(cells), 'Footprint')
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}

describe('numbers and units as written', () => {
  it('keeps digits and refuses what is ambiguous', () => {
    expect(exact('1,234.50')?.toFixed()).toBe('1234.5')
    expect(exact('1,23')).toBeNull(); expect(exact('~3')).toBeNull(); expect(exact('')).toBeNull()
    expect(exact('8.28E-01')?.toFixed()).toBe('0.828')
  })
  it('reads the mass of CO2e and what it is per', () => {
    expect(carbonUnit('PCF (kg CO2e/kg)')).toMatchObject({ per: { unit: 'kg' } })
    expect(carbonUnit('g CO2e per piece')?.kg.toFixed()).toBe('0.001')
    expect(carbonUnit('t CO2e')?.kg.toFixed()).toBe('1000')
    expect(carbonUnit('CO2e')).toBeNull()
  })
})

describe('an EPD', () => {
  const v = { declared_unit: '1 kg', gwp_total_a1a3_kg: 4.96, gwp_fossil_a1a3_kg: 4.89, gwp_biogenic_a1a3_kg: 747, gwp_luluc_a1a3_kg: 77800 }
  const lost = rows('Global Warming Potential total (GWPtotal) kg CO2 eq 4.96E+00 0 4.31E03', 'Global Warming Potential fossil fuels (GWPfossil) kg CO2 eq 4.89E+00 0', 'Global Warming Potential biogenic (GWPbiogenic) kg CO2 eq 7.47E02 0', 'Global Warming Potential luluc (GWPluluc) kg CO2 eq 7.78E04 0')
  it('leaves out figures whose exponent lost its sign, and says so', () => {
    const r = epdReading(v, {}, lost)
    expect(r.figures.map((f) => f.value)).toEqual(['4.96', '4.89'])
    expect(r.questions.join(' ')).toContain('sign cannot be read')
  })
  it('offers nothing when even the total lost its sign', () => {
    const r = epdReading({ declared_unit: '1 kg', gwp_a1a3_kg: 828 }, {}, rows('GWP kg CO2 eq 8.28E02'))
    expect(r.figures).toEqual([])
  })
  it('takes none of two products\' results, and quotes both', () => {
    const r = epdReading({ declared_unit: '1 kg', gwp_a1a3_kg: 5.28 }, {}, rows('Global warming kg CO2 eq 4.66 0.11 0.51 5.28', 'Global warming kg CO2 eq 4.75 0.11 0.51 5.38'))
    expect(r.figures).toEqual([]); expect(r.questions[0]).toContain('5.28'); expect(r.questions[0]).toContain('5.38')
  })
  it('takes the declaration\'s own validity, not its rule\'s', () => {
    const r = epdReading({ declared_unit: '1 kg', valid_until: '2025-04-30' }, {}, rows('International. Valid through April 30, 2025.', 'EPD Valid January 24, 2023 through January 23, 2028'))
    expect([r.validFrom, r.validTo]).toEqual(['2023-01-24', '2028-01-23'])
  })
  it('asks when the declared unit is not read', () => {
    expect(epdReading({ gwp_a1a3_kg: 3 }, {}, rows('GWP kg CO2 eq 3')).figures).toEqual([])
  })
})

describe('a spreadsheet', () => {
  it('reads labels beside values', async () => {
    const r = await readSupplierFile(book([['SIMULATED test file'], ['Supplier', 'Example Metals'], ['Product', 'Bracket 12'], ['Declared unit', '1 piece'], ['Product carbon footprint (kg CO2e)', 1.75], ['System boundary', 'Cradle-to-gate'], ['Period start', '2025-01-01'], ['Period end', '2025-12-31'], ['Country', 'US'], ['Primary data share (%)', 40]]), 'a.xlsx')
    expect(r).toMatchObject({ kind: 'spreadsheet', product: 'Bracket 12', supplier: 'Example Metals', boundary: 'cradle-to-gate', periodStart: '2025-01-01', periodEnd: '2025-12-31', geography: 'US', primaryShare: '40' })
    expect(r.figures).toEqual([{ name: 'Product carbon footprint (kg CO2e)', value: '1.75', amount: '1', unit: 'piece', ref: 'Footprint, cell B5' }])
  })
  it('reads a line for each product, and turns grams into kilograms', async () => {
    const r = await readSupplierFile(book([['SIMULATED'], ['Product', 'Weight kg', 'PCF (g CO2e/piece)'], ['Bolt', 0.02, 55], ['Nut', 0.01, 21.5]]), 'b.xlsx')
    expect(r.figures.map((f) => [f.name, f.value, f.unit])).toEqual([['Bolt', '0.055', 'piece'], ['Nut', '0.0215', 'piece']])
    expect(r.questions).toEqual(['The file does not say which stages the figure covers.'])
  })
  it('asks when the unit of carbon, or what it is per, is not said', async () => {
    const a = await readSupplierFile(Buffer.from('Product,Carbon footprint\nBolt,3.2\n'), 'c.csv')
    expect(a.figures).toEqual([]); expect(a.questions[0]).toContain('kilograms, grams or tonnes')
    const b = await readSupplierFile(Buffer.from('Product,PCF kg CO2e\nBolt,3.2\n'), 'd.csv')
    expect(b.figures).toEqual([]); expect(b.questions[0]).toContain('what it is per')
  })
  it('does not take site totals, scopes or targets for a product footprint', async () => {
    const r = await readSupplierFile(book([['Scope 1 emissions (t CO2e)', 500], ['Carbon footprint reduction target (kg CO2e)', 10]]), 'e.xlsx')
    expect(r.figures).toEqual([])
  })
})

describe('a PACT file, and files that are none of these', () => {
  const fp = { id: 'd9be4477-e351-45b3-acd9-e1da05e6f633', specVersion: '3.0.0', status: 'Active', companyName: 'Example Metals', productNameCompany: 'Bracket 12', created: '2025-03-01T00:00:00Z',
    pcf: { declaredUnitOfMeasurement: 'kilogram', declaredUnitAmount: '2', pcfExcludingBiogenicUptake: '3.1000000000000000001', referencePeriodStart: '2024-01-01T00:00:00Z', referencePeriodEnd: '2025-01-01T00:00:00Z', geographyCountry: 'DE', primaryDataShare: '56.12' } }
  it('keeps every digit and the declared amount', async () => {
    const r = await readSupplierFile(Buffer.from(JSON.stringify(fp)), 'p.json')
    expect(r.figures[0]).toMatchObject({ value: '3.1000000000000000001', amount: '2', unit: 'kg' })
    expect(r).toMatchObject({ primaryShare: '56.12', geography: 'DE', periodStart: '2024-01-01' })
  })
  it('says a replaced footprint is replaced, and refuses a unit it cannot use', async () => {
    const r = await readSupplierFile(Buffer.from(JSON.stringify({ data: [{ ...fp, status: 'Deprecated' }, { ...fp, pcf: { ...fp.pcf, declaredUnitOfMeasurement: 'megabit second' } }] })), 'p.json')
    expect(r.figures).toHaveLength(1); expect(r.questions.join(' ')).toMatch(/Deprecated/); expect(r.questions.join(' ')).toMatch(/megabit second/)
  })
  it('keeps and explains a file it cannot read', async () => {
    for (const [b, n] of [['{"a":', 'x.json'], ['{"a":1}', 'x.json'], ['\x89PNG', 'x.png']] as const) {
      const r = await readSupplierFile(Buffer.from(b), n)
      expect(r.figures).toEqual([]); expect(r.questions).toHaveLength(1)
    }
  })
})
