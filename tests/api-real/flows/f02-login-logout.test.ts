/**
 * F2. Log in and log out (email), at the API level: POST /api/auth/login,
 * GET /api/auth/me, POST /api/auth/logout, and what ends a session.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import jwt from 'jsonwebtoken';
import { createToken } from '@/lib/auth';
import { hashSessionId } from '@/lib/auth/sessions';
import { api } from '../support/api';
import { sql, sqlOne } from '../support/db';
import { call, freshIp, setCookies } from '../support/http';
import { loadHandler } from '../support/routes';
import { changePasswordHash, createUser, deactivate, passwordSignIn, type TestUser } from '../support/users';

// GET /api/w, the /w screens' own route (a catch-all, so loaded by its file as the matrix's R249 loads it).
const w = async (token: string) => call(await loadHandler('/api/w/[[...path]]', 'GET'), 'GET', '/api/w', { token });

// R6.11: the fixture's accounts have a second factor, so a sign-in is the password and then the second step.
const login = (email: unknown, password: unknown) => passwordSignIn(email, password);

let u: TestUser;
beforeAll(async () => {
  u = await createUser('f2');
});

describe('F2 log in and log out', () => {
  it('logs in, works, logs out; the logout expires the cookies', async () => {
    const res = await login(u.email, u.password);
    expect(res.status).toBe(200);
    expect(res.json.user).toMatchObject({ id: u.id, email: u.email, account_type: 'user' });
    const payload = jwt.decode(res.json.token) as any;
    expect(payload).toMatchObject({ id: u.id, email: u.email });
    expect(payload.pv).toMatch(/^[0-9a-f]{16}$/);

    const me = await api.get('/api/auth/me', { token: res.json.token });
    expect(me.status).toBe(200);
    expect(me.json.user).toMatchObject({ id: u.id, email: u.email, is_active: 1 });
    expect(me.text).not.toContain('password');

    const out = await api.post('/api/auth/logout', { token: res.json.token });
    expect(out.status).toBe(200);
    expect(out.headers.get('cache-control')).toBe('no-store');
    const c = setCookies(out.headers);
    // The session cookie (R6.10) with the hand-off and legacy ones: all three expired.
    expect(Object.keys(c).sort()).toEqual(['auth_token', 'lcapix_session', 'user_data']);
    for (const cookie of Object.values(c)) {
      expect(cookie.value).toBe('');
      expect(cookie.attrs).toContain('max-age=0');
      expect(cookie.attrs).toContain('path=/');
      expect(cookie.attrs).toContain('httponly');
      expect(cookie.attrs).toContain('samesite=lax');
    }
    // Signing out ends that server session. A copy of the token is refused.
    expect((await api.get('/api/auth/me', { token: res.json.token })).status).toBe(401);
  });

  it('answers a wrong password and an unknown email identically', async () => {
    const wrong = await login(u.email, 'Definitely-wrong-1');
    const unknown = await login(`nobody.${Date.now()}@lcapix.test`, 'Definitely-wrong-1');
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(unknown.text).toBe(wrong.text);
    expect(wrong.json).toEqual({ error: 'Invalid email or password' });
  });

  it('400 for missing or non-string credentials', async () => {
    for (const [email, password] of [
      [undefined, 'x'],
      [u.email, undefined],
      ['', 'x'],
      [{ $ne: null }, 'x'],
      [u.email, ['x']],
    ]) {
      const r = await login(email, password);
      expect(r.status, JSON.stringify([email, password])).toBe(400);
    }
  });

  it('a deactivated account: 403 only after the correct password, and its token is refused', async () => {
    const d = await createUser('f2dee');
    await deactivate(d);
    const right = await login(d.email, d.password);
    expect(right.status).toBe(403);
    expect(right.json.error).toBe('Account is inactive. Please contact support.');
    const wrong = await login(d.email, 'Definitely-wrong-1');
    expect(wrong.status).toBe(401);
    expect(wrong.json).toEqual({ error: 'Invalid email or password' });
    expect((await api.get('/api/projects', { token: d.token })).status).toBe(401);
    expect((await api.get('/api/auth/me', { token: d.token })).status).toBe(401);
  });

  it('a password change revokes every earlier token (pv)', async () => {
    const r = await createUser('f2pw');
    const before = r.token;
    expect((await api.get('/api/projects', { token: before })).status).toBe(200);
    await changePasswordHash(r);
    const after = await api.get('/api/projects', { token: before });
    expect(after.status).toBe(401);
    expect(after.json).toEqual({ error: 'Unauthorized' });
    // The new password signs in and its token works.
    const fresh = await login(r.email, r.password);
    expect(fresh.status).toBe(200);
    expect((await api.get('/api/projects', { token: fresh.json.token })).status).toBe(200);
  });

  it('an idle session and a session past 24 hours are refused, and ending the others keeps this one', async () => {
    const idle = await login(u.email, u.password);
    const idleSid = (jwt.decode(idle.json.token) as { sid: string }).sid;
    await sql(`UPDATE auth_sessions SET idle_expires_at = now() - interval '1 minute' WHERE token_hash = ?`, [hashSessionId(idleSid)]);
    expect((await api.get('/api/auth/me', { token: idle.json.token })).status).toBe(401);

    const old = await login(u.email, u.password);
    const oldSid = (jwt.decode(old.json.token) as { sid: string }).sid;
    await sql(`UPDATE auth_sessions SET absolute_expires_at = now() - interval '1 minute' WHERE token_hash = ?`, [hashSessionId(oldSid)]);
    expect((await api.get('/api/auth/me', { token: old.json.token })).status).toBe(401);

    const kept = await login(u.email, u.password);
    const other = await login(u.email, u.password);
    const ended = await api.post('/api/auth/logout', { token: kept.json.token, json: { scope: 'others' } });
    expect(ended.status).toBe(200);
    expect((await api.get('/api/auth/me', { token: other.json.token })).status).toBe(401);
    expect((await api.get('/api/auth/me', { token: kept.json.token })).status).toBe(200);
  });

  // R6.2 (doc 15 gaps 3 and 12): what the /w screens' Sign out does, and the tokens no sign-out could end.
  it('signing out of the /w screens ends that session; the same person signed in elsewhere stays signed in', async () => {
    const here = await login(u.email, u.password);
    const elsewhere = await login(u.email, u.password);
    expect((await w(here.json.token)).status).toBe(200);
    // lib/auth/sign-out.ts sends the token with the logout, as here.
    expect((await api.post('/api/auth/logout', { token: here.json.token })).status).toBe(200);
    expect((await w(here.json.token)).status).toBe(401);
    expect((await api.get('/api/auth/me', { token: here.json.token })).status).toBe(401);
    expect((await w(elsewhere.json.token)).status).toBe(200);
    const row = await sqlOne<{ revoked_reason: string }>(`SELECT revoked_reason FROM auth_sessions WHERE token_hash = ?`, [
      hashSessionId((jwt.decode(here.json.token) as { sid: string }).sid),
    ]);
    expect(row?.revoked_reason).toBe('sign-out');
  });

  it('a validly signed token that names no session is refused: nothing could end it', async () => {
    const { password_hash } = (await sqlOne<{ password_hash: string }>('SELECT password_hash FROM account WHERE id = ?', [u.id]))!;
    const bare = createToken({ id: u.id, email: u.email, account_type: 'user' }, password_hash);
    expect((await api.get('/api/auth/me', { token: bare })).status).toBe(401);
    expect((await w(bare)).status).toBe(401);
    expect((await api.get('/api/books/entries', { token: bare })).status).toBe(401);
  });

  it('a disabled account revokes the session, so turning the account back on does not revive it', async () => {
    const d = await createUser('f2off');
    const live = await login(d.email, d.password);
    await sql('UPDATE account SET is_active = 0 WHERE id = ?', [d.id]);
    expect((await api.get('/api/auth/me', { token: live.json.token })).status).toBe(401);
    await sql('UPDATE account SET is_active = 1 WHERE id = ?', [d.id]);
    expect((await api.get('/api/auth/me', { token: live.json.token })).status).toBe(401);
  });
});
