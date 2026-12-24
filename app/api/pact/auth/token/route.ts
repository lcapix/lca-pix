// POST /api/pact/auth/token: a partner system's client id and secret (Basic) for an access token (PACT v3, OAuth 2
// client credentials). An unknown id, a wrong secret and an ended connection are refused alike.
import { NextRequest, NextResponse } from 'next/server'
import { clientIp, enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit'
import { issueToken } from '@/lib/suppliers/pact'
import { pactError } from '@/lib/suppliers/pact-http'

export const runtime = 'nodejs'

export async function POST(request: NextRequest) {
  try {
    const limited = await enforceRateLimit(RATE_LIMITS.pactToken, [clientIp(request)])
    if (limited) return limited
    return NextResponse.json(await issueToken(request.headers.get('authorization')), { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    return pactError(error)
  }
}
