/**
 * F1. Sign up -> confirm the email -> onboarding -> home (USER_FLOWS.md F1; email confirmation from doc 15 R6.5), at
 * the API level: POST /api/auth/signup (202, check your email), the emailed link opened with the password
 * (POST /api/auth/verify-email), GET/PUT /api/auth/profile, then what /home loads.
 */
import { describe, expect, it } from 'vitest';
import { api } from '../support/api';
import { freshIp } from '../support/http';
import { sqlOne } from '../support/db';
import { newPassword, uniqueEmail } from '../support/users';
import { emailsTo, lastEmail, linkToken } from '../support/mail';

const signup = (json: unknown) => api.post('/api/auth/signup', { json, ip: freshIp() });

describe('F1 sign up -> onboarding -> home', () => {
  it('walks the whole flow and leaves one onboarded account', async () => {
    const email = uniqueEmail('f1');
    const password = newPassword();

    // F1.2 signup: "check your email", no session yet; the account waits on its link.
    const started = await signup({ email, password, full_name: 'Fay First', username: 'ignored-client-name' });
    expect(started.status).toBe(202);
    expect(started.json).toMatchObject({ success: true, check_email: true });
    expect(started.json.token).toBeUndefined();
    const waiting = await sqlOne('SELECT email_verified_at FROM account WHERE email = ?', [email]);
    expect(waiting.email_verified_at).toBeNull();
    // Until then the password alone does not sign in.
    const early = await api.post('/api/auth/login', { json: { email, password }, ip: freshIp() });
    expect(early.status).toBe(403);
    expect(early.json.code).toBe('email_unverified');

    // F1.2b the emailed link, opened with the password: the username is derived on the server from the email.
    const mail = await lastEmail(email, 'verify_email');
    expect(mail.links[0]).toMatch(/^http:\/\/localhost:3002\/auth\/verify\?token=/);
    const res = await api.post('/api/auth/verify-email', { json: { token: linkToken(mail), password }, ip: freshIp() });
    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    expect(res.json.token).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(res.json.user).toMatchObject({ email, account_type: 'user' });
    expect(res.json.user.username).toMatch(/^f1(-[0-9a-f]+)?$/);
    expect(res.json.user.username).not.toContain('ignored');
    const token = res.json.token;

    // F1.3 onboarding page: profile needs onboarding (company missing).
    const p1 = await api.get('/api/auth/profile', { token });
    expect(p1.status).toBe(200);
    expect(p1.json.profile).toMatchObject({ email, fullName: 'Fay First', company: null, needsOnboarding: true });

    // F1.4 save the onboarding form.
    const put = await api.put('/api/auth/profile', {
      token,
      json: { fullName: 'Fay First', company: 'Kiln & Co', role: 'Engineer', useCase: 'product', country: 'US' },
    });
    expect(put.status).toBe(200);

    // F1.5 home: profile, projects, integration status.
    const p2 = await api.get('/api/auth/profile', { token });
    expect(p2.json.profile).toMatchObject({ fullName: 'Fay First', company: 'Kiln & Co', useCase: 'product', needsOnboarding: false });
    const projects = await api.get('/api/projects', { token });
    expect(projects.status).toBe(200);
    expect(projects.json.projects).toEqual([]);
    const status = await api.get('/api/integrations/status', { token });
    expect(status.status).toBe(200);
    expect(status.json.substances.total).toBeGreaterThan(1000);

    const row = await sqlOne('SELECT is_active, account_type, full_name, company, onboarded_at, password_hash FROM account WHERE email = ?', [email]);
    expect(row).toMatchObject({ is_active: 1, account_type: 'user', full_name: 'Fay First', company: 'Kiln & Co' });
    expect(row.onboarded_at).not.toBeNull();
    expect(row.password_hash).toMatch(/^\$2[aby]\$10\$/);

    // A second save does not move onboarded_at.
    const firstOnboarded = String(row.onboarded_at);
    await api.put('/api/auth/profile', { token, json: { fullName: 'Fay F.', company: 'Kiln & Co' } });
    const again = await sqlOne('SELECT onboarded_at, full_name FROM account WHERE email = ?', [email]);
    expect(String(again.onboarded_at)).toBe(firstOnboarded);
    expect(again.full_name).toBe('Fay F.');
  });

  it('refuses bad input with 400, and answers a taken email exactly as a new one', async () => {
    const email = uniqueEmail('f1dup');
    const first = await signup({ email, password: newPassword() });
    expect(first.status).toBe(202);

    const cases: Array<[unknown, number, RegExp]> = [
      [{ password: newPassword() }, 400, /Email and password are required/],
      [{ email: uniqueEmail('x') }, 400, /Email and password are required/],
      [{ email: 'not-an-email', password: newPassword() }, 400, /valid email/],
      [{ email: uniqueEmail('x'), password: 'short1' }, 400, /at least 8/],
      // The one rule (R6.5): no "add a number", but the common list and the email itself are refused.
      [{ email: uniqueEmail('x'), password: 'Password1' }, 400, /seen most often in breaches/],
      [{ email: 'samesame@lcapix.test', password: 'samesame' }, 400, /email as your password/],
      [{ email: uniqueEmail('x'), password: 'x'.repeat(73) }, 400, /at most 72 bytes/],
      [{ email: uniqueEmail('x'), password: newPassword(), full_name: { a: 1 } }, 400, /Name must be text/],
      [{ email: { $gt: '' }, password: newPassword() }, 400, /Email and password are required/],
    ];
    for (const [body, status, message] of cases) {
      const r = await signup(body);
      expect(r.status, JSON.stringify(body)).toBe(status);
      expect(r.json.error).toMatch(message);
    }

    // A taken email (here still waiting on its link) gets the same answer as a new one; the email does the telling.
    const dup = await signup({ email, password: newPassword() });
    expect(dup.status).toBe(202);
    expect(dup.json).toEqual(first.json);
    expect((await emailsTo(email)).filter((m) => m.purpose === 'verify_email')).toHaveLength(2);
    expect(await sqlOne('SELECT count(*)::int AS n FROM account WHERE email = ?', [email])).toMatchObject({ n: 1 });

    // A long password with no digit passes (the browser's old "one number" rule is gone).
    const plain = await signup({ email: uniqueEmail('f1plain'), password: 'kiln fires at dawn' });
    expect(plain.status).toBe(202);
  });

  it('two people with the same email local part get different usernames', async () => {
    const tag = uniqueEmail('twin').split('+')[1].split('@')[0];
    const a = await signup({ email: `jsmith.${tag}@one.test`, password: newPassword() });
    const b = await signup({ email: `jsmith.${tag}@two.test`, password: newPassword() });
    expect(a.status).toBe(202);
    expect(b.status).toBe(202);
    const names = await sqlOne(
      `SELECT array_agg(username ORDER BY email) AS u FROM account WHERE email IN (?, ?)`,
      [`jsmith.${tag}@one.test`, `jsmith.${tag}@two.test`],
    );
    expect(names.u).toHaveLength(2);
    expect(names.u[0]).not.toBe(names.u[1]);
  });
});
