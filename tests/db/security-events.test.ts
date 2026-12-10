/**
 * The security log (migrate-289; doc 15 R6.4, SECURITY_PLAN S8), against the suite's database:
 *  - a row is never edited;
 *  - a row is not deleted while an account it names still exists, and is once they are all gone;
 *  - a row a year old may be deleted (the retention job's room, R6.12);
 *  - the table takes only the kinds the app writes, and details only as an object.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';

type Conn = Awaited<ReturnType<typeof connect>>;
let conn: Conn;
const made: number[] = [];

async function account(tag: string): Promise<number> {
  const email = `dbtest-sec-${tag}-${Date.now().toString(36)}@example.test`;
  const [r] = await rows(
    conn,
    `WITH a AS (INSERT INTO account (username, email, password_hash, account_type, is_active) VALUES (?, ?, '!', 'user', 1) RETURNING id) SELECT id FROM a`,
    [email.slice(0, 40), email],
  );
  made.push(Number(r.id));
  return Number(r.id);
}

async function event(kind: string, userId: number | null, subject: number | null = null, at = 'now()'): Promise<number> {
  const [r] = await rows(
    conn,
    `WITH e AS (INSERT INTO security_events (user_id, subject_user_id, kind, occurred_at, details) VALUES (?, ?, ?, ${at}, '{}'::jsonb) RETURNING event_id) SELECT event_id FROM e`,
    [userId, subject, kind],
  );
  return Number(r.event_id);
}

const refused = async (sql: string, params: unknown[] = []) => {
  try {
    await rows(conn, sql, params as any[]);
    return null;
  } catch (e: any) {
    return String(e.message);
  }
};

beforeAll(async () => {
  conn = await connect();
});

afterAll(async () => {
  for (const id of made) {
    await rows(conn, `DELETE FROM org_members WHERE user_id = ?`, [id]).catch(() => {});
    await rows(conn, `DELETE FROM account WHERE id = ?`, [id]).catch(() => {});
  }
  await rows(conn, `DELETE FROM security_events WHERE user_id = ANY(?) OR subject_user_id = ANY(?)`, [made, made]).catch(() => {});
  await conn.end();
});

describe('the security log', () => {
  it('is never edited', async () => {
    const who = await account('edit');
    const id = await event('sign_in', who);
    expect(await refused(`UPDATE security_events SET kind = 'sign_out' WHERE event_id = ?`, [id])).toMatch(/never edited/);
    expect(await refused(`UPDATE security_events SET details = '{"x":1}'::jsonb WHERE event_id = ?`, [id])).toMatch(/never edited/);
  });

  it('keeps a row while an account it names exists, and lets it go once they are all gone', async () => {
    const actor = await account('actor');
    const subject = await account('subject');
    const id = await event('member.added', actor, subject);
    expect(await refused(`DELETE FROM security_events WHERE event_id = ?`, [id])).toMatch(/never edited/);
    await rows(conn, `DELETE FROM org_members WHERE user_id = ?`, [actor]);
    await rows(conn, `DELETE FROM account WHERE id = ?`, [actor]);
    // The subject's account is still there: the row stays, as their history.
    expect(await refused(`DELETE FROM security_events WHERE event_id = ?`, [id])).toMatch(/never edited/);
    await rows(conn, `DELETE FROM org_members WHERE user_id = ?`, [subject]);
    await rows(conn, `DELETE FROM account WHERE id = ?`, [subject]);
    expect(await refused(`DELETE FROM security_events WHERE event_id = ?`, [id])).toBeNull();
    expect(await rows(conn, `SELECT 1 FROM security_events WHERE event_id = ?`, [id])).toEqual([]);
  });

  it('keeps a row with no account at all (a failed sign-in for an email with no account) until it is a year old', async () => {
    const fresh = await event('sign_in.failed', null);
    expect(await refused(`DELETE FROM security_events WHERE event_id = ?`, [fresh])).toMatch(/never edited/);
    const old = await event('sign_in.failed', null, null, `now() - interval '1 year 1 day'`);
    expect(await refused(`DELETE FROM security_events WHERE event_id = ?`, [old])).toBeNull();
    // The fresh one is left for the suite's database: it names no account and is kept, as the rule says.
  });

  it('takes only the kinds the app writes, and details only as an object', async () => {
    const who = await account('kinds');
    expect(await refused(`INSERT INTO security_events (user_id, kind) VALUES (?, 'password.read')`, [who])).toMatch(/check/i);
    expect(await refused(`INSERT INTO security_events (user_id, kind, details) VALUES (?, 'sign_in', '[1]'::jsonb)`, [who])).toMatch(/check/i);
  });

  it('allows every kind lib/security-events.ts names, and only those', async () => {
    const { SECURITY_EVENT_KINDS } = await import('@/lib/security-events');
    const [r] = await rows(conn, `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = 'security_events'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%kind%'`);
    const inTable = [...String(r.def).matchAll(/'([a-z_.]+)'/g)].map((m) => m[1]).sort();
    expect(inTable).toEqual([...SECURITY_EVENT_KINDS].sort());
  });
});
