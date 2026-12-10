/**
 * What is kept, and for how long (doc 15 R6.12; R6.4 put the security log's year in the database itself). Once a day,
 * on one server at a time, rows that only described a moment that has passed go:
 *   - the security log's rows over a year old (its trigger allows nothing younger: migrate-289);
 *   - sessions that ended (signed out, replaced, or past their 24 hours) more than 30 days ago;
 *   - email links, sign-in tickets and enrolment tokens that expired or were used more than 30 days ago;
 *   - invitations that ended or expired more than 30 days ago (as inviting again already does for one company);
 *   - rate counters past their window (as the limiter already does as it goes).
 * Companies' records are not touched: they are the plant's to keep (V2_OPERATIONS.md, a customer's data).
 *
 * These tables have no org_id and no row-level security, so the app's own role (lcapix_app) deletes from them.
 */
import { transaction } from '@/lib/db-helpers'

/** The lock key space for retention (7235 company setup, 7237 a company's files). */
const RETENTION_LOCK = 7238

/** The security log's year is the trigger's own interval (a calendar year, not 365 days); the rest go 30 days after they end. */
export const KEPT = { security_events: '1 year', ended: '30 days' } as const

const STEPS: Array<[table: string, sql: string]> = [
  ['security_events', `DELETE FROM security_events WHERE occurred_at < now() - interval '${KEPT.security_events}'`],
  ['auth_sessions', `DELETE FROM auth_sessions WHERE LEAST(coalesce(revoked_at, 'infinity'), absolute_expires_at) < now() - interval '${KEPT.ended}'`],
  ['auth_tokens', `DELETE FROM auth_tokens WHERE LEAST(coalesce(used_at, 'infinity'), expires_at) < now() - interval '${KEPT.ended}'`],
  ['org_invitations', `DELETE FROM org_invitations WHERE LEAST(coalesce(accepted_at, declined_at, cancelled_at, 'infinity'), expires_at) < now() - interval '${KEPT.ended}'`],
  ['rate_counters', `DELETE FROM rate_counters WHERE expires_at < now()`],
]

export interface RetentionRun {
  /** False when another server holds the day's run. */
  ran: boolean
  deleted: Record<string, number>
}

/** One pass, in one transaction, under a lock another server's pass skips rather than waits for. */
export async function runRetention(): Promise<RetentionRun> {
  return transaction(async (conn) => {
    const [[got]]: any = await conn.query(`SELECT pg_try_advisory_xact_lock(${RETENTION_LOCK}, 0) AS ok`)
    if (!got?.ok) return { ran: false, deleted: {} }
    const deleted: Record<string, number> = {}
    for (const [table, sql] of STEPS) {
      const [[row]]: any = await conn.query(`WITH gone AS (${sql} RETURNING 1) SELECT count(*)::int AS n FROM gone`)
      deleted[table] = Number(row?.n ?? 0)
    }
    return { ran: true, deleted }
  })
}

const DAY_MS = 24 * 60 * 60 * 1000
let timer: ReturnType<typeof setInterval> | null = null

/**
 * Start the daily pass in this server (instrumentation.ts, production): the first an hour after start, then every 24
 * hours. A failed pass is reported and the next day tries again; it never stops the server.
 */
export function scheduleRetention(log: (counts: RetentionRun) => void, report: (err: unknown) => void): void {
  if (timer) return
  const pass = () => { runRetention().then(log, report) }
  setTimeout(pass, 60 * 60 * 1000).unref?.()
  timer = setInterval(pass, DAY_MS)
  timer.unref?.()
}
