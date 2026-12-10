/**
 * Rate limits (H5) through the real routes, with the in-memory store reset
 * before each test (setup.ts). Each limit: the last allowed call succeeds,
 * the next is 429 with Retry-After and X-RateLimit-* headers, and another
 * caller (IP, email or user, as the key says) is unaffected.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { setRateLimitStore } from '@/lib/rate-limit';
import { api } from '../support/api';
import { freshIp, type ApiResponse } from '../support/http';
import { createUser, makePlatformAdmin, newPassword, uniqueEmail, type TestUser } from '../support/users';
import { addFlow, createCase, createComponent, createProject, runAssessment, substanceId } from '../support/world';
import { sqlOne } from '../support/db';

function expect429(res: ApiResponse, limit: number) {
  expect(res.status, res.text).toBe(429);
  const retry = Number(res.headers.get('retry-after'));
  expect(Number.isInteger(retry) && retry >= 1).toBe(true);
  expect(res.headers.get('x-ratelimit-limit')).toBe(String(limit));
  expect(res.headers.get('x-ratelimit-remaining')).toBe('0');
  expect(res.json.retry_after).toBe(retry);
}

let u: TestUser;
let other: TestUser;
beforeAll(async () => {
  [u, other] = await Promise.all([createUser('rl'), createUser('rlother')]);
});

describe('rate limits', () => {
  it('login: 5 per minute per IP + email; the 6th is 429 even with the right password', async () => {
    const ip = freshIp();
    for (let i = 0; i < 5; i++) {
      const r = await api.post('/api/auth/login', { json: { email: u.email, password: 'Wrong-password-1' }, ip });
      expect(r.status).toBe(401);
    }
    const sixth = await api.post('/api/auth/login', { json: { email: u.email, password: u.password }, ip });
    expect429(sixth, 5);
    expect(sixth.json.token).toBeUndefined();
    // Another email from the same IP, and the same email from another IP, still work.
    expect((await api.post('/api/auth/login', { json: { email: other.email, password: other.password }, ip })).status).toBe(200);
    expect((await api.post('/api/auth/login', { json: { email: u.email, password: u.password }, ip: freshIp() })).status).toBe(200);
    // The key is case-insensitive: shouting the email does not reset it.
    expect((await api.post('/api/auth/login', { json: { email: u.email.toUpperCase(), password: u.password }, ip })).status).toBe(429);
  });

  it('signup: 3 per hour per IP; the 4th is 429 and creates nothing', async () => {
    const ip = freshIp();
    for (let i = 0; i < 3; i++) {
      expect((await api.post('/api/auth/signup', { json: { email: uniqueEmail('rlsign'), password: newPassword() }, ip })).status).toBe(202);
    }
    const email = uniqueEmail('rlsign4');
    expect429(await api.post('/api/auth/signup', { json: { email, password: newPassword() }, ip }), 3);
    expect(await sqlOne('SELECT id FROM account WHERE email = ?', [email])).toBeUndefined();
    expect((await api.post('/api/auth/signup', { json: { email, password: newPassword() }, ip: freshIp() })).status).toBe(202);
  });

  it('insights: 20 per hour per user (with a model key)', async () => {
    process.env.HF_TOKEN = 'hf_test_dummy_token';
    try {
      // A narration is about a run the caller reaches (education 2.13).
      const runOf = async (owner: TestUser) => {
        const pid = await createProject(owner, `RL insights ${owner.id}`);
        const cid = await createCase(owner, pid, `RL case ${owner.id}`);
        const product = await createComponent(owner, cid, { component_name: `RL product ${owner.id}`, component_type: 'product' });
        await addFlow(owner, product, { substance_id: await substanceId('Electricity'), flow_type: 'input', quantity: 1, unit: 'kWh' });
        return Number((await runAssessment(owner, cid)).run_id);
      };
      const facts = { caseName: 'x', method: 'CML 2001', categoryLabel: 'Global Warming', contributors: [], mode: 'summary', run_id: await runOf(u) };
      // Distinct questions: a repeated one is answered from the cache and uses none of the allowance.
      const ask = (i: number) => ({ ...facts, mode: 'custom', question: `Question ${i}` });
      for (let i = 0; i < 20; i++) expect((await api.post('/api/insights', { token: u.token, json: ask(i) })).status).toBe(200);
      expect429(await api.post('/api/insights', { token: u.token, json: ask(20) }), 20);
      expect((await api.post('/api/insights', { token: other.token, json: { ...facts, run_id: await runOf(other) } })).status).toBe(200);
    } finally {
      delete process.env.HF_TOKEN;
    }
  });

  it('ingest preview: 10 per hour per user', async () => {
    const form = () => {
      const fd = new FormData();
      fd.append('file', new File(['Part,Material,Mass (kg)\nBody,Steel,0.35\n'], 'bom.csv'));
      fd.append('connector', 'bom');
      return fd;
    };
    for (let i = 0; i < 10; i++) expect((await api.post('/api/ingest/preview', { token: u.token, form: form() })).status).toBe(200);
    expect429(await api.post('/api/ingest/preview', { token: u.token, form: form() }), 10);
    expect((await api.post('/api/ingest/preview', { token: other.token, form: form() })).status).toBe(200);
  });

  it('assessments: 30 runs per hour per user; the 31st is 429 and records no run', async () => {
    const pid = await createProject(u, `RL runs ${u.id}`);
    const caseId = await createCase(u, pid, 'Runs');
    const step = await createComponent(u, caseId, { component_name: 'Step', component_type: 'product' });
    const electricity = Number((await sqlOne(`SELECT substance_id FROM substances WHERE substance_name = 'Electricity'`)).substance_id);
    await addFlow(u, step, { substance_id: electricity, flow_type: 'input', quantity: 1, unit: 'kWh' });
    for (let i = 0; i < 30; i++) expect((await api.post(`/api/cases/${caseId}/assessments`, { token: u.token, json: {} })).status, `run ${i + 1}`).toBe(201);
    const before = await sqlOne('SELECT COUNT(*) AS n FROM assessment_runs WHERE case_id = ?', [caseId]);
    expect429(await api.post(`/api/cases/${caseId}/assessments`, { token: u.token, json: {} }), 30);
    expect(await sqlOne('SELECT COUNT(*) AS n FROM assessment_runs WHERE case_id = ?', [caseId])).toEqual(before);
  });

  it('PubChem enrichment: 5 per hour per platform admin', async () => {
    const admin = await createUser('rladmin');
    await makePlatformAdmin(admin);
    for (let i = 0; i < 5; i++) {
      expect((await api.post('/api/integrations/pubchem/enrich', { token: admin.token, json: { only_missing: true, limit: 1 } })).status).toBe(200);
    }
    expect429(await api.post('/api/integrations/pubchem/enrich', { token: admin.token, json: { only_missing: true, limit: 1 } }), 5);
  });

  it('cost lookups: 60 per hour per user, shared by BLS, EIA and Metals; the 61st is 429', async () => {
    const calls: Array<[string, unknown]> = [
      ['/api/integrations/bls/fetch-wage', { occupation: '51-4121', state: 'US' }],
      ['/api/integrations/eia/fetch-energy-price', { fuel: 'electricity', state: 'NC' }],
      ['/api/integrations/metals/fetch-price', { symbol: 'ALU' }],
    ];
    for (let i = 0; i < 60; i++) {
      const [url, json] = calls[i % 3];
      expect((await api.post(url, { token: u.token, json })).status, `lookup ${i + 1}`).toBe(200);
    }
    for (const [url, json] of calls) expect429(await api.post(url, { token: u.token, json }), 60);
    expect((await api.post(calls[0][0], { token: other.token, json: calls[0][1] })).status).toBe(200);
  });

  it('uploads: 300 an hour per person across the books uploads; the 301st is 429, another person is not limited', async () => {
    // A request with no file is refused (400) after the limit has counted it, so this needs no 300 files.
    for (let i = 0; i < 300; i++) {
      const r = await api.post('/api/books/documents', { token: u.token, form: new FormData() });
      expect(r.status, r.text).toBe(400);
    }
    expect429(await api.post('/api/books/payroll-runs', { token: u.token, form: new FormData() }), 300);
    expect((await api.post('/api/books/documents', { token: other.token, form: new FormData() })).status).toBe(400);
  });

  it('exports: 60 an hour per person; the 61st is 429, another person is not limited', async () => {
    for (let i = 0; i < 60; i++) {
      const r = await api.get('/api/books/exports/facility-inventory', { token: u.token });
      expect(r.status, r.text).toBe(400);
    }
    expect429(await api.get('/api/books/exports/facility-inventory', { token: u.token }), 60);
    expect((await api.get('/api/books/exports/facility-inventory', { token: other.token })).status).toBe(400);
  });
});

// R6.3 (doc 15 gaps 5 and 8; SECURITY_PLAN S7): the classes added with the Postgres counters. Each: past its limit,
// who else is not limited, and (with the clock moved past the window) that it lets the caller in again.
describe('rate limits added at R6.3', () => {
  afterEach(() => vi.useRealTimers());
  const login = (email: string, password: string, ip = freshIp()) => api.post('/api/auth/login', { json: { email, password }, ip });

  it('sign-in per account: 20 failed sign-ins in an hour from anywhere, then even the right password waits; an hour later it signs in', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const victim = await createUser('rlacct');
    for (let i = 0; i < 20; i++) expect((await login(victim.email, 'Wrong-password-1')).status).toBe(401);
    const locked = await login(victim.email, victim.password);
    expect429(locked, 20);
    expect(locked.json.token).toBeUndefined();
    // Another account is not limited, and an email with no account answers the same way (nothing to tell them apart).
    expect((await login(other.email, other.password)).status).toBe(200);
    const nobody = uniqueEmail('rlnobody');
    for (let i = 0; i < 20; i++) expect((await login(nobody, 'Wrong-password-1')).status).toBe(401);
    expect429(await login(nobody, 'Wrong-password-1'), 20);
    // A right password does not count: the account's own sign-ins never lock it.
    for (let i = 0; i < 25; i++) expect((await login(other.email, other.password)).status).toBe(200);
    vi.setSystemTime(Date.now() + 61 * 60_000);
    expect((await login(victim.email, victim.password)).status).toBe(200);
  });

  it('sign-in per address: 60 attempts an hour across emails, then the 61st waits even for a right password; another address is not limited', async () => {
    const ip = freshIp();
    for (let i = 0; i < 60; i++) expect((await login(uniqueEmail(`rladdr${i}`), 'Wrong-password-1', ip)).status).toBe(401);
    expect429(await login(other.email, other.password, ip), 60);
    expect((await login(other.email, other.password)).status).toBe(200);
  });

  it('Google sign-in: 20 in 10 minutes per address, start and return each counting; the 21st goes back to the login page', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const ip = freshIp();
    for (let i = 0; i < 20; i++) {
      const r = await api.get('/api/auth/google', { ip });
      expect(r.status).toBe(307);
      expect(r.headers.get('location')).toMatch(/^https:\/\/accounts\.google\.com\//);
    }
    const over = await api.get('/api/auth/google?code=c&state=s', { ip });
    expect(over.status).toBe(307);
    expect(new URL(over.headers.get('location')!).pathname).toBe('/auth/login');
    expect(new URL(over.headers.get('location')!).searchParams.get('error')).toBe('too_many_attempts');
    expect((await api.get('/api/auth/google', { ip: freshIp() })).headers.get('location')).toMatch(/accounts\.google\.com/);
    vi.setSystemTime(Date.now() + 10 * 60_000 + 1000);
    expect((await api.get('/api/auth/google', { ip })).headers.get('location')).toMatch(/accounts\.google\.com/);
  });

  it('inviting people: 200 invitations an hour per person, an address with no account counting the same; the 201st is 429', async () => {
    const owner = await createUser('rlowner', { company: 'Rate Limit Members' });
    for (let i = 0; i < 200; i++) {
      const r = await api.post('/api/orgs/members', { token: owner.token, json: { email: uniqueEmail(`rlm${i}`), org_role: 'member' } });
      expect(r.status, r.text).toBe(202);
    }
    expect429(await api.post('/api/orgs/members', { token: owner.token, json: { email: other.email, org_role: 'member' } }), 200);
    expect(await sqlOne('SELECT 1 AS x FROM org_members WHERE user_id = ? AND org_id = (SELECT org_id FROM org_members WHERE user_id = ? LIMIT 1)', [other.id, owner.id])).toBeUndefined();
    expect(await sqlOne('SELECT 1 AS x FROM org_invitations WHERE email = ?', [other.email])).toBeUndefined();
  });

  it('a counter that fails: sign-in and sign-up refuse (503, Retry-After) and keep nothing; Google goes back to the login page', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    setRateLimitStore({ hit: async () => { throw new Error('database is down') }, peek: async () => { throw new Error('database is down') } });
    const before = await sqlOne('SELECT count(*) AS n FROM auth_sessions WHERE user_id = ?', [u.id]);
    const refused = await login(u.email, u.password);
    expect(refused.status).toBe(503);
    expect(refused.headers.get('retry-after')).toBe('60');
    expect(refused.json.token).toBeUndefined();
    expect(await sqlOne('SELECT count(*) AS n FROM auth_sessions WHERE user_id = ?', [u.id])).toEqual(before);
    const email = uniqueEmail('rldown');
    expect((await api.post('/api/auth/signup', { json: { email, password: newPassword() }, ip: freshIp() })).status).toBe(503);
    expect(await sqlOne('SELECT id FROM account WHERE email = ?', [email])).toBeUndefined();
    const g = await api.get('/api/auth/google', { ip: freshIp() });
    expect(new URL(g.headers.get('location')!).searchParams.get('error')).toBe('sign_in_paused');
    quiet.mockRestore();
  });
});
