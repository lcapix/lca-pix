/**
 * The browser's session is an httpOnly cookie (doc 15 R6.10; SECURITY_PLAN S3b, S-D1 a), through the real routes and
 * database. Signing in sets it, it signs requests on its own, signing out ends its session and expires it, a password
 * change replaces it. A Bearer header (API clients) still works and wins. Exporting the company as a Google-only
 * account needs a sign-in in the last 10 minutes in place of a password (gap 4). The same-site rule for cookie-signed
 * writes lives in the middleware (tests/lib/middleware-limits.test.ts, tests/lib/session-cookie.test.ts).
 */
import { describe, expect, it } from 'vitest';
import jwt from 'jsonwebtoken';
import { api, expectStatus } from '../support/api';
import { setCookies } from '../support/http';
import { sql } from '../support/db';
import { exchangeHandoff, googleCallback } from '../support/google';
import { addPasskey, createUser, passwordSignIn, uniqueEmail, type TestUser } from '../support/users';
import { hashSessionId } from '@/lib/auth/sessions';

const COOKIE = 'lcapix_session';
const asCookie = (token: string) => ({ cookies: { [COOKIE]: token } });

describe('the session cookie', () => {
  it('signing in sets it httpOnly, SameSite=Lax, for the whole site, as long as the session; it signs requests alone', async () => {
    const u = await createUser('cookiein');
    const res = expectStatus(await passwordSignIn(u.email, u.password), 200, 'login');
    const c = setCookies(res.headers)[COOKIE];
    expect(c.value).toBe(res.json.token);
    for (const a of ['httponly', 'samesite=lax', 'path=/', 'max-age=86400']) expect(c.attrs).toContain(a);
    // Plain http on this machine (the test server's address): not Secure, or the browser would drop it.
    expect(c.attrs).not.toContain('secure');
    const me = expectStatus(await api.get('/api/auth/profile', asCookie(c.value)), 200, 'profile by cookie').json.profile;
    expect(me.email).toBe(u.email);
    // No cookie and no header: signed out.
    expect((await api.get('/api/auth/profile')).status).toBe(401);
    // A Bearer header wins over the cookie (an API client's own choice).
    const other = await createUser('cookieother');
    const both = await api.get('/api/auth/profile', { token: other.token, ...asCookie(c.value) });
    expect(both.json.profile.email).toBe(other.email);
  });

  it('signing out with the cookie ends its session and expires it; ending only the others keeps it', async () => {
    const u = await createUser('cookieout');
    const a = setCookies((await passwordSignIn(u.email, u.password)).headers)[COOKIE].value;
    const b = setCookies((await passwordSignIn(u.email, u.password)).headers)[COOKIE].value;
    const others = await api.post('/api/auth/logout', { json: { scope: 'others' }, ...asCookie(a) });
    expect(setCookies(others.headers)[COOKIE]).toBeUndefined();
    expect((await api.get('/api/auth/profile', asCookie(b))).status).toBe(401);
    expect((await api.get('/api/auth/profile', asCookie(a))).status).toBe(200);
    const out = await api.post('/api/auth/logout', asCookie(a));
    expect(out.status).toBe(200);
    const cleared = setCookies(out.headers)[COOKIE];
    expect([cleared.value, cleared.attrs.includes('max-age=0')]).toEqual(['', true]);
    // The old cookie, replayed, names an ended session.
    expect((await api.get('/api/auth/profile', asCookie(a))).status).toBe(401);
  });

  it('a password change sets the cookie to the new token; the old one stops working', async () => {
    const u = await createUser('cookiepw');
    const old = setCookies((await passwordSignIn(u.email, u.password)).headers)[COOKIE].value;
    const res = expectStatus(await api.post('/api/auth/password/change', {
      json: { current_password: u.password, new_password: 'a fresh long phrase for this test' }, ...asCookie(old),
    }), 200, 'change');
    const fresh = setCookies(res.headers)[COOKIE].value;
    expect(fresh).toBe(res.json.token);
    expect(fresh).not.toBe(old);
    expect((await api.get('/api/auth/profile', asCookie(fresh))).status).toBe(200);
    expect((await api.get('/api/auth/profile', asCookie(old))).status).toBe(401);
  });

  it('the Google hand-off sets it; a Google-only account exports within 10 minutes of signing in, not after', async () => {
    const email = uniqueEmail('cookiegoogle');
    const { cookies } = await googleCallback({ email, name: 'Gwen Google' });
    const session = expectStatus(await exchangeHandoff(cookies.auth_token.value), 200, 'hand-off');
    const c = setCookies(session.headers)[COOKIE];
    expect(c.value).toBe(session.json.token);
    expect(c.attrs).toContain('httponly');
    // R6.11: an owner sets up a second factor before the company's data goes out; a fresh Google sign-in may add one.
    const unset = await api.post('/api/orgs/current/export', asCookie(c.value));
    expect([unset.status, unset.json.code]).toEqual([403, 'second_factor_needed']);
    await addPasskey({ label: 'cookiegoogle', token: c.value } as TestUser);
    // No password to type: a fresh sign-in is the confirmation.
    const zip = await api.post('/api/orgs/current/export', asCookie(c.value));
    expect([zip.status, zip.headers.get('content-type')]).toEqual([200, 'application/zip']);
    const sid = (jwt.decode(c.value) as any).sid as string;
    await sql(`UPDATE auth_sessions SET created_at = now() - interval '11 minutes' WHERE token_hash = ?`, [hashSessionId(sid)]);
    const stale = await api.post('/api/orgs/current/export', asCookie(c.value));
    expect([stale.status, stale.json.code]).toEqual([403, 'sign_in_again']);
    expect(stale.json.error).toMatch(/sign in again with Google/);
    const org = expectStatus(await api.get('/api/orgs', asCookie(c.value)), 200, 'org').json.current;
    const del = await api.delete('/api/orgs/current', { json: { confirm_name: org.org_name, acknowledge_retention: true }, ...asCookie(c.value) });
    expect([del.status, del.json.code]).toEqual([403, 'sign_in_again']);
  });
});
