// POST /api/supplier/open: what a supplier's link asks for (R10). Body: { token }. No sign-in: the link is the proof,
// and the token travels in the body, never in an address. 400 link_dead, the same for every link that does not work.
import { NextRequest, NextResponse } from 'next/server'
import { readJson } from '@/lib/http'
import { clientIp, enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit'
import { NO_STORE, supplierError } from '@/lib/suppliers/http'
import { openLink } from '@/lib/suppliers/requests'

export const runtime = 'nodejs'

export async function POST(request: NextRequest) {
  try {
    const limited = await enforceRateLimit(RATE_LIMITS.supplierLink, [clientIp(request)])
    if (limited) return limited
    const json = await readJson(request)
    if (!json.ok) return json.response
    return NextResponse.json({ request: await openLink(json.body?.token) }, { headers: NO_STORE })
  } catch (error) {
    return supplierError(error, 'supplier link')
  }
}
