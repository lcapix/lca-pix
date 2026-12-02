'use client'

// UI-8: the site and its grid region come first. While the company's site has no grid region, the shell shows this
// step instead of any screen, so nothing asks for a bill before its electricity can be counted. The state picks the
// subregions to offer (eGRID2023's plants); one is preselected only where every generating plant in the state is in it.
// Saved by its button only (Enter never saves); the region can be changed later on Site, Carbon.

import { useEffect, useId, useMemo, useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { SITE_STATES, regionChoices, regionWords } from '@/lib/carbon/grid-regions'

export interface SiteFacility { id: number; name: string; region: string | null; regionWords: string | null }

export function SiteFirst({ facility, onSave }: { facility: SiteFacility; onSave: (o: { name: string; region: string }) => Promise<void> }) {
  const id = useId()
  // V2 names a new company's site "Main site"; the person names their own.
  const [name, setName] = useState(facility.name === 'Main site' ? '' : facility.name)
  const [state, setState] = useState('')
  const [region, setRegion] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const choices = useMemo(() => regionChoices(state || null), [state])
  useEffect(() => setRegion(choices.preselect ?? ''), [choices])
  const stateName = SITE_STATES.find((s) => s.code === state)?.name
  const noEnter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') e.preventDefault() }
  const save = async () => {
    setBusy(true)
    setError(null)
    try { await onSave({ name: name.trim(), region }) } catch (e: any) { setError(e.message); setBusy(false) }
  }
  return (
    <section role="region" aria-label="Where is your site?" className="ds-card ds-card-pad" style={{ maxWidth: 640, margin: '24px 0' }}>
      <h2 style={{ fontSize: 20, margin: '0 0 6px' }}>Where is your site?</h2>
      <p style={{ margin: '0 0 16px', color: 'var(--ds-text-2)' }}>
        A site&apos;s electricity is counted at its grid region&apos;s carbon factor, so the region comes before any bill.
      </p>
      <div style={{ display: 'grid', gap: 12 }}>
        <label className="ds-label" htmlFor={`${id}-name`}>Site name</label>
        <input id={`${id}-name`} className="ds-input" value={name} placeholder="e.g. the plant's name or its street" onKeyDown={noEnter} onChange={(e) => setName(e.target.value)} />
        <label className="ds-label" htmlFor={`${id}-state`}>State</label>
        <select id={`${id}-state`} className="ds-input" value={state} onChange={(e) => setState(e.target.value)}>
          <option value="">Pick the state</option>
          {SITE_STATES.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
        </select>
        <label className="ds-label" htmlFor={`${id}-region`}>Grid region</label>
        <select id={`${id}-region`} className="ds-input" value={region} disabled={!state} onChange={(e) => setRegion(e.target.value)}>
          <option value="">Pick the grid region</option>
          {choices.inState.length ? <optgroup label={`Where ${stateName}'s power plants are`}>{choices.inState.map((c) => <option key={c} value={c}>{regionWords(c)}</option>)}</optgroup> : null}
          <optgroup label="Every other region">{choices.others.map((c) => <option key={c} value={c}>{regionWords(c)}</option>)}</optgroup>
          <option value="US">Not sure yet: the US average for now (marked as an estimate)</option>
        </select>
        <p role="status" style={{ margin: 0, fontSize: 13, color: 'var(--ds-text-2)' }}>{choices.said}</p>
      </div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 16 }}>
        <Button variant="primary" busy={busy} disabled={!name.trim() || !region} onClick={save}>Save the site</Button>
        {error ? <span role="alert" style={{ color: 'var(--ds-danger, #b42318)' }}>{error}</span> : null}
      </div>
    </section>
  )
}
