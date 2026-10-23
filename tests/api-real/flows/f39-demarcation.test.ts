/**
 * F39. Demarcation (V2 Phase 2d, migrate-203), through the routes against the
 * real database: set-up gives a first facility with a general cost centre as
 * the default; a second facility and a production centre are added; a line
 * posted to that centre carries its facility, and a line that names none
 * takes the default (the plan's check: every line carries facility, cost
 * centre, account and period); a meter takes an IEC CIM service kind; the
 * plant's own chart, in QuickBooks Online's export shape, is added once and
 * mapped onto these books' accounts, never another organisation's.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api } from '../support/api';
import { sql } from '../support/db';
import { createUser, type TestUser } from '../support/users';

let ana: TestUser;
let ben: TestUser;
const acc: Record<string, number> = {};
let plant2: number;
let pl1: number;
let general: number;

beforeAll(async () => {
  ana = await createUser('demarc-ana', { company: 'Ana Finishing' });
  ben = await createUser('demarc-ben');
  for (const u of [ana, ben]) expect((await api.post('/api/books', { token: u.token })).status).toBe(200);
  for (const a of (await api.get('/api/books/accounts', { token: ana.token })).json.accounts) acc[a.account_number] = a.account_id;
});

describe('F39 demarcation', () => {
  it('set-up gives "Main site" with a "General" centre, the default', async () => {
    const facilities = (await api.get('/api/books/facilities', { token: ana.token })).json.facilities;
    expect(facilities.map((f: any) => f.facility_name)).toEqual(['Main site']);
    const centres = (await api.get('/api/books/cost-centers', { token: ana.token })).json.cost_centers;
    expect(centres).toHaveLength(1);
    expect(centres[0]).toMatchObject({ code: 'GEN', center_name: 'General', center_kind: 'administration', is_default: true, facility_name: 'Main site' });
    general = centres[0].cost_center_id;
  });

  it('a second facility (NAICS 332813) and a production centre in it', async () => {
    const f = await api.post('/api/books/facilities', { token: ana.token, json: { facility_name: 'Plant 2', naics_code: '332813' } });
    expect(f.status, f.text).toBe(201);
    plant2 = f.json.facility.facility_id;
    expect((await api.post('/api/books/facilities', { token: ana.token, json: { facility_name: 'Plant 2' } })).status).toBe(409);
    expect((await api.post('/api/books/facilities', { token: ana.token, json: { facility_name: 'X', naics_code: '33281' } })).status).toBe(400);
    const c = await api.post('/api/books/cost-centers', { token: ana.token, json: { facility_id: plant2, code: 'PL1', center_name: 'Plating line 1' } });
    expect(c.status, c.text).toBe(201);
    expect(c.json.cost_center).toMatchObject({ code: 'PL1', center_kind: 'production', facility_name: 'Plant 2', is_default: false });
    pl1 = c.json.cost_center.cost_center_id;
  });

  it('every line carries its facility, cost centre, account and period: named, or the default', async () => {
    const date = new Date().toISOString().slice(0, 10);
    const res = await api.post('/api/books/entries', {
      token: ana.token,
      json: {
        posting_date: date,
        lines: [
          { account_id: acc['5200'], cost_center_id: pl1, debit: '410.00', quantity: 4756, unit: 'kWh' },
          { account_id: acc['2000'], credit: '410.00' },
        ],
      },
    });
    expect(res.status, res.text).toBe(201);
    expect(res.json.entry.lines.map((l: any) => [l.account_number, l.cost_center_code, l.facility_id])).toEqual([
      ['5200', 'PL1', plant2],
      ['2000', 'GEN', expect.any(Number)],
    ]);
    const missing = await sql(
      `SELECT l.line_id FROM journal_lines l JOIN journal_entries e ON e.entry_id = l.entry_id
        WHERE l.entry_id = ? AND (l.facility_id IS NULL OR l.cost_center_id IS NULL OR l.account_id IS NULL OR e.period_id IS NULL)`,
      [res.json.entry.entry_id],
    );
    expect(missing).toEqual([]);
  });

  it("a centre can become the default; another organisation's centre is not found", async () => {
    const d = await api.put(`/api/books/cost-centers/${pl1}`, { token: ana.token, json: { is_default: true } });
    expect(d.status, d.text).toBe(200);
    expect(d.json.cost_center.is_default).toBe(true);
    const centres = (await api.get('/api/books/cost-centers', { token: ana.token })).json.cost_centers;
    expect(centres.find((c: any) => c.cost_center_id === general).is_default).toBe(false);
    expect((await api.put(`/api/books/cost-centers/${pl1}`, { token: ben.token, json: { center_name: 'x' } })).status).toBe(404);
  });

  it('a meter takes an IEC CIM service kind; an unknown kind is refused', async () => {
    const m = await api.post('/api/books/meters', {
      token: ana.token,
      json: { facility_id: plant2, cost_center_id: pl1, service_kind: 'naturalGas', unit: 'therm', meter_number: 'G-77' },
    });
    expect(m.status, m.text).toBe(201);
    expect(m.json.meter).toMatchObject({ service_kind: 'naturalGas', unit: 'therm', cost_center_id: pl1 });
    expect((await api.post('/api/books/meters', { token: ana.token, json: { facility_id: plant2, service_kind: 'gasoline', unit: 'gal' } })).status).toBe(400);
  });

  it("the plant's chart, as QuickBooks exports it, is added once and mapped onto these books", async () => {
    const rows = [
      { number: '6100', name: 'Utilities:Electric', type: 'Expenses', detail_type: 'Utilities' },
      { name: 'Waste disposal', type: 'Cost of Goods Sold', detail_type: 'Other Costs of Services - COS' },
    ];
    const add = await api.post('/api/books/plant-accounts', { token: ana.token, json: { source_system: 'quickbooks', accounts: rows } });
    expect(add.status, add.text).toBe(201);
    expect(add.json.added).toBe(2);
    expect((await api.post('/api/books/plant-accounts', { token: ana.token, json: { source_system: 'quickbooks', accounts: rows } })).json.added).toBe(0);
    const list = (await api.get('/api/books/plant-accounts', { token: ana.token })).json;
    expect(list.unmapped).toBe(2);
    const waste = list.plant_accounts.find((p: any) => p.source_name === 'Waste disposal');
    expect(waste).toMatchObject({ source_code: 'Waste disposal', source_type: 'Cost of Goods Sold: Other Costs of Services - COS', account_id: null });
    const map = await api.put(`/api/books/plant-accounts/${waste.plant_account_id}`, { token: ana.token, json: { account_id: acc['5500'] } });
    expect(map.status, map.text).toBe(200);
    expect(map.json.plant_account).toMatchObject({ account_number: '5500', account_name: 'Hazardous waste disposal (F006 sludge)' });
    const bens5500 = (await api.get('/api/books/accounts', { token: ben.token })).json.accounts.find((a: any) => a.account_number === '5500').account_id;
    const cross = await api.put(`/api/books/plant-accounts/${waste.plant_account_id}`, { token: ana.token, json: { account_id: bens5500 } });
    expect(cross.status).toBe(400);
    expect(cross.json.error).toBe('An account, period or document in the request is not in these books.');
  });
});
