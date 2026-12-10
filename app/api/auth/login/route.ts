/**
 * POST /api/auth/login
 * Authenticate user and return JWT token
 *
 * Every failure before a correct password looks the same ("Invalid email or
 * password", same bcrypt cost), so the response never says whether an email
 * is registered, uses Google sign-in, or is deactivated. Only a caller who
 * knows the password learns that the account is inactive. Attempts are
 * limited per IP + email (RATE_LIMITS.login), per IP across emails
 * (loginAddress), and failed ones per account from anywhere (loginAccount).
 */

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { queryOne } from '@/lib/db-helpers';
import { verifyPassword, dummyPasswordCheck } from '@/lib/auth';
import { RATE_LIMITS, clientIp, enforceRateLimit, rateLimit, rateLimitResponse, rateLimitStatus, type RateLimitPolicy, type RateLimitResult } from '@/lib/rate-limit';
import { noteRefusal, recordSecurityEvent, type FailureReason } from '@/lib/security-events';
import { issueLink, sentWithin, verifyEmail } from '@/lib/auth/email-links';
import { appUrl, deliver, getMailer } from '@/lib/email';
import { finishSignIn } from '@/lib/auth/finish-sign-in';
import { issueTicket, secondStepAnswer, SECOND_FACTOR_LOCKED, signInNeedsSecondStep } from '@/lib/auth/second-factor';

const INVALID = 'Invalid email or password';
const UNVERIFIED = 'Confirm your email first: open the link we emailed you. If the last one is more than ten minutes old, we just sent a new one.';

export async function POST(request: NextRequest) {
  try {
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const body = json.body;
    const email = body?.email;
    const password = body?.password;

    // Validation: strings only (an object here is never a credential).
    if (
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      !email.trim() ||
      !password ||
      email.length > 254 ||
      password.length > 1024
    ) {
      return NextResponse.json({ error: 'Email and password are required' }, { status: 400 });
    }
    const normalizedEmail = email.trim();

    // Three limits, each refusing (503) if the counter is down (R6.3): 5 a minute for this address and email, 60 an
    // hour for this address across emails, and 20 failed sign-ins an hour for the account from anywhere.
    const ip = clientIp(request);
    // Each limit's first refusal in its window goes in the security log (R6.4), by address: whose account it is stays unsaid.
    let refusal: Promise<void> = Promise.resolve();
    const note = (policy: RateLimitPolicy) => (r: RateLimitResult) => { refusal = noteRefusal(policy, r, { request }); };
    const limited = (await enforceRateLimit(RATE_LIMITS.login, [ip, normalizedEmail], undefined, note(RATE_LIMITS.login)))
      ?? (await enforceRateLimit(RATE_LIMITS.loginAddress, [ip], undefined, note(RATE_LIMITS.loginAddress)));
    await refusal;
    if (limited) return limited;
    const account = await rateLimitStatus(RATE_LIMITS.loginAccount, [normalizedEmail]);
    if (!account.allowed) return rateLimitResponse(account);
    // A failed sign-in counts against the account, an email with no account the same (the wait tells nothing). Each
    // goes in the security log: the account's when there is one, else the address's, never the email typed.
    const failed = async (reason: FailureReason, userId: number | null) => {
      await rateLimit(RATE_LIMITS.loginAccount, [normalizedEmail]);
      await recordSecurityEvent('sign_in.failed', { userId, request, details: { method: 'password', reason } });
      return NextResponse.json({ error: INVALID }, { status: 401 });
    };

    // Find user by email
    const user = await queryOne<any>(
      `SELECT id, username, email, password_hash, account_type, is_active, email_verified_at
       FROM account WHERE email = ?`,
      [normalizedEmail]
    );

    if (!user) {
      await dummyPasswordCheck(password);
      return failed('no_account', null);
    }

    // Password first: account state is only disclosed to its owner.
    const validPassword = await verifyPassword(password, user.password_hash);
    if (!validPassword) {
      return failed('wrong_password', user.id);
    }

    if (!user.is_active) {
      await recordSecurityEvent('sign_in.failed', { userId: user.id, request, details: { method: 'password', reason: 'inactive' } });
      return NextResponse.json(
        { error: 'Account is inactive. Please contact support.' },
        { status: 403 }
      );
    }

    // A password sign-up opens from its emailed link (R6.5). Its owner (who knows the password) is told so, and sent a
    // fresh link unless one went in the last ten minutes.
    if (user.email_verified_at == null) {
      await recordSecurityEvent('sign_in.failed', { userId: user.id, request, details: { method: 'password', reason: 'unverified' } });
      const mailer = getMailer();
      const base = appUrl(request);
      if (mailer && base && !(await sentWithin(user.id, 'verify_email', 10 * 60 * 1000))) {
        const room = await rateLimit(RATE_LIMITS.emailTo, [String(user.email).toLowerCase()]);
        if (room.allowed) deliver(mailer, verifyEmail(user.email, base, await issueLink(user.id, 'verify_email')));
      }
      return NextResponse.json({ error: UNVERIFIED, code: 'email_unverified' }, { status: 403 });
    }

    // R6.11: with a second factor, the right password earns a 5-minute ticket, not a session. The ticket and a code
    // (or a recovery code, or a passkey) open it at POST /api/auth/second-step.
    if (await signInNeedsSecondStep(user.id)) {
      const ticket = await issueTicket(user.id, 'password');
      const step = await secondStepAnswer(user.id, ticket, appUrl(request));
      if (step.methods.length === 0) {
        await recordSecurityEvent('sign_in.failed', { userId: user.id, request, details: { method: 'password', reason: 'factor_locked' } });
        return NextResponse.json({ error: SECOND_FACTOR_LOCKED, code: 'second_factor_locked' }, { status: 403 });
      }
      return NextResponse.json(step, { headers: { 'Cache-Control': 'no-store' } });
    }

    // The session, its token (bound to this password hash: a change revokes it) and the browser's cookie.
    return finishSignIn(user, request, { first: 'password' });

  } catch (error: any) {
    console.error('Login error:', error);
    return NextResponse.json({ error: 'Failed to login' }, { status: 500 });
  }
}
