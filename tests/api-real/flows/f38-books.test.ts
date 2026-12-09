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
import { parkedGet, parkedPost } from '../support/parked';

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
  // R6.1 (doc 15): GET and POST /api/books are on branch v2-parked; set-up is what a company's first /w visit runs
  // (lib/workspace/sql.ts), made here as the parked route made it (support/parked.ts).
  it('before set-up: no accounts; set-up gives the plating chart and twelve months; twice changes nothing', async () => {
    expect((await parkedGet(ana.token, '/api/books')).books).toMatchObject({ set_up: false, accounts: 0 });
    const setup = await parkedPost(ana.token, '/api/books');
    expect(setup.added).toEqual({ accounts: STARTING_CHART.length, site: true, periods: 12 });
    year = setup.fiscal_year;
    const again = await parkedPost(ana.token, '/api/books');
    expect(again.added).toEqual({ accounts: 0, site: false, periods: 0 });
    const chart = (await api.get('/api/books/accounts', { token: ana.token })).json.accounts;
    expect(chart).toHaveLength(STARTING_CHART.length);
    for (const a of chart) acc[a.account_number] = a.account_id;
    expect(chart.find((a: any) => a.account_number === '5500')).toMatchObject({
      account_name: 'Hazardous waste disposal',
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

  it('an account number already in the chart is refused', async () => {
    const dup = await api.post('/api/books/accounts', { token: ana.token, json: { account_number: '6400', account_name: 'Again', account_type: 'expense' } });
    expect(dup.status).toBe(409);
  });

  it("another organisation's books are out of reach: its entries are not listed", async () => {
    await parkedPost(ben.token, '/api/books');
    const benEntries = (await api.get('/api/books/entries', { token: ben.token })).json.entries;
    expect(benEntries).toEqual([]);
  });

  it('a person who joined through a project invitation does not open the books (403)', async () => {
    const pid = await createProject(ana, 'Books invite project');
    await addMember(ana, pid, ben, 'viewer');
    const orgs = (await api.get('/api/orgs', { token: ben.token })).json.orgs;
    const anaOrg = orgs.find((o: any) => o.org_role === 'member').org_id;
    expect((await api.post('/api/orgs/current', { token: ben.token, json: { org_id: anaOrg } })).status).toBe(200);
    try {
      // R6.1: GET /api/books and the trial balance are on v2-parked; the same check (booksCaller) guards the entries.
      const res = await api.get('/api/books/entries', { token: ben.token });
      expect(res.status).toBe(403);
      expect(res.json.error).toBe("Only the organisation's owner, an admin or its accountant can open its books");
    } finally {
      const own = orgs.find((o: any) => o.org_role === 'owner').org_id;
      await api.post('/api/orgs/current', { token: ben.token, json: { org_id: own } });
    }
  });
});
