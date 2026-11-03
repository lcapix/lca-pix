/**
 * F49. Forecast and decisions (V2 Phase 6), through the routes against the
 * real database, on WV0661's real record (DOE ITAC, FY2024): the next twelve
 * months after 2024-12-31 project $101,150.00 and 398,193.777 kg, each figure
 * a projection; recommendation 1 as a scenario moves energy by $4,127.87 and
 * demand by $2,484.18 (ITAC: $4,127 and $2,485); its NPV at 5% over 10 years
 * is $35,087.11; the plant's $16,677 is best spent for $8,529.00 a year.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api, expectStatus } from '../support/api';
import { createUser, type TestUser } from '../support/users';
import { streamCents, WV0661 } from '../../fixtures/wv0661';

let u: TestUser;
const post = (url: string, json: unknown) => api.post(url, { token: u.token, json });
const get = (url: string) => api.get(url, { token: u.token });
const dollars = (c: number | null) => (Number(c) / 100).toFixed(2);
const usage = (code: string) => WV0661.streams.find((s) => s.code === code)!.usage!;
const byRef: Record<string, number> = {};
const year = (f: any, n: string) => f.rows.find((r: any) => r.account_number === n).year.cost;

beforeAll(async () => {
  u = await createUser('forecast-flow', { company: 'Forecast Flow Plating' });
  expectStatus(await api.post('/api/books', { token: u.token }), 200, 'set up');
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
  for (const l of expectStatus(await post('/api/books/initiatives/itac', { assessment: 'WV0661', recommendations: WV0661.recommendations }), 201, 'itac').json.loaded) byRef[l.itac_ref] = l.initiative_id;
});

describe('F49 forecast and decisions', () => {
  it('the next twelve months: $101,150.00 and 398,193.777 kg, every figure a projection', async () => {
    const f = expectStatus(await get('/api/books/forecast?as_of=2024-12-31'), 200, 'forecast').json.forecast;
    expect(f.totals.year).toEqual({ cost: '101150.00', kg_co2e: '398193.777' });
    expect(new Set(f.rows.map((r: any) => r.label))).toEqual(new Set(['projection']));
  });

  it('recommendation 1 as a scenario moves both bill parts', async () => {
    const s = expectStatus(await post('/api/books/scenarios/from-initiative', { initiative_id: byRef.WV066101 }), 201, 'scenario').json.scenario;
    const base = (await get('/api/books/forecast?as_of=2024-12-31')).json.forecast;
    const moved = (await get(`/api/books/forecast?as_of=2024-12-31&scenario_id=${s.scenario_id}`)).json.forecast;
    expect([(Number(year(base, '5200')) - Number(year(moved, '5200'))).toFixed(2), (Number(year(base, '5210')) - Number(year(moved, '5210'))).toFixed(2)]).toEqual(['4127.87', '2484.18']);
  });

  it("its economics, and the plant's $16,677 spent best", async () => {
    const e = expectStatus(await get(`/api/books/initiatives/${byRef.WV066101}/economics?rate=0.05&years=10&as_of=2024-12-31`), 200, 'economics').json.economics;
    expect([e.npv, e.cost_per_tonne_avoided]).toEqual(['35087.11', '-273.51']);
    // The screen's own read carries the client's cache buster (lib/api-client.ts) and gets the same answer.
    const fromScreen = expectStatus(await get(`/api/books/initiatives/${byRef.WV066101}/economics?rate=0.05&years=10&as_of=2024-12-31&_t=1793700000000`), 200, 'economics, _t').json.economics;
    expect(fromScreen.npv).toBe(e.npv);
    const choice = expectStatus(await post('/api/books/initiatives/choose', { budget: '16677.00', initiative_ids: Object.values(byRef) }), 200, 'choose').json.choice;
    expect([choice.value, choice.cost]).toEqual(['8529.00', '15384.00']);
  });
});
