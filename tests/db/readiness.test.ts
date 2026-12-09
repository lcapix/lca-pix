/**
 * The readiness check (V2 Phase 8, RIGOUR.md 4), against Postgres, on real
 * records only:
 *  - WV0661's year (DOE ITAC, FY2024: NAICS 332813, eGRID RFC West), its
 *    electricity and gas as two annual bills with their quantities, as
 *    tests/db/outputs.test.ts enters them. ITAC gives annual totals with no
 *    service period, so that field is absent for this plant (subset); the
 *    quantities convert and price inside the coating and plating peers'
 *    band, so scope 2 is ready and a forecast model is not (no service
 *    periods, no 24 months);
 *  - a copy with the gas bill's 3,845 MMBtu typed as 384.5 (the slipped
 *    decimal Phase 7 plants): the gas meter's quantity fails its range while
 *    the electricity meter's holds, so the field is drifting;
 *  - the OFX 2.0.1 specification's example statement in a bank account with
 *    nothing on the books: its ledger balance, $200.29 on 1999-10-29, does
 *    not tie (C5), so the field is dead.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';
import { createAccount } from './support/world';
import { openFiscalYear, seedChart } from '@/lib/ledger/books';
import { seedSite } from '@/lib/ledger/sites';
import { addBankAccount, addParty, ensureControlAccounts } from '@/lib/ledger/payables';
import { enterUtilityBill } from '@/lib/ledger/utility-bills';
import { importStatement, parseOfx } from '@/lib/ledger/statements';
import { readiness, readinessFor } from '@/lib/checks/readiness';
import { streamCents, WV0661 } from '../fixtures/wv0661';

type Conn = Awaited<ReturnType<typeof connect>>;
let conn: Conn;
let userId: number;
let orgId: number;
let planted: number;
let bankOrg: number;
let keptElsewhere: number;

async function inBooks<T>(fn: () => Promise<T>, org = () => orgId): Promise<T> {
  await conn.beginTransaction();
  try {
    await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(org()), String(userId)]);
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
const YEAR = { from: '2024-01-01', to: '2024-12-31' };

async function books(o: number) {
  await inBooks(async () => {
    await seedChart(c(), o);
    await seedSite(c(), o);
    await ensureControlAccounts(c(), o);
    for (const y of [1999, 2024]) await openFiscalYear(c(), o, y);
  }, () => o);
}

/** WV0661's year as its two utility bills; `gasMMBtu` lets a copy plant a slipped decimal. */
async function plant(o: number, gasMMBtu: number) {
  await books(o);
  const [g] = await rows(conn, `SELECT facility_id FROM cost_centers WHERE org_id = ? AND code = 'GEN'`, [o]);
  await conn.query(`UPDATE facilities SET region_code = 'RFCW', naics_code = '332813' WHERE facility_id = ? AND org_id = ?`, [g.facility_id, o]);
  await inBooks(async () => {
    const utility = (await addParty(c(), o, 'vendor', { name: 'Electric and gas utility (ITAC does not name it)' })).id;
    const meter = async (kind: string, unit: string) =>
      Number(((await conn.query(`INSERT INTO meters (org_id, facility_id, service_kind, unit) VALUES (?, ?, ?, ?)`, [o, g.facility_id, kind, unit]))[0] as any).insertId);
    await enterUtilityBill(c(), o, userId, {
      vendor_id: utility, meter_id: await meter('electricity', 'kWh'), bill_number: 'WV0661 electricity', bill_date: '2024-12-31',
      lines: [
        { charge_type: 'energy', amount: dollars(streamCents(WV0661, 'EC')), quantity: usage('EC'), unit: 'kWh' },
        { charge_type: 'demand', amount: dollars(streamCents(WV0661, 'ED')), quantity: usage('ED'), unit: 'kW-month' },
        { charge_type: 'fixed', amount: dollars(streamCents(WV0661, 'EF')) },
      ],
    });
    await enterUtilityBill(c(), o, userId, {
      vendor_id: utility, meter_id: await meter('naturalGas', 'MMBtu'), bill_number: 'WV0661 gas', bill_date: '2024-12-31',
      lines: [{ charge_type: 'energy', amount: dollars(streamCents(WV0661, 'E2')), quantity: gasMMBtu, unit: 'MMBtu' }],
    });
  }, () => o);
}

beforeAll(async () => {
  conn = await connect();
  userId = await createAccount(conn, 'readiness');
  orgId = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [userId]))[0].current_org_id;
  planted = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [await createAccount(conn, 'readiness-planted')]))[0].current_org_id;
  bankOrg = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [await createAccount(conn, 'readiness-bank')]))[0].current_org_id;
  await plant(orgId, usage('E2'));
  await plant(planted, usage('E2') / 10);
  await books(bankOrg);
  keptElsewhere = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [await createAccount(conn, 'readiness-elsewhere')]))[0].current_org_id;
  await plant(keptElsewhere, usage('E2'));
  await conn.query(`UPDATE org_settings SET books_kept_in = 'elsewhere' WHERE org_id = ?`, [keptElsewhere]);
});

afterAll(async () => {
  await conn?.end();
});

const field = (r: Awaited<ReturnType<typeof readiness>>, name: string) => r.fields.find((f) => f.field === name)!;

describe("WV0661's real year", () => {
  it('its quantities, NAICS code and grid region are usable; the service period is absent; scope 2 is ready, a forecast model is not', async () => {
    const r = await inBooks(() => readiness(c(), orgId, YEAR));
    expect(field(r, 'bill.energy_quantity')).toMatchObject({ verdict: 'usable', records: 2, present: 2, usable: 2, share: '1.0000' });
    expect(field(r, 'bill.service_period')).toMatchObject({ verdict: 'subset', records: 2, present: 0 });
    expect(field(r, 'facility.naics_code')).toMatchObject({ verdict: 'usable', usable: 1 });
    expect(field(r, 'facility.region_code')).toMatchObject({ verdict: 'usable', usable: 1 });
    for (const f of ['payroll.hours', 'receipt.kg_co2e', 'bank.ledger_balance', 'income.by_facility']) expect(field(r, f).verdict).toBe('subset');
    // The demand line's kW-months are a signal the carbon and benchmarks do not read.
    expect(field(r, 'bill.energy_quantity').checks.C8).toMatch(/^1 demand or other line with a quantity/);
    const cap = Object.fromEntries(r.capabilities.map((x) => [x.capability, x.ready]));
    expect(cap).toEqual({ forecast_model: false, benchmarks: false, scope_2: true, labour_allocation: false, product_footprint: false, cash: false });
    expect(r.ready).toBe(false);
  });

  it('a forecast model gets the data-gap report: no service periods, and 0 of 24 months', async () => {
    const m = await inBooks(() => readinessFor(c(), orgId, 'forecast_model', YEAR));
    expect(m.ready).toBe(false);
    expect(m.waits_on).toEqual(['bill.service_period', '24 months of bills (0 here)']);
    expect(m.gaps.map((g) => [g.field, g.check])).toEqual([
      ['bill.service_period', 'readiness: subset'],
      ['bill.service_period', 'readiness: history'],
    ]);
    for (const g of m.gaps) for (const k of ['what', 'why', 'fix'] as const) expect(g[k].length).toBeGreaterThan(10);
  });
});

describe('a company that keeps its books outside LCAPIX (R5)', () => {
  it('labour, a footprint and cash say where they are done, not "not yet"; their book-only fields are not gaps; the rest is read as before', async () => {
    const r = await inBooks(() => readiness(c(), keptElsewhere, YEAR), () => keptElsewhere);
    const cap = Object.fromEntries(r.capabilities.map((x) => [x.capability, [x.ready, x.kept ?? null]]));
    expect(cap.labour_allocation).toEqual([false, expect.stringMatching(/^On the Plant map: .*payroll is kept outside LCAPIX/)]);
    expect(cap.product_footprint).toEqual([false, expect.stringMatching(/^On Products: .*Stock receipts are kept outside LCAPIX/)]);
    expect(cap.cash).toEqual([false, 'Kept outside LCAPIX, with the bank.']);
    // What it does read is unchanged: scope 2 ready, a forecast model and the benchmarks (sales by facility) not.
    expect([cap.scope_2, cap.forecast_model, cap.benchmarks]).toEqual([[true, null], [false, null], [false, null]]);
    expect(r.gaps.map((g) => g.field).filter((f) => ['payroll.hours', 'receipt.kg_co2e', 'bank.ledger_balance'].includes(f))).toEqual([]);
    expect(r.gaps.some((g) => g.field === 'income.by_facility')).toBe(true);
    // The same year with the books kept in LCAPIX (a new company keeps them elsewhere by default since migrate-243):
    // every gap, as before.
    await conn.query(`UPDATE org_settings SET books_kept_in = 'lcapix' WHERE org_id = ?`, [planted]);
    const here = await inBooks(() => readiness(c(), planted, YEAR), () => planted);
    expect(here.gaps.map((g) => g.field)).toEqual(expect.arrayContaining(['payroll.hours', 'receipt.kg_co2e', 'bank.ledger_balance']));
    expect(here.capabilities.every((x) => x.kept === null)).toBe(true);
  });
});

describe('the check can fail', () => {
  it("the gas bill's slipped decimal: the gas meter's quantity fails its range, the electricity meter's holds: drifting", async () => {
    const r = await inBooks(() => readiness(c(), planted, YEAR), () => planted);
    const f = field(r, 'bill.energy_quantity');
    expect(f).toMatchObject({ verdict: 'drifting', records: 2, present: 2, usable: 1 });
    expect(f.groups.map((g) => g.usable)).toEqual([1, 0]);
    expect(f.checks.C3).toBe("1 priced more than a factor of two beyond the ITAC peers' middle half (or the meter's own median).");
    expect(r.capabilities.find((x) => x.capability === 'scope_2')!.ready).toBe(false);
  });

  it("the OFX example statement against books with nothing in them: $200.29 does not tie, so cash is dead", async () => {
    const file = readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'standards', 'ofx-2.0.1-stmtrs-example.xml'));
    await inBooks(async () => {
      const [cash] = await rows(conn, `SELECT account_id FROM gl_accounts WHERE org_id = ? AND account_number = '1000'`, [bankOrg]);
      const bank = (await addBankAccount(c(), bankOrg, { account_name: 'Checking', gl_account_id: cash.account_id, currency: 'USD' })).bank_account_id;
      await importStatement(c(), bankOrg, userId, bank, { name: 'ofx-2.0.1-stmtrs-example.xml', bytes: file }, parseOfx(file.toString('utf8')));
    }, () => bankOrg);
    const r = await inBooks(() => readiness(c(), bankOrg, { from: '1999-01-01', to: '1999-12-31' }), () => bankOrg);
    expect(field(r, 'bank.ledger_balance')).toMatchObject({ verdict: 'dead', records: 1, present: 1, usable: 0 });
    expect(field(r, 'bank.ledger_balance').checks.C5).toBe("1 where the books' balance of the bank account at that date differs from the bank's.");
  });
});
