/**
 * Token revocation (audit follow-up 9): every JWT carries `pv`, a keyed
 * fingerprint of the account's password_hash when the token was issued.
 * requireAuth compares it with the hash stored now, so changing the hash
 * (a password change, or a Google takeover that sets the OAuth-only marker)
 * ends every session issued before the change.
 *
 * Every requireAuth failure is an AuthError (status 401), so routes can map
 * it to 401 without matching message strings.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHash } from 'crypto';
import jwt from 'jsonwebtoken';
import * as db from '@/lib/db-helpers';
import {
  AuthError,
  createToken,
  getCurrentUser,
  OAUTH_ONLY_PASSWORD_HASH,
  passwordFingerprint,
  requireAuth,
  verifyToken,
} from '@/lib/auth';

vi.mock('@/lib/db-helpers');

const SECRET = process.env.JWT_SECRET as string;
// Two bcrypt-shaped hashes (the values never reach bcrypt here).
const HASH_A = '$2b$10$aaaaaaaaaaaaaaaaaaaaaOaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const HASH_B = '$2b$10$bbbbbbbbbbbbbbbbbbbbbObbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

function withToken(token: string) {
  return new Request('http://t/api/projects', { headers: { Authorization: `Bearer ${token}` } });
}

// A live auth_sessions row (lib/auth/sessions.ts): seen just now, inside both limits, not ended.
const LIVE = () => ({
  user_id: 5,
  last_seen_at: new Date(),
  idle_expires_at: new Date(Date.now() + 3_600_000),
  absolute_expires_at: new Date(Date.now() + 86_400_000),
  revoked_at: null,
});

// requireAuth reads the account row, then the token's session row.
function accountRow(row: Record<string, unknown> | null, session: Record<string, unknown> | null = LIVE()) {
  vi.mocked(db.queryOne).mockResolvedValueOnce(row as any).mockResolvedValueOnce(session as any);
}

// Every token the server issues names its session (R6.2).
const SID = 'raw-session-id';

async function authError(p: Promise<unknown>): Promise<AuthError> {
  try {
    await p;
  } catch (e) {
    return e as AuthError;
  }
  throw new Error('expected requireAuth to reject');
}

beforeEach(() => vi.resetAllMocks());

describe('pv: a keyed fingerprint of the password hash in every token', () => {
  it('is 16 hex chars, differs per hash, and is not a plain hash of the stored value', () => {
    const a = passwordFingerprint(HASH_A);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(passwordFingerprint(HASH_A)).toBe(a);
    expect(passwordFingerprint(HASH_B)).not.toBe(a);
    expect(passwordFingerprint(OAUTH_ONLY_PASSWORD_HASH)).not.toBe(a);
    // Keyed with the server secret: someone holding a DB dump cannot mint it.
    expect(a).not.toBe(createHash('sha256').update(HASH_A).digest('hex').slice(0, 16));
  });

  it('createToken puts the fingerprint of the given hash in the token', () => {
    const t = createToken({ id: 5, sid: SID, email: 'a@b.co', account_type: 'user' }, HASH_A);
    const payload = verifyToken(t) as any;
    expect(payload.id).toBe(5);
    expect(payload.pv).toBe(passwordFingerprint(HASH_A));
  });

  it('a caller-supplied pv in the payload cannot override the computed one', () => {
    const t = createToken({ id: 5, sid: SID, email: 'a@b.co', pv: 'deadbeefdeadbeef' } as any, HASH_A);
    expect((verifyToken(t) as any).pv).toBe(passwordFingerprint(HASH_A));
  });
});

describe('requireAuth checks pv against the current password hash', () => {
  it('accepts a token while the hash is unchanged, reading the hash with the account row', async () => {
    const t = createToken({ id: 5, sid: SID, email: 'a@b.co' }, HASH_A);
    accountRow({ id: 5, is_active: 1, password_hash: HASH_A });
    await expect(requireAuth(withToken(t))).resolves.toBe(5);
    const [sql] = vi.mocked(db.queryOne).mock.calls[0];
    expect(sql).toMatch(/password_hash/);
  });

  it('rejects a token after the password hash changes', async () => {
    const t = createToken({ id: 5, sid: SID, email: 'a@b.co' }, HASH_A);
    accountRow({ id: 5, is_active: 1, password_hash: HASH_B });
    const e = await authError(requireAuth(withToken(t)));
    expect(e).toBeInstanceOf(AuthError);
    expect(e.status).toBe(401);
  });

  it('rejects a token issued before the takeover once the hash is the OAuth-only marker', async () => {
    const t = createToken({ id: 5, sid: SID, email: 'a@b.co' }, HASH_A);
    accountRow({ id: 5, is_active: 1, password_hash: OAUTH_ONLY_PASSWORD_HASH });
    expect(await authError(requireAuth(withToken(t)))).toBeInstanceOf(AuthError);
  });

  it('rejects a validly signed token that has no pv (issued before revocation existed)', async () => {
    const legacy = jwt.sign({ id: 5, email: 'a@b.co', sid: SID }, SECRET, { algorithm: 'HS256', expiresIn: '1h' });
    accountRow({ id: 5, is_active: 1, password_hash: HASH_A });
    expect(await authError(requireAuth(withToken(legacy)))).toBeInstanceOf(AuthError);
  });

  it('rejects a token whose pv is not a string', async () => {
    const odd = jwt.sign({ id: 5, email: 'a@b.co', sid: SID, pv: 12345 }, SECRET, { algorithm: 'HS256', expiresIn: '1h' });
    accountRow({ id: 5, is_active: 1, password_hash: HASH_A });
    expect(await authError(requireAuth(withToken(odd)))).toBeInstanceOf(AuthError);
  });
});

describe('requireAuth needs a live session (doc 15 gaps 3 and 12, R6.2)', () => {
  it('refuses a validly signed token with no session id, before reading the database', async () => {
    const e = await authError(requireAuth(withToken(createToken({ id: 5, email: 'a@b.co' }, HASH_A))));
    expect(e).toBeInstanceOf(AuthError);
    expect(e.status).toBe(401);
    expect(e.message).toBe('Invalid or expired token');
    expect(db.queryOne).not.toHaveBeenCalled();
  });

  it('refuses a token whose session was ended by signing out', async () => {
    accountRow({ id: 5, is_active: 1, password_hash: HASH_A }, { ...LIVE(), revoked_at: new Date() });
    expect(await authError(requireAuth(withToken(createToken({ id: 5, sid: SID, email: 'a@b.co' }, HASH_A))))).toBeInstanceOf(AuthError);
  });

  it('refuses a token whose session is not stored', async () => {
    accountRow({ id: 5, is_active: 1, password_hash: HASH_A }, null);
    expect(await authError(requireAuth(withToken(createToken({ id: 5, sid: SID, email: 'a@b.co' }, HASH_A))))).toBeInstanceOf(AuthError);
  });

  it('refuses a token whose session sat idle past its hour', async () => {
    accountRow({ id: 5, is_active: 1, password_hash: HASH_A }, { ...LIVE(), idle_expires_at: new Date(Date.now() - 1000) });
    expect(await authError(requireAuth(withToken(createToken({ id: 5, sid: SID, email: 'a@b.co' }, HASH_A))))).toBeInstanceOf(AuthError);
  });
});

describe('every requireAuth failure is an AuthError (401), never a plain Error', () => {
  it('no token', async () => {
    const e = await authError(requireAuth(new Request('http://t/x')));
    expect(e).toBeInstanceOf(AuthError);
    expect(e.status).toBe(401);
    expect(e.message).toBe('No authentication token provided');
  });

  it('bad signature', async () => {
    const e = await authError(requireAuth(withToken('not.a.jwt')));
    expect(e).toBeInstanceOf(AuthError);
    expect(e.message).toBe('Invalid or expired token');
  });

  it('unknown account', async () => {
    accountRow(null);
    const e = await authError(requireAuth(withToken(createToken({ id: 99, sid: SID, email: 'x@y.co' }, HASH_A))));
    expect(e).toBeInstanceOf(AuthError);
    expect(e.message).toBe('User account not found or inactive');
  });

  it('deactivated account', async () => {
    accountRow({ id: 5, is_active: 0, password_hash: HASH_A });
    const e = await authError(requireAuth(withToken(createToken({ id: 5, sid: SID, email: 'a@b.co' }, HASH_A))));
    expect(e).toBeInstanceOf(AuthError);
    expect(e.status).toBe(401);
    expect(e.message).toBe('User account not found or inactive');
  });
});

describe('getCurrentUser: not signed in is null, a database failure is an error (Phase 1)', () => {
  it('reads a bad token as null', async () => {
    expect(await getCurrentUser(withToken('not-a-jwt'))).toBeNull();
    expect(await getCurrentUser(new Request('http://t/api/auth/me'))).toBeNull();
  });

  it('throws when the account cannot be read, instead of signing the user out', async () => {
    vi.mocked(db.queryOne).mockRejectedValue(new Error('connect ETIMEDOUT'));
    const token = createToken({ id: 7, sid: SID, username: 'ada', email: 'ada@example.com', accountType: 'user' } as any, HASH_A);
    await expect(getCurrentUser(withToken(token))).rejects.toThrow('connect ETIMEDOUT');
  });
});
