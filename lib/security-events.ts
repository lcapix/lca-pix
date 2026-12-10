/**
 * The security event log (doc 15 R6.4; SECURITY_PLAN S8; table security_events, migrate-289).
 *
 * Each route that signs someone in or out, ends sessions, changes how they sign in, refuses them for going too fast,
 * or changes who belongs to an organisation writes one event here. A person reads their own in Settings
 * (GET /api/auth/security-events).
 *
 * Writing never fails the request: a sign-in that worked is not undone because its log line could not be written.
 * The failure is reported instead (reportError), so monitoring sees a log that stopped.
 *
 * Twenty failed sign-ins on one account within ten minutes is a burst: reported once, as it crosses twenty (the
 * per-account limit, RATE_LIMITS.loginAccount, stops the twenty-first within its hour).
 */
import { query, queryOne } from '@/lib/db-helpers'
import { reportError } from '@/lib/observability/report'
import { clientIp, type RateLimitPolicy, type RateLimitResult } from '@/lib/rate-limit'

export const SECURITY_EVENT_KINDS = [
  'sign_in',
  'sign_in.failed',
  'sign_in.method_changed',
  'sign_up',
  'sign_out',
  'sessions.ended',
  'rate_limit.hit',
  'member.added',
  'member.removed',
  'member.role_changed',
  'email.verified',
  'password.changed',
  'password.reset_requested',
  'password.reset',
  'member.invited',
  'invitation.accepted',
  'invitation.declined',
  'invitation.cancelled',
  'factor.added',
  'factor.removed',
  'factor.disabled',
  'recovery_codes.made',
  'recovery_code.used',
  'org.factor_rule',
] as const
export type SecurityEventKind = (typeof SECURITY_EVENT_KINDS)[number]

/** Why a sign-in failed, as a class: never the password, never the email typed. */
export type FailureReason = 'wrong_password' | 'no_account' | 'inactive' | 'unverified' | 'wrong_code' | 'factor_locked'

type Req = { headers: { get(name: string): string | null } }

export interface SecurityEvent {
  userId?: number | null
  subjectUserId?: number | null
  details?: Record<string, string | number | boolean | null>
  /** The request it came in on: its address and browser are kept. */
  request?: Req
}

export const BURST = { failures: 20, minutes: 10 }

const agentOf = (request?: Req) => {
  const text = (request?.headers.get('user-agent') ?? '').replace(/\s+/g, ' ').trim()
  return text ? text.slice(0, 160) : null
}
const addressOf = (request?: Req) => {
  if (!request) return null
  const ip = clientIp(request as Request)
  return ip && ip !== 'unknown' ? ip.slice(0, 64) : null
}

/** Write one event. Never throws. */
export async function recordSecurityEvent(kind: SecurityEventKind, e: SecurityEvent = {}): Promise<void> {
  try {
    await query(
      `INSERT INTO security_events (user_id, subject_user_id, kind, address, user_agent, details) VALUES (?, ?, ?, ?, ?, ?::jsonb)`,
      [e.userId ?? null, e.subjectUserId ?? null, kind, addressOf(e.request), agentOf(e.request), JSON.stringify(e.details ?? {})],
    )
    if (kind === 'sign_in.failed' && e.userId) await reportBurst(e.userId)
  } catch (err) {
    reportError(err, { event: 'security_events.write_failed', kind, user_id: e.userId ?? null })
  }
}

/**
 * A limit's first refusal in its window, for the person (signed in) or the address: one line per window, however many
 * requests it goes on refusing. A counter that is down (503) is not a refusal of the caller and is not recorded.
 */
export async function noteRefusal(policy: RateLimitPolicy, result: RateLimitResult, who: { userId?: number | null; request?: Req }): Promise<void> {
  if (result.allowed || result.unavailable || !result.firstRefusal) return
  await recordSecurityEvent('rate_limit.hit', { userId: who.userId ?? null, request: who.request, details: { policy: policy.id } })
}

async function reportBurst(userId: number) {
  const row = await queryOne<{ n: number }>(
    `SELECT count(*)::int AS n FROM security_events
      WHERE user_id = ? AND kind = 'sign_in.failed' AND occurred_at > now() - make_interval(mins => ?)`,
    [userId, BURST.minutes],
  )
  if (Number(row?.n) === BURST.failures) {
    reportError(new Error(`${BURST.failures} failed sign-ins on one account within ${BURST.minutes} minutes`), {
      event: 'security.sign_in_burst',
      user_id: userId,
    })
  }
}

export interface ShownEvent {
  event_id: number
  occurred_at: string
  kind: SecurityEventKind
  /** True when the person reading is the one the change was about, not the one who made it. */
  about_you: boolean
  address: string | null
  user_agent: string | null
  details: Record<string, unknown>
  /** The other person in a member change, and the organisation, by name while they still exist. */
  other_person: string | null
  organisation: string | null
}

/** A person's own events, newest first: what they did, and member changes made about them. */
export async function eventsFor(userId: number, limit = 50): Promise<ShownEvent[]> {
  const rows = await query<any>(
    `SELECT e.event_id, e.occurred_at, e.kind, e.address, e.user_agent, e.details,
            (e.subject_user_id = ? AND (e.user_id IS DISTINCT FROM ?)) AS about_you,
            coalesce(o.full_name, o.username) AS other_person, g.org_name AS organisation
       FROM security_events e
       LEFT JOIN account o ON o.id = CASE WHEN e.subject_user_id = ? AND (e.user_id IS DISTINCT FROM ?) THEN e.user_id ELSE e.subject_user_id END
       LEFT JOIN organizations g ON g.org_id = (e.details->>'org_id')::integer
      WHERE e.user_id = ? OR e.subject_user_id = ?
      ORDER BY e.occurred_at DESC, e.event_id DESC
      LIMIT ?`,
    [userId, userId, userId, userId, userId, userId, Math.max(1, Math.min(200, limit))],
  )
  return rows.map((r: any) => ({
    event_id: Number(r.event_id),
    occurred_at: new Date(r.occurred_at).toISOString(),
    kind: String(r.kind) as SecurityEventKind,
    about_you: Boolean(r.about_you),
    address: r.address ?? null,
    user_agent: r.user_agent ?? null,
    details: typeof r.details === 'string' ? JSON.parse(r.details) : (r.details ?? {}),
    other_person: r.other_person ?? null,
    organisation: r.organisation ?? null,
  }))
}
