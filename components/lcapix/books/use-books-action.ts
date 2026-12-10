'use client'

// One write to a books route from a screen (V2 Phase 8): a run button or a
// form. Busy while it goes, the route's own error when it is refused, and the
// answer's body either way (a refused opening carries its tie report).

import { useCallback, useState } from 'react'
import { apiRequest } from '@/lib/api-client'

export interface BooksAnswer<T> {
  ok: boolean
  status: number
  body: T & { error?: string }
}

export function useBooksAction<T = any>() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = useCallback(async (url: string, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body?: unknown): Promise<BooksAnswer<T>> => {
    setBusy(true)
    setError(null)
    try {
      const res = await apiRequest(url, { method, body: body === undefined ? undefined : JSON.stringify(body) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) setError(String(json?.error ?? `The books did not take it (${res.status}).`))
      return { ok: res.ok, status: res.status, body: json }
    } catch (e: any) {
      const message = String(e?.message ?? 'The books did not answer.')
      setError(message)
      return { ok: false, status: 0, body: { error: message } as T & { error?: string } }
    } finally {
      setBusy(false)
    }
  }, [])
  return { run, busy, error, clearError: () => setError(null) }
}

/** Save text the screen already holds (an export a route answered with) as a file. */
export function saveText(name: string, text: string, type = 'application/json'): void {
  const href = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = href
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(href), 1000)
}

/** Fetch a file from a books route with the signed-in token, and save it under the name the route gives. */
export async function downloadFromBooks(url: string, fallbackName: string, body?: unknown): Promise<void> {
  // With a body it is a POST (the organisation export sends the password typed to confirm it, R6.10).
  const res = await apiRequest(url, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) })
  if (!res.ok) {
    const json = await res.json().catch(() => ({}))
    throw new Error(String(json?.error ?? `The download did not start (${res.status}).`))
  }
  const disposition = res.headers.get('content-disposition') ?? ''
  const name = /filename="?([^";]+)"?/.exec(disposition)?.[1] ?? fallbackName
  const href = URL.createObjectURL(await res.blob())
  const a = document.createElement('a')
  a.href = href
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(href), 1000)
}
