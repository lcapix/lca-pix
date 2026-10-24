/**
 * F53. The books' controls (V2 Phase 9a, migrate-217), through the routes
 * against the real database:
 *  - every posting, reversal, month closed or reopened and setting changed is
 *    in the books' history with who did it, written in the same transaction:
 *    a refused change leaves nothing; the history is never edited or deleted,
 *    and another organisation, or a member without the books, never reads it;
 *  - only the owner (or the role named to post into closed months) reopens a
 *    month, and only with a reason; when it was last closed, and by whom, stay;
 *  - once the books hold an entry their currency and fiscal-year start no
 *    longer change, while the rest of the settings still do;
 *  - the year-end set's control totals are per currency, never added together.
 * Amounts are from published examples: the Green Button sample bill (USD
 * 68.27, as in F42) and the Peppol BIS Billing 3.0 example invoice (EUR
 * 1,656.25, as in F40).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api, expectStatus } from '../support/api';
import { sql } from '../support/db';
import { createUser, type TestUser } from '../support/users';

let owner: TestUser;
let accountant: TestUser;
let admin: TestUser;
let outsider: TestUser;
let year: number;
const acc: Record<string, number> = {};
let usdEntry: number;
let march: { period_id: number };
const as = (u: TestUser) => ({
  get: (url: string) => api.get(url, { token: u.token }),
  post: (url: string, json?: unknown) => api.post(url, { token: u.token, json }),
  put: (url: string, json: unknown) => api.put(url, { token: u.token, json }),
});
const events = async (u: TestUser, q = '') => expectStatus(await as(u).get(`/api/books/events${q}`), 200, 'events').json.events as any[];

beforeAll(async () => {
  owner = await createUser('controls-owner', { company: 'Controls Flow Plating' });
  accountant = await createUser('controls-accountant');
  admin = await createUser('controls-admin');
  outsider = await createUser('controls-outsider', { company: 'Another Plating' });
  const orgId = expectStatus(await as(owner).get('/api/orgs'), 200, 'orgs').json.current.org_id;
  year = expectStatus(await as(owner).post('/api/books'), 200, 'set up').json.fiscal_year;
  for (const a of (await as(owner).get('/api/books/accounts')).json.accounts) acc[a.account_number] = a.account_id;
  expectStatus(await as(owner).post('/api/orgs/members', { email: accountant.email, org_role: 'accountant' }), 201, 'accountant');
  expectStatus(await as(owner).post('/api/orgs/members', { email: admin.email, org_role: 'admin' }), 201, 'admin');
  for (const u of [accountant, admin]) expectStatus(await as(u).post('/api/orgs/current', { org_id: orgId }), 200, 'switch');
  expectStatus(await as(outsider).post('/api/books'), 200, 'outsider set up');
  march = (await as(owner).get('/api/books/periods')).json.periods.find((p: any) => p.starts_on === `${year}-03-01`);
});

describe('F53 the settings lock', () => {
  it('before any entry the currency and fiscal-year start change, and each change is in the history under its author', async () => {
    expectStatus(await as(owner).put('/api/orgs/current/settings', { currency: 'EUR' }), 200, 'to EUR');
    expectStatus(await as(admin).put('/api/orgs/current/settings', { currency: 'USD' }), 200, 'back to USD');
    const changes = await events(owner, '?action=settings.changed');
    expect(changes.slice(0, 2).map((e) => [e.user_id, e.details.changed.currency])).toEqual([
      [admin.id, ['EUR', 'USD']],
      [owner.id, ['USD', 'EUR']],
    ]);
  });

  it('once an entry is posted they no longer change (409, with why); the discount rate and books settings still do', async () => {
    usdEntry = expectStatus(
      await as(owner).post('/api/books/entries', {
        posting_date: `${year}-03-15`,
        memo: 'Green Button sample bill',
        lines: [{ account_id: acc['5200'], debit: '68.27' }, { account_id: acc['2000'], credit: '68.27' }],
      }),
      201,
      'entry',
    ).json.entry.entry_id;
    for (const body of [{ currency: 'EUR' }, { fiscal_year_start_month: 4 }]) {
      const r = await as(owner).put('/api/orgs/current/settings', body);
      expect(r.status, r.text).toBe(409);
      expect(r.json.error).toMatch(/hold entries, so their currency and the first month of their fiscal year no longer change/);
    }
    expect((await as(owner).get('/api/orgs/current/settings')).json.settings).toMatchObject({ currency: 'USD', fiscal_year_start_month: 1 });
    expectStatus(await as(owner).put('/api/orgs/current/settings', { discount_rate: 0.07 }), 200, 'discount rate');
    expectStatus(await as(owner).put('/api/books/settings', { closed_period_role: 'owner', allow_negative_stock: true }), 200, 'books settings');
    const [books, rate] = await events(owner, '?action=settings.changed');
    expect(books.details.changed).toEqual({ allow_negative_stock: [false, true] });
    expect(rate.details.changed).toEqual({ discount_rate: [null, 0.07] });
  });
});

describe('F53 closing and reopening a month', () => {
  it('the accountant closes March: who and when are kept, and the history has it', async () => {
    const closed = expectStatus(await as(accountant).put(`/api/books/periods/${march.period_id}`, { closed: true }), 200, 'close').json.period;
    expect(closed).toMatchObject({ is_closed: true, closed_by: accountant.id });
    expect(closed.closed_at).toBeTruthy();
    const [e] = await events(owner, '?action=period.closed');
    expect(e).toMatchObject({ user_id: accountant.id, subject_id: march.period_id, details: { starts_on: `${year}-03-01`, ends_on: `${year}-03-31` } });
  });

  it('only the owner reopens it, and only with a reason; refusals leave no trace', async () => {
    const before = (await events(owner)).length;
    const tries: Array<[TestUser, Record<string, unknown>, RegExp]> = [
      [accountant, { closed: false, reason: 'a late bill' }, /Only the owner \(or the role named to post into closed months, the owner\) may reopen/],
      [admin, { closed: false, reason: 'a late bill' }, /Only the owner/],
      [owner, { closed: false }, /needs a reason/],
    ];
    for (const [u, body, msg] of tries) {
      const r = await as(u).put(`/api/books/periods/${march.period_id}`, body);
      expect(r.status, r.text).toBe(400);
      expect(r.json.error).toMatch(msg);
    }
    expect((await events(owner)).length).toBe(before);
    const reopened = expectStatus(await as(owner).put(`/api/books/periods/${march.period_id}`, { closed: false, reason: 'utility re-bill for March' }), 200, 'reopen').json.period;
    expect(reopened).toMatchObject({ is_closed: false, closed_by: accountant.id });
    expect(reopened.closed_at).toBeTruthy();
    const [e] = await events(owner, '?action=period.reopened');
    expect(e).toMatchObject({ user_id: owner.id, reason: 'utility re-bill for March', subject_id: march.period_id });
  });

  it('when the owner names the accountant for closed months, the accountant may reopen, with a reason', async () => {
    expectStatus(await as(owner).put(`/api/books/periods/${march.period_id}`, { closed: true }), 200, 'close again');
    expectStatus(await as(owner).put('/api/books/settings', { closed_period_role: 'accountant' }), 200, 'name the accountant');
    expect((await as(admin).put(`/api/books/periods/${march.period_id}`, { closed: false, reason: 'r' })).status).toBe(400);
    expectStatus(await as(accountant).put(`/api/books/periods/${march.period_id}`, { closed: false, reason: 'supplier credit dated March' }), 200, 'accountant reopens');
    expectStatus(await as(owner).put('/api/books/settings', { closed_period_role: 'owner' }), 200, 'back to the owner');
  });
});

describe('F53 the books history', () => {
  it('postings, reversals and a closed-month posting carry who, and the reason when one was given', async () => {
    const reversal = expectStatus(await as(accountant).post(`/api/books/entries/${usdEntry}/reverse`, { posting_date: `${year}-03-20` }), 201, 'reverse').json.entry;
    const eur = expectStatus(
      await as(owner).post('/api/books/entries', {
        posting_date: `${year}-03-16`,
        memo: 'Peppol BIS Billing 3.0 example',
        lines: [{ account_id: acc['5000'], debit: '1656.25', currency: 'EUR' }, { account_id: acc['2000'], credit: '1656.25', currency: 'EUR' }],
      }),
      201,
      'eur entry',
    ).json.entry;
    const list = await events(owner);
    expect(list.find((e) => e.action === 'entry.reversed')).toMatchObject({ user_id: accountant.id, subject_id: reversal.entry_id, details: { reverses_entry_id: usdEntry } });
    expect(list.find((e) => e.action === 'entry.posted' && e.subject_id === eur.entry_id)).toMatchObject({ user_id: owner.id, user_name: expect.any(String), reason: null });
    expect(list.filter((e) => e.action === 'account.created').length).toBeGreaterThan(30);
  });

  it('the history is never edited or deleted, even by a superuser connection', async () => {
    await expect(sql(`UPDATE books_events SET reason = 'changed' WHERE user_id = ?`, [owner.id])).rejects.toThrow(/never edited or deleted/);
    await expect(sql(`DELETE FROM books_events WHERE user_id = ?`, [owner.id])).rejects.toThrow(/never edited or deleted/);
  });

  it('another organisation sees only its own; bad filters are 400', async () => {
    const theirs = await events(outsider);
    expect(theirs.every((e) => e.action === 'account.created' || e.action === 'settings.changed')).toBe(true);
    expect(theirs.some((e) => e.user_id === owner.id || e.user_id === accountant.id)).toBe(false);
    for (const q of ['?action=entry.deleted', '?from=March', '?limit=0', '?before=x']) expect((await as(owner).get(`/api/books/events${q}`)).status).toBe(400);
    const page = await events(owner, '?limit=2');
    expect(page).toHaveLength(2);
    expect((await events(owner, `?before=${page[1].event_id}&limit=1`))[0].event_id).toBeLessThan(page[1].event_id);
  });
});

describe('F53 per-currency year-end controls', () => {
  it('USD and EUR each have their own totals; nothing adds dollars to euros', async () => {
    const c = expectStatus(await as(accountant).get(`/api/books/year-end?fiscal_year=${year}&format=json`), 200, 'year-end').json.control;
    expect(c.by_currency).toEqual([
      expect.objectContaining({ currency: 'EUR', lines: 2, debits: '1656.25', credits: '1656.25', trial_balance_ending_total: '0.00' }),
      expect.objectContaining({ currency: 'USD', lines: 4, debits: '136.54', credits: '136.54', trial_balance_ending_total: '0.00' }),
    ]);
    expect(c).not.toHaveProperty('debits');
    expect(c.by_source.every((s: any) => typeof s.currency === 'string')).toBe(true);
  });
});
