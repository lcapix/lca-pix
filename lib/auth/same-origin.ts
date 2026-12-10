/**
 * Writes signed in by the session cookie come only from this site's own pages (doc 15 R6.10, SECURITY_PLAN S3b).
 * A browser sends the cookie with any request to this site, so a write (anything but GET, HEAD, OPTIONS) that relies
 * on it must show it came from here: its Origin is this site, or, with no Origin, the browser's Fetch Metadata says
 * same-origin. A write that names another site as its Origin is refused whatever it carries. A Bearer header is an
 * API client's own act (a browser never adds one by itself), so such a write needs neither.
 *
 * Pure, so the middleware uses it and the unit tests read it directly.
 */
import { SESSION_COOKIE } from './session-cookie'

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS'])

function originOf(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    return new URL(value).origin
  } catch {
    return null
  }
}

/** The origins this request may come from: the one it was sent to (its Host), and the app's configured address. */
export function ownOrigins(request: Request, appUrl: string | undefined = process.env.NEXT_PUBLIC_APP_URL): Set<string> {
  const out = new Set<string>()
  try {
    const url = new URL(request.url)
    const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? url.host
    const proto = (request.headers.get('x-forwarded-proto') ?? url.protocol.replace(':', '')).split(',')[0].trim()
    out.add(`${proto}://${host.split(',')[0].trim()}`)
    out.add(url.origin)
  } catch {}
  const configured = originOf(appUrl)
  if (configured) out.add(configured)
  return out
}

function hasSessionCookie(request: Request): boolean {
  const cookie = request.headers.get('cookie') ?? ''
  return cookie.split(';').some((p) => p.trim().startsWith(`${SESSION_COOKIE}=`) && p.trim().length > SESSION_COOKIE.length + 1)
}

/** Why this write is refused, or null when it may go on. */
export function crossSiteWrite(request: Request, appUrl?: string): string | null {
  if (SAFE.has(request.method.toUpperCase())) return null
  const origin = request.headers.get('origin')
  const own = ownOrigins(request, appUrl)
  // Another site named as the origin: never this app's own page, whatever the request carries.
  if (origin && origin !== 'null' && !own.has(originOf(origin) ?? '')) return 'cross-site'
  const bearer = (request.headers.get('authorization') ?? '').startsWith('Bearer ')
  if (bearer || !hasSessionCookie(request)) return null
  // Signed in by the cookie alone: it must show it came from here.
  if (origin && origin !== 'null') return null // same origin, checked above
  if (request.headers.get('sec-fetch-site') === 'same-origin') return null
  return 'no-origin'
}
