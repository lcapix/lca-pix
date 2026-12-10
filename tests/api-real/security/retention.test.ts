/**
 * The day's retention pass (lib/ops/retention.ts, doc 15 R6.12): what goes and what stays, by age. Rows are made
 * directly with their ages (no API makes a year-old row); the pass is the app's own call, so under TEST_AS_APP_ROLE=1
 * it runs as lcapix_app, as in production. This file runs alone (fileParallelism: false), so the pass deleting other
 * old rows in the suite's database touches no other test.
 */
import { createHash, randomBytes } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { sql, sqlOne } from '../support/db'
import { createUser, type TestUser } from '../support/users'
import { runRetention } from '@/lib/ops/retention'

const hash = () => createHash('sha256').update(randomBytes(32)).digest('hex')
const ids: Record<string, number> = {}
let user: TestUser

/** An INSERT ... RETURNING id, read as a SELECT (the runner answers an INSERT with a header, not rows). */
async function make(name: string, query: string, params: unknown[]) {
  const row = await sqlOne<any>(`WITH made AS (${query}) SELECT * FROM made`, params)
  ids[name] = Number(Object.values(row)[0])
}
const still = async (table: string, idCol: string, name: string) =>
  !!(await sqlOne(`SELECT 1 AS x FROM ${table} WHERE ${idCol} = ?`, [ids[name]]))

beforeAll(async () => {
  user = await createUser('r612-retention', { company: 'R6.12 Retention Works' })
  const org = (await sqlOne<any>('SELECT org_id FROM org_members WHERE user_id = ? LIMIT 1', [user.id])).org_id
  const ev = `INSERT INTO security_events (occurred_at, user_id, kind, details) VALUES (now() - ?::interval, ?, 'sign_in.failed', '{}') RETURNING event_id`
  await make('event_13_months', ev, ['13 months', user.id])
  await make('event_11_months', ev, ['11 months', user.id])
  const ses = `INSERT INTO auth_sessions (user_id, token_hash, created_at, last_seen_at, idle_expires_at, absolute_expires_at, revoked_at)
    VALUES (?, ?, now() - ?::interval, now() - ?::interval, now() - ?::interval + interval '1 hour', now() - ?::interval + interval '24 hours', ?::timestamptz) RETURNING session_id`
  await make('session_ended_40_days', ses, [user.id, hash(), '40 days', '40 days', '40 days', '40 days', null])
  await make('session_ended_20_days', ses, [user.id, hash(), '20 days', '20 days', '20 days', '20 days', null])
  await make('session_signed_out_40_days', ses, [user.id, hash(), '1 hour', '1 hour', '1 hour', '1 hour', new Date(Date.now() - 40 * 86400e3).toISOString()])
  const tok = `INSERT INTO auth_tokens (user_id, purpose, token_hash, created_at, expires_at, used_at)
    VALUES (?, 'reset_password', ?, now() - ?::interval, now() - ?::interval + interval '1 hour', ?::timestamptz) RETURNING token_id`
  await make('token_expired_40_days', tok, [user.id, hash(), '40 days', '40 days', null])
  await make('token_used_40_days', tok, [user.id, hash(), '2 hours', '2 hours', new Date(Date.now() - 40 * 86400e3).toISOString()])
  await make('token_open', tok, [user.id, hash(), '0 seconds', '0 seconds', null])
  const inv = `INSERT INTO org_invitations (org_id, email, org_role, invited_by, token_hash, created_at, expires_at, declined_at)
    VALUES (?, ?, 'member', ?, ?, now() - ?::interval, now() - ?::interval + interval '7 days', ?::timestamptz) RETURNING invitation_id`
  await make('invitation_expired_40_days', inv, [org, 'old-r612@example.test', user.id, hash(), '47 days', '47 days', null])
  await make('invitation_open', inv, [org, 'open-r612@example.test', user.id, hash(), '1 day', '1 day', null])
  await sql(`INSERT INTO rate_counters (policy, key_hash, window_start, hits, expires_at) VALUES ('r612-test', ?, now() - interval '2 hours', 1, now() - interval '1 hour'), ('r612-test', ?, now(), 1, now() + interval '1 hour')`, [hash(), hash()])
})

describe('the retention pass', () => {
  it('deletes what only described a moment that has passed, and keeps the rest', async () => {
    const run = await runRetention()
    expect(run.ran).toBe(true)
    for (const t of ['security_events', 'auth_sessions', 'auth_tokens', 'org_invitations', 'rate_counters']) expect(run.deleted[t], t).toBeGreaterThanOrEqual(1)

    expect(await still('security_events', 'event_id', 'event_13_months')).toBe(false)
    expect(await still('security_events', 'event_id', 'event_11_months')).toBe(true)
    expect(await still('auth_sessions', 'session_id', 'session_ended_40_days')).toBe(false)
    expect(await still('auth_sessions', 'session_id', 'session_signed_out_40_days')).toBe(false)
    expect(await still('auth_sessions', 'session_id', 'session_ended_20_days')).toBe(true)
    expect(await still('auth_tokens', 'token_id', 'token_expired_40_days')).toBe(false)
    expect(await still('auth_tokens', 'token_id', 'token_used_40_days')).toBe(false)
    expect(await still('auth_tokens', 'token_id', 'token_open')).toBe(true)
    expect(await still('org_invitations', 'invitation_id', 'invitation_expired_40_days')).toBe(false)
    expect(await still('org_invitations', 'invitation_id', 'invitation_open')).toBe(true)
    const counters = await sql<any>(`SELECT expires_at > now() AS live FROM rate_counters WHERE policy = 'r612-test'`)
    expect(counters.map((c) => Boolean(c.live))).toEqual([true])
  })

  it('the security log still refuses deleting a row younger than a year', async () => {
    await expect(sql('DELETE FROM security_events WHERE event_id = ?', [ids.event_11_months])).rejects.toThrow(/never edited/)
  })
})
