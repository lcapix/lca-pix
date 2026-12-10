/**
 * One-time codes from an authenticator app (doc 15 R6.11, SECURITY_PLAN S5): RFC 6238 time steps over RFC 4226 HOTP,
 * as every authenticator app makes them by default (SHA-1, 30-second steps, 6 digits). No package: HMAC from
 * node:crypto. The secret is 20 random bytes (RFC 4226 §4 asks for 160 bits), shown to the person once as base32.
 *
 * A code is accepted for its own 30-second step or one step either side (a phone clock a little off), and only for a
 * step later than the last one accepted, so a code that worked once never works again (S5: replay refused).
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export const STEP_SECONDS = 30
export const DIGITS = 6
/** Steps either side of now that still count: one, as S5 sets (drift of one step accepted, two refused). */
export const DRIFT_STEPS = 1
export const ISSUER = 'LCAPIX'

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

/** RFC 4648 base32, without padding (authenticator apps take it either way). */
export function base32Encode(buf: Uint8Array): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of buf) {
    value = ((value << 8) | byte) & 0xffff
    bits += 8
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31]
  return out
}

/** RFC 4648 base32 read back; spaces, dashes, padding and case are forgiven, anything else is refused. */
export function base32Decode(text: string): Buffer {
  const clean = text.replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase()
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const ch of clean) {
    const i = ALPHABET.indexOf(ch)
    if (i < 0) throw new Error('not base32')
    value = ((value << 5) | i) & 0xffff
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

/** RFC 4226: the code for one counter value. */
export function hotp(secret: Buffer, counter: number, digits: number = DIGITS): string {
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(counter))
  const h = createHmac('sha1', secret).update(msg).digest()
  const off = h[h.length - 1] & 0xf
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3]
  return String(bin % 10 ** digits).padStart(digits, '0')
}

/** The 30-second step a moment falls in. */
export function stepAt(ms: number = Date.now()): number {
  return Math.floor(ms / 1000 / STEP_SECONDS)
}

/** RFC 6238: the code an app shows at a moment. */
export function totpAt(secret: Buffer, ms: number = Date.now(), digits: number = DIGITS): string {
  return hotp(secret, stepAt(ms), digits)
}

/** A new secret: 20 random bytes. */
export function newSecret(): Buffer {
  return randomBytes(20)
}

/** A typed code as six digits, or null (spaces and a middle dash forgiven, as apps show "123 456"). */
export function normaliseCode(typed: unknown): string | null {
  if (typeof typed !== 'string' || typed.length > 32) return null
  const digits = typed.replace(/[\s-]/g, '')
  return /^\d{6}$/.test(digits) ? digits : null
}

/**
 * The step a code matches: now or one step either side, and later than `lastStep` (the last one accepted). Null when
 * none does. Each candidate is compared in constant time.
 */
export function matchStep(secret: Buffer, code: string, lastStep: number | null, ms: number = Date.now()): number | null {
  const typed = Buffer.from(code)
  const now = stepAt(ms)
  let found: number | null = null
  for (let step = now - DRIFT_STEPS; step <= now + DRIFT_STEPS; step++) {
    const want = Buffer.from(hotp(secret, step))
    const same = want.length === typed.length && timingSafeEqual(want, typed)
    if (same && (lastStep == null || step > lastStep) && found == null) found = step
  }
  return found
}

/**
 * The otpauth:// address an authenticator app reads from the QR code (Google's Key URI format). SHA-1, 6 digits and
 * 30 seconds are every app's defaults, so they are left out: the code stays small enough for a small QR code.
 */
export function otpauthUri(secret: Buffer, account: string): string {
  const label = `${encodeURIComponent(ISSUER)}:${encodeURIComponent(account)}`
  return `otpauth://totp/${label}?secret=${base32Encode(secret)}&issuer=${encodeURIComponent(ISSUER)}`
}

/** The key as a person types it into an app by hand: groups of four. */
export function groupedKey(secret: Buffer): string {
  return base32Encode(secret).replace(/(.{4})/g, '$1 ').trim()
}
