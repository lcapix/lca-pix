'use client'

// Changes to try (2026-10-22): step-level changes ranked by the climate they
// save or the money, each worked out by the engine and priced at published
// rates. "Try it" makes a comparative copy with that one change and runs it.

import Link from 'next/link'
import type { ChangeResult } from '@/lib/changes/what-if'
import { changeKey, useChanges } from '@/lib/insights/use-changes'
import { fixed, money } from '@/lib/ui/format'

const signed = (x: number, d: number) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${fixed(Math.abs(x), d)}`
const dollars = (x: number) => (Math.abs(x) > 0 && Math.abs(x) < 0.005 ? `${x < 0 ? '−' : '+'}< $0.01` : `${x > 0 ? '+' : ''}${money(x)}`)

export function ChangesList({ projectId, caseId, open, canTry }: { projectId: string; caseId: string; open: boolean; canTry: boolean }) {
  const ch = useChanges({ caseId, open })

  return (
    <div style={{ padding: '4px 24px 6px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10, marginBottom: 8 }}>
        <div className="eyebrow" style={{ fontSize: 10, color: 'var(--text-tertiary)' }}>
          Changes to try, worked out by the engine
        </div>
        <span style={{ flex: 1 }} />
        {ch.status === 'ready' && ch.changes.length > 1 && (
          <div role="group" aria-label="Sort changes" style={{ display: 'flex', gap: 4 }}>
            {(['impact', 'cost'] as const).map((s) => (
              <button
                key={s}
                type="button"
                className="btn btn-ghost btn-sm"
                aria-pressed={ch.sort === s}
                style={{ fontWeight: ch.sort === s ? 700 : 400 }}
                onClick={() => ch.setSort(s)}
              >
                {s === 'impact' ? 'Most carbon saved' : 'Most money saved'}
              </button>
            ))}
          </div>
        )}
      </div>

      {ch.status === 'loading' && (
        <div role="status" style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
          Running the engine on each change…
        </div>
      )}
      {ch.status === 'error' && (
        <div role="alert" style={{ fontSize: 12.5, color: 'var(--signal-error)' }}>
          Could not work out the changes: {ch.error}.{' '}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void ch.reload()}>
            Try again
          </button>
        </div>
      )}
      {ch.status === 'ready' && !ch.changes.length && (
        <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
          No change to offer: no input on this case carries climate impact yet.
        </div>
      )}

      {ch.status === 'ready' && ch.changes.length > 0 && (
        <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {ch.changes.map((c) => (
            <ChangeRow key={changeKey(c)} c={c} before={ch.before!} canTry={canTry} tried={ch.tried[changeKey(c)]} onTry={() => void ch.tryChange(c)} projectId={projectId} caseId={caseId} />
          ))}
        </ol>
      )}

      {ch.status === 'ready' && ch.skipped.length > 0 && (
        <details style={{ marginTop: 8, fontSize: 12, color: 'var(--text-secondary)' }}>
          <summary>Not offered ({ch.skipped.length})</summary>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {ch.skipped.map((s) => (
              <li key={s.label}>
                {s.label}: {s.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

function ChangeRow({
  c,
  before,
  canTry,
  tried,
  onTry,
  projectId,
  caseId,
}: {
  c: ChangeResult
  before: { total: number; unit: string }
  canTry: boolean
  tried?: ReturnType<typeof useChanges>['tried'][string]
  onTry: () => void
  projectId: string
  caseId: string
}) {
  const pct = before.total ? (c.impact.delta / before.total) * 100 : null
  return (
    <li style={{ border: '1px solid var(--border-subtle)', borderRadius: 8, padding: '10px 12px', background: 'var(--surface-raised)' }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>{c.label}</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', fontSize: 12.5, marginTop: 4 }}>
        <span>
          <span className="mono" style={{ color: c.impact.delta < 0 ? 'var(--signal-success)' : 'var(--signal-error)' }}>
            {signed(c.impact.delta, 3)} {c.impact.unit}
          </span>
          {pct !== null && <span style={{ color: 'var(--text-tertiary)' }}> ({signed(pct, 1)}% of the case)</span>}
        </span>
        <span>
          {c.cost.delta !== null ? (
            <span className="mono">{dollars(c.cost.delta)}</span>
          ) : (
            <span style={{ color: 'var(--text-secondary)' }}>cost not known: {c.cost.note}</span>
          )}
        </span>
        {c.per_tonne !== null && (
          <span className="mono" style={{ color: 'var(--text-secondary)' }}>
            {money(c.per_tonne)} per tonne CO2 eq avoided
          </span>
        )}
      </div>
      {canTry && (
        <div style={{ marginTop: 8, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 12.5 }}>
          {!tried || tried.status === 'error' ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onTry}>
              Try it: copy the case with this change and run it
            </button>
          ) : tried.status === 'trying' ? (
            <span role="status">Copying and running…</span>
          ) : (
            <>
              <span role="status">
                {tried.runId
                  ? `Run #${tried.runId} on the copy: ${tried.climate ? `${fixed(tried.climate.value, 3)} ${tried.climate.unit}` : 'done'}.`
                  : `Copy made, not run: ${tried.message}`}
              </span>
              <Link href={`/project/${projectId}/comparison?cases=${caseId},${tried.caseId}`} style={{ fontWeight: 600 }}>
                Compare
              </Link>
            </>
          )}
          {tried?.status === 'error' && (
            <span role="alert" style={{ color: 'var(--signal-error)' }}>
              Could not try it: {tried.message}.
            </span>
          )}
        </div>
      )}
    </li>
  )
}
