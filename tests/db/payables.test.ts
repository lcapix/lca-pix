/**
 * Payables, receivables and the bank (migrate-204, V2 Phase 2e), against
 * Postgres. The documents are the standards' own examples (tests/fixtures/
 * standards): Peppol BIS Billing 3.0's invoices and credit note as bills from
 * "SupplierTradingName Ltd.", and the OFX specification's bank statement.
 * Payments are what a person records having paid at the bank.
 *
 * The plan's checks (BUILD_PLAN 2e, RIGOUR.md 3): the same bill entered twice
 * is blocked with the first shown; a credit memo; a partial payment and a
 * bill paid in several payments; one payment for several bills; a statement
 * imported twice changes nothing, and an overlapping one adds nothing new.
 * Also what Postgres itself refuses: an over-allocation, a credit larger than
 * what is open, a payment in the wrong direction or currency, a match larger
 * than its bank line, an edit to a posted bill other than a void.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows, ROOT } from './support/db';
import { createAccount } from './support/world';
import { openFiscalYear, seedChart } from '@/lib/ledger/books';
import { seedSite } from '@/lib/ledger/sites';
import { addBankAccount, addParty, allocate, DuplicateDocument, ensureControlAccounts, enterBill, listDocuments, listPayments, recordPayment, voidDocument } from '@/lib/ledger/payables';
import { importStatement, listStatementLines, matchLine, parseOfx } from '@/lib/ledger/statements';
import { BASE_CREDIT_NOTE, BASE_EXAMPLE, billLines, VAT_CATEGORY_S } from '../fixtures/standards/peppol-examples';

type Conn = Awaited<ReturnType<typeof connect>>;
let conn: Conn;
let userId: number;
let orgId: number;
const acct: Record<string, number> = {};
let supplier: number;
let eurBank: number;
let usdBank: number;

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
const fixture = (name: string) => readFileSync(path.join(ROOT, 'tests', 'fixtures', 'standards', name));
const bill = (doc: typeof BASE_EXAMPLE, extra: Record<string, unknown> = {}) => ({
  vendor_id: supplier,
  bill_number: doc.id,
  bill_date: doc.issueDate,
  due_date: doc.dueDate,
  currency: doc.currency,
  lines: billLines(doc, { goods: acct['5000'], charges: acct['6200'], tax: acct['5000'] }),
  ...extra,
});
const open = async (billId: number) => (await inBooks(() => listDocuments(conn as any, orgId, 'bill', billId)))[0].open;

beforeAll(async () => {
  conn = await connect();
  userId = await createAccount(conn, 'payables');
  orgId = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [userId]))[0].current_org_id;
  await inBooks(async () => {
    await seedChart(conn as any, orgId);
    await seedSite(conn as any, orgId);
    await ensureControlAccounts(conn as any, orgId);
    // The examples' own years: Peppol's documents are dated 2017, the OFX statement 1999.
    await openFiscalYear(conn as any, orgId, 2017);
    await openFiscalYear(conn as any, orgId, 1999);
  });
  for (const r of await rows(conn, `SELECT account_id, account_number FROM gl_accounts WHERE org_id = ?`, [orgId])) acct[r.account_number] = r.account_id;
  await inBooks(async () => {
    supplier = (await addParty(conn as any, orgId, 'vendor', { name: BASE_EXAMPLE.supplier })).id;
    eurBank = (await addBankAccount(conn as any, orgId, { account_name: 'Euro account', gl_account_id: acct['1000'], currency: 'EUR' })).bank_account_id;
    usdBank = (await addBankAccount(conn as any, orgId, { account_name: 'Checking', gl_account_id: acct['1000'], currency: 'USD' })).bank_account_id;
  });
});

afterEach(async () => {
  expect(await rows(conn, `SELECT currency FROM journal_lines WHERE org_id = ? GROUP BY currency HAVING SUM(debit) <> SUM(credit)`, [orgId])).toEqual([]);
});

afterAll(async () => {
  await conn?.end();
});

describe('bills from the Peppol examples', () => {
  let snippet: number;
  let cleaning: number;

  it("a bill's lines come to its PayableAmount, and it posts payable for that, in its currency", async () => {
    const lines = billLines(BASE_EXAMPLE, { goods: 1, charges: 1, tax: 1 });
    const total = lines.reduce((t, l) => t + Math.round(Number(l.amount) * 100), 0);
    expect(total).toBe(165625);
    snippet = await inBooks(() => enterBill(conn as any, orgId, userId, bill(BASE_EXAMPLE)));
    const [b] = await inBooks(() => listDocuments(conn as any, orgId, 'bill', snippet));
    expect(b).toMatchObject({ total: '1656.25', open: '1656.25', currency: 'EUR', number: 'Snippet1' });
    const payable = await rows(conn, `SELECT credit, currency FROM journal_lines WHERE entry_id = ? AND account_id = ?`, [b.entry_id, acct['2000']]);
    expect(payable).toEqual([{ credit: '1656.25', currency: 'EUR' }]);
    // The negative line (-3 DAY, -1500) credits its account.
    expect(await rows(conn, `SELECT credit FROM journal_lines WHERE entry_id = ? AND memo = 'item name 2 (line 2)'`, [b.entry_id])).toEqual([{ credit: '1500.00' }]);
  });

  it('the same bill twice (vendor, number, total) is blocked, with the first shown', async () => {
    const err = await inBooks(() => enterBill(conn as any, orgId, userId, bill(BASE_EXAMPLE))).catch((e) => e);
    expect(err).toBeInstanceOf(DuplicateDocument);
    expect(err.first).toEqual({ bill_id: snippet, bill_date: '2017-11-13', total: '1656.25' });
    // And the database refuses it on its own (the unique index), whatever the code does.
    await expect(
      inBooks(() => conn.query(
        `INSERT INTO bills (org_id, vendor_id, kind, bill_number, bill_date, total, entry_id) SELECT org_id, vendor_id, kind, bill_number, bill_date, total, entry_id FROM bills WHERE bill_id = ?`,
        [snippet],
      )),
    ).rejects.toThrow(/duplicate key/);
  });

  it('the same number with a different total (Vat-category-S, 8,550) is a different bill', async () => {
    cleaning = await inBooks(() => enterBill(conn as any, orgId, userId, bill(VAT_CATEGORY_S)));
    expect(await open(cleaning)).toBe('8550.00');
  });

  it('a credit memo for the first bill (base-creditnote-correction) leaves nothing open on it', async () => {
    const memo = await inBooks(() =>
      enterBill(conn as any, orgId, userId, bill(BASE_CREDIT_NOTE, { kind: 'credit_memo', applies_to_bill_id: snippet, due_date: null })),
    );
    expect(await open(snippet)).toBe('0.00');
    expect(await open(memo)).toBe('0.00');
    // A second one would credit more than is open.
    await expect(
      inBooks(() => conn.query(
        `INSERT INTO bills (org_id, vendor_id, kind, bill_number, bill_date, currency, total, applies_to_bill_id, entry_id)
         SELECT org_id, vendor_id, 'credit_memo', 'again', bill_date, currency, 1.00, ?, entry_id FROM bills WHERE bill_id = ?`,
        [snippet, snippet],
      )),
    ).rejects.toThrow(/more than bill Snippet1 has open/);
  });

  it('a bill paid in two payments; then a payment cannot take more than is open', async () => {
    const pay = (amount: string) =>
      inBooks(() => recordPayment(conn as any, orgId, userId, {
        direction: 'out', vendor_id: supplier, bank_account_id: eurBank, payment_date: '2017-11-20', amount, allocations: [{ bill_id: cleaning, amount }],
      }));
    await pay('5000.00');
    expect(await open(cleaning)).toBe('3550.00');
    await pay('3550.00');
    expect(await open(cleaning)).toBe('0.00');
    await expect(pay('0.01')).rejects.toThrow(/has 0.00 open; this allocation is more than that/);
  });

  it('a posted bill is never edited, only voided; a paid one is not voided', async () => {
    const second = await inBooks(() => enterBill(conn as any, orgId, userId, bill(VAT_CATEGORY_S, { bill_number: 'Snippet1-void-test' })));
    await expect(inBooks(() => conn.query(`UPDATE bills SET total = 1 WHERE bill_id = ?`, [second]))).rejects.toThrow(/changes only by being voided/);
    await inBooks(() => voidDocument(conn as any, orgId, 'bill', second, '2017-11-30'));
    expect((await inBooks(() => listDocuments(conn as any, orgId, 'bill', second)))[0]).toMatchObject({ is_void: true, open: '0.00' });
    await expect(inBooks(() => voidDocument(conn as any, orgId, 'bill', cleaning, '2017-11-30'))).rejects.toThrow(/this bill has payments or credits on it/);
  });
});

describe('payments', () => {
  it('one payment for several bills, and what is left is a prepayment', async () => {
    const a = await inBooks(() => enterBill(conn as any, orgId, userId, bill(BASE_EXAMPLE, { bill_number: 'Snippet1-A' })));
    const b = await inBooks(() => enterBill(conn as any, orgId, userId, bill(VAT_CATEGORY_S, { bill_number: 'Snippet1-B' })));
    // 1,656.25 + 8,550.00 = 10,206.25 settles both; the person paid 10,300.00.
    const p = await inBooks(() => recordPayment(conn as any, orgId, userId, {
      direction: 'out', vendor_id: supplier, bank_account_id: eurBank, payment_date: '2017-11-25', amount: '10300.00',
      allocations: [{ bill_id: a, amount: '1656.25' }, { bill_id: b, amount: '8550.00' }],
    }));
    expect([await open(a), await open(b)]).toEqual(['0.00', '0.00']);
    expect((await inBooks(() => listPayments(conn as any, orgId, p)))[0]).toMatchObject({ amount: '10300.00', allocated: '10206.25', unallocated: '93.75' });
    // The prepayment cannot be allocated past what is left of it.
    await expect(inBooks(() => allocate(conn as any, orgId, p, { bill_id: b, amount: '93.76' }))).rejects.toThrow(/open|allocations come to more/);
  });

  it('a payment in another currency, or the wrong direction, cannot settle a bill', async () => {
    const eurBill = await inBooks(() => enterBill(conn as any, orgId, userId, bill(BASE_EXAMPLE, { bill_number: 'Snippet1-C' })));
    const usd = () => inBooks(() => recordPayment(conn as any, orgId, userId, {
      direction: 'out', vendor_id: supplier, bank_account_id: usdBank, payment_date: '2017-11-26', amount: '1656.25', allocations: [{ bill_id: eurBill, amount: '1656.25' }],
    }));
    await expect(usd()).rejects.toThrow(/party, currency or direction differ/);
    const inward = () => inBooks(() => recordPayment(conn as any, orgId, userId, {
      direction: 'in', vendor_id: supplier, bank_account_id: eurBank, payment_date: '2017-11-26', amount: '1.00', allocations: [{ bill_id: eurBill, amount: '1.00' }],
    }));
    await expect(inward()).rejects.toThrow(/party, currency or direction differ/);
  });
});

describe('bank statements (the OFX specification example)', () => {
  it('reads the 2.0.1 XML and the 1.6 SGML editions alike', () => {
    const xml = parseOfx(fixture('ofx-2.0.1-stmtrs-example.xml').toString('utf8'));
    const sgml = parseOfx(fixture('ofx-1.6-stmtrs-example.ofx').toString('utf8'));
    expect(xml).toMatchObject({ bank_id: '121099999', account_id: '999988', account_type: 'CHECKING', currency: 'USD', starts_on: '1999-10-01', ends_on: '1999-10-28', ledger_balance: '200.29', balance_as_of: '1999-10-29' });
    expect(xml.transactions).toEqual([
      { posted_on: '1999-10-04', amount: '-200.00', trn_type: 'CHECK', fitid: '00002', check_number: '1000', payee: null, memo: null },
      { posted_on: '1999-10-20', amount: '-300.00', trn_type: 'ATM', fitid: '00003', check_number: null, payee: null, memo: null },
    ]);
    expect(sgml.transactions.map((t) => [t.posted_on, t.amount, t.fitid])).toEqual([['1996-10-04', '-200.00', '00002'], ['1996-10-20', '-300.00', '00003']]);
  });

  it('imported twice, the same file changes nothing; the overlapping edition adds nothing new', async () => {
    const file = fixture('ofx-2.0.1-stmtrs-example.xml');
    const first = await inBooks(() => importStatement(conn as any, orgId, userId, usdBank, { name: 'stmt.xml', bytes: file }, parseOfx(file.toString('utf8'))));
    expect(first).toMatchObject({ already_imported: false, added: 2, skipped: 0 });
    const again = await inBooks(() => importStatement(conn as any, orgId, userId, usdBank, { name: 'stmt (1).xml', bytes: file }, parseOfx(file.toString('utf8'))));
    expect(again).toMatchObject({ already_imported: true, added: 0 });
    const sgml = fixture('ofx-1.6-stmtrs-example.ofx');
    const overlap = await inBooks(() => importStatement(conn as any, orgId, userId, usdBank, { name: 'stmt.ofx', bytes: sgml }, parseOfx(sgml.toString('utf8'))));
    expect(overlap).toMatchObject({ already_imported: false, added: 0, skipped: 2 });
    expect(await inBooks(() => listStatementLines(conn as any, orgId, usdBank))).toHaveLength(2);
    // The account is recognised by a hash; the number itself is not kept.
    expect(await rows(conn, `SELECT account_last4, bank_id FROM bank_accounts WHERE bank_account_id = ?`, [usdBank])).toEqual([{ account_last4: '9988', bank_id: '121099999' }]);
  });

  it('a statement for another account is refused', async () => {
    const other = await inBooks(async () => (await addBankAccount(conn as any, orgId, { account_name: 'Other', gl_account_id: acct['1000'] })).bank_account_id);
    await conn.query(`UPDATE bank_accounts SET account_hash = repeat('a', 64) WHERE bank_account_id = ?`, [other]);
    const file = fixture('ofx-2.0.1-stmtrs-example.xml');
    await expect(inBooks(() => importStatement(conn as any, orgId, userId, other, { name: 'x.xml', bytes: Buffer.from(file.toString('utf8') + ' ') }, parseOfx(file.toString('utf8'))))).rejects.toThrow(/another bank account/);
  });

  it('cheque 1000 is matched to the payment recorded for it; the ATM withdrawal stays unallocated; no line is over-matched', async () => {
    const lines = await inBooks(() => listStatementLines(conn as any, orgId, usdBank));
    const cheque = lines.find((l) => l.check_number === '1000')!;
    const atm = lines.find((l) => l.trn_type === 'ATM')!;
    // The person recorded cheque 1000 to the supplier: the statement's own amount, as a prepayment.
    const pay = await inBooks(() => recordPayment(conn as any, orgId, userId, {
      direction: 'out', vendor_id: supplier, bank_account_id: usdBank, payment_date: '1999-10-04', amount: '200.00', reference: '1000',
    }));
    await inBooks(() => matchLine(conn as any, orgId, userId, cheque.statement_line_id, { payment_id: pay, amount: '200.00' }));
    const after = await inBooks(() => listStatementLines(conn as any, orgId, usdBank));
    expect(after.find((l) => l.statement_line_id === cheque.statement_line_id)).toMatchObject({ allocated: '200.00', unallocated: '0.00' });
    expect(after.find((l) => l.statement_line_id === atm.statement_line_id)).toMatchObject({ allocated: '0.00', unallocated: '300.00' });
    await expect(inBooks(() => matchLine(conn as any, orgId, userId, cheque.statement_line_id, { payment_id: pay, amount: '0.01' }))).rejects.toThrow(/its matches come to 200.01/);
    // A payment in does not meet money out.
    const refund = await inBooks(() => recordPayment(conn as any, orgId, userId, { direction: 'in', vendor_id: supplier, bank_account_id: usdBank, payment_date: '1999-10-20', amount: '300.00' }));
    await expect(inBooks(() => matchLine(conn as any, orgId, userId, atm.statement_line_id, { payment_id: refund, amount: '300.00' }))).rejects.toThrow(/does not meet money out/);
  });
});
