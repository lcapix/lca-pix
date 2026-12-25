'use client'

// What several Books pages share (V2 Phase 8 screens): account and cost
// centre names for the routes that answer with ids, the years the books hold
// entries in, a year picker for the header, and a labelled date field.

import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { fiscalYearOfDate, fiscalYearSpan } from '@/lib/books/fiscal-year'
import { useBooksApi } from './use-books-api'
import { usePeriod } from '@/components/lcapix/workspace/period'

type Account = { account_id: number; account_number: string; account_name: string }
type Centre = { cost_center_id: number; code: string; center_name: string }

export function useBooksNames() {
  const accounts = useBooksApi<{ accounts: Account[] }>('/api/books/accounts')
  const centres = useBooksApi<{ cost_centers: Centre[] }>('/api/books/cost-centers')
  return useMemo(() => {
    const a = new Map((accounts.data?.accounts ?? []).map((x) => [x.account_id, x]))
    const c = new Map((centres.data?.cost_centers ?? []).map((x) => [x.cost_center_id, x]))
    return {
      accounts: accounts.data?.accounts ?? [],
      account: (id: number | null | undefined) => {
        const x = id == null ? undefined : a.get(id)
        return x ? `${x.account_number} ${x.account_name}` : id == null ? 'not known' : 'an account not listed'
      },
      centre: (id: number | null | undefined) => {
        const x = id == null ? undefined : c.get(id)
        return x ? x.center_name : id == null ? 'not known' : 'a centre not listed'
      },
    }
  }, [accounts.data, centres.data])
}

/**
 * The calendar years the books' periods cover, latest first, and the one
 * picked (the latest until another is). From the periods, not the entries:
 * the entries list stops at its newest 500, which dropped older years.
 */
export function useBooksYears(extra: string[] = []) {
  const entries = useBooksApi<{ entries: Array<{ posting_date: string }> }>('/api/books/entries')
  const periods = useBooksApi<{ periods: Array<{ starts_on: string; ends_on: string }> }>('/api/books/periods')
  const key = extra.join(',')
  const years = useMemo(
    () =>
      [
        ...new Set([
          ...(periods.data?.periods ?? []).flatMap((p) => [p.starts_on.slice(0, 4), p.ends_on.slice(0, 4)]),
          ...key.split(',').filter(Boolean),
        ]),
      ]
        .sort()
        .reverse(),
    [periods.data, key],
  )
  // Opens on the year of the newest posting (a year opened ahead has nothing in it yet), else the latest year.
  const newest = useMemo(() => newestPosting(entries.data?.entries ?? []), [entries.data])
  const [year, setYear] = useState<string | null>(null)
  useEffect(() => {
    if (year || !years.length || (!entries.data && !entries.error)) return
    setYear(newest && years.includes(newest.slice(0, 4)) ? newest.slice(0, 4) : years[0])
  }, [years, year, newest, entries.data, entries.error])
  // PER-1: inside the workspace shell the year is the company's reporting year (the shell's bar picks it), never one of
  // this screen's own; the screen waits for it rather than open on another year first.
  const shell = usePeriod()
  if (shell) {
    const y = shell.period?.year != null ? String(shell.period.year) : null
    if (!shell.loaded) return { entries, years, year: null, setYear: () => {} }
    if (y) return { entries, years: years.includes(y) ? years : [y, ...years], year: y, setYear: () => {} }
  }
  return { entries, years, year, setYear }
}

/** The latest posting date among entries (the list is the newest 500, so the latest is in it). */
function newestPosting(entries: Array<{ posting_date: string }>): string | null {
  let out: string | null = null
  for (const e of entries) if (out === null || e.posting_date > out) out = e.posting_date
  return out
}

export function YearSelect({ years, year, onChange, label = 'Year' }: { years: string[]; year: string | null; onChange: (y: string) => void; label?: string }) {
  const id = useId()
  // PER-1: inside the workspace shell its bar is the one place a year is picked.
  const shell = usePeriod()
  if (!years.length || (shell?.period?.year != null)) return null
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <label htmlFor={id} className="ds-label" style={{ margin: 0 }}>
        {label}
      </label>
      <select id={id} className="ds-input" value={year ?? ''} onChange={(e) => onChange(e.target.value)}>
        {years.map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>
    </div>
  )
}

export function Field({ label, children, hint }: { label: string; children: (id: string) => ReactNode; hint?: ReactNode }) {
  const id = useId()
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 160 }}>
      <label htmlFor={id} className="ds-label" style={{ margin: 0 }}>
        {label}
      </label>
      {children(id)}
      {hint && <span style={{ fontSize: 12, color: 'var(--ds-text-3)' }}>{hint}</span>}
    </div>
  )
}

/** A row of fields and the button that acts on them. */
export function FormRow({ children }: { children: ReactNode }) {
  return <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12, marginTop: 8 }}>{children}</div>
}

/** A section of a Books page: its label as a heading, then what it holds. */
/** A section as V1's card: a head with its title (and anything at its end), the body under it; tables run edge to edge. */
export function BooksSection({ title, children, end }: { title: ReactNode; children: ReactNode; end?: ReactNode }) {
  return (
    <section className="ds-card ds-sec ds-bsec">
      <div className="ds-sec-head">
        <h2 className="ds-sec-title">{title}</h2>
        {end && <div style={{ marginLeft: 'auto' }}>{end}</div>}
      </div>
      <div className="ds-sec-body">{children}</div>
    </section>
  )
}

/** Plain words for a status ("in_service" -> "in service"). */
export const words = (s: string | null | undefined) => (s ? s.replace(/_/g, ' ') : '–')

/** A route's "facility 3", by the facility's name. */
export const withFacilityNames = (s: string, facilities: ReadonlyArray<{ facility_id: number; facility_name: string }> | undefined) =>
  s.replace(/facility (\d+)/g, (_, id) => facilities?.find((f) => f.facility_id === Number(id))?.facility_name ?? 'the facility')

/** A route's guidance names API calls and design notes for integrators; a page links to the screen instead. */
export const plain = (s: string) => s.replace(/\s*\((?:(?:GET|POST|PUT|PATCH|DELETE) |[A-Z_]+\.md\b)[^)]*\)/g, '')

/** The fiscal years the books have periods in, latest first, by the organisation's first month; and the one picked. */
export function useFiscalYears() {
  const periods = useBooksApi<{ periods: Array<{ starts_on: string }> }>('/api/books/periods')
  const entries = useBooksApi<{ entries: Array<{ posting_date: string }> }>('/api/books/entries')
  const settings = useBooksApi<{ settings: { fiscal_year_start_month: number } }>('/api/books/settings')
  const start = settings.data?.settings.fiscal_year_start_month ?? null
  const years = useMemo(() => {
    if (start === null) return []
    const named = new Set((periods.data?.periods ?? []).map((p) => fiscalYearOfDate(p.starts_on, start)))
    return [...named].sort((a, b) => b - a).map((y) => fiscalYearSpan(y, start))
  }, [periods.data, start])
  // Opens on the fiscal year of the newest posting, else the latest one. PER-1: inside the workspace shell, on the fiscal
  // year the reporting year ends in (the same year when the books' year starts in January); statements keep the books'
  // own fiscal years, so another can still be picked here.
  const newest = useMemo(() => newestPosting(entries.data?.entries ?? []), [entries.data])
  const shell = usePeriod()
  const [year, setYear] = useState<number | null>(null)
  useEffect(() => {
    if (year !== null || !years.length || start === null || (!entries.data && !entries.error) || (shell && !shell.loaded)) return
    const reporting = shell?.period?.year != null ? `${shell.period.year}-12-31` : null
    const fy = reporting ? fiscalYearOfDate(reporting, start) : newest ? fiscalYearOfDate(newest, start) : null
    setYear(fy !== null && years.some((y) => y.year === fy) ? fy : years[0].year)
  }, [years, year, newest, start, entries.data, entries.error, shell])
  return { periods, years, picked: years.find((y) => y.year === year) ?? null, setYear }
}

/** The books' own currency (org_settings), what a form takes when its currency is left empty. */
export function useBooksCurrency(): string {
  const settings = useBooksApi<{ settings: { currency: string } }>('/api/orgs/current/settings')
  return settings.data?.settings.currency?.trim().toUpperCase() || 'USD'
}
