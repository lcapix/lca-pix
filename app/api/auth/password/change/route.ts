/**
 * POST /api/auth/password/change
 * Change your password while signed in (doc 15 R6.5; SECURITY_PLAN S4).
 *
 * Body: { current_password, new_password }. The current password is required; a wrong one counts as a failed
 * sign-in on the account (RATE_LIMITS.loginAccount, failing closed) and answers 400, never 401 (a 401 signs the page
 * out). The new one follows the one rule and must differ. On success every other session ends; this one carries on
 * with a new token (the old one stops working with the old password), and a notice goes to the email. An account
 * that signs in with Google has no password here.
 */
import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { execute, queryOne } from '@/lib/db-helpers';
import { createToken, extractToken, hashPassword, isPasswordLogin, requireAuth, verifyPassword, verifyToken } from '@/lib/auth';
import { isAuthError } from '@/lib/route-guard';
import { serverPasswordProblem } from '@/lib/auth/common-passwords';
import { passwordMinimum } from '@/lib/auth/second-factor';
import { passwordChangedEmail } from '@/lib/auth/email-links';
import { revokeOtherSessions } from '@/lib/auth/sessions';
import { appUrl, deliver, getMailer } from '@/lib/email';
import { RATE_LIMITS, rateLimit, rateLimitResponse, rateLimitStatus } from '@/lib/rate-limit';
import { recordSecurityEvent } from '@/lib/security-events';
import { setSessionCookie } from '@/lib/auth/session-cookie';

export async function POST(request: NextRequest) {
  try {
    const userId = await requireAuth(request);
    const sid = verifyToken(extractToken(request) ?? '')?.sid as string;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const current = json.body?.current_password;
    const next = json.body?.new_password;
    if (typeof current !== 'string' || typeof next !== 'string' || !current || current.length > 1024) {
      return NextResponse.json({ error: 'Your current password and a new one are both needed.' }, { status: 400 });
    }

    const user = await queryOne<any>('SELECT id, email, password_hash, account_type FROM account WHERE id = ?', [userId]);
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (!isPasswordLogin(user.password_hash)) {
      return NextResponse.json({ error: 'Your account signs in with Google, so it has no LCAPIX password to change.' }, { status: 400 });
    }

    const account = await rateLimitStatus(RATE_LIMITS.loginAccount, [user.email]);
    if (!account.allowed) return rateLimitResponse(account);
    if (!(await verifyPassword(current, user.password_hash))) {
      await rateLimit(RATE_LIMITS.loginAccount, [user.email]);
      await recordSecurityEvent('sign_in.failed', { userId, request, details: { method: 'password', reason: 'wrong_password', during: 'password_change' } });
      return NextResponse.json({ error: 'Your current password is not right.', field: 'current_password' }, { status: 400 });
    }
    // S-D3 (R6.11): 15 characters when the password is all that guards the account.
    const problem = serverPasswordProblem(next, user.email, await passwordMinimum(userId));
    if (problem) return NextResponse.json({ error: problem, field: 'new_password' }, { status: 400 });
    if (next === current) return NextResponse.json({ error: 'The new password is the same as the current one.', field: 'new_password' }, { status: 400 });

    const hash = await hashPassword(next);
    await execute('UPDATE account SET password_hash = ? WHERE id = ?', [hash, userId]);
    const ended = await revokeOtherSessions(userId, sid);
    const token = createToken({ id: userId, email: user.email, account_type: user.account_type, sid }, hash);
    await recordSecurityEvent('password.changed', { userId, request, details: { sessions_ended: ended } });

    const mailer = getMailer();
    const base = appUrl(request);
    if (mailer && base) deliver(mailer, passwordChangedEmail(user.email, base, 'changed'));
    // The new token replaces the old one in the browser's cookie too: the old one names the old password (R6.10).
    const res = NextResponse.json({ success: true, token, sessions_ended: ended });
    setSessionCookie(res, token, request);
    return res;
  } catch (error: any) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    console.error('Change password error:', error);
    return NextResponse.json({ error: 'Could not change the password' }, { status: 500 });
  }
}
