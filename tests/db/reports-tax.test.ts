/**
 * Sales tax and the financial statements (migrate-205, V2 Phase 2f), against
 * Postgres, on real records only:
 *
 *   tax: the Peppol BIS Billing 3.0 examples carry their own tax. Issued by
 *     the plant with tax codes at their rates, base-example comes to its
 *     TaxAmount 331.25 and PayableAmount 1,656.25, and Vat-category-S to 1,250
 *     at 25% plus 300 at 15%, 8,550 payable, to the cent;
 *   statements: WV0661's annual streams from the ITAC record (energy,
 *     demand, fees, gas) and its sales, posted as one annual entry each (ITAC
 *     keeps no months), give a profit and loss and a balance sheet that
 *     balances to the cent, and a trial balance that nets to zero.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';
import { createAccount } from './support/world';
import { openFiscalYear, postEntry, seedChart, trialBalance } from '@/lib/ledger/books';
import { seedSite } from '@/lib/ledger/sites';
import { addParty, ensureControlAccounts, enterInvoice, listDocuments } from '@/lib/ledger/payables';
import { addTaxCode } from '@/lib/ledger/tax';
import { balanceSheet, profitAndLoss } from '@/lib/ledger/reports';
import { BASE_EXAMPLE, VAT_CATEGORY_S } from '../fixtures/standards/peppol-examples';
import { streamCents, WV0661 } from '../fixtures/wv0661';

type Conn = Awaited<ReturnType<typeof connect>>;
let conn: Conn;
let userId: number;
let orgId: number;
const acct: Record<string, number> = {};

async function inBooks<T>(fn: () => Promise<T>): Promise<T> {
  await conn.beginTransaction();
  try {
    await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(orgId), String(userId)]);
    const out = await fn();
    await conn.commit();
    return out;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  }
}
const dollars = (c: number | null) => (Number(c) / 100).toFixed(2);

beforeAll(async () => {
  conn = await connect();
  userId = await createAccount(conn, 'reports');
  orgId = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [userId]))[0].current_org_id;
  await inBooks(async () => {
    await seedChart(conn as any, orgId);
    await seedSite(conn as any, orgId);
    await ensureControlAccounts(conn as any, orgId);
    for (const y of [2017, 2024]) await openFiscalYear(conn as any, orgId, y);
  });
  for (const r of await rows(conn, `SELECT account_id, account_number FROM gl_accounts WHERE org_id = ?`, [orgId])) acct[r.account_number] = r.account_id;
});

afterAll(async () => {
  await conn?.end();
});

describe('sales tax on the Peppol examples', () => {
  let s25: number;
  let s15: number;
  let customer: number;

  beforeAll(async () => {
    await inBooks(async () => {
      const code = (c: string, rate: string, file: string) =>
        addTaxCode(conn as any, orgId, { code: c, tax_name: `VAT category S at ${rate}`, rate, source: `Peppol BIS Billing 3.0, ${file}`, valid_from: '2017-11-13', account_id: acct['2300'] });
      s25 = (await code('S25', '0.25', 'base-example.xml and Vat-category-S.xml')).tax_code_id;
      s15 = (await code('S15', '0.15', 'Vat-category-S.xml')).tax_code_id;
      customer = (await addParty(conn as any, orgId, 'customer', { name: BASE_EXAMPLE.customer })).id;
    });
  });

  it('base-example: 1,325.00 at 25% is 331.25; payable 1,656.25, as the file states', async () => {
    const id = await inBooks(() =>
      enterInvoice(conn as any, orgId, userId, {
        customer_id: customer, invoice_number: 'Snippet1', invoice_date: BASE_EXAMPLE.issueDate, currency: 'EUR',
        lines: [
          ...BASE_EXAMPLE.lines.map((l) => ({ account_id: acct['4000'], amount: l.lineExtensionAmount, tax_code_id: s25 })),
          { account_id: acct['4000'], amount: BASE_EXAMPLE.charges[0].amount, description: 'Insurance', tax_code_id: s25 },
        ],
      }),
    );
    const [inv] = await inBooks(() => listDocuments(conn as any, orgId, 'invoice', id));
    expect(inv.total).toBe(BASE_EXAMPLE.payableAmount);
    expect(await rows(conn, `SELECT base, rate, amount FROM tax_lines WHERE invoice_id = ?`, [id])).toEqual([{ base: '1325.00', rate: '0.250000', amount: BASE_EXAMPLE.taxAmount }]);
    expect(await rows(conn, `SELECT credit FROM journal_lines WHERE entry_id = ? AND account_id = ?`, [inv.entry_id, acct['2300']])).toEqual([{ credit: '331.25' }]);
  });

  it('Vat-category-S: 5,000.00 at 25% and 2,000.00 at 15% are 1,250.00 and 300.00; payable 8,550.00', async () => {
    // Lines 1 and 3 are at 25%, line 2 at 15%; the charge and the allowance
    // carry 25%, the only split that gives the file's taxable 5,000 and 2,000.
    const [l1, l2, l3] = VAT_CATEGORY_S.lines;
    const id = await inBooks(() =>
      enterInvoice(conn as any, orgId, userId, {
        customer_id: customer, invoice_number: 'Snippet1-S', invoice_date: VAT_CATEGORY_S.issueDate, currency: 'EUR',
        lines: [
          { account_id: acct['4000'], amount: l1.lineExtensionAmount, tax_code_id: s25 },
          { account_id: acct['4000'], amount: l2.lineExtensionAmount, tax_code_id: s15 },
          { account_id: acct['4000'], amount: l3.lineExtensionAmount, tax_code_id: s25 },
          { account_id: acct['4000'], amount: VAT_CATEGORY_S.charges[0].amount, description: 'Cleaning', tax_code_id: s25 },
          { account_id: acct['4000'], amount: `-${VAT_CATEGORY_S.allowances[0].amount}`, description: 'Discount', tax_code_id: s25 },
        ],
      }),
    );
    const [inv] = await inBooks(() => listDocuments(conn as any, orgId, 'invoice', id));
    expect(inv.total).toBe('8550.00');
    const tax = await rows(conn, `SELECT base, amount FROM tax_lines WHERE invoice_id = ? ORDER BY amount DESC`, [id]);
    expect(tax).toEqual([{ base: '5000.00', amount: '1250.00' }, { base: '2000.00', amount: '300.00' }]);
  });

  it('a code has one rate on any day; a date with no rate in force is refused', async () => {
    await expect(
      inBooks(() => addTaxCode(conn as any, orgId, { code: 'S25', tax_name: 'again', rate: '0.24', source: 'overlap probe', valid_from: '2020-01-01', account_id: acct['2300'] })),
    ).rejects.toThrow(/already has a rate in force/);
    await expect(
      inBooks(() => enterInvoice(conn as any, orgId, userId, {
        customer_id: customer, invoice_number: 'early', invoice_date: '2017-11-12', currency: 'EUR', lines: [{ account_id: acct['4000'], amount: '1.00', tax_code_id: s25 }],
      })),
    ).rejects.toThrow(/no rate in force on 2017-11-12/);
  });
});

describe("statements from WV0661's real annual streams", () => {
  const stream = (code: string) => WV0661.streams.find((s) => s.code === code)!;

  beforeAll(async () => {
    // One annual entry per document kind (ITAC records years, not months),
    // dated at the year's end; quantities as ITAC gives them.
    await inBooks(async () => {
      await postEntry(conn as any, orgId, {
        postingDate: '2024-12-31',
        memo: 'WV0661 annual utility streams (DOE ITAC, FY2024)',
        lines: [
          { accountId: acct['5200'], debit: dollars(streamCents(WV0661, 'EC')), quantity: stream('EC').usage, unit: 'kWh' },
          { accountId: acct['5210'], debit: dollars(streamCents(WV0661, 'ED')), quantity: stream('ED').usage, unit: 'kW-month' },
          { accountId: acct['5220'], debit: dollars(streamCents(WV0661, 'EF')) },
          { accountId: acct['5300'], debit: dollars(streamCents(WV0661, 'E2')), quantity: stream('E2').usage, unit: 'MMBtu' },
          {
            accountId: acct['2000'],
            credit: dollars(['EC', 'ED', 'EF', 'E2'].reduce((t, c) => t + (streamCents(WV0661, c) ?? 0), 0)),
          },
        ],
      });
      await postEntry(conn as any, orgId, {
        postingDate: '2024-12-31',
        memo: 'WV0661 annual sales (DOE ITAC, FY2024)',
        lines: [
          { accountId: acct['1100'], debit: dollars(WV0661.plant.salesCents.value) },
          { accountId: acct['4000'], credit: dollars(WV0661.plant.salesCents.value) },
        ],
      });
    });
  });

  it('profit and loss for 2024: $2,000,000.00 sales; $101,150.00 of utilities ($78,053 electricity, $23,097 gas)', async () => {
    const [usd] = (await inBooks(() => profitAndLoss(conn as any, orgId, '2024-01-01', '2024-12-31'))).filter((s) => s.currency === 'USD');
    expect(usd).toMatchObject({ total_income: '2000000.00', total_expense: '101150.00', net_income: '1898850.00' });
    expect(usd.expense).toEqual([
      {
        gaap_element: 'CostOfGoodsAndServicesSold',
        amount: '101150.00',
        accounts: [
          { account_number: '5200', account_name: 'Electricity, energy', amount: '48194.00' },
          { account_number: '5210', account_name: 'Electricity, demand', amount: '21279.00' },
          { account_number: '5220', account_name: 'Electricity, fees', amount: '8580.00' },
          { account_number: '5300', account_name: 'Natural gas', amount: '23097.00' },
        ],
      },
    ]);
  });

  it('the balance sheet at the year end balances to the cent, and the trial balance nets to zero', async () => {
    const [usd] = (await inBooks(() => balanceSheet(conn as any, orgId, '2024-12-31'))).filter((s) => s.currency === 'USD');
    expect(usd).toMatchObject({ total_assets: '2000000.00', earnings: '1898850.00', total_liabilities_and_equity: '2000000.00', difference: '0.00' });
    expect(usd.liabilities).toEqual([{ gaap_element: 'AccountsPayableCurrent', amount: '101150.00', accounts: [{ account_number: '2000', account_name: 'Accounts payable', amount: '101150.00' }] }]);
    const tb = await inBooks(() => trialBalance(conn as any, orgId));
    expect(tb.nets.USD).toBe('0.00');
    // Every currency's statement balances (the Peppol invoices above are in EUR).
    for (const s of await inBooks(() => balanceSheet(conn as any, orgId, '2024-12-31'))) expect(s.difference).toBe('0.00');
  });
});
