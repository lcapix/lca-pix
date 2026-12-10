/**
 * Passkeys (WebAuthn Level 2, doc 15 R6.11, SECURITY_PLAN S6), checked on the server with node:crypto alone: no package.
 *
 * What is checked, at registration and at each use:
 * - clientDataJSON: its type, that its challenge is the one this server issued, and that its origin is this app's
 *   (a passkey answers only the site it was made for: the phishing resistance S6 is for);
 * - authenticatorData: the relying-party id hash is this app's host, the user-presence flag is set, and at use the
 *   signature counter moved forward unless the passkey keeps none (synced passkeys report 0);
 * - at use, the signature over authenticatorData and the hash of clientDataJSON, with the key stored at registration.
 *
 * Attestation (which make of authenticator) is not asked for ('none') and not checked: the app accepts any passkey.
 * Keys: ES256 (P-256), EdDSA (Ed25519) and RS256, the three every platform authenticator uses.
 */
import { createHash, createPublicKey, verify as verifySignature, type KeyObject } from 'node:crypto'

export class WebAuthnError extends Error {}

export const ALG_ES256 = -7
export const ALG_EDDSA = -8
export const ALG_RS256 = -257
export const ALGORITHMS = [ALG_ES256, ALG_EDDSA, ALG_RS256] as const

// ── CBOR (RFC 8949): only what authenticators send ───────────────────────────────────────────────────────────────────

export type Cbor = number | Buffer | string | boolean | null | undefined | Cbor[] | Map<Cbor, Cbor>

/** One CBOR item from `buf` at `offset`, and where it ends. Indefinite lengths, tags and floats are refused. */
export function cborDecode(buf: Buffer, offset = 0, depth = 0): [Cbor, number] {
  if (depth > 16) throw new WebAuthnError('cbor: nested too deep')
  if (offset >= buf.length) throw new WebAuthnError('cbor: ran out of bytes')
  const first = buf[offset]
  const major = first >> 5
  const info = first & 31
  let p = offset + 1
  const need = (n: number) => {
    if (p + n > buf.length) throw new WebAuthnError('cbor: ran out of bytes')
  }
  const length = (): number => {
    if (info < 24) return info
    if (info === 24) { need(1); const v = buf.readUInt8(p); p += 1; return v }
    if (info === 25) { need(2); const v = buf.readUInt16BE(p); p += 2; return v }
    if (info === 26) { need(4); const v = buf.readUInt32BE(p); p += 4; return v }
    if (info === 27) {
      need(8)
      const v = buf.readBigUInt64BE(p)
      p += 8
      if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new WebAuthnError('cbor: number too large')
      return Number(v)
    }
    throw new WebAuthnError('cbor: indefinite lengths are not used by WebAuthn')
  }
  switch (major) {
    case 0: { const n = length(); return [n, p] }
    case 1: { const n = length(); return [-1 - n, p] }
    case 2: { const n = length(); need(n); return [Buffer.from(buf.subarray(p, p + n)), p + n] }
    case 3: { const n = length(); need(n); return [buf.subarray(p, p + n).toString('utf8'), p + n] }
    case 4: {
      const n = length()
      const items: Cbor[] = []
      for (let i = 0; i < n; i++) {
        const [v, next] = cborDecode(buf, p, depth + 1)
        items.push(v)
        p = next
      }
      return [items, p]
    }
    case 5: {
      const n = length()
      const map = new Map<Cbor, Cbor>()
      for (let i = 0; i < n; i++) {
        const [k, afterKey] = cborDecode(buf, p, depth + 1)
        const [v, afterValue] = cborDecode(buf, afterKey, depth + 1)
        map.set(k, v)
        p = afterValue
      }
      return [map, p]
    }
    case 7:
      if (info === 20) return [false, p]
      if (info === 21) return [true, p]
      if (info === 22) return [null, p]
      if (info === 23) return [undefined, p]
      throw new WebAuthnError('cbor: floats and other simple values are not used here')
    default:
      throw new WebAuthnError('cbor: tags are not used by WebAuthn')
  }
}

// ── authenticatorData ────────────────────────────────────────────────────────────────────────────────────────────────

export interface AuthenticatorData {
  rpIdHash: Buffer
  userPresent: boolean
  userVerified: boolean
  signCount: number
  credentialId?: Buffer
  publicKey?: Map<Cbor, Cbor>
}

const FLAG_UP = 0x01
const FLAG_UV = 0x04
const FLAG_AT = 0x40

export function parseAuthenticatorData(data: Buffer): AuthenticatorData {
  if (data.length < 37) throw new WebAuthnError('authenticator data too short')
  const flags = data[32]
  const out: AuthenticatorData = {
    rpIdHash: Buffer.from(data.subarray(0, 32)),
    userPresent: (flags & FLAG_UP) !== 0,
    userVerified: (flags & FLAG_UV) !== 0,
    signCount: data.readUInt32BE(33),
  }
  if (flags & FLAG_AT) {
    if (data.length < 55) throw new WebAuthnError('attested credential data too short')
    const idLength = data.readUInt16BE(53)
    if (idLength < 16 || idLength > 1023 || 55 + idLength > data.length) throw new WebAuthnError('credential id length out of range')
    out.credentialId = Buffer.from(data.subarray(55, 55 + idLength))
    const [key] = cborDecode(data, 55 + idLength)
    if (!(key instanceof Map)) throw new WebAuthnError('credential public key is not a COSE map')
    out.publicKey = key
  }
  return out
}

// ── COSE keys ────────────────────────────────────────────────────────────────────────────────────────────────────────

const b64u = (b: Buffer) => b.toString('base64url')
const bytes = (v: Cbor, what: string, length?: number): Buffer => {
  if (!Buffer.isBuffer(v) || (length != null && v.length !== length)) throw new WebAuthnError(`COSE key: ${what} missing or the wrong size`)
  return v
}

/** A COSE public key (RFC 9053) as a Node key, with its algorithm. Only the three algorithms above. */
export function coseToKey(cose: Map<Cbor, Cbor>): { key: KeyObject; alg: number } {
  const kty = cose.get(1)
  const alg = cose.get(3)
  if (alg === ALG_ES256 && kty === 2) {
    if (cose.get(-1) !== 1) throw new WebAuthnError('COSE key: only the P-256 curve')
    const jwk = { kty: 'EC', crv: 'P-256', x: b64u(bytes(cose.get(-2), 'x', 32)), y: b64u(bytes(cose.get(-3), 'y', 32)) }
    return { key: createPublicKey({ key: jwk, format: 'jwk' }), alg }
  }
  if (alg === ALG_EDDSA && kty === 1) {
    if (cose.get(-1) !== 6) throw new WebAuthnError('COSE key: only the Ed25519 curve')
    const jwk = { kty: 'OKP', crv: 'Ed25519', x: b64u(bytes(cose.get(-2), 'x', 32)) }
    return { key: createPublicKey({ key: jwk, format: 'jwk' }), alg }
  }
  if (alg === ALG_RS256 && kty === 3) {
    const n = bytes(cose.get(-1), 'n')
    if (n.length < 256) throw new WebAuthnError('COSE key: RSA keys of 2048 bits or more')
    const jwk = { kty: 'RSA', n: b64u(n), e: b64u(bytes(cose.get(-2), 'e')) }
    return { key: createPublicKey({ key: jwk, format: 'jwk' }), alg }
  }
  throw new WebAuthnError('passkey uses a key type this app does not accept (ES256, EdDSA or RS256)')
}

/** The stored form of a key: SPKI DER, read back with keyFromSpki. */
export function keyToSpki(key: KeyObject): Buffer {
  return key.export({ type: 'spki', format: 'der' })
}

export function keyFromSpki(spki: Buffer): KeyObject {
  return createPublicKey({ key: spki, format: 'der', type: 'spki' })
}

// ── the two ceremonies ───────────────────────────────────────────────────────────────────────────────────────────────

export interface Expected {
  /** The challenge this server issued, base64url. */
  challenge: string
  /** The origins a passkey may answer for (this app's own). */
  origins: string[]
  /** The relying-party id: this app's host name. */
  rpId: string
}

const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest()

function readClientData(raw: unknown, type: 'webauthn.create' | 'webauthn.get', expected: Expected): Buffer {
  const json = decode(raw, 'clientDataJSON', 4096)
  let data: any
  try {
    data = JSON.parse(json.toString('utf8'))
  } catch {
    throw new WebAuthnError('clientDataJSON is not JSON')
  }
  if (data?.type !== type) throw new WebAuthnError(`clientDataJSON type is not ${type}`)
  if (typeof data.challenge !== 'string' || data.challenge !== expected.challenge) throw new WebAuthnError('the challenge is not the one this sign-in was given')
  if (typeof data.origin !== 'string' || !expected.origins.includes(data.origin)) throw new WebAuthnError('the passkey answered for another site')
  if (data.crossOrigin === true) throw new WebAuthnError('the passkey was used from inside another site')
  return json
}

/** A base64url field from the browser, as bytes; refused when missing, malformed or over `max` bytes. */
export function decode(raw: unknown, what: string, max: number): Buffer {
  if (typeof raw !== 'string' || !/^[A-Za-z0-9_-]+$/.test(raw) || raw.length > Math.ceil((max * 4) / 3)) throw new WebAuthnError(`${what} missing or malformed`)
  return Buffer.from(raw, 'base64url')
}

function checkAuthData(ad: AuthenticatorData, expected: Expected): void {
  if (!ad.rpIdHash.equals(sha256(expected.rpId))) throw new WebAuthnError('the passkey belongs to another site')
  if (!ad.userPresent) throw new WebAuthnError('the authenticator did not confirm a person was present')
}

export interface NewPasskey {
  credentialId: string
  publicKey: Buffer
  alg: number
  signCount: number
}

/** navigator.credentials.create()'s answer, as the page sends it: checked, and the passkey to store. */
export function verifyRegistration(response: any, expected: Expected): NewPasskey {
  readClientData(response?.clientDataJSON, 'webauthn.create', expected)
  const [att] = cborDecode(decode(response?.attestationObject, 'attestationObject', 16384))
  if (!(att instanceof Map)) throw new WebAuthnError('attestationObject is not a CBOR map')
  const authData = att.get('authData')
  if (!Buffer.isBuffer(authData)) throw new WebAuthnError('attestationObject has no authenticator data')
  const ad = parseAuthenticatorData(authData)
  checkAuthData(ad, expected)
  if (!ad.credentialId || !ad.publicKey) throw new WebAuthnError('the authenticator returned no new credential')
  const { key, alg } = coseToKey(ad.publicKey)
  return { credentialId: b64u(ad.credentialId), publicKey: keyToSpki(key), alg, signCount: ad.signCount }
}

export interface StoredPasskey {
  credentialId: string
  publicKey: Buffer
  alg: number
  signCount: number
}

/** navigator.credentials.get()'s answer against the stored passkey: checked, and the counter to store next. */
export function verifyAssertion(response: any, passkey: StoredPasskey, expected: Expected): { signCount: number } {
  const clientData = readClientData(response?.clientDataJSON, 'webauthn.get', expected)
  const authData = decode(response?.authenticatorData, 'authenticatorData', 4096)
  const signature = decode(response?.signature, 'signature', 1024)
  const ad = parseAuthenticatorData(authData)
  checkAuthData(ad, expected)
  const signed = Buffer.concat([authData, sha256(clientData)])
  const key = keyFromSpki(passkey.publicKey)
  const ok =
    passkey.alg === ALG_ES256 ? verifySignature('sha256', signed, { key, dsaEncoding: 'der' }, signature)
    : passkey.alg === ALG_RS256 ? verifySignature('sha256', signed, key, signature)
    : passkey.alg === ALG_EDDSA ? verifySignature(null, signed, key, signature)
    : false
  if (!ok) throw new WebAuthnError('the passkey signature does not verify')
  // A counter that did not move forward means two copies of one key (WebAuthn §6.1.1); passkeys that keep none send 0.
  if ((ad.signCount !== 0 || passkey.signCount !== 0) && ad.signCount <= passkey.signCount) {
    throw new WebAuthnError('the passkey counter went backwards: it may have been copied')
  }
  return { signCount: ad.signCount }
}

/** The relying party for this deployment: the app address's host, and the origins a passkey may answer for. */
export function relyingParty(appUrl: string | null | undefined): { rpId: string; origins: string[] } | null {
  if (!appUrl) return null
  try {
    const u = new URL(appUrl)
    return { rpId: u.hostname, origins: [u.origin] }
  } catch {
    return null
  }
}
