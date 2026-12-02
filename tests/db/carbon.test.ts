/**
 * Facility carbon (migrate-213, V2 Phase 4), against Postgres: the Phase 4
 * gate on WV0661's real record (DOE ITAC, FY2024). Its 3,845 MMBtu of natural
 * gas and 466,871 kWh, as utility bills, posted as carbon at EPA's hub 2025
 * factors and eGRID2023's RFC West rate, combined at IPCC AR6 100-year values:
 *
 *   scope 1  3,845 x 53.1143 kg CO2e/MMBtu      = 204,224.484 kg
 *   scope 2  466,871 x 0.4154665705 kg CO2e/kWh = 193,969.293 kg (location-based)
 *
 * (by hand, tests/lib/carbon/factors.test.ts). ITAC gives the state, not the
 * ZIP; RFC West is the eGRID subregion that covers most of West Virginia
 * (an assumption, flagged for review). Then carbon allocates by the record's
 * own kWh bound, its 2,080 production hours carry production's carbon to the
 * year's job, and carbon reconciles to zero. The Green Button Alliance's
 * example bill on a facility with no grid region stays uncounted, with its
 * reason.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';
import { createAccount } from './support/world';
import { openFiscalYear, seedChart } from '@/lib/ledger/books';
import { seedSite } from '@/lib/ledger/sites';
import { addParty, ensureControlAccounts, voidDocument } from '@/lib/ledger/payables';
import { enterUtilityBill } from '@/lib/ledger/utility-bills';
import { addCapacity, addRule, runAllocation } from '@/lib/costing/runs';
import { ensureStockAccounts } from '@/lib/costing/inventory';
import { addHours, addJob, chargeJobs, costReconciliation, ensureJobAccounts, listJobs } from '@/lib/costing/jobs';
import { facilityInventory, runEmissions } from '@/lib/carbon/emissions';
import { streamCents, WV0661 } from '../fixtures/wv0661';

type Conn = Awaited<ReturnType<typeof connect>>;
let conn: Conn;
let userId: number;
let orgId: number;
const acct: Record<string, number> = {};
let gen: number;
let prod: number;
let facility: number;
let gasBill: number;
let job: number;
const ITAC = 'DOE ITAC WV0661';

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

beforeAll(async () => {
  conn = await connect();
  userId = await createAccount(conn, 'carbon');
  orgId = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [userId]))[0].current_org_id;
  await inBooks(async () => {
    await seedChart(c(), orgId);
    await seedSite(c(), orgId);
    await ensureControlAccounts(c(), orgId);
    await ensureStockAccounts(c(), orgId);
    await ensureJobAccounts(c(), orgId);
    await openFiscalYear(c(), orgId, 2024);
  });
  for (const r of await rows(conn, `SELECT account_id, account_number FROM gl_accounts WHERE org_id = ?`, [orgId])) acct[r.account_number] = r.account_id;
  const [g] = await rows(conn, `SELECT cost_center_id, facility_id FROM cost_centers WHERE org_id = ? AND code = 'GEN'`, [orgId]);
  gen = g.cost_center_id;
  facility = g.facility_id;
  await conn.query(`UPDATE facilities SET region_code = 'RFCW' WHERE facility_id = ? AND org_id = ?`, [facility, orgId]);
  prod = await inBooks(async () =>
    Number(((await conn.query(`INSERT INTO cost_centers (org_id, facility_id, code, center_name) VALUES (?, ?, 'PROD', 'Production')`, [orgId, facility]))[0] as any).insertId),
  );
  await inBooks(async () => {
    const utility = (await addParty(c(), orgId, 'vendor', { name: 'Electric and gas utility (ITAC does not name it)' })).id;
    const meter = async (kind: string, unit: string, fac = facility) =>
      Number(((await conn.query(`INSERT INTO meters (org_id, facility_id, service_kind, unit) VALUES (?, ?, ?, ?)`, [orgId, fac, kind, unit]))[0] as any).insertId);
    await enterUtilityBill(c(), orgId, userId, {
      vendor_id: utility, meter_id: await meter('electricity', 'kWh'), bill_number: 'WV0661 electricity', bill_date: '2024-12-31',
      lines: [
        { charge_type: 'energy', amount: dollars(streamCents(WV0661, 'EC')), quantity: usage('EC'), unit: 'kWh' },
        { charge_type: 'demand', amount: dollars(streamCents(WV0661, 'ED')), quantity: usage('ED'), unit: 'kW-month' },
        { charge_type: 'fixed', amount: dollars(streamCents(WV0661, 'EF')) },
      ],
    });
    gasBill = await enterUtilityBill(c(), orgId, userId, {
      vendor_id: utility, meter_id: await meter('naturalGas', 'MMBtu'), bill_number: 'WV0661 gas', bill_date: '2024-12-31',
      lines: [{ charge_type: 'energy', amount: dollars(streamCents(WV0661, 'E2')), quantity: usage('E2'), unit: 'MMBtu' }],
    });
    // A second facility with no grid region, and the Green Button Alliance's example bill on its meter.
    const [f2] = await conn.query(`INSERT INTO facilities (org_id, facility_name) VALUES (?, 'No region set')`, [orgId]);
    const facility2 = Number((f2 as any).insertId);
    const gba = (await addParty(c(), orgId, 'vendor', { name: 'Imaginary Power & Light' })).id;
    await enterUtilityBill(c(), orgId, userId, {
      vendor_id: gba, meter_id: await meter('electricity', 'kWh', facility2), bill_number: 'GBA example', bill_date: '2024-12-10',
      service_start: '2024-11-09', service_end: '2024-12-10',
      lines: [{ charge_type: 'energy', amount: '56.52', quantity: 347, unit: 'kWh', description: 'Current Service' }],
    });
  });
});

afterAll(async () => {
  await conn?.end();
});

describe("the Phase 4 gate on WV0661", () => {
  it('scope 1 = 3,845 MMBtu x 53.1143 = 204,224.484 kg; scope 2 = 466,871 kWh x 0.4154665705 = 193,969.293 kg; demand and fixed charges carry none', async () => {
    const run = await inBooks(() => runEmissions(c(), orgId, userId, { period_from: '2024-01-01', period_to: '2024-12-31' }));
    expect(run.by_scope).toEqual({ '1': '204224.484', '2': '193969.293' });
    expect(run.posted.map((p) => [p.activity, p.quantity, p.kg_co2e])).toEqual([
      ['electricity', '466871.000000', '193969.293'],
      ['naturalGas', '3845.000000', '204224.484'],
    ]);
    expect(run.uncounted).toEqual([
      { source_line_id: expect.any(Number), bill_line_id: expect.any(Number), bill_number: 'GBA example', line_no: 1, activity: 'electricity', quantity: '347', unit: 'kWh', reason: 'the facility has no grid region (an eGRID subregion such as RFCW): set it to count its electricity' },
    ]);
    // The carbon sits on the bills' own accounts: energy on 5200, gas on 5300.
    const [kg] = await rows(conn, `SELECT SUM(kg_co2e) FILTER (WHERE account_id = ?) AS e, SUM(kg_co2e) FILTER (WHERE account_id = ?) AS g FROM journal_lines WHERE entry_id = ?`, [acct['5200'], acct['5300'], run.entry_id]);
    expect([Number(kg.e).toFixed(3), Number(kg.g).toFixed(3)]).toEqual(['193969.293', '204224.484']);
    expect((await inBooks(() => runEmissions(c(), orgId, userId, { period_from: '2024-01-01', period_to: '2024-12-31' }))).posted).toEqual([]);
  });

  it('the facility inventory: by scope, location-based, uncounted listed with its reason', async () => {
    const inv = await inBooks(() => facilityInventory(c(), orgId, { from: '2024-01-01', to: '2024-12-31' }));
    expect(inv.scope_1.kg_co2e).toBe('204224.484');
    expect(inv.scope_2_location_based.kg_co2e).toBe('193969.293');
    expect(inv.uncounted).toEqual([{ what: 'electricity, bill GBA example line 1', quantity: '347', unit: 'kWh', reason: 'the facility has no grid region (an eGRID subregion such as RFCW): set it to count its electricity' }]);
    // Market-based beside it since pilot step 4 (tests/db/carbon-minimum.test.ts has its arithmetic).
    expect(inv.method.scope2).toMatch(/market-based \(Table 6\.3\)/);
  });

  it("production's carbon by the record's kWh bound, charged to the year's job over 2,080 hours; carbon reconciles to zero", async () => {
    const productionKwh = (usage('ED') / 12) * WV0661.plant.productionHours.value!;
    await inBooks(async () => {
      await addRule(c(), orgId, {
        basis: 'carbon', run_order: 1, rule_name: 'Electricity carbon by kWh', from_center_id: gen, account_ids: [acct['5200']], key_kind: 'kWh',
        key_source: `${ITAC}: production at most (kW-months / 12) x production hours; the rest is base load`,
        shares: [{ to_center_id: prod, key_quantity: productionKwh }, { to_center_id: gen, key_quantity: usage('EC') - productionKwh }],
      });
      await addCapacity(c(), orgId, { cost_center_id: prod, driver: 'h', valid_from: '2024-01-01', valid_to: '2024-12-31', practical_capacity: WV0661.plant.productionHours.value!, per_months: 12, source: `${ITAC}: annual production hours` });
    });
    const run = await inBooks(() => runAllocation(c(), orgId, userId, { basis: 'carbon', period_from: '2024-01-01', period_to: '2024-12-31' }));
    expect((run as any).iso_14044).toEqual([{ rule_id: expect.any(Number), key_kind: 'kWh', step: 'physical relationship' }]);
    expect((run as any).activity_rates[0]).toMatchObject({ cost_center_id: prod, pool: '140643.743', rate: '67.61718413' });
    job = await inBooks(() => addJob(c(), orgId, { job_number: 'WV0661 FY2024', opened_on: '2024-01-01', quantity: WV0661.plant.productionLevel.value!, unit: 'units' }));
    await inBooks(() => addHours(c(), orgId, userId, { job_id: job, cost_center_id: prod, work_date: '2024-12-31', quantity: WV0661.plant.productionHours.value!, source: `${ITAC}: annual production hours` }));
    const charge = (await inBooks(() => chargeJobs(c(), orgId, userId, { run_id: run.run_id })))!;
    expect(charge).toMatchObject({ basis: 'carbon', charged: [{ job_id: job, hours: '2080.0000', charged: '140643.743' }] });
    const r = (await inBooks(() => costReconciliation(c(), orgId, run.run_id)))!;
    expect(r.by_currency.map(({ centres: _c, ...x }) => x)).toEqual([
      { currency: 'kg CO2e', ledger: '398193.777', jobs: '140643.743', unused_capacity: '0.000', overhead: '257550.034', difference: '0.000' },
    ]);
    const [j] = await inBooks(() => listJobs(c(), orgId, job));
    // 140,643.743 kg over 5,200 units; the hours stay uncharged for cost, charged for carbon.
    expect(j.footprint).toEqual({ kg_co2e: '140643.743', per_unit: '27.04687365', unit: 'units', uncounted_material: false });
    expect(j.hours).toMatchObject({ charged: '0.0000', not_charged: '2080.0000', charged_kg_co2e: '140643.743' });
  });

  it("a voided bill's carbon is taken back by the next run", async () => {
    await inBooks(() => voidDocument(c(), orgId, 'bill', gasBill, '2024-12-31'));
    const run = await inBooks(() => runEmissions(c(), orgId, userId, { period_from: '2024-01-01', period_to: '2024-12-31' }));
    // The posting names its bill line and the month it counts in (S5); the bill dated 2024-12-31 with no service period counts in December.
    expect(run.reversed).toEqual([{ source_line_id: expect.any(Number), bill_line_id: expect.any(Number), month: '2024-12', kg_co2e: '-204224.484' }]);
    const inv = await inBooks(() => facilityInventory(c(), orgId, { from: '2024-01-01', to: '2024-12-31' }));
    expect(inv.scope_1.kg_co2e).toBe('0.000');
  });

  it('two factors for one activity, region and unit are never in force on one day', async () => {
    await expect(
      inBooks(() => conn.query(`INSERT INTO ghg_factors (org_id, activity, scope, region_code, unit, co2_kg, valid_from, source) VALUES (?, 'electricity', 2, 'RFCW', 'kWh', 1, '2024-06-01', 'overlap probe')`, [orgId])),
    ).rejects.toThrow(/already in force/);
  });
});
