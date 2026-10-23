'use client'

// What several Books pages share (V2 Phase 8 screens): account and cost
// centre names for the routes that answer with ids, the years the books hold
// entries in, a year picker for the header, and a labelled date field.

import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { useBooksApi } from './use-books-api'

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
        return x ? `${x.account_number} ${x.account_name}` : id == null ? '–' : `account ${id}`
      },
      centre: (id: number | null | undefined) => {
        const x = id == null ? undefined : c.get(id)
        return x ? x.center_name : id == null ? '–' : `centre ${id}`
      },
    }
  }, [accounts.data, centres.data])
}

/** The calendar years the books hold entries in, latest first, and the one picked (the latest until another is). */
export function useBooksYears(extra: string[] = []) {
  const entries = useBooksApi<{ entries: Array<{ posting_date: string }> }>('/api/books/entries')
  const key = extra.join(',')
  const years = useMemo(
    () => [...new Set([...(entries.data?.entries ?? []).map((e) => e.posting_date.slice(0, 4)), ...key.split(',').filter(Boolean)])].sort().reverse(),
    [entries.data, key],
  )
  const [year, setYear] = useState<string | null>(null)
  useEffect(() => {
    if (!year && years.length) setYear(years[0])
  }, [years, year])
  return { entries, years, year, setYear }
}

export function YearSelect({ years, year, onChange, label = 'Year' }: { years: string[]; year: string | null; onChange: (y: string) => void; label?: string }) {
  const id = useId()
  if (!years.length) return null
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
export function BooksSection({ title, children, end }: { title: ReactNode; children: ReactNode; end?: ReactNode }) {
  return (
    <section style={{ marginTop: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <h2 className="ds-section-label" style={{ margin: 0 }}>
          {title}
        </h2>
        {end && <div style={{ marginLeft: 'auto' }}>{end}</div>}
      </div>
      {children}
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
