/**
 * Asked again before the two acts that cannot be taken back or that carry everything away: deleting the company and
 * exporting all of it (doc 15 R6.10, gap 4). A session alone is not enough for them: whoever is at an unlocked screen,
 * or a script that got into the page, holds the session but not the password.
 *
 * A password account types its password; a wrong one counts against the account's failed sign-ins (20 an hour, the
 * same counter as signing in) and goes in its security log. An account that signs in with Google only has no password
 * to type, so its session must be fresh instead: signed in within the last 10 minutes.
 */
import { NextResponse } from 'next/server'
import { extractToken, isPasswordLogin, verifyPassword, verifyToken } from '@/lib/auth'
import { hashSessionId } from '@/lib/auth/sessions'
import { queryOne } from '@/lib/db-helpers'
import { RATE_LIMITS, rateLimit, rateLimitResponse, rateLimitStatus } from '@/lib/rate-limit'
import { recordSecurityEvent } from '@/lib/security-events'

export const FRESH_SIGN_IN_MS = 10 * 60 * 1000

// R6.11 adds the second-factor changes: adding one (where a sign-in from the last 10 minutes is enough, so the set-up
// asked for right after signing in does not ask for the password again), and removing one, making new recovery codes
// or turning the company's rule off (the password, as for deleting the company).
export type ConfirmFor = 'delete_company' | 'export_company' | 'add_factor' | 'remove_factor' | 'recovery_codes' | 'factor_rule'

/** True when this request's session began within the last 10 minutes. */
export async function signedInRecently(request: Request): Promise<boolean> {
  const sid = verifyToken(extractToken(request) ?? '')?.sid
  const row = typeof sid === 'string' && sid
    ? await queryOne<{ created_at: Date | string }>('SELECT created_at FROM auth_sessions WHERE token_hash = ?', [hashSessionId(sid)])
    : null
  return !!row && Date.now() - new Date(row.created_at).getTime() <= FRESH_SIGN_IN_MS
}

/**
 * Null when this person has confirmed who they are; otherwise the answer to send. `freshIsEnough`: a sign-in within
 * the last 10 minutes stands in for the password.
 */
export async function confirmIdentity(
  request: Request,
  userId: number,
  password: unknown,
  what: ConfirmFor,
  opts: { freshIsEnough?: boolean } = {},
): Promise<NextResponse | null> {
  const user = await queryOne<{ email: string; password_hash: string | null }>('SELECT email, password_hash FROM account WHERE id = ?', [userId])
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (opts.freshIsEnough && (password == null || password === '') && (await signedInRecently(request))) return null

  if (!isPasswordLogin(user.password_hash)) {
    if (await signedInRecently(request)) return null
    return NextResponse.json({
      error: 'Your account signs in with Google. To confirm it is you, sign out, sign in again with Google, and do this within 10 minutes.',
      code: 'sign_in_again',
    }, { status: 403 })
  }

  if (typeof password !== 'string' || !password || password.length > 1024) {
    return NextResponse.json({ error: 'Type your password to confirm it is you.', field: 'password', code: 'password_needed' }, { status: 400 })
  }
  const account = await rateLimitStatus(RATE_LIMITS.loginAccount, [user.email])
  if (!account.allowed) return rateLimitResponse(account)
  if (!(await verifyPassword(password, user.password_hash!))) {
    await rateLimit(RATE_LIMITS.loginAccount, [user.email])
    await recordSecurityEvent('sign_in.failed', { userId, request, details: { method: 'password', reason: 'wrong_password', during: what } })
    return NextResponse.json({ error: 'That is not your password.', field: 'password', code: 'password_wrong' }, { status: 403 })
  }
  return null
}
