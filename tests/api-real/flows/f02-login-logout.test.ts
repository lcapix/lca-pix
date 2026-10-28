/**
 * F2. Log in and log out (email), at the API level: POST /api/auth/login,
 * GET /api/auth/me, POST /api/auth/logout, and what ends a session.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import jwt from 'jsonwebtoken';
import { hashSessionId } from '@/lib/auth/sessions';
import { api } from '../support/api';
import { sql } from '../support/db';
import { freshIp, setCookies } from '../support/http';
import { changePasswordHash, createUser, deactivate, type TestUser } from '../support/users';

const login = (email: unknown, password: unknown) => api.post('/api/auth/login', { json: { email, password }, ip: freshIp() });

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
    expect(Object.keys(c).sort()).toEqual(['auth_token', 'user_data']);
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

  it('a disabled account revokes the session, so turning the account back on does not revive it', async () => {
    const d = await createUser('f2off');
    const live = await login(d.email, d.password);
    await sql('UPDATE account SET is_active = 0 WHERE id = ?', [d.id]);
    expect((await api.get('/api/auth/me', { token: live.json.token })).status).toBe(401);
    await sql('UPDATE account SET is_active = 1 WHERE id = ?', [d.id]);
    expect((await api.get('/api/auth/me', { token: live.json.token })).status).toBe(401);
  });
});
