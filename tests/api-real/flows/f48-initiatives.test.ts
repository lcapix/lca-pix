/**
 * F48. Initiatives and obligations (V2 Phase 5), through the routes against
 * the real database: WV0661's 11 recommendations (DOE ITAC, FY2024) load as
 * candidates with their real split, the seven implemented carrying $16,677 of
 * actuals; payback per recommendation from the record (recommendation 5 at
 * 0.40 years, 4 at 4.63); a permit's annual fee at the top of WVDEP's range
 * over one NPDES term (40 CFR 122.46(a)) is worth $22,729.75 at 5%.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api, expectStatus } from '../support/api';
import { createUser, type TestUser } from '../support/users';
import { WV0661 } from '../../fixtures/wv0661';

let u: TestUser;
const acc: Record<string, number> = {};
const post = (url: string, json: unknown) => api.post(url, { token: u.token, json });
const get = (url: string) => api.get(url, { token: u.token });

beforeAll(async () => {
  u = await createUser('initiatives-flow', { company: 'Initiatives Flow Plating' });
  expectStatus(await api.post('/api/books', { token: u.token }), 200, 'set up');
  expectStatus(await post('/api/books/periods', { year: 2024 }), 200, 'year');
  for (const a of (await get('/api/books/accounts')).json.accounts) acc[a.account_number] = a.account_id;
});

describe('F48 initiatives and obligations', () => {
  it("WV0661's recommendations: eleven candidates, seven with actuals, $16,677; payback from the record", async () => {
    const loaded = expectStatus(await post('/api/books/initiatives/itac', {
      assessment: 'WV0661', recommendations: WV0661.recommendations,
      actuals: { posted_on: '2024-12-31', capital_account_id: acc['1500'], other_account_id: acc['5700'], paid_from_account_id: acc['1000'], memo: 'DOE ITAC WV0661: implemented (ITAC records no dates)' },
    }), 201, 'load').json.loaded;
    expect(loaded).toHaveLength(11);
    const all = expectStatus(await get('/api/books/initiatives?as_of=2025-01-01'), 200, 'list').json.initiatives;
    const done = all.filter((i: any) => i.status === 'completed');
    expect(done).toHaveLength(7);
    expect(done.reduce((t: number, i: any) => t + Math.round(Number(i.actual.total) * 100), 0) / 100).toBe(16677);
    const payback = (n: number) => Number(all.find((i: any) => i.itac_ref === WV0661.recommendations[n - 1].superId).payback_years).toFixed(2);
    expect([payback(5), payback(4)]).toEqual(['0.40', '4.63']);
  });

  it('a permit fee over one term: five fees, $22,729.75 at 5%', async () => {
    const o = expectStatus(await post('/api/books/obligations', {
      obligation_name: 'WV/NPDES individual permit, annual fee', kind: 'permit', authority: 'WVDEP', amount: '5000.00', every_months: 12,
      starts_on: '2024-07-01', ends_on: '2029-06-30', end_basis: 'NPDES permit term, at most five years (40 CFR 122.46(a))',
      source: 'WVDEP: annual permit fees $50 to $5,000 (the top of the range)',
    }), 201, 'obligation').json.obligation;
    const v = expectStatus(await get(`/api/books/obligations/${o.obligation_id}?as_of=2024-07-01&rate=0.05`), 200, 'value').json.value;
    expect([v.schedule.length, v.present_value]).toEqual([5, '22729.75']);
  });
});
