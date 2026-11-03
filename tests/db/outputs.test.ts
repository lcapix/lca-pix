/**
 * Outputs and checks (V2 Phase 7), against Postgres, on WV0661's real record
 * (DOE ITAC, FY2024: NAICS 332813, its streams as utility bills at a facility
 * in eGRID's RFC West):
 *
 *  - beside its peers: 38% of its electricity cost is not kWh, against a 35%
 *    median for the 132 coating and plating plants (NAICS 3328) ITAC assessed
 *    from FY2015 (lib/checks/itac-peers.json);
 *  - its clean year raises no ledger finding; anomalies planted in a copy of
 *    its records are found: the gas bill's 3,845 MMBtu typed as 384.5 (a
 *    slipped decimal), the Green Button Alliance's example bill followed by a
 *    copy a month late (a missing month), a customer's parts left on a closed
 *    job (the planting is the test's own doing, said so);
 *  - its footprint per unit in PACT's format, every tonne of the plant's year
 *    on its one job (the plant's whole output): 398,193.777 kg over 5,200
 *    units; its inventory as the GHG Protocol asks. Both are pinned to
 *    tests/fixtures/exports/, which scripts/oracle/validate_exports.py checks
 *    against PACT's published schema and the chapter 9 list.
 *
 * PACT requires the product's mass and fossil carbon content; ITAC gives
 * neither (it does not say what a unit is), so the test states them as test
 * actions, labelled in the export.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';
import { createAccount } from './support/world';
import { openFiscalYear, seedChart } from '@/lib/ledger/books';
import { seedSite } from '@/lib/ledger/sites';
import { addParty, ensureControlAccounts } from '@/lib/ledger/payables';
import { enterUtilityBill } from '@/lib/ledger/utility-bills';
import { addCapacity, addRule, runAllocation } from '@/lib/costing/runs';
import { addItem, addLocation, ensureStockAccounts, recordMove } from '@/lib/costing/inventory';
import { addHours, addJob, chargeJobs, closeJob, ensureJobAccounts } from '@/lib/costing/jobs';
import { runEmissions, seedFactors } from '@/lib/carbon/emissions';
import { facilityBenchmark } from '@/lib/checks/benchmarks';
import { ledgerChecks } from '@/lib/checks/ledger-checks';
import { pcfForJob } from '@/lib/exports/pact';
import { ghgInventory } from '@/lib/exports/ghg-inventory';
import { streamCents, WV0661 } from '../fixtures/wv0661';

type Conn = Awaited<ReturnType<typeof connect>>;
let conn: Conn;
let userId: number;
let orgId: number;
let planted: number;
let facility: number;
let job: number;
const ITAC = 'DOE ITAC WV0661';
const EXPORTS = path.join(process.cwd(), 'tests', 'fixtures', 'exports');

async function inBooks<T>(fn: () => Promise<T>, org = () => orgId): Promise<T> {
  await conn.beginTransaction();
  try {
    await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(org()), String(userId)]);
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

/** Books for one organisation with WV0661's bills; `gasMMBtu` lets a copy plant a slipped decimal. */
async function plant(o: number, gasMMBtu: number) {
  await inBooks(async () => {
    await seedChart(c(), o);
    await seedSite(c(), o);
    await ensureControlAccounts(c(), o);
    await ensureStockAccounts(c(), o);
    await ensureJobAccounts(c(), o);
    await seedFactors(c(), o);
    for (const y of [2024, 2025]) await openFiscalYear(c(), o, y);
  }, () => o);
  const [g] = await rows(conn, `SELECT cost_center_id, facility_id FROM cost_centers WHERE org_id = ? AND code = 'GEN'`, [o]);
  await conn.query(`UPDATE facilities SET region_code = 'RFCW', naics_code = '332813' WHERE facility_id = ? AND org_id = ?`, [g.facility_id, o]);
  const meters: Record<string, number> = {};
  await inBooks(async () => {
    const utility = (await addParty(c(), o, 'vendor', { name: 'Electric and gas utility (ITAC does not name it)' })).id;
    for (const [kind, unit] of [['electricity', 'kWh'], ['naturalGas', 'MMBtu']]) {
      meters[kind] = Number(((await conn.query(`INSERT INTO meters (org_id, facility_id, service_kind, unit) VALUES (?, ?, ?, ?)`, [o, g.facility_id, kind, unit]))[0] as any).insertId);
    }
    await enterUtilityBill(c(), o, userId, {
      vendor_id: utility, meter_id: meters.electricity, bill_number: 'WV0661 electricity', bill_date: '2024-12-31',
      lines: [
        { charge_type: 'energy', amount: dollars(streamCents(WV0661, 'EC')), quantity: usage('EC'), unit: 'kWh' },
        { charge_type: 'demand', amount: dollars(streamCents(WV0661, 'ED')), quantity: usage('ED'), unit: 'kW-month' },
        { charge_type: 'fixed', amount: dollars(streamCents(WV0661, 'EF')) },
      ],
    });
    await enterUtilityBill(c(), o, userId, {
      vendor_id: utility, meter_id: meters.naturalGas, bill_number: 'WV0661 gas', bill_date: '2024-12-31',
      lines: [{ charge_type: 'energy', amount: dollars(streamCents(WV0661, 'E2')), quantity: gasMMBtu, unit: 'MMBtu' }],
    });
  }, () => o);
  return { gen: Number(g.cost_center_id), facility: Number(g.facility_id) };
}

beforeAll(async () => {
  conn = await connect();
  userId = await createAccount(conn, 'outputs');
  orgId = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [userId]))[0].current_org_id;
  const other = await createAccount(conn, 'outputs-planted');
  planted = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [other]))[0].current_org_id;
  const { gen, facility: f } = await plant(orgId, usage('E2'));
  facility = f;
  // The plant's carbon on its one job: electricity by the record's production bound, then the rest of
  // the facility too (it makes nothing else: ISO 14044's third step, said in the key's source).
  const acct: Record<string, number> = {};
  for (const r of await rows(conn, `SELECT account_id, account_number FROM gl_accounts WHERE org_id = ?`, [orgId])) acct[r.account_number] = r.account_id;
  const prod = await inBooks(async () =>
    Number(((await conn.query(`INSERT INTO cost_centers (org_id, facility_id, code, center_name) VALUES (?, ?, 'PROD', 'Production')`, [orgId, facility]))[0] as any).insertId),
  );
  await inBooks(async () => {
    await runEmissions(c(), orgId, userId, { period_from: '2024-01-01', period_to: '2024-12-31' });
    const productionKwh = (usage('ED') / 12) * WV0661.plant.productionHours.value!;
    await addRule(c(), orgId, {
      basis: 'carbon', run_order: 1, rule_name: 'Electricity carbon by kWh', from_center_id: gen, account_ids: [acct['5200']], key_kind: 'kWh',
      key_source: `${ITAC}: production at most (kW-months / 12) x production hours`,
      shares: [{ to_center_id: prod, key_quantity: productionKwh }, { to_center_id: gen, key_quantity: usage('EC') - productionKwh }],
    });
    await addRule(c(), orgId, { basis: 'carbon', run_order: 2, rule_name: 'The rest: the plant makes one thing', from_center_id: gen, key_kind: 'fixed_share', key_source: `${ITAC}: one plant, one output; ISO 14044 step 3`, shares: [{ to_center_id: prod, key_quantity: 1 }] });
    await addCapacity(c(), orgId, { cost_center_id: prod, driver: 'h', valid_from: '2024-01-01', valid_to: '2024-12-31', practical_capacity: WV0661.plant.productionHours.value!, per_months: 12, source: `${ITAC}: annual production hours` });
    job = await addJob(c(), orgId, { job_number: 'WV0661 FY2024', opened_on: '2024-01-01', quantity: WV0661.plant.productionLevel.value!, unit: 'units' });
    await addHours(c(), orgId, userId, { job_id: job, cost_center_id: prod, work_date: '2024-12-31', quantity: WV0661.plant.productionHours.value!, source: `${ITAC}: annual production hours` });
  });
  const run = await inBooks(() => runAllocation(c(), orgId, userId, { basis: 'carbon', period_from: '2024-01-01', period_to: '2024-12-31' }));
  await inBooks(() => chargeJobs(c(), orgId, userId, { run_id: run.run_id }));
});

afterAll(async () => {
  await conn?.end();
});

describe('beside its peers', () => {
  it("38.25% of WV0661's electricity cost is not kWh, beside the coating and plating plants' 35.0% median", async () => {
    const b = (await inBooks(() => facilityBenchmark(c(), orgId, { facility_id: facility, from: '2024-01-01', to: '2024-12-31' })))!;
    const share = b.metrics.find((m) => m.metric === 'non_kwh_share')!;
    expect(Number(share.value).toFixed(4)).toBe('0.3825');
    const plating = share.beside.find((x) => x.group === 'NAICS 3328')!;
    expect([plating.plants, plating.median]).toEqual([132, 0.349837]);
    expect(plating.where).toBe('between the median and the 75th percentile');
    expect(b.metrics.find((m) => m.metric === 'electricity_cost_per_kwh')!.value).toBe('0.103228');
  });
});

describe('ledger checks', () => {
  it("WV0661's clean year raises nothing", async () => {
    const r = await inBooks(() => ledgerChecks(c(), orgId, { from: '2024-01-01', to: '2024-12-31' }));
    expect(r.findings).toEqual([]);
    expect(r.checked.priced_bills).toBe(2);
  });

  it('anomalies planted in a copy of its records are found', async () => {
    // Planted: the gas bill's 3,845 MMBtu typed as 384.5.
    const { gen } = await plant(planted, usage('E2') / 10);
    // Planted: the GBA example bill, then a copy of it a month late, on a second meter.
    await inBooks(async () => {
      const [f] = await rows(conn, `SELECT facility_id FROM cost_centers WHERE cost_center_id = ?`, [gen]);
      const gba = (await addParty(c(), planted, 'vendor', { name: 'Imaginary Power & Light' })).id;
      const meter = Number(((await conn.query(`INSERT INTO meters (org_id, facility_id, service_kind, unit) VALUES (?, ?, 'electricity', 'kWh')`, [planted, f.facility_id]))[0] as any).insertId);
      const bill = (n: string, date: string, s: string, e: string) =>
        enterUtilityBill(c(), planted, userId, { vendor_id: gba, meter_id: meter, bill_number: n, bill_date: date, service_start: s, service_end: e, lines: [{ charge_type: 'energy', amount: '56.52', quantity: 347, unit: 'kWh', description: 'Current Service' }] });
      await bill('GBA example', '2024-12-10', '2024-11-09', '2024-12-10');
      await bill('GBA example, planted a month late', '2025-02-10', '2025-01-11', '2025-02-10');
    }, () => planted);
    // Planted: a customer's parts left on a closed job.
    await inBooks(async () => {
      const customer = (await addParty(c(), planted, 'customer', { name: 'Planted customer (a test action)' })).id;
      const parts = await addItem(c(), planted, { item_name: 'Customer parts (planted)', stock_unit: 'each', owner: 'customer', customer_id: customer });
      const loc = await addLocation(c(), planted, { location_name: 'Receiving' });
      const j = await addJob(c(), planted, { job_number: 'Planted job', customer_id: customer, opened_on: '2025-01-02' });
      await recordMove(c(), planted, userId, { kind: 'customer_in', move_date: '2025-01-02', item_id: parts, location_id: loc, quantity: 500, job_id: j });
      await recordMove(c(), planted, userId, { kind: 'customer_out', move_date: '2025-01-20', item_id: parts, location_id: loc, quantity: 300, job_id: j });
      await closeJob(c(), planted, userId, j, { date: '2025-01-31' });
    }, () => planted);
    const r = await inBooks(() => ledgerChecks(c(), planted, { from: '2024-01-01', to: '2025-12-31' }), () => planted);
    expect(r.findings.map((f) => f.check).sort()).toEqual(['customer_parts_on_closed_job', 'far_from_peers', 'missing_month']);
    expect(r.findings.find((f) => f.check === 'far_from_peers')!.what).toMatch(/^Bill WV0661 gas: \$60\.0702 per MMBtu/);
    expect(r.findings.find((f) => f.check === 'missing_month')!.refs).toMatchObject({ from: '2024-12-11', to: '2025-01-10' });
    for (const f of r.findings) expect([f.what, f.why, f.fix].every((s) => s.length > 0)).toBe(true);
  });
});

describe('exports, pinned and checked against their schemas', () => {
  // Ids differ from run to run (each run makes its own organisation): the pinned copy holds fixed ones.
  const steady = (doc: any) => {
    const d = JSON.parse(JSON.stringify(doc));
    if (typeof d.id === 'string') d.id = '00000000-0000-5000-8000-000000000000';
    if (typeof d.organization === 'string') d.organization = 'the test organisation';
    const ids = new Map<number, number>((Array.isArray(d.facilities) ? d.facilities : []).map((f: any, i: number) => [f.facility_id, i + 1]));
    if (Array.isArray(d.facilities)) d.facilities = d.facilities.map((f: any, i: number) => ({ ...f, facility_id: i + 1 }));
    for (const f of d.scope_2?.market_based?.by_facility ?? []) f.facility_id = ids.get(f.facility_id) ?? f.facility_id;
    return d;
  };
  const pinned = (name: string, doc: unknown) => {
    const text = `${JSON.stringify(steady(doc), null, 2)}\n`;
    const file = path.join(EXPORTS, name);
    if (process.env.UPDATE_EXPORT_FIXTURES === '1') writeFileSync(file, text);
    expect(text).toBe(readFileSync(file, 'utf8'));
  };

  it("WV0661's footprint in PACT's format: 76.575726 kg CO2e a unit", async () => {
    const pcf = (await inBooks(() =>
      pcfForJob(c(), orgId, {
        job_id: job, created_on: '2025-01-15', reference_period: { from: '2024-01-01', to: '2024-12-31' },
        company: { name: 'WV0661 (DOE ITAC assessment; the plant is not named)', ids: ['urn:pact:company:itac:WV0661'] },
        product: { name: 'Plating, one unit', description: "One of the plant's 5,200 units of FY2024 (ITAC does not say what a unit is)", ids: ['urn:pact:product:itac:WV0661:unit'] },
        declared: {
          unit: 'piece', per_job_unit: '1',
          mass_kg: '1', mass_source: 'not known: ITAC gives no mass; 1 kg stated as a test action so the export can be checked',
          fossil_carbon_kg: '0', fossil_carbon_source: 'not known: stated as 0 as a test action',
        },
        exempted: { percent: '0', description: "Nothing of the plant's measured energy is left out; the customer's parts are the customer's." },
      }),
    ))!;
    expect(pcf.pcf.pcfExcludingBiogenicUptake).toBe('76.575726');
    expect(pcf.pcf.secondaryEmissionFactorSources).toEqual([{ name: 'EPA eGRID', version: '2023' }, { name: 'EPA GHG Emission Factors Hub', version: '2025' }]);
    pinned('pact-wv0661.json', pcf);
  });

  it('its inventory as the GHG Protocol asks: scope 1 204.224484 t, scope 2 193.969293 t, gas by gas', async () => {
    const inv = await inBooks(() => ghgInventory(c(), orgId, { from: '2024-01-01', to: '2024-12-31', consolidation: 'operational control' }));
    expect([inv.scope_1.t_co2e, inv.scope_2.location_based.t_co2e]).toEqual(['204.224484', '193.969293']);
    // Natural gas: 3,845 MMBtu x 53.06 kg CO2, x 0.001 kg CH4, x 0.0001 kg N2O.
    expect(inv.scope_1.by_gas_t).toMatchObject({ CO2: '204.015700', CH4: '0.003845', N2O: '0.000385', HFCs: null });
    pinned('ghg-wv0661.json', inv);
  });

  it('the pinned exports are the files the schema check passed, byte for byte', () => {
    const v = JSON.parse(readFileSync(path.join(EXPORTS, 'validation.json'), 'utf8'));
    for (const name of ['pact-wv0661.json', 'ghg-wv0661.json']) {
      const r = v.results.find((x: any) => x.file === name);
      expect(r, name).toBeDefined();
      expect([r.valid, r.errors]).toEqual([true, []]);
      const sha = require('node:crypto').createHash('sha256').update(readFileSync(path.join(EXPORTS, name))).digest('hex');
      expect(sha).toBe(r.sha256);
    }
  });
});
