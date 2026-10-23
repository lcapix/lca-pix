'use client'

// The changes Magic Insights offers (2026-10-22): read when the modal opens,
// sorted by climate or by money saved, and one at a time proven by a run of a
// comparative copy ("Try it"). Every number comes from the server: the engine
// for climate, the published-rate pricing for cost.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { apiRequest } from '@/lib/api-client'
import type { ChangeResult, SkippedChange } from '@/lib/changes/what-if'

export type ChangeSort = 'impact' | 'cost'

export interface TriedChange {
  status: 'trying' | 'done' | 'error'
  caseId?: number
  runId?: number | null
  climate?: { value: number; unit: string } | null
  /** Why the copy was made but not run (no functional unit), or why trying failed. */
  message?: string
}

export const changeKey = (c: Pick<ChangeResult, 'kind' | 'flow_id' | 'to_substance_id'>) => `${c.kind}:${c.flow_id}:${c.to_substance_id ?? ''}`

/** Most saved first; a change whose cost cannot be said goes after those whose cost can. */
export function sortChanges(changes: ChangeResult[], by: ChangeSort): ChangeResult[] {
  const out = [...changes]
  if (by === 'impact') return out.sort((a, b) => a.impact.delta - b.impact.delta)
  return out.sort((a, b) => {
    if (a.cost.delta === null && b.cost.delta === null) return a.impact.delta - b.impact.delta
    if (a.cost.delta === null) return 1
    if (b.cost.delta === null) return -1
    return a.cost.delta - b.cost.delta
  })
}

export function useChanges({ caseId, open }: { caseId: string; open: boolean }) {
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<{ changes: ChangeResult[]; skipped: SkippedChange[]; before: { total: number; unit: string } } | null>(null)
  const [sort, setSort] = useState<ChangeSort>('impact')
  const [tried, setTried] = useState<Record<string, TriedChange>>({})

  const load = useCallback(async () => {
    setStatus('loading')
    setError(null)
    try {
      const res = await apiRequest(`/api/cases/${caseId}/changes`)
      const body = await res.json().catch(() => null)
      if (!res.ok || !body?.success) throw new Error(body?.error || `the server answered ${res.status}`)
      setData({ changes: body.changes, skipped: body.skipped, before: body.before })
      setStatus('ready')
    } catch (e: any) {
      setError(String(e?.message || 'the request failed'))
      setStatus('error')
    }
  }, [caseId])

  useEffect(() => {
    if (open && status === 'idle') void load()
  }, [open, status, load])

  const tryChange = useCallback(
    async (c: ChangeResult) => {
      const key = changeKey(c)
      setTried((t) => ({ ...t, [key]: { status: 'trying' } }))
      try {
        const body = c.kind === 'cut' ? { kind: 'cut', flow_id: c.flow_id, share: c.share } : { kind: 'swap', flow_id: c.flow_id, to_substance_id: c.to_substance_id }
        const res = await apiRequest(`/api/cases/${caseId}/changes/try`, { method: 'POST', body: JSON.stringify(body) })
        const out = await res.json().catch(() => null)
        if (!res.ok || !out?.success) throw new Error(out?.error || `the server answered ${res.status}`)
        setTried((t) => ({
          ...t,
          [key]: { status: 'done', caseId: out.case_id, runId: out.run_id, climate: out.climate ?? null, message: out.run_refused },
        }))
      } catch (e: any) {
        setTried((t) => ({ ...t, [key]: { status: 'error', message: String(e?.message || 'the request failed') } }))
      }
    },
    [caseId],
  )

  const sorted = useMemo(() => (data ? sortChanges(data.changes, sort) : []), [data, sort])
  return { status, error, before: data?.before ?? null, changes: sorted, skipped: data?.skipped ?? [], sort, setSort, tried, tryChange, reload: load }
}
