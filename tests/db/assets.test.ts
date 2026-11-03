/**
 * Fixed assets on the books (migrate-210, V2 Phase 3e), against Postgres, on
 * IRS Publication 946's own figures (2025 edition): $5,100 depreciated over 17
 * years at $300 a year; office furniture, 7-year property, $10,000, placed in
 * service August 11, 2025, whose MACRS deductions are $1,429, $2,449, $1,749,
 * $1,249, $893, $892, $893, $446. The capitalisation threshold is the IRS de
 * minimis safe harbor without an applicable financial statement, $2,500.
 * Usage is WV0661's 2,080 production hours (DOE ITAC). The $5,100 enters the
 * books as an opening balance (an action on the books, not a document).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';
import { createAccount } from './support/world';
import { openFiscalYear, postEntry, reverseEntry, seedChart } from '@/lib/ledger/books';
import { seedSite } from '@/lib/ledger/sites';
import { ensureControlAccounts } from '@/lib/ledger/payables';
import { addAsset, addMaintenance, addUsage, assetDetail, disposeAsset, listAssets, runDepreciation } from '@/lib/costing/assets';

type Conn = Awaited<ReturnType<typeof connect>>;
let conn: Conn;
let userId: number;
let orgId: number;
let otherOrg: number;
const acct: Record<string, number> = {};

async function inBooks<T>(fn: () => Promise<T>, org = () => orgId, reason?: string): Promise<T> {
  await conn.beginTransaction();
  try {
    await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(org()), String(userId)]);
    if (reason) await conn.query(`SELECT set_config('app.override_reason', ?, true)`, [reason]);
    const out = await fn();
    await conn.commit();
    return out;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  }
}
const c = () => conn as any;
const balance = async (number: string) =>
  (await rows(conn, `SELECT (coalesce(SUM(debit), 0) - coalesce(SUM(credit), 0))::text AS b FROM journal_lines WHERE org_id = ? AND account_id = ?`, [orgId, acct[number]]))[0].b;
const PUB946 = 'IRS Publication 946 (2025)';

beforeAll(async () => {
  conn = await connect();
  userId = await createAccount(conn, 'assets');
  orgId = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [userId]))[0].current_org_id;
  const other = await createAccount(conn, 'assets-other');
  otherOrg = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [other]))[0].current_org_id;
  for (const o of [orgId, otherOrg]) {
    await inBooks(async () => {
      await seedChart(c(), o);
      await seedSite(c(), o);
      await ensureControlAccounts(c(), o);
      for (const y of [2024, 2025]) await openFiscalYear(c(), o, y);
    }, () => o);
  }
  for (const r of await rows(conn, `SELECT account_id, account_number FROM gl_accounts WHERE org_id = ?`, [orgId])) acct[r.account_number] = r.account_id;
});

afterAll(async () => {
  await conn?.end();
});

describe('the capitalisation threshold', () => {
  it('below $2,500 (the IRS de minimis safe harbor) is expensed, not made an asset', async () => {
    await expect(
      inBooks(() => addAsset(c(), orgId, userId, { asset_name: 'Below threshold', acquired_on: '2024-01-01', cost: '2499.99', method: 'straight_line', life_months: 12 })),
    ).rejects.toThrow(/below the capitalisation threshold of \$2500\.00: expense it/);
  });
});

describe("Pub 946's straight line: $5,100 over 17 years", () => {
  let asset: number;
  it('a run through December posts $25.00 at each month end, one entry each, $300 for the year; a second run posts nothing', async () => {
    asset = await inBooks(() =>
      addAsset(c(), orgId, userId, { asset_name: `${PUB946}: $5,100 over 17 years`, tag: 'P946-1', acquired_on: '2024-01-01', cost: '5100.00', method: 'straight_line', life_months: 204 }),
    );
    await inBooks(() =>
      postEntry(c(), orgId, { postingDate: '2024-01-01', isOpening: true, memo: 'Opening balance: the asset', lines: [{ accountId: acct['1500'], debit: '5100.00' }, { accountId: acct['3000'], credit: '5100.00' }] }),
    );
    const run = await inBooks(() => runDepreciation(c(), orgId, { through: '2024-12-31' }));
    expect(run.entries).toHaveLength(12);
    expect(new Set(run.entries.map((e) => e.total))).toEqual(new Set(['25.00']));
    expect(run.entries[0].posting_date).toBe('2024-01-31');
    expect(await balance('5800')).toBe('300.00');
    expect(await balance('1510')).toBe('-300.00');
    expect((await inBooks(() => runDepreciation(c(), orgId, { through: '2024-12-31' }))).entries).toEqual([]);
    const list = await inBooks(() => listAssets(c(), orgId, '2024-12-31'));
    expect(list.assets.find((a) => a.asset_id === asset)).toMatchObject({ accumulated: '300.00', net_book_value: '4800.00', depreciated_through: '2024-12-31' });
    expect(list.reconciliation).toEqual([
      { account_id: acct['1500'], what: 'cost', register: '5100.00', ledger: '5100.00', difference: '0.00' },
      { account_id: acct['1510'], what: 'accumulated', register: '300.00', ledger: '300.00', difference: '0.00' },
    ]);
  });

  it('the register posts depreciation; it is not reversed by hand', async () => {
    const [d] = await rows(conn, `SELECT entry_id FROM asset_depreciation WHERE org_id = ? AND asset_id = ? LIMIT 1`, [orgId, asset]);
    await expect(inBooks(() => reverseEntry(c(), orgId, d.entry_id, '2024-12-31'))).rejects.toThrow(/asset register posted this entry/);
  });

  it('disposed of on December 15 for nothing: December after the 15th comes back, the loss is the rest, both accounts clear', async () => {
    const out = await inBooks(() => disposeAsset(c(), orgId, asset, { disposed_on: '2024-12-15', proceeds: '0.00' }));
    // December's $25.00 was posted; 15 of 31 days is $12.10, so $12.90 comes back: 300.00 - 12.90 = 287.10.
    expect(out).toMatchObject({ accumulated: '287.10', proceeds: '0.00', loss: '4812.90' });
    expect([await balance('1500'), await balance('1510')]).toEqual(['0.00', '0.00']);
    // On 7150, the disposal account the cash-flow statement takes out of operating cash (migrate-227).
    expect(await balance('7150')).toBe('4812.90');
    expect(await balance('7100')).toBe('0');
    await expect(inBooks(() => disposeAsset(c(), orgId, asset, { disposed_on: '2024-12-20', proceeds: '0.00' }))).rejects.toThrow(/already disposed/);
  });
});

describe("Pub 946's 7-year furniture: the tax book beside the management book", () => {
  it('$10,000 placed in service August 11, 2025: MACRS by Table A-1, the half-year convention holding', async () => {
    const id = await inBooks(() =>
      addAsset(c(), orgId, userId, {
        asset_name: `${PUB946}: office furniture`, tag: 'P946-2', acquired_on: '2025-08-11', cost: '10000.00', method: 'straight_line', life_months: 84, macrs_class: '7-year',
        expense_account_id: acct['6500'],
      }),
    );
    const d = (await inBooks(() => assetDetail(c(), orgId, id)))!;
    expect(d.tax).toMatchObject({ macrs_class: '7-year', convention: 'half-year', mid_quarter_applies: false });
    expect(d.tax!.schedule!.map((r) => [r.tax_year, r.amount])).toEqual([
      [2025, '1429.00'], [2026, '2449.00'], [2027, '1749.00'], [2028, '1249.00'], [2029, '893.00'], [2030, '892.00'], [2031, '893.00'], [2032, '446.00'],
    ]);
    // The management book from the same day: 21 of August's 31 days first.
    expect(d.management[0]).toMatchObject({ period_start: '2025-08-01', amount: '80.65', posted: false });
    // Disposing of it before its months are posted is refused.
    await expect(inBooks(() => disposeAsset(c(), orgId, id, { disposed_on: '2025-10-15', proceeds: '0.00' }))).rejects.toThrow(/Run depreciation through 2025-09-30 first/);
  });
});

describe('by usage', () => {
  it("WV0661's 2,080 production hours over 2024 on $10,000 expected to run 14,560: $1,428.57; with no usage recorded, it waits", async () => {
    const id = await inBooks(() =>
      addAsset(c(), orgId, userId, { asset_name: `${PUB946} cost, by hours`, tag: 'HRS-1', acquired_on: '2024-01-01', cost: '10000.00', method: 'units', total_units: 14560, units_name: 'h' }),
    );
    const waiting = await inBooks(() => runDepreciation(c(), orgId, { through: '2024-12-31' }));
    expect(waiting.waiting).toEqual([{ asset_id: id, asset_name: `${PUB946} cost, by hours`, reason: 'No h recorded yet: its depreciation waits for the usage.' }]);
    await inBooks(() => addUsage(c(), orgId, id, { period_start: '2024-01-01', period_end: '2024-12-31', units: 2080, source: 'DOE ITAC WV0661: annual production hours' }));
    await expect(inBooks(() => addUsage(c(), orgId, id, { period_start: '2024-06-01', period_end: '2024-06-30', units: 1, source: 'overlap probe' }))).rejects.toThrow(/already has usage recorded/);
    const run = await inBooks(() => runDepreciation(c(), orgId, { through: '2024-12-31' }));
    expect(run.entries).toEqual([{ posting_date: '2024-12-31', entry_id: expect.any(Number), total: '1428.57', assets: 1 }]);
  });
});

describe('the rules hold', () => {
  it('a run into a closed period is refused unless the named role gives a reason', async () => {
    await inBooks(() => addAsset(c(), orgId, userId, { asset_name: 'Closed-period probe', tag: 'CP-1', acquired_on: '2025-01-01', cost: '5100.00', method: 'straight_line', life_months: 204 }));
    await conn.query(`UPDATE fiscal_periods SET is_closed = true, closed_at = now() WHERE org_id = ? AND starts_on = '2025-01-01'`, [orgId]);
    await expect(inBooks(() => runDepreciation(c(), orgId, { through: '2025-01-31' }))).rejects.toThrow(/is closed/);
    const run = await inBooks(() => runDepreciation(c(), orgId, { through: '2025-01-31' }), () => orgId, 'depreciation for January found after close');
    expect(run.entries.map((e) => e.posting_date)).toEqual(['2025-01-31']);
    // Reopening takes the owner and a reason (migrate-217); the owner reopens it here.
    await inBooks(() => conn.query(`UPDATE fiscal_periods SET is_closed = false WHERE org_id = ? AND starts_on = '2025-01-01'`, [orgId]), () => orgId, 'reopened after the closed-period probe');
  });

  it("another organisation's asset is not found, and its records cannot be named", async () => {
    const theirs = await inBooks(() => addAsset(c(), otherOrg, userId, { asset_name: 'Theirs', acquired_on: '2024-01-01', cost: '5100.00', method: 'straight_line', life_months: 204 }), () => otherOrg);
    expect(await inBooks(() => assetDetail(c(), orgId, theirs))).toBeNull();
    expect(await inBooks(() => addMaintenance(c(), orgId, userId, theirs, { performed_on: '2024-02-01', kind: 'inspection', description: 'probe' }))).toBeNull();
    const mine = (await rows(conn, `SELECT asset_id FROM assets WHERE org_id = ? AND tag = 'HRS-1'`, [orgId]))[0].asset_id;
    await expect(conn.query(`INSERT INTO asset_usage (org_id, asset_id, period_start, period_end, units, source) VALUES (?, ?, '2030-01-01', '2030-01-31', 1, 'probe')`, [otherOrg, mine])).rejects.toThrow();
  });

  it('maintenance is kept against the asset', async () => {
    const mine = (await rows(conn, `SELECT asset_id FROM assets WHERE org_id = ? AND tag = 'HRS-1'`, [orgId]))[0].asset_id;
    await inBooks(() => addMaintenance(c(), orgId, userId, mine, { performed_on: '2024-02-01', kind: 'preventive', description: 'Scheduled service (a test action)' }));
    const d = (await inBooks(() => assetDetail(c(), orgId, mine)))!;
    expect(d.maintenance).toEqual([{ event_id: expect.any(Number), performed_on: '2024-02-01', kind: 'preventive', description: 'Scheduled service (a test action)', downtime_hours: null, bill: null }]);
  });
});
