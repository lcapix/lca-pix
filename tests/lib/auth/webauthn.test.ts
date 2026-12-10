/**
 * Passkey checks (doc 15 R6.11, SECURITY_PLAN S6) against a software authenticator that sends what a browser sends.
 * Each refusal is the one WebAuthn §7.1 and §7.2 require.
 */
import { describe, expect, it } from 'vitest'
import { cborDecode, relyingParty, verifyAssertion, verifyRegistration, WebAuthnError, type Expected } from '@/lib/auth/webauthn'
import { cborEncode, SoftAuthenticator, type SoftAlg } from '../../support/soft-authenticator'

const ORIGIN = 'https://app.lcapix.example'
const RP = 'app.lcapix.example'
const expectedFor = (challenge: string): Expected => ({ challenge, origins: [ORIGIN], rpId: RP })
const challenge = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')

describe('CBOR (what authenticators send)', () => {
  it('reads back integers, byte and text strings, arrays and maps', () => {
    const value = new Map<any, any>([[1, 2], [-1, 1], ['fmt', 'none'], [3, [0, 23, 24, 255, 256, 65535, 65536]], [-3, Buffer.from([1, 2, 3])]])
    const [back, end] = cborDecode(cborEncode(value))
    expect(back).toEqual(value)
    expect(end).toBe(cborEncode(value).length)
  })

  it('refuses truncated input, indefinite lengths and tags', () => {
    expect(() => cborDecode(cborEncode('hello').subarray(0, 3))).toThrow(WebAuthnError)
    expect(() => cborDecode(Buffer.from([0x5f]))).toThrow(WebAuthnError)
    expect(() => cborDecode(Buffer.from([0xc1, 0x00]))).toThrow(WebAuthnError)
  })
})

describe.each<SoftAlg>(['ES256', 'EdDSA', 'RS256'])('a %s passkey', (alg) => {
  it('registers, then signs in; the counter moves forward', () => {
    const device = new SoftAuthenticator(alg)
    const c1 = challenge()
    const made = verifyRegistration(device.create({ challenge: c1, origin: ORIGIN, rpId: RP }).response, expectedFor(c1))
    expect(made.credentialId).toBe(device.id)
    const c2 = challenge()
    const used = verifyAssertion(device.get({ challenge: c2, origin: ORIGIN, rpId: RP }).response, made, expectedFor(c2))
    expect(used.signCount).toBeGreaterThan(made.signCount)
  })
})

describe('refusals', () => {
  const device = new SoftAuthenticator('ES256')
  const c0 = challenge()
  const stored = verifyRegistration(device.create({ challenge: c0, origin: ORIGIN, rpId: RP }).response, expectedFor(c0))
  const refuse = (fn: () => unknown, words: RegExp) => expect(fn).toThrow(words)

  it('another challenge, another origin, another site, no person present', () => {
    const c = challenge()
    refuse(() => verifyRegistration(device.create({ challenge: c, origin: ORIGIN, rpId: RP }).response, expectedFor(challenge())), /challenge/)
    refuse(() => verifyRegistration(device.create({ challenge: c, origin: 'https://evil.example', rpId: RP }).response, expectedFor(c)), /another site/)
    refuse(() => verifyRegistration(device.create({ challenge: c, origin: ORIGIN, rpId: 'evil.example' }).response, expectedFor(c)), /another site/)
    refuse(() => verifyRegistration(device.create({ challenge: c, origin: ORIGIN, rpId: RP, tamper: { noUserPresence: true } }).response, expectedFor(c)), /present/)
    refuse(() => verifyRegistration(device.create({ challenge: c, origin: ORIGIN, rpId: RP, tamper: { type: 'webauthn.get' } }).response, expectedFor(c)), /type/)
  })

  it('a changed signature, a sign-in answer from another passkey, a counter that went backwards', () => {
    const c = challenge()
    refuse(() => verifyAssertion(device.get({ challenge: c, origin: ORIGIN, rpId: RP, tamper: { signature: true } }).response, stored, expectedFor(c)), /signature/)
    const other = new SoftAuthenticator('ES256')
    refuse(() => verifyAssertion(other.get({ challenge: c, origin: ORIGIN, rpId: RP }).response, stored, expectedFor(c)), /signature/)
    const ahead = { ...stored, signCount: 1000 }
    refuse(() => verifyAssertion(device.get({ challenge: c, origin: ORIGIN, rpId: RP }).response, ahead, expectedFor(c)), /counter/)
  })

  it('a passkey that keeps no counter (0 every time) is accepted every time', () => {
    const synced = new SoftAuthenticator('ES256', { counter: false })
    const c = challenge()
    const made = verifyRegistration(synced.create({ challenge: c, origin: ORIGIN, rpId: RP }).response, expectedFor(c))
    expect(made.signCount).toBe(0)
    for (let i = 0; i < 2; i++) {
      const ci = challenge()
      expect(verifyAssertion(synced.get({ challenge: ci, origin: ORIGIN, rpId: RP }).response, made, expectedFor(ci)).signCount).toBe(0)
    }
  })

  it('malformed fields are refused, not thrown as anything else', () => {
    const c = challenge()
    for (const bad of [undefined, {}, { clientDataJSON: 'not base64!' }, { clientDataJSON: Buffer.from('{').toString('base64url') }]) {
      expect(() => verifyRegistration(bad, expectedFor(c))).toThrow(WebAuthnError)
      expect(() => verifyAssertion(bad, stored, expectedFor(c))).toThrow(WebAuthnError)
    }
  })

  it('the relying party is the app address\'s host', () => {
    expect(relyingParty('https://app.lcapix.example')).toEqual({ rpId: 'app.lcapix.example', origins: ['https://app.lcapix.example'] })
    expect(relyingParty('http://localhost:3293')).toEqual({ rpId: 'localhost', origins: ['http://localhost:3293'] })
    expect(relyingParty(undefined)).toBeNull()
  })
})
