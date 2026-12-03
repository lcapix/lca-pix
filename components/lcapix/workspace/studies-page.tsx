'use client'

// Products: Studies (plan 08 P4). The study side of V2 (projects with their cases, impact categories, runs and
// comparisons, the Magic Insights narration, the people on each): every study the company has, each opening V2's own
// study screens. Nothing here is a copy: V2's screens do the work.

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ErrorCard } from '@/components/lcapix/ds'
import { apiRequest } from '@/lib/api-client'
import { Question } from './ws'

interface Study { project_id: number; project_name: string; description: string | null; case_count: number | string; member_count?: number | string; last_case_update?: string | null; pinned?: boolean }

/** V2's screens for one study, in the order a study is worked. */
const OPENS = [
  { path: '', label: 'Overview' },
  { path: '/start', label: 'Start' },
  { path: '/cases', label: 'Cases' },
  { path: '/import', label: 'Import documents' },
  { path: '/analytics', label: 'Analytics' },
  { path: '/comparison', label: 'Compare cases' },
  { path: '/comparisons', label: 'Saved comparisons' },
  { path: '/people', label: 'People' },
]

export function StudiesPage() {
  const [studies, setStudies] = useState<Study[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = () => {
    setError(null)
    apiRequest('/api/projects').then(async (r) => {
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error ?? `the studies did not load (${r.status})`)
      setStudies(j.projects ?? [])
    }).catch((e) => setError(e.message))
  }
  useEffect(load, [])
  // A pin is the person's own (V2's E19): pinned studies come first in V2's lists.
  const pin = async (s: Study) => {
    const r = await apiRequest(`/api/projects/${s.project_id}/pin`, { method: s.pinned ? 'DELETE' : 'PUT' })
    if (!r.ok) { const j = await r.json().catch(() => ({})); setError(j.error ?? `not ${s.pinned ? 'unpinned' : 'pinned'} (${r.status})`); return }
    load()
  }
  return (
    <>
      <Question q="Which studies does the company have, and where is each one worked?">
        <h1 className="ds-h1" style={{ margin: 0 }}>{studies ? `${studies.length} ${studies.length === 1 ? 'study' : 'studies'}` : 'Studies'}</h1>
      </Question>
      <div className="ds-content">
        {error ? <ErrorCard title="The studies did not load" cause={error} onRetry={load} />
          : !studies ? <div className="ds-card ds-card-pad" aria-busy="true">Loading the studies…</div>
          // No "Start one": V2 has no flow of its own that makes a study, and the classic one is not shown (her rule).
          : !studies.length ? <div className="ds-card ds-card-pad">No studies yet.</div>
          : (
            <div className="ds-card">
              {studies.map((s) => (
                <div key={s.project_id} style={{ padding: '12px 16px', borderTop: '1px solid var(--ds-border)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                    <strong>{s.project_name}</strong>
                    <span style={{ display: 'flex', gap: 12, alignItems: 'center', color: 'var(--ds-text-3)' }}>
                      {Number(s.case_count)} {Number(s.case_count) === 1 ? 'case' : 'cases'}
                      <button type="button" className="ds-btn ds-btn--small" aria-pressed={!!s.pinned} onClick={() => pin(s)}>{s.pinned ? 'Unpin' : 'Pin'}</button>
                    </span>
                  </div>
                  {s.description ? <div style={{ color: 'var(--ds-text-2)', marginTop: 4 }}>{s.description}</div> : null}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                    {OPENS.map((o) => <Link key={o.path} href={`/project/${s.project_id}${o.path}`} className="ds-btn ds-btn--small">{o.label}</Link>)}
                  </div>
                </div>
              ))}
            </div>
          )}
      </div>
    </>
  )
}
