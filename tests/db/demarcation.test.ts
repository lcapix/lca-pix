/**
 * Demarcation (migrate-203, V2 Phase 2d), against Postgres. The plan's check:
 * every journal line carries a facility, a cost centre, an account and (by
 * its entry) a period. Also: a line's facility is its centre's; a line that
 * names no centre takes the organisation's default, and with none it is
 * refused; nothing reaches across organisations (a centre, a meter's centre,
 * a plant account's mapping); and the backfill gives books that had lines
 * before this migration a "Main site" and a "General" centre, with every
 * line on them (rebuilt inside a transaction and rolled back).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';
import { createAccount } from './support/world';
import { openFiscalYear, postEntry, seedChart } from '@/lib/ledger/books';
import { seedSite } from '@/lib/ledger/sites';

type Conn = Awaited<ReturnType<typeof connect>>;
let conn: Conn;
const who: Record<string, { userId: number; orgId: number }> = {};
const acct: Record<string, number> = {};

async function as<T>(name: string, fn: () => Promise<T>): Promise<T> {
  await conn.beginTransaction();
  try {
    await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(who[name].orgId), String(who[name].userId)]);
    const out = await fn();
    await conn.commit();
    return out;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  }
}
const org = (n: string) => who[n].orgId;
const insertId = async (sql: string, params: unknown[]) => Number(((await conn.query(sql, params))[0] as any).insertId);

beforeAll(async () => {
  conn = await connect();
  for (const name of ['cara', 'dan']) {
    const userId = await createAccount(conn, `demarc-${name}`);
    const [{ current_org_id }] = await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [userId]);
    who[name] = { userId, orgId: current_org_id };
    await as(name, async () => {
      await seedChart(conn as any, org(name));
      await seedSite(conn as any, org(name));
      await openFiscalYear(conn as any, org(name), 2026);
    });
  }
  for (const r of await rows(conn, `SELECT account_id, account_number FROM gl_accounts WHERE org_id = ?`, [org('cara')])) acct[r.account_number] = r.account_id;
});

afterAll(async () => {
  await conn?.end();
});

describe('every journal line carries a facility, a cost centre, an account and a period', () => {
  it("a line with no centre takes the default; a named centre brings its facility", async () => {
    const [plating] = await as('cara', async () => {
      const f = await insertId(`INSERT INTO facilities (org_id, facility_name, naics_code) VALUES (?, 'Plant 2', '332813')`, [org('cara')]);
      const c = await insertId(`INSERT INTO cost_centers (org_id, facility_id, code, center_name) VALUES (?, ?, 'PL1', 'Plating line 1')`, [org('cara'), f]);
      return [{ f, c }];
    });
    await as('cara', () =>
      postEntry(conn as any, org('cara'), {
        postingDate: '2026-04-30',
        lines: [
          { accountId: acct['5200'], debit: '410.00', costCenterId: plating.c },
          { accountId: acct['2000'], credit: '410.00' },
        ],
      }),
    );
    const lines = await rows(
      conn,
      `SELECT l.facility_id, l.cost_center_id, l.account_id, e.period_id, c.facility_id AS centre_facility, c.code
         FROM journal_lines l JOIN journal_entries e ON e.entry_id = l.entry_id JOIN cost_centers c ON c.cost_center_id = l.cost_center_id
        WHERE l.org_id = ? ORDER BY l.line_id`,
      [org('cara')],
    );
    expect(lines.map((l: any) => l.code)).toEqual(['PL1', 'GEN']);
    for (const l of lines) {
      expect(l.facility_id).toBe(l.centre_facility);
      expect([l.cost_center_id, l.account_id, l.period_id].every((v) => v !== null)).toBe(true);
    }
    // Across every organisation's books, no line lacks one.
    expect(await rows(conn, `SELECT line_id FROM journal_lines WHERE facility_id IS NULL OR cost_center_id IS NULL OR account_id IS NULL`)).toEqual([]);
  });

  it('a line with no centre in books with no default is refused', async () => {
    await conn.query(`UPDATE org_settings SET default_cost_center_id = NULL WHERE org_id = ?`, [org('dan')]);
    const danCash = (await rows(conn, `SELECT account_id FROM gl_accounts WHERE org_id = ? AND account_number IN ('1000', '3000') ORDER BY account_number`, [org('dan')])).map((r: any) => r.account_id);
    try {
      await expect(
        as('dan', () => postEntry(conn as any, org('dan'), { postingDate: '2026-04-30', lines: [{ accountId: danCash[0], debit: 5 }, { accountId: danCash[1], credit: 5 }] })),
      ).rejects.toThrow(/no default one/);
    } finally {
      await conn.query(`UPDATE org_settings SET default_cost_center_id = (SELECT cost_center_id FROM cost_centers WHERE org_id = ? AND code = 'GEN') WHERE org_id = ?`, [org('dan'), org('dan')]);
    }
  });

  it("a line on another organisation's cost centre is refused", async () => {
    const [{ cost_center_id: dans }] = await rows(conn, `SELECT cost_center_id FROM cost_centers WHERE org_id = ?`, [org('dan')]);
    await expect(
      as('cara', () => postEntry(conn as any, org('cara'), { postingDate: '2026-04-30', lines: [
        { accountId: acct['5200'], debit: 1, costCenterId: dans }, { accountId: acct['2000'], credit: 1 },
      ] })),
    ).rejects.toThrow(/foreign key|null value/);
  });
});

describe('meters and the plant chart stay inside their organisation and facility', () => {
  it('a meter takes an IEC CIM service kind; its centre must be in its facility', async () => {
    const [{ facility_id: main }] = await rows(conn, `SELECT facility_id FROM facilities WHERE org_id = ? AND facility_name = 'Main site'`, [org('cara')]);
    const [{ cost_center_id: pl1 }] = await rows(conn, `SELECT cost_center_id FROM cost_centers WHERE org_id = ? AND code = 'PL1'`, [org('cara')]);
    await as('cara', () => conn.query(`INSERT INTO meters (org_id, facility_id, service_kind, meter_number, unit) VALUES (?, ?, 'naturalGas', 'G-1', 'therm')`, [org('cara'), main]));
    await expect(as('cara', () => conn.query(`INSERT INTO meters (org_id, facility_id, service_kind, unit) VALUES (?, ?, 'gasoline', 'gal')`, [org('cara'), main]))).rejects.toThrow(/check constraint/);
    // PL1 is in Plant 2, not Main site.
    await expect(
      as('cara', () => conn.query(`INSERT INTO meters (org_id, facility_id, cost_center_id, service_kind, unit) VALUES (?, ?, ?, 'electricity', 'kWh')`, [org('cara'), main, pl1])),
    ).rejects.toThrow(/foreign key/);
  });

  it("a plant account maps to one of its own books' accounts, never another organisation's", async () => {
    const id = await as('cara', () =>
      insertId(`INSERT INTO plant_accounts (org_id, source_system, source_code, source_name, source_type) VALUES (?, 'quickbooks', 'Utilities:Electric', 'Utilities:Electric', 'Expenses: Utilities')`, [org('cara')]),
    );
    await as('cara', () => conn.query(`UPDATE plant_accounts SET account_id = ? WHERE plant_account_id = ?`, [acct['5200'], id]));
    const [{ account_id: dans }] = await rows(conn, `SELECT account_id FROM gl_accounts WHERE org_id = ? AND account_number = '5200'`, [org('dan')]);
    await expect(as('cara', () => conn.query(`UPDATE plant_accounts SET account_id = ? WHERE plant_account_id = ?`, [dans, id]))).rejects.toThrow(/foreign key/);
  });
});

describe('the backfill for books that had lines before migrate-203', () => {
  it('gives each such organisation "Main site" and "General", the default, with every line on them', async () => {
    await conn.beginTransaction();
    try {
      // The state migrate-203 found, for this test's two organisations (the
      // other files' books keep theirs): lines with no facility or centre, no
      // facilities, no default.
      const mine = [org('cara'), org('dan')];
      await conn.query(`ALTER TABLE journal_lines ALTER COLUMN facility_id DROP NOT NULL, ALTER COLUMN cost_center_id DROP NOT NULL`);
      await conn.query(`ALTER TABLE journal_lines DISABLE TRIGGER journal_lines__append_only`);
      await conn.query(`UPDATE journal_lines SET facility_id = NULL, cost_center_id = NULL WHERE org_id = ANY(?)`, [mine]);
      await conn.query(`ALTER TABLE journal_lines ENABLE TRIGGER journal_lines__append_only`);
      await conn.query(`UPDATE org_settings SET default_cost_center_id = NULL WHERE org_id = ANY(?)`, [mine]);
      await conn.query(`DELETE FROM meters WHERE org_id = ANY(?)`, [mine]);
      await conn.query(`DELETE FROM cost_centers WHERE org_id = ANY(?)`, [mine]);
      await conn.query(`DELETE FROM facilities WHERE org_id = ANY(?)`, [mine]);
      await conn.query(`SELECT lcapix_backfill_sites()`);
      expect(await rows(conn, `SELECT line_id FROM journal_lines WHERE facility_id IS NULL OR cost_center_id IS NULL`)).toEqual([]);
      const caras = await rows(
        conn,
        `SELECT DISTINCT f.facility_name, c.code, (s.default_cost_center_id = c.cost_center_id)::int AS is_default
           FROM journal_lines l JOIN facilities f ON f.facility_id = l.facility_id JOIN cost_centers c ON c.cost_center_id = l.cost_center_id
           JOIN org_settings s ON s.org_id = l.org_id WHERE l.org_id = ?`,
        [org('cara')],
      );
      expect(caras).toEqual([{ facility_name: 'Main site', code: 'GEN', is_default: 1 }]);
      // An organisation with books (accounts) gets its site even with no lines: one each.
      expect((await rows(conn, `SELECT org_id, COUNT(*)::int AS n FROM facilities WHERE org_id = ANY(?) GROUP BY org_id ORDER BY org_id`, [mine])).map((r: any) => r.n)).toEqual([1, 1]);
    } finally {
      await conn.rollback();
    }
  });
});
