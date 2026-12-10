/**
 * POST /api/auth/second-factor/passkey/options: what navigator.credentials.create() needs to add a passkey (doc 15
 * R6.11, SECURITY_PLAN S6). The challenge is kept, hashed, for 5 minutes. The relying party is the app address's host
 * (NEXT_PUBLIC_APP_URL; outside production, the request's own). Needs a sign-in from the last 10 minutes, or the
 * password.
 */
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/auth'
import { isAuthError } from '@/lib/route-guard'
import { internalError, readJson } from '@/lib/http'
import { queryOne } from '@/lib/db-helpers'
import { appUrl } from '@/lib/email'
import { confirmIdentity } from '@/lib/auth/confirm'
import { passkeyOptions } from '@/lib/auth/second-factor'

export async function POST(request: NextRequest) {
  try {
    const userId = await requireAuth(request)
    const json = await readJson(request, { optional: true })
    if (!json.ok) return json.response
    const refused = await confirmIdentity(request, userId, json.body?.password, 'add_factor', { freshIsEnough: true })
    if (refused) return refused
    const user = await queryOne<any>('SELECT email FROM account WHERE id = ?', [userId])
    const options = await passkeyOptions(userId, String(user?.email ?? ''), appUrl(request))
    if (!options) return NextResponse.json({ error: 'Passkeys need the app address set (NEXT_PUBLIC_APP_URL). Tell whoever runs LCAPIX.' }, { status: 503 })
    return NextResponse.json(options, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return internalError('passkey options', 'Could not start adding a passkey', error)
  }
}
