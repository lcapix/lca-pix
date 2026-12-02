'use client'

// Settings: where the company keeps its books (plan 08 P4, migrate-238; ACT-1, migrate-243). Elsewhere (a company made
// from 2026-12-02 on starts here): its bills and invoices are counted as activity and the ledger's pages are hidden.
// In LCAPIX (as V2 always has): turning it on enters the bills already confirmed in the ledger. Or in an ERP the
// person names; then the ledger's hand-entry screens are read here and changed there. Saved only on Save.

import { useEffect, useState } from 'react'
import { Button, ErrorCard, SavedLine } from '@/components/lcapix/ds'
import { apiRequest } from '@/lib/api-client'
import { changed } from './ws'

type Kept = 'elsewhere' | 'lcapix' | 'erp'

export function BooksKeptIn() {
  const [kept, setKept] = useState<Kept | null>(null)
  const [was, setWas] = useState<Kept | null>(null)
  const [erp, setErp] = useState('')
  const [saved, setSaved] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    apiRequest('/api/books/settings').then(async (r) => {
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error ?? `the settings did not load (${r.status})`)
      setKept(j.settings.books_kept_in); setWas(j.settings.books_kept_in); setErp(j.settings.books_erp ?? '')
    }).catch((e) => setError(e.message))
  }, [])
  const save = async () => {
    setBusy(true); setError(null); setSaved(null)
    try {
      const body = kept === 'erp' ? { books_kept_in: 'erp', books_erp: erp.trim() } : { books_kept_in: kept }
      const r = await apiRequest('/api/books/settings', { method: 'PUT', body: JSON.stringify(body) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error ?? `not saved (${r.status})`)
      const k = j.settings.books_kept_in as Kept
      const entered = Number(j.entered ?? 0)
      const into = entered ? `; ${entered} bill${entered === 1 ? '' : 's'} already confirmed entered in the ledger` : ''
      setSaved(k === 'erp' ? `Kept in ${j.settings.books_erp}: the ledger is read here${into}` : k === 'lcapix' ? `Kept in LCAPIX${into}` : 'Kept elsewhere: bills count as activity')
      setWas(k)
      // The shell shows or hides the ledger's places by this setting: it loads again.
      changed(null)
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  if (error && kept == null) return <ErrorCard title="The books' settings did not load" cause={error} />
  if (kept == null) return <div className="ds-card ds-card-pad" aria-busy="true">Loading…</div>
  const radio = (k: Kept, label: string, said: string) => (
    <label style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '2px 8px', alignItems: 'start' }}>
      <input type="radio" name="kept" checked={kept === k} onChange={() => setKept(k)} style={{ marginTop: 3 }} />
      <span>{label}</span>
      <span />
      <span style={{ color: 'var(--ds-text-3)' }}>{said}</span>
    </label>
  )
  return (
    <form className="ds-card ds-card-pad" onSubmit={(e) => e.preventDefault()} style={{ display: 'grid', gap: 12 }}>
      <strong>Where are the company&apos;s books kept?</strong>
      {radio('elsewhere', 'Somewhere else: an accountant, QuickBooks, a spreadsheet, or not kept',
        'Bills and invoices, as PDFs or Excel logs, are counted for cost and carbon by their service period. The ledger pages are hidden.')}
      {radio('lcapix', 'Here, in LCAPIX',
        `Entries, bank, payments and the month close are made here, and every bill is entered in the ledger.${was === 'elsewhere' ? ' The bills already confirmed are entered on their bill dates when you save.' : ''}`)}
      {radio('erp', 'In our ERP', 'The ledger is read here and changed there.')}
      {kept === 'erp' ? (
        <label style={{ display: 'grid', gap: 4, maxWidth: 360 }}>
          <span>Which ERP</span>
          <input className="ds-input" value={erp} maxLength={60} placeholder="SAP S/4HANA" onChange={(e) => setErp(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} />
        </label>
      ) : null}
      {was !== 'elsewhere' && kept === 'elsewhere' ? (
        <span style={{ color: 'var(--ds-text-3)' }}>The entries already in the ledger stay as they are; bills confirmed from now on are activity with no entry.</span>
      ) : null}
      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <Button variant="primary" busy={busy} disabledReason={kept === 'erp' && !erp.trim() ? 'Name the ERP first' : undefined} onClick={save}>Save</Button>
        {saved ? <SavedLine>{saved}</SavedLine> : null}
        {error ? <span role="alert" style={{ color: 'var(--ds-red, #b42318)' }}>{error}</span> : null}
      </div>
    </form>
  )
}
