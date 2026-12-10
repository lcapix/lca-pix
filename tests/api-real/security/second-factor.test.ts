/**
 * The second factor (doc 15 R6.11; SECURITY_PLAN S5, S6; S-D3), at the API, through the real routes:
 *
 *  - setting up an authenticator app: a key and QR address once, the app's first code to confirm, ten recovery codes,
 *    every other session ended;
 *  - signing in: the right password earns a 5-minute single-use ticket and no session; the ticket and a code, a
 *    recovery code or a passkey open one; a code works once; one step of drift either way, not two;
 *  - wrong answers: 10 in 15 minutes per account and it waits; 100 in a row turn the app off;
 *  - passkeys: added from navigator.credentials.create()'s answer (a software authenticator here), used at the second
 *    step, refused when tampered, someone else's, or replayed;
 *  - the company rule: owners, admins and accountants set one up before the books open; the owner turns it off with
 *    the password again;
 *  - S-D3's 15 characters for a password that is all that guards the account;
 *  - Google sign-in: the same second step, handed over in its own cookie.
 */
import { describe, expect, it } from 'vitest';
import jwt from 'jsonwebtoken';
import { hashSessionId } from '@/lib/auth/sessions';
import { base32Decode, hotp, stepAt } from '@/lib/auth/totp';
import { api, expectStatus } from '../support/api';
import { sql, sqlOne } from '../support/db';
import { call, freshIp, setCookies } from '../support/http';
import { loadHandler } from '../support/routes';
import { emailsTo } from '../support/mail';
import { googleCallback } from '../support/google';
import { inviteAndAccept } from '../support/orgs';
import { SoftAuthenticator } from '../../support/soft-authenticator';
import {
  addApp,
  addPasskey,
  createUser,
  login,
  nextCode,
  passwordSignIn,
  secondStepBody,
  uniqueEmail,
  type TestUser,
} from '../support/users';

const ORIGIN = new URL(process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3002').origin;
const w = async (token: string) => call(await loadHandler('/api/w/[[...path]]', 'GET'), 'GET', '/api/w', { token });
const first = (u: TestUser) => api.post('/api/auth/login', { json: { email: u.email, password: u.password }, ip: freshIp() });
const step = (json: unknown) => api.post('/api/auth/second-step', { json, ip: freshIp() });
const codeAt = (u: TestUser, s: number) => hotp(base32Decode(u.app!.key), s);
const status = async (u: TestUser) => expectStatus(await api.get('/api/auth/second-factor', { token: u.token }), 200, 'status').json;
const kinds = async (userId: number) => (await sql<{ kind: string }>(`SELECT kind FROM security_events WHERE user_id = ? ORDER BY event_id`, [userId])).map((r) => r.kind);
const events = async (u: TestUser) => expectStatus(await api.get('/api/auth/security-events', { token: u.token }), 200, 'log').json.events as any[];

describe('setting up an authenticator app', () => {
  it('shows the key once, confirms on the first code, gives ten recovery codes and ends the other sessions', async () => {
    const u = await createUser('sfapp', { secondFactor: false });
    const elsewhere = await login(u);
    const here = await login(u);
    u.token = here;
    const started = expectStatus(await api.post('/api/auth/second-factor/app', { token: here }), 200, 'start').json;
    expect(started.key).toMatch(/^([A-Z2-7]{4} )+[A-Z2-7]{1,4}$/);
    expect(started.uri).toBe(`otpauth://totp/LCAPIX:${encodeURIComponent(u.email)}?secret=${started.key.replace(/ /g, '')}&issuer=LCAPIX`);
    // Not yet a factor: sign-in still asks for the password only, and the status shows none.
    expect((await status(u)).factors).toEqual([]);
    const wrong = await api.post('/api/auth/second-factor/app/confirm', { token: here, json: { code: '000000' } });
    expect([wrong.status, wrong.json.field]).toEqual([400, 'code']);
    const key = started.key.replace(/ /g, '');
    const s = stepAt();
    const done = expectStatus(
      await api.post('/api/auth/second-factor/app/confirm', { token: here, json: { code: hotp(base32Decode(key), s) } }),
      200,
      'confirm',
    ).json;
    u.app = { key, lastStep: s };
    expect(done.recovery_codes).toHaveLength(10);
    for (const c of done.recovery_codes) expect(c).toMatch(/^[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}$/);
    expect(new Set(done.recovery_codes).size).toBe(10);
    expect(done.sessions_ended).toBeGreaterThanOrEqual(1);
    // The other session began before the app: it ended. This one goes on.
    expect((await api.get('/api/auth/me', { token: elsewhere })).status).toBe(401);
    expect((await api.get('/api/auth/me', { token: here })).status).toBe(200);
    const st = await status(u);
    expect(st).toMatchObject({ has: true, recovery_left: 10, signs_in_with: 'password', password_minimum: 8 });
    expect(st.factors.map((f: any) => [f.kind, f.label, f.disabled])).toEqual([['app', 'Authenticator app', false]]);
    // Nothing secret comes back: no key, no sealed secret.
    expect(JSON.stringify(st)).not.toContain(key);
    expect(JSON.stringify(st)).not.toMatch(/app_secret|public_key/);
    // Stored sealed, never as the key itself.
    const row = await sqlOne<{ app_secret: string }>(`SELECT app_secret FROM user_factors WHERE user_id = ? AND kind = 'app'`, [u.id]);
    expect(row!.app_secret).not.toContain(key);
    expect((await events(u)).map((e) => e.kind)).toEqual(expect.arrayContaining(['factor.added', 'recovery_codes.made']));
    expect((await emailsTo(u.email)).map((m) => m.subject)).toContain('An authenticator app was added to your LCAPIX account');
  });

  it('a sign-in older than 10 minutes asks for the password before setting one up', async () => {
    const u = await createUser('sfold', { secondFactor: false });
    const sid = (jwt.decode(u.token) as any).sid as string;
    await sql(`UPDATE auth_sessions SET created_at = now() - interval '11 minutes' WHERE token_hash = ?`, [hashSessionId(sid)]);
    const asked = await api.post('/api/auth/second-factor/app', { token: u.token });
    expect([asked.status, asked.json.code]).toEqual([400, 'password_needed']);
    const wrong = await api.post('/api/auth/second-factor/app', { token: u.token, json: { password: 'not-the-password-9' } });
    expect([wrong.status, wrong.json.code]).toEqual([403, 'password_wrong']);
    expectStatus(await api.post('/api/auth/second-factor/app', { token: u.token, json: { password: u.password } }), 200, 'with password');
  });
});

describe('signing in with a second factor', () => {
  it('the password earns a ticket and no session; the ticket and a code open one, with its cookie', async () => {
    const u = await createUser('sfsign');
    const sessionsBefore = (await sqlOne<{ n: number }>(`SELECT count(*)::int AS n FROM auth_sessions WHERE user_id = ?`, [u.id]))!.n;
    const a = await first(u);
    expect(a.status).toBe(200);
    expect(a.json).toMatchObject({ second_step: true, methods: ['app', 'passkey', 'recovery'] });
    expect(a.json.token).toBeUndefined();
    expect(setCookies(a.headers).lcapix_session).toBeUndefined();
    expect(a.json.passkey).toMatchObject({ rpId: new URL(ORIGIN).hostname, timeout: 120000 });
    expect((await sqlOne<{ n: number }>(`SELECT count(*)::int AS n FROM auth_sessions WHERE user_id = ?`, [u.id]))!.n).toBe(sessionsBefore);
    // The ticket is not a session token.
    expect((await api.get('/api/auth/me', { token: a.json.ticket })).status).toBe(401);
    const b = expectStatus(await step({ ticket: a.json.ticket, code: await nextCode(u) }), 200, 'second step');
    expect(b.json.user).toMatchObject({ id: u.id, email: u.email });
    expect(setCookies(b.headers).lcapix_session.value).toBe(b.json.token);
    expect((await api.get('/api/auth/me', { token: b.json.token })).status).toBe(200);
    // One ticket, one session.
    const again = await step({ ticket: a.json.ticket, code: await nextCode(u) });
    expect([again.status, again.json.code]).toEqual([400, 'ticket_dead']);
    const log = await events(u);
    expect(log.find((e) => e.kind === 'sign_in')?.details).toMatchObject({ method: 'password', second: 'app' });
  });

  it('a code works once; the next step is accepted, two steps out is not; a wrong code leaves the ticket alive', async () => {
    const u = await createUser('sfcode');
    const s = stepAt();
    const a = await first(u);
    const used = u.app!.lastStep;
    // Its own step again (used when the app was set up, or by an earlier sign-in): refused.
    const replay = await step({ ticket: a.json.ticket, code: codeAt(u, used) });
    expect([replay.status, replay.json.field]).toEqual([401, 'code']);
    const far = await step({ ticket: a.json.ticket, code: codeAt(u, s + 2) });
    expect(far.status).toBe(401);
    const wrongShape = await step({ ticket: a.json.ticket, code: '12345' });
    expect(wrongShape.status).toBe(401);
    // The ticket survived the wrong answers; the next step's code (one step of drift) opens the session.
    const next = Math.max(s, used) + 1;
    const ok = expectStatus(await step({ ticket: a.json.ticket, code: codeAt(u, next).replace(/^(\d{3})/, '$1 ') }), 200, 'drift +1, typed with a space');
    u.app!.lastStep = next;
    expect(ok.json.token).toBeTruthy();
    // That code, again, on a new ticket: refused (replay).
    const b = await first(u);
    expect((await step({ ticket: b.json.ticket, code: codeAt(u, next) })).status).toBe(401);
    const failed = (await events(u)).filter((e) => e.kind === 'sign_in.failed');
    expect(failed.length).toBeGreaterThanOrEqual(4);
    expect(failed[0].details).toMatchObject({ method: 'password', reason: 'wrong_code', second: 'app' });
  });

  it('a ticket lasts 5 minutes', async () => {
    const u = await createUser('sfexp');
    const a = await first(u);
    await sql(
      `UPDATE auth_tokens SET created_at = now() - interval '6 minutes', expires_at = now() - interval '1 minute' WHERE user_id = ? AND purpose = 'step_password'`,
      [u.id],
    );
    const late = await step({ ticket: a.json.ticket, code: await nextCode(u) });
    expect([late.status, late.json.code]).toEqual([400, 'ticket_dead']);
    expect((await step({ ticket: 'not-a-ticket', code: '123456' })).json.code).toBe('ticket_dead');
  });

  it('10 wrong answers in 15 minutes and the account waits, even for the right code; another account does not', async () => {
    const u = await createUser('sfrate');
    const other = await createUser('sfrate2');
    const a = await first(u);
    for (let i = 0; i < 10; i++) expect((await step({ ticket: a.json.ticket, code: '000000' })).status).toBe(401);
    const right = await step({ ticket: a.json.ticket, code: await nextCode(u) });
    expect(right.status).toBe(429);
    expect(right.headers.get('retry-after')).toBeTruthy();
    expectStatus(await passwordSignIn(other.email, other.password), 200, 'another account');
  });

  it('100 wrong codes in a row turn the app off; a passkey and the recovery codes still work; a right answer resets the run', async () => {
    const u = await createUser('sflock');
    await sql(`UPDATE user_factors SET failed_attempts = 98 WHERE user_id = ? AND kind = 'app'`, [u.id]);
    const a = await first(u);
    expect((await step({ ticket: a.json.ticket, code: '000000' })).status).toBe(401);
    // The 99th: then the right answer resets the run.
    expect((await sqlOne<{ n: number }>(`SELECT failed_attempts AS n FROM user_factors WHERE user_id = ? AND kind = 'app'`, [u.id]))!.n).toBe(99);
    expectStatus(await step({ ticket: a.json.ticket, code: await nextCode(u) }), 200, 'right code');
    expect((await sqlOne<{ n: number }>(`SELECT failed_attempts AS n FROM user_factors WHERE user_id = ? AND kind = 'app'`, [u.id]))!.n).toBe(0);

    await sql(`UPDATE user_factors SET failed_attempts = 99 WHERE user_id = ? AND kind = 'app'`, [u.id]);
    const b = await first(u);
    expect((await step({ ticket: b.json.ticket, code: '000000' })).status).toBe(401);
    const app = await sqlOne<{ disabled_at: Date | null }>(`SELECT disabled_at FROM user_factors WHERE user_id = ? AND kind = 'app'`, [u.id]);
    expect(app!.disabled_at).not.toBeNull();
    // Turned off: the right code no longer works, and sign-in no longer offers the app.
    expect((await step({ ticket: b.json.ticket, code: await nextCode(u) })).status).toBe(401);
    const c = await first(u);
    expect(c.json.methods).toEqual(['passkey', 'recovery']);
    expectStatus(await step(await secondStepBody({ ...u, app: undefined }, c.json)), 200, 'passkey');
    const d = await first(u);
    const recovery = u.recoveryCodes!.pop()!;
    const byCode = expectStatus(await step({ ticket: d.json.ticket, recovery_code: recovery }), 200, 'recovery code');
    u.token = byCode.json.token;
    expect((await status(u)).factors.find((f: any) => f.kind === 'app').disabled).toBe(true);
    const log = (await events(u)).map((e) => e.kind);
    expect(log).toEqual(expect.arrayContaining(['factor.disabled', 'recovery_code.used']));
    expect((await emailsTo(u.email)).map((m) => m.subject)).toContain('Your LCAPIX authenticator app was turned off');
  });
});

describe('recovery codes', () => {
  it('each works once, typed loosely; new ones need the password and end the old ones', async () => {
    const u = await createUser('sfrec');
    const [c1, c2] = u.recoveryCodes!;
    const a = await first(u);
    const used = expectStatus(await step({ ticket: a.json.ticket, recovery_code: c1.toLowerCase().replace(/-/g, ' ') }), 200, 'loose');
    u.token = used.json.token;
    expect((await status(u)).recovery_left).toBe(9);
    const b = await first(u);
    const twice = await step({ ticket: b.json.ticket, recovery_code: c1 });
    expect([twice.status, twice.json.field]).toEqual([401, 'recovery_code']);
    // New codes: the password again; then c2 stops working.
    expect((await api.post('/api/auth/second-factor/recovery-codes', { token: u.token })).json.code).toBe('password_needed');
    const fresh = expectStatus(await api.post('/api/auth/second-factor/recovery-codes', { token: u.token, json: { password: u.password } }), 200, 'new').json;
    expect(fresh.recovery_codes).toHaveLength(10);
    expect(fresh.recovery_codes).not.toContain(c2);
    const c = await first(u);
    expect((await step({ ticket: c.json.ticket, recovery_code: c2 })).status).toBe(401);
    expectStatus(await step({ ticket: c.json.ticket, recovery_code: fresh.recovery_codes[0] }), 200, 'a new one');
    // Only the hashes are kept.
    const rows = await sql<{ code_hash: string }>(`SELECT code_hash FROM recovery_codes WHERE user_id = ?`, [u.id]);
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.code_hash))).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(fresh.recovery_codes[1].replace(/-/g, ''));
  });

  it('an account with no second factor has no recovery codes to make', async () => {
    const u = await createUser('sfnorec', { secondFactor: false });
    expect((await api.post('/api/auth/second-factor/recovery-codes', { token: u.token, json: { password: u.password } })).status).toBe(409);
  });
});

describe('passkeys', () => {
  it('added from the browser answer, listed, used at the second step; tampered, foreign or replayed answers fail', async () => {
    const u = await createUser('sfpk');
    const other = await createUser('sfpk2');
    const second = await addPasskey(u, 'Second laptop');
    const st = await status(u);
    expect(st.factors.map((f: any) => f.label)).toEqual(['Authenticator app', 'Test passkey', 'Second laptop']);
    const a = await first(u);
    expect(a.json.passkey.allowCredentials.map((c: any) => c.id)).toEqual(expect.arrayContaining([u.passkey!.id, second.id]));
    const at = { challenge: a.json.passkey.challenge, origin: ORIGIN, rpId: a.json.passkey.rpId };
    expect((await step({ ticket: a.json.ticket, passkey: second.get({ ...at, tamper: { signature: true } }) })).status).toBe(401);
    expect((await step({ ticket: a.json.ticket, passkey: second.get({ ...at, tamper: { noUserPresence: true } }) })).status).toBe(401);
    expect((await step({ ticket: a.json.ticket, passkey: second.get({ ...at, origin: 'https://evil.example' }) })).status).toBe(401);
    // Another person's passkey, signing this ticket's challenge: not one of this account's.
    expect((await step({ ticket: a.json.ticket, passkey: other.passkey!.get(at) })).status).toBe(401);
    const answer = second.get(at);
    expectStatus(await step({ ticket: a.json.ticket, passkey: answer }), 200, 'passkey');
    // The same answer for a new sign-in: its challenge was the old ticket's.
    const b = await first(u);
    expect((await step({ ticket: b.json.ticket, passkey: answer })).status).toBe(401);
    expect((await events(u)).find((e) => e.kind === 'sign_in')?.details).toMatchObject({ second: 'passkey' });
  });

  it('a passkey answer for another site, a stale challenge, or a second copy is refused at adding', async () => {
    const u = await createUser('sfpkadd');
    const options = expectStatus(await api.post('/api/auth/second-factor/passkey/options', { token: u.token }), 200, 'options').json;
    expect(options).toMatchObject({ rp: { id: new URL(ORIGIN).hostname, name: 'LCAPIX' }, attestation: 'none' });
    expect(options.user.name).toBe(u.email);
    expect(options.user.id).not.toContain(String(u.id));
    expect(options.excludeCredentials.map((c: any) => c.id)).toEqual([u.passkey!.id]);
    const key = new SoftAuthenticator('EdDSA');
    const evil = await api.post('/api/auth/second-factor/passkey', {
      token: u.token,
      json: { label: 'Phished', credential: key.create({ challenge: options.challenge, origin: 'https://evil.example', rpId: options.rp.id }) },
    });
    expect([evil.status, evil.json.field]).toEqual([400, 'passkey']);
    const made = await api.post('/api/auth/second-factor/passkey', {
      token: u.token,
      json: { label: 'Ed key', credential: key.create({ challenge: options.challenge, origin: ORIGIN, rpId: options.rp.id }) },
    });
    expect(made.status).toBe(200);
    // That challenge is used up.
    const stale = await api.post('/api/auth/second-factor/passkey', {
      token: u.token,
      json: { label: 'Again', credential: new SoftAuthenticator().create({ challenge: options.challenge, origin: ORIGIN, rpId: options.rp.id }) },
    });
    expect(stale.status).toBe(400);
    const blank = await api.post('/api/auth/second-factor/passkey', { token: u.token, json: { label: ' ', credential: {} } });
    expect([blank.status, blank.json.field]).toEqual([400, 'label']);
    // Its public key only: nothing private reaches the server.
    const row = await sqlOne<{ alg: number; public_key: Buffer }>(`SELECT alg, public_key FROM user_factors WHERE user_id = ? AND label = 'Ed key'`, [u.id]);
    expect(row!.alg).toBe(-8);
  });

  it('removing: the password again; never the last one while the company asks for one; the last one takes the codes', async () => {
    const u = await createUser('sfrm');
    const ids = (await status(u)).factors.map((f: any) => f.id);
    expect((await api.delete(`/api/auth/second-factor/${ids[1]}`, { token: u.token, params: { factorId: String(ids[1]) } })).json.code).toBe('password_needed');
    expectStatus(
      await api.delete(`/api/auth/second-factor/${ids[1]}`, { token: u.token, params: { factorId: String(ids[1]) }, json: { password: u.password } }),
      200,
      'remove passkey',
    );
    const last = await api.delete(`/api/auth/second-factor/${ids[0]}`, { token: u.token, params: { factorId: String(ids[0]) }, json: { password: u.password } });
    expect([last.status, last.json.code]).toEqual([409, 'last_required']);
    expect((await api.delete('/api/auth/second-factor/999999999', { token: u.token, params: { factorId: '999999999' }, json: { password: u.password } })).status).toBe(404);
    // Someone else's factor is not found.
    const other = await createUser('sfrm2');
    const theirs = (await status(other)).factors[0].id;
    expect((await api.delete(`/api/auth/second-factor/${theirs}`, { token: u.token, params: { factorId: String(theirs) }, json: { password: u.password } })).status).toBe(404);
    // With the company's rule off, the last one goes, and the recovery codes with it.
    expectStatus(await api.put('/api/orgs/current/second-factor', { token: u.token, json: { required: false, password: u.password } }), 200, 'rule off');
    expectStatus(
      await api.delete(`/api/auth/second-factor/${ids[0]}`, { token: u.token, params: { factorId: String(ids[0]) }, json: { password: u.password } }),
      200,
      'remove last',
    );
    expect(await status(u)).toMatchObject({ has: false, factors: [], recovery_left: 0 });
    const a = await first(u);
    expect(a.json.token).toBeTruthy();
    expect((await events(u)).map((e) => e.kind)).toEqual(expect.arrayContaining(['factor.removed', 'org.factor_rule']));
  });
});

describe("the company's rule", () => {
  it('owners, admins and accountants set one up before the books or the company settings open; a member is not asked', async () => {
    const owner = await createUser('sfruleown');
    const accountant = await createUser('sfruleacc', { secondFactor: false });
    const member = await createUser('sfrulemem', { secondFactor: false });
    await inviteAndAccept(owner, accountant, 'accountant');
    await inviteAndAccept(owner, member, 'member');
    expect((await w(owner.token)).status).toBe(200);
    const refused = await w(accountant.token);
    expect([refused.status, refused.json.code]).toEqual([403, 'second_factor_needed']);
    const books = await api.get('/api/books/entries', { token: accountant.token });
    expect([books.status, books.json.code]).toEqual([403, 'second_factor_needed']);
    // A member: the books are not theirs anyway; nothing asks them for a factor.
    const asMember = await w(member.token);
    expect(asMember.json.code).not.toBe('second_factor_needed');
    expect((await api.get('/api/auth/second-factor', { token: member.token })).json.company).toMatchObject({ role: 'member', rule: true, asks_you: false });
    expect((await api.get('/api/auth/second-factor', { token: accountant.token })).json.company).toMatchObject({ role: 'accountant', asks_you: true });
    // Setting one up opens the books.
    await addApp(accountant);
    expect((await w(accountant.token)).status).toBe(200);
  });

  it('every company starts with it on; only the owner changes it; off needs the password, on does not', async () => {
    const owner = await createUser('sfset');
    const admin = await createUser('sfsetadm');
    await inviteAndAccept(owner, admin, 'admin');
    expect((await api.get('/api/orgs/current/second-factor', { token: admin.token })).json).toEqual({ required: true });
    expect((await api.put('/api/orgs/current/second-factor', { token: admin.token, json: { required: false, password: admin.password } })).status).toBe(403);
    expect((await api.put('/api/orgs/current/second-factor', { token: owner.token, json: { required: false } })).json.code).toBe('password_needed');
    expect((await api.put('/api/orgs/current/second-factor', { token: owner.token, json: { required: 'no' } })).status).toBe(400);
    expectStatus(await api.put('/api/orgs/current/second-factor', { token: owner.token, json: { required: false, password: owner.password } }), 200, 'off');
    expect((await api.get('/api/orgs/current/second-factor', { token: owner.token })).json).toEqual({ required: false });
    expect((await w(owner.token)).status).toBe(200); // the owner opens the books, so an accountant may work in them
    const plain = await createUser('sfsetacc', { secondFactor: false });
    await inviteAndAccept(owner, plain, 'accountant');
    const open = await w(plain.token);
    expect([open.status, open.json.code ?? open.json.error]).toEqual([200, undefined]);
    expectStatus(await api.put('/api/orgs/current/second-factor', { token: owner.token, json: { required: true } }), 200, 'on');
    expect((await w(plain.token)).json.code).toBe('second_factor_needed');
  });

  it('an owner without one cannot turn the rule off: the rule guards itself', async () => {
    const owner = await createUser('sfself', { secondFactor: false });
    const res = await api.put('/api/orgs/current/second-factor', { token: owner.token, json: { required: false, password: owner.password } });
    expect([res.status, res.json.code]).toEqual([403, 'second_factor_needed']);
  });
});

describe('S-D3: 15 characters for a password that guards the account alone', () => {
  it('with no second factor and no company asking, a new password needs 15; with one, 8', async () => {
    const u = await createUser('sflen');
    expectStatus(await api.put('/api/orgs/current/second-factor', { token: u.token, json: { required: false, password: u.password } }), 200, 'rule off');
    for (const f of (await status(u)).factors) {
      expectStatus(await api.delete(`/api/auth/second-factor/${f.id}`, { token: u.token, params: { factorId: String(f.id) }, json: { password: u.password } }), 200, 'remove');
    }
    expect((await status(u)).password_minimum).toBe(15);
    const short = await api.post('/api/auth/password/change', { token: u.token, json: { current_password: u.password, new_password: 'Twelve-char7' } });
    expect([short.status, short.json.field]).toEqual([400, 'new_password']);
    expect(short.json.error).toMatch(/at least 15 characters/);
    const long = 'Fifteen-chars-77';
    const ok = expectStatus(await api.post('/api/auth/password/change', { token: u.token, json: { current_password: u.password, new_password: long } }), 200, 'long');
    u.password = long;
    u.token = ok.json.token;
    // Turning the rule back on asks for a factor again, and 8 is enough once more.
    expectStatus(await api.put('/api/orgs/current/second-factor', { token: u.token, json: { required: true } }), 200, 'rule on');
    expect((await status(u)).password_minimum).toBe(8);
  });
});

describe('Google sign-in with a second factor', () => {
  it('hands over a ticket in its own cookie, never a session; the callback answers the second step', async () => {
    const email = uniqueEmail('sfgoogle');
    const made = await googleCallback({ email, name: 'Gwen Google' });
    const firstSession = expectStatus(await api.post('/api/auth/google/session', { cookies: { auth_token: made.cookies.auth_token.value } }), 200, 'hand-off');
    const g = { label: 'sfgoogle', email, token: firstSession.json.token } as TestUser;
    await addPasskey(g);
    const back = await googleCallback({ email, name: 'Gwen Google' });
    expect(back.cookies.auth_token).toBeUndefined();
    const ticketCookie = back.cookies.auth_step;
    expect(ticketCookie.attrs).toContain('httponly');
    const asked = expectStatus(await api.post('/api/auth/google/session', { cookies: { auth_step: ticketCookie.value } }), 200, 'asks');
    expect(asked.json).toMatchObject({ second_step: true, methods: ['passkey', 'recovery'] });
    expect(asked.json.token).toBeUndefined();
    expect(setCookies(asked.headers).auth_step.value).toBe('');
    const done = expectStatus(await step(await secondStepBody(g, asked.json)), 200, 'passkey');
    expect(setCookies(done.headers).lcapix_session.value).toBe(done.json.token);
    g.token = done.json.token;
    expect((await events(g)).find((e) => e.kind === 'sign_in')?.details).toMatchObject({ method: 'google', second: 'passkey' });
  });

  it('a password account with a second factor: Google alone changes nothing; the switch comes with the second step', async () => {
    const u = await createUser('sfgswitch');
    const earlier = u.token;
    const back = await googleCallback({ email: u.email, name: 'Real Owner' });
    expect(back.cookies.auth_token).toBeUndefined();
    // Google's yes without the second step: the password, the earlier session and the log are as they were.
    expect((await api.get('/api/auth/me', { token: earlier })).status).toBe(200);
    expect(await kinds(u.id)).not.toContain('sign_in.method_changed');
    const asked = expectStatus(await api.post('/api/auth/google/session', { cookies: { auth_step: back.cookies.auth_step.value } }), 200, 'asks');
    const done = expectStatus(await step(await secondStepBody(u, asked.json)), 200, 'second step');
    // With both steps: the log says so in order, the password and the earlier session end, and the factors stay.
    expect((await kinds(u.id)).slice(-2)).toEqual(['sign_in.method_changed', 'sign_in']);
    expect((await api.get('/api/auth/me', { token: earlier })).status).toBe(401);
    expect((await api.post('/api/auth/login', { json: { email: u.email, password: u.password }, ip: freshIp() })).status).toBe(401);
    expect((await api.get('/api/auth/me', { token: done.json.token })).status).toBe(200);
    expect((await sqlOne(`SELECT count(*)::int AS n FROM user_factors WHERE user_id = ?`, [u.id])).n).toBe(2);
  });
});
