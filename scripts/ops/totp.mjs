// The code an authenticator app shows (RFC 6238 as every app makes them: SHA-1, 30-second steps, 6 digits), for the
// gates and ops scripts that set up a second factor the way a person would (doc 15 R6.11). The app's own copy is
// lib/auth/totp.ts; this one is plain JavaScript so node runs it without a build.
import { createHmac } from 'node:crypto'

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function base32Decode(text) {
  let bits = 0
  let value = 0
  const out = []
  for (const ch of String(text).replace(/[\s=-]/g, '').toUpperCase()) {
    const i = ALPHABET.indexOf(ch)
    if (i < 0) throw new Error('not a base32 key')
    value = (value << 5) | i
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

/** The 6 digits for `key` (base32, as the set-up screen shows it) at `ms`. */
export function totpNow(key, ms = Date.now()) {
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(Math.floor(ms / 30000)))
  const h = createHmac('sha1', base32Decode(key)).update(msg).digest()
  const o = h[h.length - 1] & 15
  const n = (((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1_000_000
  return String(n).padStart(6, '0')
}
