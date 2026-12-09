// @vitest-environment jsdom
/**
 * Signing out on this browser (lib/auth/sign-out.ts) ends the session on the server too: the logout route ends only
 * the session the Bearer token names, so the helper reads the token before it removes it and sends it (doc 15 gap 3,
 * R6.2). Before R6.2 it posted with no Authorization header, and the server session lived on for its hour.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { signOut, SIGNED_IN_KEYS } from '@/lib/auth/sign-out'

describe('signOut', () => {
  const fetchMock = vi.fn(async () => new Response('{"success":true}'))
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockClear()
    localStorage.clear()
  })
  afterEach(() => vi.unstubAllGlobals())

  it('sends the token with the logout, then forgets everything this browser kept and goes to the sign-in page', () => {
    for (const k of SIGNED_IN_KEYS) localStorage.setItem(k, k === 'auth_token' ? 'the-token' : '[]')
    const navigate = vi.fn()
    signOut(navigate)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/auth/logout')
    expect(init.method).toBe('POST')
    expect(init.keepalive).toBe(true)
    expect(init.headers).toEqual({ Authorization: 'Bearer the-token' })
    for (const k of SIGNED_IN_KEYS) expect(localStorage.getItem(k)).toBeNull()
    expect(navigate).toHaveBeenCalledWith('/auth/login')
  })

  it('with no token kept, still clears the cookies and signs out here', () => {
    const navigate = vi.fn()
    signOut(navigate)
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(init.headers).toBeUndefined()
    expect(navigate).toHaveBeenCalledWith('/auth/login')
  })
})
