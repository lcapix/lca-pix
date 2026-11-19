'use client'

// Settings: where the company keeps its books (plan 08 P4, migrate-238). In LCAPIX (as V2 always has), or in an ERP
// the person names; then the ledger's hand-entry screens are read here and changed there. Saved only on Save.

import { useEffect, useState } from 'react'
import { Button, ErrorCard, SavedLine } from '@/components/lcapix/ds'
import { apiRequest } from '@/lib/api-client'

export function BooksKeptIn() {
  const [kept, setKept] = useState<'lcapix' | 'erp' | null>(null)
  const [erp, setErp] = useState('')
  const [saved, setSaved] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    apiRequest('/api/books/settings').then(async (r) => {
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error ?? `the settings did not load (${r.status})`)
      setKept(j.settings.books_kept_in); setErp(j.settings.books_erp ?? '')
    }).catch((e) => setError(e.message))
  }, [])
  const save = async () => {
    setBusy(true); setError(null); setSaved(null)
    try {
      const r = await apiRequest('/api/books/settings', { method: 'PUT', body: JSON.stringify(kept === 'erp' ? { books_kept_in: 'erp', books_erp: erp.trim() } : { books_kept_in: 'lcapix' }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error ?? `not saved (${r.status})`)
      setSaved(j.settings.books_kept_in === 'erp' ? `Kept in ${j.settings.books_erp}: the ledger is read here` : 'Kept in LCAPIX')
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  if (error && kept == null) return <ErrorCard title="The books' settings did not load" cause={error} />
  if (kept == null) return <div className="ds-card ds-card-pad" aria-busy="true">Loading…</div>
  return (
    <form className="ds-card ds-card-pad" onSubmit={(e) => e.preventDefault()} style={{ display: 'grid', gap: 10 }}>
      <strong>Where are the company&apos;s books kept?</strong>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input type="radio" name="kept" checked={kept === 'lcapix'} onChange={() => setKept('lcapix')} /> Here, in LCAPIX (entries, bank, payments and the close are made here)
      </label>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input type="radio" name="kept" checked={kept === 'erp'} onChange={() => setKept('erp')} /> In our ERP (read here, changed there)
      </label>
      {kept === 'erp' ? (
        <label style={{ display: 'grid', gap: 4, maxWidth: 360 }}>
          <span>Which ERP</span>
          <input className="ds-input" value={erp} maxLength={60} placeholder="SAP S/4HANA" onChange={(e) => setErp(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} />
        </label>
      ) : null}
      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <Button variant="primary" busy={busy} disabledReason={kept === 'erp' && !erp.trim() ? 'Name the ERP first' : undefined} onClick={save}>Save</Button>
        {saved ? <SavedLine>{saved}</SavedLine> : null}
        {error ? <span role="alert" style={{ color: 'var(--ds-red, #b42318)' }}>{error}</span> : null}
      </div>
    </form>
  )
}
