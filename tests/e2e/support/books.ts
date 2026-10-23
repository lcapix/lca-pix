/**
 * The owner's books in the browser suite's world (V2 Phase 2h), built through
 * the API from real records only, as the API suites build them:
 *   the Green Button Alliance's example electricity bill (32 days, $68.27);
 *   WV0661's annual streams as utility bills and its annual sales (DOE ITAC);
 *   Peppol BIS Billing 3.0's base-example invoice as a supplier's bill (EUR);
 *   the OFX specification's bank statement on a checking account.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Api } from './api';
import { streamCents, WV0661 } from '../../fixtures/wv0661';
import { BASE_EXAMPLE, billLines } from '../../fixtures/standards/peppol-examples';

const dollars = (c: number | null) => (Number(c) / 100).toFixed(2);
const usage = (code: string) => WV0661.streams.find((s) => s.code === code)!.usage;

export async function buildBooks(api: Api): Promise<void> {
  await api.post('/api/books');
  for (const year of [2017, 2024, 1999]) await api.post('/api/books/periods', { year });
  const accounts = (await api.get<{ accounts: Array<{ account_id: number; account_number: string }> }>('/api/books/accounts')).accounts;
  const acc = (n: string) => accounts.find((a) => a.account_number === n)!.account_id;
  const facility = (await api.get<{ facilities: Array<{ facility_id: number }> }>('/api/books/facilities')).facilities[0].facility_id;
  const meter = async (service_kind: string, unit: string) =>
    (await api.post<{ meter: { meter_id: number } }>('/api/books/meters', { facility_id: facility, service_kind, unit })).meter.meter_id;
  const electric = await meter('electricity', 'kWh');
  const gas = await meter('naturalGas', 'MMBtu');
  const vendor = async (name: string) => (await api.post<{ vendor: { id: number } }>('/api/books/vendors', { name })).vendor.id;

  const utility = await vendor('Imaginary Power & Light');
  await api.post('/api/books/utility-bills', {
    vendor_id: utility, meter_id: electric, bill_number: 'GBA example', bill_date: '2024-12-10', service_start: '2024-11-09', service_end: '2024-12-10',
    lines: [
      { charge_type: 'energy', amount: '56.52', quantity: 347, unit: 'kWh', description: 'Current Service' },
      { charge_type: 'fee', amount: '4.82', description: 'Environmental Compliance Cost' },
      { charge_type: 'fee', amount: '1.88', description: 'Municipal Franchise Fee' },
      { charge_type: 'tax', amount: '5.05', description: 'Sales Tax' },
    ],
  });
  await api.post('/api/books/utility-bills', {
    vendor_id: utility, meter_id: electric, bill_number: 'WV0661 FY2024 electricity', bill_date: '2024-12-31',
    memo: 'Annual totals from DOE ITAC WV0661',
    lines: [
      { charge_type: 'energy', amount: dollars(streamCents(WV0661, 'EC')), quantity: usage('EC'), unit: 'kWh' },
      { charge_type: 'demand', amount: dollars(streamCents(WV0661, 'ED')), quantity: usage('ED'), unit: 'kW-month' },
      { charge_type: 'fixed', amount: dollars(streamCents(WV0661, 'EF')) },
    ],
  });
  await api.post('/api/books/utility-bills', {
    vendor_id: utility, meter_id: gas, bill_number: 'WV0661 FY2024 gas', bill_date: '2024-12-31',
    lines: [{ charge_type: 'energy', amount: dollars(streamCents(WV0661, 'E2')), quantity: usage('E2'), unit: 'MMBtu' }],
  });
  await api.post('/api/books/entries', {
    posting_date: '2024-12-31', memo: 'WV0661 annual sales (DOE ITAC, FY2024)',
    lines: [{ account_id: acc('1100'), debit: dollars(WV0661.plant.salesCents.value) }, { account_id: acc('4000'), credit: dollars(WV0661.plant.salesCents.value) }],
  });

  const supplier = await vendor(BASE_EXAMPLE.supplier);
  await api.post('/api/books/bills', {
    vendor_id: supplier, bill_number: BASE_EXAMPLE.id, bill_date: BASE_EXAMPLE.issueDate, due_date: BASE_EXAMPLE.dueDate, currency: BASE_EXAMPLE.currency,
    lines: billLines(BASE_EXAMPLE, { goods: acc('5000'), charges: acc('6200'), tax: acc('5000') }),
  });

  const bank = (await api.post<{ bank_account: { bank_account_id: number } }>('/api/books/bank-accounts', { account_name: 'Checking', gl_account_id: acc('1000') })).bank_account
    .bank_account_id;
  const ofx = readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'standards', 'ofx-2.0.1-stmtrs-example.xml'));
  const res = await api.request.fetch(`${api.baseURL}/api/books/bank-accounts/${bank}/statements`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${api.token}`, Connection: 'close' },
    multipart: { file: { name: 'statement.ofx', mimeType: 'application/x-ofx', buffer: ofx }, format: 'ofx' },
    timeout: 120_000,
  });
  if (!res.ok()) throw new Error(`seed: the OFX statement did not import (${res.status()}): ${await res.text()}`);
}
