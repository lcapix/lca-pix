/**
 * The one password rule (doc 15 R6.5; SECURITY_PLAN S4), used by the pages and the server alike.
 *
 * At least 8 characters and at most 72 bytes (bcrypt reads no further, so a longer one would be cut silently); no
 * composition rules (NIST SP 800-63B §3.1.1.2: no "add a number"); not the email; not on the list of passwords seen
 * most often in breaches. The list is bundled on the server only (lib/auth/common-passwords.ts, never an outbound
 * call): a page checks the rest and shows the server's answer for that one. S-D3's 15 characters for members without
 * a second factor arrives with the second factor (R6.11).
 */
export const PASSWORD_MIN = 8
export const PASSWORD_MAX_BYTES = 72
export const PASSWORD_HINT = 'At least 8 characters. A few words together are easier to remember than symbols.'

const bytes = (s: string) => new TextEncoder().encode(s).length

/** What is wrong with a password, in words for the person, or null when it passes. */
export function passwordProblem(
  password: string,
  opts: { email?: string | null; isCommon?: (password: string) => boolean } = {},
): string | null {
  if (!password) return 'Enter a password.'
  if ([...password].length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`
  if (bytes(password) > PASSWORD_MAX_BYTES) return `Use at most ${PASSWORD_MAX_BYTES} bytes (about ${PASSWORD_MAX_BYTES} plain letters).`
  const email = (opts.email ?? '').trim().toLowerCase()
  const lower = password.toLowerCase()
  if (email && (lower === email || lower === email.split('@')[0])) return 'Do not use your email as your password.'
  if (opts.isCommon?.(password)) return 'That password is on a list of passwords seen most often in breaches. Pick another.'
  return null
}
