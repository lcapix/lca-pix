'use client'

// One read of a books route for a screen (V2 Phase 2h): the answer, a refusal
// (403: only the organisation's owner, an admin or its accountant opens the books), or an
// error with its message, and a way to read it again.

import { useCallback, useEffect, useState } from 'react'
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
 */
export function useBooksApi<T>(url: string | null, keep?: string): BooksRead<T> {
  const [data, setData] = useState<T | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const read = useCallback(async (fresh: boolean) => {
    if (!url) return
    const k = keep != null ? `${url}|${keep}` : null
    if (k && !fresh && KEPT.has(k)) {
      setData(KEPT.get(k) as T); setError(null); setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const res = await apiRequest(url)
      const body = await res.json().catch(() => ({}))
      if (res.status === 403) setRefused(String(body?.error ?? 'The books are not yours to open.'))
      else if (!res.ok) setError(String(body?.error ?? `The books did not answer (${res.status}).`))
      else { setData(body as T); if (k) KEPT.set(k, body) }
    } catch (e: any) {
      setError(String(e?.message ?? 'The books did not answer.'))
    } finally {
      setLoading(false)
    }
  }, [url, keep])
  const reload = useCallback(() => read(true), [read])
  useEffect(() => {
    void read(false)
  }, [read])
  return { data, refused, error, loading, reload }
}
