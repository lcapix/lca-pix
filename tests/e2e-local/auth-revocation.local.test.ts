/**
 * Token revocation and Google takeover against the LOCAL database (the
 * mocked tests cannot show that the SQL runs on the real schema), read
 * through GET /api/auth/me. (The 404 policy on V1's projects left with V1's
 * study code, doc 18, 2026-12-14.)
 *
 * Run with:  set -a; source .env.local; set +a; LOCAL_DB=1 npx vitest run tests/e2e-local
 * Creates throwaway accounts, and deletes them afterwards.
 * Google is never contacted: fetch is stubbed for the token and userinfo calls.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { NextRequest } from 'next/server';
import bcrypt from 'bcrypt';
import mysql from 'mysql2/promise';

const enabled = process.env.LOCAL_DB === '1';
const d = describe.skipIf(!enabled);

const MARK = `rev${Date.now().toString(36)}`;
const APP = 'http://localhost:3999';
let conn: mysql.Connection;
const accountIds: number[] = [];

let auth: typeof import('@/lib/auth');
let sessions: typeof import('@/lib/auth/sessions');
let me: typeof import('@/app/api/auth/me/route');
let google: typeof import('@/app/api/auth/google/route');

async function makeAccount(tag: string, hash: string): Promise<{ id: number; email: string; hash: string }> {
  const email = `${MARK}-${tag}@example.com`;
  const [r]: any = await conn.query(
    `INSERT INTO account (username, email, password_hash, account_type, is_active) VALUES (?, ?, ?, 'user', 1)`,
    [`${MARK}-${tag}`, email, hash],
  );
  accountIds.push(r.insertId);
  return { id: r.insertId, email, hash };
}

const bearer = (token: string, url = '/api/auth/me', init: { method?: string; body?: unknown } = {}) =>
  new NextRequest(`http://localhost${url}`, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });

d('auth revocation and Google takeover (local DB)', () => {
  let a: { id: number; email: string; hash: string };
  let b: { id: number; email: string; hash: string };
  let tokenA = '';
  let tokenB = '';

  beforeAll(async () => {
    conn = await mysql.createConnection({
      host: process.env.DATABASE_HOST || '127.0.0.1',
      user: process.env.DATABASE_USER || 'root',
      password: process.env.DATABASE_PASSWORD || '',
      database: process.env.DATABASE_NAME,
      port: +(process.env.DATABASE_PORT || 3306),
    });
    auth = await import('@/lib/auth');
    sessions = await import('@/lib/auth/sessions'); // R6.2: a token names its session
    me = await import('@/app/api/auth/me/route');
    google = await import('@/app/api/auth/google/route');

    a = await makeAccount('a', await bcrypt.hash('alpha-pass-1', 4));
    b = await makeAccount('b', await bcrypt.hash('bravo-pass-1', 4));
    tokenA = auth.createToken({ id: a.id, email: a.email, sid: await sessions.openSession(a.id, null), account_type: 'user' }, a.hash);
    tokenB = auth.createToken({ id: b.id, email: b.email, sid: await sessions.openSession(b.id, null), account_type: 'user' }, b.hash);
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (!conn) return;
    if (accountIds.length) await conn.query(`DELETE FROM account WHERE id IN (?)`, [accountIds]);
    await conn.end();
    const { closePool } = await import('@/lib/db');
    await closePool();
  });

  it("changing the account's password_hash revokes its earlier token (401), a fresh one works", async () => {
    expect((await me.GET(bearer(tokenA))).status).toBe(200);
    const newHash = await bcrypt.hash('alpha-pass-2', 4);
    await conn.query(`UPDATE account SET password_hash = ? WHERE id = ?`, [newHash, a.id]);
    expect((await me.GET(bearer(tokenA))).status).toBe(401);
    const fresh = auth.createToken({ id: a.id, email: a.email, sid: await sessions.openSession(a.id, null) }, newHash);
    expect((await me.GET(bearer(fresh))).status).toBe(200);
  });

  it('a deactivated account gets 401, not 500', async () => {
    const c = await makeAccount('c', await bcrypt.hash('charlie-pass-1', 4));
    const t = auth.createToken({ id: c.id, email: c.email, sid: await sessions.openSession(c.id, null) }, c.hash);
    await conn.query(`UPDATE account SET is_active = 0 WHERE id = ?`, [c.id]);
    expect((await me.GET(bearer(t))).status).toBe(401);
  });

  it('Google sign-in with a verified email takes over an old-flow account and revokes its sessions', async () => {
    const g = await makeAccount('g', await bcrypt.hash('random-old-google-hash', 4));
    const before = auth.createToken({ id: g.id, email: g.email, sid: await sessions.openSession(g.id, null) }, g.hash);
    expect((await me.GET(bearer(before))).status).toBe(200);

    process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID = 'test-client';
    process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
    process.env.NEXT_PUBLIC_APP_URL = APP;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.startsWith('https://oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'stub' }), { status: 200 });
      }
      if (url.startsWith('https://www.googleapis.com/oauth2/v2/userinfo')) {
        return new Response(JSON.stringify({ email: g.email, verified_email: true, name: 'G' }), { status: 200 });
      }
      throw new Error(`unexpected fetch ${url}`);
    }));
    vi.spyOn(console, 'info').mockImplementation(() => {});

    const start = await google.GET(new NextRequest(`${APP}/api/auth/google`));
    const state = new URL(start.headers.get('location')!).searchParams.get('state')!;
    const stateCookie = start.headers.getSetCookie().find((c) => c.startsWith('google_oauth='))!.split(';')[0];
    const cb = await google.GET(
      new NextRequest(`${APP}/api/auth/google?code=stub&state=${encodeURIComponent(state)}`, { headers: { cookie: stateCookie } }),
    );
    expect(new URL(cb.headers.get('location')!).pathname).toBe('/auth/callback');

    const [[row]]: any = await conn.query(`SELECT password_hash FROM account WHERE id = ?`, [g.id]);
    expect(row.password_hash).toBe(auth.OAUTH_ONLY_PASSWORD_HASH);
    expect((await me.GET(bearer(before))).status).toBe(401);

    const handoff = decodeURIComponent(
      cb.headers.getSetCookie().find((c) => c.startsWith('auth_token='))!.split(';')[0].slice('auth_token='.length),
    );
    expect((await me.GET(bearer(handoff))).status).toBe(200);
  });
});
