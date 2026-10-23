/**
 * F40. Payables, receivables and the bank (V2 Phase 2e, migrate-204), through
 * the routes against the real database, on the standards' own examples: the
 * Peppol BIS Billing 3.0 invoices and credit note as bills from
 * "SupplierTradingName Ltd.", and the OFX specification's bank statement
 * (both editions). Payments are what the person records having paid.
 *
 * BUILD_PLAN 2e's checks: a duplicate bill is caught (409, the first shown);
 * a credit memo; a partial payment; one payment for several bills; a
 * statement imported twice changes nothing (and the overlapping edition adds
 * nothing new); and the trial balance nets to zero in each currency.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { api, expectStatus } from '../support/api';
import { createUser, type TestUser } from '../support/users';
import { ROOT } from '../support/routes';
import { BASE_CREDIT_NOTE, BASE_EXAMPLE, billLines, VAT_CATEGORY_S } from '../../fixtures/standards/peppol-examples';

let u: TestUser;
const acc: Record<string, number> = {};
let vendor: number;
let eur: number;
let usd: number;

const post = (url: string, json: unknown) => api.post(url, { token: u.token, json });
const asBill = (doc: typeof BASE_EXAMPLE, extra: Record<string, unknown> = {}) => ({
  vendor_id: vendor,
  bill_number: doc.id,
  bill_date: doc.issueDate,
  due_date: doc.dueDate,
  currency: doc.currency,
  lines: billLines(doc, { goods: acc['5000'], charges: acc['6200'], tax: acc['5000'] }),
  ...extra,
});
const openOn = async (billId: number) => (await api.get('/api/books/bills', { token: u.token })).json.bills.find((b: any) => b.bill_id === billId).open;
const statement = (file: string) => {
  const fd = new FormData();
  fd.append('file', new File([readFileSync(path.join(ROOT, 'tests', 'fixtures', 'standards', file))], file));
  fd.append('format', 'ofx');
  return api.post(`/api/books/bank-accounts/${usd}/statements`, { token: u.token, form: fd });
};

beforeAll(async () => {
  u = await createUser('payables-flow', { company: 'Flow Plating' });
  expectStatus(await api.post('/api/books', { token: u.token }), 200, 'set up');
  for (const year of [2017, 1999]) expectStatus(await post('/api/books/periods', { year }), 200, 'year');
  for (const a of (await api.get('/api/books/accounts', { token: u.token })).json.accounts) acc[a.account_number] = a.account_id;
  vendor = expectStatus(await post('/api/books/vendors', { name: BASE_EXAMPLE.supplier }), 201, 'vendor').json.vendor.id;
  eur = expectStatus(await post('/api/books/bank-accounts', { account_name: 'Euro account', gl_account_id: acc['1000'], currency: 'EUR' }), 201, 'eur').json.bank_account.bank_account_id;
  usd = expectStatus(await post('/api/books/bank-accounts', { account_name: 'Checking', gl_account_id: acc['1000'] }), 201, 'usd').json.bank_account.bank_account_id;
});

describe('F40 payables and the bank', () => {
  let snippet: number;
  let cleaning: number;

  it('a duplicate bill is caught: 409, with the first one shown', async () => {
    const first = await post('/api/books/bills', asBill(BASE_EXAMPLE));
    expect(first.status, first.text).toBe(201);
    expect(first.json.bill).toMatchObject({ number: 'Snippet1', total: '1656.25', open: '1656.25', currency: 'EUR', vendor_name: 'SupplierTradingName Ltd.' });
    snippet = first.json.bill.bill_id;
    const again = await post('/api/books/bills', asBill(BASE_EXAMPLE));
    expect(again.status).toBe(409);
    expect(again.json).toEqual({
      error: 'This bill is in the books already: entered for 2017-11-13, 1656.25.',
      duplicate_of: { bill_id: snippet, bill_date: '2017-11-13', total: '1656.25' },
    });
  });

  it('a credit memo for it (the Peppol correction) leaves nothing open', async () => {
    const memo = await post('/api/books/bills', asBill(BASE_CREDIT_NOTE, { kind: 'credit_memo', applies_to_bill_id: snippet, due_date: null }));
    expect(memo.status, memo.text).toBe(201);
    expect(await openOn(snippet)).toBe('0.00');
  });

  it('a partial payment leaves the rest open; one payment can then settle several bills', async () => {
    cleaning = expectStatus(await post('/api/books/bills', asBill(VAT_CATEGORY_S)), 201, 'cleaning').json.bill.bill_id;
    const part = await post('/api/books/payments', {
      direction: 'out', vendor_id: vendor, bank_account_id: eur, payment_date: '2017-11-20', amount: '5000.00', allocations: [{ bill_id: cleaning, amount: '5000.00' }],
    });
    expect(part.status, part.text).toBe(201);
    expect(await openOn(cleaning)).toBe('3550.00');
    const another = expectStatus(await post('/api/books/bills', asBill(BASE_EXAMPLE, { bill_number: 'Snippet1-2' })), 201, 'another').json.bill.bill_id;
    // 3,550.00 + 1,656.25 = 5,206.25 in one payment, recorded as one payment, allocated to both.
    const both = await post('/api/books/payments', {
      direction: 'out', vendor_id: vendor, bank_account_id: eur, payment_date: '2017-11-28', amount: '5206.25',
      allocations: [{ bill_id: cleaning, amount: '3550.00' }, { bill_id: another, amount: '1656.25' }],
    });
    expect(both.status, both.text).toBe(201);
    expect(both.json.payment).toMatchObject({ amount: '5206.25', allocated: '5206.25', unallocated: '0.00', currency: 'EUR' });
    expect([await openOn(cleaning), await openOn(another)]).toEqual(['0.00', '0.00']);
    const over = await post('/api/books/payments', {
      direction: 'out', vendor_id: vendor, bank_account_id: eur, payment_date: '2017-11-29', amount: '0.01', allocations: [{ bill_id: cleaning, amount: '0.01' }],
    });
    expect(over.status).toBe(400);
    expect(over.json.error).toMatch(/has 0.00 open/);
  });

  it('a statement imported twice changes nothing; the overlapping edition adds nothing new', async () => {
    const first = await statement('ofx-2.0.1-stmtrs-example.xml');
    expect(first.status, first.text).toBe(201);
    expect(first.json).toMatchObject({ already_imported: false, added: 2, skipped: 0 });
    const again = await statement('ofx-2.0.1-stmtrs-example.xml');
    expect(again.status).toBe(200);
    expect(again.json).toMatchObject({ already_imported: true, added: 0 });
    const overlap = await statement('ofx-1.6-stmtrs-example.ofx');
    expect(overlap.json).toMatchObject({ already_imported: false, added: 0, skipped: 2 });
    const lines = (await api.get(`/api/books/bank-accounts/${usd}/lines`, { token: u.token })).json.lines;
    expect(lines.map((l: any) => [l.posted_on, l.amount, l.fitid, l.unallocated])).toEqual([
      ['1999-10-20', '-300.00', '00003', '300.00'],
      ['1999-10-04', '-200.00', '00002', '200.00'],
    ]);
  });

  it('cheque 1000 matches the payment recorded for it; the books net to zero in each currency', async () => {
    const pay = expectStatus(await post('/api/books/payments', {
      direction: 'out', vendor_id: vendor, bank_account_id: usd, payment_date: '1999-10-04', amount: '200.00', reference: '1000',
    }), 201, 'cheque').json.payment;
    expect(pay).toMatchObject({ unallocated: '200.00' }); // a prepayment to the vendor until a bill is allocated
    const line = (await api.get(`/api/books/bank-accounts/${usd}/lines`, { token: u.token })).json.lines.find((l: any) => l.check_number === '1000');
    const m = await post(`/api/books/bank-lines/${line.statement_line_id}/matches`, { payment_id: pay.payment_id, amount: '200.00' });
    expect(m.status, m.text).toBe(201);
    expect(m.json.line).toMatchObject({ allocated: '200.00', unallocated: '0.00' });
    const over = await post(`/api/books/bank-lines/${line.statement_line_id}/matches`, { payment_id: pay.payment_id, amount: '0.01' });
    expect(over.status).toBe(400);
    const tb = (await api.get('/api/books/trial-balance', { token: u.token })).json;
    expect(tb.nets).toEqual({ EUR: '0.00', USD: '0.00' });
  });
});
