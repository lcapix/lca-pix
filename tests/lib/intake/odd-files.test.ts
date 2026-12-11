/**
 * R6.14 item 5: the reader pieces the odd files needed, one by one (the journey, tests/journeys/odd-files.test.ts, drops
 * the files themselves). Dates written in words, total rows, months no bill covers, question codes under the 60
 * characters answers are stored by, and the two column rules ("Qty per unit", "Labor burden").
 */
import { describe, expect, it } from 'vitest'
import { codeFor, dayReader, missingMonths, TOTAL_ROW, type Line } from '@/lib/intake/read'
import { payrollRoles, proposeRoles } from '@/lib/intake/rules'
import { profile, toTable } from '@/lib/intake/table'

const bill = (row: number, service: string, start: string, end: string): Line => ({ ref: `log.csv row ${row}`, fields: { service_said: service, period_start: start, period_end: end, bill_date: end } })

describe('R6.14 item 5: odd-file reader pieces', () => {
  it('reads a date written in words, or with its year first, and never a day that does not exist', () => {
    const { day } = dayReader([])
    expect(['Jan 31, 2023', 'January 31 2023', 'Sept 1, 2023', '31 Jan 2023', '31-Jan-23', '1-Jul-2023', '2023/01/31', '2023.7.1', '2023-06-30T00:00:00.000'].map(day))
      .toEqual(['2023-01-31', '2023-01-31', '2023-09-01', '2023-01-31', '2023-01-31', '2023-07-01', '2023-01-31', '2023-07-01', '2023-06-30'])
    expect(['Feb 30, 2023', '31 Jun 2023', 'Foo 1, 2023', '2023/13/01', 'Total'].map(day)).toEqual([null, null, null, null, null])
    // Slashed dates still take their order from the column: 13/01/2023 says day first.
    expect(dayReader(['13/01/2023', '01/02/2023']).day('01/02/2023')).toBe('2023-02-01')
  })

  it('takes a naming cell that is only a total as a total row, never a line that starts with Total', () => {
    expect(['Total', 'TOTAL', 'Totals', 'Grand total', 'Total:', 'Subtotal', 'Annual total'].every((x) => TOTAL_ROW.test(x))).toBe(true)
    expect(['Total yearly electricity consumption (kWh)', 'Total station rental', 'Totally new', 'Electricity'].some((x) => TOTAL_ROW.test(x))).toBe(false)
  })

  it('names the months no bill covers, within a service, and nothing a longer bill covers', () => {
    const months = ['01', '02', '03', '04', '05', '07', '08'].map((m, i) => bill(i + 4, 'Electricity', `2023-${m}-01`, new Date(Date.UTC(2023, Number(m), 0)).toISOString().slice(0, 10)))
    const gas = ['01', '02', '03'].map((m, i) => bill(i + 20, 'Natural gas', `2023-${m}-01`, new Date(Date.UTC(2023, Number(m), 0)).toISOString().slice(0, 10)))
    expect(missingMonths([...months, ...gas])).toEqual([{ service: 'electricity', meter: '', months: ['2023-06'], from: '2023-06-01', to: '2023-06-30', refs: ['log.csv row 8', 'log.csv row 9'] }])
    // A quarter's bill beside monthly ones covers its months; a few days between periods are not a gap.
    expect(missingMonths([bill(1, 'Water', '2023-01-01', '2023-03-31'), bill(2, 'Water', '2023-02-01', '2023-02-28'), bill(3, 'Water', '2023-04-01', '2023-04-30'), bill(4, 'Water', '2023-05-03', '2023-06-01')])).toEqual([])
    // Bill dates only, a bill a month: the month with none between two that have one.
    const dated = ['2023-01-15', '2023-02-15', '2023-03-15', '2023-05-15', '2023-06-15'].map((d, i): Line => ({ ref: `r${i}`, fields: { bill_date: d } }))
    expect(missingMonths(dated).map((g) => [g.service, g.months])).toEqual([['', ['2023-04']]])
    // A year's total (an ITAC record) is not a monthly log.
    expect(missingMonths([{ ref: 'a', fields: { year: '2023', period_start: '2023-01-01', period_end: '2023-12-31' } }, { ref: 'b', fields: { year: '2025', period_start: '2025-01-01', period_end: '2025-12-31' } }])).toEqual([])
  })

  it('keeps a question code within 60 characters, the same for the same name and apart for two names', () => {
    expect(codeFor('basis', 'UMC-3 Haas UMC-750 5-axis machining centre')).toBe('basis:UMC-3 Haas UMC-750 5-axis machining centre')
    const a = codeFor('hours_share', 'Okuma Genos M560-V vertical machining centre with 4th axis, line 2')
    const b = codeFor('hours_share', 'Okuma Genos M560-V vertical machining centre with 4th axis, line 3')
    expect([a.length <= 60, b.length <= 60, a === b, a === codeFor('hours_share', 'Okuma Genos M560-V vertical machining centre with 4th axis, line 2')]).toEqual([true, true, false, true])
  })

  it('reads "Qty per unit" as the quantity when no other column is, and "Labor burden" as the employer\'s costs', () => {
    const t = toTable(Buffer.from('Component,Finished good,Consumed at,Qty per unit,UOM\nAluminium frame stock,P1,Machining,0.3,kg\nCorrugated box,P1,Assembly,0.12,kg\n'), 'parts.csv')
    expect(proposeRoles(t, profile(t), 'bom')['Qty per unit'].value).toBe('quantity')
    const two = toTable(Buffer.from('Part #,Qty,Qty per rover\nA-1,2,4\nB-2,1,4\n'), 'parts.csv')
    expect(proposeRoles(two, profile(two), 'bom')['Qty per rover'].value).toBe('group_multiplier')
    expect(payrollRoles(['Cost center', 'Gross pay', 'Labor burden'])['Labor burden'].value).toBe('benefits')
  })
})
