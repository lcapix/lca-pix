'use client'

// The redesign's screens (finish plan M1 to M7): the shell with its sidebar (Site, Products, Plan, Forecast, Records,
// Reports, then Library), the calls to /api/w, and the small pieces every screen uses: the question with its
// answer, a number with its trace, a quantity field where Enter never saves. Minimal, model-first; Kavish restyles.

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { createContext, useCallback, useEffect, useState, type ReactNode } from 'react'
import { AuthGuard } from '@/components/auth-guard'
import { apiRequest } from '@/lib/api-client'
import { PixelMark } from '@/components/lcapix/shell/shell-icons'
import { PlaceTabs } from './places'
import { PeriodBar, PeriodContext, type Period } from './period'
import { SiteFirst, type SiteFacility } from './site-first'

// Calls go through the app's client: it sends the sign-in and, on a 401, ends the session and goes to the sign-in page.
async function read(res: Response) {
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body?.error || `${res.status}`)
  return body
}
// INT-1: a change saved anywhere is announced, so what sums the workspace up (the sidebar's count of files that wait
// on the person, Records' month-by-month view) loads again instead of showing the state from before the change.
const CHANGED = 'lcapix-ws-changed'
export const changed = <T,>(body: T) => { if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGED)); return body }
export function useWsChanged(reload: () => void) {
  useEffect(() => { window.addEventListener(CHANGED, reload); return () => window.removeEventListener(CHANGED, reload) }, [reload])
}
export const ws = {
  get: (path: string) => apiRequest(`/api/w${path}`).then(read),
  post: (path: string, body: unknown = {}) => apiRequest(`/api/w${path}`, { method: 'POST', body: JSON.stringify(body) }).then(read).then(changed),
  upload: (file: File) => { const f = new FormData(); f.append('file', file); return apiRequest('/api/w/files', { method: 'POST', body: f }).then(read).then(changed) },
  /** Open an export (a file download, or HTML in a new tab). */
  async download(path: string, filename: string) {
    const res = await apiRequest(`/api/w${path}`)
    if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error || `${res.status}`)
    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    if (blob.type.startsWith('text/html')) window.open(url, '_blank')
    else { const a = document.createElement('a'); a.href = url; a.download = filename; a.click() }
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  },
  saveJson(doc: unknown, filename: string) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' }))
    const a = document.createElement('a'); a.href = url; a.download = filename; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  },
}

/** Load a path; reload on demand. */
export function useWs<T = any>(path: string | null) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => {
    if (path == null) return
    ws.get(path).then((d) => { setData(d); setError(null) }).catch((e) => setError(e.message))
  }, [path])
  useEffect(load, [load])
  return { data, setData, error, setError, reload: load }
}

/** ACT-1: where the company keeps its books ('lcapix', 'erp' or 'elsewhere'), null until the shell has loaded. */
export const BooksContext = createContext<string | null>(null)

const PLACES: Array<{ href: string; label: string }> = [
  { href: '/w', label: 'Home' },
  { href: '/w/site', label: 'Site' },
  { href: '/w/products', label: 'Products' },
  { href: '/w/plan', label: 'Plan' },
  { href: '/w/forecast', label: 'Forecast' },
  { href: '/w/records', label: 'Records' },
  { href: '/w/reports', label: 'Reports' },
]

export function WsShell({ children }: { children: ReactNode }) {
  const path = usePathname() ?? ''
  const { data, error, reload } = useWs<{ company: { name: string }; needsYou: number; period: Period | null; facility: SiteFacility | null; books: string }>('')
  useWsChanged(reload)
  // PER-1: a year picked is saved, then every screen loads again in it.
  const savePeriod = async (year: number | null) => { await ws.post('/period', { year }); window.location.reload() }
  // UI-8: while the site has no grid region, the site step stands in for every screen (nothing asks for a bill first).
  const siteFirst = data?.facility && data.facility.region == null ? data.facility : null
  const saveSite = async (o: { name: string; region: string }) => { await ws.post('/site/facility', { facility_name: o.name, region_code: o.region }); window.location.reload() }
  const item = (p: { href: string; label: string }) => (
    <Link key={p.href} href={p.href} className="ds-nav-item" aria-current={(p.href === '/w' ? path === '/w' : path.startsWith(p.href)) ? 'page' : undefined}>
      {p.label}
      {p.href === '/w/records' && data?.needsYou ? <span className="ds-count" style={{ marginLeft: 'auto' }}>{data.needsYou}</span> : null}
    </Link>
  )
  return (
    <AuthGuard requireAuth={true}>
      <div className="ds-page">
        <div className="ds-shell">
          <nav className="ds-sidebar" aria-label="Main">
            <Link href="/w" className="ds-brand">
              <PixelMark />
              <span>
                <span className="ds-brand-name" style={{ display: 'block' }}>LCAPIX</span>
                <span className="ds-brand-sub">{data?.company.name ?? 'Cost and carbon'}</span>
              </span>
            </Link>
            <div className="ds-nav">{PLACES.map(item)}</div>
            <div className="ds-divider" />
            <div className="ds-nav">{item({ href: '/w/library', label: 'Library' })}{item({ href: '/w/settings', label: 'Settings' })}</div>
          </nav>
          <main id="main" className="ds-main" tabIndex={-1}>
            {siteFirst ? <SiteFirst facility={siteFirst} onSave={saveSite} /> : (<>
              <BooksContext.Provider value={data?.books ?? null}>
                <PeriodBar period={data?.period ?? null} onSave={savePeriod} />
                <PlaceTabs path={path} />
                <PeriodContext.Provider value={{ loaded: !!data || !!error, period: data?.period ?? null }}>{children}</PeriodContext.Provider>
              </BooksContext.Provider>
            </>)}
          </main>
        </div>
      </div>
    </AuthGuard>
  )
}

/** Every screen opens with its question and the answer. */
export function Question({ q, children, actions }: { q: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="ds-header" style={{ alignItems: 'flex-start' }}>
      <div className="ds-header-titles">
        <div className="ds-breadcrumb">{q}</div>
        <div style={{ marginTop: 6 }}>{children}</div>
      </div>
      {actions && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{actions}</div>}
    </header>
  )
}

/** A number with its trace one hover (or one tap) away. */
export function Num({ v, unit, dp, trace, big }: { v: string | number | null | undefined; unit?: string; dp?: number; trace?: string | null; big?: boolean }) {
  const [open, setOpen] = useState(false)
  if (v == null || v === '') return <span style={{ color: 'var(--ds-text-3)' }}>not known</span>
  const n = Number(v)
  // LANG-4: thousands separated and no float noise, also when no places are asked for (1,532,960 kWh, not 1532960).
  const shown = !Number.isFinite(n) || String(v).trim() === '' ? String(v)
    : dp != null ? n.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })
    : n.toLocaleString('en-US', Math.abs(n) >= 1 || n === 0 ? { maximumFractionDigits: 3 } : { maximumSignificantDigits: 4 })
  return (
    <span style={{ position: 'relative', whiteSpace: 'nowrap' }}>
      <span className="ds-num" style={big ? { fontSize: 28, fontWeight: 700 } : undefined} title={trace ?? undefined} onClick={() => trace && setOpen((o) => !o)}>
        {unit === '$' ? (shown.startsWith('-') ? `-$${shown.slice(1)}` : `$${shown}`) : shown}{unit && unit !== '$' ? <span style={{ fontSize: big ? 14 : undefined, color: 'var(--ds-text-2)' }}> {unit}</span> : null}
      </span>
      {open && trace && <span className="ds-popover" style={{ position: 'absolute', top: '100%', left: 0, zIndex: 20, width: 360, whiteSpace: 'normal', padding: 10, fontSize: 12 }}>{trace}</span>}
    </span>
  )
}

/** Money in cents; four places only for an amount under a dollar a unit (LANG-4): $1.28, $0.1000. */
export const usd = (v: string | number | null | undefined) => {
  if (v == null || v === '') return 'not known'
  const n = Number(v)
  if (!Number.isFinite(n)) return String(v)
  const dp = Math.abs(n) < 1 && n !== 0 ? 4 : 2
  const s = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })
  return `${n < 0 ? '-' : ''}$${s}`
}

/** A text field whose Enter never saves (05: explicit Save). */
export function Field({ label, value, onChange, width = 140, placeholder }: { label?: string; value: string; onChange: (v: string) => void; width?: number; placeholder?: string }) {
  return (
    <label style={{ display: 'inline-flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--ds-text-2)' }}>
      {label}
      <input className="ds-input" style={{ width }} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} />
    </label>
  )
}

export function Problem({ error, onClose }: { error: string | null; onClose?: () => void }) {
  if (!error) return null
  return (
    <div className="ds-callout" role="alert" style={{ margin: '12px 0' }}>
      <span style={{ flex: 1 }}>{error}</span>
      {onClose && <button type="button" className="ds-link" onClick={onClose}>Close</button>}
    </div>
  )
}

export function Table({ head, rows, empty }: { head: ReactNode[]; rows: ReactNode[][]; empty?: string }) {
  if (!rows.length) return <p style={{ color: 'var(--ds-text-2)', fontSize: 13 }}>{empty ?? 'Nothing yet.'}</p>
  return (
    <div className="ds-table-wrap">
      <table className="ds-table">
        <thead><tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}

export const Pad = ({ children }: { children: ReactNode }) => <div className="ds-content" style={{ padding: '16px 24px 48px' }}>{children}</div>
