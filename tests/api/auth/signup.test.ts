import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { POST } from '@/app/api/auth/signup/route';
import * as db from '@/lib/db-helpers';
import { MemoryRateLimitStore, setRateLimitStore } from '@/lib/rate-limit';
import { settleMail } from '@/lib/email';

vi.mock('@/lib/db-helpers');

// Sign-up (doc 15 R6.5) answers "check your email" and opens no session; the emails go to a throwaway outbox.
beforeAll(() => {
  process.env.MAIL_OUTBOX_DIR = mkdtempSync(path.join(tmpdir(), 'lcapix-unit-outbox-'));
});

let ipCounter = 0;
function req(body: unknown, ip?: string) {
  return new Request('http://t/api/auth/signup', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip ?? `192.0.2.${++ipCounter}` },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

/** exists(): usernames in `takenUsernames` are taken; queryOne(): `existing` is the account an email already has. */
function dbWith({ takenUsernames = [] as string[], existing = null as Record<string, unknown> | null } = {}) {
  vi.mocked(db.exists).mockImplementation(async (sql: string, params?: any[]) => {
    if (/username = \?/.test(sql)) return takenUsernames.includes(params?.[0]);
    return false;
  });
  vi.mocked(db.queryOne).mockImplementation(async (sql: string) => (/FROM account WHERE email = \?/.test(sql) ? (existing as any) : undefined));
  vi.mocked(db.insert).mockResolvedValue(42);
  vi.mocked(db.execute).mockResolvedValue(1);
  vi.mocked(db.query).mockResolvedValue([] as any);
}

const GOOD = { full_name: 'Jo Smith', email: 'jo.smith@corp.com', password: 'longenough1' };
const linkIssued = () => vi.mocked(db.execute).mock.calls.some(([sql]) => /INSERT INTO auth_tokens/.test(String(sql)));

describe('POST /api/auth/signup', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    setRateLimitStore(new MemoryRateLimitStore());
  });

  it('makes an unconfirmed account with a server-derived username and the typed name, emails its link, and opens no session', async () => {
    dbWith();
    const res = await POST(req({ ...GOOD, username: 'Jo Smith' }) as any);
    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body).toMatchObject({ success: true, check_email: true });
    expect(body.token).toBeUndefined();
    expect(body.user).toBeUndefined();
    const [sql, params] = vi.mocked(db.insert).mock.calls[0];
    expect(sql).toMatch(/full_name/);
    expect(sql).toMatch(/email_verified_at\)\s+VALUES \(\?, \?, \?, \?, 'user', 1, NULL\)/);
    expect(params).toEqual(['jo.smith', 'Jo Smith', 'jo.smith@corp.com', expect.stringMatching(/^\$2/)]);
    expect(linkIssued()).toBe(true);
    await settleMail();
  });

  it('suffixes the username when the email local part is taken (AUTH-4)', async () => {
    dbWith({ takenUsernames: ['jo.smith'] });
    const res = await POST(req(GOOD) as any);
    expect(res.status).toBe(202);
    expect(vi.mocked(db.insert).mock.calls[0][1]![0]).toMatch(/^jo\.smith-[0-9a-f]{6}$/);
  });

  it('retries with a new username when the insert races on the username key', async () => {
    dbWith();
    vi.mocked(db.insert)
      .mockRejectedValueOnce(Object.assign(new Error("Duplicate entry 'jo.smith' for key 'account.username'"), { code: 'ER_DUP_ENTRY' }))
      .mockResolvedValueOnce(43);
    const res = await POST(req(GOOD) as any);
    expect(res.status).toBe(202);
    expect(db.insert).toHaveBeenCalledTimes(2);
  });

  it('rejects a malformed email', async () => {
    dbWith();
    for (const email of ['not-an-email', 'a@b', 'a b@c.com', 'x@y.z']) {
      const res = await POST(req({ ...GOOD, email }) as any);
      expect(res.status).toBe(400);
    }
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('rejects non-string fields', async () => {
    dbWith();
    expect((await POST(req({ ...GOOD, email: ['a@b.co'] }) as any)).status).toBe(400);
    expect((await POST(req({ ...GOOD, password: 12345678 }) as any)).status).toBe(400);
    expect((await POST(req({ ...GOOD, full_name: { a: 1 } }) as any)).status).toBe(400);
    expect((await POST(req('{bad json') as any)).status).toBe(400);
  });

  it('applies the one password rule: 8 characters, at most 72 bytes, not the email, not on the list; no digit rule', async () => {
    dbWith();
    for (const password of ['short1', 'a1'.repeat(40), 'jo.smith', 'password1', 'iloveyou']) {
      const res = await POST(req({ ...GOOD, password }) as any);
      expect(res.status, password).toBe(400);
      expect((await res.json()).field).toBe('password');
    }
    expect(db.insert).not.toHaveBeenCalled();
    expect((await POST(req({ ...GOOD, password: 'kiln fires at dawn' }) as any)).status).toBe(202);
  });

  it('a registered email gets exactly the answer a new one gets, makes nothing, and sends no link', async () => {
    dbWith();
    const fresh = await (await POST(req({ ...GOOD, email: 'new.person@corp.com' }) as any)).json();
    vi.resetAllMocks();
    setRateLimitStore(new MemoryRateLimitStore());
    dbWith({ existing: { id: 7, password_hash: '$2b$10$x', is_active: 1, email_verified_at: new Date() } });
    const res = await POST(req(GOOD) as any);
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual(fresh);
    expect(db.insert).not.toHaveBeenCalled();
    expect(linkIssued()).toBe(false);
    await settleMail();
  });

  it('an email still waiting on its link gets a fresh link, and its password stays as first chosen', async () => {
    dbWith({ existing: { id: 7, password_hash: '$2b$10$x', is_active: 1, email_verified_at: null } });
    const res = await POST(req(GOOD) as any);
    expect(res.status).toBe(202);
    expect(linkIssued()).toBe(true);
    expect(vi.mocked(db.execute).mock.calls.some(([sql]) => /UPDATE account SET password_hash/.test(String(sql)))).toBe(false);
    await settleMail();
  });

  it('an email that races in at insert time gets the same answer', async () => {
    dbWith();
    vi.mocked(db.insert).mockRejectedValue(
      Object.assign(new Error("Duplicate entry 'x' for key 'account.email'"), { code: 'ER_DUP_ENTRY' }),
    );
    const res = await POST(req(GOOD) as any);
    expect(res.status).toBe(202);
    expect((await res.json()).check_email).toBe(true);
  });

  it('allows 3 signups per IP per hour, then 429', async () => {
    dbWith();
    for (let i = 0; i < 3; i++) {
      const r = await POST(req({ ...GOOD, email: `u${i}@corp.com` }, '203.0.113.50') as any);
      expect(r.status).toBe(202);
    }
    const fourth = await POST(req({ ...GOOD, email: 'u9@corp.com' }, '203.0.113.50') as any);
    expect(fourth.status).toBe(429);
    expect(fourth.headers.get('Retry-After')).toBeTruthy();
  });

  it('in production with no way to send email: 503, and nothing is made', async () => {
    dbWith();
    const env = process.env as Record<string, string | undefined>;
    const saved = { node: env.NODE_ENV, dir: env.MAIL_OUTBOX_DIR, key: env.RESEND_API_KEY };
    env.NODE_ENV = 'production';
    delete env.MAIL_OUTBOX_DIR;
    delete env.RESEND_API_KEY;
    try {
      const res = await POST(req(GOOD) as any);
      expect(res.status).toBe(503);
      expect(db.insert).not.toHaveBeenCalled();
    } finally {
      env.NODE_ENV = saved.node;
      env.MAIL_OUTBOX_DIR = saved.dir;
      if (saved.key !== undefined) env.RESEND_API_KEY = saved.key;
    }
  });

  it('does not leak internal error text', async () => {
    vi.mocked(db.queryOne).mockRejectedValue(new Error("Unknown column 'secret_col' in 'field list'"));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await POST(req(GOOD) as any);
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toMatch(/secret_col|Unknown column/);
    spy.mockRestore();
  });
});
