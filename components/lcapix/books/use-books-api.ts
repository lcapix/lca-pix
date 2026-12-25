'use client'

// One read of a books route for a screen (V2 Phase 2h): the answer, a refusal
// (403: only the organisation's owner, an admin or its accountant opens the books), or an
// error with its message, and a way to read it again.

import { useCallback, useEffect, useRef, useState } from 'react'
import { apiRequest } from '@/lib/api-client'

export interface BooksRead<T> {
  data: T | null
  /** The books are not this person's to open. */
  refused: string | null
  error: string | null
  loading: boolean
  reload: () => Promise<void>
}

/** Answers kept for the session, by url and the state of the books they were read at (useBooksApi's `keep`). */
const KEPT = new Map<string, unknown>()

/**
 * `keep`, when given, is a mark of the books' state (their entries): an answer read at that mark is kept for the session
 * and opening the screen again shows it without a read, until the books change. For reads that count against a limit
 * (an export read to show on screen), so one read does. `reload` always reads again.
 *
 * An answer is shown only for the address it was read from (T9): with another year chosen, last year's answer is not shown
 * under this year's heading while this year's is on its way, and one that comes late is dropped.
 */
export function useBooksApi<T>(url: string | null, keep?: string): BooksRead<T> {
  const [answer, setAnswer] = useState<{ url: string; data: T } | null>(null)
  /** The address last read to its end, answered or not. */
  const [settled, setSettled] = useState<string | null>(null)
  const latest = useRef(url)
  latest.current = url
  const [refused, setRefused] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const read = useCallback(async (fresh: boolean) => {
    if (!url) return
    const k = keep != null ? `${url}|${keep}` : null
    if (k && !fresh && KEPT.has(k)) {
      setAnswer({ url, data: KEPT.get(k) as T }); setError(null); setSettled(url); setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const res = await apiRequest(url)
      const body = await res.json().catch(() => ({}))
      if (latest.current !== url) return
      if (res.status === 403) setRefused(String(body?.error ?? 'The books are not yours to open.'))
      else if (!res.ok) setError(String(body?.error ?? `The books did not answer (${res.status}).`))
      else { setAnswer({ url, data: body as T }); if (k) KEPT.set(k, body) }
    } catch (e: any) {
      if (latest.current === url) setError(String(e?.message ?? 'The books did not answer.'))
    } finally {
      if (latest.current === url) { setSettled(url); setLoading(false) }
    }
  }, [url, keep])
  const reload = useCallback(() => read(true), [read])
  useEffect(() => {
    void read(false)
  }, [read])
  return { data: answer?.url === url ? answer.data : null, refused, error, loading: loading || (url !== null && settled !== url), reload }
}
