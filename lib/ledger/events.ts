// The books' history (V2 Phase 9a, migrate-217): what the database recorded
// as each change happened, newest first. Read only: nothing in the app
// writes these rows, the triggers do.

import type { Conn } from './books'

export const EVENT_ACTIONS = [
  'entry.posted',
  'entry.reversed',
  'bill.voided',
  'invoice.voided',
  'bank.matched',
  'period.closed',
  'period.reopened',
  'account.created',
  'account.changed',
  'settings.changed',
  'year.closed',
  'year.reopened',
  'draft.approved',
  'draft.rejected',
] as const
export type EventAction = (typeof EVENT_ACTIONS)[number]

export interface BooksEvent {
  event_id: number
  occurred_at: string
  user_id: number | null
  user_name: string | null
  action: EventAction
  subject_id: number | null
  reason: string | null
  details: Record<string, unknown>
}

/** Events between `from` and `to` (dates, inclusive), optionally of one action; at most `limit` (500), older than `before` (an event id) for the next page. */
export async function listEvents(
  conn: Conn,
  orgId: number,
  opts: { from?: string | null; to?: string | null; action?: EventAction | null; before?: number | null; limit?: number },
): Promise<BooksEvent[]> {
  const limit = Math.min(Math.max(opts.limit ?? 200, 1), 500)
  const [rows] = await conn.query(
    `SELECT e.event_id, to_char(e.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS occurred_at, e.user_id,
            coalesce(NULLIF(btrim(a.full_name), ''), a.username) AS user_name, e.action, e.subject_id, e.reason, e.details
       FROM books_events e LEFT JOIN account a ON a.id = e.user_id
      WHERE e.org_id = ?
        AND (?::date IS NULL OR e.occurred_at >= ?::date)
        AND (?::date IS NULL OR e.occurred_at < ?::date + 1)
        AND (?::text IS NULL OR e.action = ?::text)
        AND (?::bigint IS NULL OR e.event_id < ?::bigint)
      ORDER BY e.event_id DESC
      LIMIT ${limit}`,
    [orgId, opts.from ?? null, opts.from ?? null, opts.to ?? null, opts.to ?? null, opts.action ?? null, opts.action ?? null, opts.before ?? null, opts.before ?? null],
  )
  return (rows as any[]).map((r) => ({
    event_id: Number(r.event_id),
    occurred_at: String(r.occurred_at),
    user_id: r.user_id === null ? null : Number(r.user_id),
    user_name: r.user_name ?? null,
    action: r.action,
    subject_id: r.subject_id === null ? null : Number(r.subject_id),
    reason: r.reason ?? null,
    details: typeof r.details === 'string' ? JSON.parse(r.details) : (r.details ?? {}),
  }))
}
