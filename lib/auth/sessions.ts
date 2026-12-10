// Server-side sessions (security S3a). The token carries the raw id. The
// database stores only its SHA-256. Idle limit 1 hour, absolute limit 24
// hours (S-D2). Last seen moves at most once a minute.

import { createHash, randomBytes } from 'crypto'
import { execute, queryOne } from '@/lib/db-helpers'

const IDLE_MS = 60 * 60 * 1000
const ABSOLUTE_MS = 24 * 60 * 60 * 1000
const TOUCH_MS = 60 * 1000

export function hashSessionId(raw: string): string {
  return createHash('sha256').update(raw).digest('hex')
}

export function shortenAgent(agent: string | null): string | null {
  const text = (agent ?? '').replace(/\s+/g, ' ').trim()
  return text ? text.slice(0, 160) : null
}

/** Opens a session and returns the raw id to put in the token. */
export async function openSession(userId: number, userAgent: string | null): Promise<string> {
  const raw = randomBytes(32).toString('base64url')
  const now = Date.now()
  await execute(
    `INSERT INTO auth_sessions (user_id, token_hash, idle_expires_at, absolute_expires_at, user_agent)
     VALUES (?, ?, ?, ?, ?)`,
    [userId, hashSessionId(raw), new Date(now + IDLE_MS), new Date(now + ABSOLUTE_MS), shortenAgent(userAgent)],
  )
  return raw
}

type Row = {
  user_id: number
  last_seen_at: Date | string
  idle_expires_at: Date | string
  absolute_expires_at: Date | string
  revoked_at: Date | string | null
}

const past = (value: Date | string) => new Date(value).getTime() <= Date.now()

/** True when this session may still be used. A missing or dead session is false. Refuses without extending a dead one. */
export async function sessionIsLive(raw: string): Promise<boolean> {
  const hash = hashSessionId(raw)
  const row = await queryOne<Row>(
    `SELECT user_id, last_seen_at, idle_expires_at, absolute_expires_at, revoked_at
       FROM auth_sessions WHERE token_hash = ?`,
    [hash],
  )
  if (!row || row.revoked_at || past(row.idle_expires_at) || past(row.absolute_expires_at)) return false
  if (Date.now() - new Date(row.last_seen_at).getTime() >= TOUCH_MS) {
    await execute(
      `UPDATE auth_sessions SET last_seen_at = now(), idle_expires_at = now() + interval '1 hour'
        WHERE token_hash = ? AND revoked_at IS NULL`,
      [hash],
    )
  }
  return true
}

/** Ends one session; the number ended (0 or 1). */
export async function revokeSession(raw: string, reason: string): Promise<number> {
  return execute(
    `UPDATE auth_sessions SET revoked_at = now(), revoked_reason = ?
      WHERE token_hash = ? AND revoked_at IS NULL`,
    [reason.slice(0, 40), hashSessionId(raw)],
  )
}

/** Ends every session except the one identified by raw, which a password change keeps; the number ended. */
export async function revokeOtherSessions(userId: number, raw: string, reason: string = 'password-change'): Promise<number> {
  return execute(
    `UPDATE auth_sessions SET revoked_at = now(), revoked_reason = ?
      WHERE user_id = ? AND token_hash <> ? AND revoked_at IS NULL`,
    [reason, userId, hashSessionId(raw)],
  )
}

/** Ends every session. An account being disabled calls this. The number ended. */
export async function revokeAllSessions(userId: number, reason: string): Promise<number> {
  return execute(
    `UPDATE auth_sessions SET revoked_at = now(), revoked_reason = ?
      WHERE user_id = ? AND revoked_at IS NULL`,
    [reason.slice(0, 40), userId],
  )
}

export async function sessionUserId(raw: string): Promise<number | null> {
  const row = await queryOne<{ user_id: number }>(`SELECT user_id FROM auth_sessions WHERE token_hash = ?`, [hashSessionId(raw)])
  return row ? Number(row.user_id) : null
}
