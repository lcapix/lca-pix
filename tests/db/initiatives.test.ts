/**
 * Initiatives (migrate-214, V2 Phase 5), against Postgres, and the Phase 5
 * gate on WV0661's real record (DOE ITAC, FY2024): its 11 recommendations
 * load as candidates with their real capital and other split and planned
 * savings; the seven the plant implemented carry their cost as actuals
 * (posted 2024-12-31: ITAC records no implementation dates); payback per
 * recommendation is cost over savings (DISCOVERY.md: recommendation 5 at 0.40
 * years, 4 at 4.63); forecast at completion is actual plus the estimate to
 * complete; the plan-vintage rule reads the revision approved strictly before.
 *
 * Purchase orders on Peppol BIS Ordering 3.0's use case 1 (The Supplier AB's
 * order 1: 40 + 30 + 45 EUR), billed with Peppol Billing's base example
 * (lines 2,800 and -1,500): over the order and over the budget are two
 * findings on two bases; closing the order short releases what it did not
 * spend. The EUR budget is the order's own total, approved as a test action.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';
import { createAccount } from './support/world';
import { openFiscalYear, seedChart } from '@/lib/ledger/books';
import { seedSite } from '@/lib/ledger/sites';
import { addParty, ensureControlAccounts, enterBill } from '@/lib/ledger/payables';
import { setBooksSettings } from '@/lib/ledger/settings';
import { addBudget, addEstimate, addInitiative, addPurchaseOrder, approveBudget, closePurchaseOrder, initiativeSummary, listInitiatives, listPurchaseOrders, loadItac } from '@/lib/projects/initiatives';
import { paybackYears, WV0661 } from '../fixtures/wv0661';
import { BASE_EXAMPLE, ORDER_UC1 } from '../fixtures/standards/peppol-examples';

type Conn = Awaited<ReturnType<typeof connect>>;
let conn: Conn;
let userId: number;
let orgId: number;
const acct: Record<string, number> = {};
const byRef: Record<string, number> = {};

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
const c = () => conn as any;

beforeAll(async () => {
  conn = await connect();
  userId = await createAccount(conn, 'initiatives');
  orgId = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [userId]))[0].current_org_id;
  await inBooks(async () => {
    await seedChart(c(), orgId);
    await seedSite(c(), orgId);
    await ensureControlAccounts(c(), orgId);
    for (const y of [2013, 2017, 2024, 2025]) await openFiscalYear(c(), orgId, y);
  });
  for (const r of await rows(conn, `SELECT account_id, account_number FROM gl_accounts WHERE org_id = ?`, [orgId])) acct[r.account_number] = r.account_id;
});

afterAll(async () => {
  await conn?.end();
});

describe("the Phase 5 gate on WV0661's 11 recommendations", () => {
  it('load as candidates with their real capital and other split; the seven implemented carry actuals', async () => {
    const loaded = await inBooks(() =>
      loadItac(c(), orgId, userId, {
        assessment: 'WV0661',
        recommendations: WV0661.recommendations as any,
        actuals: { posted_on: '2024-12-31', capital_account_id: acct['1500'], other_account_id: acct['5700'], paid_from_account_id: acct['1000'], memo: 'DOE ITAC WV0661: implemented (ITAC records no dates)' },
      }),
    );
    expect(loaded).toHaveLength(11);
    for (const l of loaded) byRef[l.itac_ref] = l.initiative_id;
    expect(loaded.filter((l) => l.implemented).map((l) => l.entry_id !== null)).toEqual(Array(7).fill(true));
    const all = await inBooks(() => listInitiatives(c(), orgId, '2025-01-01'));
    const rec = (n: number) => all.find((x) => x!.itac_ref === WV0661.recommendations[n - 1].superId)!;
    expect(rec(1).latest_revision).toMatchObject({ capital: '12049.00', other: '3920.00', total: '15969.00' });
    expect(rec(10).latest_revision).toMatchObject({ capital: '0.00', other: '140.00' });
    // What the plant did: seven, $16,677 (DISCOVERY.md).
    const implemented = all.filter((x) => x!.status === 'completed');
    expect(implemented).toHaveLength(7);
    expect(implemented.reduce((t, x) => t + Math.round(Number(x!.actual.total) * 100), 0) / 100).toBe(16677);
    expect(rec(4).actual).toEqual({ capital: '11115.00', other: '1050.00', total: '12165.00', rebates_received: '0.00' });
  });

  it("payback is cost over the assessors' savings: recommendation 5 at 0.40 years, 4 at 4.63, all eleven as the record gives", async () => {
    const all = await inBooks(() => listInitiatives(c(), orgId, '2025-01-01'));
    for (const r of WV0661.recommendations) {
      const x = all.find((i) => i!.itac_ref === r.superId)!;
      expect(Number(x.payback_years).toFixed(2), r.superId).toBe(paybackYears(r)!.toFixed(2));
      expect(x.payback_basis).toBe('revision 1, not approved');
    }
    const p = (n: number) => Number(all.find((i) => i!.itac_ref === WV0661.recommendations[n - 1].superId)!.payback_years).toFixed(2);
    expect([p(5), p(4)]).toEqual(['0.40', '4.63']);
  });

  it('forecast at completion is actual plus the estimate to complete; variance is budget less it', async () => {
    const id = byRef[WV0661.recommendations[3].superId];
    await inBooks(async () => {
      await approveBudget(c(), orgId, userId, id, { revision: 1, approved_on: '2024-01-15' });
      await addEstimate(c(), orgId, userId, id, { as_of: '2024-12-31', estimate_to_complete: '0.00', basis: 'implemented, per ITAC' });
    });
    const s = (await inBooks(() => initiativeSummary(c(), orgId, id, '2025-01-01')))!;
    expect([s.actual.total, s.estimate_to_complete!.amount, s.forecast_at_completion, s.budget!.total, s.variance]).toEqual(['12165.00', '0.00', '12165.00', '12165.00', '0.00']);
  });

  it('the plan-vintage rule, and an overrun shown as a negative', async () => {
    const id = byRef[WV0661.recommendations[0].superId];
    await inBooks(async () => {
      await approveBudget(c(), orgId, userId, id, { revision: 1, approved_on: '2025-01-10' });
      // A second revision: the capital alone, approved later.
      await addBudget(c(), orgId, userId, id, { capital: '12049.00', other: '0.00', source: 'DOE ITAC WV066101: the capital part only', approved_on: '2025-03-01' });
      await addEstimate(c(), orgId, userId, id, { as_of: '2025-01-15', estimate_to_complete: '15969.00', basis: 'not started: the ITAC cost' });
    });
    const before = (await inBooks(() => initiativeSummary(c(), orgId, id, '2025-02-15')))!;
    expect([before.budget!.revision, before.forecast_at_completion, before.variance]).toEqual([1, '15969.00', '0.00']);
    const after = (await inBooks(() => initiativeSummary(c(), orgId, id, '2025-03-02')))!;
    expect([after.budget!.revision, after.variance]).toEqual([2, '-3920.00']);
    await expect(conn.query(`UPDATE initiative_budgets SET capital = 1 WHERE initiative_id = ? AND revision = 1`, [id])).rejects.toThrow(/never edited/);
  });
});

describe("purchase orders on Peppol's examples", () => {
  let initiative: number;
  let po: number;
  let vendor: number;
  it('an order commits its lines; a bill over a line is over the order, and over the budget, two findings on two bases', async () => {
    vendor = (await inBooks(() => addParty(c(), orgId, 'vendor', { name: ORDER_UC1.seller }))).id;
    initiative = await inBooks(() => addInitiative(c(), orgId, userId, { initiative_name: 'Peppol order use case 1', currency: 'EUR', source: `Peppol BIS Ordering 3.0, ${ORDER_UC1.file}` }));
    await inBooks(() => addBudget(c(), orgId, userId, initiative, { capital: '0.00', other: ORDER_UC1.lineExtensionAmount, source: "the order's own total (a test action)", approved_on: '2013-06-30' }));
    const made = await inBooks(() =>
      addPurchaseOrder(c(), orgId, userId, {
        vendor_id: vendor, initiative_id: initiative, po_number: ORDER_UC1.id, po_date: ORDER_UC1.issueDate, currency: ORDER_UC1.currency,
        lines: ORDER_UC1.lines.map((l) => ({ description: l.itemName, account_id: acct['5000'], kind: 'other' as const, quantity: l.quantity, unit: l.unitCode, amount: l.amount })),
      }),
    );
    po = made.po_id;
    expect(made.findings).toEqual([]);
    let [p] = await inBooks(() => listPurchaseOrders(c(), orgId, po));
    expect([p.ordered, p.billed, p.committed]).toEqual(['115.00', '0.00', '115.00']);

    const lines = await rows(conn, `SELECT po_line_id FROM po_lines WHERE po_id = ? ORDER BY line_no`, [po]);
    const out = { findings: [] as any[] };
    await inBooks(() =>
      enterBill(c(), orgId, userId, {
        vendor_id: vendor, bill_number: BASE_EXAMPLE.id, bill_date: '2017-11-13', currency: 'EUR',
        lines: BASE_EXAMPLE.lines.map((l) => ({ account_id: acct['5000'], amount: l.lineExtensionAmount, description: l.itemName, po_line_id: lines[0].po_line_id })),
      }, undefined, out),
    );
    [p] = await inBooks(() => listPurchaseOrders(c(), orgId, po));
    // Line 1: 40 ordered, 1,300 billed: 1,260 over the order. Lines 2 and 3 still commit 75.
    expect(p.lines.map((l) => [l.ordered, l.billed, l.committed, l.over_po_by])).toEqual([['40.00', '1300.00', '0.00', '1260.00'], ['30.00', '0.00', '30.00', null], ['45.00', '0.00', '45.00', null]]);
    expect(out.findings.map((f) => [f.check, f.action, f.over_by])).toEqual([['actual', 'warn', '1185.00'], ['cumulative', 'warn', '1260.00']]);
  });

  it('closing the order short releases its 75.00; a stop setting refuses a bill over the budget', async () => {
    await inBooks(() => closePurchaseOrder(c(), orgId, po, { closed_on: '2017-12-31', reason: 'nothing more is coming (a test action)' }));
    const [p] = await inBooks(() => listPurchaseOrders(c(), orgId, po));
    expect([p.status, p.committed, p.released]).toEqual(['closed', '0.00', '75.00']);
    expect((await inBooks(() => initiativeSummary(c(), orgId, initiative, '2018-01-01')))!.committed).toBe('0.00');
    await inBooks(() => setBooksSettings(c(), orgId, { budget_check_actual: 'stop' }));
    await expect(
      inBooks(() =>
        enterBill(c(), orgId, userId, {
          vendor_id: vendor, bill_number: `${BASE_EXAMPLE.id} again`, bill_date: '2017-11-13', currency: 'EUR',
          lines: [{ account_id: acct['5000'], amount: '1', description: 'probe', initiative_id: initiative }],
        }),
      ),
    ).rejects.toThrow(/Over the budget/);
    await inBooks(() => setBooksSettings(c(), orgId, { budget_check_actual: 'warn' }));
    const lines = await rows(conn, `SELECT po_line_id FROM po_lines WHERE po_id = ? ORDER BY line_no`, [po]);
    await expect(
      inBooks(() => enterBill(c(), orgId, userId, { vendor_id: vendor, bill_number: 'closed probe', bill_date: '2018-01-02', currency: 'EUR', lines: [{ account_id: acct['5000'], amount: '1', po_line_id: lines[1].po_line_id }] })),
    ).rejects.toThrow(/is closed/);
  });
});
