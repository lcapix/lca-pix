/**
 * Email links and the confirmed-email date (migrate-290; doc 15 R6.5), against the suite's database:
 *  - an account written directly (Google, fixtures, seeds) counts as confirmed; only a NULL written on purpose does not;
 *  - a link row holds only a 64-hex hash, one of the two purposes, and expires after it was made;
 *  - a hash is unique;
 *  - link rows go with their account;
 *  - the security log takes the new email and password kinds.
 */
import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';

type Conn = Awaited<ReturnType<typeof connect>>;
let conn: Conn;
const made: number[] = [];

async function account(tag: string, verified: 'default' | 'null' = 'default'): Promise<number> {
  const email = `dbtest-tok-${tag}-${Date.now().toString(36)}@example.test`;
  const cols = verified === 'null' ? ', email_verified_at' : '';
  const vals = verified === 'null' ? ', NULL' : '';
  const [r] = await rows(
    conn,
    `WITH a AS (INSERT INTO account (username, email, password_hash, account_type, is_active${cols}) VALUES (?, ?, '!', 'user', 1${vals}) RETURNING id) SELECT id FROM a`,
    [email.slice(0, 40), email],
  );
  made.push(Number(r.id));
  return Number(r.id);
}

const hash = () => createHash('sha256').update(randomBytes(32)).digest('hex');

const refused = async (sql: string, params: unknown[] = []) => {
  try {
    await rows(conn, sql, params as any[]);
    return null;
  } catch (e: any) {
    return String(e.message);
  }
};

const link = (userId: number, h: string, purpose = 'verify_email', expires = "now() + interval '1 hour'") =>
  refused(`INSERT INTO auth_tokens (user_id, purpose, token_hash, expires_at) VALUES (?, ?, ?, ${expires})`, [userId, purpose, h]);

beforeAll(async () => {
  conn = await connect();
});

afterAll(async () => {
  for (const id of made) {
    await rows(conn, `DELETE FROM org_members WHERE user_id = ?`, [id]).catch(() => {});
    await rows(conn, `DELETE FROM account WHERE id = ?`, [id]).catch(() => {});
  }
  await rows(conn, `DELETE FROM security_events WHERE user_id = ANY(?)`, [made]).catch(() => {});
  await conn.end();
});

describe('auth_tokens and email_verified_at (migrate-290)', () => {
  it('counts a directly written account as confirmed, and a NULL written on purpose as not', async () => {
    const plain = await account('plain');
    const waiting = await account('waiting', 'null');
    const [a] = await rows(conn, 'SELECT email_verified_at FROM account WHERE id = ?', [plain]);
    const [b] = await rows(conn, 'SELECT email_verified_at FROM account WHERE id = ?', [waiting]);
    expect(a.email_verified_at).not.toBeNull();
    expect(b.email_verified_at).toBeNull();
  });

  it('holds only a 64-hex hash, one of two purposes, expiring after it was made', async () => {
    const id = await account('shape');
    expect(await link(id, hash())).toBeNull();
    expect(await link(id, hash(), 'reset_password')).toBeNull();
    expect(await link(id, 'not-a-hash'.padEnd(64, 'x'))).toMatch(/check/i);
    expect(await link(id, hash().toUpperCase())).toMatch(/check/i);
    expect(await link(id, hash(), 'magic_login')).toMatch(/check/i);
    expect(await link(id, hash(), 'verify_email', "now() - interval '1 second'")).toMatch(/auth_tokens__expires_after_created|check/i);
  });

  it('keeps each hash unique', async () => {
    const id = await account('unique');
    const h = hash();
    expect(await link(id, h)).toBeNull();
    expect(await link(id, h)).toMatch(/duplicate|unique/i);
  });

  it('deletes link rows with their account', async () => {
    const id = await account('cascade');
    expect(await link(id, hash())).toBeNull();
    await rows(conn, 'DELETE FROM account WHERE id = ?', [id]);
    const [n] = await rows(conn, 'SELECT count(*)::int AS n FROM auth_tokens WHERE user_id = ?', [id]);
    expect(n.n).toBe(0);
  });

  it('lets the security log take the email and password kinds, and still refuses others', async () => {
    const id = await account('kinds');
    for (const kind of ['email.verified', 'password.changed', 'password.reset_requested', 'password.reset']) {
      expect(await refused(`INSERT INTO security_events (user_id, kind) VALUES (?, ?)`, [id, kind])).toBeNull();
    }
    expect(await refused(`INSERT INTO security_events (user_id, kind) VALUES (?, ?)`, [id, 'password.shown'])).toMatch(/check/i);
  });
});
