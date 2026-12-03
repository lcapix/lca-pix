/**
 * TR-9 and the pack's trace words (Stage 6), on the NYCHA bill log's own figures (corpus/bills, 2024): every scope 3
 * category is listed, counted or left out with a reason, never "nothing"; file rows read back as the log numbers them.
 */
import { describe, expect, it } from 'vitest'
import { scope3Rows, scope3Summary, SCOPE3_CATEGORIES } from '@/lib/reports/scope3'
import { rowsInWords } from '@/lib/reports/trace'

const NYCHA = {
  period: '2024',
  category1: { kg: '0', fromItemsKg: '0', spendKg: '0', receivedKg: '0' },
  category5Kg: '0',
  purchaseBills: 0,
  wasteManifests: 0,
  energy: [{ what: 'electricity from the grid', quantity: '1580896.411765', unit: 'kWh' }],
  uncounted: [],
}

describe('scope 3 by category (TR-9)', () => {
  it('lists all 15 categories of the Scope 3 Standard, in order, each with a reason when left out', () => {
    const rows = scope3Rows(NYCHA)
    expect(rows.map((r) => r.n)).toEqual(SCOPE3_CATEGORIES.map((c) => c.n))
    expect(rows.every((r) => !r.counted && r.t === null && /^not counted: /.test(r.said))).toBe(true)
    expect(rows.some((r) => /nothing/i.test(r.said))).toBe(false)
    // Category 3 names the energy the records hold, so a reader sees what its upstream would be counted from.
    expect(rows[2].said).toBe('not counted: the energy bought is in the records (1,580,896.412 kWh electricity from the grid), but LCAPIX holds no factors yet for producing and delivering it (extraction, refining, grid losses)')
    expect(rows[0].said).toBe('not counted: no purchase bills or invoices for 2024 in the records; drop them on Records to count them')
    expect(scope3Summary(rows)).toEqual({ t: null, kg: null, counted: 0, leftOut: 15, said: 'not counted: all 15 categories left out, each with its reason' })
  })
})

describe("the rows a figure came from, in words", () => {
  it('runs of a file\'s rows are joined; a line with no row is counted as entered', () => {
    const d = (row: number) => `energy, column "kwh" (nycha-electric-bills-holmes-towers-2024.csv row ${row})`
    expect(rowsInWords([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map(d))).toBe('nycha-electric-bills-holmes-towers-2024.csv rows 2 to 13')
    expect(rowsInWords([d(2), d(3), d(7), null])).toBe('nycha-electric-bills-holmes-towers-2024.csv rows 2, 3, 7; 1 line entered on screen')
  })
})
