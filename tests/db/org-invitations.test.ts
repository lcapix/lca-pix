/**
 * Invitations to join an organisation (migrate-291; doc 15 R6.6), against the suite's database:
 *  - a row holds only a 64-hex hash, a trimmed address with an @, one of the three roles (never owner), and expires
 *    after it was made;
 *  - a hash is unique, and an organisation has at most one open invitation per address (the address compared
 *    without case); once that one ends, a new one may be made;
 *  - an invitation ends once, one way (accepted, declined or cancelled), and accepted_by only with accepted_at;
 *  - rows go with their organisation; the inviter's id is let go with their account;
 *  - the security log takes the invitation kinds.
 */
import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';

type Conn = Awaited<ReturnType<typeof connect>>;
let conn: Conn;
const made: number[] = [];

/** An account, and the organisation the sign-up trigger made for it. */
async function owner(tag: string): Promise<{ id: number; org: number }> {
  const email = `dbtest-inv-${tag}-${Date.now().toString(36)}@example.test`;
  const [r] = await rows(
    conn,
    `WITH a AS (INSERT INTO account (username, email, password_hash, account_type, is_active) VALUES (?, ?, '!', 'user', 1) RETURNING id) SELECT id FROM a`,
    [email.slice(0, 40), email],
  );
  const id = Number(r.id);
  made.push(id);
  const [o] = await rows(conn, `SELECT org_id FROM org_members WHERE user_id = ? AND org_role = 'owner'`, [id]);
  return { id, org: Number(o.org_id) };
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

const invite = (org: number, by: number | null, email: string, o: { role?: string; h?: string; expires?: string; ending?: string } = {}) =>
  refused(
    `INSERT INTO org_invitations (org_id, email, org_role, invited_by, token_hash, expires_at${o.ending ? `, ${o.ending}` : ''})
     VALUES (?, ?, ?, ?, ?, ${o.expires ?? "now() + interval '7 days'"}${o.ending ? ', now()' : ''})`,
    [org, email, o.role ?? 'member', by, o.h ?? hash()],
  );

beforeAll(async () => {
  conn = await connect();
});

afterAll(async () => {
  for (const id of made) {
    await rows(conn, `DELETE FROM organizations WHERE created_by = ? OR org_id IN (SELECT org_id FROM org_members WHERE user_id = ? AND org_role = 'owner')`, [id, id]).catch(() => {});
    await rows(conn, `DELETE FROM org_members WHERE user_id = ?`, [id]).catch(() => {});
    await rows(conn, `DELETE FROM account WHERE id = ?`, [id]).catch(() => {});
  }
  await rows(conn, `DELETE FROM security_events WHERE user_id = ANY(?)`, [made]).catch(() => {});
  await conn.end();
});

describe('org_invitations (migrate-291)', () => {
  it('holds only a 64-hex hash, a trimmed address with an @, a role other than owner, expiring after it was made', async () => {
    const o = await owner('shape');
    expect(await invite(o.org, o.id, 'a@example.test')).toBeNull();
    expect(await invite(o.org, o.id, 'b@example.test', { role: 'admin' })).toBeNull();
    expect(await invite(o.org, o.id, 'c@example.test', { role: 'accountant' })).toBeNull();
    expect(await invite(o.org, o.id, 'd@example.test', { role: 'owner' })).toMatch(/check/i);
    expect(await invite(o.org, o.id, 'e@example.test', { h: 'not-a-hash'.padEnd(64, 'x') })).toMatch(/check/i);
    expect(await invite(o.org, o.id, 'f@example.test', { h: hash().toUpperCase() })).toMatch(/check/i);
    expect(await invite(o.org, o.id, ' g@example.test')).toMatch(/check/i);
    expect(await invite(o.org, o.id, 'no-at-sign')).toMatch(/check/i);
    expect(await invite(o.org, o.id, '@example.test')).toMatch(/check/i);
    expect(await invite(o.org, o.id, 'h@example.test', { expires: "now() - interval '1 second'" })).toMatch(/org_invitations__expires_after_created|check/i);
  });

  it('keeps each hash unique, and one open invitation per organisation and address, whatever its case', async () => {
    const o = await owner('unique');
    const p = await owner('unique2');
    const h = hash();
    expect(await invite(o.org, o.id, 'one@example.test', { h })).toBeNull();
    expect(await invite(p.org, p.id, 'other@example.test', { h })).toMatch(/duplicate|unique/i);
    expect(await invite(o.org, o.id, 'ONE@example.test')).toMatch(/org_invitations__one_open|duplicate|unique/i);
    // Another organisation may invite the same address.
    expect(await invite(p.org, p.id, 'one@example.test')).toBeNull();
    // Once the open one ends, a new one may be made.
    await rows(conn, `UPDATE org_invitations SET cancelled_at = now() WHERE org_id = ? AND email = 'one@example.test'`, [o.org]);
    expect(await invite(o.org, o.id, 'one@example.test')).toBeNull();
  });

  it('ends once, one way; accepted_by only with accepted_at', async () => {
    const o = await owner('ending');
    expect(await invite(o.org, o.id, 'x@example.test', { ending: 'declined_at' })).toBeNull();
    const two = await refused(
      `INSERT INTO org_invitations (org_id, email, org_role, token_hash, expires_at, accepted_at, cancelled_at) VALUES (?, 'y@example.test', 'member', ?, now() + interval '1 day', now(), now())`,
      [o.org, hash()],
    );
    expect(two).toMatch(/org_invitations__one_ending|check/i);
    const by = await refused(
      `INSERT INTO org_invitations (org_id, email, org_role, token_hash, expires_at, accepted_by) VALUES (?, 'z@example.test', 'member', ?, now() + interval '1 day', ?)`,
      [o.org, hash(), o.id],
    );
    expect(by).toMatch(/org_invitations__accepted_by_with_accepted|check/i);
  });

  it('goes with its organisation, and lets the inviter go with their account', async () => {
    const o = await owner('cascade');
    const inviter = await owner('cascade-inviter');
    expect(await invite(o.org, inviter.id, 'keep@example.test')).toBeNull();
    await rows(conn, `DELETE FROM org_members WHERE user_id = ?`, [inviter.id]);
    await rows(conn, `DELETE FROM organizations WHERE org_id = ?`, [inviter.org]);
    await rows(conn, `DELETE FROM account WHERE id = ?`, [inviter.id]);
    const [kept] = await rows(conn, `SELECT invited_by FROM org_invitations WHERE org_id = ? AND email = 'keep@example.test'`, [o.org]);
    expect(kept.invited_by).toBeNull();
    await rows(conn, `DELETE FROM org_members WHERE org_id = ?`, [o.org]);
    await rows(conn, `DELETE FROM organizations WHERE org_id = ?`, [o.org]);
    const [n] = await rows(conn, `SELECT count(*)::int AS n FROM org_invitations WHERE org_id = ?`, [o.org]);
    expect(n.n).toBe(0);
  });

  it('lets the security log take the invitation kinds, and still refuses others', async () => {
    const o = await owner('kinds');
    for (const kind of ['member.invited', 'invitation.accepted', 'invitation.declined', 'invitation.cancelled']) {
      expect(await refused(`INSERT INTO security_events (user_id, kind) VALUES (?, ?)`, [o.id, kind])).toBeNull();
    }
    expect(await refused(`INSERT INTO security_events (user_id, kind) VALUES (?, ?)`, [o.id, 'invitation.forwarded'])).toMatch(/check/i);
  });
});
