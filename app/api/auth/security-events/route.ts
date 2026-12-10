/**
 * GET /api/auth/security-events: your own security log, newest first (doc 15 R6.4; SECURITY_PLAN S8). Your
 * sign-ins and failed ones, sign-ups, sign-outs, sessions ended, a limit that stopped you, and people added,
 * removed or given a new role, whether you made the change or it was about you. Nobody else's.
 * ?limit= up to 200 (default 50).
 */
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/auth'
import { internalError } from '@/lib/http'
import { isAuthError } from '@/lib/route-guard'
import { eventsFor } from '@/lib/security-events'

export async function GET(request: NextRequest) {
  try {
    const userId = await requireAuth(request)
    const asked = Number(request.nextUrl.searchParams.get('limit') ?? 50)
    const events = await eventsFor(userId, Number.isInteger(asked) && asked > 0 ? asked : 50)
    return NextResponse.json({ success: true, events }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error: any) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return internalError('security events', 'Could not read your security log. Try again.', error)
  }
}
