/**
 * POST /api/auth/password/forgot
 * Ask for a password reset link (doc 15 R6.5, gap 6).
 *
 * Body: { email }. The answer is the same 202 whether or not the email has an account, and the email goes after the
 * reply, so the time taken says nothing either. An account with a password gets a reset link (an hour, once); one
 * that signs in with Google gets an email saying so; a switched-off account or no account gets nothing. Limited per
 * address (passwordLinks) and per recipient (emailTo), both failing closed.
 */
import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { queryOne } from '@/lib/db-helpers';
import { isPasswordLogin } from '@/lib/auth';
import { issueLink, resetEmail, resetGoogleEmail } from '@/lib/auth/email-links';
import { EMAIL_NOT_SET_UP, appUrl, deliver, getMailer } from '@/lib/email';
import { RATE_LIMITS, clientIp, enforceRateLimit, type RateLimitPolicy, type RateLimitResult } from '@/lib/rate-limit';
import { noteRefusal, recordSecurityEvent } from '@/lib/security-events';

const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const SENT = 'If an account uses that email, we sent it a link to choose a new password. The link works once, for an hour.';

export async function POST(request: NextRequest) {
  try {
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const raw = json.body?.email;
    const email = typeof raw === 'string' ? raw.trim() : '';
    if (!email || email.length > 100 || !EMAIL_RE.test(email)) {
      return NextResponse.json({ error: 'Enter an email like you@company.com.', field: 'email' }, { status: 400 });
    }

    let refusal: Promise<void> = Promise.resolve();
    const note = (policy: RateLimitPolicy) => (r: RateLimitResult) => { refusal = noteRefusal(policy, r, { request }); };
    const limited = (await enforceRateLimit(RATE_LIMITS.passwordLinks, [clientIp(request)], undefined, note(RATE_LIMITS.passwordLinks)))
      ?? (await enforceRateLimit(RATE_LIMITS.emailTo, [email.toLowerCase()], undefined, note(RATE_LIMITS.emailTo)));
    await refusal;
    if (limited) return limited;

    const mailer = getMailer();
    const base = appUrl(request);
    if (!mailer || !base) return NextResponse.json({ error: EMAIL_NOT_SET_UP }, { status: 503 });

    const user = await queryOne<any>('SELECT id, email, password_hash, is_active FROM account WHERE email = ?', [email]);
    if (user && user.is_active) {
      const google = !isPasswordLogin(user.password_hash);
      if (google) deliver(mailer, resetGoogleEmail(user.email, base));
      else deliver(mailer, resetEmail(user.email, base, await issueLink(Number(user.id), 'reset_password')));
      await recordSecurityEvent('password.reset_requested', { userId: user.id, request, details: { method: google ? 'google' : 'password' } });
    }
    return NextResponse.json({ success: true, message: SENT }, { status: 202 });
  } catch (error: any) {
    console.error('Forgot password error:', error);
    return NextResponse.json({ error: 'Could not send the link' }, { status: 500 });
  }
}
