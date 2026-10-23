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
  expectStatus(await api.post('/api/books', { token: u.token }), 200, 'set up');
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
  it('a labour card from BLS: wage and burden; a version that overlaps one in force is refused', async () => {
    const card = await post('/api/books/rate-cards', {
      card_kind: 'labor', card_name: 'Welders', occupation_code: '51-4121',
      version: { valid_from: '2025-05-01', valid_to: '2026-05-31', source: 'BLS OEWS May 2025 (51-4121); burden from BLS ECEC June 2026, manufacturing', parts: [{ part_kind: 'wage', price: '27.29', per_unit: 'h' }, { part_kind: 'burden', price: '0.496', per_unit: 'fraction' }] },
    });
    expect(card.status, card.text).toBe(201);
    expect(card.json.rate_card.versions[0].parts).toEqual([
      { part_kind: 'wage', band: null, price: '27.29000000', per_unit: 'h', note: null },
      { part_kind: 'burden', band: null, price: '0.49600000', per_unit: 'fraction', note: null },
    ]);
    const overlap = await post(`/api/books/rate-cards/${card.json.rate_card.rate_card_id}/versions`, { valid_from: '2026-01-01', source: 'probe', parts: [{ part_kind: 'wage', price: '1', per_unit: 'h' }] });
    expect(overlap.status).toBe(409);
    expect(overlap.json.error).toMatch(/already has a version in force/);
  });

  it("WV0661's streams allocate by the record's own keys and reconcile to $0.00", async () => {
    const productionKwh = (usage('ED') / 12) * WV0661.plant.productionHours.value!;
    expectStatus(await post('/api/books/allocation-rules', {
      basis: 'cost', run_order: 1, rule_name: 'Energy by kWh', from_center_id: gen, account_ids: [acc['5200']], key_kind: 'kWh',
      key_source: 'DOE ITAC WV0661: production at most (kW-months / 12) x production hours; the rest is base load',
      shares: [{ to_center_id: prod, key_quantity: productionKwh }, { to_center_id: gen, key_quantity: usage('EC') - productionKwh }],
    }), 201, 'energy rule');
    expectStatus(await post('/api/books/allocation-rules', {
      basis: 'cost', run_order: 2, rule_name: 'Demand by the peak', from_center_id: gen, account_ids: [acc['5210']], key_kind: 'peak_share',
      key_source: 'The one production centre sets the monthly peak', shares: [{ to_center_id: prod, key_quantity: 1 }],
    }), 201, 'demand rule');
    expectStatus(await post('/api/books/capacity', {
      cost_center_id: prod, driver: 'h', valid_from: '2024-01-01', valid_to: '2024-12-31', practical_capacity: WV0661.plant.productionHours.value, per_months: 12,
      source: 'DOE ITAC WV0661: annual production hours',
    }), 201, 'capacity');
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
