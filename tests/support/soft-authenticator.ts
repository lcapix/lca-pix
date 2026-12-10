/**
 * A software passkey for tests (doc 15 R6.11): a Node key pair that answers navigator.credentials.create() and .get()
 * with the exact bytes a browser sends (WebAuthn Level 2 §6.1, §6.5, §5.8.1), so lib/auth/webauthn.ts and the passkey
 * routes are tested without a browser. The browser check uses Chrome's own virtual authenticator instead.
 */
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'

type Cbor = number | Buffer | string | Cbor[] | Map<Cbor, Cbor> | boolean | null

function head(major: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(major << 5) | n])
  if (n < 0x100) return Buffer.from([(major << 5) | 24, n])
  if (n < 0x10000) { const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(n, 1); return b }
  const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(n, 1); return b
}

/** Canonical-enough CBOR for the shapes WebAuthn uses. */
export function cborEncode(v: Cbor): Buffer {
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v)
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v])
  if (typeof v === 'string') { const b = Buffer.from(v, 'utf8'); return Buffer.concat([head(3, b.length), b]) }
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(cborEncode)])
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cborEncode(k), cborEncode(x)])])
  if (v === true) return Buffer.from([0xf5])
  if (v === false) return Buffer.from([0xf4])
  return Buffer.from([0xf6])
}

const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest()
const b64u = (b: Buffer) => b.toString('base64url')

export type SoftAlg = 'ES256' | 'EdDSA' | 'RS256'

export class SoftAuthenticator {
  readonly credentialId = randomBytes(32)
  private readonly privateKey: KeyObject
  private readonly cose: Map<Cbor, Cbor>
  signCount: number

  constructor(readonly alg: SoftAlg = 'ES256', opts: { counter?: boolean } = {}) {
    // A synced passkey keeps no counter (always 0); a security key counts up.
    this.signCount = opts.counter === false ? -1 : 0
    if (alg === 'ES256') {
      const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
      const jwk = publicKey.export({ format: 'jwk' }) as any
      this.privateKey = privateKey
      this.cose = new Map<Cbor, Cbor>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]])
    } else if (alg === 'EdDSA') {
      const { privateKey, publicKey } = generateKeyPairSync('ed25519')
      const jwk = publicKey.export({ format: 'jwk' }) as any
      this.privateKey = privateKey
      this.cose = new Map<Cbor, Cbor>([[1, 1], [3, -8], [-1, 6], [-2, Buffer.from(jwk.x, 'base64url')]])
    } else {
      const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
      const jwk = publicKey.export({ format: 'jwk' }) as any
      this.privateKey = privateKey
      this.cose = new Map<Cbor, Cbor>([[1, 3], [3, -257], [-1, Buffer.from(jwk.n, 'base64url')], [-2, Buffer.from(jwk.e, 'base64url')]])
    }
  }

  get id(): string {
    return b64u(this.credentialId)
  }

  private count(): number {
    if (this.signCount < 0) return 0
    this.signCount += 1
    return this.signCount
  }

  private authData(rpId: string, flags: number, extra: Buffer = Buffer.alloc(0)): Buffer {
    const counter = Buffer.alloc(4)
    counter.writeUInt32BE(this.count())
    return Buffer.concat([sha256(rpId), Buffer.from([flags]), counter, extra])
  }

  /** The answer to navigator.credentials.create(), as the page posts it. `tamper` bends one field for refusal tests. */
  create(o: { challenge: string; origin: string; rpId: string; tamper?: { type?: string; noUserPresence?: boolean } }) {
    const clientDataJSON = Buffer.from(JSON.stringify({ type: o.tamper?.type ?? 'webauthn.create', challenge: o.challenge, origin: o.origin, crossOrigin: false }))
    const idLength = Buffer.alloc(2)
    idLength.writeUInt16BE(this.credentialId.length)
    const attested = Buffer.concat([Buffer.alloc(16), idLength, this.credentialId, cborEncode(this.cose)])
    const authData = this.authData(o.rpId, (o.tamper?.noUserPresence ? 0 : 0x01) | 0x40, attested)
    const attestationObject = cborEncode(new Map<Cbor, Cbor>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]))
    return { id: this.id, rawId: this.id, type: 'public-key', response: { clientDataJSON: b64u(clientDataJSON), attestationObject: b64u(attestationObject) } }
  }

  /** The answer to navigator.credentials.get(). */
  get(o: { challenge: string; origin: string; rpId: string; tamper?: { signature?: boolean; noUserPresence?: boolean } }) {
    const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: o.challenge, origin: o.origin, crossOrigin: false }))
    const authenticatorData = this.authData(o.rpId, o.tamper?.noUserPresence ? 0 : 0x01)
    const signed = Buffer.concat([authenticatorData, sha256(clientDataJSON)])
    let signature =
      this.alg === 'ES256' ? sign('sha256', signed, { key: this.privateKey, dsaEncoding: 'der' })
      : this.alg === 'RS256' ? sign('sha256', signed, this.privateKey)
      : sign(null, signed, this.privateKey)
    if (o.tamper?.signature) signature = Buffer.from(signature.map((b, i) => (i === 10 ? b ^ 1 : b)))
    return { id: this.id, rawId: this.id, type: 'public-key', response: { clientDataJSON: b64u(clientDataJSON), authenticatorData: b64u(authenticatorData), signature: b64u(signature) } }
  }
}
