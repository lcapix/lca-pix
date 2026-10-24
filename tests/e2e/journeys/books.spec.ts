/**
 * The Books screens of Phases 3 to 8, end to end on fresh accounts (the
 * shared seed stays read-only):
 *
 *  B1  the owner adds the plant's accountant on People
 *  B2  an opening a cent off on payables is refused, then the tied one posts
 *  B3  the accountant's year-end set downloads as a ZIP
 *  B4  the owner closes a month, reopens it with a reason (Phase 9a), and the
 *      books' history keeps both
 *
 * The opening is the published example F51 uses through the routes (the
 * Green Button example bill open at the cut-over, IRS Publication 946's
 * $5,100 asset with a year depreciated), with equity taking the difference
 * as QuickBooks' Opening Balance Equity does.
 */
import { readFileSync } from 'node:fs';
import type { Api, ApiUser } from '../support/api';
import { expect, test } from '../support/fixtures';
import { open } from '../support/ui';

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
    // Eleven files, as F51 reads them through the route.
    const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    expect(zip.readUInt16LE(end + 10)).toBe(11);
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
});
