/**
 * Stock on the books (migrate-209, V2 Phase 3d), against Postgres: Odoo's
 * published AVCO example (receive 8 for $10/unit and 4 for $16/unit, deliver
 * 10, receive 2 for $6/unit) received, issued to a job and posted; stock on
 * hand equal to the inventory account to the cent; a back-dated receipt
 * revaluing a later issue with an entry of its own, logged; a back-dated issue
 * that would leave a later one short, refused; the purchase unit converted
 * once; freight spread exactly; a customer's material tracked and never
 * valued; below zero by ERPNext's rule when the organisation allows it; moves
 * never edited or deleted; another organisation's job or item refused.
 *
 * The example's dates are not in it: the moves are dated a day apart in
 * March 2024. Carbon on the example's lots mirrors their dollars (a test of
 * the arithmetic, said in each lot's source), never a factor.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';
import { createAccount } from './support/world';
import { openFiscalYear, postEntry, reverseEntry, seedChart } from '@/lib/ledger/books';
import { seedSite } from '@/lib/ledger/sites';
import { addParty, ensureControlAccounts } from '@/lib/ledger/payables';
import { addItem, addLocation, ensureStockAccounts, listItems, onHand, receiveStock, recordMove } from '@/lib/costing/inventory';
import { addJob, listJobs } from '@/lib/costing/jobs';
import { setBooksSettings } from '@/lib/ledger/settings';
import { runAllocation } from '@/lib/costing/runs';

type Conn = Awaited<ReturnType<typeof connect>>;
let conn: Conn;
let userId: number;
let orgId: number;
let otherOrg: number;
const acct: Record<string, number> = {};
let loc: number;
let gen: number;
let job: number;
let customer: number;

const MIRROR = 'mirrors the example lot\'s dollars: a test of the arithmetic, not a factor';

async function inBooks<T>(fn: () => Promise<T>, org = () => orgId, reason?: string): Promise<T> {
  await conn.beginTransaction();
  try {
    await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(org()), String(userId)]);
    if (reason) await conn.query(`SELECT set_config('app.override_reason', ?, true)`, [reason]);
    const out = await fn();
    await conn.commit();
    return out;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  }
}
const c = () => conn as any;
const item = (name: string, extra: Record<string, unknown> = {}) => inBooks(() => addItem(c(), orgId, { item_name: name, stock_unit: 'each', ...extra } as any));
const receive = (date: string, lines: any[], extra: Record<string, unknown> = {}) => inBooks(() => receiveStock(c(), orgId, userId, { move_date: date, location_id: loc, lines, ...extra } as any));
const move = (b: Record<string, unknown>) => inBooks(() => recordMove(c(), orgId, userId, { location_id: loc, ...b } as any));
const balance = async (number: string, jobId?: number) =>
  (
    await rows(
      conn,
      `SELECT (coalesce(SUM(debit), 0) - coalesce(SUM(credit), 0))::text AS b, coalesce(SUM(kg_co2e), 0) AS kg FROM journal_lines
        WHERE org_id = ? AND account_id = ? AND (?::integer IS NULL OR job_id = ?::integer)`,
      [orgId, acct[number], jobId ?? null, jobId ?? null],
    )
  )[0];
const chain = (itemId: number) =>
  rows(conn, `SELECT move_id, kind, quantity::text AS q, value::text AS v, qty_after::text AS qa, value_after::text AS va FROM stock_moves WHERE org_id = ? AND item_id = ? ORDER BY move_date, move_id`, [orgId, itemId]);

beforeAll(async () => {
  conn = await connect();
  userId = await createAccount(conn, 'inventory');
  orgId = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [userId]))[0].current_org_id;
  const otherUser = await createAccount(conn, 'inventory-other');
  otherOrg = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [otherUser]))[0].current_org_id;
  for (const o of [orgId, otherOrg]) {
    await inBooks(async () => {
      await seedChart(c(), o);
      await seedSite(c(), o);
      await ensureControlAccounts(c(), o);
      await ensureStockAccounts(c(), o);
      await openFiscalYear(c(), o, 2024);
    }, () => o);
  }
  for (const r of await rows(conn, `SELECT account_id, account_number FROM gl_accounts WHERE org_id = ?`, [orgId])) acct[r.account_number] = r.account_id;
  gen = (await rows(conn, `SELECT cost_center_id FROM cost_centers WHERE org_id = ? AND code = 'GEN'`, [orgId]))[0].cost_center_id;
  loc = await inBooks(() => addLocation(c(), orgId, { location_name: 'Stores' }));
  customer = (await inBooks(() => addParty(c(), orgId, 'customer', { name: 'Customer of job 1' }))).id;
  job = await inBooks(() => addJob(c(), orgId, { job_number: 'J-1', customer_id: customer, opened_on: '2024-03-01' }));
});

afterAll(async () => {
  await conn?.end();
});

describe("Odoo's AVCO example, posted", () => {
  let product: number;
  it('receive 8 at $10 and 4 at $16, deliver 10 to a job, receive 2 at $6: $36 for 4 on hand, the ledger agreeing to the cent', async () => {
    product = await item('Odoo AVCO example product');
    await receive('2024-03-01', [{ item_id: product, quantity: 8, amount: '80.00', kg_co2e: 80, carbon_source: MIRROR }]);
    await receive('2024-03-02', [{ item_id: product, quantity: 4, amount: '64.00', kg_co2e: 64, carbon_source: MIRROR }]);
    const issue = await move({ kind: 'issue', move_date: '2024-03-03', item_id: product, quantity: 10, job_id: job });
    await receive('2024-03-04', [{ item_id: product, quantity: 2, amount: '12.00', kg_co2e: 12, carbon_source: MIRROR }]);

    expect((await chain(product)).map((m) => [m.qa, m.va])).toEqual([
      ['8.000000', '80.00'], ['12.000000', '144.00'], ['2.000000', '24.00'], ['4.000000', '36.00'],
    ]);
    // The issue: work in process on the job, $120 and 120 kg; inventory down by the same.
    const lines = await rows(conn, `SELECT account_id, job_id, debit::text AS d, credit::text AS cr, kg_co2e FROM journal_lines WHERE entry_id = ? ORDER BY line_id`, [issue.entry_id]);
    expect(lines).toEqual([
      { account_id: acct['1200'], job_id: null, d: '0.00', cr: '120.00', kg_co2e: -120 },
      { account_id: acct['1210'], job_id: job, d: '120.00', cr: '0.00', kg_co2e: 120 },
    ]);
    const stock = await inBooks(() => onHand(c(), orgId, '2024-03-31'));
    expect(stock.stock.find((s) => s.item_id === product)).toMatchObject({ quantity: '4.000000', value: '36.00', average_cost: '9.00000000', kg_co2e: '36.000' });
    expect(stock.reconciliation).toEqual([{ account_id: acct['1200'], stock_value: '36.00', ledger_balance: '36.00', difference: '0.00' }]);
    // Received, not yet billed: $156 waiting for the vendor's bills.
    expect((await balance('2110')).b).toBe('-156.00');
    // The inventory account's kg is the carbon on hand.
    expect(Number((await balance('1200')).kg)).toBeCloseTo(36, 6);
  });

  it("the job carries the issue's cost and carbon", async () => {
    const [j] = await inBooks(() => listJobs(c(), orgId, job));
    expect(j.work_in_process).toEqual([{ currency: 'USD', cost: '120.00', kg_co2e: '120.000' }]);
    expect(j.material).toEqual([
      { item_id: product, item_name: 'Odoo AVCO example product', unit: 'each', customer_owned: false, quantity: '10.000000', value: '120.00', kg_co2e: '120.000', uncounted_quantity: '0.000000' },
    ]);
    expect(j.carbon_uncounted).toBe(false);
  });

  it("a stock move's entry is not reversed by hand; a reversal of an entry to a job keeps its job", async () => {
    const [e] = await rows(conn, `SELECT entry_id FROM stock_moves WHERE org_id = ? AND item_id = ? AND kind = 'issue'`, [orgId, product]);
    await expect(inBooks(() => reverseEntry(c(), orgId, e.entry_id, '2024-03-05'))).rejects.toThrow(/record a return, a count or scrap/);
    const manual = await inBooks(() =>
      postEntry(c(), orgId, { postingDate: '2024-03-05', memo: 'Reversal probe: a line on J-1', lines: [{ accountId: acct['1210'], jobId: job, debit: '1.00' }, { accountId: acct['2000'], credit: '1.00' }] }),
    );
    const rev = await inBooks(() => reverseEntry(c(), orgId, manual, '2024-03-05'));
    const lines = await rows(conn, `SELECT job_id FROM journal_lines WHERE entry_id = ? ORDER BY line_id`, [rev]);
    expect(lines.map((l) => l.job_id)).toEqual([job, null]);
  });
});

describe('back-dated moves', () => {
  it('a receipt dated before an issue revalues it: a new entry on the issue\'s date, logged', async () => {
    const p = await item('Back-dated receipt probe');
    await receive('2024-04-01', [{ item_id: p, quantity: 8, amount: '80.00', kg_co2e: 80, carbon_source: MIRROR }]);
    const issue = await move({ kind: 'issue', move_date: '2024-04-03', item_id: p, quantity: 6, job_id: job });
    expect((await chain(p))[1].v).toBe('-60.00');
    const back = await receive('2024-04-02', [{ item_id: p, quantity: 4, amount: '64.00', kg_co2e: 64, carbon_source: MIRROR }]);
    // At $12 now: the issue takes $72.
    expect((await chain(p)).map((m) => [m.kind, m.v, m.va])).toEqual([['receipt', '80.00', '80.00'], ['receipt', '64.00', '144.00'], ['issue', '-72.00', '72.00']]);
    const [rv] = await rows(conn, `SELECT old_value::text AS o, new_value::text AS n, caused_by_move_id, entry_id FROM stock_revaluations WHERE org_id = ? AND move_id = ?`, [orgId, issue.move_id]);
    expect(rv).toMatchObject({ o: '-60.00', n: '-72.00', caused_by_move_id: back.move_ids[0] });
    const [entry] = await rows(conn, `SELECT posting_date::text AS d FROM journal_entries WHERE entry_id = ?`, [rv.entry_id]);
    expect(entry.d).toBe('2024-04-03');
    const lines = await rows(conn, `SELECT account_id, job_id, debit::text AS d, credit::text AS cr FROM journal_lines WHERE entry_id = ? ORDER BY account_id`, [rv.entry_id]);
    expect(lines).toEqual([
      { account_id: acct['1200'], job_id: null, d: '0.00', cr: '12.00' },
      { account_id: acct['1210'], job_id: job, d: '12.00', cr: '0.00' },
    ]);
    const stock = await inBooks(() => onHand(c(), orgId, '2024-04-30'));
    expect(stock.reconciliation[0].difference).toBe('0.00');
  });

  it('an issue dated before a later one that it would leave short is refused, and nothing is written', async () => {
    const p = await item('Back-dated issue probe');
    await receive('2024-05-01', [{ item_id: p, quantity: 8, amount: '80.00' }]);
    await move({ kind: 'issue', move_date: '2024-05-05', item_id: p, quantity: 8, cost_center_id: gen });
    const before = (await chain(p)).length;
    await expect(move({ kind: 'issue', move_date: '2024-05-02', item_id: p, quantity: 1, cost_center_id: gen })).rejects.toThrow(/short by 1\.000000/);
    expect((await chain(p)).length).toBe(before);
  });

  it('a revaluation into a closed period is refused unless the named role gives a reason', async () => {
    const p = await item('Closed-period probe');
    await receive('2024-06-03', [{ item_id: p, quantity: 2, amount: '20.00' }]);
    await move({ kind: 'issue', move_date: '2024-06-20', item_id: p, quantity: 1, cost_center_id: gen });
    await conn.query(`UPDATE fiscal_periods SET is_closed = true, closed_at = now() WHERE org_id = ? AND starts_on = '2024-06-01'`, [orgId]);
    await expect(receive('2024-07-01', [{ item_id: p, quantity: 1, amount: '1.00' }])).resolves.toBeTruthy();
    // Dated in June, it would revalue the closed June issue (and post into June itself).
    await expect(receive('2024-06-10', [{ item_id: p, quantity: 2, amount: '40.00' }])).rejects.toThrow(/is closed/);
    // Reopening takes the owner and a reason (migrate-217); the owner reopens it here.
    await inBooks(() => conn.query(`UPDATE fiscal_periods SET is_closed = false WHERE org_id = ? AND starts_on = '2024-06-01'`, [orgId]), () => orgId, 'reopened after the closed-period probe');
  });
});

describe('units, freight, carbon not given', () => {
  it('a drum is 208.197648 L (55 US gallons); bought by the drum, kept in litres', async () => {
    const p = await item('Bright nickel additive', { stock_unit: 'L', purchase_unit: 'drum', stock_per_purchase: 208.197648 });
    const r = await receive('2024-03-10', [{ item_id: p, quantity: 2, unit: 'drum', amount: '0.00' }]);
    const [m] = await rows(conn, `SELECT entered_quantity::text AS eq, entered_unit, quantity::text AS q FROM stock_moves WHERE move_id = ?`, [r.move_ids[0]]);
    expect(m).toEqual({ eq: '2.000000', entered_unit: 'drum', q: '416.395296' });
    await expect(receive('2024-03-10', [{ item_id: p, quantity: 1, unit: 'gal', amount: '1.00' }])).rejects.toThrow(/kept in L and bought in drum, not gal/);
  });

  it('freight spreads over the lines by value, to the cent, the last line taking the rounding', async () => {
    const a = await item('Freight probe A');
    const b = await item('Freight probe B');
    const r = await receive('2024-03-11', [{ item_id: a, quantity: 8, amount: '80.00' }, { item_id: b, quantity: 4, amount: '64.00' }], { freight: { amount: '10.00', basis: 'value' } });
    const vals = await rows(conn, `SELECT value::text AS v FROM stock_moves WHERE move_id = ANY(?::integer[]) ORDER BY move_id`, [r.move_ids]);
    // 10.00 x 80/144 = 5.555... -> 5.56; the last takes 4.44.
    expect(vals.map((x) => x.v)).toEqual(['85.56', '68.44']);
  });

  it("an uncounted line cannot carry the freight's carbon (it would read as complete)", async () => {
    const a = await item('Uncounted freight probe');
    await expect(
      receive('2024-03-12', [{ item_id: a, quantity: 1, amount: '1.00' }], { freight: { amount: '1.00', kg_co2e: 1, carbon_source: 'carrier', basis: 'value' } }),
    ).rejects.toThrow(/uncounted line cannot carry the freight's carbon/);
  });

  it('stock received with no carbon is uncounted on the move and the job, never zero', async () => {
    const p = await item('No-carbon probe');
    await receive('2024-03-13', [{ item_id: p, quantity: 4, amount: '8.00' }]);
    await move({ kind: 'issue', move_date: '2024-03-14', item_id: p, quantity: 1, job_id: job });
    const [j] = await inBooks(() => listJobs(c(), orgId, job));
    expect(j.material.find((m: any) => m.item_id === p)).toMatchObject({ kg_co2e: '0.000', uncounted_quantity: '1.000000' });
    expect(j.carbon_uncounted).toBe(true);
  });
});

describe("a customer's material", () => {
  it('tracked in and out on the job, never valued, never posted', async () => {
    const parts = await item('Customer parts for J-1', { owner: 'customer', customer_id: customer });
    const inn = await move({ kind: 'customer_in', move_date: '2024-03-02', item_id: parts, quantity: 500, job_id: job });
    const out = await move({ kind: 'customer_out', move_date: '2024-03-20', item_id: parts, quantity: 300, job_id: job });
    expect([inn.entry_id, out.entry_id]).toEqual([null, null]);
    await expect(move({ kind: 'customer_out', move_date: '2024-03-21', item_id: parts, quantity: 300, job_id: job })).rejects.toThrow(/short by 100\.000000/);
    await expect(receive('2024-03-02', [{ item_id: parts, quantity: 1, amount: '1.00' }])).rejects.toThrow(/customer's material/);
    await expect(item('Customer parts, valued', { owner: 'customer', customer_id: customer, kg_co2e_per_unit: 1, carbon_source: 'x' })).rejects.toThrow(/never valued/);
  });
});

describe('below zero, when the organisation allows it (ERPNext)', () => {
  it('the issue is flagged; the next receipt resets the average and posts the difference to stock adjustments; the ledger still agrees', async () => {
    await inBooks(() => setBooksSettings(c(), orgId, { allow_negative_stock: true }));
    const p = await item('Below-zero probe');
    await receive('2024-08-01', [{ item_id: p, quantity: 8, amount: '80.00' }]);
    await move({ kind: 'issue', move_date: '2024-08-02', item_id: p, quantity: 10, cost_center_id: gen });
    const r = await receive('2024-08-03', [{ item_id: p, quantity: 4, amount: '64.00' }]);
    const [m] = await rows(conn, `SELECT value_after::text AS va, correction_value::text AS cv FROM stock_moves WHERE move_id = ?`, [r.move_ids[0]]);
    expect(m).toEqual({ va: '32.00', cv: '-12.00' });
    const adj = await rows(conn, `SELECT debit::text AS d FROM journal_lines WHERE entry_id = ? AND account_id = ?`, [r.entry_id, acct['5010']]);
    expect(adj).toEqual([{ d: '12.00' }]);
    const flagged = await rows(conn, `SELECT negative_stock FROM stock_moves WHERE org_id = ? AND item_id = ? ORDER BY move_date`, [orgId, p]);
    expect(flagged.map((f) => Boolean(f.negative_stock))).toEqual([false, true, false]);
    expect((await inBooks(() => onHand(c(), orgId, '2024-08-31'))).reconciliation[0].difference).toBe('0.00');
    await inBooks(() => setBooksSettings(c(), orgId, { allow_negative_stock: false }));
  });
});

describe('the rules hold in the database', () => {
  it("a move's own facts are never edited, and a move is never deleted", async () => {
    const [m] = await rows(conn, `SELECT move_id FROM stock_moves WHERE org_id = ? AND kind = 'receipt' LIMIT 1`, [orgId]);
    await expect(conn.query(`UPDATE stock_moves SET move_date = '2024-01-01' WHERE move_id = ?`, [m.move_id])).rejects.toThrow(/never edited/);
    await expect(conn.query(`UPDATE stock_moves SET value = value + 1 WHERE move_id = ?`, [m.move_id])).rejects.toThrow(/never edited/);
    await expect(conn.query(`DELETE FROM stock_moves WHERE move_id = ?`, [m.move_id])).rejects.toThrow(/never deleted/);
  });

  it("another organisation's job or item is refused", async () => {
    const theirJob = await inBooks(() => addJob(c(), otherOrg, { job_number: 'X-1', opened_on: '2024-03-01' }), () => otherOrg);
    const theirItem = await inBooks(() => addItem(c(), otherOrg, { item_name: 'Their item', stock_unit: 'each' }), () => otherOrg);
    const p = await item('Cross-org probe');
    await receive('2024-03-15', [{ item_id: p, quantity: 1, amount: '1.00' }]);
    await expect(move({ kind: 'issue', move_date: '2024-03-16', item_id: p, quantity: 1, job_id: theirJob })).rejects.toThrow();
    await expect(receive('2024-03-16', [{ item_id: theirItem, quantity: 1, amount: '1.00' }])).rejects.toThrow(/not in these books/);
    expect((await rows(conn, `SELECT COUNT(*)::int AS n FROM stock_moves WHERE org_id = ? AND job_id = ?`, [orgId, theirJob]))[0].n).toBe(0);
  });

  it("a carbon allocation run reads expense lines only: carbon in stock or a job's work in process is not the period's", async () => {
    const run = await inBooks(() => runAllocation(c(), orgId, userId, { basis: 'carbon', period_from: '2024-03-01', period_to: '2024-03-31' }));
    const accountsRead = new Set(run.lines.map((l: any) => l.account_id));
    expect(accountsRead.has(acct['1200'])).toBe(false);
    expect(accountsRead.has(acct['1210'])).toBe(false);
  });
});

describe('the Stock list (UI-1)', () => {
  it("lists what the plant keeps in stock, not the starter Library or a product's parts never received; a receipt can still name any", async () => {
    await item('Stock list: drum of solvent');
    // As the workspace writes them: a starter Library item and a product's part, keyed, never stocked.
    for (const [name, key, library] of [['Stock list: starter steel sheet', 'stock-list-steel', true], ['Stock list: bolt of a product', 'stock-list-bolt', false]] as const)
      await conn.query(`INSERT INTO stock_items (org_id, item_name, stock_unit, category, stocked, item_key, library) VALUES (?, ?, 'piece', 'part', false, ?, ?)`, [orgId, name, key, library]);
    const names = async (stockedOnly: boolean) => (await inBooks(() => listItems(c(), orgId, undefined, { stockedOnly }))).map((i) => i.item_name).filter((n) => n.startsWith('Stock list:'));
    expect(await names(true)).toEqual(['Stock list: drum of solvent']);
    expect(await names(false)).toEqual(['Stock list: bolt of a product', 'Stock list: drum of solvent', 'Stock list: starter steel sheet']);
  });
});

describe('one item (S6, LNK-6): a receipt on an item the products and the Library share', () => {
  it("brings it into stock with the starting chart's accounts and reads its one factor history: 100 kg of steel at worldsteel's 1.92 kg CO2e a kg", async () => {
    // As the workspace keeps the Library's steel sheet (lib/workspace/library.ts): keyed, never stocked, its price and
    // factor as dated rows with their sources (the Census import price; worldsteel's global average).
    const steel = await inBooks(async () => {
      const id = Number((await c().query(`INSERT INTO stock_items (org_id, item_name, stock_unit, category, stocked, item_key, library) VALUES (?, 'Steel sheet, 2 mm cold-rolled', 'kg', 'material', false, 'one-item-steel', true)`, [orgId]))[0].insertId);
      await c().query(`INSERT INTO item_prices (org_id, item_id, price, per_unit, source, source_kind, source_year) VALUES (?, ?, '1.27872297', 'kg', 'U.S. Census Bureau FT-900A supplement, imports of cold-rolled sheet, Dec 2025', 'published', 2025)`, [orgId, id]);
      const f = Number((await c().query(`INSERT INTO ghg_factors (org_id, activity, scope, scope3_category, unit, co2e_kg, valid_from, source, factor_set) VALUES (?, 'one-item-steel', 3, 1, 'kg', 1.92, '1900-01-01', 'worldsteel Sustainability Indicators 2025, global average', 'worldsteel')`, [orgId]))[0].insertId);
      await c().query(`INSERT INTO item_factors (org_id, item_id, factor_id, rule, source_kind, source_year) VALUES (?, ?, ?, 'global', 'published', 2024)`, [orgId, id, f]);
      return id;
    });
    const listed = async (stockedOnly: boolean) => (await inBooks(() => listItems(c(), orgId, steel, { stockedOnly })))[0];
    // Stock reads the same price and factor the Library holds, before any receipt.
    expect([(await listed(false)).price, (await listed(false)).factor]).toEqual([
      { value: '1.27872297', per_unit: 'kg', source: 'U.S. Census Bureau FT-900A supplement, imports of cold-rolled sheet, Dec 2025' },
      { value: '1.92', per_unit: 'kg', source: 'worldsteel Sustainability Indicators 2025, global average (global factor)' },
    ]);
    expect(await listed(true)).toBeUndefined();
    // 100 kg received at the Census price ($127.87): no carbon figure on the line, so the item's factor: 192 kg.
    const r = await receive('2024-03-20', [{ item_id: steel, quantity: 100, amount: '127.87' }]);
    const [m] = await rows(conn, `SELECT kg_co2e::text AS kg, carbon_source FROM stock_moves WHERE org_id = ? AND move_id = ?`, [orgId, r.move_ids[0]]);
    expect(m).toEqual({ kg: '192.000', carbon_source: 'worldsteel Sustainability Indicators 2025, global average (global factor)' });
    const [s] = await rows(conn, `SELECT stocked, inventory_account_id, consumption_account_id FROM stock_items WHERE org_id = ? AND item_id = ?`, [orgId, steel]);
    expect([Boolean(s.stocked), s.inventory_account_id, s.consumption_account_id]).toEqual([true, acct['1200'], acct['5000']]);
    expect((await listed(true))?.item_name).toBe('Steel sheet, 2 mm cold-rolled');
  });
});
