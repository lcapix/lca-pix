/**
 * The ledger core (migrate-202, V2 Phase 2c), against Postgres. Each rule the
 * database enforces is broken here on purpose and must be refused:
 *
 *   an entry that does not balance, or has no lines (at commit);
 *   an edit or deletion of a posted entry or line, or a line added later;
 *   a posting into a closed period, unless the named role gives a reason
 *     (then it is logged);
 *   the same document line posted twice while it stands; the same file
 *     stored twice;
 *   a reference to another organisation's account, and (under a plain role,
 *     as the app would be) reading another organisation's books.
 *
 * And the two checks the plan names: a reversal restores every balance to
 * the cent, and the trial balance nets to zero after every test.
 */
import { createHash } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';
import { createAccount } from './support/world';
import { STARTING_CHART } from '@/lib/ledger/starting-chart';
import { seedSite } from '@/lib/ledger/sites';
import { BooksError, cents, fiscalYearMonths, openFiscalYear, postEntry, reverseEntry, seedChart, trialBalance } from '@/lib/ledger/books';

type Conn = Awaited<ReturnType<typeof connect>>;
let conn: Conn;
const who: Record<string, { userId: number; orgId: number }> = {};
const acct: Record<string, number> = {};

/** One transaction acting as `name` in their organisation's books; committed unless `fn` throws. */
async function as<T>(name: string, fn: () => Promise<T>, reason?: string): Promise<T> {
  await conn.beginTransaction();
  try {
    await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(who[name].orgId), String(who[name].userId)]);
    if (reason) await conn.query(`SELECT set_config('app.override_reason', ?, true)`, [reason]);
    const out = await fn();
    await conn.commit();
    return out;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  }
}

const ana = () => who.ana.orgId;
const post = (lines: Array<[string, string | number, string | number]>, extra: Partial<Parameters<typeof postEntry>[2]> = {}) =>
  postEntry(conn as any, ana(), {
    postingDate: '2026-03-15',
    ...extra,
    lines: lines.map(([number, debit, credit]) => ({ accountId: acct[number], debit, credit })),
  } as any);

beforeAll(async () => {
  conn = await connect();
  for (const name of ['ana', 'ben']) {
    const userId = await createAccount(conn, `ledger-${name}`);
    const [{ current_org_id }] = await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [userId]);
    who[name] = { userId, orgId: current_org_id };
    await as(name, async () => {
      await seedChart(conn as any, who[name].orgId);
      await seedSite(conn as any, who[name].orgId);
      await openFiscalYear(conn as any, who[name].orgId, 2026);
    });
  }
  for (const r of await rows(conn, `SELECT account_id, account_number FROM gl_accounts WHERE org_id = ?`, [ana()])) acct[r.account_number] = r.account_id;
});

afterEach(async () => {
  // The trial balance nets to zero in every organisation, in every currency.
  const off = await rows(conn, `SELECT org_id, currency, SUM(debit) - SUM(credit) AS net FROM journal_lines GROUP BY org_id, currency HAVING SUM(debit) <> SUM(credit)`);
  expect(off).toEqual([]);
});

afterAll(async () => {
  await conn?.end();
});

describe('the starting chart and the fiscal year', () => {
  it('seeds the plating chart once: each account with its US GAAP element; cost of goods with its Form 1125-A line', async () => {
    const chart = await rows(conn, `SELECT account_number, account_type, normal_balance, gaap_element, form_1125a_line FROM gl_accounts WHERE org_id = ? ORDER BY account_number`, [ana()]);
    expect(chart).toHaveLength(STARTING_CHART.length);
    expect(chart.every((a: any) => a.gaap_element)).toBe(true);
    expect(chart.find((a: any) => a.account_number === '1510')).toMatchObject({ account_type: 'asset', normal_balance: 'credit' });
    // Every cost of goods account has its line, except those that move through inventory: 5010 (a loss
    // of stock), 5050 (jobs delivered out of work in process) and 5900 (cost applied to jobs). They reach
    // the form through year-end inventory, so a line of their own would count them twice.
    const throughInventory = ['5010', '5050', '5900'];
    expect(chart.filter((a: any) => a.form_1125a_line !== null).map((a: any) => a.account_number)).toEqual(
      chart.filter((a: any) => a.account_number.startsWith('5') && !throughInventory.includes(a.account_number)).map((a: any) => a.account_number),
    );
    expect(await as('ana', () => seedChart(conn as any, ana()))).toBe(0);
    const costs = await rows(conn, `SELECT account_number, cost_category FROM gl_accounts WHERE org_id = ? AND account_type = 'expense' ORDER BY account_number`, [ana()]);
    expect(costs.filter((a: any) => a.cost_category === null).map((a: any) => a.account_number)).toEqual(['5050', '5900']);
    expect(costs.find((a: any) => a.account_number === '5200').cost_category).toBe('electricity');
    await expect(as('ana', () => conn.query(`UPDATE gl_accounts SET cost_category = 'electricity' WHERE org_id = ? AND account_number = '1000'`, [ana()]))).rejects.toThrow(/cost_category|check/i);
  });

  it('a fiscal year is twelve months from the start month, and periods never overlap', async () => {
    expect(fiscalYearMonths(2026, 7)[0]).toEqual({ starts_on: '2026-07-01', ends_on: '2026-07-31' });
    expect(fiscalYearMonths(2026, 7)[7]).toEqual({ starts_on: '2027-02-01', ends_on: '2027-02-28' });
    expect(fiscalYearMonths(2028, 1)[1]).toEqual({ starts_on: '2028-02-01', ends_on: '2028-02-29' });
    expect((await rows(conn, `SELECT COUNT(*)::int AS n FROM fiscal_periods WHERE org_id = ?`, [ana()]))[0].n).toBe(12);
    // Opening the same year again adds nothing (and does not trip the overlap check).
    expect(await as('ana', () => openFiscalYear(conn as any, ana(), 2026))).toBe(0);
    await expect(as('ana', () => conn.query(`INSERT INTO fiscal_periods (org_id, starts_on, ends_on) VALUES (?, '2026-03-10', '2026-04-10')`, [ana()]))).rejects.toThrow(/overlaps another/);
  });
});

describe('every entry balances (checked at commit)', () => {
  it('a balanced entry posts, dated into its period, with who posted it', async () => {
    const id = await as('ana', () => post([['5200', '120.40', 0], ['2000', 0, '120.40']], { memo: 'March electricity' }));
    const [e] = await rows(conn, `SELECT e.posted_by, p.starts_on::text AS period FROM journal_entries e JOIN fiscal_periods p ON p.period_id = e.period_id WHERE entry_id = ?`, [id]);
    expect(e).toEqual({ posted_by: who.ana.userId, period: '2026-03-01' });
  });

  it('a cent off is refused when the transaction commits, and nothing is kept', async () => {
    const before = (await rows(conn, `SELECT COUNT(*)::int AS n FROM journal_entries WHERE org_id = ?`, [ana()]))[0].n;
    await expect(
      as('ana', async () => {
        const [r] = await conn.query(`INSERT INTO journal_entries (org_id, posting_date, period_id) VALUES (?, '2026-03-15', 0)`, [ana()]);
        const id = (r as any).insertId;
        await conn.query(`INSERT INTO journal_lines (entry_id, org_id, account_id, debit) VALUES (?, ?, ?, 100.00)`, [id, ana(), acct['5200']]);
        await conn.query(`INSERT INTO journal_lines (entry_id, org_id, account_id, credit) VALUES (?, ?, ?, 99.99)`, [id, ana(), acct['2000']]);
      }),
    ).rejects.toThrow(/does not balance/);
    expect((await rows(conn, `SELECT COUNT(*)::int AS n FROM journal_entries WHERE org_id = ?`, [ana()]))[0].n).toBe(before);
  });

  it('an entry with no lines is refused at commit', async () => {
    await expect(as('ana', () => conn.query(`INSERT INTO journal_entries (org_id, posting_date, period_id) VALUES (?, '2026-03-15', 0)`, [ana()]))).rejects.toThrow(/has no lines/);
  });

  it('balances per currency: 100 USD against 100 EUR is refused', async () => {
    await expect(
      as('ana', () => postEntry(conn as any, ana(), { postingDate: '2026-03-15', lines: [
        { accountId: acct['5200'], debit: 100, currency: 'USD' }, { accountId: acct['2000'], credit: 100, currency: 'EUR' },
      ] })),
    ).rejects.toThrow(BooksError);
  });

  it('money is cents exactly: half a cent is refused, never rounded; a negative is refused', () => {
    expect(cents('12.5', 'x').toFixed(2)).toBe('12.50');
    expect(() => cents('0.005', 'line 1 debit')).toThrow(/keeps cents/);
    expect(() => cents(-1, 'line 1 debit')).toThrow(/never negative/);
    // numeric(18,2): the largest fits, a cent more is refused in words (it was a 500 from the database).
    expect(cents('9999999999999999.99', 'x').toFixed(2)).toBe('9999999999999999.99');
    expect(() => cents('10000000000000000.00', 'line 1 debit')).toThrow(/at most 9999999999999999\.99/);
    expect(() => cents('99999999999999999999999.99', 'line 1 debit')).toThrow(BooksError);
  });

  it('a line carries cost, carbon or both; a line with neither is refused', async () => {
    const id = await as('ana', () => postEntry(conn as any, ana(), { postingDate: '2026-03-20', lines: [
      { accountId: acct['5300'], debit: '412.88', quantity: 92.4, unit: 'MMBtu', kgCo2e: 4903.6 },
      { accountId: acct['2000'], credit: '412.88' },
      { accountId: acct['5300'], kgCo2e: 12.1, memo: 'process emissions, no cost' },
    ] }));
    expect((await rows(conn, `SELECT COUNT(*)::int AS n FROM journal_lines WHERE entry_id = ?`, [id]))[0].n).toBe(3);
    await expect(as('ana', () => postEntry(conn as any, ana(), { postingDate: '2026-03-20', lines: [
      { accountId: acct['5300'], debit: 1 }, { accountId: acct['2000'], credit: 1 }, { accountId: acct['5300'] },
    ] }))).rejects.toThrow(/check constraint/);
  });
});

describe('a posted entry is never edited', () => {
  let id: number;
  beforeAll(async () => {
    id = await as('ana', () => post([['5400', '58.20', 0], ['2000', 0, '58.20']]));
  });

  it.each([
    ['its memo changed', `UPDATE journal_entries SET memo = 'x' WHERE entry_id = $ID`],
    ['its date moved', `UPDATE journal_entries SET posting_date = '2026-03-16' WHERE entry_id = $ID`],
    ['it is deleted', `DELETE FROM journal_entries WHERE entry_id = $ID`],
    ['a line amount changed', `UPDATE journal_lines SET debit = 1 WHERE entry_id = $ID AND debit > 0`],
    ['a line deleted', `DELETE FROM journal_lines WHERE entry_id = $ID`],
    ['it is marked cancelled with no reversal', `UPDATE journal_entries SET is_cancelled = true WHERE entry_id = $ID`],
  ])('refused when %s', async (_, sql) => {
    await expect(as('ana', () => conn.query(sql.replace('$ID', String(id))))).rejects.toThrow(/never (edited|deleted)/);
  });

  it('refused when a line is added after it was posted', async () => {
    await expect(
      as('ana', () => conn.query(`INSERT INTO journal_lines (entry_id, org_id, account_id, debit) VALUES (?, ?, ?, 1)`, [id, ana(), acct['5400']])),
    ).rejects.toThrow(/a line cannot be added/);
  });
});

describe('reversal', () => {
  it('restores every balance to the cent, and marks the original and its lines cancelled', async () => {
    const before = await as('ana', () => trialBalance(conn as any, ana()));
    const ids = await as('ana', async () => [
      await post([['5200', '1234.57', 0], ['5210', '532.10', 0], ['5220', '216.88', 0], ['2000', 0, '1983.55']]),
      await post([['1200', '0.01', 0], ['1000', 0, '0.01']]),
    ]);
    const during = await as('ana', () => trialBalance(conn as any, ana()));
    expect(during.rows).not.toEqual(before.rows);
    await as('ana', async () => {
      for (const id of ids) await reverseEntry(conn as any, ana(), id, '2026-03-31');
    });
    const after = await as('ana', () => trialBalance(conn as any, ana()));
    const balances = (t: typeof before) => Object.fromEntries(t.rows.map((r) => [`${r.account_number} ${r.currency}`, r.balance]));
    const touched = ['5200 USD', '5210 USD', '5220 USD', '2000 USD', '1200 USD', '1000 USD'];
    for (const k of touched) expect(balances(after)[k] ?? '0.00').toBe(balances(before)[k] ?? '0.00');
    expect(after.nets).toEqual({ USD: '0.00' });
    expect(await rows(conn, `SELECT is_cancelled::int AS c FROM journal_lines WHERE entry_id = ANY(?)`, [ids])).toEqual(expect.arrayContaining([{ c: 1 }]));
    expect((await rows(conn, `SELECT COUNT(*)::int AS n FROM journal_lines WHERE entry_id = ANY(?) AND NOT is_cancelled`, [ids]))[0].n).toBe(0);
  });

  it('an entry is reversed once; a reversal is not reversed', async () => {
    const id = await as('ana', () => post([['6100', '900.00', 0], ['1000', 0, '900.00']]));
    const rev = await as('ana', () => reverseEntry(conn as any, ana(), id, '2026-03-31'));
    await expect(as('ana', () => reverseEntry(conn as any, ana(), id, '2026-03-31'))).rejects.toThrow(/already reversed/);
    await expect(as('ana', () => reverseEntry(conn as any, ana(), rev!, '2026-03-31'))).rejects.toThrow(/is a reversal/);
  });
});

describe('closed periods', () => {
  beforeAll(async () => {
    await as('ana', () => conn.query(`UPDATE fiscal_periods SET is_closed = true, closed_at = now() WHERE org_id = ? AND starts_on = '2026-01-01'`, [ana()]));
  });

  it('refuse a posting', async () => {
    await expect(as('ana', () => post([['6200', '75.00', 0], ['1000', 0, '75.00']], { postingDate: '2026-01-20' }))).rejects.toThrow(/is closed/);
  });

  it('refuse the named role without a reason, and anyone else with one', async () => {
    // Ben is a member of Ana's organisation, not its owner.
    await conn.query(`INSERT INTO org_members (org_id, user_id, org_role) VALUES (?, ?, 'member') ON CONFLICT DO NOTHING`, [ana(), who.ben.userId]);
    await expect(as('ana', () => post([['6200', '75.00', 0], ['1000', 0, '75.00']], { postingDate: '2026-01-20' }), '   ')).rejects.toThrow(/is closed/);
    const asBenInAna = async () => {
      await conn.beginTransaction();
      try {
        await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true), set_config('app.override_reason', 'audit adjustment', true)`, [String(ana()), String(who.ben.userId)]);
        await post([['6200', '75.00', 0], ['1000', 0, '75.00']], { postingDate: '2026-01-20' });
        await conn.commit();
      } catch (e) {
        await conn.rollback().catch(() => {});
        throw e;
      }
    };
    await expect(asBenInAna()).rejects.toThrow(/only its owner/);
  });

  it("let the owner post with a reason, and log who and why", async () => {
    const id = await as('ana', () => post([['6200', '75.00', 0], ['1000', 0, '75.00']], { postingDate: '2026-01-20' }), 'insurance bill found after close');
    expect(await rows(conn, `SELECT user_id, reason FROM ledger_overrides WHERE entry_id = ?`, [id])).toEqual([
      { user_id: who.ana.userId, reason: 'insurance bill found after close' },
    ]);
  });

  it('refuse a date no period covers', async () => {
    await expect(as('ana', () => post([['6200', '1.00', 0], ['1000', 0, '1.00']], { postingDate: '2031-01-01' }))).rejects.toThrow(/no fiscal period covers/);
  });
});

describe('one posting per source line', () => {
  const hash = (s: string) => createHash('sha256').update(s).digest('hex');

  it('the same file is one document', async () => {
    await as('ana', () => conn.query(`INSERT INTO documents (org_id, doc_kind, content_hash, file_name) VALUES (?, 'bill', ?, 'march.pdf')`, [ana(), hash('march bill')]));
    await expect(
      as('ana', () => conn.query(`INSERT INTO documents (org_id, doc_kind, content_hash, file_name) VALUES (?, 'bill', ?, 'march (1).pdf')`, [ana(), hash('march bill')])),
    ).rejects.toThrow(/duplicate key/);
  });

  it('a line of a document posts once; after a reversal its corrected line posts', async () => {
    const [{ document_id }] = await rows(conn, `SELECT document_id FROM documents WHERE org_id = ? AND content_hash = ?`, [ana(), hash('march bill')]);
    const line = (amount: string) => postEntry(conn as any, ana(), { postingDate: '2026-03-31', documentId: document_id, lines: [
      { accountId: acct['5500'], debit: amount, sourceLineKey: 'row 3' }, { accountId: acct['2000'], credit: amount, sourceLineKey: 'row 3 payable' },
    ] });
    const first = await as('ana', () => line('640.00'));
    await expect(as('ana', () => line('640.00'))).rejects.toThrow(/duplicate key/);
    await as('ana', () => reverseEntry(conn as any, ana(), first, '2026-03-31'));
    await expect(as('ana', () => line('604.00'))).resolves.toBeGreaterThan(first);
  });
});

describe('organisations stay apart', () => {
  it("an entry cannot use another organisation's account", async () => {
    const [{ account_id: bens }] = await rows(conn, `SELECT account_id FROM gl_accounts WHERE org_id = ? AND account_number = '1000'`, [who.ben.orgId]);
    await expect(
      as('ana', () => postEntry(conn as any, ana(), { postingDate: '2026-03-15', lines: [{ accountId: acct['5200'], debit: 5 }, { accountId: bens, credit: 5 }] })),
    ).rejects.toThrow(/foreign key/);
  });

  it("under a plain role (row-level security applies), Ben's books show none of Ana's rows", async () => {
    const ROLE = 'lcapix_rls_probe';
    await conn.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${ROLE}') THEN CREATE ROLE ${ROLE} NOLOGIN; END IF; END $$`);
    await conn.query(`GRANT SELECT ON gl_accounts, fiscal_periods, documents, journal_entries, journal_lines, ledger_overrides TO ${ROLE}`);
    await conn.beginTransaction();
    try {
      await conn.query(`SET LOCAL ROLE ${ROLE}`);
      await conn.query(`SELECT set_config('app.org_id', ?, true)`, [String(who.ben.orgId)]);
      const seen = await rows(conn, `SELECT DISTINCT org_id FROM gl_accounts UNION SELECT DISTINCT org_id FROM journal_lines UNION SELECT DISTINCT org_id FROM fiscal_periods`);
      expect(seen).toEqual([{ org_id: who.ben.orgId }]);
    } finally {
      await conn.rollback();
    }
  });
});
