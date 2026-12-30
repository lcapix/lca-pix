'use client'

// The redesign's screens (finish plan M1 to M7): the shell with its sidebar (Site, Products, Plan, Forecast, Records,
// Reports, then Library), the calls to /api/w, and the small pieces every screen uses: the question with its
// answer, a number with its trace, a quantity field where Enter never saves. The look is V1's (LOOK-PORT.md, app/look.css).

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AuthGuard } from '@/components/auth-guard'
import { apiRequest } from '@/lib/api-client'
import { signOut } from '@/lib/auth/sign-out'
import { usePlatformAdmin } from '@/lib/auth/use-platform-admin'
import { PixelMark, ShellIcon } from '@/components/lcapix/shell/shell-icons'
import { PlaceTabs, placeLabel, screenOf } from './places'
import { SitePickProvider, SiteSwitcher } from './site-pick'
import { PeriodBar, PeriodContext, type Period } from './period'
import { SiteFirst, type SiteFacility } from './site-first'
import { FactorFirst, useFactorStatus } from './second-factor'
import { HeadParts, HeadSlotsContext } from './head-slots'

// Calls go through the app's client: it sends the sign-in and, on a 401, ends the session and goes to the sign-in page.
async function read(res: Response) {
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body?.error || `${res.status}`)
  return body
}
// INT-1: a change saved anywhere is announced, so what sums the workspace up (the sidebar's count of files that wait
// on the person, Records' month-by-month view) loads again instead of showing the state from before the change.
const CHANGED = 'lcapix-ws-changed'
/** Sent by Your account after a save, with the saved full name. */
export const PROFILE_CHANGED = 'lcapix-profile-changed'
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

/** Load a path; reload on demand (the promise ends when the new data is on the page). */
export function useWs<T = any>(path: string | null) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async (): Promise<void> => {
    if (path == null) return
    await ws.get(path).then((d) => { setData(d); setError(null) }).catch((e) => setError(e.message))
  }, [path])
  useEffect(() => { void load() }, [load])
  return { data, setData, error, setError, reload: load }
}

/** ACT-1: where the company keeps its books ('lcapix', 'erp' or 'elsewhere'), null until the shell has loaded. */
export const BooksContext = createContext<string | null>(null)

// V1's look (research/v2/redesign/v1-look/LOOK-PORT.md): each place has a tile with its icon, tinted as V1 tints them.
// The words, links and order are V2's own.
type Place = { href: string; label: string; icon: string; tint: string }
// The tints are the V2 screen designs' (~/Downloads/v2-design, 2026-12-03).
const HOME: Place = { href: '/w', label: 'Home', icon: 'home', tint: 'green' }
const COMPANY: Place[] = [
  { href: '/w/site', label: 'Site', icon: 'pin', tint: 'green' },
  { href: '/w/products', label: 'Products', icon: 'box', tint: 'amber' },
  { href: '/w/plan', label: 'Plan', icon: 'tasks', tint: 'blue' },
  { href: '/w/forecast', label: 'Forecast', icon: 'trend', tint: 'blue' },
  { href: '/w/records', label: 'Records', icon: 'doc', tint: 'grey' },
  { href: '/w/reports', label: 'Reports', icon: 'bars', tint: 'blue' },
]
const PLACES: Place[] = [HOME, ...COMPANY]
const MORE: Place[] = [
  { href: '/w/library', label: 'Library', icon: 'library', tint: 'violet' },
  { href: '/w/settings', label: 'Settings', icon: 'gear', tint: 'grey' },
]
// The phone's tab bar (V1: four places and Menu, which opens the whole sidebar).
const PHONE = ['/w', '/w/site', '/w/products', '/w/records']
const isHere = (path: string, href: string) => (href === '/w' ? path === '/w' : path.startsWith(href))
const initials = (s: string | null | undefined) => (s ?? '').split(/\s+/).filter((w) => /^[A-Za-z0-9]/.test(w)).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('')

/** The place a path is in (Home for /w), from the sidebar's list. */
const placeOf = (path: string) => [...COMPANY, ...MORE].find((x) => isHere(path, x.href)) ?? HOME
/** The page head's title: the screen's own (a product's name), else its tab's name (Plant map), else the place's. */
const titleOf = (path: string) => {
  const s = screenOf(path)
  if (s && path !== s.href) return placeLabel(path) ?? s.label
  return s?.label ?? placeOf(path).label
}

/**
 * The designs' crumb row: the company as a grey chip with its initials (on the company's own places), then where you
 * are, bold. Text only (no controls).
 */
function Crumbs({ path, company, here }: { path: string; company: string | null; here: string }) {
  const ofCompany = COMPANY.some((x) => isHere(path, x.href))
  return (
    <div className="ds-crumbs">
      {ofCompany && company ? <><span className="ds-crumb-chip"><span className="ds-crumb-tile" aria-hidden>{initials(company)}</span>{company}</span><ShellIcon name="chevron" size={12} /></> : null}
      <span className="ds-crumb-here">{here}</span>
    </div>
  )
}

/**
 * The person's chip at the foot of the sidebar opens their account menu, as the V1-look sidebar's does: Profile,
 * Integrations for a platform admin, and Sign out, which ends this session on the server (doc 15 gaps 3, R6.2).
 */
function AccountMenu({ fullName }: { fullName: string | null }) {
  const router = useRouter()
  const isPlatformAdmin = usePlatformAdmin()
  const [open, setOpen] = useState(false)
  // Where the menu opens: fixed above the chip, so the sidebar's scroll box cannot clip it when it narrows to icons.
  const [at, setAt] = useState<{ left: number; bottom: number } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const toggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    setAt({ left: r.left, bottom: window.innerHeight - r.top + 6 })
    setOpen((o) => !o)
  }
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])
  const item = (label: string, icon: string, onClick: () => void) => (
    <button type="button" role="menuitem" className="ds-nav-item" onClick={() => { setOpen(false); onClick() }}>
      <ShellIcon name={icon} size={16} />{label}
    </button>
  )
  return (
    <div ref={ref} className="ds-account">
      <button
        type="button"
        className="ds-focusable"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account menu, ${fullName || 'your account'}`}
        onClick={toggle}
        style={{ display: 'block', width: '100%', background: 'none', border: 0, padding: 0, textAlign: 'left', font: 'inherit', color: 'inherit', cursor: 'pointer' }}
      >
        <div className="ds-user">
          <span className="ds-avatar" aria-hidden><ShellIcon name="user" size={16} /></span>
          <span className="ds-user-words">
            <span className="ds-user-name">{fullName || 'Your account'}</span>
            <span className="ds-user-sub">Signed in</span>
          </span>
        </div>
      </button>
      {open && at ? (
        <div role="menu" className="ds-popover" style={{ position: 'fixed', left: at.left, bottom: at.bottom, width: 228, padding: 6 }}>
          {item('Your account', 'report', () => router.push('/w/account'))}
          {item('Security', 'user', () => router.push('/w/account/security'))}
          {isPlatformAdmin ? item('Integrations', 'analytics', () => router.push('/admin/integrations')) : null}
          {item('Sign out', 'out', () => signOut((p) => router.push(p)))}
        </div>
      ) : null}
    </div>
  )
}

const NO_SITES: Array<{ id: number; name: string }> = []

export function WsShell({ children }: { children: ReactNode }) {
  const path = usePathname() ?? ''
  const { data, error, reload } = useWs<{ company: { name: string }; needsYou: number; period: Period | null; facility: SiteFacility | null; sites?: Array<{ id: number; name: string }>; books: string }>('')
  useWsChanged(reload)
  // The person's own name for the sidebar's chip (their profile's full name; never the sign-in's username).
  const [fullName, setFullName] = useState<string | null>(null)
  useEffect(() => {
    apiRequest('/api/auth/profile').then((r) => (r.ok ? r.json() : null)).then((b) => setFullName(b?.profile?.fullName ?? null)).catch(() => {})
    // Your account says when the name was saved, so the chip changes at once (R6.5).
    const saved = (e: Event) => setFullName((e as CustomEvent<{ fullName: string | null }>).detail?.fullName ?? null)
    window.addEventListener(PROFILE_CHANGED, saved)
    return () => window.removeEventListener(PROFILE_CHANGED, saved)
  }, [])
  // On a phone the sidebar opens over the screen from the tab bar's Menu, and closes when a place is picked.
  const [menu, setMenu] = useState(false)
  useEffect(() => setMenu(false), [path])
  // PER-1: a year picked is saved, then every screen loads again in it.
  const savePeriod = async (year: number | null) => { await ws.post('/period', { year }); window.location.reload() }
  // UI-8: while the site has no grid region, the site step stands in for every screen (nothing asks for a bill first).
  // Your account's own pages (/w/account) are yours, not the company's: the site step never stands in for them.
  const siteFirst = !path.startsWith('/w/account') && data?.facility && data.facility.region == null ? data.facility : null
  // R6.11 (S-D3): while the company asks you (an owner, admin or accountant) for a second factor and you have none, its
  // set-up stands in for every screen but Your account; the server refuses the books meanwhile (second_factor_needed).
  const factor = useFactorStatus()
  const factorFirst = !path.startsWith('/w/account') && factor.status?.company?.asks_you && !factor.status.has ? factor.status : null
  // Until that is known, the screen waits (one request, once per load) rather than showing the site step or a page first.
  const factorUnknown = !path.startsWith('/w/account') && !factor.status && !factor.error
  const saveSite = async (o: { name: string; region: string }) => { await ws.post('/site/facility', { facility_name: o.name, region_code: o.region }); window.location.reload() }
  // The page head (head-slots.tsx): a screen sends its question and actions up; its own title where it has one.
  const [title, setTitle] = useState<string | null>(null)
  const [metaEl, setMetaEl] = useState<HTMLElement | null>(null)
  const [endEl, setEndEl] = useState<HTMLElement | null>(null)
  const [underEl, setUnderEl] = useState<HTMLElement | null>(null)
  const slots = useMemo(() => ({ meta: metaEl, end: endEl, under: underEl, setTitle }), [metaEl, endEl, underEl])
  const here = title ?? titleOf(path)
  const company = data?.company.name ?? null
  const count = (p: Place) => (p.href === '/w/records' && data?.needsYou ? <span className="ds-count">{data.needsYou}</span> : null)
  const item = (p: Place) => (
    <Link key={p.href} href={p.href} className="ds-nav-item" aria-current={isHere(path, p.href) ? 'page' : undefined}>
      <span className="ds-nav-tile" data-tint={p.tint}><ShellIcon name={p.icon} size={16} /></span>
      <span className="ds-nav-label">{p.label}</span>
      {count(p)}
    </Link>
  )
  return (
    <AuthGuard requireAuth={true}>
      <div className="ds-page">
        <div className="ds-shell">
          <nav id="ws-sidebar" className="ds-sidebar" aria-label="Main" data-open={menu ? 'true' : undefined}>
            <Link href="/w" className="ds-brand">
              <PixelMark />
              <span className="ds-brand-words">
                <span className="ds-brand-name" style={{ display: 'block' }}>LCAPIX</span>
                <span className="ds-brand-sub">carbon and cost</span>
              </span>
            </Link>
            <div className="ds-nav">{item(HOME)}</div>
            <div className="ds-side-divider" />
            {/* The company the places below belong to (switching company is still to decide: not a control). */}
            {company ? (
              <div className="ds-company-card">
                <span className="ds-company-tile" aria-hidden>{initials(company)}</span>
                <span className="ds-company-words">
                  <span className="ds-company-name">{company}</span>
                  <span className="ds-company-meta">Company{data?.facility ? ` · ${data.sites && data.sites.length > 1 ? `${data.sites.length} sites` : '1 site'}` : ''}</span>
                </span>
              </div>
            ) : null}
            <div className="ds-nav">{COMPANY.map(item)}</div>
            <div className="ds-spacer" />
            <div className="ds-nav">{MORE.map(item)}</div>
            <div className="ds-side-rule" />
            <AccountMenu fullName={fullName} />
          </nav>
          {menu ? <div className="ds-side-scrim" onClick={() => setMenu(false)} /> : null}
          <main id="main" className="ds-main" tabIndex={-1}>
            {factorUnknown ? <div className="ds-content ds-pad" aria-busy="true" /> : factorFirst ? <FactorFirst status={factorFirst} onDone={() => window.location.reload()} /> : siteFirst ? <SiteFirst facility={siteFirst} onSave={saveSite} /> : (<>
              <SitePickProvider sites={data?.sites ?? NO_SITES}><BooksContext.Provider value={data?.books ?? null}>
                <HeadSlotsContext.Provider value={slots}>
                  <header className="rn-head">
                    <div className="ds-crumbbar">
                      <Crumbs path={path} company={company} here={here} />
                      <SiteSwitcher path={path} />
                      <PeriodBar period={data?.period ?? null} onSave={savePeriod} />
                    </div>
                    <div className="rn-title-row">
                      <div className="rn-title-words">
                        <h1 className="rn-title">{here}</h1>
                        <span className="rn-meta" ref={setMetaEl} />
                      </div>
                      <div className="rn-head-end" ref={setEndEl} />
                    </div>
                    <div className="rn-under" ref={setUnderEl} />
                    <PlaceTabs path={path} />
                  </header>
                  <div className="ws-body">
                    <PeriodContext.Provider value={{ loaded: !!data || !!error, period: data?.period ?? null }}>{children}</PeriodContext.Provider>
                  </div>
                </HeadSlotsContext.Provider>
              </BooksContext.Provider></SitePickProvider>
            </>)}
          </main>
          <nav className="ds-tabbar" aria-label="Main, on a phone">
            {PLACES.filter((p) => PHONE.includes(p.href)).map((p) => (
              <Link key={p.href} href={p.href} className="ds-tabbar-item" aria-current={isHere(path, p.href) ? 'page' : undefined}>
                <ShellIcon name={p.icon} size={20} /><span>{p.label}</span>{count(p)}
              </Link>
            ))}
            <button type="button" className="ds-tabbar-item" aria-expanded={menu} aria-controls="ws-sidebar" onClick={() => setMenu((m) => !m)}>
              <ShellIcon name="menu" size={20} /><span>Menu</span>
            </button>
          </nav>
        </div>
      </div>
    </AuthGuard>
  )
}

/**
 * Every screen opens with its question and the answer. V1's page head: the question is the head's title (beside the
 * screen's actions); the answer sits under the head in its own card.
 */
export function Question({ q, children, actions, sub, title }: { q: string; children?: ReactNode; actions?: ReactNode; sub?: ReactNode; title?: string | null }) {
  // In the shell, the question sits beside the page's title in the head (the V2 designs); its answer opens the body.
  if (useContext(HeadSlotsContext)) {
    return (
      <>
        <HeadParts title={title} meta={q} under={sub} actions={actions} />
        {children != null && children !== false ? <div className="ds-answer">{children}</div> : null}
      </>
    )
  }
  return (
    <>
      <header className="ds-header ds-qhead">
        <div className="ds-header-titles">
          <div className="ds-q">{q}</div>
          {sub ? <p className="ds-q-sub">{sub}</p> : null}
        </div>
        {actions && <div className="ds-head-actions">{actions}</div>}
      </header>
      {children != null && children !== false ? <div className="ds-answer">{children}</div> : null}
    </>
  )
}

/** V1's card with a head: the section's title (an h2, as before) in the head bar, its content below. */
export function Section({ title, aside, children, flush, id }: { title: ReactNode; aside?: ReactNode; children: ReactNode; flush?: boolean; id?: string }) {
  return (
    <section className="ds-card ds-sec" data-testid={id}>
      <div className="ds-sec-head"><h2 className="ds-sec-title">{title}</h2>{aside ? <span className="ds-sec-aside">{aside}</span> : null}</div>
      <div className={flush ? 'ds-sec-body ds-sec-body--flush' : 'ds-sec-body'}>{children}</div>
    </section>
  )
}

/**
 * Doc 14 item 4 (the writing cut): a section's detail, its working and its sources, folded behind "Why?" under the one
 * headline the section shows. Closed until asked for; `open` starts it open (a list that needs an answer now).
 */
export function Why({ children, label = 'Why?', id, open }: { children: ReactNode; label?: ReactNode; id?: string; open?: boolean }) {
  return (
    <details className="ds-why" data-testid={id} open={open}>
      <summary className="ds-why-summary">{label}</summary>
      <div className="ds-why-body">{children}</div>
    </details>
  )
}

/** A card with no title of its own (V1's list card): an optional bar of controls on top, then its table edge to edge. */
export function Panel({ bar, children, id }: { bar?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <div className="ds-card ds-sec" data-testid={id}>
      {bar ? <div className="ds-listbar">{bar}</div> : null}
      <div className="ds-sec-body ds-sec-body--flush">{children}</div>
    </div>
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
      <span className={big ? `ds-num ds-num-big${shown.length > 11 ? ' ds-num-long' : ''}` : 'ds-num'} title={trace ?? undefined} onClick={() => trace && setOpen((o) => !o)}>
        {unit === '$' ? (shown.startsWith('-') ? `-$${shown.slice(1)}` : `$${shown}`) : shown}{unit && unit !== '$' ? <span className="ds-num-unit"> {unit}</span> : null}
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
export function Field({ label, value, onChange, width = 140, placeholder, row }: { label?: string; value: string; onChange: (v: string) => void; width?: number; placeholder?: string; row?: boolean }) {
  // `row`: the label beside its box (a side pane's form, as the V2 designs draw it); the words and the box are the same.
  if (row) return (
    <label className="ds-field-row">
      <span>{label}</span>
      <input className="ds-input" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} />
    </label>
  )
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

export function Table({ head, rows, empty, tight }: { head: ReactNode[]; rows: ReactNode[][]; empty?: string; tight?: boolean }) {
  if (!rows.length) return <p style={{ color: 'var(--ds-text-2)', fontSize: 13 }}>{empty ?? 'Nothing yet.'}</p>
  return (
    <div className={tight ? 'ds-table-wrap ds-table-wrap--tight' : 'ds-table-wrap'}>
      <table className="ds-table">
        <thead><tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}

export const Pad = ({ children }: { children: ReactNode }) => <div className="ds-content ds-pad">{children}</div>
