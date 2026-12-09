/**
 * F41. Sales tax, the payroll journal and the statements (V2 Phase 2f,
 * migrate-205), through the routes against the real database, on real
 * records: Peppol base-example's own tax (1,325.00 at 25% is 331.25), and
 * WV0661's annual streams and sales from the ITAC record, whose profit and
 * loss and balance sheet must reconcile to the cent (BUILD_PLAN 2f: "WV0661's
 * real annual streams post and the trial balance nets to zero").
 *
 * The payroll gate needs a real payroll journal (the design partner's, or one
 * Shreya provides): here only its refusals are checked, on RFC 4180's own
 * example CSV, and the posting path waits on that journal (REVIEW_QUEUE).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api, expectStatus } from '../support/api';
import { createUser, type TestUser } from '../support/users';
import { parkedGet, parkedPost } from '../support/parked';
import { BASE_EXAMPLE } from '../../fixtures/standards/peppol-examples';
import { streamCents, WV0661 } from '../../fixtures/wv0661';

let u: TestUser;
const acc: Record<string, number> = {};
const post = (url: string, json: unknown) => api.post(url, { token: u.token, json });
const dollars = (c: number | null) => (Number(c) / 100).toFixed(2);

beforeAll(async () => {
  u = await createUser('tax-flow', { company: 'Tax Flow Plating' });
  await parkedPost(u.token, '/api/books');
  for (const year of [2017, 2024]) expectStatus(await post('/api/books/periods', { year }), 200, 'year');
  for (const a of (await api.get('/api/books/accounts', { token: u.token })).json.accounts) acc[a.account_number] = a.account_id;
});

describe('F41 tax, payroll journal, statements', () => {
  it("an invoice's tax comes from its code: Peppol base-example's 331.25 on 1,325.00 at 25%, 1,656.25 payable", async () => {
    const code = await post('/api/books/tax-codes', {
      code: 'S25', tax_name: 'VAT category S at 25%', rate: '0.25', source: 'Peppol BIS Billing 3.0, base-example.xml', valid_from: BASE_EXAMPLE.issueDate, account_id: acc['2300'],
    });
    expect(code.status, code.text).toBe(201);
    expect(code.json.tax_code).toMatchObject({ code: 'S25', rate: '0.250000' });
    const cust = expectStatus(await post('/api/books/customers', { name: BASE_EXAMPLE.customer }), 201, 'customer').json.customer.id;
    const inv = await post('/api/books/invoices', {
      customer_id: cust, invoice_number: BASE_EXAMPLE.id, invoice_date: BASE_EXAMPLE.issueDate, currency: 'EUR',
      lines: [
        ...BASE_EXAMPLE.lines.map((l) => ({ account_id: acc['4000'], amount: l.lineExtensionAmount, tax_code_id: code.json.tax_code.tax_code_id })),
        { account_id: acc['4000'], amount: BASE_EXAMPLE.charges[0].amount, description: 'Insurance', tax_code_id: code.json.tax_code.tax_code_id },
      ],
    });
    expect(inv.status, inv.text).toBe(201);
    expect(inv.json.invoice).toMatchObject({ total: BASE_EXAMPLE.payableAmount, open: BASE_EXAMPLE.payableAmount });
    const overlap = await post('/api/books/tax-codes', { code: 'S25', tax_name: 'x', rate: '0.2', source: 'probe', valid_from: '2018-01-01', account_id: acc['2300'] });
    expect(overlap.status).toBe(409);
    expect((await post('/api/books/tax-codes', { code: 'R', tax_name: 'x', rate: '0.25', source: 'probe', valid_from: '2018-01-01', account_id: acc['4000'] })).status).toBe(400);
  });

  // R6.1 (doc 15): the balance sheet and the trial balance routes are on branch v2-parked; read as they read (support/parked.ts).
  it("WV0661's real annual streams post; the profit and loss and the balance sheet reconcile to the cent", async () => {
    const usage = (code: string) => WV0661.streams.find((s) => s.code === code)!.usage;
    const utilities = ['EC', 'ED', 'EF', 'E2'].reduce((t, c) => t + (streamCents(WV0661, c) ?? 0), 0);
    const streams = await post('/api/books/entries', {
      posting_date: '2024-12-31', memo: 'WV0661 annual utility streams (DOE ITAC, FY2024)',
      lines: [
        { account_id: acc['5200'], debit: dollars(streamCents(WV0661, 'EC')), quantity: usage('EC'), unit: 'kWh' },
        { account_id: acc['5210'], debit: dollars(streamCents(WV0661, 'ED')), quantity: usage('ED'), unit: 'kW-month' },
        { account_id: acc['5220'], debit: dollars(streamCents(WV0661, 'EF')) },
        { account_id: acc['5300'], debit: dollars(streamCents(WV0661, 'E2')), quantity: usage('E2'), unit: 'MMBtu' },
        { account_id: acc['2000'], credit: dollars(utilities) },
      ],
    });
    expect(streams.status, streams.text).toBe(201);
    const sales = await post('/api/books/entries', {
      posting_date: '2024-12-31', memo: 'WV0661 annual sales (DOE ITAC, FY2024)',
      lines: [{ account_id: acc['1100'], debit: dollars(WV0661.plant.salesCents.value) }, { account_id: acc['4000'], credit: dollars(WV0661.plant.salesCents.value) }],
    });
    expect(sales.status, sales.text).toBe(201);
    const pnl = await api.get('/api/books/reports/profit-and-loss?from=2024-01-01&to=2024-12-31', { token: u.token });
    expect(pnl.status, pnl.text).toBe(200);
    expect(pnl.json.statements.find((s: any) => s.currency === 'USD')).toMatchObject({ total_income: '2000000.00', total_expense: '101150.00', net_income: '1898850.00' });
    const bs = await parkedGet(u.token, '/api/books/reports/balance-sheet?as_of=2024-12-31');
    for (const s of bs.statements) expect(s.difference).toBe('0.00');
    expect(bs.statements.find((s: any) => s.currency === 'USD')).toMatchObject({ total_assets: '2000000.00', total_liabilities_and_equity: '2000000.00' });
    const tb = await parkedGet(u.token, '/api/books/trial-balance');
    expect(tb.nets).toEqual({ EUR: '0.00', USD: '0.00' });
    expect((await api.get('/api/books/reports/profit-and-loss?from=2024-12-31&to=2024-01-01', { token: u.token })).status).toBe(400);
  });

  it('a payroll journal the importer cannot read is refused with the reason, and nothing posts', async () => {
    const rfc = (map: unknown) => {
      const fd = new FormData();
      fd.append('file', new File(['field_name,field_name,field_name\r\naaa,bbb,ccc\r\nzzz,yyy,xxx\r\n'], 'journal.csv'));
      fd.append('map', typeof map === 'string' ? map : JSON.stringify(map));
      fd.append('pay_date', '2024-12-31');
      return api.post('/api/books/payroll-runs', { token: u.token, form: fd });
    };
    const before = (await api.get('/api/books/entries', { token: u.token })).json.entries.length;
    const noColumn = await rfc({ account: 'Account', debit: 'Debit', credit: 'Credit' });
    expect(noColumn.status).toBe(400);
    expect(noColumn.json.error).toBe('The journal has no column "Account".');
    const notAmount = await rfc({ account: 'field_name', debit: 'field_name', credit: 'field_name' });
    expect(notAmount.status).toBe(400);
    expect(notAmount.json.error).toBe('Row 2: the debit "aaa" is not an amount.');
    expect((await rfc('{not json')).json.error).toBe('map: the column map, as JSON');
    expect((await api.get('/api/books/entries', { token: u.token })).json.entries.length).toBe(before);
    expect((await api.get('/api/books/payroll-runs', { token: u.token })).json.payroll_runs).toEqual([]);
  });
});
