/**
 * DELETE /api/auth/second-factor/:factorId: remove your authenticator app or one passkey (doc 15 R6.11). Asks for the
 * password again (or, for a Google account, a sign-in in the last 10 minutes). Refused for the last working one while
 * a company you belong to asks you, by your role, for a second factor. The last one gone takes the recovery codes.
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
import { factorState, removeFactor } from '@/lib/auth/second-factor'

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ factorId: string }> }) {
  try {
    const userId = await requireAuth(request)
    const { factorId } = await params
    const id = /^[1-9][0-9]{0,15}$/.test(factorId) ? Number(factorId) : null
    if (id == null) return NextResponse.json({ error: 'No such second factor.' }, { status: 404 })
    const json = await readJson(request, { optional: true })
    if (!json.ok) return json.response
    const before = (await factorState(userId)).factors.find((f) => f.id === id)
    const refused = await confirmIdentity(request, userId, json.body?.password, 'remove_factor')
    if (refused) return refused
    const result = await removeFactor(userId, id)
    if (result === 'not_found') return NextResponse.json({ error: 'No such second factor.' }, { status: 404 })
    if (result === 'last_required') {
      return NextResponse.json({
        error: 'This is your last second factor, and your company asks owners, admins and accountants for one. Add another before removing this one.',
        code: 'last_required',
      }, { status: 409 })
    }
    if (before) {
      await recordSecurityEvent('factor.removed', { userId, request, details: { kind: before.kind, label: before.label } })
      const user = await queryOne<any>('SELECT email FROM account WHERE id = ?', [userId])
      const mailer = getMailer()
      const base = appUrl(request)
      if (mailer && base && user) deliver(mailer, secondFactorEmail(user.email, base, 'removed'))
    }
    return NextResponse.json({ success: true })
  } catch (error) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return internalError('remove second factor', 'Could not remove the second factor', error)
  }
}
