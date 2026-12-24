'use client'

// Records: a refrigerant, freight or travel log read and confirmed, put in the numbers by its own button (sprint V2, T4,
// C1). Only what the file does not say is asked.

import Link from 'next/link'
import { useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { Problem, ws } from '@/components/lcapix/workspace/ws'
import { FREIGHT_MODES, MODE_WORDS, TRIP_MODES } from '@/lib/carbon/transport'

export function PostActivity({ id, r, posted, sites, onDone }: { id: string; r: any; posted: boolean; sites: Array<{ id: number; name: string }>; onDone: (out: any) => void }) {
  const [f, setF] = useState<Record<string, string>>({})
  const [out, setOut] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const log = String(r.read.values.activity_log ?? ''), rows = (r.read.lines as any[]).map((l) => l.fields).filter((x) => !x.lacks)
  if (posted) return (
    <div style={{ fontSize: 13, margin: '8px 0' }} role="status" data-testid="effect">
      <p style={{ margin: 0 }}>{out?.effect?.said ?? 'Its rows are in the numbers.'} <Link className="ds-link" href="/w/site/carbon">See Carbon</Link></p>
      {out?.refused?.length ? <ul style={{ margin: '4px 0 0 16px', padding: 0 }}>{out.refused.map((x: string) => <li key={x}>{x}</li>)}</ul> : null}
    </div>
  )
  const lacks = (k: string) => rows.some((x) => x[k] == null)
  const asks: Array<[string, string, Array<[string, string]>]> = [
    ...(sites.length > 1 ? [['facilityId', 'Site', sites.map((s) => [String(s.id), s.name])] as [string, string, Array<[string, string]>]] : []),
    ...(log === 'refrigerant' && lacks('unit') ? [['unit', 'The amounts are in', [['lb', 'lb'], ['kg', 'kg'], ['oz', 'oz']]] as any] : []),
    ...(log === 'freight' && lacks('direction') ? [['kind', 'The freight went', [['freight_in', 'in'], ['freight_out', 'out']]] as any] : []),
    ...(log === 'travel' ? [['kind', 'The trips are', [['travel', 'business travel'], ['commuting', 'commuting']]] as any] : []),
    ...(log !== 'refrigerant' && lacks('mode') ? [['mode', 'How', (log === 'freight' ? FREIGHT_MODES : TRIP_MODES).map((m) => [m, MODE_WORDS[m] ?? m])] as any] : []),
    ...(log !== 'refrigerant' && lacks('distanceUnit') ? [['distanceUnit', 'Distances are in', [['mile', 'miles'], ['km', 'km']]] as any] : []),
    ...(log === 'freight' && lacks('unit') ? [['unit', 'Weights are in', [['lb', 'lb'], ['kg', 'kg'], ['short ton', 'short tons'], ['tonne', 'tonnes']]] as any] : []),
  ]
  const missing = asks.some(([k]) => !f[k])
  const post = async () => {
    setBusy(true)
    try { const x = await ws.post(`/files/${id}/post`, f); setOut(x.posted); onDone(x); setError(null) } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <div data-testid="post-activity" style={{ borderTop: '1px solid var(--ds-border-subtle)', padding: '12px 0' }}>
      <Problem error={error} onClose={() => setError(null)} />
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        {asks.map(([k, label, options]) => (
          <label key={k} style={{ display: 'inline-flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--ds-text-2)' }}>{label}
            <select className="ds-input" value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })}><option value="">Pick one</option>{options.map(([v, w]) => <option key={v} value={v}>{w}</option>)}</select>
          </label>
        ))}
        <Button variant="primary" busy={busy} disabled={missing} disabledReason={missing ? 'Answer what the file does not say first' : undefined} onClick={post}>Add the rows to the numbers</Button>
      </div>
    </div>
  )
}
