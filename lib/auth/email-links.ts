/**
 * Emailed links for confirming an email and resetting a password (doc 15 R6.5; table auth_tokens, migrate-290).
 *
 * A link carries 32 random bytes; the table keeps only their SHA-256, so a copy of the database opens nothing. Each
 * link works once and expires (a day to confirm an email, an hour to reset a password). Issuing a link retires the
 * person's older unused links of the same kind, so only the newest email works.
 */
import { createHash, randomBytes } from 'node:crypto'
import { execute, query, queryOne } from '@/lib/db-helpers'
import { composeEmail, type OutgoingEmail } from '@/lib/email'

// R6.11 keeps two more kinds of one-use token here, never emailed: the ticket between a sign-in's first step and its
// second (by password or by Google), and the challenge a new passkey signs (lib/auth/second-factor.ts).
export type LinkPurpose = 'verify_email' | 'reset_password' | 'step_password' | 'step_google' | 'passkey_new'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
export const LINK_LIFETIME_MS: Record<LinkPurpose, number> = {
  verify_email: 24 * HOUR,
  reset_password: HOUR,
  step_password: 5 * MINUTE,
  step_google: 5 * MINUTE,
  passkey_new: 5 * MINUTE,
}

const TOKEN = /^[A-Za-z0-9_-]{43}$/
const hashOf = (raw: string) => createHash('sha256').update(raw).digest('hex')

/** A new link's token for this person (only its hash is stored); older unused ones of this kind stop working. */
export async function issueLink(userId: number, purpose: LinkPurpose): Promise<string> {
  const raw = randomBytes(32).toString('base64url')
  await execute(`UPDATE auth_tokens SET used_at = now() WHERE user_id = ? AND purpose = ? AND used_at IS NULL`, [userId, purpose])
  await execute(
    `INSERT INTO auth_tokens (user_id, purpose, token_hash, expires_at) VALUES (?, ?, ?, now() + (? * interval '1 millisecond'))`,
    [userId, purpose, hashOf(raw), LINK_LIFETIME_MS[purpose]],
  )
  // Old rows (used or expired a month ago) go as new ones come.
  await execute(`DELETE FROM auth_tokens WHERE user_id = ? AND expires_at < now() - interval '30 days'`, [userId])
  return raw
}

/** The account a link belongs to while it still works (unused, unexpired), without using it. */
export async function peekLink(raw: unknown, purpose: LinkPurpose): Promise<number | null> {
  if (typeof raw !== 'string' || !TOKEN.test(raw)) return null
  const row = await queryOne<{ user_id: number }>(
    `SELECT user_id FROM auth_tokens WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > now()`,
    [hashOf(raw), purpose],
  )
  return row ? Number(row.user_id) : null
}

/** Use a link: the account it belongs to, or null when it no longer works. Two at once: one wins. */
export async function consumeLink(raw: unknown, purpose: LinkPurpose): Promise<number | null> {
  if (typeof raw !== 'string' || !TOKEN.test(raw)) return null
  const row = await queryOne<{ user_id: number }>(
    `WITH used AS (
       UPDATE auth_tokens SET used_at = now()
        WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > now()
        RETURNING user_id)
     SELECT user_id FROM used`,
    [hashOf(raw), purpose],
  )
  return row ? Number(row.user_id) : null
}

/** True when this person was sent a link of this kind within the last `ms` (so a login does not resend every time). */
export async function sentWithin(userId: number, purpose: LinkPurpose, ms: number): Promise<boolean> {
  const rows = await query<{ n: number }>(
    `SELECT 1 AS n FROM auth_tokens WHERE user_id = ? AND purpose = ? AND created_at > now() - (? * interval '1 millisecond') LIMIT 1`,
    [userId, purpose, ms],
  )
  return rows.length > 0
}

/** Retire every unused link of this kind for the person (a password reset ends the other reset links). */
export async function retireLinks(userId: number, purpose: LinkPurpose): Promise<void> {
  await execute(`UPDATE auth_tokens SET used_at = now() WHERE user_id = ? AND purpose = ? AND used_at IS NULL`, [userId, purpose])
}

// ── The emails ──────────────────────────────────────────────────────────────────────────────────────────────────────

export const linkUrl = (base: string, page: string, raw: string) => `${base}${page}?token=${encodeURIComponent(raw)}`

export function verifyEmail(to: string, base: string, raw: string): OutgoingEmail {
  return composeEmail(to, 'verify_email', 'Confirm your email for LCAPIX', [
    'Someone, most likely you, created an LCAPIX account with this email.',
    `To finish, open this link and type the password you chose: ${linkUrl(base, '/auth/verify', raw)}`,
    'The link works once, for 24 hours. If you did not sign up, ignore this email: nothing opens without the link and the password.',
  ])
}

export function accountExistsEmail(to: string, base: string): OutgoingEmail {
  return composeEmail(to, 'account_exists', 'You already have an LCAPIX account', [
    'Someone tried to create an LCAPIX account with this email, but it already has one.',
    `If it was you, log in at ${base}/auth/login, or set a new password at ${base}/auth/forgot.`,
    'If it was not you, you can ignore this email. Nothing about your account changed.',
  ])
}

export function resetEmail(to: string, base: string, raw: string): OutgoingEmail {
  return composeEmail(to, 'reset_password', 'Reset your LCAPIX password', [
    'Someone, most likely you, asked to reset the password for the LCAPIX account with this email.',
    `To choose a new password, open this link: ${linkUrl(base, '/auth/reset', raw)}`,
    'The link works once, for an hour. If you did not ask, ignore this email: your password stays as it is.',
  ])
}

export function resetGoogleEmail(to: string, base: string): OutgoingEmail {
  return composeEmail(to, 'reset_google', 'Your LCAPIX account signs in with Google', [
    'Someone, most likely you, asked to reset the password for the LCAPIX account with this email.',
    `This account signs in with Google, so it has no LCAPIX password to reset. Use "Continue with Google" at ${base}/auth/login.`,
    'If you did not ask, you can ignore this email.',
  ])
}

export function passwordChangedEmail(to: string, base: string, how: 'changed' | 'reset'): OutgoingEmail {
  return composeEmail(to, 'password_changed', 'Your LCAPIX password was changed', [
    how === 'reset'
      ? 'The password for your LCAPIX account was just reset from an emailed link, and every session was signed out.'
      : 'The password for your LCAPIX account was just changed, and every other session was signed out.',
    `If this was not you, set a new password now at ${base}/auth/forgot and tell your company's owner.`,
  ])
}

/** A notice when the account's second factor changes (R6.11; NIST SP 800-63B §6.1.2.2: tell the person). */
export function secondFactorEmail(to: string, base: string, what: 'added_app' | 'added_passkey' | 'removed' | 'recovery_codes' | 'disabled'): OutgoingEmail {
  const said: Record<typeof what, [string, string]> = {
    added_app: ['An authenticator app was added to your LCAPIX account', 'An authenticator app was just added to your LCAPIX account, and every other session was signed out.'],
    added_passkey: ['A passkey was added to your LCAPIX account', 'A passkey was just added to your LCAPIX account.'],
    removed: ['A second factor was removed from your LCAPIX account', 'A second factor (an authenticator app or a passkey) was just removed from your LCAPIX account.'],
    recovery_codes: ['New recovery codes for your LCAPIX account', 'Ten new recovery codes were just made for your LCAPIX account; the old ones stopped working.'],
    disabled: ['Your LCAPIX authenticator app was turned off', 'Your authenticator app was turned off for your LCAPIX account after 100 wrong codes in a row. Sign in with a passkey or a recovery code, then set the app up again.'],
  }
  const [subject, first] = said[what]
  return composeEmail(to, 'second_factor', subject, [
    first,
    `If this was not you, set a new password now at ${base}/auth/forgot and tell your company's owner.`,
  ])
}
