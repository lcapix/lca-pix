/**
 * Exact money in the rate cache (migrate-201, RIGOUR.md 2.5).
 *
 * The small-value checks on V1's run results and flows (RUN-2), and the unit costs on V1's steps and cost bases, left
 * with those tables (doc 18, migrate-294). The books keep their own exact-amount checks (tests/db/ledger.test.ts and
 * the rest of the books suite).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';

let conn: Awaited<ReturnType<typeof connect>>;

beforeAll(async () => {
  conn = await connect();
});

afterAll(async () => {
  await conn?.query(`DELETE FROM cost_rates WHERE rate_key = 'precision-test'`).catch(() => {});
  await conn?.end();
});

describe('exact money (migrate-201, RIGOUR.md 2.5)', () => {
  it('a cached rate is numeric(21,8)', async () => {
    const cols = await rows<{ data_type: string; numeric_precision: number | null; numeric_scale: number | null }>(
      conn,
      `SELECT data_type, numeric_precision, numeric_scale FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'cost_rates' AND column_name = 'rate_value'`,
    );
    expect(cols).toEqual([{ data_type: 'numeric', numeric_precision: 21, numeric_scale: 8 }]);
  });

  it('a cached rate keeps eight places (it kept four: $0.10324 read back as $0.1032)', async () => {
    await conn.query(
      `INSERT INTO cost_rates (rate_type, rate_key, region_code, rate_value, rate_unit, effective_date, source)
       VALUES ('electricity', 'precision-test', 'US', ?, '$/kWh', '2025-01-01', 'test')`,
      ['0.10324'],
    );
    const [row] = await rows(conn, `SELECT rate_value FROM cost_rates WHERE rate_key = 'precision-test'`);
    expect(row.rate_value).toBe('0.10324000');
  });
});
