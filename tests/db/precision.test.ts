/**
 * Small values survive the database (RUN-2).
 *
 * assessment_results.impact_value is DOUBLE since migrate-026, so an
 * ozone-depletion-scale result (4.2e-7 kg CFC-11 eq) reads back as written.
 * flows.quantity is DECIMAL(15,6) in the baseline, which stores 4.2e-7 as 0;
 * migrate-030 is expected to widen it. Until a migrate-030 file exists in the
 * repo the flows check is skipped, and says so.
 */
import { readdirSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ROOT, connect, rows } from './support/db';
import { seedWorld, type World } from './support/world';

const MIGRATE_030 = readdirSync(ROOT).find((f) => /^migrate-030-.+\.sql$/.test(f));

let conn: Awaited<ReturnType<typeof connect>>;
let world: World;
let runId: number;
let categoryId: number;

beforeAll(async () => {
  conn = await connect();
  world = await seedWorld(conn);
  const [r] = await conn.query(
    `INSERT INTO assessment_runs (case_id, run_name, status, executed_by) VALUES (?, 'precision', 'completed', ?)`,
    [world.cases[0].caseId, world.ownerId],
  );
  runId = (r as { insertId: number }).insertId;
  const [[cat]] = (await conn.query(`SELECT category_id FROM impact_categories WHERE category_name = 'Ozone Depletion'`)) as any;
  categoryId = cat.category_id;
});

afterAll(async () => {
  await world?.cleanup();
  await conn?.end();
});

const relClose = (actual: number, expected: number, rel = 1e-12) =>
  Math.abs(actual - expected) <= Math.abs(expected) * rel;

describe('precision of stored values', () => {
  it.each([4.2e-7, 4.2e-9, 1.5e-15, 0.1 + 0.2, 123456789.123456789, 6.02214076e23])(
    'assessment_results.impact_value keeps %d exactly',
    async (value) => {
      const [r] = await conn.query(
        `INSERT INTO assessment_results (run_id, component_id, category_id, impact_value, unit, contribution_percentage)
         VALUES (?, ?, ?, ?, 'kg CFC-11 eq', ?)`,
        [runId, world.cases[0].leafId, categoryId, value, 0.004],
      );
      const id = (r as { insertId: number }).insertId;
      const [row] = await rows<{ impact_value: number; contribution_percentage: number }>(
        conn,
        'SELECT impact_value, contribution_percentage FROM assessment_results WHERE result_id = ?',
        [id],
      );
      expect(row.impact_value).toBe(value);
      expect(row.contribution_percentage).toBe(0.004); // was DECIMAL(5,2): 0.00
    },
  );

  it('4.2e-7 survives a SUM over result rows (the results API aggregates)', async () => {
    const [row] = await rows<{ total: number }>(
      conn,
      'SELECT SUM(impact_value) AS total FROM assessment_results WHERE run_id = ? AND impact_value < 1e-6',
      [runId],
    );
    expect(relClose(Number(row.total), 4.2e-7 + 4.2e-9 + 1.5e-15)).toBe(true);
  });

  it.skipIf(!MIGRATE_030)(
    `flows.quantity keeps 4.2e-7${MIGRATE_030 ? ` (${MIGRATE_030})` : ' (SKIPPED: no migrate-030-*.sql in the repo yet; flows.quantity is still DECIMAL(15,6) and stores it as 0)'}`,
    async () => {
      const [r] = await conn.query(
        `INSERT INTO flows (component_id, substance_id, flow_type, quantity, unit)
         SELECT ?, substance_id, 'output', ?, 'kg' FROM substances WHERE substance_name = 'Methane'`,
        [world.cases[0].leafId, 4.2e-7],
      );
      const [row] = await rows<{ quantity: string | number }>(conn, 'SELECT quantity FROM flows WHERE flow_id = ?', [
        (r as { insertId: number }).insertId,
      ]);
      expect(relClose(Number(row.quantity), 4.2e-7)).toBe(true);
    },
  );

  it('documents the flows.quantity column type in force', async () => {
    const [c] = await rows<{ type: string }>(
      conn,
      `SELECT data_type AS type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'flows' AND column_name = 'quantity'`,
    );
    // migrate-030 widened it to DOUBLE on MySQL; the Postgres schema carries that.
    expect(c.type).toBe('double precision');
  });
});

describe('exact money (migrate-201, RIGOUR.md 2.5)', () => {
  const COST_COLUMNS = ['opex', 'capex', 'labor_cost', 'energy_cost', 'transportation_cost', 'material_cost', 'equipment_cost', 'overhead_cost'];

  afterAll(async () => {
    await conn.query(`DELETE FROM cost_rates WHERE rate_key = 'precision-test'`);
  });

  it('unit costs and rates are numeric(21,8); a driver quantity stays a float', async () => {
    const cols = await rows<{ column_name: string; data_type: string; numeric_precision: number | null; numeric_scale: number | null }>(
      conn,
      `SELECT column_name, data_type, numeric_precision, numeric_scale FROM information_schema.columns
        WHERE table_schema = 'public' AND (
          (table_name = 'component' AND column_name = ANY(?)) OR
          (table_name = 'component_cost_basis' AND column_name IN ('rate', 'driver_quantity')) OR
          (table_name = 'cost_rates' AND column_name = 'rate_value'))`,
      [COST_COLUMNS],
    );
    expect(cols).toHaveLength(COST_COLUMNS.length + 3);
    for (const c of cols) {
      const want = c.column_name === 'driver_quantity' ? ['double precision', 53, null] : ['numeric', 21, 8];
      expect([c.column_name, c.data_type, c.numeric_precision, c.numeric_scale]).toEqual([c.column_name, ...want]);
    }
  });

  it('a half-cent unit cost survives the round trip (it was stored as $0.01)', async () => {
    const leaf = world.cases[0].leafId;
    await conn.query(`UPDATE component SET material_cost = ?, labor_cost = ? WHERE component_id = ?`, ['0.005', '0.38745', leaf]);
    const [row] = await rows(conn, `SELECT material_cost, labor_cost FROM component WHERE component_id = ?`, [leaf]);
    expect(row).toEqual({ material_cost: '0.00500000', labor_cost: '0.38745000' });
  });

  it('a $0.1032 rate survives on a cost basis, with its currency (USD unless named)', async () => {
    const leaf = world.cases[0].leafId;
    await conn.query(
      `INSERT INTO component_cost_basis (component_id, cost_kind, driver_quantity, driver_unit, rate, rate_unit, source_kind)
       VALUES (?, 'energy', 0.0021, 'kWh', ?, '$/kWh', 'entered')`,
      [leaf, '0.1032'],
    );
    const [row] = await rows(conn, `SELECT rate, currency, driver_quantity FROM component_cost_basis WHERE component_id = ? AND cost_kind = 'energy'`, [leaf]);
    expect(row).toEqual({ rate: '0.10320000', currency: 'USD', driver_quantity: 0.0021 });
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

  it('a currency is three capital letters', async () => {
    const leaf = world.cases[0].leafId;
    await expect(
      conn.query(`INSERT INTO component_cost_basis (component_id, cost_kind, source_kind, currency) VALUES (?, 'labor', 'entered', 'usd')`, [leaf]),
    ).rejects.toThrow(/check constraint/);
  });
});
