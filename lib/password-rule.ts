/**
 * The one password rule (doc 15 R6.5; SECURITY_PLAN S4), used by the pages and the server alike.
 *
 * At least 8 characters and at most 72 bytes (bcrypt reads no further, so a longer one would be cut silently); no
 * composition rules (NIST SP 800-63B §3.1.1.2: no "add a number"); not the email; not on the list of passwords seen
 * most often in breaches. The list is bundled on the server only (lib/auth/common-passwords.ts, never an outbound
 * call): a page checks the rest and shows the server's answer for that one.
 *
 * S-D3 (R6.11): a password that is all that guards an account needs 15 characters. The server passes `minimum` 15
 * for an account with no second factor that no company asks for one (lib/auth/second-factor.ts passwordMinimum).
 */
export const PASSWORD_MIN = 8
export const PASSWORD_MAX_BYTES = 72
export const PASSWORD_HINT = 'At least 8 characters. A few words together are easier to remember than symbols.'

const bytes = (s: string) => new TextEncoder().encode(s).length

/** What is wrong with a password, in words for the person, or null when it passes. */
export function passwordProblem(
  password: string,
  opts: { email?: string | null; isCommon?: (password: string) => boolean; minimum?: number } = {},
): string | null {
  if (!password) return 'Enter a password.'
  const minimum = Math.max(PASSWORD_MIN, opts.minimum ?? PASSWORD_MIN)
  if ([...password].length < minimum) {
    return minimum > PASSWORD_MIN
      ? `Use at least ${minimum} characters: your password is the only thing that signs you in. With an authenticator app or a passkey (Your account, Security), ${PASSWORD_MIN} is enough.`
      : `Use at least ${PASSWORD_MIN} characters.`
  }
  if (bytes(password) > PASSWORD_MAX_BYTES) return `Use at most ${PASSWORD_MAX_BYTES} bytes (about ${PASSWORD_MAX_BYTES} plain letters).`
  const email = (opts.email ?? '').trim().toLowerCase()
  const lower = password.toLowerCase()
  if (email && (lower === email || lower === email.split('@')[0])) return 'Do not use your email as your password.'
  if (opts.isCommon?.(password)) return 'That password is on a list of passwords seen most often in breaches. Pick another.'
  return null
}
