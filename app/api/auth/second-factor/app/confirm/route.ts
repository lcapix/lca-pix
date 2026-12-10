/**
 * POST /api/auth/second-factor/app/confirm: the first code from the app being set up (doc 15 R6.11). When it matches,
 * the app counts (an older one is replaced), every other session is signed out (they began before it), and the first
 * time ten recovery codes come back, to show once.
 */
import { NextRequest, NextResponse } from 'next/server'
import { extractToken, requireAuth, verifyToken } from '@/lib/auth'
import { isAuthError } from '@/lib/route-guard'
import { internalError, readJson } from '@/lib/http'
import { queryOne } from '@/lib/db-helpers'
import { appUrl, deliver, getMailer } from '@/lib/email'
import { recordSecurityEvent } from '@/lib/security-events'
import { revokeOtherSessions } from '@/lib/auth/sessions'
import { secondFactorEmail } from '@/lib/auth/email-links'
import { normaliseCode } from '@/lib/auth/totp'
import { confirmApp } from '@/lib/auth/second-factor'
import { SecretsError } from '@/lib/secrets'

export async function POST(request: NextRequest) {
  try {
    const userId = await requireAuth(request)
    const sid = verifyToken(extractToken(request) ?? '')?.sid as string
    const json = await readJson(request)
    if (!json.ok) return json.response
    const code = normaliseCode(json.body?.code)
    if (!code) return NextResponse.json({ error: 'Type the 6 digits the app shows.', field: 'code' }, { status: 400 })
    const done = await confirmApp(userId, code)
    if (!done.ok) {
      return NextResponse.json({ error: 'That code does not match. Check the app shows LCAPIX, then type the code showing now.', field: 'code' }, { status: 400 })
    }
    const ended = await revokeOtherSessions(userId, sid, 'second-factor')
    await recordSecurityEvent('factor.added', { userId, request, details: { kind: 'app', replaced: done.replaced, sessions_ended: ended } })
    if (done.recoveryCodes) await recordSecurityEvent('recovery_codes.made', { userId, request })
    const user = await queryOne<any>('SELECT email FROM account WHERE id = ?', [userId])
    const mailer = getMailer()
    const base = appUrl(request)
    if (mailer && base && user) deliver(mailer, secondFactorEmail(user.email, base, 'added_app'))
    return NextResponse.json({ success: true, recovery_codes: done.recoveryCodes, sessions_ended: ended }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (error instanceof SecretsError) {
      return NextResponse.json({ error: 'Second factors are not set up on this server yet (LCAPIX_SECRET_KEYS). Tell whoever runs LCAPIX.' }, { status: 503 })
    }
    return internalError('second factor confirm', 'Could not finish setting up the app', error)
  }
}
