/**
 * The security log (doc 15 R6.4; SECURITY_PLAN S8) through the real routes: each event written once by its route,
 * read back through GET /api/auth/security-events, which shows a person their own and nobody else's.
 *  - sign-up, sign-in, a failed sign-in, sign-out (password); sign-up, sign-in and the switch to Google (Google);
 *  - a failed sign-in for an email with no account names no account and keeps no email;
 *  - signing out everywhere else: one line with the count; a second sign-out of a session writes nothing;
 *  - an account switched off: its sessions end once, in its log;
 *  - people added, given a new role and removed: in both people's logs, each from their side;
 *  - a limit's first refusal in its window, once (sign-in, sign-up, Google, and the per-person default);
 *  - 20 failed sign-ins on one account within 10 minutes: reported to monitoring once.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { middleware } from '@/middleware';
import { setErrorSink } from '@/lib/observability/report';
import { api, expectStatus } from '../support/api';
import { freshIp } from '../support/http';
import { sql, sqlOne } from '../support/db';
import { googleCallback } from '../support/google';
import { createUser, deactivate, newPassword, uniqueEmail, type TestUser } from '../support/users';
import { inviteAndAccept } from '../support/orgs';

const log = async (u: { token: string }) => expectStatus(await api.get('/api/auth/security-events', { token: u.token }), 200, 'security log').json.events as any[];
const kindsOf = async (userId: number) =>
  (await sql<{ kind: string }>(`SELECT kind FROM security_events WHERE user_id = ? ORDER BY event_id`, [userId])).map((r) => r.kind);
const login = (email: string, password: string, ip = freshIp()) => api.post('/api/auth/login', { json: { email, password }, ip });

afterEach(() => setErrorSink(null));

// These lines are a password-only sign-in's (R6.4). The fixture's accounts have a second factor since R6.11, which adds
// its own lines (factor.added, recovery_codes.made, the second step): tests/api-real/security/second-factor.test.ts.
const PASSWORD_ONLY = { secondFactor: false } as const;

describe('the security log: signing in and out', () => {
  it('sign-up, a failed sign-in, a sign-in and a sign-out each go in the person\'s own log once, with where from, and never the password', async () => {
    const ip = freshIp();
    const u = await createUser('seclog', PASSWORD_ONLY);
    expect((await login(u.email, 'Wrong-password-1', ip)).status).toBe(401);
    const signedIn = expectStatus(await login(u.email, u.password, ip), 200, 'login');
    expect((await api.post('/api/auth/logout', { token: signedIn.json.token })).status).toBe(200);

    // createUser signs up and opens the emailed link (R6.5): email.verified, and that link's own sign-in.
    expect(await kindsOf(u.id)).toEqual(['sign_up', 'email.verified', 'sign_in', 'sign_in.failed', 'sign_in', 'sign_out']);
    const events = await log(u);
    expect(events.map((e) => e.kind)).toEqual(['sign_out', 'sign_in', 'sign_in.failed', 'sign_in', 'email.verified', 'sign_up']);
    expect(events.find((e) => e.kind === 'sign_in.failed').details).toEqual({ method: 'password', reason: 'wrong_password' });
    expect(events.find((e) => e.kind === 'sign_in').details).toEqual({ method: 'password' });
    expect(events.find((e) => e.kind === 'sign_in').address).toBe(ip);
    const all = JSON.stringify(await sql(`SELECT * FROM security_events WHERE user_id = ?`, [u.id]));
    expect(all).not.toContain(u.password);
    expect(all).not.toContain('Wrong-password-1');
  });

  it('a failed sign-in for an email with no account names no account and keeps no email', async () => {
    const ip = freshIp();
    const nobody = uniqueEmail('secnobody');
    expect((await login(nobody, 'Wrong-password-1', ip)).status).toBe(401);
    const rows = await sql(`SELECT user_id, subject_user_id, details FROM security_events WHERE address = ? AND kind = 'sign_in.failed'`, [ip]);
    expect(rows).toEqual([{ user_id: null, subject_user_id: null, details: { method: 'password', reason: 'no_account' } }]);
    expect(JSON.stringify(await sql(`SELECT * FROM security_events WHERE address = ?`, [ip]))).not.toContain(nobody.split('@')[0]);
  });

  it('a right password on a switched-off account is a failed sign-in of class "inactive"', async () => {
    const u = await createUser('secinactive');
    await deactivate(u);
    expect((await login(u.email, u.password)).status).toBe(403);
    expect(await sqlOne(`SELECT details FROM security_events WHERE user_id = ? AND kind = 'sign_in.failed'`, [u.id])).toEqual({ details: { method: 'password', reason: 'inactive' } });
  });

  it('signing out everywhere else is one line with the count; signing out a session already ended writes nothing', async () => {
    const u = await createUser('secothers', PASSWORD_ONLY);
    const second = expectStatus(await login(u.email, u.password), 200, 'login 2').json.token;
    expectStatus(await login(u.email, u.password), 200, 'login 3');
    expect((await api.post('/api/auth/logout', { token: u.token, json: { scope: 'others' } })).status).toBe(200);
    expect(await sqlOne(`SELECT details FROM security_events WHERE user_id = ? AND kind = 'sessions.ended'`, [u.id])).toEqual({ details: { reason: 'others', sessions: 2 } });
    // The second session was ended above; signing it out again ends nothing and records nothing.
    expect((await api.post('/api/auth/logout', { token: second })).status).toBe(200);
    expect((await api.post('/api/auth/logout', { token: u.token })).status).toBe(200);
    expect((await api.post('/api/auth/logout', { token: u.token })).status).toBe(200);
    expect((await kindsOf(u.id)).filter((k) => k === 'sign_out')).toEqual(['sign_out']);
  });

  it('an account switched off: the first request after ends its sessions, once, in its log', async () => {
    const u = await createUser('secoff', PASSWORD_ONLY);
    expectStatus(await login(u.email, u.password), 200, 'second session');
    await deactivate(u);
    expect((await api.get('/api/auth/me', { token: u.token })).status).toBe(401);
    expect((await api.get('/api/auth/me', { token: u.token })).status).toBe(401);
    expect(await sql(`SELECT details FROM security_events WHERE user_id = ? AND kind = 'sessions.ended'`, [u.id])).toEqual([
      { details: { reason: 'account-disabled', sessions: 2 } },
    ]);
  });
});

describe('the security log: Google', () => {
  it('a new account by Google: sign-up and sign-in, by Google', async () => {
    const email = uniqueEmail('secgnew');
    await googleCallback({ email, name: 'Google New' });
    const id = Number((await sqlOne(`SELECT id FROM account WHERE email = ?`, [email])).id);
    expect(await sql(`SELECT kind, details FROM security_events WHERE user_id = ? ORDER BY event_id`, [id])).toEqual([
      { kind: 'sign_up', details: { method: 'google' } },
      { kind: 'sign_in', details: { method: 'google' } },
    ]);
  });

  it('a password account taken over by Google: the switch is in its log, then the sign-in', async () => {
    const u = await createUser('secgswitch', PASSWORD_ONLY);
    await googleCallback({ email: u.email, name: 'Real Owner' });
    expect((await kindsOf(u.id)).slice(-2)).toEqual(['sign_in.method_changed', 'sign_in']);
    expect(await sqlOne(`SELECT details FROM security_events WHERE user_id = ? AND kind = 'sign_in.method_changed'`, [u.id])).toEqual({ details: { from: 'password', to: 'google' } });
  });

  it('a switched-off account refused at Google is a failed sign-in by Google', async () => {
    const u = await createUser('secgoff');
    await deactivate(u);
    await googleCallback({ email: u.email });
    expect(await sqlOne(`SELECT details FROM security_events WHERE user_id = ? AND kind = 'sign_in.failed'`, [u.id])).toEqual({ details: { method: 'google', reason: 'inactive' } });
  });
});

describe('the security log: who belongs to an organisation', () => {
  it('invited, joined, a new role, removed: in both people\'s logs, each from their own side, and in nobody else\'s', async () => {
    const owner = await createUser('secowner', { fullName: 'Owner Person', company: 'Security Log Plant' });
    const joiner = await createUser('secjoiner', { fullName: 'Joiner Person' });
    const stranger = await createUser('secstranger');
    const org = expectStatus(await api.get('/api/orgs', { token: owner.token }), 200, 'orgs').json.current;
    await inviteAndAccept(owner, joiner, 'accountant'); // R6.6
    expectStatus(await api.patch(`/api/orgs/members/${joiner.id}`, { token: owner.token, json: { org_role: 'member' } }), 200, 'role');
    expectStatus(await api.delete(`/api/orgs/members/${joiner.id}`, { token: owner.token }), 200, 'remove');

    const people = (e: { kind: string }) => e.kind.startsWith('member.') || e.kind.startsWith('invitation.');
    const mine = (await log(owner)).filter(people);
    expect(mine.map((e) => [e.kind, e.about_you, e.other_person, e.organisation])).toEqual([
      ['member.removed', false, 'Joiner Person', org.org_name],
      ['member.role_changed', false, 'Joiner Person', org.org_name],
      ['invitation.accepted', true, 'Joiner Person', org.org_name],
      ['member.invited', false, null, org.org_name],
    ]);
    // The inviter's own line names the address they typed, never whether it has an account.
    expect(mine[3].details).toEqual({ org_id: org.org_id, role: 'accountant', email: joiner.email });
    const theirs = (await log(joiner)).filter(people);
    expect(theirs.map((e) => [e.kind, e.about_you, e.other_person, e.organisation])).toEqual([
      ['member.removed', true, 'Owner Person', org.org_name],
      ['member.role_changed', true, 'Owner Person', org.org_name],
      ['invitation.accepted', false, 'Owner Person', org.org_name],
    ]);
    expect(theirs[1].details).toEqual({ org_id: org.org_id, from: 'accountant', to: 'member' });
    expect((await log(stranger)).filter(people)).toEqual([]);
  });

  it('the log is only ever your own: another person\'s sign-ins never show', async () => {
    const a = await createUser('secmineA', PASSWORD_ONLY);
    const b = await createUser('secmineB', PASSWORD_ONLY);
    expect((await login(b.email, 'Wrong-password-1')).status).toBe(401);
    const seen = await log(a);
    expect(seen.every((e) => !JSON.stringify(e).includes(b.email))).toBe(true);
    expect(seen.map((e) => e.kind)).toEqual(['sign_in', 'email.verified', 'sign_up']);
    expect((await api.get('/api/auth/security-events')).status).toBe(401);
  });
});

describe('the security log: limits and bursts', () => {
  it('a limit\'s first refusal in its window goes in once, however many it refuses (sign-in, sign-up)', async () => {
    const ip = freshIp();
    const u = await createUser('seclimit');
    for (let i = 0; i < 8; i++) await login(u.email, 'Wrong-password-1', ip);
    expect(await sql(`SELECT user_id, details FROM security_events WHERE address = ? AND kind = 'rate_limit.hit'`, [ip])).toEqual([
      { user_id: null, details: { policy: 'login' } },
    ]);
    const signupIp = freshIp();
    for (let i = 0; i < 6; i++) await api.post('/api/auth/signup', { json: { email: uniqueEmail('seclimsign'), password: newPassword() }, ip: signupIp });
    expect(await sql(`SELECT details FROM security_events WHERE address = ? AND kind = 'rate_limit.hit'`, [signupIp])).toEqual([{ details: { policy: 'signup' } }]);
  });

  it('Google\'s limit: its first refusal, once', async () => {
    const ip = freshIp();
    for (let i = 0; i < 23; i++) await api.get('/api/auth/google', { ip });
    expect(await sql(`SELECT details FROM security_events WHERE address = ? AND kind = 'rate_limit.hit'`, [ip])).toEqual([{ details: { policy: 'google' } }]);
  });

  it('the per-person default (middleware.ts): a person\'s 601st read in a minute goes in their log, once', async () => {
    const u = await createUser('secreads');
    const ip = freshIp();
    const read = () => middleware(new NextRequest('http://localhost/api/w', { headers: { authorization: `Bearer ${u.token}`, 'x-forwarded-for': ip } }));
    for (let i = 0; i < 600; i++) expect((await read()).status).toBe(200);
    expect((await read()).status).toBe(429);
    expect((await read()).status).toBe(429);
    expect(await sql(`SELECT address, details FROM security_events WHERE user_id = ? AND kind = 'rate_limit.hit'`, [u.id])).toEqual([
      { address: ip, details: { policy: 'reads' } },
    ]);
  });

  it('20 failed sign-ins on one account within 10 minutes is reported to monitoring once', async () => {
    const reports: Array<Record<string, unknown>> = [];
    setErrorSink((_err, ctx) => reports.push(ctx));
    const u = await createUser('secburst');
    for (let i = 0; i < 22; i++) await login(u.email, 'Wrong-password-1');
    expect((await kindsOf(u.id)).filter((k) => k === 'sign_in.failed')).toHaveLength(20);
    expect(reports.filter((r) => r.event === 'security.sign_in_burst')).toEqual([{ event: 'security.sign_in_burst', user_id: u.id }]);
  });
});
