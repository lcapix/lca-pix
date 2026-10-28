/**
 * F51. Moving a plant over (V2 Phase 8, D17), through the routes against the
 * real database: the onboarding checklist from nothing; an opening checked,
 * refused with its report when a cent is off, then posted; the books going on
 * from it; the readiness check; the accountant's year-end set as a ZIP. The
 * records are the published examples tests/db/opening.test.ts uses (the
 * Green Button example bill open at the cut-over, IRS Publication 946's
 * $5,100 asset with a year depreciated), with equity taking the difference as
 * QuickBooks' Opening Balance Equity does.
 */
import { inflateRawSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { api, expectStatus } from '../support/api';
import { createUser, type TestUser } from '../support/users';

let u: TestUser;
const acct: Record<string, number> = {};
const post = (url: string, json: unknown) => api.post(url, { token: u.token, json });
const get = (url: string) => api.get(url, { token: u.token });

const opening = (ap = '68.27', equity = '4731.73') => ({
  as_of: '2024-12-31',
  source_system: 'quickbooks',
  trial_balance: [
    { name: 'Plant and equipment', debit: '5100.00', account_id: acct['1500'] },
    { name: 'Accumulated depreciation', credit: '300.00', account_id: acct['1510'] },
    { name: 'Accounts Payable (A/P)', credit: ap, account_id: acct['2000'] },
    { name: 'Opening Balance Equity', credit: equity, account_id: acct['3000'] },
  ],
  open_bills: [{ vendor_name: 'Imaginary Power & Light', number: 'Green Button bill-mapping example', date: '2024-12-10', open_amount: '68.27' }],
  assets: [{ asset_name: 'IRS Publication 946 (2025): $5,100 over 17 years', acquired_on: '2024-01-01', cost: '5100.00', method: 'straight_line', life_months: 204, accumulated_depreciation: '300.00', months_depreciated: 12 }],
});

beforeAll(async () => {
  u = await createUser('opening-flow', { company: 'Opening Flow Plating' });
});

describe('F51 moving a plant over', () => {
  it('the onboarding checklist starts with the books not set up', async () => {
    const before = expectStatus(await get('/api/books/onboarding'), 200, 'onboarding').json.onboarding;
    expect(before.done).toBe(false);
    expect(before.steps.find((s: any) => s.step === 'books')).toMatchObject({ done: false });
    expectStatus(await api.post('/api/books', { token: u.token }), 200, 'set up');
    expectStatus(await post('/api/books/periods', { year: 2025 }), 200, 'year');
    for (const a of expectStatus(await get('/api/books/accounts'), 200, 'accounts').json.accounts) acct[a.account_number] = a.account_id;
    const after = expectStatus(await get('/api/books/onboarding'), 200, 'onboarding').json.onboarding;
    expect(after.steps.map((s: any) => [s.step, s.done])).toEqual([
      ['books', true], ['facility', false], ['people', true], ['opening', false], ['first_month', false], ['first_product', false], ['readiness', false],
    ]);
  });

  it('the check finds a cent off on payables; the post is refused with the report (422) and nothing is written', async () => {
    const report = expectStatus(await post('/api/books/opening/check', opening('68.28', '4731.72')), 200, 'check').json.report;
    expect(report.ties).toBe(false);
    expect(report.accounts.find((a: any) => a.account_number === '2000')).toMatchObject({ trial_balance: '-68.28', behind_it: '-68.27', difference: '-0.01' });
    const refused = await post('/api/books/opening', opening('68.28', '4731.72'));
    expect(refused.status).toBe(422);
    expect(refused.json.report.checks.find((c: any) => c.check === 'control_accounts').ok).toBe(false);
    expect(expectStatus(await get('/api/books/opening'), 200, 'opening').json.opening).toBeNull();
  });

  it('a tied opening posts once; the books start after it', async () => {
    const out = expectStatus(await post('/api/books/opening', opening()), 201, 'opening').json.opening;
    expect(out.report.ties).toBe(true);
    const o = expectStatus(await get('/api/books/opening'), 200, 'opening').json.opening;
    expect(o).toMatchObject({ as_of: '2024-12-31', ties_now: true, brought_in: { bills: 1, assets: 1 } });
    const late = await post('/api/books/entries', { posting_date: '2024-12-31', memo: 'late', lines: [{ account_id: acct['1000'], debit: '1.00' }, { account_id: acct['3000'], credit: '1.00' }] });
    expect(late.status).toBe(400);
    expect(late.json.error).toMatch(/these books start after 2024-12-31/);
    expect((await post('/api/books/opening', opening())).status).toBe(422);
  });

  it('readiness says what the records support; the year-end set downloads as a ZIP whose trial balance rolls forward', async () => {
    expectStatus(await post('/api/books/depreciation-runs', { through: '2025-12-31' }), 201, 'depreciation');
    const r = expectStatus(await get('/api/books/readiness?from=2025-01-01&to=2025-12-31'), 200, 'readiness').json.readiness;
    expect(r.capabilities.map((c: any) => c.capability)).toEqual(['forecast_model', 'benchmarks', 'scope_2', 'labour_allocation', 'product_footprint', 'cash']);
    expect(r.gaps.length).toBeGreaterThan(0);
    const json = expectStatus(await get('/api/books/year-end?fiscal_year=2025&format=json'), 200, 'year-end').json;
    expect(json.control).toMatchObject({
      lines: 24,
      by_currency: [expect.objectContaining({ currency: 'USD', lines: 24, debits: '300.00', credits: '300.00' })],
      nonbalancing_entries: [],
      roll_forward_differences: [],
    });
    const zip = await api.get('/api/books/year-end?fiscal_year=2025', { token: u.token });
    expect(zip.status).toBe(200);
    expect(zip.headers.get('content-type')).toBe('application/zip');
    const buf = Buffer.from(zip.bytes);
    const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    expect(buf.readUInt16LE(end + 10)).toBe(12);
    const tb = await api.get('/api/books/year-end?fiscal_year=2025&file=Trial_Balance_20250101_20251231.txt', { token: u.token });
    expect(tb.text.split('\r\n')[0]).toBe('GL_Account_Number|Business_Unit_Code|Balance_AsOf_Date|Fiscal_Year|Period|Amount_Beginning|Amount_Currency|Amount_Ending');
    expect(tb.text).toMatch(/^1510\|ORG\d+\|20251231\|2025\|M12\|-300\.00\|USD\|-600\.00$/m);
    // The first file in the archive is the README, readable as deflated text.
    const local = 0;
    const nameLen = buf.readUInt16LE(local + 26);
    expect(buf.subarray(local + 30, local + 30 + nameLen).toString()).toBe('README.txt');
    expect(inflateRawSync(buf.subarray(local + 30 + nameLen + buf.readUInt16LE(local + 28), local + 30 + nameLen + buf.readUInt16LE(local + 28) + buf.readUInt32LE(local + 18))).toString()).toMatch(/^Year-end export for /);
  });
});
