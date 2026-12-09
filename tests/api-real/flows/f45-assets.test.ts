/**
 * F45. Fixed assets (V2 Phase 3e), through the routes against the real
 * database, on IRS Publication 946's figures: below the $2,500 de minimis
 * threshold refused; $5,100 over 17 years posted at $25.00 a month, the
 * register equal to the ledger; the office furniture's MACRS deductions
 * ($1,429 ... $446) beside its management book; disposal clearing both
 * accounts. The $5,100 enters as an opening balance.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api, expectStatus } from '../support/api';
import { createUser, type TestUser } from '../support/users';
import { parkedGet, parkedPost } from '../support/parked';

let u: TestUser;
const acc: Record<string, number> = {};
const post = (url: string, json: unknown) => api.post(url, { token: u.token, json });
const get = (url: string) => api.get(url, { token: u.token });

beforeAll(async () => {
  u = await createUser('assets-flow', { company: 'Assets Flow Plating' });
  await parkedPost(u.token, '/api/books');
  for (const year of [2024, 2025]) expectStatus(await post('/api/books/periods', { year }), 200, `year ${year}`);
  for (const a of (await get('/api/books/accounts')).json.accounts) acc[a.account_number] = a.account_id;
});

describe('F45 assets', () => {
  it('the threshold: $2,500.00 by default; below it is refused', async () => {
    expect((await get('/api/books/settings')).json.settings.capitalization_threshold).toBe('2500.00');
    const low = await post('/api/books/assets', { asset_name: 'Below threshold', acquired_on: '2024-01-01', cost: '2499.99', method: 'straight_line', life_months: 12 });
    expect(low.status).toBe(400);
    expect(low.json.error).toMatch(/expense it/);
  });

  it("Pub 946's $5,100 over 17 years: $300 in 2024 at $25.00 a month; the register equals the ledger; disposed of, both accounts clear", async () => {
    const asset = expectStatus(await post('/api/books/assets', { asset_name: 'Pub 946: $5,100 over 17 years', acquired_on: '2024-01-01', cost: '5100.00', method: 'straight_line', life_months: 204 }), 201, 'asset').json.asset;
    expectStatus(await post('/api/books/entries', { posting_date: '2024-01-01', is_opening: true, memo: 'Opening balance: the asset', lines: [{ account_id: acc['1500'], debit: '5100.00' }, { account_id: acc['3000'], credit: '5100.00' }] }), 201, 'opening');
    const run = expectStatus(await post('/api/books/depreciation-runs', { through: '2024-12-31' }), 201, 'run').json.run;
    expect(run.entries.map((e: any) => e.total)).toEqual(Array(12).fill('25.00'));
    expect(expectStatus(await post('/api/books/depreciation-runs', { through: '2024-12-31' }), 201, 'again').json.run.entries).toEqual([]);
    const list = expectStatus(await get('/api/books/assets?as_of=2024-12-31'), 200, 'list').json;
    expect(list.reconciliation.map((r: any) => r.difference)).toEqual(['0.00', '0.00']);
    const out = expectStatus(await post(`/api/books/assets/${asset.asset_id}/dispose`, { disposed_on: '2024-12-31', proceeds: '0.00' }), 201, 'dispose').json.disposal;
    expect(out).toMatchObject({ accumulated: '300.00', loss: '4800.00' });
    const tb = (await parkedGet(u.token, '/api/books/trial-balance')).rows; // R6.1: the trial balance route is on v2-parked
    const bal = (n: string) => tb.find((r: any) => r.account_number === n);
    expect([bal('1500')?.balance ?? '0.00', bal('1510')?.balance ?? '0.00']).toEqual(['0.00', '0.00']);
  });

  it("the furniture's tax book: Pub 946's eight MACRS deductions; its management book from August 11", async () => {
    const d = expectStatus(await post('/api/books/assets', { asset_name: 'Office furniture (Pub 946)', acquired_on: '2025-08-11', cost: '10000.00', method: 'straight_line', life_months: 84, macrs_class: '7-year' }), 201, 'furniture').json;
    expect(d.tax.schedule.map((r: any) => r.amount)).toEqual(['1429.00', '2449.00', '1749.00', '1249.00', '893.00', '892.00', '893.00', '446.00']);
    expect(d.management[0]).toMatchObject({ period_start: '2025-08-01', amount: '80.65' });
    const again = expectStatus(await get(`/api/books/assets/${d.asset.asset_id}`), 200, 'detail').json;
    expect(again.tax.mid_quarter_applies).toBe(false);
  });
});
