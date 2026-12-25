/** The PACT routes' shared answers: its Error object, never cached, and the limit on each partner's calls. */
import { NextResponse } from 'next/server'
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit'
import { log } from '@/lib/observability/log'
import { type Partner, PactError, partnerOf } from './pact'

const HEADERS = { 'Cache-Control': 'no-store' }

export function pactError(error: unknown): NextResponse {
  if (error instanceof PactError) return NextResponse.json({ code: error.code, message: error.message }, { status: error.status, headers: { ...HEADERS, ...(error.status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {}) } })
  log('error', 'pact_call_failed', { err: error })
  return NextResponse.json({ code: 'InternalError', message: 'The call did not go through. Try again.' }, { status: 500, headers: HEADERS })
}

/** Run a partner's call: who it is, its limit, then the answer. */
export async function asPartner(request: Request, fn: (p: Partner) => Promise<NextResponse>): Promise<NextResponse> {
  try {
    const p = await partnerOf(request.headers.get('authorization'))
    const limited = await enforceRateLimit(RATE_LIMITS.pactCalls, [p.clientId])
    if (limited) return limited
    const res = await fn(p)
    for (const [k, v] of Object.entries(HEADERS)) res.headers.set(k, v)
    return res
  } catch (e) {
    return pactError(e)
  }
}
