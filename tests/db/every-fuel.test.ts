/**
 * SITE-1 (S14, trimmed 2026-12-02: "yes to all four cuts"): the fuels a first user's bills carry reach scope 1. The six
 * already in the factor library stay as they are; a diesel bill is read as distillate fuel oil No. 2 (the same fuel, the
 * EPA GHG Emission Factors Hub's Table 1 row, lib/carbon/factors.ts), so a gallon of diesel is 0.138 MMBtu x 73.96 kg
 * CO2 = 10.21 kg CO2 (Table 2's figure), 10.2402624 kg CO2e with its CH4 and N2O at AR6 (27.0, 273).
 * Coal, wood, No. 6 and kerosene wait for a real plant that burns them.
 *
 * The bill is a real DOE ITAC record (corpus/itac/ITAC_Database_20260830.xlsx, sheet ASSESS, row 1753): AS0598, FY
 * 2025, NV, No. 2 fuel oil (E5) 7,961 MMBtu (AA1753), $153,803 (Z1753), entered as the record states it, dated the last
 * day of its year as importItac dates them, by the bill alone as tests/db/carbon.test.ts enters WV0661 (one posting).
 * kg CO2e per MMBtu at AR6: 73.96 + 0.003 x 27 + 0.0006 x 273 = 74.2048; 7,961 x 74.2048 = 590,744.4128.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';
import { createAccount } from './support/world';
import { openFiscalYear, seedChart } from '@/lib/ledger/books';
import { seedSite } from '@/lib/ledger/sites';
import { addParty, ensureControlAccounts } from '@/lib/ledger/payables';
import { enterUtilityBill } from '@/lib/ledger/utility-bills';
import { factors, facilityInventory, pick, runEmissions, seedFactors } from '@/lib/carbon/emissions';
import { money } from '@/lib/exact-money';
import { serviceOf } from '@/lib/intake/rules';

type Conn = Awaited<ReturnType<typeof connect>>;
let conn: Conn;
let userId: number;
let orgId: number;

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
  userId = await createAccount(conn, 'everyfuel');
  orgId = (await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [userId]))[0].current_org_id;
  await inBooks(async () => {
    await seedChart(c(), orgId);
    await seedSite(c(), orgId);
    await ensureControlAccounts(c(), orgId);
    await openFiscalYear(c(), orgId, 2025);
    await seedFactors(c(), orgId);
  });
  await inBooks(async () => {
    const plant = Number(((await conn.query(`INSERT INTO facilities (org_id, facility_name) VALUES (?, 'ITAC AS0598')`, [orgId]))[0] as any).insertId);
    const supplier = (await addParty(c(), orgId, 'vendor', { name: 'Fuel supplier (ITAC does not name it)' })).id;
    // The meter's service is what the row's own words read as: "diesel" and "#2 fuel oil" are both fuel oil No. 2.
    const kind = serviceOf('#2 fuel oil')!.service_kind;
    const meter = Number(((await conn.query(`INSERT INTO meters (org_id, facility_id, service_kind, unit) VALUES (?, ?, ?, 'MMBtu')`, [orgId, plant, kind]))[0] as any).insertId);
    await enterUtilityBill(c(), orgId, userId, {
      vendor_id: supplier, meter_id: meter, bill_number: 'AS0598 E5', bill_date: '2025-12-31',
      lines: [{ charge_type: 'energy', amount: '153803.00', quantity: 7961, unit: 'MMBtu' }],
    });
  });
});

afterAll(async () => {
  await conn?.end();
});

describe('a diesel bill reaches scope 1 as fuel oil No. 2 (SITE-1, trim 1)', () => {
  it("diesel's own words read as fuel oil No. 2; a gallon at the Hub's heat content and factors", async () => {
    expect(serviceOf('Diesel')).toEqual({ service_kind: 'fuelOil2', charge: 'energy', said: 'diesel, read as fuel oil No. 2' });
    expect(serviceOf('Coal')).toBeNull();
    const got = pick(await factors(c(), orgId), { activity: 'fuelOil2', region: null, unit: 'gal', day: '2025-06-30' });
    if ('reason' in got) throw new Error(got.reason);
    // 0.138 x 74.2048 = 10.2402624 kg CO2e; its CO2 alone, 0.138 x 73.96 = 10.20648, is Table 2's 10.21 kg a gallon.
    expect([got.qtyFactor(money(1)!).times(got.factor.per_unit).toDecimalPlaces(7).toString(), got.factor.scope]).toEqual(['10.2402624', 1]);
  });

  it('a real No. 2 fuel oil bill (ITAC AS0598, FY 2025) is counted in scope 1 at its factor', async () => {
    const run = await inBooks(() => runEmissions(c(), orgId, userId, { period_from: '2025-01-01', period_to: '2025-12-31' }));
    expect(run.uncounted).toEqual([]);
    expect(run.posted.map((p) => [p.activity, p.scope, p.quantity, p.kg_co2e])).toEqual([['fuelOil2', 1, '7961.000000', '590744.413']]);
    const inv = await inBooks(() => facilityInventory(c(), orgId, { from: '2025-01-01', to: '2025-12-31' }));
    expect(String(inv.scope_1.kg_co2e)).toBe('590744.413');
  });
});
