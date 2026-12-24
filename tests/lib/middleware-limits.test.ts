/**
 * The default limits in middleware.ts (doc 15 R6.3, gap 13; SECURITY_PLAN S7), on the in-memory store with a fake
 * clock. A signed-in person: 600 reads and 120 writes a minute, counted apart, per person; signed out, or with a token
 * that does not verify: 120 a minute per address. /api/health is outside the limits. Past a limit the answer is 429
 * with Retry-After before the route runs; the next minute it goes through again. A counter that fails lets the
 * request through (only sign-in, sign-up and Google fail closed, in their routes).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import { NextRequest } from 'next/server';
import { EXEMPT, callerKey, config, middleware } from '@/middleware';
import { MemoryRateLimitStore, RATE_LIMITS, setRateLimitStore } from '@/lib/rate-limit';

const T0 = Date.UTC(2026, 11, 9, 12, 0, 5);
const tokenFor = (id: number, secret = process.env.JWT_SECRET!) => jwt.sign({ id, sid: 's', email: `p${id}@example.com` }, secret, { algorithm: 'HS256', expiresIn: '1h' });
const req = (path: string, opts: { method?: string; token?: string; ip?: string; cookie?: string; origin?: string; site?: string } = {}) =>
  new NextRequest(`http://localhost${path}`, {
    method: opts.method ?? 'GET',
    headers: {
      'x-forwarded-for': opts.ip ?? '198.51.100.7',
      ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
      ...(opts.cookie ? { cookie: `theme=light; lcapix_session=${opts.cookie}` } : {}),
      ...(opts.origin ? { origin: opts.origin } : {}),
      ...(opts.site ? { 'sec-fetch-site': opts.site } : {}),
    },
  });
/** Sends n requests and returns the statuses (200 = passed on to the route). */
async function send(n: number, make: () => NextRequest): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push((await middleware(make())).status);
  return out;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
  setRateLimitStore(new MemoryRateLimitStore());
});
afterEach(() => {
  vi.useRealTimers();
});

describe('middleware: the default limits', () => {
  it('covers every /api route on Node, with health as the one written exemption', () => {
    // The second pattern (R6.10) is every page, for its CSP nonce; pages are not counted (below).
    expect(config.runtime).toBe('nodejs');
    expect((config.matcher as string[])[0]).toBe('/api/:path*');
    expect(Object.keys(EXEMPT)).toEqual(['/api/health']);
    expect(EXEMPT['/api/health'].length).toBeGreaterThan(20);
  });

  it("the ledger's routes (T9) are inside the same limits: the 121st change and the 601st read in a minute are 429", async () => {
    const me = tokenFor(70);
    const paths = ['/api/books', '/api/books/entries/1/reverse', '/api/books/year-close', '/api/books/opening', '/api/books/accruals', '/api/books/bank-lines/1/matches'];
    for (let i = 0; i < 120; i++) expect((await middleware(req(paths[i % paths.length], { method: 'POST', token: me }))).status).toBe(200);
    for (const p of paths) expect([p, (await middleware(req(p, { method: 'POST', token: me }))).status]).toEqual([p, 429]);
    await send(600, () => req('/api/books/trial-balance', { token: me }));
    for (const p of ['/api/books/ageing', '/api/books/reports/balance-sheet', '/api/books/reports/cash-flow']) expect([p, (await middleware(req(p, { token: me }))).status]).toEqual([p, 429]);
  });

  it('a person: the 601st read in a minute is 429 with Retry-After; another person is not limited; the next minute passes', async () => {
    const me = tokenFor(7);
    const statuses = await send(600, () => req('/api/w', { token: me }));
    expect(statuses.every((s) => s === 200)).toBe(true);
    const over = await middleware(req('/api/w', { token: me }));
    expect(over.status).toBe(429);
    // The in-memory store is a sliding window: the first of the 600 leaves the window a minute after it came.
    expect(Number(over.headers.get('retry-after'))).toBe(60);
    expect(over.headers.get('x-ratelimit-limit')).toBe(String(RATE_LIMITS.reads.limit));
    // The same person from another address is the same count; another person is their own.
    expect((await middleware(req('/api/books/bills', { token: me, ip: '203.0.113.99' }))).status).toBe(429);
    expect((await middleware(req('/api/w', { token: tokenFor(8) }))).status).toBe(200);
    // Writes are counted apart.
    expect((await middleware(req('/api/w/company', { token: me, method: 'POST' }))).status).toBe(200);
    vi.setSystemTime(T0 + 60_000);
    expect((await middleware(req('/api/w', { token: me }))).status).toBe(200);
  });

  it('a person: the 121st write in a minute is 429', async () => {
    const me = tokenFor(9);
    const statuses = await send(120, () => req('/api/w/files', { token: me, method: 'POST' }));
    expect(statuses.every((s) => s === 200)).toBe(true);
    expect((await middleware(req('/api/w/period', { token: me, method: 'PUT' }))).status).toBe(429);
    expect((await middleware(req('/api/w', { token: me }))).status).toBe(200);
  });

  it('signed out, or a token that does not verify: per address, 120 a minute', async () => {
    const forged = tokenFor(7, 'not-the-secret');
    expect(callerKey(req('/api/w', { token: forged }))).toEqual({ kind: 'address', ip: '198.51.100.7' });
    const statuses = await send(120, () => req('/api/auth/me', { token: forged }));
    expect(statuses.every((s) => s === 200)).toBe(true);
    expect((await middleware(req('/api/auth/login', { method: 'POST' }))).status).toBe(429);
    expect((await middleware(req('/api/auth/login', { method: 'POST', ip: '198.51.100.8' }))).status).toBe(200);
    // The real person behind token 7 is not charged for the forger's requests.
    expect((await middleware(req('/api/w', { token: tokenFor(7) }))).status).toBe(200);
  });

  it('health is never limited', async () => {
    const statuses = await send(300, () => req('/api/health'));
    expect(statuses.every((s) => s === 200)).toBe(true);
  });

  it('a counter that fails lets reads and writes through', async () => {
    setRateLimitStore({ hit: async () => { throw new Error('database is down') } });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await middleware(req('/api/w', { token: tokenFor(7) }))).status).toBe(200);
    expect((await middleware(req('/api/w/company', { token: tokenFor(7), method: 'POST' }))).status).toBe(200);
    expect((await middleware(req('/api/auth/me'))).status).toBe(200);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

// R6.10 (doc 15; SECURITY_PLAN S3b, S9): the browser's session cookie, the same-site rule for its writes, and the CSP.
describe('middleware: the session cookie and the page policy', () => {
  it("a request signed by the session cookie counts as that person's, as a Bearer token does", () => {
    expect(callerKey(req('/api/w', { cookie: tokenFor(7) }))).toEqual({ kind: 'person', id: 7 });
    // The header wins when both are there.
    expect(callerKey(req('/api/w', { cookie: tokenFor(7), token: tokenFor(8) }))).toEqual({ kind: 'person', id: 8 });
    expect(callerKey(req('/api/w', { cookie: 'not-a-token' }))).toEqual({ kind: 'address', ip: '198.51.100.7' });
  });

  it('a write signed by the cookie must come from this site: its Origin, or same-origin Fetch Metadata', async () => {
    const me = tokenFor(7);
    const write = (o: Parameters<typeof req>[1]) => middleware(req('/api/w/places', { method: 'POST', cookie: me, ...o }));
    expect((await write({ origin: 'http://localhost' })).status).toBe(200);
    expect((await write({ site: 'same-origin' })).status).toBe(200);
    const none = await write({});
    expect(none.status).toBe(403);
    expect((await none.json()).code).toBe('cross_site');
    expect((await write({ origin: 'https://evil.example' })).status).toBe(403);
    expect((await write({ site: 'cross-site' })).status).toBe(403);
    expect((await write({ origin: 'null' })).status).toBe(403);
    // Reads go on: a cross-site page cannot read the answer, and SameSite=Lax keeps the cookie off its subrequests.
    expect((await middleware(req('/api/w', { cookie: me }))).status).toBe(200);
  });

  it('an API client with a Bearer token needs no Origin; any write naming another site is refused', async () => {
    const write = (o: Parameters<typeof req>[1]) => middleware(req('/api/w/places', { method: 'POST', ...o }));
    expect((await write({ token: tokenFor(7) })).status).toBe(200);
    expect((await write({})).status).toBe(200); // signed out: the route answers 401
    expect((await write({ token: tokenFor(7), origin: 'https://evil.example' })).status).toBe(403);
    expect((await write({ origin: 'https://evil.example' })).status).toBe(403);
  });

  it('a page gets the CSP with a fresh nonce, on the answer and on the request Next.js renders from, and is not counted', async () => {
    const a = await middleware(req('/w'));
    const b = await middleware(req('/w'));
    const csp = a.headers.get('content-security-policy')!;
    const nonce = /'nonce-([^']+)'/.exec(csp)?.[1];
    expect(nonce).toBeTruthy();
    expect(b.headers.get('content-security-policy')).not.toBe(csp);
    expect(csp).toContain("'strict-dynamic'");
    expect(csp.split(';').find((d) => d.trim().startsWith('script-src'))).not.toContain("'unsafe-inline'");
    // Next.js reads the request's own header to put the nonce on its scripts (x-middleware-request-*).
    expect(a.headers.get('x-middleware-request-content-security-policy')).toBe(csp);
    expect(a.headers.get('x-middleware-request-x-nonce')).toBe(nonce);
    expect(a.headers.get('x-ratelimit-limit')).toBeNull();
    // An API answer carries a policy too.
    expect((await middleware(req('/api/w', { token: tokenFor(7) }))).headers.get('content-security-policy')).toContain("default-src 'self'");
  });
});
