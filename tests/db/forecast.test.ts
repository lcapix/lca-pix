/**
 * Forecast and decisions (migrate-215, V2 Phase 6), against Postgres, on
 * WV0661's real record (DOE ITAC, FY2024): its streams as utility bills at a
 * facility in eGRID's RFC West, its 11 recommendations as candidates.
 *
 *  - The next twelve months after 2024-12-31 project last year's quantities
 *    at the rates the plant paid: $101,150.00 and 398,193.777 kg for 2025,
 *    each figure labelled a projection (one year of history; no model has
 *    passed its gates). ITAC records annual totals, so the year sits in
 *    December, where its bills are dated.
 *  - The budget beside it is the revision approved strictly before the date.
 *    (Budgets here are test actions: last year's actuals, then the same less
 *    recommendation 1's planned savings.)
 *  - Recommendation 1 as a scenario moves both bill parts: energy by $4,127.87
 *    and demand by $2,484.18 at the plant's rates (ITAC: $4,127 and $2,485,
 *    whole dollars at its own rates).
 *  - Its economics at lcpy's example 5% over 10 years: NPV $35,087.11 (as
 *    lcpy gives), and -$273.51 a tonne avoided.
 *  - With the $16,677 the plant spent, the best set saves $8,529.00 a year.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';
import { createAccount } from './support/world';
import { openFiscalYear, seedChart } from '@/lib/ledger/books';
import { seedSite } from '@/lib/ledger/sites';
import { addParty, ensureControlAccounts } from '@/lib/ledger/payables';
import { enterUtilityBill } from '@/lib/ledger/utility-bills';
import { ensureStockAccounts } from '@/lib/costing/inventory';
import { ensureJobAccounts } from '@/lib/costing/jobs';
import { seedFactors } from '@/lib/carbon/emissions';
import { loadItac } from '@/lib/projects/initiatives';
import { addObligation } from '@/lib/projects/obligations';
import { forecast } from '@/lib/forecast/project';
import { addOperatingBudget, addVolume, scenarioFromInitiative } from '@/lib/forecast/plans';
import { chooseInitiatives, initiativeEconomics } from '@/lib/forecast/economics';
import { streamCents, WV0661 } from '../fixtures/wv0661';

type Conn = Awaited<ReturnType<typeof connect>>;
let conn: Conn;
let userId: number;
let orgId: number;
const acct: Record<string, number> = {};
let gen: number;
const byRef: Record<string, number> = {};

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
const c = () => conn as any;
const dollars = (v: number | null) => (Number(v) / 100).toFixed(2);
const usage = (code: string) => WV0661.streams.find((s) => s.code === code)!.usage!;
const year = (f: any, number: string, kind?: string) => f.rows.filter((r: any) => r.account_number === number && (!kind || r.kind === kind)).map((r: any) => r.year.cost);

beforeAll(async () => {
  conn = await connect();
  userId = await createAccount(conn, 'forecast');
  orgId = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [userId]))[0].current_org_id;
  await inBooks(async () => {
    await seedChart(c(), orgId);
    await seedSite(c(), orgId);
    await ensureControlAccounts(c(), orgId);
    await ensureStockAccounts(c(), orgId);
    await ensureJobAccounts(c(), orgId);
    await seedFactors(c(), orgId);
    for (const y of [2024, 2025]) await openFiscalYear(c(), orgId, y);
  });
  for (const r of await rows(conn, `SELECT account_id, account_number FROM gl_accounts WHERE org_id = ?`, [orgId])) acct[r.account_number] = r.account_id;
  const [g] = await rows(conn, `SELECT cost_center_id, facility_id FROM cost_centers WHERE org_id = ? AND code = 'GEN'`, [orgId]);
  gen = g.cost_center_id;
  await conn.query(`UPDATE facilities SET region_code = 'RFCW' WHERE facility_id = ? AND org_id = ?`, [g.facility_id, orgId]);
  await inBooks(async () => {
    const utility = (await addParty(c(), orgId, 'vendor', { name: 'Electric and gas utility (ITAC does not name it)' })).id;
    const meter = async (kind: string, unit: string) =>
      Number(((await conn.query(`INSERT INTO meters (org_id, facility_id, service_kind, unit) VALUES (?, ?, ?, ?)`, [orgId, g.facility_id, kind, unit]))[0] as any).insertId);
    await enterUtilityBill(c(), orgId, userId, {
      vendor_id: utility, meter_id: await meter('electricity', 'kWh'), bill_number: 'WV0661 electricity', bill_date: '2024-12-31',
      lines: [
        { charge_type: 'energy', amount: dollars(streamCents(WV0661, 'EC')), quantity: usage('EC'), unit: 'kWh' },
        { charge_type: 'demand', amount: dollars(streamCents(WV0661, 'ED')), quantity: usage('ED'), unit: 'kW-month' },
        { charge_type: 'fixed', amount: dollars(streamCents(WV0661, 'EF')) },
      ],
    });
    await enterUtilityBill(c(), orgId, userId, {
      vendor_id: utility, meter_id: await meter('naturalGas', 'MMBtu'), bill_number: 'WV0661 gas', bill_date: '2024-12-31',
      lines: [{ charge_type: 'energy', amount: dollars(streamCents(WV0661, 'E2')), quantity: usage('E2'), unit: 'MMBtu' }],
    });
    for (const l of await loadItac(c(), orgId, userId, { assessment: 'WV0661', recommendations: WV0661.recommendations as any })) byRef[l.itac_ref] = l.initiative_id;
  });
});

afterAll(async () => {
  await conn?.end();
});

describe('the next twelve months after 2024-12-31', () => {
  it("last year's quantities at the rates the plant paid: $101,150.00 and 398,193.777 kg, every figure a projection", async () => {
    const f = await inBooks(() => forecast(c(), orgId, { as_of: '2024-12-31' }));
    expect(f.months[0]).toBe('2025-01');
    // PER-4: the year's one bill is dated December, so only December has history; the other eleven months say so,
    // never $0.00, and the year says it covers 1 of 12 months.
    expect(f.totals.year).toEqual({ cost: '101150.00', kg_co2e: '398193.777', months_with_history: 1 });
    expect(f.totals.months.filter((m: any) => !m.history).map((m: any) => m.month)).toEqual(['2025-01', '2025-02', '2025-03', '2025-04', '2025-05', '2025-06', '2025-07', '2025-08', '2025-09', '2025-10', '2025-11'])
    expect(year(f, '5200')).toEqual(['48194.00']);
    expect(year(f, '5210')).toEqual(['21279.00']);
    expect(year(f, '5220')).toEqual(['8580.00']);
    expect(year(f, '5300')).toEqual(['23097.00']);
    expect(new Set(f.rows.map((r: any) => r.label))).toEqual(new Set(['projection']));
    const energy = f.rows.find((r: any) => r.account_number === '5200')!;
    expect(energy).toMatchObject({ kind: 'energy', interval_basis: 'one month of history: no range to learn from' });
    // ITAC's annual total sits where its bill is dated.
    expect(energy.months.find((m: any) => m.month === '2025-12')).toMatchObject({ quantity: '466871.000000', rate: '0.10322766', cost: '48194.00', kg_co2e: '193969.293' });
    expect(f.note).toMatch(/none has yet/);
  });

  it('a volume plan scales the volume-driven costs; a fixed charge does not move', async () => {
    await inBooks(() => addVolume(c(), orgId, userId, { month: '2025-12', factor: 0.5, source: 'probe: half as busy (a test action)' }));
    const f = await inBooks(() => forecast(c(), orgId, { as_of: '2024-12-31' }));
    expect(year(f, '5200')).toEqual(['24097.00']);
    expect(year(f, '5220')).toEqual(['8580.00']);
    await conn.query(`DELETE FROM volume_plans WHERE org_id = ?`, [orgId]);
  });

  it('a scheduled obligation lands in its month', async () => {
    await inBooks(() =>
      addObligation(c(), orgId, userId, {
        obligation_name: 'WV/NPDES individual permit, annual fee', kind: 'permit', authority: 'WVDEP', amount: '5000.00', every_months: 12,
        starts_on: '2024-07-01', ends_on: '2029-06-30', end_basis: 'NPDES permit term, at most five years (40 CFR 122.46(a))', account_id: acct['5600'],
        source: 'WVDEP: annual permit fees $50 to $5,000 (the top of the range)',
      }),
    );
    const f = await inBooks(() => forecast(c(), orgId, { as_of: '2024-12-31' }));
    const permit = f.rows.find((r: any) => r.account_number === '5600' && r.kind === 'scheduled')!;
    expect(permit.months.find((m: any) => m.month === '2025-07')!.cost).toBe('5000.00');
    expect(permit.year.cost).toBe('5000.00');
  });

  it('the budget beside it is the revision approved strictly before the date', async () => {
    const lines = (energy: string) => [
      { month: '2025-12', account_id: acct['5200'], amount: energy },
      { month: '2025-12', account_id: acct['5210'], amount: '21279.00' },
    ];
    await inBooks(() => addOperatingBudget(c(), orgId, userId, { budget_name: 'FY2025', source: "last year's actuals (a test action)", approved_on: '2024-12-01', lines: lines('48194.00') }));
    await inBooks(() => addOperatingBudget(c(), orgId, userId, { budget_name: 'FY2025', source: 'less recommendation 1 (a test action)', approved_on: '2025-01-15', lines: lines('44067.00') }));
    const before = await inBooks(() => forecast(c(), orgId, { as_of: '2024-12-31' }));
    expect(before.by_account.find((a: any) => a.account_number === '5200')!.year.budget).toBe('48194.00');
    const after = await inBooks(() => forecast(c(), orgId, { as_of: '2025-01-31' }));
    expect(after.by_account.find((a: any) => a.account_number === '5200')!.year.budget).toBe('44067.00');
    const [b] = await rows(conn, `SELECT budget_id FROM operating_budgets WHERE org_id = ? AND revision = 1`, [orgId]);
    await expect(conn.query(`UPDATE operating_budget_lines SET amount = 1 WHERE budget_id = ?`, [b.budget_id])).rejects.toThrow(/never change/);
  });
});

describe('recommendation 1 as a scenario', () => {
  it('moves both bill parts: energy by $4,127.87 and demand by $2,484.18 (ITAC: $4,127 and $2,485)', async () => {
    const made = (await inBooks(() => scenarioFromInitiative(c(), orgId, userId, { initiative_id: byRef[WV0661.recommendations[0].superId] })))!;
    expect(made.overrides.map((o) => [o.account_id, o.unit, o.value])).toEqual([[acct['5200'], 'kWh', '-39988.000000'], [acct['5210'], 'kW-month', '-228.000000']]);
    const base = await inBooks(() => forecast(c(), orgId, { as_of: '2024-12-31' }));
    const with1 = await inBooks(() => forecast(c(), orgId, { as_of: '2024-12-31', scenario_id: made.scenario_id }));
    const moved = (n: string) => (Number(year(base, n)[0]) - Number(year(with1, n)[0])).toFixed(2);
    expect([moved('5200'), moved('5210')]).toEqual(['4127.87', '2484.18']);
    expect(Math.abs(Number(moved('5200')) - 4127)).toBeLessThan(1);
    expect(Math.abs(Number(moved('5210')) - 2485)).toBeLessThan(1);
    // Carbon follows the energy, not the demand.
    expect(with1.rows.find((r: any) => r.account_number === '5200')!.year.kg_co2e).toBe('177355.616');
  });
});

describe('the economics, and the choice', () => {
  it("recommendation 1 at 5% over 10 years: NPV $35,087.11 (lcpy's figure), -$273.51 a tonne, inputs ranked by how far they move NPV", async () => {
    const e = (await inBooks(() => initiativeEconomics(c(), orgId, byRef[WV0661.recommendations[0].superId], { rate: '0.05', years: 10, as_of: '2024-12-31' })))!;
    expect([e.cost, e.savings_per_year, e.npv, e.payback_years, e.annualised_cost]).toEqual(['15969.00', '6612.00', '35087.11', '2.4152', '2068.06']);
    expect(e.carbon_avoided.kg_co2e_per_year).toBe('16613.677');
    expect(e.cost_per_tonne_avoided).toBe('-273.51');
    // Cost +/-10% swings NPV by $3,193.80; the rate from 4.5% to 5.5% by less.
    expect(e.sensitivity.map((x: any) => x.input)).toEqual(['savings a year', 'cost', 'discount rate']);
    expect(e.sensitivity[1].swing).toBe('3193.80');
    const swings = e.sensitivity.map((x: any) => Number(x.swing));
    expect([...swings].sort((a, b) => b - a)).toEqual(swings);
  });

  it("with the plant's own $16,677, the best set saves $8,529.00 a year", async () => {
    const ids = WV0661.recommendations.map((r) => byRef[r.superId]);
    const got = await inBooks(() => chooseInitiatives(c(), orgId, { budget: '16677.00', initiative_ids: ids }));
    expect([got.value, got.cost]).toEqual(['8529.00', '15384.00']);
    expect(got.chosen).toEqual(['WV066102', 'WV066105', 'WV066106', 'WV066108', 'WV066109', 'WV066110', 'WV066111'].map((r) => byRef[r]).sort((a, b) => a - b));
  });
});
