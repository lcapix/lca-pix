/**
 * F42. Utility bills, water, waste and manifests (V2 Phase 2g, migrate-206),
 * through the routes against the real database, on real records:
 *
 *   the Green Button Alliance's example bill, read from its UsageSummary:
 *     service from 2024-11-09 for 32 days, $68.27 in four charges by type,
 *     split $46.94 to November and $21.33 to December by service days; the
 *     same file twice is refused;
 *   WV0661's annual streams from the ITAC record as utility bills (BUILD_PLAN
 *     2g): $78,053.00 of electricity with energy, demand and fees on their
 *     own lines and accounts, and $23,097.00 of gas, to the cent.
 *
 * A manifest's rules (EPA Form 8700-22) are checked by what they refuse; no
 * manifest is made up (a real one is the design partner's to give).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { api, expectStatus } from '../support/api';
import { ROOT } from '../support/routes';
import { createUser, type TestUser } from '../support/users';
import { streamCents, WV0661 } from '../../fixtures/wv0661';

let u: TestUser;
const acc: Record<string, number> = {};
let facility: number;
let electric: number;
let gas: number;
let utility: number;
const post = (url: string, json: unknown) => api.post(url, { token: u.token, json });
const dollars = (c: number | null) => (Number(c) / 100).toFixed(2);
const greenButton = (billNumber: string) => {
  const fd = new FormData();
  fd.append('file', new File([readFileSync(path.join(ROOT, 'tests', 'fixtures', 'standards', 'green-button-usage-summary-example.xml'))], 'usage-summary.xml'));
  fd.append('vendor_id', String(utility));
  fd.append('meter_id', String(electric));
  fd.append('bill_number', billNumber);
  fd.append('bill_date', '2024-12-10');
  return api.post('/api/books/utility-bills/green-button', { token: u.token, form: fd });
};

beforeAll(async () => {
  u = await createUser('utility-flow', { company: 'Utility Flow Plating' });
  expectStatus(await api.post('/api/books', { token: u.token }), 200, 'set up');
  expectStatus(await post('/api/books/periods', { year: 2024 }), 200, 'year');
  for (const a of (await api.get('/api/books/accounts', { token: u.token })).json.accounts) acc[a.account_number] = a.account_id;
  facility = (await api.get('/api/books/facilities', { token: u.token })).json.facilities[0].facility_id;
  electric = expectStatus(await post('/api/books/meters', { facility_id: facility, service_kind: 'electricity', unit: 'kWh' }), 201, 'meter').json.meter.meter_id;
  gas = expectStatus(await post('/api/books/meters', { facility_id: facility, service_kind: 'naturalGas', unit: 'MMBtu' }), 201, 'gas meter').json.meter.meter_id;
  utility = expectStatus(await post('/api/books/vendors', { name: 'Imaginary Power & Light' }), 201, 'utility').json.vendor.id;
});

describe('F42 utility bills', () => {
  let billId: number;

  it('the Green Button example bill: its period, its charges by type, the consumption on the energy line', async () => {
    const res = await greenButton('Nov-Dec 2024');
    expect(res.status, res.text).toBe(201);
    expect(res.json.utility_bill).toMatchObject({ service_start: '2024-11-09', service_end: '2024-12-10', total: '68.27', currency: 'USD', meter: { service_kind: 'electricity' } });
    expect(res.json.utility_bill.charges).toEqual([
      { charge_type: 'energy', amount: '56.52', quantity: 347, unit: 'kWh' },
      { charge_type: 'fee', amount: '6.70', quantity: null, unit: null },
      { charge_type: 'tax', amount: '5.05', quantity: null, unit: null },
    ]);
    expect(res.json.read.service_days).toBe(32);
    billId = res.json.utility_bill.bill_id;
  });

  it('its cost by month, by service days, adds back to the bill', async () => {
    const res = await api.get(`/api/books/utility-bills/${billId}/split`, { token: u.token });
    expect(res.status, res.text).toBe(200);
    expect(res.json.months).toEqual([
      { month: '2024-11', days: 22, amount: '46.94' },
      { month: '2024-12', days: 10, amount: '21.33' },
    ]);
  });

  it('the same file again is refused, with the first bill shown', async () => {
    const again = await greenButton('a different number');
    expect(again.status).toBe(409);
    expect(again.json.duplicate_of).toMatchObject({ bill_id: billId, bill_date: '2024-12-10' });
  });

  it("WV0661's streams as utility bills: $78,053.00 of electricity on three lines and accounts, $23,097.00 of gas", async () => {
    const usage = (code: string) => WV0661.streams.find((s) => s.code === code)!.usage;
    const elec = await post('/api/books/utility-bills', {
      vendor_id: utility, meter_id: electric, bill_number: 'WV0661 FY2024 electricity', bill_date: '2024-12-31',
      memo: 'Annual totals from DOE ITAC WV0661; the record keeps no monthly bills or service dates',
      lines: [
        { charge_type: 'energy', amount: dollars(streamCents(WV0661, 'EC')), quantity: usage('EC'), unit: 'kWh' },
        { charge_type: 'demand', amount: dollars(streamCents(WV0661, 'ED')), quantity: usage('ED'), unit: 'kW-month' },
        { charge_type: 'fixed', amount: dollars(streamCents(WV0661, 'EF')) },
      ],
    });
    expect(elec.status, elec.text).toBe(201);
    expect(elec.json.utility_bill.total).toBe('78053.00');
    expect(elec.json.utility_bill.charges).toEqual([
      { charge_type: 'demand', amount: '21279.00', quantity: 1953, unit: 'kW-month' },
      { charge_type: 'energy', amount: '48194.00', quantity: 466871, unit: 'kWh' },
      { charge_type: 'fixed', amount: '8580.00', quantity: null, unit: null },
    ]);
    const gasBill = await post('/api/books/utility-bills', {
      vendor_id: utility, meter_id: gas, bill_number: 'WV0661 FY2024 gas', bill_date: '2024-12-31',
      lines: [{ charge_type: 'energy', amount: dollars(streamCents(WV0661, 'E2')), quantity: usage('E2'), unit: 'MMBtu' }],
    });
    expect(gasBill.status, gasBill.text).toBe(201);
    expect(gasBill.json.utility_bill.total).toBe('23097.00');
    // Each charge on its own account: energy 5200, demand 5210, fees 5220, gas 5300.
    const pnl = (await api.get('/api/books/reports/profit-and-loss?from=2024-12-31&to=2024-12-31', { token: u.token })).json.statements[0];
    const byAccount = Object.fromEntries(pnl.expense.flatMap((g: any) => g.accounts.map((a: any) => [a.account_number, a.amount])));
    expect(byAccount).toEqual({ '5200': '48194.00', '5210': '21279.00', '5220': '8580.00', '5300': '23097.00' });
  });

  it("a manifest's rules (EPA Form 8700-22) refuse what the form does not allow", async () => {
    const base = { facility_id: facility, shipped_on: '2024-12-10', lines: [{ description: 'probe', quantity: 1, unit: 'P', waste_codes: ['F006'] }] };
    const tracking = await post('/api/books/manifests', { ...base, tracking_number: 'F006' });
    expect(tracking.status).toBe(400);
    expect(tracking.json.error).toBe('tracking_number: nine digits and a three-letter suffix (40 CFR 262.21)');
    const unit = await post('/api/books/manifests', { ...base, tracking_number: 'F006', lines: [{ ...base.lines[0], unit: 'lb' }] });
    expect(unit.status).toBe(400);
    const codes = await post('/api/books/manifests', { ...base, lines: [{ ...base.lines[0], waste_codes: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }] });
    expect(codes.status).toBe(400);
    expect((await api.get('/api/books/manifests', { token: u.token })).json.manifests).toEqual([]);
  });
});
