'use client'

// The files a case was built from (V2 pilot step 2f, migrate-230): each
// import saved onto it, the kind it was read as, who saved it and when, and
// the review notes the reviewer kept ("a range was given, so the midpoint was
// used"). Read only: the notes say why a number looks the way it does.

import { useEffect, useState } from 'react'
import { apiRequest } from '@/lib/api-client'
import { getDocType } from '@/lib/ingest/doc-types'
import type { ImportRun } from '@/lib/import/import-runs'

export function ImportNotes({ caseId }: { caseId: number }) {
  const [runs, setRuns] = useState<ImportRun[]>([])
  useEffect(() => {
    let live = true
    void (async () => {
      const r = await apiRequest(`/api/cases/${caseId}/imports`)
      const d = r.ok ? await r.json().catch(() => null) : null
      if (live) setRuns((d?.imports ?? []) as ImportRun[])
    })()
    return () => {
      live = false
    }
  }, [caseId])
  if (!runs.length) return null
  return (
    <section aria-labelledby="imports-h" style={{ padding: 18, borderTop: '1px solid var(--ds-line-soft)' }}>
      <h2 id="imports-h" className="np-h2" style={{ fontSize: 18, display: 'flex', alignItems: 'center', gap: 10 }}>
        From the files <span className="ds-count">{runs.length}</span>
      </h2>
      <p className="np-sub" style={{ marginTop: 2 }}>
        Each file this case was built from, with the notes kept at its review.
      </p>
      <ul style={{ listStyle: 'none', margin: '10px 0 0', padding: 0 }}>
        {runs.map((r) => {
          const kind = r.connector ? getDocType(r.connector)?.label ?? r.connector : null
          const when = new Date(r.created_at).toLocaleDateString()
          return (
            <li key={r.run_id} style={{ padding: '10px 0', borderBottom: '1px solid var(--ds-line-soft)' }}>
              <strong style={{ fontSize: 15 }}>{r.source_file ?? 'A file'}</strong>
              <span style={{ fontSize: 13, color: 'var(--ds-text-2)' }}>
                {kind ? ` · ${kind}` : ''} · {r.appended ? 'added to the case' : 'made the case'} on {when}
                {r.created_by_name ? ` by ${r.created_by_name}` : ''}
              </span>
              {r.notes.length ? (
                <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 13 }}>
                  {r.notes.map((n, i) => (
                    <li key={i}>{n}</li>
                  ))}
                </ul>
              ) : (
                <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--ds-text-2)' }}>No notes were kept from its review.</p>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
