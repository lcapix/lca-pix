/**
 * T4, C1 and C3 on the database, through the same requests the screens make: two sites on two grids sum to the company
 * and neither shows the other's; refrigerants and scope 3 rows reach the inventory; a second company sees none of it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import Decimal from 'decimal.js'
import { readFileSync } from 'node:fs'
import { connect, rows } from './support/db'
import { createAccount } from './support/world'
import { openFiscalYear, seedChart } from '@/lib/ledger/books'
import { seedSite } from '@/lib/ledger/sites'
import { addParty, ensureControlAccounts } from '@/lib/ledger/payables'
import { enterUtilityBill } from '@/lib/ledger/utility-bills'
import { ensureStockAccounts } from '@/lib/costing/inventory'
import { ensureJobAccounts } from '@/lib/costing/jobs'
import { addActivity, addRefrigerant, endRow, refrigerantRows } from '@/lib/carbon/activity'
import { facilityInventory, runEmissions, seedFactors } from '@/lib/carbon/emissions'
import { scope3Rows } from '@/lib/reports/scope3'
import { wasteChecks } from '@/lib/site/waste'
import { serveWorkspace, WorkspaceRollback } from '@/lib/workspace/sql'
import { FREIGHT, TRIPS, TWO_SITES as H } from '../lib/t4/hand'

let conn: Awaited<ReturnType<typeof connect>>
let userId: number, orgId: number, otherUser: number, otherOrg: number, north: number, south: number, gasRow: number
const c = () => conn as any
const sum = (a: string, b: string) => new Decimal(a).plus(b).toFixed(3)
const YEAR = { from: '2024-01-01', to: '2024-12-31' }

async function as<T>(org: number, user: number, fn: () => Promise<T>, app = false): Promise<T> {
  await conn.beginTransaction()
  try {
    if (app) await conn.query(`SET LOCAL ROLE lcapix_app`)
    await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(org), String(user)])
    const out = await fn(); await conn.commit(); return out
  } catch (e) { await conn.rollback().catch(() => {}); if (e instanceof WorkspaceRollback) return e.response as T; throw e }
}
const mine = <T>(fn: () => Promise<T>) => as(orgId, userId, fn)
const get = (path: string[], query: Record<string, string> = {}, who: [number, number] = [orgId, userId]) => as(...who, () => serveWorkspace(c(), ...who, { method: 'GET', path, query } as any))
const post = (path: string[], body: any) => mine(() => serveWorkspace(c(), orgId, userId, { method: 'POST', path, query: {}, body } as any))

beforeAll(async () => {
  conn = await connect()
  // The test connection is a superuser, which row-level security does not bind: the leak checks run as the app's role.
  await conn.query(readFileSync('db/pg/roles/app-role.sql', 'utf8'))
  const make = async (label: string): Promise<[number, number]> => {
    const u = await createAccount(conn, label)
    return [u, Number((await rows<any>(conn, `SELECT current_org_id FROM account WHERE id = ?`, [u]))[0].current_org_id)]
  }
  ;[userId, orgId] = await make('t4-sites')
  ;[otherUser, otherOrg] = await make('t4-other')
  await as(otherOrg, otherUser, () => seedSite(c(), otherOrg))
  await mine(async () => {
    await seedChart(c(), orgId); await seedSite(c(), orgId); await ensureControlAccounts(c(), orgId); await ensureStockAccounts(c(), orgId); await ensureJobAccounts(c(), orgId)
    await openFiscalYear(c(), orgId, 2024); await seedFactors(c(), orgId)
    north = Number((await rows<any>(conn, `SELECT facility_id FROM facilities WHERE org_id = ?`, [orgId]))[0].facility_id)
    await conn.query(`UPDATE facilities SET facility_name = 'North', region_code = 'RFCW' WHERE facility_id = ?`, [north])
    south = Number(((await conn.query(`INSERT INTO facilities (org_id, facility_name, region_code) VALUES (?, 'South', 'SRVC')`, [orgId]))[0] as any).insertId)
    const utility = (await addParty(c(), orgId, 'vendor', { name: 'A utility' })).id
    const bill = async (fac: number, kind: string, unit: string, quantity: number, amount: string) => {
      const meter = Number(((await conn.query(`INSERT INTO meters (org_id, facility_id, service_kind, unit) VALUES (?, ?, ?, ?)`, [orgId, fac, kind, unit]))[0] as any).insertId)
      await enterUtilityBill(c(), orgId, userId, { vendor_id: utility, meter_id: meter, bill_number: `${fac} ${kind}`, bill_date: '2024-12-31', service_start: '2024-01-01', service_end: '2024-12-31', lines: [{ charge_type: 'energy', amount, quantity, unit }] } as any)
    }
    await bill(north, 'electricity', 'kWh', H.north.kwh, '12000.00')
    await bill(north, 'naturalGas', 'MMBtu', H.north.mmbtu, '9000.00')
    await bill(south, 'electricity', 'kWh', H.south.kwh, '8000.00')
    await runEmissions(c(), orgId, userId, { period_from: YEAR.from, period_to: YEAR.to })
    gasRow = await addRefrigerant(c(), orgId, userId, { facilityId: south, day: '2024-06-03', equipment: 'Chiller 1', gas: 'R-410A', added: '2.5', unit: 'kg', source: 'test', sourceKind: 'typed' } as any)
  })
})
afterAll(async () => { await conn?.end() })

describe('two sites on two grids', () => {
  const inv = (facility_id?: number) => mine(() => facilityInventory(c(), orgId, { ...YEAR, facility_id }))
  it('each site at its own grid; together the company', async () => {
    const [n, s, all] = [await inv(north), await inv(south), await inv()]
    expect([n.scope_1.kg_co2e, n.scope_2_location_based.kg_co2e]).toEqual([H.north.scope1, H.north.scope2])
    expect([s.scope_1.kg_co2e, s.scope_2_location_based.kg_co2e]).toEqual([H.south.scope1, H.south.scope2])
    expect(all.scope_1.kg_co2e).toBe(H.company.scope1)
    // The sites sum to the company exactly; the hand answer rounds once, the ledger each posting to the gram.
    expect(sum(n.scope_2_location_based.kg_co2e, s.scope_2_location_based.kg_co2e)).toBe(all.scope_2_location_based.kg_co2e)
    expect(sum(n.scope_1.kg_co2e, s.scope_1.kg_co2e)).toBe(all.scope_1.kg_co2e)
    expect(Math.abs(Number(all.scope_2_location_based.kg_co2e) - Number(H.company.scope2))).toBeLessThan(0.0015)
    expect(all.scope_2_location_based.kg_co2e).not.toBe(H.oneGridByMistake)
  })
  it('on Site: one site shows its own bills and carbon only, all sites the sum', async () => {
    const [n, s, all] = [(await get(['site'], { site: String(north) })).json as any, (await get(['site'], { site: String(south) })).json as any, (await get(['site'])).json as any]
    expect(n.site.name).toBe('North')
    expect([n, s, all].map((x) => Number(x.emissions.scope1Kg).toFixed(1))).toEqual(['53114.3', '5638.8', '58753.1'])
    expect([n, s, all].map((x) => Number(x.emissions.scope2LocationKg).toFixed(1))).toEqual(['49856.0', '21520.3', '71376.3'])
    expect(JSON.stringify(n)).not.toContain('R-410A')
    // The bills: North 12,000 + 9,000, South 8,000
    expect([n, s, all].map((x) => x.cost.energy)).toEqual(['21000.00', '8000.00', '29000.00'])
    expect([n.reconciliation, n.ledger, n.coverage]).toEqual([null, null, null])
  })
  it('a site of another company, or none, is refused', async () => {
    const [other] = await rows<any>(conn, `SELECT facility_id FROM facilities WHERE org_id = ?`, [otherOrg])
    expect((await get(['site'], { site: String(other.facility_id) })).status).toBe(404)
    expect((await get(['site'], { site: 'x' })).status).toBe(404)
  })
  it('the shell lists both sites', async () => {
    expect(((await get([])).json as any).sites.map((x: any) => x.name)).toEqual(['North', 'South'])
  })
})

describe('refrigerant and scope 3 rows', () => {
  it('categories 4, 6, 7 and 9 are counted from their rows; every category is counted or says why', async () => {
    await mine(async () => {
      for (const t of TRIPS) await addActivity(c(), orgId, userId, { facilityId: south, kind: t.category === 6 ? 'travel' : 'commuting', day: '2024-05-01', mode: t.mode, distance: t.distance, distanceUnit: t.unit, times: t.times, source: 'test', sourceKind: 'typed' } as any)
      for (const f of FREIGHT) await addActivity(c(), orgId, userId, { facilityId: south, kind: f.category === 4 ? 'freight_in' : 'freight_out', day: '2024-05-01', mode: f.mode, distance: f.distance, distanceUnit: f.unit, quantity: f.weight, quantityUnit: f.weightUnit, source: 'test', sourceKind: 'typed' } as any)
    })
    const inv = await mine(() => facilityInventory(c(), orgId, YEAR))
    // 6: 298.6062 + 260.271 + 52.24365 = 611.12085
    expect(Object.fromEntries(inv.scope_3.activity.map((a: any) => [a.category, a.exact_kg]))).toEqual({ 4: '562.5522', 6: '611.12085', 7: '1373.58852', 9: '508.3128' })
    const all = scope3Rows({ period: '2024', category1: { kg: '0', fromItemsKg: '0', spendKg: '0', receivedKg: '0' }, category5Kg: '0', activity: inv.scope_3.activity.map((a: any) => ({ category: a.category, kg: a.kg_co2e, rows: a.rows, source: a.source.name })), purchaseBills: 0, wasteManifests: 0, energy: [], uncounted: [] })
    expect(all.map((r) => [r.n, r.counted || /^not counted/i.test(r.said)])).toEqual(Array.from({ length: 15 }, (_, i) => [i + 1, true]))
  })
  it('another company reads none of it and cannot take a row back', async () => {
    expect(await as(otherOrg, otherUser, () => refrigerantRows(c(), orgId, YEAR), true)).toEqual([])
    expect(await as(otherOrg, otherUser, () => endRow(c(), otherOrg, otherUser, 'refrigerant_events', gasRow), true)).toBe(false)
  })
})

describe('waste and chemicals', () => {
  it('over a limit, under a limit, and one site only', async () => {
    const chem = (fac: number, cas: string, quantity: string) => addActivity(c(), orgId, userId, { facilityId: fac, kind: 'chemical', day: '2024-03-01', cas, chemicalUse: 'otherwise_used', quantity, quantityUnit: 'lb', source: 'test', sourceKind: 'typed' } as any)
    await mine(async () => { await chem(north, '108-88-3', '9000'); await chem(south, '108-88-3', '10001') })
    const at = (id: number) => mine(() => wasteChecks(c(), orgId, { year: 2024, facilityId: id }))
    const [n, s] = [await at(north), await at(south)]
    // 9,000 / 10,000 = 90.0%; 10,001 is over 10,000
    expect([n!.chemicals[0].nearestPercent, n!.chemicals[0].report]).toEqual(['90.0', false])
    expect(s!.chemicals[0].report).toBe(true)
    expect(s!.chemicals[0].uses[0].rule.url).toMatch(/^https:\/\/www\.epa\.gov\//)
    expect(await as(otherOrg, otherUser, () => wasteChecks(c(), otherOrg, { year: 2024, facilityId: north }))).toBeNull()
  })
})

describe('a target on Plan', () => {
  it('kept, replaced, and refused in words', async () => {
    const made = (await post(['plan', 'targets'], { baseYear: 2024, targetYear: 2030, cutPercent: '30' })).json as any
    expect(made.targets).toHaveLength(1)
    expect(made.targets[0].baseWhy).toBeNull()
    expect(Math.abs(Number(made.targets[0].baseKg) - Number(H.company.total))).toBeLessThan(0.0015)
    const one = (await post(['plan', 'targets'], { facilityId: south, baseYear: 2024, targetYear: 2030, cutPercent: '50' })).json as any
    expect(one.targets.map((t: any) => t.site)).toEqual(['The whole company', 'South'])
    expect(Number(one.targets[1].baseKg).toFixed(3)).toBe('27159.095')
    expect(((await post(['plan', 'targets'], { baseYear: 2024, targetYear: 2031, cutPercent: '40' })).json as any).targets).toHaveLength(2)
    expect(((await get(['plan', 'targets'], {}, [otherOrg, otherUser])).json as any).targets).toEqual([])
  })
})
