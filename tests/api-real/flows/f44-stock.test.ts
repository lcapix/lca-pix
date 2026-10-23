/**
 * F44. Stock and jobs (V2 Phase 3d), through the routes against the real
 * database: Odoo's published AVCO example (receive 8 for $10/unit and 4 for
 * $16/unit, deliver 10, receive 2 for $6/unit) received, issued to a job and
 * posted; stock on hand at $9 a unit, equal to the inventory account; a
 * back-dated receipt revaluing a later issue; an issue past what is on hand
 * refused until the books allow stock below zero. The example's moves are
 * dated a day apart in March 2024 (it gives no dates).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api, expectStatus } from '../support/api';
import { createUser, type TestUser } from '../support/users';

let u: TestUser;
const acc: Record<string, number> = {};
let location: number;
let job: number;
const post = (url: string, json: unknown) => api.post(url, { token: u.token, json });
const get = (url: string) => api.get(url, { token: u.token });

beforeAll(async () => {
  u = await createUser('stock-flow', { company: 'Stock Flow Plating' });
  expectStatus(await api.post('/api/books', { token: u.token }), 200, 'set up');
  expectStatus(await post('/api/books/periods', { year: 2024 }), 200, 'year');
  for (const a of (await get('/api/books/accounts')).json.accounts) acc[a.account_number] = a.account_id;
  location = expectStatus(await post('/api/books/stock-locations', { location_name: 'Stores' }), 201, 'location').json.locations[0].location_id;
  job = expectStatus(await post('/api/books/jobs', { job_number: 'J-1', opened_on: '2024-03-01' }), 201, 'job').json.job.job_id;
});

describe('F44 stock', () => {
  it('set-up points stock at the starting chart: goods received not billed 2110, adjustments 5010, work in process 1210; below zero off', async () => {
    const s = expectStatus(await get('/api/books/stock-settings'), 200, 'settings').json.settings;
    expect(s).toMatchObject({ allow_negative_stock: false, grni_account_id: acc['2110'], stock_adjustment_account_id: acc['5010'], wip_account_id: acc['1210'] });
  });

  it("Odoo's AVCO example through the routes: $36 for 4 on hand, $9 each, the inventory account agreeing; the job carries $120", async () => {
    const item = expectStatus(await post('/api/books/stock-items', { item_name: 'Odoo AVCO example product', stock_unit: 'each' }), 201, 'item').json.item.item_id;
    const receipt = (date: string, quantity: number, amount: string) => post('/api/books/stock-receipts', { move_date: date, location_id: location, lines: [{ item_id: item, quantity, amount }] });
    expectStatus(await receipt('2024-03-01', 8, '80.00'), 201, 'receipt 1');
    expectStatus(await receipt('2024-03-02', 4, '64.00'), 201, 'receipt 2');
    expectStatus(await post('/api/books/stock-moves', { kind: 'issue', move_date: '2024-03-03', item_id: item, location_id: location, quantity: 10, job_id: job }), 201, 'deliver 10');
    expectStatus(await receipt('2024-03-04', 2, '12.00'), 201, 'receipt 3');

    const moves = expectStatus(await get(`/api/books/stock-moves?item_id=${item}`), 200, 'moves').json.moves;
    expect(moves.map((m: any) => [m.kind, m.value, m.after.value, m.after.average_cost])).toEqual([
      ['receipt', '80.00', '80.00', '10.00000000'],
      ['receipt', '64.00', '144.00', '12.00000000'],
      ['issue', '-120.00', '24.00', '12.00000000'],
      ['receipt', '12.00', '36.00', '9.00000000'],
    ]);
    // Received with no carbon behind it: uncounted on every move, never zero.
    expect(moves[3].after.uncounted_quantity).toBe('4.000000');
    const hand = expectStatus(await get('/api/books/stock-on-hand?as_of=2024-03-31'), 200, 'on hand').json;
    expect(hand.reconciliation).toEqual([{ account_id: acc['1200'], stock_value: '36.00', ledger_balance: '36.00', difference: '0.00' }]);
    const jobs = expectStatus(await get('/api/books/jobs'), 200, 'jobs').json.jobs;
    expect(jobs.find((j: any) => j.job_id === job)).toMatchObject({ work_in_process: [{ currency: 'USD', cost: '120.00', kg_co2e: null }], carbon_uncounted: true });
  });

  it('a back-dated receipt revalues the later issue; an issue past what is on hand is refused until the books allow it', async () => {
    const item = expectStatus(await post('/api/books/stock-items', { item_name: 'Back-dated probe', stock_unit: 'each' }), 201, 'item').json.item.item_id;
    expectStatus(await post('/api/books/stock-receipts', { move_date: '2024-04-01', location_id: location, lines: [{ item_id: item, quantity: 8, amount: '80.00' }] }), 201, 'receipt');
    expectStatus(await post('/api/books/stock-moves', { kind: 'issue', move_date: '2024-04-03', item_id: item, location_id: location, quantity: 6, job_id: job }), 201, 'issue');
    expectStatus(await post('/api/books/stock-receipts', { move_date: '2024-04-02', location_id: location, lines: [{ item_id: item, quantity: 4, amount: '64.00' }] }), 201, 'back-dated');
    const moves = expectStatus(await get(`/api/books/stock-moves?item_id=${item}`), 200, 'moves').json.moves;
    expect(moves.map((m: any) => m.value)).toEqual(['80.00', '64.00', '-72.00']);

    const short = await post('/api/books/stock-moves', { kind: 'issue', move_date: '2024-04-04', item_id: item, location_id: location, quantity: 7, job_id: job });
    expect(short.status).toBe(400);
    expect(short.json.error).toMatch(/short by 1\.000000/);
    expectStatus(await api.put('/api/books/stock-settings', { token: u.token, json: { allow_negative_stock: true } }), 200, 'allow');
    const below = expectStatus(await post('/api/books/stock-moves', { kind: 'issue', move_date: '2024-04-04', item_id: item, location_id: location, quantity: 7, job_id: job }), 201, 'below zero').json.move;
    const after = (await get(`/api/books/stock-moves?item_id=${item}`)).json.moves.find((m: any) => m.move_id === below.move_id);
    expect(after).toMatchObject({ negative_stock: true, after: { quantity: '-1.000000' } });
    expect((await get('/api/books/stock-on-hand?as_of=2024-04-30')).json.reconciliation[0].difference).toBe('0.00');
  });
});
