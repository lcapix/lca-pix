/**
 * Tenancy (migrate-200, V2 Phase 2a), against Postgres.
 *
 * 1. The trigger: a new account gets its own organisation, as its current one.
 * 2. Row-level security on org_settings holds under a plain role (a
 *    superuser, like the test connection, bypasses it): each organisation
 *    sees only its own row, none without app.org_id, and cannot write
 *    another's.
 *
 * The backfill that put V1's projects into organisations, and the triggers
 * that kept a new project and a project's new member in one, left with V1's
 * study tables (doc 18, migrate-294).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';
import { createAccount } from './support/world';

let conn: Awaited<ReturnType<typeof connect>>;
const ids: Record<string, number> = {};

async function insert(sql: string, params: unknown[]) {
  const [r] = await conn.query(sql, params);
  return (r as { insertId: number }).insertId;
}

beforeAll(async () => {
  conn = await connect();
  for (const who of ['ana', 'ben']) ids[who] = await createAccount(conn, `tenancy-${who}`);
});

afterAll(async () => {
  for (const id of Object.values(ids)) {
    await conn.query('DELETE FROM organizations WHERE org_id IN (SELECT current_org_id FROM account WHERE id = ?)', [id]);
    await conn.query('DELETE FROM account WHERE id = ?', [id]);
  }
  await conn?.end();
});

describe('the trigger keeps it true for every new account', () => {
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
