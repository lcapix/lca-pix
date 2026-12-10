/**
 * The second factor (doc 15 R6.11; SECURITY_PLAN S5, S6; S-D3; tables user_factors and recovery_codes, migrate-292).
 *
 * A person may have an authenticator app (one), passkeys (any number) and ten recovery codes. Once they have any, a
 * correct password (or Google) no longer opens a session: it gets a ticket (5 minutes, single use, stored hashed in
 * auth_tokens), and the ticket plus a code, a recovery code or a passkey opens it.
 *
 * Who must have one: owners, admins and accountants of a company whose rule is on (it is, unless the owner turned it
 * off). Until they have one, the books and the company's settings answer "set up a second factor first" (code
 * second_factor_needed) and /w shows the set-up in place of every screen.
 */
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import { execute, query, queryOne, transaction } from '@/lib/db-helpers'
import { orgsOf, withOrg, type OrgMembership } from '@/lib/org'
import { openSecret, sealSecret } from '@/lib/secrets'
import { consumeLink, issueLink, peekLink, type LinkPurpose } from './email-links'
import { base32Decode, base32Encode, groupedKey, matchStep, newSecret, otpauthUri } from './totp'
import { relyingParty, verifyAssertion, verifyRegistration, WebAuthnError } from './webauthn'

export const RECOVERY_CODE_COUNT = 10
/** NIST SP 800-63B §5.2.2: at most 100 consecutive failed attempts, then the authenticator is turned off. */
export const MAX_FAILED_CODES = 100
/** S-D3: a password used alone needs 15 characters; with a second factor (or one about to be asked for), 8. */
export const PASSWORD_ALONE_MIN = 15
export const BOOKS_ROLES = ['owner', 'admin', 'accountant'] as const
export const SECOND_FACTOR_LOCKED =
  'Your authenticator app was turned off after 100 wrong codes, and you have no passkey or recovery code left. Ask whoever runs LCAPIX to reset your second factor.'
export const SECOND_FACTOR_NEEDED =
  'Set up a second factor first: your company asks owners, admins and accountants for an authenticator app or a passkey before the books open.'

const sha256hex = (s: string) => createHash('sha256').update(s).digest('hex')
const sealContext = (userId: number) => `user_factors.app:${userId}`

export type FactorKind = 'app' | 'passkey'

export interface FactorSummary {
  id: number
  kind: FactorKind
  label: string
  created_at: string
  last_used_at: string | null
  /** Turned off after 100 wrong codes in a row. */
  disabled: boolean
}

export interface FactorState {
  factors: FactorSummary[]
  /** A working app or passkey. */
  has: boolean
  recovery_left: number
}

const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString())

/** The person's confirmed factors and how many recovery codes are left. */
export async function factorState(userId: number): Promise<FactorState> {
  const rows = await query<any>(
    `SELECT factor_id, kind, label, created_at, last_used_at, disabled_at FROM user_factors
      WHERE user_id = ? AND confirmed_at IS NOT NULL ORDER BY created_at, factor_id`,
    [userId],
  )
  const left = await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM recovery_codes WHERE user_id = ? AND used_at IS NULL`, [userId])
  const factors: FactorSummary[] = rows.map((r: any) => ({
    id: Number(r.factor_id),
    kind: r.kind as FactorKind,
    label: String(r.label),
    created_at: iso(r.created_at)!,
    last_used_at: iso(r.last_used_at),
    disabled: r.disabled_at != null,
  }))
  return { factors, has: factors.some((f) => !f.disabled), recovery_left: Number(left?.n ?? 0) }
}

/** True when the person has a working app or passkey. */
export async function hasSecondFactor(userId: number): Promise<boolean> {
  const row = await queryOne<any>(
    `SELECT 1 AS ok FROM user_factors WHERE user_id = ? AND confirmed_at IS NOT NULL AND disabled_at IS NULL LIMIT 1`,
    [userId],
  )
  return !!row
}

/** True when sign-in asks for a second step: any factor ever confirmed (a disabled app still leaves recovery codes). */
export async function signInNeedsSecondStep(userId: number): Promise<boolean> {
  const row = await queryOne<any>(`SELECT 1 AS ok FROM user_factors WHERE user_id = ? AND confirmed_at IS NOT NULL LIMIT 1`, [userId])
  return !!row
}

// ── the company rule ─────────────────────────────────────────────────────────────────────────────────────────────────

/** The company's rule (on unless its owner turned it off; on when the company has no settings row yet). */
export async function orgRequiresSecondFactor(orgId: number): Promise<boolean> {
  return withOrg(orgId, async (conn) => {
    const [rows] = (await conn.query(`SELECT second_factor_required FROM org_settings WHERE org_id = ?`, [orgId])) as any
    const row = Array.isArray(rows) ? rows[0] : null
    // lib/db.ts reads a boolean as 1 or 0 (the mysql2 shape the app was written against).
    return row ? row.second_factor_required !== false && Number(row.second_factor_required) !== 0 : true
  })
}

export async function setOrgRule(orgId: number, required: boolean): Promise<void> {
  await withOrg(orgId, async (conn) => {
    await conn.query(
      `INSERT INTO org_settings (org_id, second_factor_required) VALUES (?, ?)
       ON CONFLICT (org_id) DO UPDATE SET second_factor_required = EXCLUDED.second_factor_required`,
      [orgId, required],
    )
  })
}

const isBooksRole = (role: string) => (BOOKS_ROLES as readonly string[]).includes(role)

/** True when this membership must have a second factor. */
export async function mustHaveSecondFactor(org: OrgMembership): Promise<boolean> {
  return isBooksRole(org.org_role) && (await orgRequiresSecondFactor(org.org_id))
}

/** The refusal for someone who must have a second factor here and has none; null otherwise. */
export async function secondFactorRefusal(userId: number, org: OrgMembership): Promise<NextResponse | null> {
  if (!isBooksRole(org.org_role)) return null
  if (await hasSecondFactor(userId)) return null
  if (!(await orgRequiresSecondFactor(org.org_id))) return null
  return NextResponse.json({ error: SECOND_FACTOR_NEEDED, code: 'second_factor_needed' }, { status: 403 })
}

/** True when any company the person belongs to asks them (by their role there) for a second factor. */
export async function requiredAnywhere(userId: number): Promise<boolean> {
  for (const org of await orgsOf(userId)) if (await mustHaveSecondFactor(org)) return true
  return false
}

/**
 * S-D3's password length for this account: 8 when it has a second factor or is asked for one (a books role where the
 * rule is on), else 15, because the password is all that stands between an attacker and the account. An account in
 * no company yet will own the one it makes (and be asked), so it gets 8.
 */
export async function passwordMinimum(userId: number): Promise<number> {
  if (await hasSecondFactor(userId)) return 8
  const orgs = await orgsOf(userId)
  if (orgs.length === 0) return 8
  for (const org of orgs) if (await mustHaveSecondFactor(org)) return 8
  return PASSWORD_ALONE_MIN
}

// ── the authenticator app ────────────────────────────────────────────────────────────────────────────────────────────

/** A new app secret, waiting for its first code; any earlier unconfirmed one goes. The key and QR address, shown once. */
export async function startApp(userId: number, email: string): Promise<{ key: string; uri: string }> {
  const secret = newSecret()
  await execute(`DELETE FROM user_factors WHERE user_id = ? AND kind = 'app' AND confirmed_at IS NULL`, [userId])
  await execute(
    `INSERT INTO user_factors (user_id, kind, label, app_secret) VALUES (?, 'app', 'Authenticator app', ?)`,
    [userId, sealSecret(base32Encode(secret), sealContext(userId))],
  )
  return { key: groupedKey(secret), uri: otpauthUri(secret, email) }
}

const appSecret = (userId: number, sealed: string) => base32Decode(openSecret(sealed, sealContext(userId)))

/**
 * The first code from the app being set up. When it matches, the app counts (an older app is replaced) and, if the
 * person has no recovery codes left, ten new ones are made and returned to show once.
 */
export async function confirmApp(userId: number, code: string): Promise<{ ok: false } | { ok: true; replaced: boolean; recoveryCodes: string[] | null }> {
  const pending = await queryOne<any>(
    `SELECT factor_id, app_secret FROM user_factors WHERE user_id = ? AND kind = 'app' AND confirmed_at IS NULL ORDER BY created_at DESC LIMIT 1`,
    [userId],
  )
  if (!pending) return { ok: false }
  const step = matchStep(appSecret(userId, pending.app_secret), code, null)
  if (step == null) return { ok: false }
  return transaction(async (conn) => {
    const [gone] = (await conn.query(
      `WITH gone AS (DELETE FROM user_factors WHERE user_id = ? AND kind = 'app' AND confirmed_at IS NOT NULL RETURNING factor_id)
       SELECT factor_id FROM gone`,
      [userId],
    )) as any
    await conn.query(
      `UPDATE user_factors SET confirmed_at = now(), app_last_step = ?, last_used_at = now(), failed_attempts = 0 WHERE factor_id = ?`,
      [step, pending.factor_id],
    )
    const recoveryCodes = (await unusedRecoveryCodes(conn, userId)) === 0 ? await replaceRecoveryCodes(conn, userId) : null
    return { ok: true as const, replaced: Array.isArray(gone) && gone.length > 0, recoveryCodes }
  })
}

/** A code from the person's app: accepted once, for its step or one either side. */
export async function checkAppCode(userId: number, code: string): Promise<boolean> {
  const row = await queryOne<any>(
    `SELECT factor_id, app_secret, app_last_step FROM user_factors
      WHERE user_id = ? AND kind = 'app' AND confirmed_at IS NOT NULL AND disabled_at IS NULL`,
    [userId],
  )
  if (!row) return false
  const last = row.app_last_step == null ? null : Number(row.app_last_step)
  const step = matchStep(appSecret(userId, row.app_secret), code, last)
  if (step == null) return false
  // Two requests with one code: the step moves forward once, so only one wins. (A write answers rows only from a WITH:
  // lib/db.ts gives INSERT, UPDATE and DELETE back as a count.)
  const won = await queryOne<any>(
    `WITH won AS (
       UPDATE user_factors SET app_last_step = ?, last_used_at = now()
        WHERE factor_id = ? AND (app_last_step IS NULL OR app_last_step < ?) RETURNING factor_id)
     SELECT factor_id FROM won`,
    [step, row.factor_id, step],
  )
  return !!won
}

/** A wrong code: the app's run of failures grows; at 100 the app is turned off. True when this one turned it off. */
export async function noteWrongCode(userId: number): Promise<boolean> {
  const row = await queryOne<any>(
    `WITH counted AS (
       UPDATE user_factors
          SET failed_attempts = failed_attempts + 1,
              disabled_at = CASE WHEN failed_attempts + 1 >= ? THEN now() ELSE disabled_at END
        WHERE user_id = ? AND kind = 'app' AND confirmed_at IS NOT NULL AND disabled_at IS NULL
        RETURNING disabled_at)
     SELECT disabled_at FROM counted`,
    [MAX_FAILED_CODES, userId],
  )
  return row?.disabled_at != null
}

/** Any right answer ends the run of failures. */
export async function clearWrongCodes(userId: number): Promise<void> {
  await execute(`UPDATE user_factors SET failed_attempts = 0 WHERE user_id = ? AND failed_attempts > 0`, [userId])
}

// ── recovery codes ───────────────────────────────────────────────────────────────────────────────────────────────────

/** A typed recovery code as its 16 letters and digits (dashes, spaces and case forgiven; 0, 1 and 8 read as O, I, B). */
export function normaliseRecoveryCode(typed: unknown): string | null {
  if (typeof typed !== 'string' || typed.length > 64) return null
  const clean = typed.toUpperCase().replace(/[\s-]/g, '').replace(/0/g, 'O').replace(/1/g, 'I').replace(/8/g, 'B')
  return /^[A-Z2-7]{16}$/.test(clean) ? clean : null
}

async function unusedRecoveryCodes(conn: any, userId: number): Promise<number> {
  const [rows] = (await conn.query(`SELECT count(*)::int AS n FROM recovery_codes WHERE user_id = ? AND used_at IS NULL`, [userId])) as any
  return Number(rows?.[0]?.n ?? 0)
}

async function replaceRecoveryCodes(conn: any, userId: number): Promise<string[]> {
  await conn.query(`DELETE FROM recovery_codes WHERE user_id = ?`, [userId])
  const codes: string[] = []
  for (let i = 0; i < RECOVERY_CODE_COUNT; i++) {
    const code = base32Encode(randomBytes(10))
    await conn.query(`INSERT INTO recovery_codes (user_id, code_hash) VALUES (?, ?)`, [userId, sha256hex(code)])
    codes.push(code.replace(/(.{4})(?=.)/g, '$1-'))
  }
  return codes
}

/** Ten new codes, shown once; the old ones stop working. */
export async function makeRecoveryCodes(userId: number): Promise<string[]> {
  return transaction((conn) => replaceRecoveryCodes(conn, userId))
}

/** A recovery code: works once. The number left after it, or null when it did not match. */
export async function useRecoveryCode(userId: number, typed: string): Promise<number | null> {
  const code = normaliseRecoveryCode(typed)
  if (!code) return null
  const used = await queryOne<any>(
    `WITH used AS (UPDATE recovery_codes SET used_at = now() WHERE user_id = ? AND code_hash = ? AND used_at IS NULL RETURNING code_id)
     SELECT code_id FROM used`,
    [userId, sha256hex(code)],
  )
  if (!used) return null
  const left = await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM recovery_codes WHERE user_id = ? AND used_at IS NULL`, [userId])
  return Number(left?.n ?? 0)
}

// ── passkeys ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The stable, opaque handle an authenticator files a passkey under: no email, no id. */
function userHandle(userId: number): string {
  const key = process.env.JWT_SECRET ?? 'lcapix-user-handle'
  return createHmac('sha256', key).update(`webauthn-user:${userId}`).digest().subarray(0, 16).toString('base64url')
}

/**
 * A credential id as the database keeps it: its bytes, compared exactly (migrate-292), from the base64url the browser
 * sends; null for anything that is not one, in its one canonical spelling, of at most 1023 bytes.
 */
function credentialBytes(id: unknown): Buffer | null {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{2,1400}$/.test(id)) return null
  const raw = Buffer.from(id, 'base64url')
  return raw.length >= 1 && raw.length <= 1023 && raw.toString('base64url') === id ? raw : null
}
const credentialText = (raw: unknown) => Buffer.from(raw as Uint8Array).toString('base64url')

/** What navigator.credentials.create() needs to add a passkey; the challenge is kept (hashed) for 5 minutes. */
export async function passkeyOptions(userId: number, email: string, appUrl: string | null) {
  const rp = relyingParty(appUrl)
  if (!rp) return null
  const challenge = await issueLink(userId, 'passkey_new')
  const existing = await query<any>(`SELECT credential_id FROM user_factors WHERE user_id = ? AND kind = 'passkey'`, [userId])
  return {
    challenge,
    rp: { id: rp.rpId, name: 'LCAPIX' },
    user: { id: userHandle(userId), name: email, displayName: email },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -8 }, { type: 'public-key', alg: -257 }],
    timeout: 300000,
    attestation: 'none',
    excludeCredentials: existing.map((r: any) => ({ type: 'public-key', id: credentialText(r.credential_id) })),
    authenticatorSelection: { residentKey: 'discouraged', userVerification: 'preferred' },
  }
}

/** The browser's answer: checked against the challenge this person was given, then stored. */
export async function addPasskey(
  userId: number,
  label: string,
  credential: any,
  appUrl: string | null,
): Promise<{ ok: true; recoveryCodes: string[] | null } | { ok: false; error: string }> {
  const rp = relyingParty(appUrl)
  if (!rp) return { ok: false, error: 'Passkeys need the app address set (NEXT_PUBLIC_APP_URL).' }
  let challenge: string
  try {
    challenge = JSON.parse(Buffer.from(String(credential?.response?.clientDataJSON ?? ''), 'base64url').toString('utf8'))?.challenge
  } catch {
    return { ok: false, error: 'That passkey answer could not be read. Try again.' }
  }
  if ((await peekLink(challenge, 'passkey_new')) !== userId) return { ok: false, error: 'That request to add a passkey ran out. Try again.' }
  let made
  try {
    made = verifyRegistration(credential?.response, { challenge, origins: rp.origins, rpId: rp.rpId })
  } catch (e) {
    if (e instanceof WebAuthnError) return { ok: false, error: `That passkey was not accepted: ${e.message}.` }
    throw e
  }
  if ((await consumeLink(challenge, 'passkey_new')) !== userId) return { ok: false, error: 'That request to add a passkey ran out. Try again.' }
  const rawId = credentialBytes(made.credentialId)
  if (!rawId) return { ok: false, error: 'That passkey was not accepted: its id is not one a passkey has.' }
  const taken = await queryOne<any>(`SELECT 1 AS ok FROM user_factors WHERE credential_id = ?`, [rawId])
  if (taken) return { ok: false, error: 'That passkey is already added.' }
  return transaction(async (conn) => {
    await conn.query(
      `INSERT INTO user_factors (user_id, kind, label, credential_id, public_key, alg, sign_count, confirmed_at, last_used_at)
       VALUES (?, 'passkey', ?, ?, ?, ?, ?, now(), now())`,
      [userId, label, rawId, made.publicKey, made.alg, made.signCount],
    )
    const recoveryCodes = (await unusedRecoveryCodes(conn, userId)) === 0 ? await replaceRecoveryCodes(conn, userId) : null
    return { ok: true as const, recoveryCodes }
  })
}

/** The challenge a passkey signs at the second step: tied to that sign-in's ticket, so it is good once. */
export function stepChallenge(ticket: string): string {
  return createHash('sha256').update(`lcapix second step ${ticket}`).digest('base64url')
}

/** A passkey's answer at the second step. */
export async function checkPasskey(userId: number, ticket: string, credential: any, appUrl: string | null): Promise<boolean> {
  const rp = relyingParty(appUrl)
  const id = credentialBytes(credential?.id)
  if (!rp || !id) return false
  const row = await queryOne<any>(
    `SELECT factor_id, credential_id, public_key, alg, sign_count FROM user_factors
      WHERE user_id = ? AND kind = 'passkey' AND credential_id = ? AND disabled_at IS NULL`,
    [userId, id],
  )
  if (!row) return false
  try {
    const { signCount } = verifyAssertion(
      credential?.response,
      { credentialId: credentialText(row.credential_id), publicKey: Buffer.from(row.public_key), alg: Number(row.alg), signCount: Number(row.sign_count) },
      { challenge: stepChallenge(ticket), origins: rp.origins, rpId: rp.rpId },
    )
    await execute(`UPDATE user_factors SET sign_count = ?, last_used_at = now() WHERE factor_id = ?`, [signCount, row.factor_id])
    return true
  } catch (e) {
    if (e instanceof WebAuthnError) return false
    throw e
  }
}

// ── removing ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Remove one of the person's factors. Refused when it is the last working one and a company asks them for one. Taking
 * the last one away also takes the recovery codes (they belong to having a second factor).
 */
export async function removeFactor(userId: number, factorId: number): Promise<'removed' | 'not_found' | 'last_required'> {
  const state = await factorState(userId)
  const target = state.factors.find((f) => f.id === factorId)
  if (!target) {
    const pending = await execute(`DELETE FROM user_factors WHERE user_id = ? AND factor_id = ? AND confirmed_at IS NULL`, [userId, factorId])
    return pending ? 'removed' : 'not_found'
  }
  const othersWork = state.factors.some((f) => f.id !== factorId && !f.disabled)
  if (!othersWork && !target.disabled && (await requiredAnywhere(userId))) return 'last_required'
  await transaction(async (conn) => {
    await conn.query(`DELETE FROM user_factors WHERE user_id = ? AND factor_id = ?`, [userId, factorId])
    const [rest] = (await conn.query(`SELECT 1 FROM user_factors WHERE user_id = ? AND confirmed_at IS NOT NULL LIMIT 1`, [userId])) as any
    if (!Array.isArray(rest) || rest.length === 0) await conn.query(`DELETE FROM recovery_codes WHERE user_id = ?`, [userId])
  })
  return 'removed'
}

// ── the sign-in ticket ───────────────────────────────────────────────────────────────────────────────────────────────

export type FirstStep = 'password' | 'google'
const TICKET_PURPOSE: Record<FirstStep, LinkPurpose> = { password: 'step_password', google: 'step_google' }

export async function issueTicket(userId: number, first: FirstStep): Promise<string> {
  return issueLink(userId, TICKET_PURPOSE[first])
}

/** Whose sign-in a ticket is, and how its first step was done, while it still works. */
export async function peekTicket(raw: unknown): Promise<{ userId: number; first: FirstStep } | null> {
  for (const first of ['password', 'google'] as const) {
    const userId = await peekLink(raw, TICKET_PURPOSE[first])
    if (userId != null) return { userId, first }
  }
  return null
}

/** Use the ticket up (two at once: one wins). */
export async function consumeTicket(raw: string, first: FirstStep): Promise<number | null> {
  return consumeLink(raw, TICKET_PURPOSE[first])
}

/** The answer a first step gives when a second is needed: the ticket, the ways in, and a passkey's challenge. */
export async function secondStepAnswer(userId: number, ticket: string, appUrl: string | null) {
  const app = await queryOne<any>(
    `SELECT 1 AS ok FROM user_factors WHERE user_id = ? AND kind = 'app' AND confirmed_at IS NOT NULL AND disabled_at IS NULL`,
    [userId],
  )
  const passkeys = await query<any>(`SELECT credential_id FROM user_factors WHERE user_id = ? AND kind = 'passkey' AND disabled_at IS NULL`, [userId])
  const left = await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM recovery_codes WHERE user_id = ? AND used_at IS NULL`, [userId])
  const rp = relyingParty(appUrl)
  const methods = [...(app ? ['app'] : []), ...(passkeys.length && rp ? ['passkey'] : []), ...(Number(left?.n ?? 0) > 0 ? ['recovery'] : [])]
  return {
    second_step: true as const,
    ticket,
    methods,
    ...(passkeys.length && rp
      ? {
          passkey: {
            challenge: stepChallenge(ticket),
            rpId: rp.rpId,
            allowCredentials: passkeys.map((r: any) => ({ type: 'public-key', id: credentialText(r.credential_id) })),
            timeout: 120000,
            userVerification: 'preferred',
          },
        }
      : {}),
  }
}
