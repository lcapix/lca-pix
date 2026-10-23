/**
 * Organisation isolation under the app's own role (V2 Phase 8, D8), against
 * Postgres: db/pg/roles/app-role.sql makes lcapix_app, which is not a
 * superuser and cannot bypass row-level security (the test connection, a
 * superuser, does bypass it). Under it:
 *  - every organisation table with forced row-level security shows one
 *    organisation's rows only, and none without app.org_id;
 *  - the ledger works: an opening (the published examples of
 *    tests/db/opening.test.ts) posts, ties and reads back;
 *  - it cannot change the schema.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';
import { createAccount } from './support/world';
import { openFiscalYear, postEntry, seedChart } from '@/lib/ledger/books';
import { seedSite } from '@/lib/ledger/sites';
import { ensureControlAccounts } from '@/lib/ledger/payables';
import { seedFactors } from '@/lib/carbon/emissions';
import { importOpening, openingOf } from '@/lib/ledger/opening';

type Conn = Awaited<ReturnType<typeof connect>>;
let conn: Conn;
let userId: number;
let orgA: number;
let orgB: number;

/** Run as lcapix_app for one organisation (or none), as the app does. */
async function asApp<T>(org: number | null, fn: () => Promise<T>, commit = false): Promise<T> {
  await conn.beginTransaction();
  try {
    await conn.query(`SET LOCAL ROLE lcapix_app`);
    if (org !== null) await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(org), String(userId)]);
    const out = await fn();
    if (commit) await conn.commit();
    else await conn.rollback();
    return out;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  }
}
const c = () => conn as any;

beforeAll(async () => {
  conn = await connect();
  await conn.query(readFileSync(path.join(process.cwd(), 'db', 'pg', 'roles', 'app-role.sql'), 'utf8'));
  userId = await createAccount(conn, 'isolation');
  orgA = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [userId]))[0].current_org_id;
  orgB = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [await createAccount(conn, 'isolation-b')]))[0].current_org_id;
  for (const o of [orgA, orgB]) {
    await asApp(o, async () => {
      await seedChart(c(), o);
      await seedSite(c(), o);
      await ensureControlAccounts(c(), o);
      await seedFactors(c(), o);
      await openFiscalYear(c(), o, 2025);
      const [cash] = await rows(conn, `SELECT account_id FROM gl_accounts WHERE org_id = ? AND account_number = '1000'`, [o]);
      const [eq] = await rows(conn, `SELECT account_id FROM gl_accounts WHERE org_id = ? AND account_number = '3000'`, [o]);
      await postEntry(c(), o, { postingDate: '2025-01-02', memo: 'Owner puts money in', lines: [{ accountId: cash.account_id, debit: '1.00' }, { accountId: eq.account_id, credit: '1.00' }] });
    }, true);
  }
});

afterAll(async () => {
  await conn?.end();
});

describe('the app role', () => {
  it('is no superuser and cannot bypass row-level security', async () => {
    const [r] = await rows(conn, `SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = 'lcapix_app'`);
    expect(Object.values(r).map(Boolean)).toEqual([false, false, false, false]);
  });

  it('every organisation table with forced row-level security shows only its own rows, and none without app.org_id', async () => {
    const tables = (
      await rows(
        conn,
        `SELECT cl.relname AS t FROM pg_class cl JOIN pg_namespace n ON n.oid = cl.relnamespace AND n.nspname = 'public'
          WHERE cl.relkind = 'r' AND cl.relforcerowsecurity AND EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_name = cl.relname AND c.column_name = 'org_id') ORDER BY 1`,
      )
    ).map((r) => String(r.t));
    expect(tables.length).toBeGreaterThan(60);
    const leaks = await asApp(orgA, async () => {
      const out: string[] = [];
      for (const t of tables) {
        const [r] = await rows(conn, `SELECT count(*) FILTER (WHERE org_id <> ?)::int AS other FROM "${t}"`, [orgA]);
        if (r.other) out.push(t);
      }
      return out;
    });
    expect(leaks).toEqual([]);
    const seenWithout = await asApp(null, async () => {
      let n = 0;
      for (const t of tables) n += Number((await rows(conn, `SELECT count(*)::int AS n FROM "${t}"`))[0].n);
      return n;
    });
    expect(seenWithout).toBe(0);
    // The superuser sees both organisations' accounts: the role, not the query, is what kept them apart.
    expect((await rows(conn, `SELECT count(DISTINCT org_id)::int AS n FROM gl_accounts WHERE org_id IN (?, ?)`, [orgA, orgB]))[0].n).toBe(2);
  });

  it('the ledger works under it: an opening posts and ties', async () => {
    const accounts = Object.fromEntries((await rows(conn, `SELECT account_number, account_id FROM gl_accounts WHERE org_id = ?`, [orgB])).map((a) => [a.account_number, a.account_id]));
    await asApp(orgB, () =>
      importOpening(c(), orgB, userId, {
        as_of: '2024-12-31',
        source_system: 'quickbooks',
        trial_balance: [
          { name: 'Accounts Payable (A/P)', credit: '68.27', account_id: accounts['2000'] },
          { name: 'Opening Balance Equity', debit: '68.27', account_id: accounts['3000'] },
        ],
        open_bills: [{ vendor_name: 'Imaginary Power & Light', number: 'Green Button bill-mapping example', date: '2024-12-10', open_amount: '68.27' }],
      }),
    true);
    const o = await asApp(orgB, () => openingOf(c(), orgB));
    expect(o).toMatchObject({ as_of: '2024-12-31', ties_now: true, brought_in: { bills: 1 } });
  });

  it('cannot change the schema', async () => {
    await expect(asApp(orgA, () => conn.query(`ALTER TABLE journal_entries ADD COLUMN x integer`))).rejects.toThrow(/must be owner/);
    await expect(asApp(orgA, () => conn.query(`DROP TRIGGER journal_entries__post ON journal_entries`))).rejects.toThrow(/must be owner/);
  });
});
