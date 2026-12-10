/**
 * Email links and passwords (doc 15 R6.5; SECURITY_PLAN S4; table auth_tokens, migrate-290), through the routes:
 * confirming a sign-up, logging in before confirming, forgot and reset, the signed-in change, the per-recipient limit,
 * the Resend mailer, links built from the configured address (never the Host header), and production with no way to
 * send email. Each refusal named in S4's check (too short, on the list, wrong current password) and the sessions
 * ending are here.
 */
import { describe, expect, it } from 'vitest';
import { api, expectStatus } from '../support/api';
import { freshIp } from '../support/http';
import { sql, sqlOne } from '../support/db';
import { createUser, login, newPassword, uniqueEmail } from '../support/users';
import { emailsTo, lastEmail, linkToken } from '../support/mail';
import { exchangeHandoff, googleCallback } from '../support/google';
import { mockOutbound, outbound } from '../support/outbound';
import { settleMail } from '@/lib/email';

const signup = (email: string, password: string, ip = freshIp()) => api.post('/api/auth/signup', { json: { email, password, full_name: 'Link Tester' }, ip });
const confirm = (token: string, password: string) => api.post('/api/auth/verify-email', { json: { token, password }, ip: freshIp() });
const forgot = (email: string, ip = freshIp()) => api.post('/api/auth/password/forgot', { json: { email }, ip });
const reset = (token: string, password: string) => api.post('/api/auth/password/reset', { json: { token, password }, ip: freshIp() });
const change = (token: string, current_password: string, new_password: string) =>
  api.post('/api/auth/password/change', { token, json: { current_password, new_password }, ip: freshIp() });
const kinds = async (userId: number) => (await sql(`SELECT kind FROM security_events WHERE user_id = ? ORDER BY event_id`, [userId])).map((r: any) => r.kind);
const loginRaw = (email: string, password: string) => api.post('/api/auth/login', { json: { email, password }, ip: freshIp() });

describe('confirming a sign-up', () => {
  it('needs the link and the password: a wrong password leaves the link working; the right one confirms and signs in, once', async () => {
    const email = uniqueEmail('lnkok');
    const password = newPassword();
    expectStatus(await signup(email, password), 202, 'signup');
    const token = linkToken(await lastEmail(email, 'verify_email'));

    const wrong = await confirm(token, 'Not-the-password-1');
    expect(wrong.status).toBe(400);
    expect(wrong.json.field).toBe('password');
    const ok = expectStatus(await confirm(token, password), 200, 'confirm');
    expect((await api.get('/api/auth/profile', { token: ok.json.token })).status).toBe(200);
    expect((await sqlOne('SELECT email_verified_at FROM account WHERE email = ?', [email])).email_verified_at).not.toBeNull();

    const again = await confirm(token, password);
    expect(again.status).toBe(400);
    expect(again.json.code).toBe('link_dead');
    const id = Number(ok.json.user.id);
    expect(await kinds(id)).toEqual(['sign_up', 'sign_in.failed', 'email.verified', 'sign_in']);
    // Only the hash is kept.
    expect(JSON.stringify(await sql('SELECT * FROM auth_tokens WHERE user_id = ?', [id]))).not.toContain(token);
  });

  it('refuses an expired link, a made-up one, and one whose account was switched off, all alike', async () => {
    const email = uniqueEmail('lnkold');
    const password = newPassword();
    expectStatus(await signup(email, password), 202, 'signup');
    const token = linkToken(await lastEmail(email, 'verify_email'));
    await sql(`UPDATE auth_tokens SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day' WHERE user_id = (SELECT id FROM account WHERE email = ?)`, [email]);
    const expired = await confirm(token, password);
    const madeUp = await confirm('A'.repeat(43), password);
    const notAToken = await confirm('../../etc', password);
    for (const r of [expired, madeUp, notAToken]) expect(r.json).toEqual(expired.json);
    expect(expired.json.code).toBe('link_dead');

    const off = uniqueEmail('lnkoff');
    expectStatus(await signup(off, password), 202, 'signup');
    const offToken = linkToken(await lastEmail(off, 'verify_email'));
    await sql('UPDATE account SET is_active = 0 WHERE email = ?', [off]);
    expect((await confirm(offToken, password)).json).toEqual(expired.json);
  });

  it('a newer link retires the older one', async () => {
    const email = uniqueEmail('lnknew');
    const password = newPassword();
    expectStatus(await signup(email, password), 202, 'signup 1');
    const first = linkToken(await lastEmail(email, 'verify_email'));
    expectStatus(await signup(email, password), 202, 'signup 2');
    const second = linkToken(await lastEmail(email, 'verify_email'));
    expect(second).not.toBe(first);
    expect((await confirm(first, password)).json.code).toBe('link_dead');
    expectStatus(await confirm(second, password), 200, 'confirm newest');
  });

  it('before confirming, the right password is told to confirm (403) and a new link goes at most once in ten minutes', async () => {
    const email = uniqueEmail('lnklogin');
    const password = newPassword();
    expectStatus(await signup(email, password), 202, 'signup');
    await sql(`UPDATE auth_tokens SET created_at = now() - interval '11 minutes' WHERE user_id = (SELECT id FROM account WHERE email = ?)`, [email]);
    const a = await loginRaw(email, password);
    const b = await loginRaw(email, password);
    for (const r of [a, b]) {
      expect(r.status).toBe(403);
      expect(r.json.code).toBe('email_unverified');
      expect(r.json.token).toBeUndefined();
    }
    expect((await emailsTo(email)).filter((m) => m.purpose === 'verify_email')).toHaveLength(2);
    // A wrong password still says only "invalid", as for any account.
    expect((await loginRaw(email, 'Not-the-password-1')).status).toBe(401);
  });

  it('a password someone else chose for your email never opens it: a reset confirms the email and replaces it', async () => {
    const victim = uniqueEmail('lnkvictim');
    const impostorPassword = newPassword();
    expectStatus(await signup(victim, impostorPassword), 202, 'impostor signup');
    // The owner asks for a reset (their email, their link) and chooses their own password.
    expectStatus(await forgot(victim), 202, 'forgot');
    const mine = newPassword();
    expectStatus(await reset(linkToken(await lastEmail(victim, 'reset_password')), mine), 200, 'reset');
    expect((await loginRaw(victim, impostorPassword)).status).toBe(401);
    expectStatus(await loginRaw(victim, mine), 200, 'owner logs in');
  });

  it('Google confirms the email: a sign-up still waiting on its link signs in with Google, and its password stops working', async () => {
    const email = uniqueEmail('lnkgoogle');
    const password = newPassword();
    expectStatus(await signup(email, password), 202, 'signup');
    await googleCallback({ email });
    const row = await sqlOne('SELECT email_verified_at, password_hash FROM account WHERE email = ?', [email]);
    expect(row.email_verified_at).not.toBeNull();
    expect((await loginRaw(email, password)).status).toBe(401);
  });
});

describe('forgot and reset', () => {
  it('resets: the list refuses first and keeps the link; then the password changes, every session ends, no session opens', async () => {
    const u = await createUser('lnkreset');
    const second = await login(u);
    expectStatus(await forgot(u.email), 202, 'forgot');
    const token = linkToken(await lastEmail(u.email, 'reset_password'));

    const common = await reset(token, 'password123');
    expect(common.status).toBe(400);
    expect(common.json).toMatchObject({ field: 'password' });
    expect(common.json.error).toMatch(/seen most often in breaches/);
    const short = await reset(token, 'short');
    expect(short.json.error).toMatch(/at least 8/);

    const next = newPassword();
    const done = expectStatus(await reset(token, next), 200, 'reset');
    expect(done.json.token).toBeUndefined();
    expect((await api.get('/api/auth/profile', { token: second })).status).toBe(401);
    expect((await loginRaw(u.email, u.password)).status).toBe(401);
    expectStatus(await loginRaw(u.email, next), 200, 'new password');
    expect((await reset(token, newPassword())).json.code).toBe('link_dead');
    expect((await lastEmail(u.email, 'password_changed')).text).toMatch(/reset from an emailed link/);
    expect(await kinds(u.id)).toEqual(expect.arrayContaining(['password.reset_requested', 'password.reset']));
    expect(await sqlOne(`SELECT details FROM security_events WHERE user_id = ? AND kind = 'password.reset'`, [u.id])).toEqual({ details: { sessions_ended: 2 } });
  });

  it('a reset ends the other reset links; an hour-old link no longer works', async () => {
    const u = await createUser('lnkresets');
    expectStatus(await forgot(u.email), 202, 'forgot 1');
    const one = linkToken(await lastEmail(u.email, 'reset_password'));
    expectStatus(await forgot(u.email), 202, 'forgot 2');
    const two = linkToken(await lastEmail(u.email, 'reset_password'));
    expect((await reset(one, newPassword())).json.code).toBe('link_dead');
    await sql(`UPDATE auth_tokens SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE user_id = ? AND purpose = 'reset_password' AND used_at IS NULL`, [u.id]);
    expect((await reset(two, newPassword())).json.code).toBe('link_dead');
  });

  it('a Google account is told it signs in with Google, and no link is made', async () => {
    const email = uniqueEmail('lnkgforgot');
    await googleCallback({ email });
    expectStatus(await forgot(email), 202, 'forgot');
    expect((await lastEmail(email, 'reset_google')).text).toMatch(/signs in with Google/);
    expect(await sql(`SELECT 1 FROM auth_tokens t JOIN account a ON a.id = t.user_id WHERE a.email = ?`, [email])).toEqual([]);
  });

  it('refuses a malformed email with 400 on its field, before any limit or lookup', async () => {
    const r = await forgot('not-an-email');
    expect(r.status).toBe(400);
    expect(r.json.field).toBe('email');
  });
});

describe('changing your password while signed in', () => {
  it('needs the current password (400 on its field, never 401), refuses the list and the same password, then ends the other sessions', async () => {
    const u = await createUser('lnkchange');
    const other = await login(u);
    const mine = await login(u);

    const wrong = await change(mine, 'Not-the-password-1', newPassword());
    expect(wrong.status).toBe(400);
    expect(wrong.json.field).toBe('current_password');
    expect((await api.get('/api/auth/profile', { token: mine })).status).toBe(200);
    expect((await change(mine, u.password, 'iloveyou')).json).toMatchObject({ field: 'new_password' });
    expect((await change(mine, u.password, u.password)).json.error).toMatch(/same as the current one/);

    const next = newPassword();
    const ok = expectStatus(await change(mine, u.password, next), 200, 'change');
    expect(ok.json.sessions_ended).toBe(2);
    expect((await api.get('/api/auth/profile', { token: ok.json.token })).status).toBe(200);
    expect((await api.get('/api/auth/profile', { token: other })).status).toBe(401);
    expect((await api.get('/api/auth/profile', { token: mine })).status).toBe(401);
    expectStatus(await loginRaw(u.email, next), 200, 'new password signs in');
    expect((await lastEmail(u.email, 'password_changed')).text).toMatch(/every other session was signed out/);
    expect(await sqlOne(`SELECT details FROM security_events WHERE user_id = ? AND kind = 'password.changed'`, [u.id])).toEqual({ details: { sessions_ended: 2 } });
  });

  it('counts wrong current passwords against the account, as failed sign-ins', async () => {
    const u = await createUser('lnkchangelimit');
    for (let i = 0; i < 20; i++) await change(u.token, 'Not-the-password-1', newPassword());
    const r = await change(u.token, u.password, newPassword());
    expect(r.status).toBe(429);
  });

  it('an account that signs in with Google has no password to change', async () => {
    const email = uniqueEmail('lnkgchange');
    const g = await googleCallback({ email });
    const token = expectStatus(await exchangeHandoff(g.cookies.auth_token.value), 200, 'google session').json.token as string;
    const r = await change(token, 'anything-at-all', newPassword());
    expect(r.status).toBe(400);
    expect(r.json.error).toMatch(/signs in with Google/);
  });

  it('needs a sign-in', async () => {
    expect((await api.post('/api/auth/password/change', { json: { current_password: 'x', new_password: 'y' } })).status).toBe(401);
  });
});

describe('sending', () => {
  it('limits emails to one recipient to 5 an hour, from any address, whether or not it has an account', async () => {
    // The account's own sign-up already used one of its five.
    for (const [email, used] of [[uniqueEmail('lnkflood'), 0], [(await createUser('lnkflood2')).email, 1]] as const) {
      for (let i = used; i < 5; i++) expect((await forgot(email)).status).toBe(202);
      expect((await forgot(email)).status).toBe(429);
      expect((await signup(email, newPassword())).status).toBe(429);
    }
  });

  it('builds links from NEXT_PUBLIC_APP_URL, never from the Host header', async () => {
    const email = uniqueEmail('lnkhost');
    await api.post('/api/auth/signup', { json: { email, password: newPassword() }, ip: freshIp(), headers: { host: 'evil.test', 'x-forwarded-host': 'evil.test' } });
    const mail = await lastEmail(email, 'verify_email');
    expect(mail.links[0].startsWith('http://localhost:3002/auth/verify?token=')).toBe(true);
    expect(mail.text + mail.html).not.toContain('evil.test');
  });

  it('sends through Resend when its key and sender are set: Bearer key, sender, recipient, a User-Agent and an idempotency key', async () => {
    const saved = { key: process.env.RESEND_API_KEY, from: process.env.MAIL_FROM };
    process.env.RESEND_API_KEY = 're_test_not_a_real_key';
    process.env.MAIL_FROM = 'LCAPIX <no-reply@lcapix.test>';
    const seen: Array<{ headers: Headers; body: any }> = [];
    mockOutbound(/^https:\/\/api\.resend\.com\/emails$/, (_url, init) => {
      seen.push({ headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ id: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794' }), { status: 200 });
    });
    try {
      const email = uniqueEmail('lnkresend');
      expectStatus(await signup(email, newPassword()), 202, 'signup');
      await settleMail();
      expect(seen).toHaveLength(1);
      expect(seen[0].headers.get('authorization')).toBe('Bearer re_test_not_a_real_key');
      expect(seen[0].headers.get('user-agent')).toBeTruthy();
      expect(seen[0].headers.get('idempotency-key')).toBeTruthy();
      expect(seen[0].body).toMatchObject({ from: 'LCAPIX <no-reply@lcapix.test>', to: [email], subject: 'Confirm your email for LCAPIX' });
      expect(seen[0].body.text).toMatch(/\/auth\/verify\?token=/);
      expect((await emailsTo(email)).length).toBe(0);
      expect(outbound.calls.some((c) => c.url === 'https://api.resend.com/emails')).toBe(true);
    } finally {
      if (saved.key === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = saved.key;
      if (saved.from === undefined) delete process.env.MAIL_FROM; else process.env.MAIL_FROM = saved.from;
    }
  });

  it('in production with no way to send, sign-up and forgot answer 503 and make nothing', async () => {
    const env = process.env as Record<string, string | undefined>;
    const saved = { node: env.NODE_ENV, dir: env.MAIL_OUTBOX_DIR };
    env.NODE_ENV = 'production';
    delete env.MAIL_OUTBOX_DIR;
    try {
      const email = uniqueEmail('lnknomail');
      const s = await signup(email, newPassword());
      expect(s.status).toBe(503);
      expect(s.json.error).toMatch(/Email is not set up/);
      expect(await sqlOne('SELECT id FROM account WHERE email = ?', [email])).toBeUndefined();
      expect((await forgot(email)).status).toBe(503);
    } finally {
      env.NODE_ENV = saved.node;
      env.MAIL_OUTBOX_DIR = saved.dir;
    }
  });
});
