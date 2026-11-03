// A fiscal year's span (V2 pilot fix, 2026-11-03). A year is named by the
// calendar year it starts in, as the year close and openFiscalYear name it:
// with July as the first month, fiscal year 2024 runs 1 July 2024 to 30 June
// 2025. Statements are read by fiscal year, not by calendar year.

export interface FiscalYear {
  /** Named by the calendar year it starts in, as the year close names it. */
  year: number
  from: string
  to: string
  label: string
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()

/** A fiscal year's first and last day, for a year starting in `startMonth` (1 to 12). */
export function fiscalYearSpan(year: number, startMonth: number): FiscalYear {
  const endMonth = startMonth === 1 ? 12 : startMonth - 1
  const endYear = startMonth === 1 ? year : year + 1
  return {
    year,
    from: iso(year, startMonth, 1),
    to: iso(endYear, endMonth, lastDay(endYear, endMonth)),
    label: startMonth === 1 ? String(year) : `FY ${year} (${MONTHS[startMonth - 1]} ${year} to ${MONTHS[endMonth - 1]} ${endYear})`,
  }
}

/** The fiscal year that holds `date` (YYYY-MM-DD), for a year starting in `startMonth`. */
export function fiscalYearOfDate(date: string, startMonth: number): number {
  const y = Number(date.slice(0, 4))
  return Number(date.slice(5, 7)) >= startMonth ? y : y - 1
}
