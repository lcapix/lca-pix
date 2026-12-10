/**
 * POST /api/auth/second-factor/app: start setting up an authenticator app (doc 15 R6.11). Answers the key and the
 * otpauth address for its QR code, once; the app counts only after its first code (POST .../app/confirm). Starting
 * again replaces a set-up not yet confirmed. Needs a sign-in from the last 10 minutes, or the password.
 */
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/auth'
import { isAuthError } from '@/lib/route-guard'
import { internalError, readJson } from '@/lib/http'
import { queryOne } from '@/lib/db-helpers'
import { confirmIdentity } from '@/lib/auth/confirm'
import { startApp } from '@/lib/auth/second-factor'
import { SecretsError } from '@/lib/secrets'

export async function POST(request: NextRequest) {
  try {
    const userId = await requireAuth(request)
    const json = await readJson(request, { optional: true })
    if (!json.ok) return json.response
    const refused = await confirmIdentity(request, userId, json.body?.password, 'add_factor', { freshIsEnough: true })
    if (refused) return refused
    const user = await queryOne<any>('SELECT email FROM account WHERE id = ?', [userId])
    const { key, uri } = await startApp(userId, String(user?.email ?? ''))
    return NextResponse.json({ key, uri }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (error instanceof SecretsError) {
      return NextResponse.json({ error: 'Second factors are not set up on this server yet (LCAPIX_SECRET_KEYS). Tell whoever runs LCAPIX.' }, { status: 503 })
    }
    return internalError('second factor app', 'Could not start setting up the app', error)
  }
}
