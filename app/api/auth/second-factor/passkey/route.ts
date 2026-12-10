/**
 * POST /api/auth/second-factor/passkey: add a passkey from navigator.credentials.create()'s answer (doc 15 R6.11,
 * SECURITY_PLAN S6). Body: { label, credential }. Checked against the challenge this person was just given (options),
 * this app's origin and host; stored as its public key only. Every other session is signed out; the first factor also
 * brings ten recovery codes, shown once.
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
import { addPasskey } from '@/lib/auth/second-factor'

export async function POST(request: NextRequest) {
  try {
    const userId = await requireAuth(request)
    const sid = verifyToken(extractToken(request) ?? '')?.sid as string
    const json = await readJson(request)
    if (!json.ok) return json.response
    const label = typeof json.body?.label === 'string' ? json.body.label.trim() : ''
    if (!label || label.length > 60) return NextResponse.json({ error: 'Give the passkey a name you will recognise, up to 60 characters.', field: 'label' }, { status: 400 })
    const added = await addPasskey(userId, label, json.body?.credential, appUrl(request))
    if (!added.ok) return NextResponse.json({ error: added.error, field: 'passkey' }, { status: 400 })
    const ended = await revokeOtherSessions(userId, sid, 'second-factor')
    await recordSecurityEvent('factor.added', { userId, request, details: { kind: 'passkey', label, sessions_ended: ended } })
    if (added.recoveryCodes) await recordSecurityEvent('recovery_codes.made', { userId, request })
    const user = await queryOne<any>('SELECT email FROM account WHERE id = ?', [userId])
    const mailer = getMailer()
    const base = appUrl(request)
    if (mailer && base && user) deliver(mailer, secondFactorEmail(user.email, base, 'added_passkey'))
    return NextResponse.json({ success: true, recovery_codes: added.recoveryCodes, sessions_ended: ended }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return internalError('add passkey', 'Could not add the passkey', error)
  }
}
