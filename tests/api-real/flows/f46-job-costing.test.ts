/**
 * F46. Job costing (V2 Phase 3f), through the routes against the real
 * database, on WV0661's real record (DOE ITAC, FY2024): its utility streams
 * allocated by the record's own bounds; its 2,080 production hours charged to
 * one job at production's activity rate; its $2,000,000 of sales as the
 * job's revenue (ITAC's annual total, one entry). The Phase 3 gate's
 * identity: ledger = job costs + unused capacity + overhead, $0.00 apart.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api, expectStatus } from '../support/api';
import { createUser, type TestUser } from '../support/users';
import { streamCents, WV0661 } from '../../fixtures/wv0661';

let u: TestUser;
const acc: Record<string, number> = {};
let gen: number;
let prod: number;
let runId: number;
let job: number;
const post = (url: string, json: unknown) => api.post(url, { token: u.token, json });
const get = (url: string) => api.get(url, { token: u.token });
const dollars = (c: number | null) => (Number(c) / 100).toFixed(2);
const usage = (code: string) => WV0661.streams.find((s) => s.code === code)!.usage!;
const ITAC = 'DOE ITAC WV0661';

beforeAll(async () => {
  u = await createUser('job-costing-flow', { company: 'Job Costing Flow Plating' });
  expectStatus(await api.post('/api/books', { token: u.token }), 200, 'set up');
  expectStatus(await post('/api/books/periods', { year: 2024 }), 200, 'year');
  for (const a of (await get('/api/books/accounts')).json.accounts) acc[a.account_number] = a.account_id;
  const centres = (await get('/api/books/cost-centers')).json.cost_centers;
  gen = centres[0].cost_center_id;
  const facility = centres[0].facility_id;
  prod = expectStatus(await post('/api/books/cost-centers', { facility_id: facility, code: 'PROD', center_name: 'Production' }), 201, 'centre').json.cost_center.cost_center_id;
  const utility = expectStatus(await post('/api/books/vendors', { name: 'Electric and gas utility (ITAC does not name it)' }), 201, 'vendor').json.vendor.id;
  const meter = async (service_kind: string, unit: string) => expectStatus(await post('/api/books/meters', { facility_id: facility, service_kind, unit }), 201, 'meter').json.meter.meter_id;
  expectStatus(await post('/api/books/utility-bills', {
    vendor_id: utility, meter_id: await meter('electricity', 'kWh'), bill_number: 'WV0661 electricity', bill_date: '2024-12-31',
    lines: [
      { charge_type: 'energy', amount: dollars(streamCents(WV0661, 'EC')), quantity: usage('EC'), unit: 'kWh' },
      { charge_type: 'demand', amount: dollars(streamCents(WV0661, 'ED')), quantity: usage('ED'), unit: 'kW-month' },
      { charge_type: 'fixed', amount: dollars(streamCents(WV0661, 'EF')) },
    ],
  }), 201, 'electricity');
  expectStatus(await post('/api/books/utility-bills', {
    vendor_id: utility, meter_id: await meter('naturalGas', 'MMBtu'), bill_number: 'WV0661 gas', bill_date: '2024-12-31',
    lines: [{ charge_type: 'energy', amount: dollars(streamCents(WV0661, 'E2')), quantity: usage('E2'), unit: 'MMBtu' }],
  }), 201, 'gas');
  const productionKwh = (usage('ED') / 12) * WV0661.plant.productionHours.value!;
  expectStatus(await post('/api/books/allocation-rules', {
    basis: 'cost', run_order: 1, rule_name: 'Energy by kWh', from_center_id: gen, account_ids: [acc['5200']], key_kind: 'kWh',
    key_source: `${ITAC}: production at most (kW-months / 12) x production hours; the rest is base load`,
    shares: [{ to_center_id: prod, key_quantity: productionKwh }, { to_center_id: gen, key_quantity: usage('EC') - productionKwh }],
  }), 201, 'energy rule');
  expectStatus(await post('/api/books/allocation-rules', {
    basis: 'cost', run_order: 2, rule_name: 'Demand by the peak', from_center_id: gen, account_ids: [acc['5210']], key_kind: 'peak_share',
    key_source: 'The one production centre sets the monthly peak', shares: [{ to_center_id: prod, key_quantity: 1 }],
  }), 201, 'demand rule');
  expectStatus(await post('/api/books/capacity', {
    cost_center_id: prod, driver: 'h', valid_from: '2024-01-01', valid_to: '2024-12-31', practical_capacity: WV0661.plant.productionHours.value, per_months: 12, source: `${ITAC}: annual production hours`,
  }), 201, 'capacity');
  runId = expectStatus(await post('/api/books/allocation-runs', { period_from: '2024-01-01', period_to: '2024-12-31' }), 201, 'run').json.run.run_id;
  job = expectStatus(await post('/api/books/jobs', {
    job_number: 'WV0661 FY2024', description: `${ITAC}: the year's production`, opened_on: '2024-01-01', quantity: WV0661.plant.productionLevel.value, unit: 'units',
  }), 201, 'job').json.job.job_id;
});

describe('F46 job costing', () => {
  it("WV0661's hours charged at production's rate; ledger $101,150.00 = jobs $56,223.63 + unused $0.00 + overhead $44,926.37", async () => {
    expectStatus(await post('/api/books/job-hours', { job_id: job, cost_center_id: prod, work_date: '2024-12-31', quantity: WV0661.plant.productionHours.value, source: `${ITAC}: annual production hours` }), 201, 'hours');
    const charge = expectStatus(await post('/api/books/job-charges', { run_id: runId }), 201, 'charge').json.charge;
    expect(charge.charged.map((c: any) => c.charged)).toEqual(['56223.63']);
    const r = expectStatus(await get(`/api/books/cost-reconciliation?run_id=${runId}`), 200, 'reconciliation').json;
    expect(r.by_currency.map(({ centres: _c, ...x }: any) => x)).toEqual([
      { currency: 'USD', ledger: '101150.00', jobs: '56223.63', unused_capacity: '0.00', overhead: '44926.37', difference: '0.00' },
    ]);
  });

  it("the job's sales and margin; closed, its cost stands and the identity holds", async () => {
    expectStatus(await post('/api/books/entries', {
      posting_date: '2024-12-31', memo: `${ITAC}: FY2024 sales, the year's total`,
      lines: [{ account_id: acc['1100'], debit: '2000000.00' }, { account_id: acc['4000'], job_id: job, credit: '2000000.00' }],
    }), 201, 'sales');
    const closed = expectStatus(await post(`/api/books/jobs/${job}/close`, { date: '2024-12-31' }), 200, 'close').json.job;
    expect(closed).toMatchObject({ status: 'closed', margin_final: true });
    expect(closed.totals).toEqual([{ currency: 'USD', cost: '56223.63', revenue: '2000000.00', margin: '1943776.37', kg_co2e: '0.000', work_in_process: '0.00', margin_basis: 'energy_only', coverage_from: '2024-01-01', coverage_to: '2024-12-31' }]);
    expect((await get(`/api/books/cost-reconciliation?run_id=${runId}`)).json.by_currency[0].difference).toBe('0.00');
    const margins = expectStatus(await get('/api/books/margins'), 200, 'margins').json.customers;
    expect(margins).toEqual([{ customer_id: null, customer_name: 'No customer named', jobs: 1, open_jobs: 0, by_currency: [{ currency: 'USD', revenue: '2000000.00', cost: '56223.63', margin: '1943776.37', revenue_on_no_job: '0.00', margin_basis: 'energy_only', coverage_from: '2024-01-01', coverage_to: '2024-12-31' }] }]);
    const pnl = expectStatus(await get('/api/books/reports/profit-and-loss?from=2024-01-01&to=2024-12-31'), 200, 'pnl').json.statements.find((s: { currency: string }) => s.currency === 'USD');
    expect(pnl).toMatchObject({ margin_basis: 'energy_only', coverage_from: '2024-01-01', coverage_to: '2024-12-31' });
  });

  it("the should-cost sheet: WV0661's energy per unit at EIA's US industrial averages, $11.47208649, against $10.81223654 charged to the job per unit", async () => {
    const per = (v: number) => (v / WV0661.plant.productionLevel.value!).toFixed(8);
    const sheet = expectStatus(await post('/api/books/should-cost', {
      name: 'WV0661 energy per unit', unit: '1 unit', as_of: '2024-12-31', job_id: job,
      lines: [
        { section: 'energy', name: 'Electricity', quantity: per(usage('EC')), unit: 'kWh', price_from: { kind: 'market', what: 'electricity' } },
        { section: 'energy', name: 'Natural gas', quantity: per(usage('E2')), unit: 'MMBtu', price_from: { kind: 'market', what: 'natural_gas' } },
      ],
    }), 201, 'sheet').json.sheet;
    expect(sheet.cost).toBe('11.47208649');
    expect(sheet.actual[0]).toMatchObject({ per_unit: '10.81223654', margin_final: true });
    expect((await get(`/api/books/should-cost/${sheet.sheet_id}`)).json.sheet.cost).toBe('11.47208649');
  });
});
