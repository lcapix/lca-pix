'use client'

// Several sites (sprint V2, T4, C3): one site, or all of them. The switcher is in the top bar on Site and its places,
// and only when the company has two or more sites; the other screens are the whole company's, so it is not shown there.

import { createContext, useContext, useEffect, useId, useMemo, useState, type ReactNode } from 'react'

export interface SiteName { id: number; name: string }
interface Pick { sites: SiteName[]; site: SiteName | null; choose: (id: number | null) => void }
const SitePickContext = createContext<Pick>({ sites: [], site: null, choose: () => {} })

/** The site chosen (null: all sites), and the company's sites. */
export const useSitePick = () => useContext(SitePickContext)
/** The places that read the choice. */
const READS = ['/w/site', '/w/site/carbon', '/w/site/waste-and-chemicals']

const KEY = 'lcapix.site'
export function SitePickProvider({ sites, children }: { sites: SiteName[]; children: ReactNode }) {
  const [id, setId] = useState<number | null>(null)
  // Kept for this tab only; a site that is not this company's is never used (the server refuses it too).
  useEffect(() => { try { const v = Number(sessionStorage.getItem(KEY)); if (v) setId(v) } catch { /* no storage: all sites */ } }, [])
  const value = useMemo<Pick>(() => ({
    sites, site: sites.length > 1 ? sites.find((s) => s.id === id) ?? null : null,
    choose: (next) => { setId(next); try { if (next) sessionStorage.setItem(KEY, String(next)); else sessionStorage.removeItem(KEY) } catch { /* no storage */ } },
  }), [sites, id])
  return <SitePickContext.Provider value={value}>{children}</SitePickContext.Provider>
}

export function SiteSwitcher({ path }: { path: string }) {
  const id = useId()
  const { sites, site, choose } = useSitePick()
  if (sites.length < 2 || !READS.includes(path)) return null
  return (
    <div role="region" aria-label="Site shown" className="ds-period">
      <label htmlFor={id} className="ds-label" style={{ margin: 0 }}>Showing</label>
      <select id={id} className="ds-input" style={{ width: 'auto', maxWidth: 220 }} value={site?.id ?? ''} onChange={(e) => choose(e.target.value ? Number(e.target.value) : null)}>
        <option value="">All sites</option>
        {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
    </div>
  )
}
