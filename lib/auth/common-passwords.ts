/**
 * The bundled list of common and breached passwords (lib/data/common-passwords.ts; source and licence there and in
 * corpus/SOURCES.md), for the server's side of the password rule. Never imported by a page: it is 450 KB.
 */
import { COMMON_PASSWORDS } from '@/lib/data/common-passwords'
import { passwordProblem } from '@/lib/password-rule'

let common: Set<string> | null = null

/** True when the password, lower-cased, is on the list. */
export function isCommonPassword(password: string): boolean {
  common ??= new Set(COMMON_PASSWORDS.split('\n'))
  return common.has(password.toLowerCase())
}

/** The whole rule, list included. */
export function serverPasswordProblem(password: string, email?: string | null, minimum?: number): string | null {
  return passwordProblem(password, { email, isCommon: isCommonPassword, minimum })
}
