/**
 * POST /api/auth/google/session — the second half of the Google sign-in
 * hand-off. /api/auth/google leaves the JWT in an httpOnly, 2-minute
 * `auth_token` cookie; /auth/callback calls this once to receive it as JSON
 * (the app's API client sends it as a Bearer header), and the response clears
 * the cookie so it cannot be replayed from the cookie jar later (for example by
 * the next person on a shared lab machine).
 *
 * SameSite=Lax keeps the cookie off cross-site POSTs, and same-origin policy
 * keeps another site from reading the response; a cross-site Fetch Metadata
 * header is refused outright as a second guard.
 */
import { NextRequest, NextResponse } from 'next/server';
import { tokenMatchesPassword, verifyToken } from '@/lib/auth';
import { sessionIsLive } from '@/lib/auth/sessions';
import { queryOne } from '@/lib/db-helpers';
import { AUTH_STEP_COOKIE, AUTH_TOKEN_COOKIE, clearAuthCookies, clearAuthStepCookie } from '../../cookies';
import { peekTicket, secondStepAnswer, SECOND_FACTOR_LOCKED } from '@/lib/auth/second-factor';
import { appUrl } from '@/lib/email';
import { setSessionCookie } from '@/lib/auth/session-cookie';

function reply(body: unknown, status: number) {
  const res = NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  clearAuthCookies(res);
  clearAuthStepCookie(res);
  return res;
}

export async function POST(request: NextRequest) {
  try {
    if (request.headers.get('sec-fetch-site') === 'cross-site') {
      return reply({ error: 'Forbidden' }, 403);
    }
    // R6.11: an account with a second factor gets its ticket back, for the callback page to ask for the code.
    const ticket = request.cookies.get(AUTH_STEP_COOKIE)?.value;
    if (ticket) {
      const t = await peekTicket(ticket);
      if (!t || t.first !== 'google') return reply({ error: 'No sign-in to complete. Try signing in again.' }, 401);
      const step = await secondStepAnswer(t.userId, ticket, appUrl(request));
      if (step.methods.length === 0) return reply({ error: SECOND_FACTOR_LOCKED, code: 'second_factor_locked' }, 403);
      return reply(step, 200);
    }
    const token = request.cookies.get(AUTH_TOKEN_COOKIE)?.value;
    const payload = token ? verifyToken(token) : null;
    if (!token || !payload?.id || typeof payload.sid !== 'string' || !payload.sid) {
      return reply({ error: 'No sign-in to complete. Try signing in again.' }, 401);
    }
    const user = await queryOne<any>(
      'SELECT id, username, email, is_active, password_hash FROM account WHERE id = ?',
      [payload.id]
    );
    // Same checks as requireAuth: active, not revoked by a hash change, and its
    // session still live (R6.2: a token without a session is never handed out).
    if (!user || !user.is_active || !tokenMatchesPassword(payload, user.password_hash) || !(await sessionIsLive(payload.sid))) {
      return reply({ error: 'No sign-in to complete. Try signing in again.' }, 401);
    }
    // The hand-off becomes the browser's session cookie (R6.10); the hand-off cookie is cleared by reply().
    const res = reply(
      { success: true, token, user: { id: user.id, username: user.username, email: user.email } },
      200
    );
    setSessionCookie(res, token, request);
    return res;
  } catch (error) {
    console.error('Google session hand-off error:', error);
    return reply({ error: 'Failed to complete sign-in' }, 500);
  }
}
