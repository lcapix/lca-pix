/**
 * The authenticator-app codes (doc 15 R6.11, SECURITY_PLAN S5) against the published test vectors: RFC 4226 Appendix D
 * (HOTP), RFC 6238 Appendix B (TOTP, SHA-1) and RFC 4648 §10 (base32).
 */
import { describe, expect, it } from 'vitest'
import { base32Decode, base32Encode, groupedKey, hotp, matchStep, newSecret, normaliseCode, otpauthUri, stepAt, totpAt } from '@/lib/auth/totp'

const RFC_SECRET = Buffer.from('12345678901234567890', 'ascii')

describe('base32 (RFC 4648 §10)', () => {
  it('encodes the RFC vectors (padding left off) and reads them back', () => {
    const vectors: Array<[string, string]> = [['', ''], ['f', 'MY'], ['fo', 'MZXQ'], ['foo', 'MZXW6'], ['foob', 'MZXW6YQ'], ['fooba', 'MZXW6YTB'], ['foobar', 'MZXW6YTBOI']]
    for (const [plain, coded] of vectors) {
      expect(base32Encode(Buffer.from(plain))).toBe(coded)
      expect(base32Decode(coded).toString()).toBe(plain)
    }
    expect(base32Decode('mzxw 6ytb-oi======').toString()).toBe('foobar')
    expect(() => base32Decode('MZXW1')).toThrow()
  })

  it('a new secret is 20 random bytes: 32 letters, shown in groups of four', () => {
    const a = newSecret()
    expect(a).toHaveLength(20)
    expect(newSecret().equals(a)).toBe(false)
    expect(base32Encode(a)).toMatch(/^[A-Z2-7]{32}$/)
    expect(groupedKey(a)).toMatch(/^([A-Z2-7]{4} ){7}[A-Z2-7]{4}$/)
    expect(base32Decode(groupedKey(a)).equals(a)).toBe(true)
  })
})

describe('HOTP and TOTP (RFC 4226, RFC 6238)', () => {
  it('HOTP: RFC 4226 Appendix D, counters 0 to 9', () => {
    const want = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489']
    want.forEach((code, counter) => expect(hotp(RFC_SECRET, counter)).toBe(code))
  })

  it('TOTP: RFC 6238 Appendix B, SHA-1, eight digits', () => {
    const want: Array<[number, string]> = [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130']]
    for (const [seconds, code] of want) expect(totpAt(RFC_SECRET, seconds * 1000, 8)).toBe(code)
  })

  it('six digits by default, 30-second steps', () => {
    expect(stepAt(59_000)).toBe(1)
    expect(stepAt(60_000)).toBe(2)
    expect(totpAt(RFC_SECRET, 59_000)).toBe('287082')
  })
})

describe('matching a typed code (S5: one step of drift, replay refused)', () => {
  const now = 1_700_000_000_000
  const at = (offsetSteps: number) => totpAt(RFC_SECRET, now + offsetSteps * 30_000)

  it('takes now and one step either side; refuses two steps away', () => {
    const step = stepAt(now)
    expect(matchStep(RFC_SECRET, at(0), null, now)).toBe(step)
    expect(matchStep(RFC_SECRET, at(-1), null, now)).toBe(step - 1)
    expect(matchStep(RFC_SECRET, at(1), null, now)).toBe(step + 1)
    expect(matchStep(RFC_SECRET, at(-2), null, now)).toBeNull()
    expect(matchStep(RFC_SECRET, at(2), null, now)).toBeNull()
  })

  it('never takes a code for a step at or before the last one accepted', () => {
    const step = stepAt(now)
    expect(matchStep(RFC_SECRET, at(0), step, now)).toBeNull()
    expect(matchStep(RFC_SECRET, at(-1), step - 1, now)).toBeNull()
    expect(matchStep(RFC_SECRET, at(0), step - 1, now)).toBe(step)
    expect(matchStep(RFC_SECRET, at(1), step, now)).toBe(step + 1)
  })

  it('reads a code typed with spaces or a dash; refuses anything not six digits', () => {
    expect(normaliseCode('123 456')).toBe('123456')
    expect(normaliseCode('123-456')).toBe('123456')
    for (const bad of ['12345', '1234567', 'abcdef', '', 123456, null, '1'.repeat(40)]) expect(normaliseCode(bad)).toBeNull()
  })

  it('the otpauth address an app reads: issuer, account, base32 secret, nothing else', () => {
    const uri = otpauthUri(RFC_SECRET, 'owner@plant.example')
    expect(uri).toBe(`otpauth://totp/LCAPIX:owner%40plant.example?secret=${base32Encode(RFC_SECRET)}&issuer=LCAPIX`)
  })
})
