/**
 * Opening balances at a cut-over date (migrate-216, V2 Phase 8, D17), against
 * Postgres. No plant's old books are public, so each record behind a control
 * account is a published example, and the trial balance is what those records
 * make, with QuickBooks' Opening Balance Equity taking the difference (as
 * QuickBooks itself does when balances are entered):
 *   - an open bill: the Green Button Alliance's bill-mapping example,
 *     "Imaginary Power & Light", $68.27 for service 2024-11-09 to 2024-12-10
 *     (the guide gives no bill date or number: the service end and the
 *     guide's name stand in for them);
 *   - a fixed asset: IRS Publication 946's $5,100 over 17 years, $300 a year
 *     (placed in service 2024-01-01, the date tests/db/assets.test.ts uses),
 *     twelve months depreciated at the cut-over;
 *   - stock on hand: Odoo's AVCO example after its four moves, 4 units worth
 *     $36 ($9 each); its kg CO2e equal to its dollars, the device
 *     tests/lib/costing/stock.test.ts uses (no factor is invented);
 *   - an open invoice, in a second organisation that keeps euros: Peppol BIS
 *     Billing 3.0's base example, Snippet1, 1,656.25 EUR (1,325 before 331.25
 *     of VAT), issued 2017-11-13 and due 2017-12-01, open at the November
 *     month end; its trial balance is that invoice's own posting.
 * The checks are proven by planted errors: a cent off on payables, an
 * unbalanced row, an unmapped account, an entry before the cut-over.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';
import { createAccount } from './support/world';
import { openFiscalYear, postEntry, reverseEntry, seedChart, trialBalance } from '@/lib/ledger/books';
import { seedSite } from '@/lib/ledger/sites';
import { addBankAccount, ensureControlAccounts, listDocuments, recordPayment, voidDocument } from '@/lib/ledger/payables';
import { addItem, addLocation, ensureStockAccounts, onHand, recordMove } from '@/lib/costing/inventory';
import { assetDetail, listAssets, runDepreciation } from '@/lib/costing/assets';
import { checkOpening, importOpening, openingOf, OpeningError, type OpeningInput } from '@/lib/ledger/opening';
import { BASE_EXAMPLE } from '../fixtures/standards/peppol-examples';
import { GL_DETAIL_FIELDS, yearEnd } from '@/lib/exports/year-end';
import { csvRows } from '@/lib/ledger/statements';

type Conn = Awaited<ReturnType<typeof connect>>;
let conn: Conn;
let userId: number;
let orgId: number;
let eurOrg: number;
let lateOrg: number;
const acct: Record<string, number> = {};
const eurAcct: Record<string, number> = {};
let item: number;
let location: number;

async function inBooks<T>(fn: () => Promise<T>, org = () => orgId): Promise<T> {
  await conn.beginTransaction();
  try {
    await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(org()), String(userId)]);
    const out = await fn();
    await conn.commit();
    return out;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  }
}
const c = () => conn as any;
const balance = async (number: string, asOf = '9999-12-31') =>
  (
    await rows(
      conn,
      `SELECT (coalesce(SUM(l.debit), 0) - coalesce(SUM(l.credit), 0))::text AS b FROM journal_lines l JOIN journal_entries e ON e.entry_id = l.entry_id
        WHERE l.org_id = ? AND l.account_id = ? AND e.posting_date <= ?::date`,
      [orgId, acct[number], asOf],
    )
  )[0].b;

const AS_OF = '2024-12-31';
const GREEN_BUTTON = { vendor_name: 'Imaginary Power & Light', number: 'Green Button bill-mapping example', date: '2024-12-10', open_amount: '68.27' };
const PUB946 = 'IRS Publication 946 (2025): $5,100 over 17 years';

/** The opening those records make: equity takes the difference, as QuickBooks' Opening Balance Equity does. */
function opening(over: Partial<OpeningInput> = {}): OpeningInput {
  return {
    as_of: AS_OF,
    source_system: 'quickbooks',
    trial_balance: [
      { code: 'Inventory Asset', name: 'Inventory Asset', debit: '36.00' },
      { name: 'Plant and equipment', debit: '5100.00', account_id: acct['1500'] },
      { name: 'Accumulated depreciation', credit: '300.00', account_id: acct['1510'] },
      { code: 'Accounts Payable (A/P)', name: 'Accounts Payable (A/P)', credit: '68.27' },
      { code: 'Opening Balance Equity', name: 'Opening Balance Equity', credit: '4767.73' },
    ],
    open_bills: [GREEN_BUTTON],
    assets: [{ asset_name: PUB946, acquired_on: '2024-01-01', cost: '5100.00', method: 'straight_line', life_months: 204, accumulated_depreciation: '300.00', months_depreciated: 12 }],
    stock: [{ item_id: item, location_id: location, quantity: 4, value: '36.00', kg_co2e: 36, carbon_source: "Odoo's AVCO example (kg equal to dollars, a test device)" }],
    ...over,
  };
}

async function setUp(o: number, years: number[]) {
  await inBooks(async () => {
    await seedChart(c(), o);
    await seedSite(c(), o);
    await ensureControlAccounts(c(), o);
    await ensureStockAccounts(c(), o);
    for (const y of years) await openFiscalYear(c(), o, y);
  }, () => o);
}

beforeAll(async () => {
  conn = await connect();
  userId = await createAccount(conn, 'opening');
  orgId = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [userId]))[0].current_org_id;
  const orgOf = async (label: string) => (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [await createAccount(conn, label)]))[0].current_org_id;
  eurOrg = await orgOf('opening-eur');
  lateOrg = await orgOf('opening-late');
  await inBooks(() => conn.query(`UPDATE org_settings SET currency = 'EUR' WHERE org_id = ?`, [eurOrg]), () => eurOrg);
  await setUp(orgId, [2025]);
  await setUp(eurOrg, []);
  await setUp(lateOrg, [2024]);
  for (const r of await rows(conn, `SELECT account_id, account_number FROM gl_accounts WHERE org_id = ?`, [orgId])) acct[r.account_number] = r.account_id;
  for (const r of await rows(conn, `SELECT account_id, account_number FROM gl_accounts WHERE org_id = ?`, [eurOrg])) eurAcct[r.account_number] = r.account_id;
  await inBooks(async () => {
    // The plant's QuickBooks chart, mapped once (Phase 2d); asset rows name their account directly.
    for (const [code, number] of [['Inventory Asset', '1200'], ['Accounts Payable (A/P)', '2000'], ['Opening Balance Equity', '3000']]) {
      await conn.query(`INSERT INTO plant_accounts (org_id, source_system, source_code, source_name, account_id) VALUES (?, 'quickbooks', ?, ?, ?)`, [orgId, code, code, acct[number]]);
    }
    item = await addItem(c(), orgId, { item_name: "Odoo's AVCO example product", stock_unit: 'unit' });
    const [centre] = await rows(conn, `SELECT cost_center_id FROM cost_centers WHERE org_id = ? LIMIT 1`, [orgId]);
    location = await addLocation(c(), orgId, { location_name: 'Stores', cost_center_id: centre.cost_center_id });
  });
});

afterAll(async () => {
  await conn?.end();
});

describe('the tie report, before anything posts', () => {
  it('the records behind each control account equal the trial balance to the cent', async () => {
    const r = await inBooks(() => checkOpening(c(), orgId, opening()));
    expect(r.ties).toBe(true);
    expect(r.totals).toEqual({ debit: '5136.00', credit: '5136.00' });
    expect(r.checks.every((x) => x.ok)).toBe(true);
    const by = Object.fromEntries(r.accounts.map((a) => [a.account_number, [a.trial_balance, a.behind_it, a.difference]]));
    expect(by).toEqual({
      '1200': ['36.00', '36.00', '0.00'],
      '1500': ['5100.00', '5100.00', '0.00'],
      '1510': ['-300.00', '-300.00', '0.00'],
      '1100': ['0.00', '0.00', '0.00'],
      '2000': ['-68.27', '-68.27', '0.00'],
      '3000': ['-4767.73', null, null],
    });
    expect(await rows(conn, `SELECT 1 FROM journal_entries WHERE org_id = ?`, [orgId])).toEqual([]);
  });

  it('a cent off on payables fails, naming the account and the difference', async () => {
    const tb = opening().trial_balance.map((r) =>
      r.name === 'Accounts Payable (A/P)' ? { ...r, credit: '68.28' } : r.name === 'Opening Balance Equity' ? { ...r, credit: '4767.72' } : r,
    );
    const r = await inBooks(() => checkOpening(c(), orgId, opening({ trial_balance: tb })));
    expect(r.ties).toBe(false);
    expect(r.checks.find((x) => x.check === 'control_accounts')).toMatchObject({ ok: false, what: expect.stringContaining('2000 Accounts payable: $-68.28 on the trial balance, $-68.27 behind it (open bills), $-0.01 apart.') });
    expect(r.checks.find((x) => x.check === 'balanced')!.ok).toBe(true);
  });

  it('an unbalanced trial balance, an unmapped account and a payable with no bills each fail', async () => {
    const unbalanced = opening({ trial_balance: opening().trial_balance.map((r) => (r.name === 'Inventory Asset' ? { ...r, debit: '36.01' } : r)) });
    expect((await inBooks(() => checkOpening(c(), orgId, unbalanced))).checks.find((x) => x.check === 'balanced')).toMatchObject({ ok: false, what: 'Debits $5136.01, credits $5136.00: $0.01 apart.' });
    const unmapped = opening({ trial_balance: [...opening().trial_balance, { code: 'Undeposited Funds', name: 'Undeposited Funds' }] });
    const u = await inBooks(() => checkOpening(c(), orgId, unmapped));
    expect(u.ties).toBe(false);
    expect(u.unmapped).toEqual([{ row: 6, code: 'Undeposited Funds', name: 'Undeposited Funds' }]);
    const noBills = await inBooks(() => checkOpening(c(), orgId, opening({ open_bills: [] })));
    expect(noBills.checks.find((x) => x.check === 'control_accounts')).toMatchObject({ ok: false, what: expect.stringContaining('$-68.27 on the trial balance, $0.00 behind it') });
  });

  it('a row that is a debit and a credit (a total row) and a bill dated after the cut-over are problems', async () => {
    const r = await inBooks(() =>
      checkOpening(c(), orgId, opening({ trial_balance: [...opening().trial_balance, { name: 'TOTAL', debit: '5136.00', credit: '5136.00', account_id: acct['3000'] }], open_bills: [{ ...GREEN_BUTTON, date: '2025-01-02' }] })),
    );
    expect(r.problems).toEqual([
      { section: 'trial_balance', row: 6, problem: 'TOTAL: a row is a debit or a credit, not both (a total row is left out).' },
      { section: 'open_bills', row: 1, problem: 'Green Button bill-mapping example is dated 2025-01-02, after the cut-over.' },
    ]);
  });

  it('a month end only; and books with an entry on or before the cut-over cannot open there', async () => {
    await expect(inBooks(() => checkOpening(c(), orgId, opening({ as_of: '2024-12-30' })))).rejects.toThrow(/a month end \(2024-12-30 is not\)/);
    const [l] = await rows(conn, `SELECT account_id FROM gl_accounts WHERE org_id = ? AND account_number = '1000'`, [lateOrg]);
    const [e] = await rows(conn, `SELECT account_id FROM gl_accounts WHERE org_id = ? AND account_number = '3000'`, [lateOrg]);
    await inBooks(() => postEntry(c(), lateOrg, { postingDate: '2024-06-30', memo: 'Before the cut-over', lines: [{ accountId: l.account_id, debit: '1.00' }, { accountId: e.account_id, credit: '1.00' }] }), () => lateOrg);
    const r = await inBooks(() => checkOpening(c(), lateOrg, { as_of: AS_OF, source_system: 'other', trial_balance: [{ name: 'Cash', debit: '1.00', account_id: l.account_id }, { name: 'Equity', credit: '1.00', account_id: e.account_id }] }), () => lateOrg);
    expect(r.checks.find((x) => x.check === 'nothing_before')).toMatchObject({ ok: false, what: expect.stringContaining('1 entry is and 0 stock moves are dated on or before 2024-12-31') });
    await expect(
      inBooks(() => importOpening(c(), lateOrg, userId, { as_of: AS_OF, source_system: 'other', trial_balance: [{ name: 'Cash', debit: '1.00', account_id: l.account_id }, { name: 'Equity', credit: '1.00', account_id: e.account_id }] }), () => lateOrg),
    ).rejects.toBeInstanceOf(OpeningError);
    expect(await rows(conn, `SELECT 1 FROM opening_balances WHERE org_id = ?`, [lateOrg])).toEqual([]);
  });
});

describe('posting the opening', () => {
  let out: Awaited<ReturnType<typeof importOpening>>;

  it('one opening entry at the cut-over; the books there equal the trial balance, payables, register and stock', async () => {
    out = await inBooks(() => importOpening(c(), orgId, userId, opening()));
    expect(out.report.checks.find((x) => x.check === 'books_after')).toMatchObject({ ok: true });
    const [e] = await rows(conn, `SELECT posting_date::text AS d, is_opening FROM journal_entries WHERE entry_id = ?`, [out.entry_id]);
    expect({ ...e, is_opening: Boolean(e.is_opening) }).toEqual({ d: AS_OF, is_opening: true });
    const tb = await inBooks(() => trialBalance(c(), orgId, AS_OF));
    expect(Object.fromEntries(tb.rows.map((r) => [r.account_number, r.balance]))).toEqual({ '1200': '36.00', '1500': '5100.00', '1510': '-300.00', '2000': '-68.27', '3000': '-4767.73' });
    const [bill] = (await inBooks(() => listDocuments(c(), orgId, 'bill'))).filter((b) => b.number === GREEN_BUTTON.number);
    expect(bill).toMatchObject({ vendor_name: 'Imaginary Power & Light', total: '68.27', open: '68.27', entry_id: out.entry_id });
    const assets = await inBooks(() => listAssets(c(), orgId, AS_OF));
    expect(assets.assets[0]).toMatchObject({ asset_name: PUB946, accumulated: '300.00', net_book_value: '4800.00', depreciated_through: AS_OF });
    expect(assets.reconciliation.map((r) => r.difference)).toEqual(['0.00', '0.00']);
    const stock = await inBooks(() => onHand(c(), orgId, AS_OF));
    expect(stock.stock[0]).toMatchObject({ quantity: '4.000000', value: '36.00', kg_co2e: '36.000', average_cost: '9.00000000' });
    expect(stock.reconciliation).toEqual([{ account_id: acct['1200'], stock_value: '36.00', ledger_balance: '36.00', difference: '0.00' }]);
    // The stock's carbon sits on its account, as a receipt's does.
    const [kg] = await rows(conn, `SELECT SUM(kg_co2e)::text AS kg FROM journal_lines WHERE entry_id = ? AND account_id = ?`, [out.entry_id, acct['1200']]);
    expect(Number(kg.kg)).toBe(36);
  });

  it('the opening reads back as it came and still ties', async () => {
    const o = (await inBooks(() => openingOf(c(), orgId)))!;
    expect(o).toMatchObject({ as_of: AS_OF, source_system: 'quickbooks', ties_now: true, differences: [], brought_in: { bills: 1, invoices: 0, assets: 1, stock: 1 } });
    expect(o.lines.map((l) => [l.name, l.account_number, l.debit, l.credit])).toEqual([
      ['Inventory Asset', '1200', '36.00', '0.00'],
      ['Plant and equipment', '1500', '5100.00', '0.00'],
      ['Accumulated depreciation', '1510', '0.00', '300.00'],
      ['Accounts Payable (A/P)', '2000', '0.00', '68.27'],
      ['Opening Balance Equity', '3000', '0.00', '4767.73'],
    ]);
  });

  it('nothing else posts on or before the cut-over; an opening is never changed, reversed, repeated or voided', async () => {
    await expect(
      inBooks(() => postEntry(c(), orgId, { postingDate: AS_OF, memo: 'Late', lines: [{ accountId: acct['1000'], debit: '1.00' }, { accountId: acct['3000'], credit: '1.00' }] })),
    ).rejects.toThrow(/these books start after 2024-12-31/);
    await expect(inBooks(() => reverseEntry(c(), orgId, out.entry_id, '2025-01-01'))).rejects.toThrow(/This is the opening: it is never reversed/);
    await expect(inBooks(() => conn.query(`UPDATE opening_lines SET debit = 37 WHERE org_id = ? AND line_no = 1`, [orgId]))).rejects.toThrow(/an opening never changes/);
    const again = await inBooks(() => checkOpening(c(), orgId, opening()));
    expect(again.checks.find((x) => x.check === 'one_opening')).toMatchObject({ ok: false });
    const [bill] = await rows(conn, `SELECT bill_id FROM bills WHERE org_id = ? AND opening_id IS NOT NULL`, [orgId]);
    await expect(inBooks(() => voidDocument(c(), orgId, 'bill', bill.bill_id, '2025-01-05'))).rejects.toThrow(/came in open at the cut-over/);
  });

  it('after the cut-over the books go on from it: the bill is paid, depreciation continues at $25 a month to exactly $5,100, stock issues at $9', async () => {
    const [bill] = await rows(conn, `SELECT bill_id, vendor_id FROM bills WHERE org_id = ? AND opening_id IS NOT NULL`, [orgId]);
    const bank = (await inBooks(() => addBankAccount(c(), orgId, { account_name: 'Checking', gl_account_id: acct['1000'], currency: 'USD' }))).bank_account_id;
    await inBooks(() =>
      recordPayment(c(), orgId, userId, { direction: 'out', vendor_id: bill.vendor_id, bank_account_id: bank, payment_date: '2025-01-05', amount: '68.27', allocations: [{ bill_id: bill.bill_id, amount: '68.27' }] }),
    );
    expect((await inBooks(() => listDocuments(c(), orgId, 'bill', bill.bill_id)))[0].open).toBe('0.00');
    expect(await balance('2000')).toBe('0.00');

    const year = await inBooks(() => runDepreciation(c(), orgId, { through: '2025-12-31' }));
    expect(year.entries).toHaveLength(12);
    expect(new Set(year.entries.map((e) => e.total))).toEqual(new Set(['25.00']));
    expect(await balance('1510')).toBe('-600.00');
    await inBooks(async () => {
      for (let y = 2026; y <= 2040; y++) await openFiscalYear(c(), orgId, y);
    });
    await inBooks(() => runDepreciation(c(), orgId, { through: '2045-12-31' }));
    expect(await balance('1510')).toBe('-5100.00');
    const [asset] = await rows(conn, `SELECT asset_id FROM assets WHERE org_id = ? AND opening_id IS NOT NULL`, [orgId]);
    const d = (await inBooks(() => assetDetail(c(), orgId, asset.asset_id)))!;
    expect(d.management[0]).toMatchObject({ period_start: '2024-01-01', period_end: AS_OF, amount: '300.00', posted: true });
    expect(d.management.at(-1)).toMatchObject({ period_end: '2040-12-31', cumulative: '5100.00' });
    expect(d.management).toHaveLength(1 + 192);

    const [centre] = await rows(conn, `SELECT cost_center_id FROM cost_centers WHERE org_id = ? LIMIT 1`, [orgId]);
    const issue = await inBooks(() => recordMove(c(), orgId, userId, { kind: 'issue', move_date: '2025-01-15', item_id: item, location_id: location, quantity: 2, cost_center_id: centre.cost_center_id }));
    const [m] = await rows(conn, `SELECT value::text AS value, kg_co2e::text AS kg FROM stock_moves WHERE move_id = ?`, [issue.move_id]);
    expect(m).toEqual({ value: '-18.00', kg: '-18.000' });
  });
});

describe('an open invoice, in euros', () => {
  it("Peppol's base example Snippet1, open at the November month end: receivables 1,656.25 EUR, its VAT and sales beside it", async () => {
    const as_of = '2017-11-30';
    const body: OpeningInput = {
      as_of,
      source_system: 'other',
      trial_balance: [
        { name: 'Accounts receivable', debit: BASE_EXAMPLE.payableAmount, account_id: eurAcct['1100'] },
        { name: 'VAT payable', credit: BASE_EXAMPLE.taxAmount, account_id: eurAcct['2300'] },
        { name: 'Sales', credit: BASE_EXAMPLE.taxExclusiveAmount, account_id: eurAcct['4000'] },
      ],
      open_invoices: [{ customer_name: BASE_EXAMPLE.customer, number: BASE_EXAMPLE.id, date: BASE_EXAMPLE.issueDate, due_date: BASE_EXAMPLE.dueDate, open_amount: BASE_EXAMPLE.payableAmount }],
    };
    const report = await inBooks(() => checkOpening(c(), eurOrg, body), () => eurOrg);
    expect(report.ties).toBe(true);
    expect(report.notes).toEqual([expect.stringContaining("Income and expense to the cut-over come in")]);
    await inBooks(() => importOpening(c(), eurOrg, userId, body), () => eurOrg);
    const [inv] = await inBooks(() => listDocuments(c(), eurOrg, 'invoice'), () => eurOrg);
    expect(inv).toMatchObject({ number: 'Snippet1', currency: 'EUR', total: '1656.25', open: '1656.25', customer_name: 'BuyerTradingName AS' });
    const [line] = await rows(conn, `SELECT DISTINCT currency FROM journal_lines WHERE org_id = ?`, [eurOrg]);
    expect(line.currency).toBe('EUR');
  });
});

describe("the accountant's year-end set, from the opening on", () => {
  it('FY2024 holds the opening alone: every line from source OPENING, its trial balance ending at the opening', async () => {
    const y = await inBooks(() => yearEnd(c(), orgId, 'owner', 2024));
    // Control totals are per currency (Phase 9a): this organisation keeps dollars only.
    expect(y.control).toMatchObject({
      lines: 5,
      by_currency: [{ currency: 'USD', lines: 5, debits: '5136.00', credits: '5136.00' }],
      nonbalancing_entries: [],
      accounts_missing_from_trial_balance: [],
      roll_forward_differences: [],
    });
    expect(y.control.by_source).toEqual([{ source: 'OPENING', currency: 'USD', lines: 5, net: '0.00' }]);
    const gl = y.files.find((f) => f.name === 'GL_Detail_20240101_20241231.txt')!.text.split('\r\n');
    expect(gl[0]).toBe(GL_DETAIL_FIELDS.join('|'));
    expect(gl[1].split('|').slice(4, 13)).toEqual(['OPENING', `ORG${orgId}`, '20241231', '2024', 'M12', '1200', '36.00', 'D', 'USD']);
  });

  it('FY2025 rolls forward from it: beginning plus the year equals the end for every account, every entry balances', async () => {
    const y = await inBooks(() => yearEnd(c(), orgId, 'owner', 2025));
    expect(y.control).toMatchObject({ nonbalancing_entries: [], accounts_missing_from_trial_balance: [], roll_forward_differences: [] });
    const tb = Object.fromEntries(
      y.files.find((f) => f.name === 'Trial_Balance_20250101_20251231.txt')!.text.trim().split('\r\n').slice(1).map((r) => r.split('|')).map((r) => [r[0], [r[5], r[7]]]),
    );
    expect(tb['1510']).toEqual(['-300.00', '-600.00']);
    expect(tb['2000']).toEqual(['-68.27', '0.00']);
    expect(tb['1200']).toEqual(['36.00', '18.00']);
    const assets = csvRows(y.files.find((f) => f.name === 'Fixed_Asset_Schedule.csv')!.text);
    expect(assets[1].slice(1, 11)).toEqual([PUB946, '', '2024-01-01', '5100.00', '300.00', '300.00', '', '', '600.00', '4500.00']);
    expect(y.files.find((f) => f.name === 'Vendor_Totals.csv')!.text).toContain('Imaginary Power & Light,,0.00,68.27');
    expect(y.files.map((f) => f.name)).toEqual([
      'README.txt', 'GL_Detail_20250101_20251231.txt', 'Trial_Balance_20250101_20251231.txt', 'Chart_Of_Accounts.txt', 'Source_Listing.txt', 'User_Listing.txt',
      'Business_Unit_Listing.txt', 'Segment01_Listing.txt', 'Segment02_Listing.txt', 'Fixed_Asset_Schedule.csv', 'Vendor_Totals.csv', 'Cash_Flow.csv',
    ]);
  });
});
