import { describe, it, expect, vi, afterEach } from 'vitest'

import { authHeaders } from '@/lib/import/auth-headers'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('authHeaders', () => {
  it('sends JSON content type, or nothing for multipart, when there is no window', () => {
    expect(authHeaders()).toEqual({ 'Content-Type': 'application/json' })
    expect(authHeaders(false)).toEqual({})
  })

  // R6.10: the session cookie signs the import page's requests; a token an older build stored is never sent.
  it('never adds a stored token as a Bearer header', () => {
    vi.stubGlobal('window', {})
    vi.stubGlobal('localStorage', { getItem: (k: string) => (k === 'auth_token' ? 'tok' : null) })
    expect(authHeaders()).toEqual({ 'Content-Type': 'application/json' })
    expect(authHeaders(false)).toEqual({})
  })

  it('adds no Authorization without a token', () => {
    vi.stubGlobal('window', {})
    vi.stubGlobal('localStorage', { getItem: () => null })
    expect(authHeaders(false)).toEqual({})
  })
})
