/**
 * A small, valid tenant world written with plain SQL, for tests that need
 * rows in the user tables of a fresh database: an owner (whose new account
 * makes its own organisation, migrate-200) and a member of that organisation.
 * Tests add the organisation's own data (its books, its records) on top.
 * cleanup() deletes the organisation (its tables cascade) and both accounts,
 * leaving the reference tables untouched. (V1's project world, two cases with
 * a five-level tree and a flow on each leaf, left with V1's study tables,
 * doc 18, migrate-294.)
 */
import { randomBytes } from 'node:crypto';
import type { connect } from './db';

type Conn = Awaited<ReturnType<typeof connect>>;

export interface World {
  mark: string;
  ownerId: number;
  memberId: number;
  orgId: number;
  cleanup: () => Promise<void>;
}

async function insert(conn: Conn, sql: string, params: unknown[]): Promise<number> {
  const [r] = await conn.query(sql, params);
  return (r as { insertId: number }).insertId;
}

export async function substanceId(conn: Conn, name: string): Promise<number> {
  const [r] = await conn.query('SELECT substance_id FROM substances WHERE substance_name = ?', [name]);
  const row = (r as { substance_id: number }[])[0];
  if (!row) throw new Error(`Seed substance "${name}" is missing`);
  return row.substance_id;
}

export async function createAccount(conn: Conn, label: string): Promise<number> {
  const tag = `${label}-${randomBytes(4).toString('hex')}`;
  // '!' is not a bcrypt hash, so nobody can sign in as a test account.
  return insert(
    conn,
    `INSERT INTO account (username, email, password_hash, account_type, is_active) VALUES (?, ?, '!', 'user', 1)`,
    [tag, `${tag}@example.test`],
  );
}

export async function seedWorld(conn: Conn): Promise<World> {
  const mark = `dbtest-${randomBytes(4).toString('hex')}`;
  const ownerId = await createAccount(conn, `${mark}-owner`);
  const memberId = await createAccount(conn, `${mark}-member`);
  const [r] = await conn.query('SELECT current_org_id FROM account WHERE id = ?', [ownerId]);
  const orgId = Number((r as { current_org_id: number }[])[0].current_org_id);
  await conn.query(`INSERT INTO org_members (org_id, user_id, org_role) VALUES (?, ?, 'member')`, [orgId, memberId]);
  return {
    mark,
    ownerId,
    memberId,
    orgId,
    cleanup: async () => {
      // Each account made its own organisation; deleting one takes its tables with it (the books' append-only
      // guards stand aside once the organisation's row is gone, as in lib/org-data.ts deleteOrg).
      await conn.query(
        'DELETE FROM organizations WHERE org_id = ? OR org_id IN (SELECT current_org_id FROM account WHERE id = ?)',
        [orgId, memberId],
      );
      await conn.query('DELETE FROM account WHERE id IN (?, ?)', [ownerId, memberId]);
    },
  };
}
