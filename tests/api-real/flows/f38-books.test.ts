/**
 * F38. The books (V2 Phase 2c, migrate-202), through the routes against the
 * real database: setting them up gives the plating chart and this fiscal
 * year's months; an entry posts in exact cents and must balance; a closed
 * month refuses a posting unless the owner gives a reason, which is logged;
 * a correction is a reversal, after which the trial balance nets to zero; and
 * only the organisation's owner, an admin or (Phase 8) its accountant opens
 * the books (a person who joined through a project invitation does not).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api } from '../support/api';
import { sql } from '../support/db';
import { addMember, createProject } from '../support/world';
import { createUser, type TestUser } from '../support/users';
import { STARTING_CHART } from '@/lib/ledger/starting-chart';

let ana: TestUser;
let ben: TestUser;
const acc: Record<string, number> = {};
let year: number;
const day = (m: number, d = 15) => `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

beforeAll(async () => {
  ana = await createUser('books-ana', { company: 'Ana Plating' });
  ben = await createUser('books-ben');
});

const post = (json: Record<string, unknown>, token = ana.token) => api.post('/api/books/entries', { token, json });

describe('F38 the books', () => {
  it('before set-up: no accounts; set-up gives the plating chart and twelve months; twice changes nothing', async () => {
    const before = await api.get('/api/books', { token: ana.token });
    expect(before.status, before.text).toBe(200);
    expect(before.json.books).toMatchObject({ set_up: false, accounts: 0 });
    const setup = await api.post('/api/books', { token: ana.token });
    expect(setup.status, setup.text).toBe(200);
    expect(setup.json.added).toEqual({ accounts: STARTING_CHART.length, site: true, periods: 12 });
    year = setup.json.fiscal_year;
    const again = await api.post('/api/books', { token: ana.token });
    expect(again.json.added).toEqual({ accounts: 0, site: false, periods: 0 });
    const chart = (await api.get('/api/books/accounts', { token: ana.token })).json.accounts;
    expect(chart).toHaveLength(STARTING_CHART.length);
    for (const a of chart) acc[a.account_number] = a.account_id;
    expect(chart.find((a: any) => a.account_number === '5500')).toMatchObject({
      account_name: 'Hazardous waste disposal (F006 sludge)',
      gaap_element: 'CostOfGoodsAndServicesSold',
      form_1125a_line: 5,
      cost_category: 'waste',
      is_active: true,
    });
  });

  it('an entry posts in exact cents, with quantity and carbon on its line', async () => {
    const res = await post({
      posting_date: day(3),
      memo: 'March electricity',
      lines: [
        { account_id: acc['5200'], debit: '1234.57', quantity: 14322, unit: 'kWh', kg_co2e: 5513.97 },
        { account_id: acc['5210'], debit: 532.1 },
        { account_id: acc['2000'], credit: '1766.67' },
      ],
    });
    expect(res.status, res.text).toBe(201);
    expect(res.json.entry.lines.map((l: any) => [l.account_number, l.debit, l.credit])).toEqual([
      ['5200', '1234.57', '0.00'],
      ['5210', '532.10', '0.00'],
      ['2000', '0.00', '1766.67'],
    ]);
    expect(res.json.entry.lines[0]).toMatchObject({ quantity: 14322, unit: 'kWh', kg_co2e: 5513.97 });
  });

  it('refuses an entry a cent out of balance, half a cent, or one line', async () => {
    const off = await post({ posting_date: day(3), lines: [{ account_id: acc['5300'], debit: '10.00' }, { account_id: acc['2000'], credit: '9.99' }] });
    expect(off.status).toBe(400);
    expect(off.json.error).toBe('The entry does not balance in USD: debits 10.00, credits 9.99.');
    const half = await post({ posting_date: day(3), lines: [{ account_id: acc['5300'], debit: '0.005' }, { account_id: acc['2000'], credit: '0.005' }] });
    expect(half.status).toBe(400);
    expect(half.json.error).toMatch(/keeps cents/);
    const one = await post({ posting_date: day(3), lines: [{ account_id: acc['5300'], debit: '1.00' }] });
    expect(one.status).toBe(400);
    expect(one.json.error).toBe('lines: an entry has at least two lines');
  });

  it('a closed month refuses a posting; the owner may post with a reason, which is logged', async () => {
    const periods = (await api.get('/api/books/periods', { token: ana.token })).json.periods;
    const jan = periods.find((p: any) => p.starts_on === day(1, 1)) ?? periods[0];
    const close = await api.put(`/api/books/periods/${jan.period_id}`, { token: ana.token, json: { closed: true } });
    expect(close.status, close.text).toBe(200);
    expect(close.json.period.is_closed).toBe(true);
    const date = jan.starts_on.slice(0, 8) + '20';
    const lines = [{ account_id: acc['6200'], debit: '75.00' }, { account_id: acc['1000'], credit: '75.00' }];
    const refused = await post({ posting_date: date, lines });
    expect(refused.status).toBe(400);
    expect(refused.json.error).toMatch(/is closed: only its owner, with a reason, may post into it/);
    const allowed = await post({ posting_date: date, lines, override_reason: 'insurance bill found after close' });
    expect(allowed.status, allowed.text).toBe(201);
    expect(await sql(`SELECT reason FROM ledger_overrides WHERE entry_id = ?`, [allowed.json.entry.entry_id])).toEqual([
      { reason: 'insurance bill found after close' },
    ]);
  });

  it('a correction is a reversal; the trial balance then nets to zero and every touched account is back', async () => {
    const tbBefore = (await api.get('/api/books/trial-balance', { token: ana.token })).json;
    const wrong = await post({ posting_date: day(3), lines: [{ account_id: acc['5400'], debit: '58.20' }, { account_id: acc['2000'], credit: '58.20' }] });
    expect(wrong.status).toBe(201);
    const id = wrong.json.entry.entry_id;
    const rev = await api.post(`/api/books/entries/${id}/reverse`, { token: ana.token, json: { posting_date: day(3, 31) } });
    expect(rev.status, rev.text).toBe(201);
    expect(rev.json.entry).toMatchObject({ reverses_entry_id: id, is_cancelled: false });
    expect(rev.json.entry.lines.map((l: any) => [l.account_number, l.debit, l.credit])).toEqual([
      ['5400', '0.00', '58.20'],
      ['2000', '58.20', '0.00'],
    ]);
    const twice = await api.post(`/api/books/entries/${id}/reverse`, { token: ana.token, json: { posting_date: day(3, 31) } });
    expect(twice.status).toBe(400);
    expect(twice.json.error).toBe('This entry is already reversed.');
    const tb = (await api.get('/api/books/trial-balance', { token: ana.token })).json;
    expect(tb.nets).toEqual({ USD: '0.00' });
    const bal = (t: any, n: string) => t.rows.find((r: any) => r.account_number === n)?.balance ?? '0.00';
    expect(bal(tb, '5400')).toBe(bal(tbBefore, '5400'));
    expect(bal(tb, '2000')).toBe(bal(tbBefore, '2000'));
  });

  it('an account is renamed or retired, never deleted; its number stays', async () => {
    const res = await api.put(`/api/books/accounts/${acc['6400']}`, { token: ana.token, json: { account_name: 'Office supplies', is_active: false } });
    expect(res.status, res.text).toBe(200);
    expect(res.json.account).toMatchObject({ account_number: '6400', account_name: 'Office supplies', is_active: false });
    const dup = await api.post('/api/books/accounts', { token: ana.token, json: { account_number: '6400', account_name: 'Again', account_type: 'expense' } });
    expect(dup.status).toBe(409);
    expect((await api.put(`/api/books/accounts/${acc['6400']}`, { token: ana.token, json: { account_number: '9' } })).status).toBe(400);
  });

  it("another organisation's books are out of reach: its entries, accounts and periods are not found", async () => {
    await api.post('/api/books', { token: ben.token });
    const benEntries = (await api.get('/api/books/entries', { token: ben.token })).json.entries;
    expect(benEntries).toEqual([]);
    const anaEntry = (await api.get('/api/books/entries', { token: ana.token })).json.entries[0].entry_id;
    const r = await api.post(`/api/books/entries/${anaEntry}/reverse`, { token: ben.token, json: { posting_date: day(3) } });
    expect(r.status).toBe(404);
    expect((await api.put(`/api/books/accounts/${acc['5200']}`, { token: ben.token, json: { account_name: 'x' } })).status).toBe(404);
    const benTb = (await api.get('/api/books/trial-balance', { token: ben.token })).json;
    expect(benTb.rows).toEqual([]);
  });

  it('a person who joined through a project invitation does not open the books (403)', async () => {
    const pid = await createProject(ana, 'Books invite project');
    await addMember(ana, pid, ben, 'viewer');
    const orgs = (await api.get('/api/orgs', { token: ben.token })).json.orgs;
    const anaOrg = orgs.find((o: any) => o.org_role === 'member').org_id;
    expect((await api.post('/api/orgs/current', { token: ben.token, json: { org_id: anaOrg } })).status).toBe(200);
    try {
      const res = await api.get('/api/books', { token: ben.token });
      expect(res.status).toBe(403);
      expect(res.json.error).toBe("Only the organisation's owner, an admin or its accountant can open its books");
      expect((await api.get('/api/books/trial-balance', { token: ben.token })).status).toBe(403);
    } finally {
      const own = orgs.find((o: any) => o.org_role === 'owner').org_id;
      await api.post('/api/orgs/current', { token: ben.token, json: { org_id: own } });
    }
  });
});
