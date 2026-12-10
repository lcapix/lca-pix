/**
 * POST /api/auth/second-factor/recovery-codes: ten new recovery codes, shown once; the old ones stop working (doc 15
 * R6.11). Asks for the password again (or, for a Google account, a sign-in in the last 10 minutes). Only for an
 * account that has a second factor: the codes stand in for it.
 */
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/auth'
import { isAuthError } from '@/lib/route-guard'
import { internalError, readJson } from '@/lib/http'
import { queryOne } from '@/lib/db-helpers'
import { appUrl, deliver, getMailer } from '@/lib/email'
import { recordSecurityEvent } from '@/lib/security-events'
import { secondFactorEmail } from '@/lib/auth/email-links'
import { confirmIdentity } from '@/lib/auth/confirm'
import { hasSecondFactor, makeRecoveryCodes } from '@/lib/auth/second-factor'

export async function POST(request: NextRequest) {
  try {
    const userId = await requireAuth(request)
    const json = await readJson(request, { optional: true })
    if (!json.ok) return json.response
    if (!(await hasSecondFactor(userId))) {
      return NextResponse.json({ error: 'Recovery codes come with a second factor: add an authenticator app or a passkey first.' }, { status: 409 })
    }
    const refused = await confirmIdentity(request, userId, json.body?.password, 'recovery_codes')
    if (refused) return refused
    const codes = await makeRecoveryCodes(userId)
    await recordSecurityEvent('recovery_codes.made', { userId, request })
    const user = await queryOne<any>('SELECT email FROM account WHERE id = ?', [userId])
    const mailer = getMailer()
    const base = appUrl(request)
    if (mailer && base && user) deliver(mailer, secondFactorEmail(user.email, base, 'recovery_codes'))
    return NextResponse.json({ success: true, recovery_codes: codes }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return internalError('recovery codes', 'Could not make new recovery codes', error)
  }
}
