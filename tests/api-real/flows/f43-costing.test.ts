/**
 * F43. Costing (V2 Phase 3a to 3c), through the routes against the real
 * database: a labour rate card from BLS (OEWS wage, ECEC burden) whose
 * versions never overlap; WV0661's real streams as utility bills, allocated
 * to a production centre by the record's own bounds and reconciled to the
 * ledger to the cent, with production's activity rate per production hour.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api, expectStatus } from '../support/api';
import { createUser, type TestUser } from '../support/users';
import { parkedPost } from '../support/parked';
import { streamCents, WV0661 } from '../../fixtures/wv0661';

let u: TestUser;
const acc: Record<string, number> = {};
let gen: number;
let prod: number;
const post = (url: string, json: unknown) => api.post(url, { token: u.token, json });
const dollars = (c: number | null) => (Number(c) / 100).toFixed(2);
const usage = (code: string) => WV0661.streams.find((s) => s.code === code)!.usage!;

beforeAll(async () => {
  u = await createUser('costing-flow', { company: 'Costing Flow Plating' });
  await parkedPost(u.token, '/api/books');
  expectStatus(await post('/api/books/periods', { year: 2024 }), 200, 'year');
  for (const a of (await api.get('/api/books/accounts', { token: u.token })).json.accounts) acc[a.account_number] = a.account_id;
  const centres = (await api.get('/api/books/cost-centers', { token: u.token })).json.cost_centers;
  gen = centres[0].cost_center_id;
  const facility = centres[0].facility_id;
  prod = expectStatus(await post('/api/books/cost-centers', { facility_id: facility, code: 'PROD', center_name: 'Production' }), 201, 'centre').json.cost_center.cost_center_id;
  const utility = expectStatus(await post('/api/books/vendors', { name: 'Electric and gas utility (ITAC does not name it)' }), 201, 'vendor').json.vendor.id;
  const meter = async (service_kind: string, unit: string) => expectStatus(await post('/api/books/meters', { facility_id: facility, service_kind, unit }), 201, 'meter').json.meter.meter_id;
  const electric = await meter('electricity', 'kWh');
  const gas = await meter('naturalGas', 'MMBtu');
  expectStatus(await post('/api/books/utility-bills', {
    vendor_id: utility, meter_id: electric, bill_number: 'WV0661 electricity', bill_date: '2024-12-31',
    lines: [
      { charge_type: 'energy', amount: dollars(streamCents(WV0661, 'EC')), quantity: usage('EC'), unit: 'kWh' },
      { charge_type: 'demand', amount: dollars(streamCents(WV0661, 'ED')), quantity: usage('ED'), unit: 'kW-month' },
      { charge_type: 'fixed', amount: dollars(streamCents(WV0661, 'EF')) },
    ],
  }), 201, 'electricity');
  expectStatus(await post('/api/books/utility-bills', {
    vendor_id: utility, meter_id: gas, bill_number: 'WV0661 gas', bill_date: '2024-12-31',
    lines: [{ charge_type: 'energy', amount: dollars(streamCents(WV0661, 'E2')), quantity: usage('E2'), unit: 'MMBtu' }],
  }), 201, 'gas');
});

describe('F43 costing', () => {
  // R6.1 (doc 15): the rate-card routes are on branch v2-parked with their own test; the cards' library keeps its tests
  // (tests/lib/costing/rate-cards.test.ts, tests/db/costing.test.ts). The rules and capacity below are set-up for the
  // allocation run, which stays, and are made as their parked routes made them (support/parked.ts).
  it("WV0661's streams allocate by the record's own keys and reconcile to $0.00", async () => {
    const productionKwh = (usage('ED') / 12) * WV0661.plant.productionHours.value!;
    await parkedPost(u.token, '/api/books/allocation-rules', {
      basis: 'cost', run_order: 1, rule_name: 'Energy by kWh', from_center_id: gen, account_ids: [acc['5200']], key_kind: 'kWh',
      key_source: 'DOE ITAC WV0661: production at most (kW-months / 12) x production hours; the rest is base load',
      shares: [{ to_center_id: prod, key_quantity: productionKwh }, { to_center_id: gen, key_quantity: usage('EC') - productionKwh }],
    });
    await parkedPost(u.token, '/api/books/allocation-rules', {
      basis: 'cost', run_order: 2, rule_name: 'Demand by the peak', from_center_id: gen, account_ids: [acc['5210']], key_kind: 'peak_share',
      key_source: 'The one production centre sets the monthly peak', shares: [{ to_center_id: prod, key_quantity: 1 }],
    });
    await parkedPost(u.token, '/api/books/capacity', {
      cost_center_id: prod, driver: 'h', valid_from: '2024-01-01', valid_to: '2024-12-31', practical_capacity: WV0661.plant.productionHours.value, per_months: 12,
      source: 'DOE ITAC WV0661: annual production hours',
    });
    const run = await post('/api/books/allocation-runs', { period_from: '2024-01-01', period_to: '2024-12-31' });
    expect(run.status, run.text).toBe(201);
    expect(run.json.run.reconciled).toBe(true);
    expect(run.json.run.reconciliation).toEqual([{ currency: 'USD', ledger: '101150.00', allocated: '101150.00', difference: '0.00' }]);
    const prodTotal = run.json.run.lines.filter((l: any) => l.cost_center_id === prod).reduce((t: number, l: any) => t + Math.round(Number(l.amount) * 100), 0);
    expect(prodTotal).toBe(5622363); // $34,944.63 of energy + $21,279.00 of demand
    expect(run.json.run.activity_rates[0]).toMatchObject({ cost_center_id: prod, driver: 'h', rate: '27.03059135', used_cost: '0.00', unused_cost: '56223.63' });
    expect((await api.get('/api/books/allocation-runs', { token: u.token })).json.runs[0]).toMatchObject({ run_id: run.json.run.run_id, reconciled: true });
  });
});
