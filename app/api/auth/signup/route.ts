/**
 * POST /api/auth/signup
 * Start a new account (doc 15 R6.5): the account opens only from the link emailed to it.
 *
 * Body: { email, password, full_name? }. The username is derived here from the email (unique, suffixed on collision);
 * a client-sent `username` is ignored. The password follows the one rule (lib/password-rule.ts, the common list
 * included); a refusal says which rule, never anything about the email.
 *
 * The answer is the same 202, "check your email", whether or not the email has an account, and the work is the same
 * (one password hash, one email after the reply):
 * - no account: one is made, not yet confirmed (email_verified_at NULL), and the email carries its link;
 * - an account still waiting on its link: a fresh link (its password stays the one first chosen; a forgotten one is
 *   reset by email);
 * - a confirmed account: an email saying it already exists, with the way to log in or reset.
 * Limited to RATE_LIMITS.signup per address and RATE_LIMITS.emailTo per recipient, both failing closed. With no way
 * to send email (production without Resend), 503: nobody could ever open the account.
 */

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { insert, queryOne } from '@/lib/db-helpers';
import { hashPassword, generateUniqueUsername, isDuplicateKeyError, isPasswordLogin } from '@/lib/auth';
import { serverPasswordProblem } from '@/lib/auth/common-passwords';
import { accountExistsEmail, issueLink, verifyEmail } from '@/lib/auth/email-links';
import { EMAIL_NOT_SET_UP, appUrl, deliver, getMailer } from '@/lib/email';
import { RATE_LIMITS, clientIp, enforceRateLimit, type RateLimitPolicy, type RateLimitResult } from '@/lib/rate-limit';
import { noteRefusal, recordSecurityEvent } from '@/lib/security-events';

// Same shape the account table's chk_email_format constraint enforces.
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const CHECK_EMAIL =
  'Check your email. We sent a link to finish creating your account; it works for 24 hours. If the email already has an account, we sent the way to log in instead.';

function bad(error: string, field?: 'email' | 'password') {
  return NextResponse.json(field ? { error, field } : { error }, { status: 400 });
}

export async function POST(request: NextRequest) {
  try {
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const body = json.body;
    const { email, password } = body ?? {};
    const fullNameRaw = body?.full_name;

    // Validation
    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
      return bad('Email and password are required');
    }
    if (fullNameRaw !== undefined && fullNameRaw !== null && typeof fullNameRaw !== 'string') {
      return bad('Name must be text');
    }
    const normalizedEmail = email.trim();
    if (normalizedEmail.length > 100 || !EMAIL_RE.test(normalizedEmail)) {
      return bad('Please enter a valid email address', 'email');
    }
    const problem = serverPasswordProblem(password, normalizedEmail);
    if (problem) return bad(problem, 'password');
    const fullName = typeof fullNameRaw === 'string' ? fullNameRaw.trim().slice(0, 120) || null : null;

    let refusal: Promise<void> = Promise.resolve();
    const note = (policy: RateLimitPolicy) => (r: RateLimitResult) => { refusal = noteRefusal(policy, r, { request }); };
    const limited = (await enforceRateLimit(RATE_LIMITS.signup, [clientIp(request)], undefined, note(RATE_LIMITS.signup)))
      ?? (await enforceRateLimit(RATE_LIMITS.emailTo, [normalizedEmail.toLowerCase()], undefined, note(RATE_LIMITS.emailTo)));
    await refusal;
    if (limited) return limited;

    const mailer = getMailer();
    const base = appUrl(request);
    if (!mailer || !base) return NextResponse.json({ error: EMAIL_NOT_SET_UP }, { status: 503 });

    // The same work whichever way it goes: one hash, then one email after the reply.
    const password_hash = await hashPassword(password);
    const existing = await queryOne<any>(
      'SELECT id, password_hash, is_active, email_verified_at FROM account WHERE email = ?',
      [normalizedEmail],
    );
    if (existing) {
      await toExisting(existing, normalizedEmail, base, mailer);
      return checkEmail();
    }

    // Insert, retrying the username if another signup takes it first.
    let userId = 0;
    for (let attempt = 0; attempt < 3 && !userId; attempt++) {
      const username = await generateUniqueUsername(normalizedEmail);
      try {
        userId = await insert(
          `INSERT INTO account (username, full_name, email, password_hash, account_type, is_active, email_verified_at)
           VALUES (?, ?, ?, ?, 'user', 1, NULL)`,
          [username, fullName, normalizedEmail, password_hash]
        );
      } catch (err: any) {
        if (isDuplicateKeyError(err, 'email')) {
          // Another sign-up for this email won the race: answer as for an existing account.
          const raced = await queryOne<any>('SELECT id, password_hash, is_active, email_verified_at FROM account WHERE email = ?', [normalizedEmail]);
          if (raced) await toExisting(raced, normalizedEmail, base, mailer);
          return checkEmail();
        }
        if (isDuplicateKeyError(err, 'username')) continue;
        throw err;
      }
    }
    if (!userId) throw new Error('could not allocate a unique username');

    const raw = await issueLink(userId, 'verify_email');
    deliver(mailer, verifyEmail(normalizedEmail, base, raw));
    await recordSecurityEvent('sign_up', { userId, request, details: { method: 'password' } });
    return checkEmail();
  } catch (error: any) {
    console.error('Signup error:', error);
    return NextResponse.json({ error: 'Failed to create account' }, { status: 500 });
  }
}

/** An email that already has an account: a fresh link while it waits on one, else "you already have an account". */
async function toExisting(
  existing: { id: number; password_hash: string; is_active: number; email_verified_at: unknown },
  email: string,
  base: string,
  mailer: NonNullable<ReturnType<typeof getMailer>>,
) {
  if (!existing.is_active) return;
  if (existing.email_verified_at == null && isPasswordLogin(existing.password_hash)) {
    const raw = await issueLink(Number(existing.id), 'verify_email');
    deliver(mailer, verifyEmail(email, base, raw));
    return;
  }
  deliver(mailer, accountExistsEmail(email, base));
}

function checkEmail() {
  return NextResponse.json({ success: true, check_email: true, message: CHECK_EMAIL }, { status: 202 });
}
