/**
 * The Books screens of Phases 3 to 8, end to end on fresh accounts (the
 * shared seed stays read-only):
 *
 *  B1  the owner adds the plant's accountant on People
 *  B2  an opening a cent off on payables is refused, then the tied one posts
 *  B3  the accountant's year-end set downloads as a ZIP
 *  B4  the owner closes a month, reopens it with a reason (Phase 9a), and the
 *      books' history keeps both
 *  B5  Phase 10a: a vendor and the Green Button Alliance's example bill
 *      ($68.27, four charges) entered on Bills and payments, then paid from
 *      the bank and allocated, so nothing is left open
 *  B6  Phase 10a: the OFX 2.0.1 specification's example statement brought in
 *      on Bank, and its cheque 1000 ($200.00) matched to the payment it is
 *  B7  the owner closes 2024 on the seeded books and reopens it with a reason
 *      (Phase 9b). The profit that moves is the one the books already show.
 *  B8  Phase 11: Peppol BIS Billing 3.0's base-example invoice kept on
 *      Documents, reviewed beside its original, its supplier added as a
 *      vendor, each line given an account, saved and approved; then the
 *      same supplier's Allowance-example invoice opens with every account
 *      already filled from that bill, and is approved with nothing picked
 *  B9  pilot fix: WV0661's first ITAC recommendation (DOE ITAC) weighed on
 *      Projects at 7% over 10 years; the screen shows the route's own net
 *      present value, payback and cost per tonne avoided
 *
 * The opening is the published example F51 uses through the routes (the
 * Green Button example bill open at the cut-over, IRS Publication 946's
 * $5,100 asset with a year depreciated), with equity taking the difference
 * as QuickBooks' Opening Balance Equity does.
 */
import { readFileSync } from 'node:fs';
import type { Api, ApiUser } from '../support/api';
import { buildBooks } from '../support/books';
import { expect, test } from '../support/fixtures';
import { open } from '../support/ui';
import { WV0661 } from '../../fixtures/wv0661';
import { booksMoney, booksNumber } from '../../../lib/books/format';

const NAV = { timeout: 60_000 };

/** The user's books, set up with a 2025 year to post into. */
async function books(api: Api, user: ApiUser): Promise<Record<string, number>> {
  const as = api.as(user.token);
  await as.post('/api/books');
  await as.post('/api/books/periods', { year: 2025 });
  const acct: Record<string, number> = {};
  for (const a of (await as.get<{ accounts: Array<{ account_id: number; account_number: string }> }>('/api/books/accounts')).accounts) acct[a.account_number] = a.account_id;
  return acct;
}

/** QuickBooks' trial balance report as CSV, payables and equity as given. */
const trialBalance = (ap: string, equity: string) =>
  [
    'Account number,Account,Debit,Credit',
    '1500,Plant and equipment,"5,100.00",',
    '1510,Accumulated depreciation,,300.00',
    `2000,Accounts Payable (A/P),,${ap}`,
    `3000,Opening Balance Equity,,"${Number(equity).toLocaleString('en-US', { minimumFractionDigits: 2 })}"`,
  ].join('\r\n');
const OPEN_BILLS = ['Vendor,Num,Date,Open balance', 'Imaginary Power & Light,Green Button bill-mapping example,12/10/2024,68.27'].join('\r\n');
const ASSETS = [
  'Asset,Acquired,Cost,Life in months,Accumulated depreciation,Months depreciated',
  '"IRS Publication 946 (2025): $5,100 over 17 years",01/01/2024,5100.00,204,300.00,12',
].join('\r\n');
const csv = (name: string, text: string) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });

test.describe('Books, Phases 3 to 8', () => {
  test('B1 the owner adds the plant\'s accountant on People', async ({ api, newUser, signIn }) => {
    const owner = await newUser('books-owner');
    const accountant = await newUser('books-accountant');
    await books(api, owner);
    const { page } = await signIn(owner);
    await open(page, '/books/people', { ready: 'Who is in the organisation' });

    await page.getByLabel("Their account's email").fill(accountant.email);
    await expect(page.getByLabel('As', { exact: true })).toHaveValue('accountant');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByText(`${accountant.email} added as accountant.`)).toBeVisible(NAV);
    const row = page.getByRole('row').filter({ hasText: accountant.email });
    await expect(row.getByRole('combobox')).toHaveValue('accountant');

    const members = (await api.as(owner.token).get<{ members: Array<{ email: string; org_role: string }> }>('/api/orgs/members')).members;
    expect(members.find((m) => m.email === accountant.email)?.org_role).toBe('accountant');
    const theirs = await api.as(accountant.token).get<{ orgs: Array<{ org_role: string }> }>('/api/orgs');
    expect(theirs.orgs.map((o) => o.org_role)).toContain('accountant');
  });

  test('B2 an opening a cent off on payables is refused, then the tied one posts', async ({ api, newUser, signIn }) => {
    const owner = await newUser('books-opening');
    await books(api, owner);
    const { page } = await signIn(owner);
    await open(page, '/books/opening', { ready: 'Check the opening' });

    await page.getByLabel('Cut-over (a month end)').fill('2024-12-31');
    const files = page.getByLabel('CSV file');
    await files.nth(0).setInputFiles(csv('trial-balance.csv', trialBalance('68.28', '4731.72')));
    await files.nth(1).setInputFiles(csv('open-bills.csv', OPEN_BILLS));
    await files.nth(2).setInputFiles(csv('fixed-assets.csv', ASSETS));
    // Each row found its account by number.
    await expect(page.getByLabel('Account in these books for Accounts Payable (A/P)')).not.toHaveValue('');

    await page.getByRole('button', { name: 'Check the opening' }).click();
    await expect(page.getByText('It does not tie.')).toBeVisible(NAV);
    const payables = page.getByRole('table', { name: 'By account' }).getByRole('row').filter({ hasText: /^2000 / });
    await expect(payables).toContainText('0.01');
    await expect(page.getByRole('button', { name: 'Post the opening' })).toBeDisabled();
    expect((await api.as(owner.token).get<{ opening: unknown }>('/api/books/opening')).opening).toBeNull();

    await files.nth(0).setInputFiles(csv('trial-balance.csv', trialBalance('68.27', '4731.73')));
    await page.getByRole('button', { name: 'Check the opening' }).click();
    await expect(page.getByText('It ties.')).toBeVisible(NAV);
    await page.getByRole('button', { name: 'Post the opening' }).click();
    await expect(page.getByText('The opening is posted.')).toBeVisible(NAV);
    await expect(page.getByText('The books still equal the opening.')).toBeVisible();

    const o = (await api.as(owner.token).get<{ opening: any }>('/api/books/opening')).opening;
    expect(o).toMatchObject({ as_of: '2024-12-31', source_system: 'quickbooks', ties_now: true, brought_in: { bills: 1, assets: 1 } });
  });

  test('B3 the accountant\'s year-end set downloads as a ZIP', async ({ api, newUser, signIn }) => {
    const owner = await newUser('books-yearend');
    const acct = await books(api, owner);
    const as = api.as(owner.token);
    await as.post('/api/books/opening', {
      as_of: '2024-12-31',
      source_system: 'quickbooks',
      trial_balance: [
        { name: 'Plant and equipment', debit: '5100.00', account_id: acct['1500'] },
        { name: 'Accumulated depreciation', credit: '300.00', account_id: acct['1510'] },
        { name: 'Accounts Payable (A/P)', credit: '68.27', account_id: acct['2000'] },
        { name: 'Opening Balance Equity', credit: '4731.73', account_id: acct['3000'] },
      ],
      open_bills: [{ vendor_name: 'Imaginary Power & Light', number: 'Green Button bill-mapping example', date: '2024-12-10', open_amount: '68.27' }],
      assets: [
        { asset_name: 'IRS Publication 946 (2025): $5,100 over 17 years', acquired_on: '2024-01-01', cost: '5100.00', method: 'straight_line', life_months: 204, accumulated_depreciation: '300.00', months_depreciated: 12 },
      ],
    });
    await as.post('/api/books/depreciation-runs', { through: '2025-12-31' });

    const { page } = await signIn(owner);
    await open(page, '/books/outputs', { ready: 'Download the year-end ZIP' });
    await page.getByLabel('Year', { exact: true }).selectOption('2025');
    await expect(page.getByText('Year-end set for the accountant · fiscal year 2025')).toBeVisible(NAV);

    const download = page.waitForEvent('download', NAV);
    await page.getByRole('button', { name: 'Download the year-end ZIP' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/\.zip$/);
    const zip = readFileSync((await file.path())!);
    expect(zip.subarray(0, 4).toString('hex')).toBe('504b0304');
    // Twelve files, as F51 reads them through the route. Cash_Flow.csv is the one past the ADS set.
    const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    expect(zip.readUInt16LE(end + 10)).toBe(12);
  });

  test('B4 the owner closes a month, reopens it with a reason, and the history keeps both', async ({ api, newUser, signIn }) => {
    const owner = await newUser('books-months');
    await books(api, owner);
    const { page } = await signIn(owner);
    await open(page, '/books/history', { ready: 'Months' });

    // The month's own row (a history row starts with its time).
    const january = page.getByRole('row').filter({ hasText: /^January 2025/ });
    await january.getByRole('button', { name: 'Close' }).click();
    await expect(january).toContainText('Closed', NAV);
    await january.getByRole('button', { name: 'Reopen' }).click();
    const reopen = page.getByRole('button', { name: 'Reopen', exact: true }).last();
    await expect(reopen).toBeDisabled();
    await page.getByLabel('Why reopen January 2025?').fill('utility re-bill for January');
    await reopen.click();
    await expect(january).toContainText('Open', NAV);

    const history = page.getByRole('row').filter({ hasText: 'Reopened January 2025' });
    await expect(history).toContainText('utility re-bill for January', NAV);
    await expect(page.getByRole('row').filter({ hasText: 'Closed January 2025' })).toBeVisible();
    const events = (await api.as(owner.token).get<{ events: Array<{ action: string; reason: string | null }> }>('/api/books/events?action=period.reopened')).events;
    expect(events).toEqual([expect.objectContaining({ reason: 'utility re-bill for January' })]);
  });

  test('B5 a bill entered on Bills and payments, paid from the bank and allocated', async ({ api, newUser, signIn }) => {
    const owner = await newUser('books-bills');
    await books(api, owner);
    const as = api.as(owner.token);
    await as.post('/api/books/periods', { year: 2024 });
    const cash = (await as.get<{ accounts: Array<{ account_id: number; account_number: string }> }>('/api/books/accounts')).accounts.find((a) => a.account_number === '1000')!;
    await as.post('/api/books/bank-accounts', { account_name: 'Checking', gl_account_id: cash.account_id });
    const { page } = await signIn(owner);
    await open(page, '/books/payables', { ready: 'Add a vendor' });

    const vendor = page.getByRole('form', { name: 'Add a vendor' });
    await vendor.getByLabel('Name', { exact: true }).fill('Imaginary Power & Light');
    await vendor.getByRole('button', { name: 'Add the vendor' }).click();
    await expect(vendor.getByText('Imaginary Power & Light added.')).toBeVisible(NAV);

    // The Green Button Alliance's example bill, charge by charge as it prints them.
    const bill = page.getByRole('form', { name: 'Enter a bill' });
    await bill.getByLabel('Vendor', { exact: true }).selectOption({ label: 'Imaginary Power & Light' });
    await bill.getByLabel('Number', { exact: true }).fill('Green Button bill-mapping example');
    await bill.getByLabel('Date', { exact: true }).fill('2024-12-10');
    const charges: Array<[string, string, string]> = [
      ['5200', 'Current Service', '56.52'],
      ['5220', 'Environmental Compliance Cost', '4.82'],
      ['5220', 'Municipal Franchise Fee', '1.88'],
      ['5220', 'Sales Tax', '5.05'],
    ];
    for (let i = 1; i < charges.length; i++) await bill.getByRole('button', { name: 'Add a row' }).click();
    for (const [i, [account, description, amount]] of charges.entries()) {
      const row = `Lines, row ${i + 1}: `;
      const select = bill.getByLabel(`${row}Account`);
      const value = await select.locator('option', { hasText: new RegExp(`^${account} `) }).getAttribute('value');
      await select.selectOption(value!);
      await bill.getByLabel(`${row}Description`).fill(description);
      await bill.getByLabel(`${row}Amount`).fill(amount);
    }
    await bill.getByRole('button', { name: 'Post the bill' }).click();
    await expect(bill.getByText('Bill posted.')).toBeVisible(NAV);
    const billRow = page.getByRole('row').filter({ hasText: 'Green Button bill-mapping example' });
    await expect(billRow).toContainText('$68.27', NAV);

    const pay = page.getByRole('form', { name: 'Record a payment or a receipt' });
    await pay.getByLabel('Vendor (paid out) (optional)').selectOption({ label: 'Imaginary Power & Light' });
    await pay.getByLabel('Bank account', { exact: true }).selectOption({ label: 'Checking (USD)' });
    await pay.getByLabel('Date', { exact: true }).fill('2024-12-20');
    await pay.getByLabel('Amount', { exact: true }).fill('68.27');
    const target = pay.getByLabel('What it settles, row 1: Bill');
    const open68 = await target.locator('option', { hasText: 'Green Button bill-mapping example' }).getAttribute('value');
    await target.selectOption(open68!);
    await pay.getByLabel('What it settles, row 1: Amount').fill('68.27');
    await pay.getByRole('button', { name: 'Record it' }).click();
    await expect(pay.getByText('Recorded.')).toBeVisible(NAV);
    await expect(billRow.getByRole('cell').nth(4)).toHaveText('$0.00', NAV);

    const bills = (await as.get<{ bills: Array<{ number: string; total: string; open: string }> }>('/api/books/bills')).bills;
    expect(bills.find((b) => b.number === 'Green Button bill-mapping example')).toMatchObject({ total: '68.27', open: '0.00' });
  });

  test('B6 the OFX example statement brought in on Bank, its cheque matched to the payment', async ({ api, newUser, signIn }) => {
    const owner = await newUser('books-bank');
    await books(api, owner);
    const as = api.as(owner.token);
    await as.post('/api/books/periods', { year: 1999 });
    const cash = (await as.get<{ accounts: Array<{ account_id: number; account_number: string }> }>('/api/books/accounts')).accounts.find((a) => a.account_number === '1000')!;
    const bank = (await as.post<{ bank_account: { bank_account_id: number } }>('/api/books/bank-accounts', { account_name: 'Checking', gl_account_id: cash.account_id })).bank_account
      .bank_account_id;
    // The cheque the statement shows, recorded as a payment (the example names no payee: the Peppol example's supplier stands in, as F40 does).
    const vendor = (await as.post<{ vendor: { id: number } }>('/api/books/vendors', { name: 'SupplierTradingName Ltd.' })).vendor.id;
    await as.post('/api/books/payments', { direction: 'out', vendor_id: vendor, bank_account_id: bank, payment_date: '1999-10-04', amount: '200.00', reference: '1000' });
    const { page } = await signIn(owner);
    await open(page, '/books/bank', { ready: 'Bring in a statement for Checking' });

    const upload = page.getByRole('form', { name: 'Bring in a statement for Checking' });
    await upload.getByLabel('File').setInputFiles({
      name: 'ofx-2.0.1-stmtrs-example.xml',
      mimeType: 'application/xml',
      buffer: readFileSync('tests/fixtures/standards/ofx-2.0.1-stmtrs-example.xml'),
    });
    await upload.getByRole('button', { name: 'Bring it in' }).click();
    await expect(upload.getByText(/lines? brought in/)).toBeVisible(NAV);

    const cheque = page.getByRole('row').filter({ hasText: 'cheque 1000' });
    await cheque.getByRole('button', { name: 'Match' }).click();
    const match = page.getByRole('form', { name: /^Match/ });
    const payment = match.getByLabel('Payment (optional)');
    const value = await payment.locator('option', { hasText: '$200.00' }).getAttribute('value');
    await payment.selectOption(value!);
    await match.getByRole('button', { name: 'Match', exact: true }).click();
    await expect(cheque).toContainText('matched', NAV);
  });

  test('B7 the owner closes the seeded year and reopens it', async ({ api, newUser, signIn }) => {
    test.setTimeout(360_000);
    const owner = await newUser('books-close');
    const as = api.as(owner.token);
    await buildBooks(as);
    const closeMonths = async (year: number) => {
      const periods = (await as.get<{ periods: Array<{ period_id: number; starts_on: string }> }>('/api/books/periods')).periods.filter((p) => p.starts_on.startsWith(String(year)));
      for (const p of periods) await as.put(`/api/books/periods/${p.period_id}`, { closed: true });
    };
    for (;;) {
      const preview = await as.get<{ blockers: string[] }>('/api/books/year-close?fiscal_year=2024');
      const earlier = preview.blockers.map((b) => /^Close (\d{4}) first/.exec(b)?.[1]).find((y) => y);
      if (!earlier) break;
      await closeMonths(Number(earlier));
      await as.post('/api/books/year-close', { fiscal_year: Number(earlier) });
    }
    await closeMonths(2024);
    const pnl = (await as.get<{ statements: Array<{ currency: string; net_income: string }> }>('/api/books/reports/profit-and-loss?from=2024-01-01&to=2024-12-31')).statements.find(
      (s) => s.currency === 'USD',
    )!;
    const { page } = await signIn(owner);
    await open(page, '/books/statements', { ready: 'Profit and loss' });
    await page.getByLabel('Year').selectOption('2024');
    const closing = await as.get<{ entries: Array<{ currency: string; net_income: string }> }>('/api/books/year-close?fiscal_year=2024');
    expect(closing.entries.find((e) => e.currency === 'USD')?.net_income).toBe(pnl.net_income);
    await expect(page.getByRole('button', { name: 'Close 2024' })).toBeEnabled(NAV);
    await page.getByRole('button', { name: 'Close 2024' }).click();
    await expect(page.getByLabel('Reason for reopening')).toBeVisible(NAV);
    await page.getByLabel('Reason for reopening').fill('a late utility bill for 2024');
    await page.getByRole('button', { name: 'Reopen 2024' }).click();
    await expect(page.getByRole('button', { name: 'Close 2024' })).toBeVisible(NAV);
  });

  test("B8 a Peppol invoice reviewed beside its original and approved; the supplier's next invoice needs no account picked", async ({ api, newUser, signIn }) => {
    const owner = await newUser('books-inbox');
    const acct = await books(api, owner);
    const as = api.as(owner.token);
    await as.post('/api/books/periods', { year: 2017 });
    const peppol = (name: string) => ({ name, mimeType: 'application/xml', buffer: readFileSync(`tests/fixtures/standards/peppol/${name}`) });
    const goods = String(acct['5000']);
    const { page } = await signIn(owner);
    await open(page, '/books/documents', { ready: 'Keep a file' });

    await page.getByLabel('File to keep').setInputFiles(peppol('base-example.xml'));
    await expect(page.getByText('base-example.xml is kept and read as a bill.', { exact: false })).toBeVisible(NAV);
    const first = page.getByRole('region', { name: 'Review base-example.xml' });
    await expect(first.getByLabel('The text of base-example.xml')).toContainText('<cbc:ID>Snippet1</cbc:ID>', NAV);
    await expect(first.getByLabel('Number', { exact: true })).toHaveValue('Snippet1');
    await first.getByRole('button', { name: 'Add them as a vendor' }).click();
    await expect(first.getByLabel('Vendor', { exact: true })).not.toHaveValue('', NAV);
    const lines = await first.getByLabel(/^Line \d+, Account$/).count();
    expect(lines).toBe(4);
    for (let i = 1; i <= lines; i++) await first.getByLabel(`Line ${i}, Account`).selectOption(goods);
    await expect(first.getByRole('button', { name: 'Approve and post' })).toBeDisabled();
    await first.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(first.getByText('Saved.', { exact: true })).toBeVisible(NAV);
    await first.getByRole('button', { name: 'Approve and post' }).click();
    await expect(page.getByText('Approved: bill Snippet1 posted.')).toBeVisible(NAV);
    await expect(page.getByRole('row').filter({ hasText: 'base-example.xml' })).toContainText('Approved: bill posted, 4 lines', NAV);

    // The same supplier (tax id GB1232434): the vendor and every account come from the first bill.
    await page.getByLabel('File to keep').setInputFiles(peppol('Allowance-example.xml'));
    const second = page.getByRole('region', { name: 'Review Allowance-example.xml' });
    const vendor = (await as.get<{ vendors: Array<{ id: number; name: string }> }>('/api/books/vendors')).vendors.find((v) => v.name === 'SupplierTradingName Ltd.')!;
    await expect(second.getByLabel('Vendor', { exact: true })).toHaveValue(String(vendor.id), NAV);
    const more = await second.getByLabel(/^Line \d+, Account$/).count();
    expect(more).toBeGreaterThan(0);
    for (let i = 1; i <= more; i++) await expect(second.getByLabel(`Line ${i}, Account`)).toHaveValue(goods);
    await expect(second.getByText('account and cost centre from this vendor\u2019s last bill', { exact: false }).first()).toBeVisible();
    await second.getByRole('button', { name: 'Approve and post' }).click();
    await expect(page.getByText('Approved: bill Snippet1 posted.')).toBeVisible(NAV);

    const bills = (await as.get<{ bills: Array<{ number: string; total: string; vendor_name: string }> }>('/api/books/bills')).bills;
    expect(bills.map((b) => [b.vendor_name, b.total]).sort()).toEqual([
      ['SupplierTradingName Ltd.', '1656.25'],
      ['SupplierTradingName Ltd.', '6125.00'],
    ]);
  });

  test('B9 an ITAC recommendation weighed on Projects: net present value, payback and cost per tonne', async ({ api, newUser, signIn }) => {
    const owner = await newUser('books-weigh');
    await books(api, owner);
    const as = api.as(owner.token);
    const loaded = (await as.post<{ loaded: Array<{ itac_ref: string; initiative_id: number }> }>('/api/books/initiatives/itac', { assessment: 'WV0661', recommendations: WV0661.recommendations })).loaded;
    const id = loaded.find((l) => l.itac_ref === 'WV066101')!.initiative_id;
    const name = (await as.get<{ initiatives: Array<{ initiative_id: number; initiative_name: string }> }>('/api/books/initiatives')).initiatives.find((i) => i.initiative_id === id)!.initiative_name;
    const expected = (await as.get<{ economics: { npv: string; payback_years: string | null; cost_per_tonne_avoided: string | null } }>(`/api/books/initiatives/${id}/economics?rate=0.07&years=10`)).economics;

    const { page } = await signIn(owner);
    await open(page, '/books/projects', { ready: 'Initiatives' });
    await page.getByRole('button', { name: `Weigh ${name}` }).click();
    const panel = page.getByRole('region', { name: 'Weigh the initiative' });
    await panel.getByLabel('Discount rate', { exact: true }).fill('0.07');
    await panel.getByLabel('Years', { exact: true }).fill('10');
    await panel.getByRole('button', { name: 'Weigh it' }).click();
    await expect(panel.getByText(booksMoney(expected.npv), { exact: true })).toBeVisible(NAV);
    if (expected.payback_years !== null) await expect(panel).toContainText(`${booksNumber(expected.payback_years, 2)} years`);
    if (expected.cost_per_tonne_avoided !== null) await expect(panel).toContainText(booksMoney(expected.cost_per_tonne_avoided));
    await expect(panel.getByRole('table')).toContainText('discount rate');
  });
});
