/**
 * POST /api/auth/verify-email
 * Finish a sign-up (doc 15 R6.5): the emailed link's token, and the password chosen at sign-up.
 *
 * Body: { token, password }. Asking for the password as well as the link is what stops someone who signs up with
 * another person's email from getting in when that person opens the link: they would have to type a password only
 * the impostor knows. A wrong password counts as a failed sign-in (RATE_LIMITS.loginAccount) and leaves the link
 * working. On success the email is confirmed, a session opens (as a sign-in does) and onboarding follows.
 * Limited per address (loginAddress), failing closed. A link that does not work answers the same however it fails
 * (unknown, used, expired, or its account switched off).
 */
import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { execute, queryOne } from '@/lib/db-helpers';
import { createToken, verifyPassword } from '@/lib/auth';
import { consumeLink, peekLink } from '@/lib/auth/email-links';
import { openSession } from '@/lib/auth/sessions';
import { RATE_LIMITS, clientIp, enforceRateLimit, rateLimit, rateLimitResponse, rateLimitStatus, type RateLimitResult } from '@/lib/rate-limit';
import { noteRefusal, recordSecurityEvent } from '@/lib/security-events';
import { setSessionCookie } from '@/lib/auth/session-cookie';

const LINK_DEAD = 'This link no longer works: it was used, it expired, or a newer one was sent. Log in, and we will email you a new one.';

export async function POST(request: NextRequest) {
  try {
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const token = json.body?.token;
    const password = json.body?.password;
    if (typeof token !== 'string' || typeof password !== 'string' || !token || !password || password.length > 1024) {
      return NextResponse.json({ error: 'The link and your password are both needed.' }, { status: 400 });
    }

    let seen: RateLimitResult | null = null;
    const limited = await enforceRateLimit(RATE_LIMITS.loginAddress, [clientIp(request)], undefined, (r) => { seen = r; });
    if (seen) await noteRefusal(RATE_LIMITS.loginAddress, seen, { request });
    if (limited) return limited;

    const userId = await peekLink(token, 'verify_email');
    const user = userId
      ? await queryOne<any>('SELECT id, username, email, password_hash, account_type, is_active FROM account WHERE id = ?', [userId])
      : null;
    if (!user || !user.is_active) return NextResponse.json({ error: LINK_DEAD, code: 'link_dead' }, { status: 400 });

    const account = await rateLimitStatus(RATE_LIMITS.loginAccount, [user.email]);
    if (!account.allowed) return rateLimitResponse(account);
    if (!(await verifyPassword(password, user.password_hash))) {
      await rateLimit(RATE_LIMITS.loginAccount, [user.email]);
      await recordSecurityEvent('sign_in.failed', { userId: user.id, request, details: { method: 'password', reason: 'wrong_password' } });
      return NextResponse.json({ error: 'That is not the password this account was created with. Try again.', field: 'password' }, { status: 400 });
    }

    // Used once: if two tabs race, one wins and the other reads the link as used.
    if ((await consumeLink(token, 'verify_email')) !== Number(user.id)) {
      return NextResponse.json({ error: LINK_DEAD, code: 'link_dead' }, { status: 400 });
    }
    await execute('UPDATE account SET email_verified_at = COALESCE(email_verified_at, now()) WHERE id = ?', [user.id]);
    await recordSecurityEvent('email.verified', { userId: user.id, request });

    const sid = await openSession(user.id, request.headers.get('user-agent'));
    const session = createToken({ id: user.id, email: user.email, account_type: user.account_type, sid }, user.password_hash);
    await recordSecurityEvent('sign_in', { userId: user.id, request, details: { method: 'password' } });
    const res = NextResponse.json({
      success: true,
      user: { id: user.id, username: user.username, email: user.email, account_type: user.account_type },
      token: session,
    });
    setSessionCookie(res, session, request);
    return res;
  } catch (error: any) {
    console.error('Verify email error:', error);
    return NextResponse.json({ error: 'Could not confirm the email' }, { status: 500 });
  }
}
