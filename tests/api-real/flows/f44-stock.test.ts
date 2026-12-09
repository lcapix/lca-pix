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
import { parkedPost } from '../support/parked';

// R6.1 (doc 15): the stock routes (items, locations, receipts, moves, on hand) are on branch v2-parked with the two
// tests that ran Odoo's AVCO example and the back-dated receipt through them. The same example, the revaluation, the
// short issue and the uncounted carbon run against the library in tests/db/inventory.test.ts; the settings stay here.
let u: TestUser;
const acc: Record<string, number> = {};
const post = (url: string, json: unknown) => api.post(url, { token: u.token, json });
const get = (url: string) => api.get(url, { token: u.token });

beforeAll(async () => {
  u = await createUser('stock-flow', { company: 'Stock Flow Plating' });
  await parkedPost(u.token, '/api/books');
  expectStatus(await post('/api/books/periods', { year: 2024 }), 200, 'year');
  for (const a of (await get('/api/books/accounts')).json.accounts) acc[a.account_number] = a.account_id;
});

describe('F44 stock', () => {
  it('set-up points stock at the starting chart: goods received not billed 2110, adjustments 5010, work in process 1210; below zero off', async () => {
    const s = expectStatus(await get('/api/books/settings'), 200, 'settings').json.settings;
    expect(s).toMatchObject({ allow_negative_stock: false, grni_account_id: acc['2110'], stock_adjustment_account_id: acc['5010'], wip_account_id: acc['1210'] });
  });
});
