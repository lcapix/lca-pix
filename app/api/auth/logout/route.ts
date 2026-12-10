/**
 * POST /api/auth/logout — expire the auth cookies, and end the session.
 *
 * A bearer token with a session id ends that session. `{ "scope": "others" }`
 * ends every other session and keeps this one: a password change does that.
 * Cookies are always expired. No authentication is required to clear them.
 */
import { NextRequest, NextResponse } from 'next/server';
import { extractToken, verifyToken } from '@/lib/auth';
import { revokeOtherSessions, revokeSession } from '@/lib/auth/sessions';
import { recordSecurityEvent } from '@/lib/security-events';
import { clearAuthCookies } from '../cookies';
import { clearSessionCookie } from '@/lib/auth/session-cookie';

export async function POST(request: NextRequest) {
  let others = false
  const text = await request.text()
  if (text.trim()) {
    try {
      others = JSON.parse(text)?.scope === 'others'
    } catch {
      others = false
    }
  }
  // The Bearer header (API clients), else the browser's session cookie (R6.10).
  const token = extractToken(request) ?? ''
  const payload = token ? verifyToken(token) : null
  if (payload?.sid && payload.id) {
    // Each in the security log (R6.4), when it ended something: a second sign-out of the same session is not news.
    if (others) {
      const ended = await revokeOtherSessions(payload.id, payload.sid)
      if (ended) await recordSecurityEvent('sessions.ended', { userId: payload.id, request, details: { reason: 'others', sessions: ended } })
    } else if (await revokeSession(payload.sid, 'sign-out')) {
      await recordSecurityEvent('sign_out', { userId: payload.id, request })
    }
  }
  const res = NextResponse.json({ success: true }, { headers: { 'Cache-Control': 'no-store' } });
  clearAuthCookies(res);
  // Ending the other sessions keeps this one, so its cookie stays.
  if (!others) clearSessionCookie(res, request);
  return res;
}
