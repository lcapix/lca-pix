/**
 * The browser side of passkeys (doc 15 R6.11, SECURITY_PLAN S6): turn the server's options into what
 * navigator.credentials wants (bytes, not base64url), and the browser's answer back into the base64url JSON the server
 * checks (lib/auth/webauthn.ts). No library: the shapes are the WebAuthn Level 2 ones.
 */

export const b64urlToBytes = (s: string): Uint8Array<ArrayBuffer> => {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)
  const bin = atob(b64)
  const out = new Uint8Array(new ArrayBuffer(bin.length))
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export const bytesToB64url = (buf: ArrayBuffer | Uint8Array): string => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** True when this browser can make and use passkeys. */
export const passkeysWork = (): boolean =>
  typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function' && !!navigator.credentials

type Cred = { type: 'public-key'; id: string }

/** POST /api/auth/second-factor/passkey/options → navigator.credentials.create() → the JSON to send back. */
export async function createPasskey(options: {
  challenge: string
  rp: { id: string; name: string }
  user: { id: string; name: string; displayName: string }
  pubKeyCredParams: { type: 'public-key'; alg: number }[]
  timeout: number
  attestation: AttestationConveyancePreference
  excludeCredentials: Cred[]
  authenticatorSelection: AuthenticatorSelectionCriteria
}) {
  const made = (await navigator.credentials.create({
    publicKey: {
      ...options,
      challenge: b64urlToBytes(options.challenge),
      user: { ...options.user, id: b64urlToBytes(options.user.id) },
      excludeCredentials: options.excludeCredentials.map((c) => ({ type: c.type, id: b64urlToBytes(c.id) })),
    },
  })) as PublicKeyCredential | null
  if (!made) throw new Error('No passkey was made.')
  const r = made.response as AuthenticatorAttestationResponse
  return {
    id: made.id,
    rawId: bytesToB64url(made.rawId),
    type: made.type,
    response: { clientDataJSON: bytesToB64url(r.clientDataJSON), attestationObject: bytesToB64url(r.attestationObject) },
  }
}

/** The second step's passkey options → navigator.credentials.get() → the JSON to send back. */
export async function signWithPasskey(options: { challenge: string; rpId: string; allowCredentials: Cred[]; timeout: number; userVerification: UserVerificationRequirement }) {
  const got = (await navigator.credentials.get({
    publicKey: {
      challenge: b64urlToBytes(options.challenge),
      rpId: options.rpId,
      allowCredentials: options.allowCredentials.map((c) => ({ type: c.type, id: b64urlToBytes(c.id) })),
      timeout: options.timeout,
      userVerification: options.userVerification,
    },
  })) as PublicKeyCredential | null
  if (!got) throw new Error('No passkey answered.')
  const r = got.response as AuthenticatorAssertionResponse
  return {
    id: got.id,
    rawId: bytesToB64url(got.rawId),
    type: got.type,
    response: {
      clientDataJSON: bytesToB64url(r.clientDataJSON),
      authenticatorData: bytesToB64url(r.authenticatorData),
      signature: bytesToB64url(r.signature),
      userHandle: r.userHandle ? bytesToB64url(r.userHandle) : null,
    },
  }
}

/** What a person reads when the browser's passkey prompt ends without one. */
export function passkeyProblem(e: unknown): string {
  const name = (e as { name?: string })?.name
  if (name === 'NotAllowedError') return 'The passkey prompt was closed or timed out. Try again.'
  if (name === 'InvalidStateError') return 'That passkey is already added to your account.'
  if (name === 'SecurityError') return 'Passkeys only work on the LCAPIX address itself.'
  return e instanceof Error && e.message ? e.message : 'The passkey did not answer. Try again.'
}
