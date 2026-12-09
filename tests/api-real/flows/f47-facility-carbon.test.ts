/**
 * F47. Facility carbon (V2 Phase 4), through the routes against the real
 * database: WV0661's real streams (DOE ITAC, FY2024) as utility bills at a
 * facility in eGRID's RFC West; an emission run posts scope 1 = 204,224.484
 * kg and scope 2 = 193,969.293 kg (EPA hub 2025, eGRID2023, IPCC AR6), the
 * demand charge carrying none; the inventory reads them by scope; a second
 * run posts nothing twice.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import Decimal from 'decimal.js';
import { api, expectStatus } from '../support/api';
import { createUser, type TestUser } from '../support/users';
import { parkedPost } from '../support/parked';
import { streamCents, WV0661 } from '../../fixtures/wv0661';

let u: TestUser;
const post = (url: string, json: unknown) => api.post(url, { token: u.token, json });
const get = (url: string) => api.get(url, { token: u.token });
const dollars = (c: number | null) => (Number(c) / 100).toFixed(2);
const usage = (code: string) => WV0661.streams.find((s) => s.code === code)!.usage!;

beforeAll(async () => {
  u = await createUser('carbon-flow', { company: 'Carbon Flow Plating' });
  await parkedPost(u.token, '/api/books');
  expectStatus(await post('/api/books/periods', { year: 2024 }), 200, 'year');
  const facility = (await get('/api/books/cost-centers')).json.cost_centers[0].facility_id;
  expectStatus(await api.put(`/api/books/facilities/${facility}`, { token: u.token, json: { region_code: 'RFCW' } }), 200, 'region');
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
});

describe('F47 facility carbon', () => {
  it('the published factors are there from set-up: RFC West at 911.3 lb CO2 per MWh, natural gas at 53.06 kg CO2 per MMBtu', async () => {
    const factors = expectStatus(await get('/api/books/ghg-factors'), 200, 'factors').json.factors;
    expect(factors.find((f: any) => f.activity === 'electricity' && f.region_code === 'RFCW').kg_co2e_per_unit).toBe('0.415466570524');
    expect(factors.find((f: any) => f.activity === 'naturalGas').kg_co2e_per_unit).toBe('53.114300000000');
  });

  it('an emission run: scope 1 204,224.484 kg, scope 2 193,969.293 kg; the inventory agrees; nothing posts twice', async () => {
    const run = expectStatus(await post('/api/books/emission-runs', { period_from: '2024-01-01', period_to: '2024-12-31' }), 201, 'run').json.run;
    expect(run.by_scope).toEqual({ '1': '204224.484', '2': '193969.293' });
    expect(run.uncounted).toEqual([]);
    const inv = expectStatus(await get('/api/books/facility-inventory?from=2024-01-01&to=2024-12-31'), 200, 'inventory').json.inventory;
    expect([inv.scope_1.kg_co2e, inv.scope_2_location_based.kg_co2e]).toEqual(['204224.484', '193969.293']);
    expect(expectStatus(await post('/api/books/emission-runs', { period_from: '2024-01-01', period_to: '2024-12-31' }), 201, 'again').json.run.posted).toEqual([]);
  });

  it("FB-1: the region changed on the Carbon screen re-posts the electricity at eGRID's RFC East, gas untouched; back at RFC West it is 193,969.293 kg again", async () => {
    const facility = (await get('/api/books/cost-centers')).json.cost_centers[0].facility_id;
    const rfce = (await get('/api/books/ghg-factors')).json.factors.find((f: any) => f.activity === 'electricity' && f.region_code === 'RFCE');
    const inventory = async () => expectStatus(await get('/api/books/facility-inventory?from=2024-01-01&to=2024-12-31'), 200, 'inventory').json.inventory;
    const east = expectStatus(await api.put(`/api/books/facilities/${facility}`, { token: u.token, json: { region_code: 'RFCE' } }), 200, 'RFCE').json;
    expect([east.facility.region_code, east.reposted, east.runs.length]).toEqual(['RFCE', 1, 1]);
    // 466,871 kWh at RFC East's factor, to the gram as the run rounds it.
    let inv = await inventory();
    expect([inv.scope_1.kg_co2e, inv.scope_2_location_based.kg_co2e]).toEqual(['204224.484', new Decimal(usage('EC')).times(rfce.kg_co2e_per_unit).toDecimalPlaces(3).toFixed(3)]);
    const west = expectStatus(await api.put(`/api/books/facilities/${facility}`, { token: u.token, json: { region_code: 'RFCW' } }), 200, 'RFCW').json;
    expect(west.reposted).toBe(1);
    inv = await inventory();
    expect([inv.scope_1.kg_co2e, inv.scope_2_location_based.kg_co2e]).toEqual(['204224.484', '193969.293']);
    // A name change re-posts nothing.
    expect(expectStatus(await api.put(`/api/books/facilities/${facility}`, { token: u.token, json: { facility_name: 'WV0661 plant' } }), 200, 'name').json.reposted).toBe(0);
  });
});
