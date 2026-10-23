/**
 * Costing on the books (migrate-207 and 208, V2 Phase 3a to 3c), against
 * Postgres: rate-card versions and capacities never overlap in their
 * windows; and an allocation run over WV0661's real streams, entered as
 * utility bills, moves energy by the record's production bound and demand by
 * the peak, keeps base load, fees and gas on the facility, reconciles to the
 * ledger to the cent, and keeps a carbon run's keys apart from the cost run's.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';
import { createAccount } from './support/world';
import { openFiscalYear, seedChart } from '@/lib/ledger/books';
import { seedSite } from '@/lib/ledger/sites';
import { addParty, ensureControlAccounts } from '@/lib/ledger/payables';
import { enterUtilityBill } from '@/lib/ledger/utility-bills';
import { addRateCard, addVersion } from '@/lib/costing/rate-cards';
import { addCapacity, addRule, runAllocation } from '@/lib/costing/runs';
import { streamCents, WV0661 } from '../fixtures/wv0661';

type Conn = Awaited<ReturnType<typeof connect>>;
let conn: Conn;
let userId: number;
let orgId: number;
const acct: Record<string, number> = {};
let gen: number;
let prod: number;

async function inBooks<T>(fn: () => Promise<T>): Promise<T> {
  await conn.beginTransaction();
  try {
    await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(orgId), String(userId)]);
    const out = await fn();
    await conn.commit();
    return out;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  }
}
const dollars = (c: number | null) => (Number(c) / 100).toFixed(2);
const usage = (code: string) => WV0661.streams.find((s) => s.code === code)!.usage!;

beforeAll(async () => {
  conn = await connect();
  userId = await createAccount(conn, 'costing');
  orgId = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [userId]))[0].current_org_id;
  await inBooks(async () => {
    await seedChart(conn as any, orgId);
    await seedSite(conn as any, orgId);
    await ensureControlAccounts(conn as any, orgId);
    await openFiscalYear(conn as any, orgId, 2024);
  });
  for (const r of await rows(conn, `SELECT account_id, account_number FROM gl_accounts WHERE org_id = ?`, [orgId])) acct[r.account_number] = r.account_id;
  const [g] = await rows(conn, `SELECT cost_center_id, facility_id FROM cost_centers WHERE org_id = ? AND code = 'GEN'`, [orgId]);
  gen = g.cost_center_id;
  prod = await inBooks(async () =>
    Number(((await conn.query(`INSERT INTO cost_centers (org_id, facility_id, code, center_name) VALUES (?, ?, 'PROD', 'Production')`, [orgId, g.facility_id]))[0] as any).insertId),
  );
  await inBooks(async () => {
    const utility = (await addParty(conn as any, orgId, 'vendor', { name: 'Electric and gas utility (ITAC does not name it)' })).id;
    const meter = async (kind: string, unit: string) =>
      Number(((await conn.query(`INSERT INTO meters (org_id, facility_id, service_kind, unit) VALUES (?, ?, ?, ?)`, [orgId, g.facility_id, kind, unit]))[0] as any).insertId);
    const electric = await meter('electricity', 'kWh');
    const gas = await meter('naturalGas', 'MMBtu');
    await enterUtilityBill(conn as any, orgId, userId, {
      vendor_id: utility, meter_id: electric, bill_number: 'WV0661 electricity', bill_date: '2024-12-31',
      lines: [
        { charge_type: 'energy', amount: dollars(streamCents(WV0661, 'EC')), quantity: usage('EC'), unit: 'kWh' },
        { charge_type: 'demand', amount: dollars(streamCents(WV0661, 'ED')), quantity: usage('ED'), unit: 'kW-month' },
        { charge_type: 'fixed', amount: dollars(streamCents(WV0661, 'EF')) },
      ],
    });
    await enterUtilityBill(conn as any, orgId, userId, {
      vendor_id: utility, meter_id: gas, bill_number: 'WV0661 gas', bill_date: '2024-12-31',
      lines: [{ charge_type: 'energy', amount: dollars(streamCents(WV0661, 'E2')), quantity: usage('E2'), unit: 'MMBtu' }],
    });
  });
});

afterAll(async () => {
  await conn?.end();
});

describe('windows never overlap', () => {
  it('a rate card has one version in force on a day', async () => {
    const card = await inBooks(() =>
      addRateCard(conn as any, orgId, {
        card_kind: 'labor', card_name: 'Welders', occupation_code: '51-4121',
        version: { valid_from: '2025-05-01', valid_to: '2026-05-31', source: 'BLS OEWS May 2025 (51-4121)', parts: [{ part_kind: 'wage', price: '27.29', per_unit: 'h' }] },
      }),
    );
    await expect(
      inBooks(() => addVersion(conn as any, orgId, card, { valid_from: '2026-05-01', source: 'overlap probe', parts: [{ part_kind: 'wage', price: '1', per_unit: 'h' }] })),
    ).rejects.toThrow(/already has a version in force/);
    await expect(inBooks(() => addVersion(conn as any, orgId, card, { valid_from: '2026-06-01', source: 'BLS ECEC June 2026', parts: [{ part_kind: 'wage', price: '27.29', per_unit: 'h' }] }))).resolves.toBeGreaterThan(0);
  });

  it('a centre has one capacity per driver in force on a day', async () => {
    const cap = { cost_center_id: prod, driver: 'h', practical_capacity: WV0661.plant.productionHours.value!, per_months: 12, source: 'DOE ITAC WV0661: annual production hours' };
    await inBooks(() => addCapacity(conn as any, orgId, { ...cap, valid_from: '2024-01-01', valid_to: '2024-12-31' }));
    await expect(inBooks(() => addCapacity(conn as any, orgId, { ...cap, valid_from: '2024-06-01' }))).rejects.toThrow(/already has a h capacity in force/);
  });
});

describe('an allocation run over WV0661 (cost)', () => {
  it('moves energy and demand to production, keeps the rest, reconciles to the cent, and rates production per hour', async () => {
    const productionKwh = (usage('ED') / 12) * WV0661.plant.productionHours.value!;
    await inBooks(async () => {
      await addRule(conn as any, orgId, {
        basis: 'cost', run_order: 1, rule_name: 'Energy by kWh', from_center_id: gen, account_ids: [acct['5200']], key_kind: 'kWh',
        key_source: 'DOE ITAC WV0661: production at most (kW-months / 12) x production hours; the rest is base load',
        shares: [{ to_center_id: prod, key_quantity: productionKwh }, { to_center_id: gen, key_quantity: usage('EC') - productionKwh }],
      });
      await addRule(conn as any, orgId, {
        basis: 'cost', run_order: 2, rule_name: 'Demand by the peak', from_center_id: gen, account_ids: [acct['5210']], key_kind: 'peak_share',
        key_source: 'The one production centre sets the monthly peak', shares: [{ to_center_id: prod, key_quantity: 1 }],
      });
    });
    const run = await inBooks(() => runAllocation(conn as any, orgId, userId, { period_from: '2024-01-01', period_to: '2024-12-31' }));
    expect(run.reconciled).toBe(true);
    expect(run.reconciliation).toEqual([{ currency: 'USD', ledger: '101150.00', allocated: '101150.00', difference: '0.00' }]);
    const at = (c: number, a: string) => run.lines.find((l) => l.cost_center_id === c && l.account_id === acct[a])?.amount;
    expect([at(prod, '5200'), at(gen, '5200'), at(prod, '5210'), at(gen, '5220'), at(gen, '5300')]).toEqual(['34944.63', '13249.37', '21279.00', '8580.00', '23097.00']);
    expect(run.activity_rates).toEqual([
      expect.objectContaining({ cost_center_id: prod, driver: 'h', pool: '56223.63', practical_capacity: 2080, used: 0, rate: '27.03059135', unused_cost: '56223.63' }),
    ]);
    expect((await rows(conn, `SELECT reconciled::int AS r FROM allocation_runs WHERE run_id = ?`, [run.run_id]))[0].r).toBe(1);
  });

  it('a carbon run uses its own rules: with none, nothing moves (D11)', async () => {
    const run = await inBooks(() => runAllocation(conn as any, orgId, userId, { basis: 'carbon', period_from: '2024-01-01', period_to: '2024-12-31' }));
    expect(run.moved).toEqual([]);
    expect(run.reconciled).toBe(true);
  });
});

describe("nothing of another organisation answers before its key refuses it", () => {
  // Bea's books, with a posted entry, a bill and a capacity; then the app (as
  // Ana's organisation) names them. The key refuses each; no message says
  // anything about Bea's rows (their state, numbers or windows).
  let bea: { userId: number; orgId: number };
  const ids: Record<string, number> = {};

  beforeAll(async () => {
    const id = await createAccount(conn, 'costing-bea');
    bea = { userId: id, orgId: (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [id]))[0].current_org_id };
    const asBea = async <T>(fn: () => Promise<T>) => {
      await conn.beginTransaction();
      try {
        await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(bea.orgId), String(bea.userId)]);
        const out = await fn();
        await conn.commit();
        return out;
      } catch (e) {
        await conn.rollback().catch(() => {});
        throw e;
      }
    };
    await asBea(async () => {
      await seedChart(conn as any, bea.orgId);
      await seedSite(conn as any, bea.orgId);
      await ensureControlAccounts(conn as any, bea.orgId);
      await openFiscalYear(conn as any, bea.orgId, 2024);
    });
    const [centre] = await rows(conn, `SELECT cost_center_id FROM cost_centers WHERE org_id = ?`, [bea.orgId]);
    ids.centre = centre.cost_center_id;
    await asBea(() => addCapacity(conn as any, bea.orgId, { cost_center_id: ids.centre, driver: 'h', valid_from: '2024-01-01', practical_capacity: 100, source: 'probe' }));
    const vendor = await asBea(async () => (await addParty(conn as any, bea.orgId, 'vendor', { name: 'Bea vendor' })).id);
    const [acc] = await rows(conn, `SELECT account_id FROM gl_accounts WHERE org_id = ? AND account_number = '5200'`, [bea.orgId]);
    const [{ bill_id }] = await asBea(async () => {
      const { enterBill } = await import('@/lib/ledger/payables');
      const b = await enterBill(conn as any, bea.orgId, bea.userId, { vendor_id: vendor, bill_number: 'BEA-SECRET-1', bill_date: '2024-06-01', lines: [{ account_id: acc.account_id, amount: '10.00' }] });
      return rows(conn, `SELECT bill_id FROM bills WHERE bill_id = ?`, [b]);
    });
    ids.bill = bill_id;
    ids.entry = (await rows(conn, `SELECT entry_id FROM bills WHERE bill_id = ?`, [bill_id]))[0].entry_id;
  });

  it("a capacity on Bea's centre: refused by the key, not by her window", async () => {
    const err = await inBooks(() => addCapacity(conn as any, orgId, { cost_center_id: ids.centre, driver: 'h', valid_from: '2024-01-01', practical_capacity: 1, source: 'probe' })).catch((e) => e);
    expect(String(err.message)).toMatch(/foreign key/);
    expect(String(err.message)).not.toMatch(/already has/);
  });

  it("a line on Bea's posted entry: refused by the key, not told it is posted", async () => {
    const err = await inBooks(() =>
      conn.query(`INSERT INTO journal_lines (entry_id, org_id, account_id, debit) VALUES (?, ?, ?, 1)`, [ids.entry, orgId, acct['5200']]),
    ).catch((e) => e);
    // Refused before any trigger says anything about the entry (a key, or the
    // centre a line on no entry of this organisation cannot take).
    expect(String(err.message)).toMatch(/foreign key|null value/);
    expect(String(err.message)).not.toMatch(/is posted/);
  });

  it("a credit memo against Bea's bill: refused by the key, her bill number never shown", async () => {
    const [{ vendor_id }] = await rows(conn, `SELECT vendor_id FROM vendors WHERE org_id = ? LIMIT 1`, [orgId]);
    const [{ entry_id }] = await rows(conn, `SELECT entry_id FROM journal_entries WHERE org_id = ? LIMIT 1`, [orgId]);
    const err = await inBooks(() =>
      conn.query(
        `INSERT INTO bills (org_id, vendor_id, kind, bill_number, bill_date, total, applies_to_bill_id, entry_id) VALUES (?, ?, 'credit_memo', 'probe', '2024-06-02', 999999.00, ?, ?)`,
        [orgId, vendor_id, ids.bill, entry_id],
      ),
    ).catch((e) => e);
    expect(String(err.message)).toMatch(/foreign key/);
    expect(String(err.message)).not.toMatch(/BEA-SECRET-1/);
  });
});
