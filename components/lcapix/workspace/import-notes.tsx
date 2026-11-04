'use client'

// The files a case was built from (V2 pilot step 2f, migrate-230): each
// import saved onto it, the kind it was read as, who saved it and when, and
// the review notes the reviewer kept ("a range was given, so the midpoint was
// used"). Read only: the notes say why a number looks the way it does.
// "Read the file" (migrate-231) opens the text the app kept from the file,
// fetched on click: a routing pack's text can run to 400,000 characters.

import { useEffect, useState } from 'react'
import { apiRequest } from '@/lib/api-client'
import { getDocType } from '@/lib/ingest/doc-types'
import type { ImportRun } from '@/lib/import/import-runs'

type FileText = { status: 'loading' } | { status: 'ok'; text: string } | { status: 'error' }

export function ImportNotes({ caseId }: { caseId: number }) {
  const [runs, setRuns] = useState<ImportRun[]>([])
  const [open, setOpen] = useState<Record<number, boolean>>({})
  const [texts, setTexts] = useState<Record<number, FileText>>({})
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

  const toggle = async (r: ImportRun) => {
    const opening = !open[r.run_id]
    setOpen((o) => ({ ...o, [r.run_id]: opening }))
    if (!opening || r.document_id == null || texts[r.run_id]?.status === 'ok') return
    setTexts((t) => ({ ...t, [r.run_id]: { status: 'loading' } }))
    const res = await apiRequest(`/api/cases/${caseId}/documents?id=${r.document_id}`)
    const d = res.ok ? await res.json().catch(() => null) : null
    const text = d?.document?.content
    setTexts((t) => ({ ...t, [r.run_id]: typeof text === 'string' ? { status: 'ok', text } : { status: 'error' } }))
  }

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
          const name = r.source_file ?? 'the file'
          const isOpen = !!open[r.run_id]
          const shown = texts[r.run_id]
          const panel = `import-text-${r.run_id}`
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
              {r.document_id != null ? (
                <div style={{ marginTop: 6 }}>
                  <button
                    type="button"
                    className="ds-link"
                    aria-expanded={isOpen}
                    aria-controls={panel}
                    onClick={() => void toggle(r)}
                  >
                    {isOpen ? 'Hide the file' : 'Read the file'}
                  </button>
                  {isOpen ? (
                    <div id={panel} role="region" aria-label={`Text read from ${name}`} style={{ marginTop: 6 }}>
                      <p style={{ margin: '0 0 4px', fontSize: 12, color: 'var(--ds-text-2)' }}>
                        The text read from {name}, as the import saw it (not the original layout).
                      </p>
                      {shown?.status === 'ok' ? (
                        <pre
                          tabIndex={0}
                          style={{
                            margin: 0,
                            maxHeight: 320,
                            overflow: 'auto',
                            whiteSpace: 'pre-wrap',
                            fontSize: 12,
                            padding: 10,
                            border: '1px solid var(--ds-line-soft)',
                            borderRadius: 6,
                          }}
                        >
                          {shown.text}
                        </pre>
                      ) : shown?.status === 'error' ? (
                        <p role="alert" style={{ margin: 0, fontSize: 13 }}>The file's text could not be loaded.</p>
                      ) : (
                        <p style={{ margin: 0, fontSize: 13 }}>Loading the file…</p>
                      )}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
