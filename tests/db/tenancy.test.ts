/**
 * Tenancy (migrate-200, V2 Phase 2a), against Postgres.
 *
 * 1. The backfill keeps every person's reach: after it, each account reaches
 *    exactly the projects and cases it reached before (owner or member, with
 *    no organisations at all), now through the organisation gate too. The
 *    pre-migration state is rebuilt inside a transaction and rolled back.
 * 2. The triggers: a new account gets its own organisation; a new project
 *    takes its owner's current one; a person added to a project joins it.
 * 3. Row-level security on org_settings holds under a plain role (a
 *    superuser, like the test connection, bypasses it): each organisation
 *    sees only its own row, none without app.org_id, and cannot write
 *    another's.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';
import { createAccount } from './support/world';

let conn: Awaited<ReturnType<typeof connect>>;
const ids: Record<string, number> = {};
const projects: Record<string, number> = {};

async function insert(sql: string, params: unknown[]) {
  const [r] = await conn.query(sql, params);
  return (r as { insertId: number }).insertId;
}

const PERMISSION = (name: string) => `(SELECT permission_id FROM permissions WHERE permission_name = '${name}')`;

/** Before organisations: a project is reached by its owner and its members. */
const REACH_OLD = `
  SELECT a.id AS user_id, p.project_id
    FROM account a JOIN project p ON p.owner_id = a.id OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.project_id AND pm.user_id = a.id)
   WHERE a.id = ANY(?) ORDER BY 1, 2`;
/** After: the same, and a member of the project's organisation (the gate in lib/auth). */
const REACH_NEW = `
  SELECT a.id AS user_id, p.project_id
    FROM account a JOIN project p ON (p.owner_id = a.id OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.project_id AND pm.user_id = a.id))
     AND EXISTS (SELECT 1 FROM org_members m WHERE m.org_id = p.org_id AND m.user_id = a.id)
   WHERE a.id = ANY(?) ORDER BY 1, 2`;
const CASES = `SELECT a.id AS user_id, COUNT(c.case_id)::int AS n FROM account a JOIN project p ON p.owner_id = a.id OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.project_id AND pm.user_id = a.id) JOIN case_table c ON c.project_id = p.project_id WHERE a.id = ANY(?) GROUP BY a.id ORDER BY 1`;

beforeAll(async () => {
  conn = await connect();
  for (const who of ['ana', 'ben', 'cy', 'dee']) ids[who] = await createAccount(conn, `tenancy-${who}`);
  for (const [name, owner] of [['P1', 'ana'], ['P2', 'ben'], ['P3', 'cy']] as const) {
    projects[name] = await insert(`INSERT INTO project (project_name, owner_id) VALUES (?, ?)`, [`tenancy ${name}`, ids[owner]]);
    await insert(`INSERT INTO case_table (project_id, case_name, case_type) VALUES (?, 'Base', 'base')`, [projects[name]]);
  }
  // Ben edits Ana's project; Ana reads Cy's; Dee is in nothing.
  await conn.query(`INSERT INTO project_members (project_id, user_id, permission_id) VALUES (?, ?, ${PERMISSION('editor')})`, [projects.P1, ids.ben]);
  await conn.query(`INSERT INTO project_members (project_id, user_id, permission_id) VALUES (?, ?, ${PERMISSION('viewer')})`, [projects.P3, ids.ana]);
});

afterAll(async () => {
  for (const p of Object.values(projects)) await conn.query('DELETE FROM project WHERE project_id = ?', [p]);
  for (const id of Object.values(ids)) await conn.query('DELETE FROM account WHERE id = ?', [id]);
  await conn?.end();
});

describe('the backfill keeps every person\'s reach', () => {
  it('rebuilt from no organisations at all, everyone reaches the same projects and cases', async () => {
    const users = Object.values(ids);
    const before = await rows(conn, REACH_OLD, [users]);
    const casesBefore = await rows(conn, CASES, [users]);
    expect(before.length).toBe(5); // Ana: P1, P3; Ben: P1, P2; Cy: P3
    await conn.beginTransaction();
    try {
      // The state migrate-200 found: no organisations.
      await conn.query(`ALTER TABLE project ALTER COLUMN org_id DROP NOT NULL`);
      await conn.query(`UPDATE account SET current_org_id = NULL`);
      await conn.query(`UPDATE project SET org_id = NULL`);
      await conn.query(`DELETE FROM org_members`);
      await conn.query(`DELETE FROM organizations`);
      await conn.query(`SELECT lcapix_backfill_orgs()`);
      expect(await rows(conn, REACH_NEW, [users])).toEqual(before);
      expect(await rows(conn, CASES, [users])).toEqual(casesBefore);
      // One organisation owned per account; each project in its owner's.
      const owned = await rows(conn, `SELECT user_id, COUNT(*)::int AS n FROM org_members WHERE org_role = 'owner' AND user_id = ANY(?) GROUP BY user_id`, [users]);
      expect(owned.map((r: any) => r.n)).toEqual([1, 1, 1, 1]);
      const misplaced = await rows(
        conn,
        `SELECT p.project_id FROM project p JOIN org_members m ON m.org_id = p.org_id AND m.user_id = p.owner_id AND m.org_role = 'owner' WHERE p.project_id = ANY(?)`,
        [Object.values(projects)],
      );
      expect(misplaced.length).toBe(3);
      expect((await rows(conn, `SELECT COUNT(*)::int AS n FROM project WHERE org_id IS NULL`))[0].n).toBe(0);
    } finally {
      await conn.rollback();
    }
  });

  it('the organisation gate on its own: Dee, outside every project, reaches nothing', async () => {
    expect(await rows(conn, REACH_NEW, [[ids.dee]])).toEqual([]);
  });
});

describe('the triggers keep it true for every path', () => {
  it('a new account owns a new organisation named after its company, as its current one', async () => {
    await conn.beginTransaction();
    try {
      const id = await insert(`INSERT INTO account (username, email, password_hash, company) VALUES ('tenancy-co', 'tenancy-co@lcapix.test', '!', 'Acme Plating')`, []);
      const [m] = await rows(conn, `SELECT o.org_name, m.org_role, (a.current_org_id = o.org_id)::int AS current FROM org_members m JOIN organizations o ON o.org_id = m.org_id JOIN account a ON a.id = m.user_id WHERE m.user_id = ?`, [id]);
      expect(m).toEqual({ org_name: 'Acme Plating', org_role: 'owner', current: 1 });
    } finally {
      await conn.rollback();
    }
  });

  it("a new project takes its owner's current organisation; a person added to it joins that organisation", async () => {
    const [{ current_org_id }] = await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [ids.dee]);
    await conn.beginTransaction();
    try {
      const p = await insert(`INSERT INTO project (project_name, owner_id) VALUES ('tenancy Dee', ?)`, [ids.dee]);
      expect((await rows(conn, `SELECT org_id FROM project WHERE project_id = ?`, [p]))[0].org_id).toBe(current_org_id);
      await conn.query(`INSERT INTO project_members (project_id, user_id, permission_id) VALUES (?, ?, ${PERMISSION('viewer')})`, [p, ids.cy]);
      expect(await rows(conn, `SELECT org_role FROM org_members WHERE org_id = ? AND user_id = ?`, [current_org_id, ids.cy])).toEqual([{ org_role: 'member' }]);
    } finally {
      await conn.rollback();
    }
  });
});

describe('row-level security on organisation-level tables', () => {
  const ROLE = 'lcapix_rls_probe';

  beforeAll(async () => {
    await conn.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${ROLE}') THEN CREATE ROLE ${ROLE} NOLOGIN; END IF; END $$`);
    await conn.query(`GRANT SELECT, INSERT, UPDATE ON org_settings TO ${ROLE}`);
  });

  const asProbe = async <T>(orgId: number | null, fn: () => Promise<T>): Promise<T> => {
    await conn.beginTransaction();
    try {
      await conn.query(`SET LOCAL ROLE ${ROLE}`);
      if (orgId !== null) await conn.query(`SELECT set_config('app.org_id', ?, true)`, [String(orgId)]);
      return await fn();
    } finally {
      await conn.rollback();
    }
  };
  const orgOf = async (who: string) => (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [ids[who]]))[0].current_org_id;

  it('each organisation sees only its own settings; without app.org_id, none', async () => {
    const ana = await orgOf('ana');
    const seen = await asProbe(ana, () => rows(conn, `SELECT org_id FROM org_settings`));
    expect(seen).toEqual([{ org_id: ana }]);
    expect(await asProbe(null, () => rows(conn, `SELECT org_id FROM org_settings`))).toEqual([]);
  });

  it("an organisation cannot write another's settings", async () => {
    const [ana, ben] = [await orgOf('ana'), await orgOf('ben')];
    await expect(asProbe(ana, () => conn.query(`UPDATE org_settings SET currency = 'EUR' WHERE org_id = ?`, [ben]).then(() => rows(conn, `SELECT currency FROM org_settings WHERE org_id = ?`, [ben])))).resolves.toEqual([]);
    await expect(asProbe(ana, () => conn.query(`INSERT INTO org_settings (org_id) VALUES (?)`, [ben]))).rejects.toThrow(/row-level security|duplicate key/);
    expect((await rows(conn, `SELECT currency FROM org_settings WHERE org_id = ?`, [ben]))[0].currency).toBe('USD');
  });
});
