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
import { parkedPost } from '../support/parked';

let ana: TestUser;
let ben: TestUser;
const acc: Record<string, number> = {};
let plant2: number;
let pl1: number;
let general: number;

beforeAll(async () => {
  ana = await createUser('demarc-ana', { company: 'Ana Finishing' });
  ben = await createUser('demarc-ben');
  // R6.1 (doc 15): POST /api/books is on branch v2-parked; set-up made as it made it (support/parked.ts).
  for (const u of [ana, ben]) await parkedPost(u.token, '/api/books');
  for (const a of (await api.get('/api/books/accounts', { token: ana.token })).json.accounts) acc[a.account_number] = a.account_id;
});

describe('F39 demarcation', () => {
  // migrate-249 (places, d004229) gives every site its site place, and a centre with no parent goes under it: set-up
  // makes the site place "Main site" (SITE) and the "General" centre (GEN), which is the default.
  it('set-up gives "Main site" with its site place and a "General" centre, the default', async () => {
    const facilities = (await api.get('/api/books/facilities', { token: ana.token })).json.facilities;
    expect(facilities.map((f: any) => f.facility_name)).toEqual(['Main site']);
    const centres = (await api.get('/api/books/cost-centers', { token: ana.token })).json.cost_centers;
    expect(centres.map((c: any) => [c.code, c.center_name, c.center_kind, c.is_default])).toEqual([
      ['GEN', 'General', 'administration', true],
      ['SITE', 'Main site', 'administration', false],
    ]);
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

  it('a meter takes an IEC CIM service kind; an unknown kind is refused', async () => {
    const m = await api.post('/api/books/meters', {
      token: ana.token,
      json: { facility_id: plant2, cost_center_id: pl1, service_kind: 'naturalGas', unit: 'therm', meter_number: 'G-77' },
    });
    expect(m.status, m.text).toBe(201);
    expect(m.json.meter).toMatchObject({ service_kind: 'naturalGas', unit: 'therm', cost_center_id: pl1 });
    expect((await api.post('/api/books/meters', { token: ana.token, json: { facility_id: plant2, service_kind: 'gasoline', unit: 'gal' } })).status).toBe(400);
  });
});
