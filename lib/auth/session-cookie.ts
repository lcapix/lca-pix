/**
 * The browser's session (doc 15 R6.10, SECURITY_PLAN S3b, S-D1 a): the signed token lives in an httpOnly cookie that
 * page scripts cannot read, so one injected script can no longer carry the account away. Every sign-in (password,
 * emailed link, Google, a password change) sets it; sign-out expires it. API clients (tests, scripts, integrations) keep
 * sending the same token as a Bearer header, which wins when both are present.
 *
 * SameSite=Lax keeps it off cross-site writes; the middleware also refuses a cookie-signed write whose Origin is not
 * this site (lib/auth/same-origin.ts). Secure everywhere but plain http on this machine, where browsers would drop it.
 */
import type { NextResponse } from 'next/server'

export const SESSION_COOKIE = 'lcapix_session'
/** The session's absolute limit (lib/auth/sessions.ts): the cookie never outlives it. */
export const SESSION_COOKIE_MAX_AGE = 24 * 60 * 60

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

/** Secure, unless the request is plain http to this machine (local development and the local gates). */
export function cookieSecure(request: Request): boolean {
  try {
    const url = new URL(request.url)
    const proto = (request.headers.get('x-forwarded-proto') ?? url.protocol.replace(':', '')).split(',')[0].trim()
    return !(proto === 'http' && LOCAL.has(url.hostname))
  } catch {
    return true
  }
}

export function setSessionCookie(res: NextResponse, token: string, request: Request): void {
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: cookieSecure(request),
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_COOKIE_MAX_AGE,
  })
}

export function clearSessionCookie(res: NextResponse, request: Request): void {
  res.cookies.set(SESSION_COOKIE, '', { httpOnly: true, secure: cookieSecure(request), sameSite: 'lax', path: '/', maxAge: 0 })
}

/** The session cookie's token, read from the Cookie header (plain Request: route handlers and the middleware alike). */
export function sessionTokenFromCookie(request: Request): string | null {
  const header = request.headers.get('cookie')
  if (!header) return null
  for (const part of header.split(';')) {
    const i = part.indexOf('=')
    if (i < 0) continue
    if (part.slice(0, i).trim() !== SESSION_COOKIE) continue
    const value = part.slice(i + 1).trim()
    if (!value) return null
    try {
      return decodeURIComponent(value)
    } catch {
      return null
    }
  }
  return null
}
