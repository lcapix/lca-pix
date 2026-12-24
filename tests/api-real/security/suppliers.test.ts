/**
 * Suppliers (R10) through the routes, against the real database: two companies, two suppliers each. A supplier's link
 * opens its own request and nothing else; every link that does not work gets one and the same answer; an answer is a
 * proposal until a person accepts it, and a figure that cannot stand for the item is refused with why.
 *
 * Hand answers (docs/testing/v2-sprint/T5.md): the calculator's 1.652260351966732 kg CO2e per piece; a declaration's
 * 0.828 per 0.066 kg is 0.828 / 0.066 = 12.5454... per kg.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api as plain, expectStatus } from '../support/api';
import { sql } from '../support/db';
import { call, freshIp } from '../support/http';
import { loadHandler } from '../support/routes';
import { createUser, type TestUser } from '../support/users';

/** /api/w's routes take the rest of the address as a list, which the shared helper does not match: called by name here. */
const at = async (method: 'GET' | 'POST', url: string, opts: any = {}) => {
  const [, w, first, ...rest] = url.split('/').filter(Boolean);
  if (w !== 'w') return method === 'GET' ? plain.get(url, opts) : plain.post(url, opts);
  const own = first === 'suppliers';
  return call(await loadHandler(own ? '/api/w/suppliers/[[...path]]' : '/api/w/[[...path]]', method), method, url, { ...opts, params: { path: own ? rest : first ? [first, ...rest] : [] } });
};
const api = { get: (url: string, o?: any) => at('GET', url, o), post: (url: string, o?: any) => at('POST', url, o) };

const PERIOD = { from: '2025-01-01', to: '2025-12-31' };
const HAND = {
  units: '10,000', kwh: '12000', grid: 'SRVC', fuel: 'naturalGas', fuelAmount: '800', fuelUnit: 'therm',
  materials: [{ id: 'a591c53f-ce67-41da-b0c1-65b6d91a1a43', kg: '5500' }, { id: '2e8facf6-46aa-4ddb-95de-a4e2a00eb2bb', kg: '250' }], complete: true,
};
const open = (token: unknown, ip = freshIp()) => api.post('/api/supplier/open', { json: { token }, ip });
const calc = (token: unknown, calculator: unknown = HAND) => api.post('/api/supplier/answer', { json: { token, calculator }, ip: freshIp() });
const send = (token: string, body: string, name: string) => {
  const form = new FormData();
  form.append('token', token);
  form.append('file', new File([body], name));
  return api.post('/api/supplier/answer', { form, ip: freshIp() } as any);
};
const pact = (o: Record<string, unknown> = {}, p: Record<string, unknown> = {}) => JSON.stringify({
  id: 'd9be4477-e351-45b3-acd9-e1da05e6f633', specVersion: '3.0.0', status: 'Active', created: '2025-06-01T00:00:00Z', companyName: 'SIMULATED Example Metals', companyIds: ['urn:example:metals'],
  productNameCompany: 'SIMULATED bracket', productDescription: 'SIMULATED for a test', productIds: ['urn:example:bracket'], ...o,
  pcf: {
    declaredUnitOfMeasurement: 'kilogram', declaredUnitAmount: '2', productMassPerDeclaredUnit: '2', referencePeriodStart: '2024-01-01T00:00:00Z', referencePeriodEnd: '2025-01-01T00:00:00Z', geographyCountry: 'US',
    pcfExcludingBiogenicUptake: '3.5', pcfIncludingBiogenicUptake: '3.5', fossilGhgEmissions: '3.5', fossilCarbonContent: '0', ipccCharacterizationFactors: ['AR6'], crossSectoralStandards: ['PACT-3.0'], exemptedEmissionsPercent: '0',
    primaryDataShare: '40', packagingEmissionsIncluded: false, ...p,
  },
});

async function company(label: string, name: string) {
  const u = await createUser(label, { company: name });
  expectStatus(await api.get('/api/w', { token: u.token }), 200, 'open the books');
  const add = async (item: string) => expectStatus(await api.post('/api/w/library/items', { token: u.token, json: { name: item, category: 'material' } }), 200, 'item').json.item.id as string;
  return { u, items: [await add(`${name} bracket`), await add(`${name} sheet`)] };
}
const ask = async (u: TestUser, itemId: string, supplier: string, unit = 'piece', extra: object = {}) =>
  expectStatus(await api.post('/api/w/suppliers/requests', { token: u.token, json: { itemId, supplier, unit, ...PERIOD, days: 30, ...extra } }), 201, 'ask').json as { id: number; token: string };
const detail = async (u: TestUser, id: number) => expectStatus(await api.get(`/api/w/suppliers/requests/${id}`, { token: u.token }), 200, 'detail').json;
const accept = (u: TestUser, id: number, json: object) => api.post(`/api/w/suppliers/answers/${id}/accept`, { token: u.token, json });
const factorOf = async (u: TestUser, item: string) => (await api.get('/api/w/suppliers', { token: u.token })).json.items.find((i: any) => i.id === item).now;

let a: Awaited<ReturnType<typeof company>>, b: Awaited<ReturnType<typeof company>>;
beforeAll(async () => { a = await company('supa', 'Alpha Assembly'); b = await company('supb', 'Beta Assembly'); });

describe('two companies, two suppliers each: a supplier sees only its own request', () => {
  it('each of the four links opens its own request, and says nothing of the other three', async () => {
    const asked = [
      { co: 'Alpha Assembly', s: 'First Metals', i: 'Alpha Assembly bracket', r: await ask(a.u, a.items[0], 'First Metals', 'piece', { note: 'note for First' }) },
      { co: 'Alpha Assembly', s: 'Second Sheet', i: 'Alpha Assembly sheet', r: await ask(a.u, a.items[1], 'Second Sheet', 'kg', { note: 'note for Second' }) },
      { co: 'Beta Assembly', s: 'First Metals', i: 'Beta Assembly bracket', r: await ask(b.u, b.items[0], 'First Metals', 'piece', { note: 'note for First at Beta' }) },
      { co: 'Beta Assembly', s: 'Third Coil', i: 'Beta Assembly sheet', r: await ask(b.u, b.items[1], 'Third Coil', 'kg', { note: 'note for Third' }) },
    ];
    for (const x of asked) {
      const res = expectStatus(await open(x.r.token), 200, 'open');
      expect(res.json.request).toMatchObject({ company: x.co, supplier: x.s, item: x.i, from: PERIOD.from, to: PERIOD.to, left: 5, last: null });
      expect(Object.keys(res.json.request).sort()).toEqual(['company', 'ends', 'from', 'item', 'last', 'left', 'note', 'supplier', 'to', 'unit']);
      for (const y of asked) if (y !== x) expect(JSON.stringify(res.json)).not.toContain(y.i);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
    // One supplier answers; only that request has an answer, and only its company sees it.
    expectStatus(await calc(asked[0].r.token), 201, 'answer');
    expect((await detail(a.u, asked[0].r.id)).replies).toHaveLength(1);
    for (const [u, r] of [[a.u, asked[1].r], [b.u, asked[2].r], [b.u, asked[3].r]] as const) expect((await detail(u, r.id)).replies).toEqual([]);
    for (const x of asked.slice(1)) expect((await open(x.r.token)).json.request.last).toBeNull();
    const reply = (await detail(a.u, asked[0].r.id)).replies[0].id;
    expect((await api.get(`/api/w/suppliers/requests/${asked[0].r.id}`, { token: b.u.token })).status).toBe(404);
    expect((await accept(b.u, reply, { figure: 0, year: '2025', geography: 'US' })).status).toBe(400);
    expect((await api.post(`/api/w/suppliers/requests/${asked[0].r.id}/withdraw`, { token: b.u.token, json: {} })).status).toBe(400);
    expect((await api.post(`/api/w/suppliers/answers/${reply}/decline`, { token: b.u.token, json: {} })).status).toBe(400);
    const listed = (await api.get('/api/w/suppliers', { token: b.u.token })).json.requests.map((r: any) => r.id);
    expect(listed.sort()).toEqual([asked[2].r.id, asked[3].r.id].sort());
  });
});

describe('the link', () => {
  it('is kept as a hash, and every link that does not work is answered alike', async () => {
    const past = await ask(a.u, a.items[0], 'Past Ltd'), gone = await ask(a.u, a.items[0], 'Gone Ltd'), old = await ask(a.u, a.items[0], 'Renewed Ltd'), used = await ask(a.u, a.items[0], 'Accepted Ltd');
    expect(JSON.stringify(await sql('SELECT * FROM supplier_requests WHERE request_id = ?', [past.id]))).not.toContain(past.token);
    await sql(`UPDATE supplier_requests SET created_at = now() - interval '3 days', expires_at = now() - interval '1 second' WHERE request_id = ?`, [past.id]);
    expectStatus(await api.post(`/api/w/suppliers/requests/${gone.id}/withdraw`, { token: a.u.token, json: {} }), 200, 'withdraw');
    const fresh = expectStatus(await api.post(`/api/w/suppliers/requests/${old.id}/link`, { token: a.u.token, json: { days: 14 } }), 200, 'new link').json;
    expectStatus(await calc(used.token), 201, 'answer');
    expectStatus(await accept(a.u, (await detail(a.u, used.id)).replies[0].id, { figure: 0, year: '2025', geography: 'US' }), 200, 'accept');
    const bodies = [];
    for (const t of ['x', 'A'.repeat(43), null, { a: 1 }, past.token, gone.token, old.token, used.token]) {
      for (const r of [await open(t), await calc(t)]) bodies.push(JSON.stringify([r.status, r.json]));
      if (typeof t === 'string') { const r = await send(t, 'Product,PCF\n', 'a.csv'); bodies.push(JSON.stringify([r.status, r.json])); }
    }
    expect(new Set(bodies).size).toBe(1);
    expect(bodies[0]).toContain('link_dead');
    expectStatus(await open(fresh.token), 200, 'the new link');
  });

  it('slows down one address, and one link', async () => {
    const ip = freshIp();
    let last = 0;
    for (let i = 0; i < 61; i++) last = (await open('A'.repeat(43), ip)).status;
    expect(last).toBe(429);
    const r = await ask(a.u, a.items[0], 'Busy Ltd');
    const seen: number[] = [];
    for (let i = 0; i < 11; i++) seen.push((await calc(r.token)).status);
    expect(seen).toEqual([201, 201, 201, 201, 201, 409, 409, 409, 409, 409, 429]);
  });
});

describe('an answer is a proposal until a person accepts it', () => {
  it('the calculator gives the hand answer; accepting makes it the item\'s figure and ends the link', async () => {
    const r = await ask(b.u, b.items[0], 'Hand Metals');
    const said = expectStatus(await calc(r.token), 201, 'answer').json.read;
    expect(said.figures[0]).toMatchObject({ value: '1.652260351966732', amount: '1', unit: 'piece' });
    expect(said.total).toBe('16522.60351966732');
    expect(await factorOf(b.u, b.items[0])).toBeNull();
    const reply = (await detail(b.u, r.id)).replies[0];
    expect(reply).toMatchObject({ kind: 'calculator', boundary: 'cradle-to-gate', decision: null });
    expectStatus(await accept(b.u, reply.id, { figure: 0, year: '2025', geography: 'US' }), 200, 'accept');
    expect(await factorOf(b.u, b.items[0])).toMatchObject({ per: 'piece', supplier: true });
    expect(Number((await factorOf(b.u, b.items[0])).value)).toBeCloseTo(1.652260351966732, 9);
    expect((await detail(b.u, r.id)).request.state).toBe('accepted');
    expect((await accept(b.u, reply.id, { figure: 0, year: '2025', geography: 'US' })).status).toBe(400);
  });

  it('a partial answer, a cradle-to-grave figure, a unit that does not convert and an unstated stage are refused', async () => {
    const part = await ask(a.u, a.items[0], 'Partial Ltd');
    expectStatus(await calc(part.token, { ...HAND, materials: [HAND.materials[0]], complete: false }), 201, 'partial');
    const p = await accept(a.u, (await detail(a.u, part.id)).replies[0].id, { figure: 0, boundary: 'cradle-to-gate', year: '2025', geography: 'US' });
    expect(p.status).toBe(400); expect(p.json.error).toContain('leaves out');

    const sheet = await ask(a.u, a.items[1], 'Spreadsheet Ltd', 'kg');
    const csv = (b: string) => `Note,SIMULATED for a test\nProduct,Sheet\nDeclared unit,1 kg\nProduct carbon footprint (kg CO2e),2.5\n${b}`;
    expectStatus(await send(sheet.token, csv('System boundary,Cradle to grave\n'), 'grave.csv'), 201, 'grave');
    const first = (await detail(a.u, sheet.id)).replies[0];
    expect((await accept(a.u, first.id, { figure: 0, boundary: 'cradle-to-gate', year: '2025', geography: 'US' })).json.error).toContain('count them twice');
    expectStatus(await api.post(`/api/w/suppliers/answers/${first.id}/decline`, { token: a.u.token, json: { note: 'whole life' } }), 200, 'decline');
    expect((await open(sheet.token)).json.request.last).toMatchObject({ declined: true });
    expectStatus(await send(sheet.token, csv(''), 'plain.csv'), 201, 'no stage');
    const second = (await detail(a.u, sheet.id)).replies[0];
    expect(second.questions).toEqual(['The file does not say which stages the figure covers.']);
    expect((await accept(a.u, second.id, { figure: 0, year: '2025', geography: 'US' })).json.error).toContain('which stages');
    expectStatus(await accept(a.u, second.id, { figure: 0, boundary: 'cradle-to-gate', year: '2025', geography: 'US' }), 200, 'accept');
    expect(Number((await factorOf(a.u, a.items[1])).value)).toBe(2.5);

    const piece = await ask(a.u, a.items[0], 'Unit Ltd', 'piece');
    expectStatus(await send(piece.token, pact(), 'p.json'), 201, 'pact');
    expect((await accept(a.u, (await detail(a.u, piece.id)).replies[0].id, { figure: 0, year: '2025', geography: 'US' })).json.error).toContain('does not convert');
  });

  it('a PACT figure per 2 kg is halved per kg; a figure typed from the file is divided by its declared amount', async () => {
    const r = await ask(b.u, b.items[1], 'Pact Metals', 'kg');
    expectStatus(await send(r.token, pact(), 'p.json'), 201, 'pact');
    const reply = (await detail(b.u, r.id)).replies[0];
    expect(reply).toMatchObject({ kind: 'pact', primaryShare: '40', geography: 'US', boundary: 'cradle-to-gate' });
    expectStatus(await accept(b.u, reply.id, { figure: 0, year: '2025', geography: 'US' }), 200, 'accept');
    expect(Number((await factorOf(b.u, b.items[1])).value)).toBe(1.75);

    const t = await ask(b.u, b.items[1], 'Typed Metals', 'kg');
    expectStatus(await send(t.token, '%PDF-1.4 not a real declaration', 'x.pdf'), 201, 'unreadable is kept');
    const kept = (await detail(b.u, t.id)).replies[0];
    expect(kept.figures).toEqual([]); expect(kept.questions).toHaveLength(1);
    expectStatus(await accept(b.u, kept.id, { value: '0.828', amount: '0.066', unit: 'kg', boundary: 'cradle-to-gate', year: '2025', geography: 'US' }), 200, 'typed');
    expect(Number((await factorOf(b.u, b.items[1])).value)).toBeCloseTo(12.5454545, 6);
  });

  it('keeps the file as sent, and hands it back only as a download', async () => {
    const r = await ask(a.u, a.items[1], 'File Ltd', 'kg');
    const bytes = pact({ comment: '<script>alert(1)</script> "quoted" {braces} back\\slash' });
    expectStatus(await send(r.token, bytes, '../../evil".json'), 201, 'send');
    const reply = (await detail(a.u, r.id)).replies[0];
    const f = await api.get(`/api/w/suppliers/answers/${reply.id}/file`, { token: a.u.token });
    expect(f.status).toBe(200);
    expect(f.headers.get('content-disposition')).toBe('attachment; filename="evil_.json"');
    expect(f.headers.get('x-content-type-options')).toBe('nosniff');
    const [row] = await sql<any>('SELECT file_bytes FROM supplier_replies WHERE reply_id = ?', [reply.id]);
    expect(Buffer.from(row.file_bytes).toString('utf8')).toBe(bytes);
    expect((await api.get(`/api/w/suppliers/answers/${reply.id}/file`, { token: b.u.token })).status).toBe(404);
  });
});
