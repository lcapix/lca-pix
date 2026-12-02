'use client'

// PER-1: one reporting period, a calendar year, chosen in one place and used by every screen. The shell holds it (from
// GET /api/w) and shows the bar. Site, Plan, Forecast and Reports get it from the server (ws.site.year); the Books screens
// inside the shell (Carbon, Readiness, Forecast by month, Checks) read it from here instead of picking their own, and
// Statements open on the fiscal year it ends in. Outside the shell (no provider) they keep their own year picker.
// Products are priced as of a day (today, or asOf), not a year.

import { createContext, useContext, useEffect, useId, useState } from 'react'
import { Button } from '@/components/lcapix/ds'

export interface Period {
  /** The year the person picked; null until they pick one. */
  chosen: number | null
  /** The year every screen shows: chosen, else the year the bills cover, else the latest year with records. */
  year: number | null
  /** The years the records cover, latest first. */
  years: number[]
}

/** Inside the shell: loaded false until GET /api/w answers (the screens wait rather than open on another year). */
export const PeriodContext = createContext<{ loaded: boolean; period: Period | null } | null>(null)
export const usePeriod = () => useContext(PeriodContext)

/** The bar: the year shown, and a picker whose change is saved only by its button (Enter never saves). */
export function PeriodBar({ period, onSave }: { period: Period | null; onSave: (year: number | null) => Promise<void> }) {
  const id = useId()
  const [pick, setPick] = useState<string>('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => setPick(period?.year != null ? String(period.year) : ''), [period?.year])
  if (!period || period.year == null) return null
  const changed = pick !== String(period.year)
  const save = async (y: number | null) => {
    setBusy(true)
    setError(null)
    try { await onSave(y) } catch (e: any) { setError(e.message); setBusy(false) }
  }
  return (
    <div role="region" aria-label="Reporting period" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '8px 0 12px', fontSize: 13, color: 'var(--ds-text-2)' }}>
      <label htmlFor={id} className="ds-label" style={{ margin: 0 }}>Reporting year</label>
      <select id={id} className="ds-input" style={{ width: 'auto' }} value={pick} onChange={(e) => setPick(e.target.value)}>
        {period.years.map((y) => <option key={y} value={String(y)}>{y}</option>)}
      </select>
      {changed
        ? <Button size="small" busy={busy} onClick={() => save(Number(pick))}>Use {pick}</Button>
        : <span>{period.chosen == null ? 'the year the bills cover' : 'the year you chose'}</span>}
      {!changed && period.chosen != null
        ? <Button size="small" busy={busy} onClick={() => save(null)}>Go back to the year the bills cover</Button>
        : null}
      {error ? <span role="alert" style={{ color: 'var(--ds-danger, #b42318)' }}>{error}</span> : null}
    </div>
  )
}
