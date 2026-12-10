/**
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

/** Routes outside the default limits, each with its reason (tests/lib/rate-limit-contract.test.ts reads this). */
export const EXEMPT: Record<string, string> = {
  '/api/health': 'the host and monitoring probe it every few seconds; it reads nothing of anyone',
}

const READS = new Set(['GET', 'HEAD', 'OPTIONS'])

/** Whose count this request goes on: the person whose token verifies, else the address. */
export function callerKey(request: NextRequest): { kind: 'person'; id: number } | { kind: 'address'; ip: string } {
  const header = request.headers.get('authorization') ?? ''
  const secret = process.env.JWT_SECRET
  if (secret && header.startsWith('Bearer ')) {
    try {
      const payload = jwt.verify(header.slice(7), secret, { algorithms: ['HS256'] }) as { id?: unknown }
      if (Number.isInteger(payload.id)) return { kind: 'person', id: payload.id as number }
    } catch {
      // A token that does not verify is counted by address; the route answers 401.
    }
  }
  return { kind: 'address', ip: clientIp(request) }
}

export async function middleware(request: NextRequest) {
  if (EXEMPT[request.nextUrl.pathname]) return NextResponse.next()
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
  return limited ?? NextResponse.next()
}

export const config = {
  matcher: '/api/:path*',
  runtime: 'nodejs',
}
