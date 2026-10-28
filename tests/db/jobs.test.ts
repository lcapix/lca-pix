/**
 * Job costing (migrate-211, V2 Phase 3f), against Postgres, and the Phase 3
 * gate's identity on WV0661's real record (DOE ITAC, FY2024): its utility
 * streams as bills ($101,150), allocated by the record's own bounds (energy by
 * the production bound, demand by the peak; base load, fees and gas stay on
 * the facility); its 2,080 production hours as one job's hours, charged at
 * production's activity rate; its $2,000,000 of annual sales as that job's
 * revenue (one entry: ITAC records the year's total, no invoices). Then:
 * ledger = job costs + unused capacity + overhead, to the cent.
 *
 * Revenue cases on Peppol BIS Billing 3.0's examples: two invoices on one job
 * (partial invoicing), a credit note against the first, a write-off.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';
import { createAccount } from './support/world';
import { openFiscalYear, postEntry, reverseEntry, seedChart } from '@/lib/ledger/books';
import { seedSite } from '@/lib/ledger/sites';
import { addParty, ensureControlAccounts, enterInvoice } from '@/lib/ledger/payables';
import { enterUtilityBill } from '@/lib/ledger/utility-bills';
import { addCapacity, addRule, runAllocation } from '@/lib/costing/runs';
import { ensureStockAccounts } from '@/lib/costing/inventory';
import { addHours, addJob, chargeJobs, closeJob, costReconciliation, ensureJobAccounts, listJobs, margins, reopenJob } from '@/lib/costing/jobs';
import { streamCents, WV0661 } from '../fixtures/wv0661';
import { BASE_CREDIT_NOTE, BASE_EXAMPLE, billLines, VAT_CATEGORY_S } from '../fixtures/standards/peppol-examples';
import { listSheets, makeSheet } from '@/lib/costing/should-cost-sheets';

type Conn = Awaited<ReturnType<typeof connect>>;
let conn: Conn;
let userId: number;
let orgId: number;
const acct: Record<string, number> = {};
let gen: number;
let prod: number;
let job: number;
let runId: number;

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
const dollars = (v: number | null) => (Number(v) / 100).toFixed(2);
const usage = (code: string) => WV0661.streams.find((s) => s.code === code)!.usage!;
const ITAC = 'DOE ITAC WV0661';

beforeAll(async () => {
  conn = await connect();
  userId = await createAccount(conn, 'jobs');
  orgId = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [userId]))[0].current_org_id;
  await inBooks(async () => {
    await seedChart(c(), orgId);
    await seedSite(c(), orgId);
    await ensureControlAccounts(c(), orgId);
    await ensureStockAccounts(c(), orgId);
    await ensureJobAccounts(c(), orgId);
    for (const y of [2017, 2024]) await openFiscalYear(c(), orgId, y);
  });
  for (const r of await rows(conn, `SELECT account_id, account_number FROM gl_accounts WHERE org_id = ?`, [orgId])) acct[r.account_number] = r.account_id;
  const [g] = await rows(conn, `SELECT cost_center_id, facility_id FROM cost_centers WHERE org_id = ? AND code = 'GEN'`, [orgId]);
  gen = g.cost_center_id;
  prod = await inBooks(async () =>
    Number(((await conn.query(`INSERT INTO cost_centers (org_id, facility_id, code, center_name) VALUES (?, ?, 'PROD', 'Production')`, [orgId, g.facility_id]))[0] as any).insertId),
  );
  await inBooks(async () => {
    const utility = (await addParty(c(), orgId, 'vendor', { name: 'Electric and gas utility (ITAC does not name it)' })).id;
    const meter = async (kind: string, unit: string) =>
      Number(((await conn.query(`INSERT INTO meters (org_id, facility_id, service_kind, unit) VALUES (?, ?, ?, ?)`, [orgId, g.facility_id, kind, unit]))[0] as any).insertId);
    await enterUtilityBill(c(), orgId, userId, {
      vendor_id: utility, meter_id: await meter('electricity', 'kWh'), bill_number: 'WV0661 electricity', bill_date: '2024-12-31',
      lines: [
        { charge_type: 'energy', amount: dollars(streamCents(WV0661, 'EC')), quantity: usage('EC'), unit: 'kWh' },
        { charge_type: 'demand', amount: dollars(streamCents(WV0661, 'ED')), quantity: usage('ED'), unit: 'kW-month' },
        { charge_type: 'fixed', amount: dollars(streamCents(WV0661, 'EF')) },
      ],
    });
    await enterUtilityBill(c(), orgId, userId, {
      vendor_id: utility, meter_id: await meter('naturalGas', 'MMBtu'), bill_number: 'WV0661 gas', bill_date: '2024-12-31',
      lines: [{ charge_type: 'energy', amount: dollars(streamCents(WV0661, 'E2')), quantity: usage('E2'), unit: 'MMBtu' }],
    });
    const productionKwh = (usage('ED') / 12) * WV0661.plant.productionHours.value!;
    await addRule(c(), orgId, {
      basis: 'cost', run_order: 1, rule_name: 'Energy by kWh', from_center_id: gen, account_ids: [acct['5200']], key_kind: 'kWh',
      key_source: `${ITAC}: production at most (kW-months / 12) x production hours; the rest is base load`,
      shares: [{ to_center_id: prod, key_quantity: productionKwh }, { to_center_id: gen, key_quantity: usage('EC') - productionKwh }],
    });
    await addRule(c(), orgId, { basis: 'cost', run_order: 2, rule_name: 'Demand by the peak', from_center_id: gen, account_ids: [acct['5210']], key_kind: 'peak_share', key_source: 'The one production centre sets the peak', shares: [{ to_center_id: prod, key_quantity: 1 }] });
    await addCapacity(c(), orgId, { cost_center_id: prod, driver: 'h', valid_from: '2024-01-01', valid_to: '2024-12-31', practical_capacity: WV0661.plant.productionHours.value!, per_months: 12, source: `${ITAC}: annual production hours` });
  });
  runId = (await inBooks(() => runAllocation(c(), orgId, userId, { period_from: '2024-01-01', period_to: '2024-12-31' }))).run_id;
  job = await inBooks(() =>
    addJob(c(), orgId, {
      job_number: 'WV0661 FY2024', description: `${ITAC}: the year's production (ITAC names no customers)`, opened_on: '2024-01-01',
      quantity: WV0661.plant.productionLevel.value!, unit: 'units',
    }),
  );
});

afterAll(async () => {
  await conn?.end();
});

describe("the Phase 3 gate's identity on WV0661", () => {
  it('2,080 hours charged at $27.03059135 an hour: $56,223.63 to the job, none of production unused', async () => {
    await inBooks(() => addHours(c(), orgId, userId, { job_id: job, cost_center_id: prod, work_date: '2024-12-31', quantity: WV0661.plant.productionHours.value!, source: `${ITAC}: annual production hours` }));
    const charge = (await inBooks(() => chargeJobs(c(), orgId, userId, { run_id: runId })))!;
    expect(charge.charged).toEqual([{ job_id: job, cost_center_id: prod, is_rework: false, hours: '2080.0000', charged: '56223.63', currency: 'USD' }]);
    expect((await inBooks(() => chargeJobs(c(), orgId, userId, { run_id: runId })))!.charged).toEqual([]);
  });

  it('ledger $101,150.00 = jobs $56,223.63 + unused $0.00 + overhead $44,926.37: difference $0.00', async () => {
    const r = (await inBooks(() => costReconciliation(c(), orgId, runId)))!;
    expect(r.by_currency.map(({ centres: _c, ...x }) => x)).toEqual([
      { currency: 'USD', ledger: '101150.00', jobs: '56223.63', unused_capacity: '0.00', overhead: '44926.37', difference: '0.00' },
    ]);
  });

  it("the job's margin: $2,000,000.00 of sales less the $56,223.63 these books hold against it (energy only: ITAC records no other costs)", async () => {
    await inBooks(() =>
      postEntry(c(), orgId, {
        postingDate: '2024-12-31', memo: `${ITAC}: FY2024 sales, the year's total`,
        lines: [{ accountId: acct['1100'], debit: '2000000.00' }, { accountId: acct['4000'], jobId: job, credit: '2000000.00' }],
      }),
    );
    const [j] = await inBooks(() => listJobs(c(), orgId, job));
    const today = new Date().toISOString().slice(0, 10);
    expect(j.totals).toEqual([{ currency: 'USD', cost: '56223.63', revenue: '2000000.00', margin: '1943776.37', kg_co2e: '0.000', work_in_process: '56223.63', margin_basis: 'energy_only', coverage_from: '2024-01-01', coverage_to: today }]);
    expect(j.hours).toMatchObject({ charged: '2080.0000', not_charged: '0.0000', charged_cost: '56223.63' });
    const m = await inBooks(() => margins(c(), orgId));
    expect(m.find((x) => x.customer_id === null)).toMatchObject({ jobs: 1, open_jobs: 1, by_currency: [{ currency: 'USD', revenue: '2000000.00', cost: '56223.63', margin: '1943776.37', revenue_on_no_job: '0.00', margin_basis: 'energy_only', coverage_from: '2024-01-01', coverage_to: today }] });
  });

  it('a second run after the charges sees the same pools: applied cost is not part of a centre', async () => {
    const again = await inBooks(() => runAllocation(c(), orgId, userId, { period_from: '2024-01-01', period_to: '2024-12-31' }));
    const prodPool = again.lines.filter((l: any) => l.cost_center_id === prod).reduce((t: number, l: any) => t + Math.round(Number(l.amount) * 100), 0) / 100;
    expect(prodPool).toBe(56223.63);
  });

  it('closing moves work in process to jobs delivered and changes neither the cost nor the identity; reopening moves it back', async () => {
    await inBooks(() => closeJob(c(), orgId, userId, job, { date: '2024-12-31' }));
    let [j] = await inBooks(() => listJobs(c(), orgId, job));
    expect(j).toMatchObject({ status: 'closed', margin_final: true, work_in_process: [] });
    expect(j.totals[0]).toMatchObject({ cost: '56223.63', work_in_process: '0.00' });
    expect((await inBooks(() => costReconciliation(c(), orgId, runId)))!.by_currency[0].difference).toBe('0.00');
    await expect(inBooks(() => addHours(c(), orgId, userId, { job_id: job, cost_center_id: prod, work_date: '2024-12-31', quantity: 1, source: 'probe' }))).rejects.toThrow(/closed/);
    await inBooks(() => reopenJob(c(), orgId, job, { date: '2024-12-31' }));
    [j] = await inBooks(() => listJobs(c(), orgId, job));
    expect(j).toMatchObject({ status: 'open', work_in_process: [{ currency: 'USD', cost: '56223.63', kg_co2e: null }] });
  });

  it('hours past practical capacity are refused, a job with hours not charged does not close, and job entries are not reversed by hand', async () => {
    await inBooks(() => addHours(c(), orgId, userId, { job_id: job, cost_center_id: prod, work_date: '2024-12-31', quantity: 1, is_rework: true, source: 'capacity probe' }));
    await expect(inBooks(() => chargeJobs(c(), orgId, userId, { run_id: runId }))).rejects.toThrow(/2081\.0000 h of a practical capacity of 2080: the capacity is too low/);
    await expect(inBooks(() => closeJob(c(), orgId, userId, job, { date: '2024-12-31' }))).rejects.toThrow(/not charged yet/);
    const [ch] = await rows(conn, `SELECT entry_id FROM job_charges WHERE org_id = ? AND entry_id IS NOT NULL LIMIT 1`, [orgId]);
    await expect(inBooks(() => reverseEntry(c(), orgId, ch.entry_id, '2024-12-31'))).rejects.toThrow(/Job costing posted this entry/);
  });
});

describe("revenue on Peppol BIS Billing 3.0's examples", () => {
  it('two invoices on one job, a credit note against the first, and a write-off of the second', async () => {
    const customer = (await inBooks(() => addParty(c(), orgId, 'customer', { name: BASE_EXAMPLE.customer }))).id;
    const peppolJob = await inBooks(() => addJob(c(), orgId, { job_number: 'Peppol examples', customer_id: customer, opened_on: '2017-01-01' }));
    const asInvoice = (doc: typeof BASE_EXAMPLE, number: string, kind: 'invoice' | 'credit_note' = 'invoice', applies?: number) => ({
      customer_id: customer, kind, invoice_number: number, invoice_date: doc.issueDate, currency: doc.currency, applies_to_invoice_id: applies ?? null,
      lines: billLines(doc, { goods: acct['4000'], charges: acct['4000'], tax: acct['2300'] }).map(({ account_id, amount, description }) => ({
        account_id, amount, description, job_id: account_id === acct['4000'] ? peppolJob : null,
      })),
    });
    const first = await inBooks(() => enterInvoice(c(), orgId, userId, asInvoice(BASE_EXAMPLE, 'Snippet1 (base example)')));
    const second = await inBooks(() => enterInvoice(c(), orgId, userId, asInvoice(VAT_CATEGORY_S, 'Snippet1 (Vat-category-S)')));
    let [j] = await inBooks(() => listJobs(c(), orgId, peppolJob));
    // Net of VAT: 1,325.00 (base example) + 7,000.00 (Vat-category-S).
    const today = new Date().toISOString().slice(0, 10);
    expect(j.totals).toEqual([{ currency: 'EUR', cost: '0.00', revenue: '8325.00', margin: '8325.00', kg_co2e: '0.000', work_in_process: '0.00', margin_basis: 'energy_only', coverage_from: '2017-01-01', coverage_to: today }]);
    await inBooks(() => enterInvoice(c(), orgId, userId, asInvoice(BASE_CREDIT_NOTE, 'Snippet1 (credit note)', 'credit_note', first)));
    [j] = await inBooks(() => listJobs(c(), orgId, peppolJob));
    expect(j.totals[0].revenue).toBe('7000.00');
    // Written off: a credit note to bad debts for what is open on the second invoice.
    await inBooks(() =>
      enterInvoice(c(), orgId, userId, {
        customer_id: customer, kind: 'credit_note', invoice_number: 'Write-off of Snippet1 (Vat-category-S)', invoice_date: '2017-12-31', currency: 'EUR', applies_to_invoice_id: second,
        lines: [{ account_id: acct['6700'], amount: VAT_CATEGORY_S.payableAmount, description: 'Written off' }],
      }),
    );
    const [bad] = await rows(conn, `SELECT (SUM(debit) - SUM(credit))::text AS b FROM journal_lines WHERE org_id = ? AND account_id = ? AND currency = 'EUR'`, [orgId, acct['6700']]);
    expect(bad.b).toBe('8550.00');
    const m = await inBooks(() => margins(c(), orgId));
    expect(m.find((x) => x.customer_id === customer)!.by_currency).toEqual([{ currency: 'EUR', revenue: '7000.00', cost: '0.00', margin: '7000.00', revenue_on_no_job: '0.00', margin_basis: 'energy_only', coverage_from: '2017-01-01', coverage_to: new Date().toISOString().slice(0, 10) }]);
  });
});

describe("the should-cost sheet on WV0661 (5,200 units a year)", () => {
  it("energy at EIA's US industrial averages, production at its activity rate (flagged: it holds energy), against the job's actual cost per unit", async () => {
    const per = (v: number) => (v / WV0661.plant.productionLevel.value!).toFixed(8);
    const sheet = await inBooks(() =>
      makeSheet(c(), orgId, userId, {
        name: 'WV0661 per unit', unit: '1 unit (ITAC does not say what a unit is)', as_of: '2024-12-31', job_id: job,
        lines: [
          { section: 'energy', name: 'Electricity', quantity: per(usage('EC')), unit: 'kWh', price_from: { kind: 'market', what: 'electricity' } },
          { section: 'energy', name: 'Natural gas', quantity: per(usage('E2')), unit: 'MMBtu', price_from: { kind: 'market', what: 'natural_gas' } },
          { section: 'machine', name: 'Production', quantity: per(WV0661.plant.productionHours.value!), unit: 'h', price_from: { kind: 'activity', run_id: runId, cost_center_id: prod } },
        ],
      }),
    );
    expect(sheet.lines.map((l) => [l.name, l.price, l.amount])).toEqual([
      ['Electricity', '0.0862', '7.73928465'],
      ['Natural gas', '5.04826255', '3.73280184'],
      ['Production', '27.03059135', '10.81223654'],
    ]);
    expect(sheet.warnings).toHaveLength(1);
    expect(sheet.cost).toBe('22.28432303');
    // The job holds $56,223.63 for 5,200 units: production's charge only.
    expect(sheet.actual).toEqual([{ currency: 'USD', job_cost: '56223.63', quantity: '5200.000000', per_unit: '10.81223654', against_should_cost: '-11.47208649', margin_final: false }]);
    const [kept] = await inBooks(() => listSheets(c(), orgId, sheet.sheet_id));
    expect(kept).toMatchObject({ sheet_name: 'WV0661 per unit', as_of: '2024-12-31', cost: '22.28432303' });
  });

  it('a line from a reference the books do not hold is refused', async () => {
    await expect(
      inBooks(() => makeSheet(c(), orgId, userId, { name: 'x', unit: '1', as_of: '2024-12-31', lines: [{ section: 'machine', name: 'GEN', quantity: 1, unit: 'h', price_from: { kind: 'activity', run_id: runId, cost_center_id: gen } }] })),
    ).rejects.toThrow(/no activity rate for centre/);
    await expect(
      inBooks(() => makeSheet(c(), orgId, userId, { name: 'x', unit: '1', as_of: '2024-12-31', lines: [{ section: 'materials', name: 'Unobtainium', quantity: 1, unit: 'kg', price_from: { kind: 'market', what: 'material', substance: 'Unobtainium' } }] })),
    ).rejects.toThrow(/no cited market price/);
  });
});
