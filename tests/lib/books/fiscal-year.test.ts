/**
 * Statements read by fiscal year (pilot fix, 2026-11-03). A plant whose year
 * starts in July reads fiscal 2024 as 1 July 2024 to 30 June 2025, the span
 * openFiscalYear opens and the year close names 2024, not calendar 2024.
 */
import { describe, expect, it } from 'vitest'
import { fiscalYearMonths } from '@/lib/ledger/books'
import { fiscalYearOfDate, fiscalYearSpan } from '@/lib/books/fiscal-year'

describe('a fiscal year', () => {
  it('starting in January is the calendar year', () => {
    expect(fiscalYearSpan(2024, 1)).toEqual({ year: 2024, from: '2024-01-01', to: '2024-12-31', label: '2024' })
  })

  it('starting in July runs to the end of June, and a leap February is no matter', () => {
    expect(fiscalYearSpan(2024, 7)).toEqual({ year: 2024, from: '2024-07-01', to: '2025-06-30', label: 'FY 2024 (Jul 2024 to Jun 2025)' })
    expect(fiscalYearSpan(2023, 3)).toMatchObject({ from: '2023-03-01', to: '2024-02-29' })
  })

  it('is the same span the books open as its twelve periods', () => {
    for (const start of [1, 4, 7, 10]) {
      const months = fiscalYearMonths(2024, start)
      const span = fiscalYearSpan(2024, start)
      expect([span.from, span.to]).toEqual([months[0].starts_on, months[11].ends_on])
      for (const m of months) expect(fiscalYearOfDate(m.starts_on, start)).toBe(2024)
    }
  })
})
