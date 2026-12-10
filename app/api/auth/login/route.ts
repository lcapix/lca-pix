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
import { verifyPassword, dummyPasswordCheck, createToken } from '@/lib/auth';
import { openSession } from '@/lib/auth/sessions';
import { RATE_LIMITS, clientIp, enforceRateLimit, rateLimit, rateLimitResponse, rateLimitStatus, type RateLimitPolicy, type RateLimitResult } from '@/lib/rate-limit';
import { noteRefusal, recordSecurityEvent, type FailureReason } from '@/lib/security-events';

const INVALID = 'Invalid email or password';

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
      `SELECT id, username, email, password_hash, account_type, is_active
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

    // Create JWT token (bound to this password hash: a change revokes it)
    const sid = await openSession(user.id, request.headers.get('user-agent'))
    const token = createToken(
      { id: user.id, email: user.email, account_type: user.account_type, sid },
      user.password_hash
    );
    await recordSecurityEvent('sign_in', { userId: user.id, request, details: { method: 'password' } });

    return NextResponse.json({
      success: true,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        account_type: user.account_type,
      },
      token,
    });

  } catch (error: any) {
    console.error('Login error:', error);
    return NextResponse.json({ error: 'Failed to login' }, { status: 500 });
  }
}
