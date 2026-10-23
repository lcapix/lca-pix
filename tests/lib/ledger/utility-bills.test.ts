// The Green Button reader and the service-day split, on the Green Button
// Alliance's own example bill (tests/fixtures/standards).
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { chargeTypeOfItemKind, defaultAccountNumber, espiCost, parseUsageSummary, serviceDaySplit } from '@/lib/ledger/utility-bills'

const GB = readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'standards', 'green-button-usage-summary-example.xml'), 'utf8')

describe('Green Button UsageSummary (the GBA example bill)', () => {
  it('reads the period, the total, the consumption and the charges by type', () => {
    const b = parseUsageSummary(GB)
    expect(b).toMatchObject({ service_start: '2024-11-09', service_end: '2024-12-10', service_days: 32, currency: 'USD', total: '68.27', consumption: { value: 347, unit: 'kWh' } })
    expect(b.lines).toEqual([
      { note: 'Current Service', item_kind: 1, charge_type: 'energy', amount: '56.52', unit_cost: '0.16288' },
      { note: 'Environmental Compliance Cost', item_kind: 4, charge_type: 'fee', amount: '4.82', unit_cost: '0.08530' },
      { note: 'Municipal Franchise Fee', item_kind: 4, charge_type: 'fee', amount: '1.88', unit_cost: '0.03326' },
      { note: 'Sales Tax', item_kind: 5, charge_type: 'tax', amount: '5.05', unit_cost: '0.08000' },
    ])
    // The previous balance and the payment against it belong to the earlier period.
    expect(b.left_out).toEqual([
      { note: 'Previous Bill Amount', item_kind: 3, amount: '72.51' },
      { note: 'Payment Received On 12/04/24     Thank You!', item_kind: 9, amount: '72.51' },
    ])
  })

  it('refuses a bill whose charges do not add up to its total', () => {
    expect(() => parseUsageSummary(GB.replace('<amount>505000</amount>', '<amount>505001</amount>').replace('<amount>187986</amount>', '<amount>188986</amount>'))).toThrow(
      /lines come to 68.28, not its total 68.27/,
    )
  })

  it('ESPI costs are hundred-thousandths, rounded half up to the bill digits', () => {
    expect(espiCost('5651936').toFixed(2)).toBe('56.52')
    expect(espiCost('187986').toFixed(2)).toBe('1.88')
    expect(espiCost('482116').toFixed(2)).toBe('4.82')
  })

  it('item kinds: fees are charges, credits are negative, payments and information are not charges', () => {
    expect([1, 2, 3, 4, 5, 6, 9, 10].map(chargeTypeOfItemKind)).toEqual(['energy', 'energy', 'energy', 'fee', 'tax', 'credit', null, null])
  })
})

describe('service-day split (RIGOUR.md 3)', () => {
  it('the example bill, 22 days in November and 10 in December, adds back to $68.27', () => {
    const split = serviceDaySplit('68.27', '2024-11-09', '2024-12-10')
    expect(split).toEqual([
      { month: '2024-11', days: 22, amount: '46.94' },
      { month: '2024-12', days: 10, amount: '21.33' },
    ])
  })
  it('a period inside one month is one part', () => {
    expect(serviceDaySplit('10.00', '2024-02-01', '2024-02-29')).toEqual([{ month: '2024-02', days: 29, amount: '10.00' }])
  })
})

describe('default accounts by meter and charge', () => {
  it('electricity splits energy, demand and the rest; gas, water and waste have one each; others name theirs', () => {
    expect(['energy', 'demand', 'fixed', 'tax'].map((c) => defaultAccountNumber('electricity', c as any))).toEqual(['5200', '5210', '5220', '5220'])
    expect(defaultAccountNumber('naturalGas', 'fixed')).toBe('5300')
    expect(defaultAccountNumber('sewerage', 'energy')).toBe('5400')
    expect(defaultAccountNumber('refuse', 'fee')).toBe('5500')
    expect(defaultAccountNumber('steam', 'energy')).toBeNull()
  })
})
