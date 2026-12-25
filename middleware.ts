/**
 * Every page and /api request (doc 15 R6.10): the Content Security Policy with this request's own script nonce
 * (lib/csp.ts), and a write signed in by the session cookie refused unless it came from this site (lib/auth/same-origin.ts).
 *
 * The default rate limits on every /api request (doc 15 R6.3, gap 13; SECURITY_PLAN S7). A signed-in person's reads
 * (GET, HEAD) and writes (anything else) are counted per person; a request with no token, or one that does not
 * verify, per address. Past the limit the answer is 429 with Retry-After, before the route runs. The routes add their
 * own class on top (sign-in, sign-up, Google, uploads, exports, AI, adding people: lib/rate-limit.ts).
 *
 * The token is only checked for its signature here, to know whose count it is; the route still checks the account and
 * the session. Runs on Node (not the edge), so the counter can be the database (lib/rate-limit.ts).
 */
import { NextResponse, type NextRequest } from 'next/server'
import jwt from 'jsonwebtoken'
import { RATE_LIMITS, clientIp, enforceRateLimit, type RateLimitPolicy } from '@/lib/rate-limit'
import { noteRefusal } from '@/lib/security-events'
import { contentSecurityPolicy, newNonce } from '@/lib/csp'
import { crossSiteWrite } from '@/lib/auth/same-origin'
import { sessionTokenFromCookie } from '@/lib/auth/session-cookie'

/** Routes outside the default limits, each with its reason (tests/lib/rate-limit-contract.test.ts reads this). */
export const EXEMPT: Record<string, string> = {
  '/api/health': 'the host and monitoring probe it every few seconds; it reads nothing of anyone',
}

const READS = new Set(['GET', 'HEAD', 'OPTIONS'])

/** Whose count this request goes on: the person whose token verifies, else the address. */
export function callerKey(request: NextRequest): { kind: 'person'; id: number } | { kind: 'address'; ip: string } {
  const header = request.headers.get('authorization') ?? ''
  const secret = process.env.JWT_SECRET
  // The Bearer header (API clients), else the session cookie (the browser, R6.10).
  const token = header.startsWith('Bearer ') ? header.slice(7) : sessionTokenFromCookie(request)
  if (secret && token) {
    try {
      const payload = jwt.verify(token, secret, { algorithms: ['HS256'] }) as { id?: unknown }
      if (Number.isInteger(payload.id)) return { kind: 'person', id: payload.id as number }
    } catch {
      // A token that does not verify is counted by address; the route answers 401.
    }
  }
  return { kind: 'address', ip: clientIp(request) }
}

/** A page: its CSP with a fresh nonce, on the response and on the request Next.js renders from (it reads the nonce there). */
function page(request: NextRequest) {
  const nonce = newNonce()
  const csp = contentSecurityPolicy(nonce)
  const headers = new Headers(request.headers)
  headers.set('content-security-policy', csp)
  headers.set('x-nonce', nonce)
  const res = NextResponse.next({ request: { headers } })
  res.headers.set('Content-Security-Policy', csp)
  return res
}

/** An /api answer carries the policy too (with a nonce no script holds: an API answer runs none). */
function withCsp(res: NextResponse) {
  res.headers.set('Content-Security-Policy', contentSecurityPolicy(newNonce()))
  return res
}

/**
 * T9: wait until a write's body has arrived before letting it on. Next.js (15.5) gives the middleware a copy of the body
 * and puts the original back without waiting for the rest of it, so a file of about 1 MB or more, still arriving, could
 * not be read by its route (500; tests/lib/middleware-body.test.ts). Nothing is kept here, and Next.js holds the copy to
 * its own limit (middlewareClientMaxBodySize). A body cut short is the route's to refuse.
 */
async function bodyArrived(request: NextRequest): Promise<void> {
  const reader = request.body?.getReader()
  if (!reader) return
  try { while (!(await reader.read()).done); } catch { /* the sender stopped: the route says so */ }
}

export async function middleware(request: NextRequest) {
  if (!request.nextUrl.pathname.startsWith('/api/')) return page(request)
  const refused = crossSiteWrite(request)
  if (refused) {
    return withCsp(NextResponse.json(
      { error: 'Refused: this change did not come from an LCAPIX page. Reload the page and try again.', code: 'cross_site' },
      { status: 403 },
    ))
  }
  if (EXEMPT[request.nextUrl.pathname]) return withCsp(NextResponse.next())
  const who = callerKey(request)
  // A limit's first refusal in its window goes in the security log (R6.4): the person's, or the address's.
  const userId = who.kind === 'person' ? who.id : null
  let refusal: Promise<void> = Promise.resolve()
  const note = (policy: RateLimitPolicy) => (r: Parameters<typeof noteRefusal>[1]) => { refusal = noteRefusal(policy, r, { userId, request }) }
  const limited = who.kind === 'address'
    ? await enforceRateLimit(RATE_LIMITS.anonymous, [who.ip], undefined, note(RATE_LIMITS.anonymous))
    : READS.has(request.method)
      ? await enforceRateLimit(RATE_LIMITS.reads, [who.id], undefined, note(RATE_LIMITS.reads))
      : await enforceRateLimit(RATE_LIMITS.writes, [who.id], undefined, note(RATE_LIMITS.writes))
  await refusal
  if (limited) return withCsp(limited)
  if (!READS.has(request.method)) await bodyArrived(request)
  return withCsp(NextResponse.next())
}

export const config = {
  // Every /api route and every page; not the build's static files, which run under the page's policy.
  matcher: ['/api/:path*', '/((?!_next/static|_next/image|favicon.ico|robots.txt|.*\\.(?:png|jpg|jpeg|svg|ico|webp|woff2?|css|js|map)$).*)'],
  runtime: 'nodejs',
}
