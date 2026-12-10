/**
 * The last step of every sign-in (doc 15 R6.11): open the server session, sign the token bound to it, record the
 * sign-in, and hand the browser its httpOnly session cookie (R6.10). The password route ends here when the account has
 * no second factor; the second-step route ends here once the code, recovery code or passkey is right.
 */
import { NextResponse } from 'next/server'
import { createToken } from '@/lib/auth'
import { openSession } from '@/lib/auth/sessions'
import { setSessionCookie } from '@/lib/auth/session-cookie'
import { recordSecurityEvent } from '@/lib/security-events'

export interface SigningIn {
  id: number
  username: string | null
  email: string
  account_type: 'user' | 'admin'
  password_hash: string | null
}

export async function finishSignIn(
  user: SigningIn,
  request: Request,
  how: { first: 'password' | 'google'; second?: 'app' | 'recovery' | 'passkey' },
): Promise<NextResponse> {
  const sid = await openSession(user.id, request.headers.get('user-agent'))
  const token = createToken({ id: user.id, email: user.email, account_type: user.account_type, sid }, user.password_hash ?? '')
  await recordSecurityEvent('sign_in', { userId: user.id, request, details: { method: how.first, ...(how.second ? { second: how.second } : {}) } })
  // The browser keeps the session in an httpOnly cookie (R6.10); API clients use the token in the answer.
  const res = NextResponse.json(
    { success: true, user: { id: user.id, username: user.username, email: user.email, account_type: user.account_type }, token },
    { headers: { 'Cache-Control': 'no-store' } },
  )
  setSessionCookie(res, token, request)
  return res
}
