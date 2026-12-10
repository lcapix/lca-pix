/**
 * POST /api/auth/password/reset
 * Choose a new password from an emailed link (doc 15 R6.5, gap 6).
 *
 * Body: { token, password }. The new password follows the one rule; a refusal leaves the link working. On success
 * the password changes, the email counts as confirmed (the link proved it), every session ends, every other reset
 * link stops working, and a notice goes to the email. No session opens here: the person logs in with the new
 * password, so a reset never skips a sign-in step (the second factor, R6.11; ASVS 6.4.3). Limited per address
 * (passwordLinks), failing closed. A link that does not work answers the same however it fails.
 */
import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { execute, queryOne } from '@/lib/db-helpers';
import { hashPassword } from '@/lib/auth';
import { serverPasswordProblem } from '@/lib/auth/common-passwords';
import { passwordMinimum } from '@/lib/auth/second-factor';
import { consumeLink, passwordChangedEmail, peekLink, retireLinks } from '@/lib/auth/email-links';
import { revokeAllSessions } from '@/lib/auth/sessions';
import { appUrl, deliver, getMailer } from '@/lib/email';
import { RATE_LIMITS, clientIp, enforceRateLimit, type RateLimitResult } from '@/lib/rate-limit';
import { noteRefusal, recordSecurityEvent } from '@/lib/security-events';

const LINK_DEAD = 'This link no longer works: it was used, it expired (they last an hour), or a newer one was sent. Ask for a new one.';

export async function POST(request: NextRequest) {
  try {
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const token = json.body?.token;
    const password = json.body?.password;
    if (typeof token !== 'string' || typeof password !== 'string' || !token) {
      return NextResponse.json({ error: 'The link and a new password are both needed.' }, { status: 400 });
    }

    let seen: RateLimitResult | null = null;
    const limited = await enforceRateLimit(RATE_LIMITS.passwordLinks, [clientIp(request)], undefined, (r) => { seen = r; });
    if (seen) await noteRefusal(RATE_LIMITS.passwordLinks, seen, { request });
    if (limited) return limited;

    const userId = await peekLink(token, 'reset_password');
    const user = userId ? await queryOne<any>('SELECT id, email, is_active FROM account WHERE id = ?', [userId]) : null;
    if (!user || !user.is_active) return NextResponse.json({ error: LINK_DEAD, code: 'link_dead' }, { status: 400 });

    // S-D3 (R6.11): 15 characters when the password is all that guards the account.
    const problem = serverPasswordProblem(password, user.email, await passwordMinimum(Number(user.id)));
    if (problem) return NextResponse.json({ error: problem, field: 'password' }, { status: 400 });

    if ((await consumeLink(token, 'reset_password')) !== Number(user.id)) {
      return NextResponse.json({ error: LINK_DEAD, code: 'link_dead' }, { status: 400 });
    }
    const hash = await hashPassword(password);
    await execute('UPDATE account SET password_hash = ?, email_verified_at = COALESCE(email_verified_at, now()) WHERE id = ?', [hash, user.id]);
    await retireLinks(Number(user.id), 'reset_password');
    const ended = await revokeAllSessions(Number(user.id), 'password-reset');
    await recordSecurityEvent('password.reset', { userId: user.id, request, details: { sessions_ended: ended } });

    const mailer = getMailer();
    const base = appUrl(request);
    if (mailer && base) deliver(mailer, passwordChangedEmail(user.email, base, 'reset'));
    return NextResponse.json({ success: true, message: 'Your password is changed, and every session was signed out. Log in with the new one.' });
  } catch (error: any) {
    console.error('Reset password error:', error);
    return NextResponse.json({ error: 'Could not change the password' }, { status: 500 });
  }
}
