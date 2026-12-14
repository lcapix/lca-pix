/**
 * Referential-integrity queries (scripts/db/integrity-report.mjs), on a small
 * valid world seeded into the suite's fresh database: an owner with a custom
 * substance of their own.
 *
 * 1. Every tenant check returns 0 rows on valid data.
 * 2. The tenant check is proven to FIRE: the defect is created inside a
 *    transaction (foreign-key checks off where the schema would refuse it),
 *    the check must return exactly that row, and the transaction is rolled
 *    back, so nothing is left behind.
 *
 * V1's checks (steps, flows, runs, results, members, cases) and their tests
 * left with V1's study tables (doc 18, migrate-294).
 *
 * The same queries run read-only against any local restore with:
 *   node --env-file=.env.local scripts/db/integrity-report.mjs --db=NAME --rows
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { INTEGRITY_CHECKS } from '../../scripts/db/integrity-report.mjs';
import { connect, rows } from './support/db';
import { seedWorld, type World } from './support/world';

let conn: Awaited<ReturnType<typeof connect>>;
let world: World;

const check = (id: string) => {
  const c = INTEGRITY_CHECKS.find((x) => x.id === id);
  if (!c) throw new Error(`No integrity check ${id}`);
  return c;
};
const run = (id: string) => rows<Record<string, unknown>>(conn, check(id).sql);

/**
 * Run `body` in a transaction that is always rolled back. fkOff plants rows
 * no foreign key would allow: Postgres's replica role skips the key checks
 * (MySQL's FOREIGN_KEY_CHECKS = 0), for this transaction only.
 */
async function inRollback(body: () => Promise<void>, { fkOff = false } = {}) {
  await conn.query('START TRANSACTION');
  if (fkOff) await conn.query(`SET LOCAL session_replication_role = 'replica'`);
  try {
    await body();
  } finally {
    await conn.query('ROLLBACK');
  }
}

const MISSING = 2_000_000_000; // an id no test row will have

let customId: number;

beforeAll(async () => {
  conn = await connect();
  world = await seedWorld(conn);
  // A custom substance, as the substances route saves one: is_custom 1, its maker in created_by (FAC-4).
  const [r] = await conn.query(
    `INSERT INTO substances (substance_name, category, unit, is_custom, created_by) VALUES (?, 'resource', 'kg', 1, ?)`,
    [`${world.mark} cork`, world.ownerId],
  );
  customId = Number((r as { insertId: number }).insertId);
});

afterAll(async () => {
  if (customId) await conn.query('DELETE FROM substances WHERE substance_id = ?', [customId]);
  await world?.cleanup();
  await conn?.end();
});

describe('integrity checks on a valid world', () => {
  const tenant = INTEGRITY_CHECKS.filter((c) => c.kind === 'tenant');

  it.each(tenant.map((c) => [c.id, c] as const))('%s returns 0 rows', async (_id, c) => {
    const found = await rows(conn, c.sql);
    expect(found, c.title).toEqual([]);
  });

  it.each(
    ['live_factor_with_quarantine_twin', 'duplicate_factor_keys', 'factors_missing_substance_or_category', 'mojibake_text'].map(
      (id) => [id] as const,
    ),
  )('reference check %s returns 0 rows on the seeded library', async (id) => {
    expect(await run(id), check(id).title).toEqual([]);
  });
});

describe('the tenant check detects its defect', () => {
  it('custom_substance_without_owner: a custom substance with no owner', async () => {
    await inRollback(async () => {
      await conn.query('UPDATE substances SET created_by = NULL WHERE substance_id = ?', [customId]);
      expect(await run('custom_substance_without_owner')).toEqual([expect.objectContaining({ substance_id: customId })]);
    });
  });

  it('custom_substance_without_owner: a custom substance whose owner account is missing', async () => {
    await inRollback(
      async () => {
        await conn.query('UPDATE substances SET created_by = ? WHERE substance_id = ?', [MISSING, customId]);
        expect(await run('custom_substance_without_owner')).toEqual([expect.objectContaining({ substance_id: customId, created_by: MISSING })]);
      },
      { fkOff: true },
    );
  });

  it('the data is back to valid after every rollback', async () => {
    for (const c of INTEGRITY_CHECKS.filter((x) => x.kind === 'tenant')) {
      expect(await rows(conn, c.sql), c.id).toEqual([]);
    }
  });
});
