/**
 * PACT version 3 and the connections (R10), through the routes, against the real database: what a partner system may
 * read, that its token opens nothing else, that a call to a partner goes only where it may, and the Catena-X file.
 * WBCSD's own conformance tests are run apart (docs/testing/v2-sprint/T5.md); these are the rules they do not test.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { expectStatus } from '../support/api';
import { rowCounts, sql } from '../support/db';
import { call, freshIp } from '../support/http';
import { loadHandler } from '../support/routes';
import { answered, api, ask, company, detail, pact, product, STATED } from '../support/suppliers';

// What the route does once its answer has gone is run here by hand: a test calls the handler outside a server.
const later: Array<() => unknown> = [];
vi.mock('next/server', async (real) => ({ ...(await real<typeof import('next/server')>()), after: (fn: () => unknown) => { later.push(fn); } }));

const basic = (key: string, secret: string) => `Basic ${Buffer.from(`${key}:${secret}`).toString('base64')}`;
const pactCall = async (method: 'GET' | 'POST', path: string, authorization: string | null, json?: unknown) => {
  const file = path.startsWith('/3/footprints/') ? '/api/pact/3/footprints/{id}' : `/api/pact${path.split('?')[0]}`;
  return call(await loadHandler(file, method), method, `/api/pact${path}`, { ip: freshIp(), headers: authorization ? { authorization } : {}, json, params: file.includes('{id}') ? { id: decodeURIComponent(path.split('/')[3]) } : undefined } as any);
};
const connect = async (c: Awaited<ReturnType<typeof company>>, o: object) => expectStatus(await api.post('/api/w/connections/clients', { token: c.u.token, json: o }), 201, 'connect').json as { id: number; key: string; secret: string };
const tokenOf = async (k: { key: string; secret: string }) => `Bearer ${expectStatus(await pactCall('POST', '/auth/token', basic(k.key, k.secret)), 200, 'token').json.access_token}`;

let a: Awaited<ReturnType<typeof company>>, b: Awaited<ReturnType<typeof company>>;
let productId: string, one: { id: number; key: string; secret: string }, two: typeof one, other: typeof one, shared: { id: number; footprintId: string };

/** A partner's system on this machine: it signs us in and takes or gives what the tests ask. */
const seen: Array<{ path: string; auth: string; body: string }> = [];
let footprints: any[] = [];
const partner = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    seen.push({ path: `${req.method} ${req.url}`, auth: String(req.headers.authorization ?? ''), body });
    const send = (status: number, json?: unknown, headers: Record<string, string> = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(json === undefined ? '' : JSON.stringify(json)); };
    if (req.url === '/moved/3/footprints?productId=x' || req.url?.startsWith('/moved/3/')) return send(302, undefined, { location: 'http://127.0.0.1:1/' });
    if (req.url?.endsWith('/auth/token')) return req.headers.authorization === basic('us', 'their secret') ? send(200, { access_token: 'T' }) : send(401, {});
    if (req.url?.startsWith('/3/footprints')) return send(200, { data: footprints });
    if (req.url === '/3/events') return send(200);
    return send(404, {});
  });
});
let base = '';

beforeAll(async () => {
  await new Promise<void>((r) => partner.listen(0, '127.0.0.1', r));
  const port = (partner.address() as AddressInfo).port;
  base = `http://localhost:${port}`;
  process.env.LCAPIX_PACT_LOCAL_PORTS = String(port);
  a = await company('pacta', 'Alpha Pact', ['plate', 'sheet']);
  b = await company('pactb', 'Beta Pact', ['plate', 'sheet']);
  await answered(a.u, a.items[0], 'Plate Ltd', pact());
  productId = await product(a.u, 'Alpha bracket', [[a.items[0], '2']]);
  one = await connect(a, { name: 'Partner One', address: base, theirId: 'us', theirSecret: 'their secret' });
  two = await connect(a, { name: 'Partner Two' });
  other = await connect(b, { name: 'Partner One' });
  shared = expectStatus(await api.post('/api/w/connections/shared', { token: a.u.token, json: { productId, clientId: one.id, stated: STATED } }), 201, 'share').json.shared;
});
afterAll(() => { delete process.env.LCAPIX_PACT_LOCAL_PORTS; partner.close(); });

describe('what a partner may read', () => {
  it('takes only a whole footprint id: junk and injection miss, and nothing is written', async () => {
    const t = await tokenOf(one), before = await rowCounts(), id = shared.footprintId;
    expectStatus(await pactCall('GET', `/3/footprints/${id}`, t), 200, 'the clean id reaches it');
    for (const bad of ['1 OR 1=1', "' OR '1'='1", `${id}' OR '1'='1`, `${id}; DROP TABLE account`, '1 UNION SELECT secret_hash FROM pact_clients', `${id}%00`, ` ${id}`, `${id}abc`, id.slice(0, -1), '0', '-1', '1e309', 'null', '[1]', '{"$gt":0}', '💥', '%'].map(encodeURIComponent)) {
      const r = await pactCall('GET', `/3/footprints/${bad}`, t);
      expect([400, 404], `${bad}: ${r.status}`).toContain(r.status);
      expect(r.text).not.toContain('3.5');
    }
    expect(await rowCounts()).toEqual(before);
  });

  it('is only what was shared with it: not another partner of the same company, nor of another', async () => {
    const [t1, t2, t3] = [await tokenOf(one), await tokenOf(two), await tokenOf(other)];
    const got = expectStatus(await pactCall('GET', '/3/footprints', t1), 200, 'list').json.data;
    expect(got.map((d: any) => [d.id, d.pcf.pcfExcludingBiogenicUptake])).toEqual([[shared.footprintId, '3.5']]);
    for (const [status, n] of [['Active', 1], ['Deprecated', 0], ['NoSuchStatus', 0]]) expect(expectStatus(await pactCall('GET', `/3/footprints?status=${status}`, t1), 200, 'status').json.data).toHaveLength(n as number);
    for (const t of [t2, t3]) {
      expect(expectStatus(await pactCall('GET', '/3/footprints', t), 200, 'list').json).toEqual({ data: [] });
      const no = await pactCall('GET', `/3/footprints/${shared.footprintId}`, t);
      expect([no.status, no.json]).toEqual([404, { code: 'NotFound', message: 'The requested footprint could not be found.' }]);
    }
    expect(expectStatus(await pactCall('GET', `/3/footprints/${shared.footprintId}`, t1), 200, 'one').json.data.id).toBe(shared.footprintId);
  });

  it('ends at once when sharing stops, and when the connection ends, whatever token it holds', async () => {
    const p = await connect(a, { name: 'Partner Three' }), t = await tokenOf(p);
    const s = expectStatus(await api.post('/api/w/connections/shared', { token: a.u.token, json: { productId, clientId: p.id, stated: STATED } }), 201, 'share').json.shared;
    expect((await pactCall('GET', '/3/footprints', t)).json.data).toHaveLength(1);
    expectStatus(await api.post(`/api/w/connections/shared/${s.id}/end`, { token: a.u.token, json: {} }), 200, 'stop');
    expect((await pactCall('GET', '/3/footprints', t)).json.data).toEqual([]);
    expectStatus(await api.post(`/api/w/connections/clients/${p.id}/end`, { token: a.u.token, json: {} }), 200, 'end');
    expect((await pactCall('GET', '/3/footprints', t)).status).toBe(401);
    expect((await pactCall('POST', '/auth/token', basic(p.key, p.secret))).status).toBe(401);
  });
});

describe('keys and tokens', () => {
  it('keeps only a hash of our secret and a sealed copy of theirs, and shows neither again', async () => {
    const row = JSON.stringify(await sql('SELECT * FROM pact_clients WHERE client_id = ?', [one.id]));
    const page = JSON.stringify((await api.get('/api/w/connections', { token: a.u.token })).json);
    for (const text of [row, page]) { expect(text).not.toContain(one.secret); expect(text).not.toContain('their secret'); }
    expect(page).toContain(one.key);
  });

  it('a partner\'s token opens nothing else, and a person\'s session opens nothing here', async () => {
    const t = (await tokenOf(one)).slice(7);
    expect((await api.get('/api/w/connections', { token: t })).status).toBe(401);
    expect((await api.get('/api/w/suppliers', { token: t })).status).toBe(401);
    const no = await pactCall('GET', '/3/footprints', `Bearer ${a.u.token}`);
    expect([no.status, no.json.code]).toEqual([400, 'BadRequest']);
  });

  it('an unknown id and a wrong secret are refused alike; tokens are slowed down by address', async () => {
    const x = await pactCall('POST', '/auth/token', basic('lcapix-000000000000000000000000', 'x')), y = await pactCall('POST', '/auth/token', basic(one.key, 'x'));
    expect([x.status, x.json]).toEqual([401, y.json]);
    const ip = freshIp(), post = await loadHandler('/api/pact/auth/token', 'POST');
    let last = 0;
    for (let i = 0; i < 61; i++) last = (await call(post, 'POST', '/api/pact/auth/token', { ip })).status;
    expect(last).toBe(429);
  });

  it('only an owner or an admin sees or changes connections', async () => {
    expect((await api.get('/api/w/connections', {})).status).toBe(401);
    await sql(`UPDATE org_members SET org_role = 'member' WHERE user_id = ?`, [b.u.id]);
    try {
      expect((await api.get('/api/w/connections', { token: b.u.token })).status).toBe(403);
      expect((await api.post('/api/w/connections/clients', { token: b.u.token, json: { name: 'x' } })).status).toBe(403);
    } finally { await sql(`UPDATE org_members SET org_role = 'owner' WHERE user_id = ?`, [b.u.id]); }
  });
});

describe('a request from a partner', () => {
  const event = (id: string, productIds: string[], source = `${base}/3/events`) => ({ type: 'org.wbcsd.pact.ProductFootprint.RequestCreatedEvent.3', specversion: '1.0', id, source, time: '2026-01-01T00:00:00Z', data: { productId: productIds } });
  it('is answered once, to the address registered for that partner, with only what is shared with it', async () => {
    const t = await tokenOf(one);
    const mine = (await pactCall('GET', '/3/footprints', t)).json.data[0].productIds[0];
    seen.length = 0; later.length = 0;
    expectStatus(await pactCall('POST', '/3/events', t, event('e1', [mine])), 200, 'request');
    expectStatus(await pactCall('POST', '/3/events', t, event('e1', [mine])), 200, 'the same again');
    expectStatus(await pactCall('POST', '/3/events', t, event('e2', ['urn:none'])), 200, 'unknown product');
    expect(later).toHaveLength(2);
    for (const f of later) await f();
    const sent = seen.filter((s) => s.path === 'POST /3/events');
    expect(sent.map((s) => s.auth)).toEqual(['Bearer T', 'Bearer T']);
    const [yes, no] = sent.map((s) => JSON.parse(s.body));
    expect([yes.type, yes.data.requestEventId, yes.data.pfs.map((p: any) => p.id)]).toEqual(['org.wbcsd.pact.ProductFootprint.RequestFulfilledEvent.3', 'e1', [shared.footprintId]]);
    expect([no.type, no.data]).toEqual(['org.wbcsd.pact.ProductFootprint.RequestRejectedEvent.3', { requestEventId: 'e2', error: { code: 'NotFound', message: 'The requested footprint could not be found.' } }]);
    const got = (await api.get('/api/w/connections', { token: a.u.token })).json.received;
    expect(got.map((r: any) => [r.from, r.outcome, r.refusal]).sort()).toEqual([['Partner One', 'fulfilled', null], ['Partner One', 'rejected', null]]);
  });

  it('naming an address that is not the partner\'s is refused, and nothing is called', async () => {
    seen.length = 0; later.length = 0;
    const t = await tokenOf(one);
    for (const source of ['http://169.254.169.254/3/events', 'https://example.org/3/events', `${base}.example.org/3/events`]) expect((await pactCall('POST', '/3/events', t, event('e9', [], source))).status).toBe(400);
    expect((await pactCall('POST', '/3/events', await tokenOf(two), event('e9', []))).status).toBe(400);
    expect([later.length, seen.length]).toEqual([0, 0]);
  });
});

describe('asking a partner\'s system', () => {
  it('brings its footprint in as a proposal; one for another product is not taken', async () => {
    const r = await ask(a.u, a.items[1], 'Partner One', 'kg');
    footprints = [JSON.parse(pact({ productIds: ['urn:example:other'] }))];
    expect(expectStatus(await api.post(`/api/w/suppliers/requests/${r.id}/fetch`, { token: a.u.token, json: { clientId: one.id, productId: 'urn:example:sheet' } }), 200, 'none').json).toEqual({ found: 0 });
    footprints.push(JSON.parse(pact({ productIds: ['urn:example:sheet'] })));
    expect(expectStatus(await api.post(`/api/w/suppliers/requests/${r.id}/fetch`, { token: a.u.token, json: { clientId: one.id, productId: 'urn:example:sheet' } }), 200, 'one').json).toEqual({ found: 1 });
    const d = await detail(a.u, r.id);
    expect(d.replies.map((x: any) => [x.kind, x.decision, x.figures[0].value, x.figures[0].amount])).toEqual([['pact', null, '3.5', '2']]);
  });

  it('refuses an address inside a network, on http, or with a password in it, and follows no redirect', async () => {
    for (const address of ['http://example.org', 'https://127.0.0.1', 'https://10.0.0.8', 'https://169.254.169.254/latest', 'https://[::1]', 'https://[::ffff:10.0.0.1]', 'https://intranet', 'https://db.internal', 'https://u:p@example.org', 'https://example.org:22', 'file:///etc/passwd', 'https://2130706433'])
      expect([address, (await api.post('/api/w/connections/clients', { token: a.u.token, json: { name: 'x', address } })).status]).toEqual([address, 400]);
    const m = await connect(a, { name: 'Moved', address: `${base}/moved`, theirId: 'us', theirSecret: 'their secret' });
    const r = await ask(a.u, a.items[1], 'Moved', 'kg');
    const res = await api.post(`/api/w/suppliers/requests/${r.id}/fetch`, { token: a.u.token, json: { clientId: m.id, productId: 'x' } });
    expect([res.status, res.json.error]).toEqual([400, 'The partner\'s system did not give a list of footprints (302).']);
  });
});

describe('the Catena-X file', () => {
  it('asks what the footprint does not say, then follows the published schema with the same figure', async () => {
    const at = `/api/w/connections/shared/${shared.id}/catena-x`;
    const first = expectStatus(await api.post(at, { token: a.u.token, json: {} }), 200, 'needs').json;
    expect(first.file).toBeNull();
    expect(first.needs.map((n: any) => n.field)).toEqual(['bpnl', 'sectorRule', 'wasteIncineration', 'massBalancing', 'validUntil', 'region']);
    const out = expectStatus(await api.post(at, { token: a.u.token, json: { bpnl: 'BPNL000000000000', sectorRule: 'SIMULATED rule', wasteIncineration: 'cut-off', massBalancing: false, validUntil: '2030-01-01', region: 'Northern America' } }), 200, 'file').json;
    expect([out.needs, out.errors]).toEqual([[], []]);
    expect(out.file).toContain('"pcfExcludingBiogenicUptake": 3.5');
  });
});
