/**
 * F54. The year-end close (V2 Phase 9b, migrate-218), on the seeded world
 * built by tests/api-real/support/books.ts: WV0661's streams and
 * sales, the Peppol bill, the OFX statement, depreciation, stock and jobs.
 * The amount that reaches retained earnings is the year's profit and loss,
 * read back from the books. It is not an amount the test posts.
 *
 * R6.1 (doc 15): the year-close, reopen and balance-sheet routes are on branch v2-parked (no screen of V2 closes a
 * year). Their library is tested here, closing and reopening as those routes did (support/parked.ts), because the
 * routes that stay answer to a closed year: an entry dated in it is refused, the retained-earnings account is locked,
 * and the year-end set carries the closing entries. The routes' own role refusals went with them.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { buildBooks } from '../support/books';
import { money, toDb } from '@/lib/exact-money';
import { api, expectStatus } from '../support/api';
import { sql } from '../support/db';
import { createUser, type TestUser } from '../support/users';
import { parkedGet, parkedPost } from '../support/parked';
import { BooksError } from '@/lib/ledger/books';

let owner: TestUser;
let accountant: TestUser;
let admin: TestUser;
let orgId: number;
const acc: Record<string, number> = {};
const as = (u: TestUser) => ({
  get: (url: string) => api.get(url, { token: u.token }),
  post: (url: string, json?: unknown) => api.post(url, { token: u.token, json }),
  put: (url: string, json: unknown) => api.put(url, { token: u.token, json }),
});

type Header = { insertId: number };

async function call(method: 'get' | 'post' | 'put', url: string, body?: unknown) {
  const res = await api[method](url, method === 'get' ? { token: owner.token } : { token: owner.token, json: body ?? {} });
  if (res.status >= 400) throw new Error(`${method} ${url} -> ${res.status}: ${res.text.slice(0, 500)}`);
  return res.json;
}

async function closeMonths(year: number) {
  const periods = (await call('get', '/api/books/periods')).periods.filter((p: { starts_on: string }) => p.starts_on.startsWith(String(year)));
  expect(periods.length, `${year} months`).toBeGreaterThan(0);
  for (const p of periods) await call('put', `/api/books/periods/${p.period_id}`, { closed: true });
}

/** Close every earlier year the books still have open, then `year`'s months. Does not close `year` itself. */
async function ready(year: number) {
  for (;;) {
    const preview = (await parkedGet(owner.token, `/api/books/year-close?fiscal_year=${year}`)) as { blockers: string[] };
    const earlier = preview.blockers.map((b) => /^Close (\d{4}) first/.exec(b)?.[1]).find(Boolean);
    if (!earlier) break;
    await closeMonths(Number(earlier));
    const closed = await parkedPost(owner.token, '/api/books/year-close', { fiscal_year: Number(earlier) });
    if (Number(earlier) === 2017) {
      const eur = closed.entries.find((e: { currency: string }) => e.currency === 'EUR');
      expect(eur.net_income).toBe('-1656.25');
      expect(eur.lines).toEqual(expect.arrayContaining([expect.objectContaining({ account_number: '3100', debit: '1656.25', credit: '0.00' })]));
    }
  }
  await closeMonths(year);
}

beforeAll(async () => {
  owner = await createUser('yearclose-owner', { company: 'Year Close Plating' });
  accountant = await createUser('yearclose-accountant');
  admin = await createUser('yearclose-admin');
  orgId = expectStatus(await as(owner).get('/api/orgs'), 200, 'orgs').json.current.org_id;
  expectStatus(await as(owner).post('/api/orgs/members', { email: accountant.email, org_role: 'accountant' }), 201, 'accountant');
  expectStatus(await as(owner).post('/api/orgs/members', { email: admin.email, org_role: 'admin' }), 201, 'admin');
  for (const u of [accountant, admin]) expectStatus(await as(u).post('/api/orgs/current', { org_id: orgId }), 200, 'switch');
  await buildBooks({
    token: owner.token,
    baseURL: 'http://localhost',
    get: (url: string) => call('get', url),
    post: (url: string, body?: unknown) => call('post', url, body),
    put: (url: string, body: unknown) => call('put', url, body),
  } as never);
  for (const a of (await call('get', '/api/books/accounts')).accounts) acc[a.account_number] = a.account_id;
}, 180_000);

describe('F54 closing a year', () => {
  it('names the retained-earnings account in settings, and only while no year has closed into it', async () => {
    expect((await as(owner).put('/api/orgs/current/settings', { retained_earnings_account_id: acc['5000'] })).status).toBe(400);
    expectStatus(await as(owner).put('/api/orgs/current/settings', { retained_earnings_account_id: acc['3000'] }), 200, 'equity account');
    expect((await as(owner).get('/api/orgs/current/settings')).json.settings.retained_earnings_account_id).toBe(acc['3000']);
    expectStatus(await as(owner).put('/api/orgs/current/settings', { retained_earnings_account_id: acc['3100'] }), 200, 'back to 3100');
  });

  it('refuses 2024 while an earlier year is still open', async () => {
    await closeMonths(2024);
    const preview = await parkedGet(owner.token, '/api/books/year-close?fiscal_year=2024');
    expect(preview.blockers.join(' ')).toMatch(/Close \d{4} first/);
    await expect(parkedPost(owner.token, '/api/books/year-close', { fiscal_year: 2024 })).rejects.toThrow(/Close \d{4} first/);
  });

  it('refuses a closing entry that leaves one income or expense account out, and one that is a cent off', async () => {
    await ready(2024);
    const open = await sql<{ account_id: number; bal: string }>(
      `SELECT a.account_id, SUM(l.debit - l.credit)::text AS bal
         FROM journal_lines l
         JOIN journal_entries e ON e.entry_id = l.entry_id AND e.org_id = l.org_id
         JOIN gl_accounts a ON a.account_id = l.account_id AND a.org_id = l.org_id
        WHERE l.org_id = ? AND l.currency = 'USD' AND a.account_type IN ('income', 'expense') AND e.posting_date <= '2024-12-31'
        GROUP BY a.account_id
       HAVING SUM(l.debit - l.credit) <> 0
        ORDER BY a.account_id`,
      [orgId],
    );
    expect(open.length).toBeGreaterThan(1);
    const kept = open.slice(0, -1);
    const before = Number((await sql<{ n: number }>(`SELECT COUNT(*)::int AS n FROM journal_entries WHERE org_id = ? AND is_closing`, [orgId]))[0].n);

    const plant = async (lines: Array<[number, string, string]>, memo: string, message: RegExp) => {
      await sql('BEGIN');
      try {
        await sql(`SELECT set_config('app.org_id', ?, true)`, [String(orgId)]);
        const entry = (await sql(
          `INSERT INTO journal_entries (org_id, posting_date, period_id, memo, is_closing) VALUES (?, '2024-12-31', 0, ?, true)`,
          [orgId, memo],
        )) as unknown as Header;
        for (const [account, debit, credit] of lines) {
          await sql(
            `INSERT INTO journal_lines (entry_id, org_id, account_id, debit, credit, currency) VALUES (?, ?, ?, ?, ?, 'USD')`,
            [entry.insertId, orgId, account, debit, credit],
          );
        }
        await expect(sql('COMMIT')).rejects.toThrow(message);
      } finally {
        await sql('ROLLBACK');
      }
    };

    let debit = money(0)!;
    let credit = money(0)!;
    const lines: Array<[number, string, string]> = [];
    for (const row of kept) {
      const bal = money(row.bal)!;
      if (bal.isNegative()) {
        debit = debit.plus(bal.negated());
        lines.push([row.account_id, toDb(bal.negated(), 2)!, '0.00']);
      } else {
        credit = credit.plus(bal);
        lines.push([row.account_id, '0.00', toDb(bal, 2)!]);
      }
    }
    const gap = debit.minus(credit);
    if (!gap.isZero()) lines.push([acc['3100'], gap.isNegative() ? toDb(gap.negated(), 2)! : '0.00', gap.isNegative() ? '0.00' : toDb(gap, 2)!]);
    await plant(lines, 'one account left out', /leaves an income or expense account open/);
    await plant(
      [
        [open[0].account_id, '0.00', '0.01'],
        [acc['3100'], '0.02', '0.00'],
      ],
      'one cent off',
      /does not balance/,
    );
    const after = Number((await sql<{ n: number }>(`SELECT COUNT(*)::int AS n FROM journal_entries WHERE org_id = ? AND is_closing`, [orgId]))[0].n);
    expect(after).toBe(before);
  });

  it('closes 2024 for the profit the seeded books already show, and reopening restores the whole balance sheet', async () => {
    const pnl = expectStatus(await as(owner).get('/api/books/reports/profit-and-loss?from=2024-01-01&to=2024-12-31'), 200, 'pnl').json;
    const before = await parkedGet(owner.token, '/api/books/reports/balance-sheet?as_of=2024-12-31');
    const usd = pnl.statements.find((s: { currency: string }) => s.currency === 'USD');
    expect(usd.net_income).not.toBe('0.00');
    const closed = await parkedPost(admin.token, '/api/books/year-close', { fiscal_year: 2024 });
    expect(closed.entries.find((e: { currency: string }) => e.currency === 'USD').net_income).toBe(usd.net_income);
    expect(closed.entries.find((e: { currency: string }) => e.currency === 'USD').net_income).toBe('1898481.73');
    const pnlAfter = expectStatus(await as(owner).get('/api/books/reports/profit-and-loss?from=2024-01-01&to=2024-12-31'), 200, 'pnl after').json;
    expect(pnlAfter.statements).toEqual(pnl.statements);
    const bsClosed = await parkedGet(owner.token, '/api/books/reports/balance-sheet?as_of=2024-12-31');
    for (const was of before.statements) {
      const now = bsClosed.statements.find((s: { currency: string }) => s.currency === was.currency);
      expect(now.total_assets).toBe(was.total_assets);
      expect(now.total_liabilities_and_equity).toBe(was.total_liabilities_and_equity);
      expect(now.difference).toBe('0.00');
    }
    const stillOpen = await sql(
      `SELECT a.account_number FROM journal_lines l
         JOIN journal_entries e ON e.entry_id = l.entry_id
         JOIN gl_accounts a ON a.account_id = l.account_id
        WHERE l.org_id = ? AND a.account_type IN ('income', 'expense') AND e.posting_date <= '2024-12-31'
        GROUP BY a.account_number, l.currency
       HAVING SUM(l.debit - l.credit) <> 0`,
      [orgId],
    );
    expect(stillOpen).toEqual([]);
    expect(expectStatus(await as(owner).get('/api/books/year-end?fiscal_year=2024&format=json'), 200, 'year-end').json.control.roll_forward_differences).toEqual([]);
    expect(expectStatus(await as(owner).get('/api/books/year-end?fiscal_year=2024&file=GL_Detail_20240101_20241231.txt'), 200, 'detail').text).toMatch(/CLOSE/);
    const posted = await as(owner).post('/api/books/entries', {
      posting_date: '2024-06-01',
      memo: 'too late',
      lines: [
        { account_id: acc['6400'], debit: '1.00' },
        { account_id: acc['1000'], credit: '1.00' },
      ],
    });
    expect(posted.status, posted.text).toBe(400);
    expect(posted.json.error).toMatch(/fiscal year covering 2024-06-01 is closed/);
    expect((await as(owner).put('/api/orgs/current/settings', { retained_earnings_account_id: acc['3000'] })).status).toBe(409);
    await parkedPost(owner.token, '/api/books/year-close/reopen', { fiscal_year: 2024, reason: 'a late utility bill for 2024' });
    const restored = await parkedGet(owner.token, '/api/books/reports/balance-sheet?as_of=2024-12-31');
    expect(restored.statements).toEqual(before.statements);
    for (const year of [2017, 1999]) {
      // Reopened, or refused as not closed (the route's 400): either way the account may change after.
      await parkedPost(owner.token, '/api/books/year-close/reopen', { fiscal_year: year, reason: 'so the retained-earnings account can change' })
        .catch((e) => expect(e).toBeInstanceOf(BooksError));
    }
    expectStatus(await as(owner).put('/api/orgs/current/settings', { retained_earnings_account_id: acc['3000'] }), 200, 'unlocked');
    expectStatus(await as(owner).put('/api/orgs/current/settings', { retained_earnings_account_id: acc['3100'] }), 200, 'back to 3100');
  });
});
