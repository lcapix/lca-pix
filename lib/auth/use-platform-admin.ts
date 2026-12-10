'use client'

import { useEffect, useState } from 'react'

/**
 * True once /api/auth/me says the signed-in account is a platform admin. The
 * integration page's actions are admin-only, so its nav entries stay hidden
 * until then (and on any failure).
 */
export function usePlatformAdmin(): boolean {
  const [isAdmin, setIsAdmin] = useState(false)
  useEffect(() => {
    let cancelled = false
    // The session cookie answers (R6.10); signed out is a 401, read as not an admin.
    fetch('/api/auth/me', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled) setIsAdmin(d?.user?.account_type === 'admin')
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])
  return isAdmin
}
