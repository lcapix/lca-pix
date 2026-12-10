/**
 * A verified Google identity takes over a password account with the same email (S-D2): the password is replaced by the
 * Google-only marker, which kills it and, through pv, every session signed with it; a sign-up still waiting on its
 * emailed link is confirmed too, since Google has confirmed the address.
 *
 * R6.11: an account with a second factor switches only once the second step is passed as well (POST
 * /api/auth/second-step with a Google ticket), so Google's yes alone never ends the holder's password or sessions.
 */
import { execute } from '@/lib/db-helpers'
import { OAUTH_ONLY_PASSWORD_HASH } from '@/lib/auth'

export async function switchToGoogle(userId: number): Promise<void> {
  await execute('UPDATE account SET password_hash = ?, email_verified_at = COALESCE(email_verified_at, now()) WHERE id = ?', [
    OAUTH_ONLY_PASSWORD_HASH,
    userId,
  ])
}
