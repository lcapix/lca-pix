/**
 * POST /api/auth/second-step: the second half of signing in (doc 15 R6.11, SECURITY_PLAN S5, S6).
 *
 * Body: { ticket, code } with a code from the authenticator app, or { ticket, recovery_code }, or { ticket, passkey }
 * with navigator.credentials.get()'s answer. The ticket came from a correct password (POST /api/auth/login) or a
 * Google sign-in, lives 5 minutes and opens one session. A wrong answer leaves the ticket alive for another try, counts
 * against the account (10 in 15 minutes, RATE_LIMITS.secondStep, failing closed), and grows the app's run of failures:
 * at 100 in a row the app is turned off. A code works once.
 */
import { NextRequest, NextResponse } from 'next/server'
import { readJson, internalError } from '@/lib/http'
import { queryOne } from '@/lib/db-helpers'
import { appUrl, deliver, getMailer } from '@/lib/email'
import { RATE_LIMITS, rateLimit, rateLimitResponse, rateLimitStatus } from '@/lib/rate-limit'
import { recordSecurityEvent } from '@/lib/security-events'
import { normaliseCode } from '@/lib/auth/totp'
import { finishSignIn } from '@/lib/auth/finish-sign-in'
import { isPasswordLogin, OAUTH_ONLY_PASSWORD_HASH } from '@/lib/auth'
import { switchToGoogle } from '@/lib/auth/google-switch'
import { secondFactorEmail } from '@/lib/auth/email-links'
import {
  checkAppCode, checkPasskey, clearWrongCodes, consumeTicket, noteWrongCode, peekTicket, useRecoveryCode,
} from '@/lib/auth/second-factor'

const TICKET_DEAD = 'This sign-in ran out (it lasts 5 minutes) or was used. Sign in again.'
const WRONG: Record<'app' | 'recovery' | 'passkey', string> = {
  app: 'That code is not right. Type the 6 digits your authenticator app shows for LCAPIX now.',
  recovery: 'That recovery code is not right, or it was used already.',
  passkey: 'That passkey was not accepted. Try again, or use a code.',
}

export async function POST(request: NextRequest) {
  try {
    const json = await readJson(request)
    if (!json.ok) return json.response
    const body = json.body ?? {}
    const ticket = typeof body.ticket === 'string' ? body.ticket : ''
    const t = await peekTicket(ticket)
    if (!t) return NextResponse.json({ error: TICKET_DEAD, code: 'ticket_dead' }, { status: 400 })

    const user = await queryOne<any>('SELECT id, username, email, account_type, is_active, password_hash FROM account WHERE id = ?', [t.userId])
    if (!user || !user.is_active) return NextResponse.json({ error: TICKET_DEAD, code: 'ticket_dead' }, { status: 400 })

    const how: 'app' | 'recovery' | 'passkey' | null =
      body.passkey != null ? 'passkey' : body.recovery_code != null ? 'recovery' : body.code != null ? 'app' : null
    if (!how) return NextResponse.json({ error: 'Type the code from your authenticator app.', field: 'code' }, { status: 400 })

    const account = await rateLimitStatus(RATE_LIMITS.secondStep, [String(user.id)])
    if (!account.allowed) return rateLimitResponse(account)

    let left: number | null = null
    let right = false
    if (how === 'passkey') right = await checkPasskey(user.id, ticket, body.passkey, appUrl(request))
    else if (how === 'recovery') {
      left = typeof body.recovery_code === 'string' ? await useRecoveryCode(user.id, body.recovery_code) : null
      right = left != null
    } else {
      const code = normaliseCode(body.code)
      right = code != null && (await checkAppCode(user.id, code))
    }

    if (!right) {
      await rateLimit(RATE_LIMITS.secondStep, [String(user.id)])
      const turnedOff = how === 'passkey' ? false : await noteWrongCode(user.id)
      await recordSecurityEvent('sign_in.failed', { userId: user.id, request, details: { method: t.first, reason: 'wrong_code', second: how } })
      if (turnedOff) {
        await recordSecurityEvent('factor.disabled', { userId: user.id, request, details: { kind: 'app' } })
        const mailer = getMailer()
        const base = appUrl(request)
        if (mailer && base) deliver(mailer, secondFactorEmail(user.email, base, 'disabled'))
      }
      return NextResponse.json({ error: WRONG[how], field: how === 'recovery' ? 'recovery_code' : how === 'passkey' ? 'passkey' : 'code' }, { status: 401 })
    }

    // The ticket opens one session: two right answers at once, one wins.
    if ((await consumeTicket(ticket, t.first)) !== user.id) return NextResponse.json({ error: TICKET_DEAD, code: 'ticket_dead' }, { status: 400 })
    await clearWrongCodes(user.id)
    if (how === 'recovery') await recordSecurityEvent('recovery_code.used', { userId: user.id, request, details: { left } })
    // A password account signing in with Google switches to Google now, with both steps passed (lib/auth/google-switch.ts).
    if (t.first === 'google' && isPasswordLogin(user.password_hash)) {
      await switchToGoogle(user.id)
      await recordSecurityEvent('sign_in.method_changed', { userId: user.id, request, details: { from: 'password', to: 'google' } })
      return finishSignIn({ ...user, password_hash: OAUTH_ONLY_PASSWORD_HASH }, request, { first: t.first, second: how })
    }
    return finishSignIn(user, request, { first: t.first, second: how })
  } catch (error) {
    return internalError('second step', 'Could not finish signing in', error)
  }
}
