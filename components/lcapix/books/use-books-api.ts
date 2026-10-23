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

export function useBooksApi<T>(url: string | null): BooksRead<T> {
  const [data, setData] = useState<T | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const reload = useCallback(async () => {
    if (!url) return
    setLoading(true)
    setError(null)
    try {
      const res = await apiRequest(url)
      const body = await res.json().catch(() => ({}))
      if (res.status === 403) setRefused(String(body?.error ?? 'The books are not yours to open.'))
      else if (!res.ok) setError(String(body?.error ?? `The books did not answer (${res.status}).`))
      else setData(body as T)
    } catch (e: any) {
      setError(String(e?.message ?? 'The books did not answer.'))
    } finally {
      setLoading(false)
    }
  }, [url])
  useEffect(() => {
    void reload()
  }, [reload])
  return { data, refused, error, loading, reload }
}
