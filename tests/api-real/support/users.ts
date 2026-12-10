/**
 * Test accounts, made through the real signup, confirm-email and login routes
 * so their tokens carry `pv` exactly as production tokens do. Passwords are generated
 * per run and never printed.
 *
 * What no API does is done in SQL on the throwaway database: making a
 * platform admin, deactivating an account, changing a password hash.
 */
import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import { api, expectStatus } from './api';
import { freshIp, type ApiResponse } from './http';
import { sql } from './db';
import { lastEmail, linkToken } from './mail';
import { base32Decode, hotp, stepAt } from '@/lib/auth/totp';
import { SoftAuthenticator } from '../../support/soft-authenticator';

export interface TestUser {
  label: string;
  id: number;
  email: string;
  password: string;
  username: string;
  token: string;
  /** R6.11: the authenticator app the fixture set up, as its base32 key, and the last step a code was used for. */
  app?: { key: string; lastStep: number };
  /** The recovery codes it was shown (unused ones). */
  recoveryCodes?: string[];
  /** A software passkey added alongside the app (tests/support/soft-authenticator.ts). */
  passkey?: SoftAuthenticator;
}

/** Every user the fixture made, by email: passwordSignIn finishes their second step. */
const made = new Map<string, TestUser>();
const APP_ORIGIN = () => new URL(process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3002').origin;

export const RUN = Date.now().toString(36);
let seq = 0;

export function uniqueEmail(label: string): string {
  seq++;
  return `${label.toLowerCase().replace(/[^a-z0-9]/g, '')}+${RUN}${seq}@lcapix.test`;
}

export function newPassword(): string {
  return `Pw${randomBytes(12).toString('base64url')}7`;
}

export async function createUser(
  label: string,
  opts: { fullName?: string; company?: string; onboard?: boolean; email?: string; secondFactor?: boolean } = {},
): Promise<TestUser> {
  const email = opts.email ?? uniqueEmail(label);
  const password = newPassword();
  // Sign up, then open the emailed link with the password, as a person does (R6.5).
  expectStatus(
    await api.post('/api/auth/signup', { json: { email, password, full_name: opts.fullName ?? label }, ip: freshIp() }),
    202,
    `signup ${label}`,
  );
  const token = linkToken(await lastEmail(email, 'verify_email'));
  const res = expectStatus(
    await api.post('/api/auth/verify-email', { json: { token, password }, ip: freshIp() }),
    200,
    `confirm email ${label}`,
  );
  const user: TestUser = {
    label,
    id: Number(res.json.user.id),
    email,
    password,
    username: res.json.user.username,
    token: res.json.token,
  };
  if (opts.onboard !== false) {
    expectStatus(
      await api.put('/api/auth/profile', {
        token: user.token,
        json: { fullName: opts.fullName ?? `${label} Tester`, company: opts.company ?? 'LCAPIX Test', useCase: 'product' },
      }),
      200,
      `profile ${label}`,
    );
  }
  // R6.11 (S-D3): an owner opens the books only with a second factor, so the fixture sets up an authenticator app the
  // way a person does (start, then the app's first code), and a passkey: a code works once and only for its 30 seconds
  // or the next, so a test that signs in many times in a row uses the passkey once the codes run out.
  // secondFactor: false for a test about a person without one.
  if (opts.secondFactor !== false) {
    await addApp(user);
    await addPasskey(user);
  }
  made.set(user.email, user);
  return user;
}

/** Add a software passkey for `user` through the routes, as the browser's navigator.credentials.create() would. */
export async function addPasskey(user: TestUser, label = 'Test passkey'): Promise<SoftAuthenticator> {
  const options = expectStatus(await api.post('/api/auth/second-factor/passkey/options', { token: user.token }), 200, `passkey options ${user.label}`).json;
  const key = new SoftAuthenticator();
  const credential = key.create({ challenge: options.challenge, origin: APP_ORIGIN(), rpId: options.rp.id });
  const done = expectStatus(
    await api.post('/api/auth/second-factor/passkey', { token: user.token, json: { label, credential } }),
    200,
    `add passkey ${user.label}`,
  );
  if (Array.isArray(done.json.recovery_codes)) user.recoveryCodes = done.json.recovery_codes;
  user.passkey ??= key;
  return key;
}

/** The second step for `user`, given the first step's answer: the app's next code when one is free now, else the passkey. */
export async function secondStepBody(user: TestUser, step: { ticket: string; passkey?: { challenge: string; rpId: string } }) {
  if (user.app && Math.max(stepAt(), user.app.lastStep + 1) <= stepAt() + 1) return { ticket: step.ticket, code: await nextCode(user) };
  if (user.passkey && step.passkey) {
    return { ticket: step.ticket, passkey: user.passkey.get({ challenge: step.passkey.challenge, origin: APP_ORIGIN(), rpId: step.passkey.rpId }) };
  }
  return { ticket: step.ticket, code: await nextCode(user) };
}

/**
 * POST /api/auth/login with these values; when the account answers with a second step and the fixture made it, finish
 * that step as its owner would. The answer is the one that opens the session (or the first step's refusal).
 */
export async function passwordSignIn(email: unknown, password: unknown, opts: { ip?: string } = {}): Promise<ApiResponse> {
  const first = await api.post('/api/auth/login', { json: { email, password }, ip: opts.ip ?? freshIp() });
  const who = typeof email === 'string' ? made.get(email) : undefined;
  if (first.status !== 200 || !first.json?.second_step || !who) return first;
  return api.post('/api/auth/second-step', { json: await secondStepBody(who, first.json), ip: opts.ip ?? freshIp() });
}

/** Set up an authenticator app for `user` through the routes; keeps its key and recovery codes on the user. */
export async function addApp(user: TestUser): Promise<void> {
  const started = expectStatus(await api.post('/api/auth/second-factor/app', { token: user.token }), 200, `start app ${user.label}`);
  const key = String(started.json.key).replace(/\s/g, '');
  const step = stepAt();
  const done = expectStatus(
    await api.post('/api/auth/second-factor/app/confirm', { token: user.token, json: { code: hotp(base32Decode(key), step) } }),
    200,
    `confirm app ${user.label}`,
  );
  user.app = { key, lastStep: step };
  if (Array.isArray(done.json.recovery_codes)) user.recoveryCodes = done.json.recovery_codes;
}

/**
 * The code `user`'s app shows next: this step's, or the next one's when this step's was used (a code works once and
 * one step of drift is allowed); waits for the clock only when both are used.
 */
export async function nextCode(user: TestUser): Promise<string> {
  if (!user.app) throw new Error(`${user.label} has no authenticator app`);
  let step = Math.max(stepAt(), user.app.lastStep + 1);
  while (step > stepAt() + 1) {
    await new Promise((r) => setTimeout(r, 1000));
  }
  user.app.lastStep = step;
  return hotp(base32Decode(user.app.key), step);
}

/**
 * POST /api/auth/login; returns the new token (and stores it on the user). With an authenticator app (R6.11) the
 * password earns a ticket, and the app's next code finishes at POST /api/auth/second-step.
 */
export async function login(user: TestUser): Promise<string> {
  made.set(user.email, user);
  const res = expectStatus(await passwordSignIn(user.email, user.password), 200, `login ${user.label}`);
  user.token = res.json.token;
  return user.token;
}

export async function makePlatformAdmin(user: TestUser): Promise<void> {
  await sql(`UPDATE account SET account_type = 'admin' WHERE id = ?`, [user.id]);
}

export async function deactivate(user: TestUser): Promise<void> {
  await sql('UPDATE account SET is_active = 0 WHERE id = ?', [user.id]);
}

/**
 * Change the account's password hash behind its back (as a password change
 * would). Every token issued before carries the old `pv`, so it is revoked.
 * The user object keeps the old token; `password` becomes the new one.
 */
export async function changePasswordHash(user: TestUser): Promise<void> {
  user.password = newPassword();
  await sql('UPDATE account SET password_hash = ? WHERE id = ?', [await bcrypt.hash(user.password, 4), user.id]);
}

/** A token for `user` signed with a secret that is not the app's. */
export function wrongSecretToken(user: TestUser): string {
  const pv = (jwt.decode(user.token) as any)?.pv;
  return jwt.sign({ id: user.id, email: user.email, account_type: 'user', pv }, 'not-the-app-secret', {
    algorithm: 'HS256',
    expiresIn: '1h',
  });
}

/** The payload of a user's real token (id, email, pv, …). */
export function tokenPayload(user: TestUser): Record<string, any> {
  return jwt.decode(user.token) as Record<string, any>;
}
