/**
 * F50. Outputs and checks (V2 Phase 7), through the routes against the real
 * database, on WV0661's real record (DOE ITAC, FY2024, NAICS 332813): its
 * non-kWh share beside the coating and plating plants' median; a clean year
 * of checks; its inventory as the GHG Protocol asks; a should-cost sheet as
 * CSV (RFC 4180).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api, expectStatus } from '../support/api';
import { createUser, type TestUser } from '../support/users';
import { streamCents, WV0661 } from '../../fixtures/wv0661';

let u: TestUser;
let facility: number;
const post = (url: string, json: unknown) => api.post(url, { token: u.token, json });
const get = (url: string) => api.get(url, { token: u.token });
const dollars = (c: number | null) => (Number(c) / 100).toFixed(2);
const usage = (code: string) => WV0661.streams.find((s) => s.code === code)!.usage!;

beforeAll(async () => {
  u = await createUser('outputs-flow', { company: 'Outputs Flow Plating' });
  expectStatus(await api.post('/api/books', { token: u.token }), 200, 'set up');
  expectStatus(await post('/api/books/periods', { year: 2024 }), 200, 'year');
  facility = (await get('/api/books/cost-centers')).json.cost_centers[0].facility_id;
  expectStatus(await api.put(`/api/books/facilities/${facility}`, { token: u.token, json: { region_code: 'RFCW', naics_code: '332813' } }), 200, 'facility');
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
  expectStatus(await post('/api/books/emission-runs', { period_from: '2024-01-01', period_to: '2024-12-31' }), 201, 'emissions');
});

describe('F50 outputs and checks', () => {
  it("WV0661's 38% beside the plating plants' 35% median; a clean year raises nothing", async () => {
    const b = expectStatus(await get(`/api/books/benchmarks?facility_id=${facility}&from=2024-01-01&to=2024-12-31`), 200, 'benchmark').json.benchmark;
    const share = b.metrics.find((m: any) => m.metric === 'non_kwh_share');
    expect([Number(share.value).toFixed(2), share.beside.find((x: any) => x.group === 'NAICS 3328').median]).toEqual(['0.38', 0.349837]);
    expect(expectStatus(await get('/api/books/checks?from=2024-01-01&to=2024-12-31'), 200, 'checks').json.checks.findings).toEqual([]);
  });

  it('the inventory as the GHG Protocol asks, and a should-cost sheet as CSV', async () => {
    const inv = expectStatus(await get('/api/books/exports/facility-inventory?from=2024-01-01&to=2024-12-31'), 200, 'inventory').json;
    // Market-based since pilot step 4: WV0661's 466,871 kWh at Green-e's RFCW residual mix (917.7836884 lb CO2/MWh).
    expect([inv.scope_1.t_co2e, inv.scope_2.location_based.t_co2e, inv.scope_2.market_based.t_co2e]).toEqual(['204.224484', '193.969293', '194.358247']);
    const sheet = expectStatus(await post('/api/books/should-cost', {
      name: 'WV0661 energy per unit', unit: '1 unit', as_of: '2024-12-31',
      lines: [{ section: 'energy', name: 'Electricity, US industrial average', quantity: (usage('EC') / WV0661.plant.productionLevel.value!).toFixed(8), unit: 'kWh', price_from: { kind: 'market', what: 'electricity' } }],
    }), 201, 'sheet').json.sheet;
    const csv = await api.get(`/api/books/should-cost/${sheet.sheet_id}/csv`, { token: u.token });
    expect(csv.status).toBe(200);
    expect(csv.text.split('\r\n')[0]).toBe('section,line,quantity,unit,price,amount,kg_co2e,source');
    // Fields with a comma are quoted (RFC 4180): the line's name and EIA's source.
    expect(csv.text).toMatch(/^energy,"Electricity, US industrial average",89\.78288462,kWh,0\.0862,7\.73928465,,"EIA Electric Power Monthly, Table 5\.3/m);
  });
});
