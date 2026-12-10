import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  MemoryRateLimitStore,
  UpstashRestRateLimitStore,
  setRateLimitStore,
  rateLimit,
  enforceRateLimit,
  clientIp,
  createRateLimitStoreFromEnv,
  readBodyCapped,
  declaredContentLength,
  PayloadTooLargeError,
  RATE_LIMITS,
  PostgresRateLimitStore,
  rateLimitStatus,
  rateLimitResponse,
  hashRateKey,
  type RateLimitPolicy,
} from '@/lib/rate-limit';

const POLICY: RateLimitPolicy = { id: 'test', limit: 3, windowMs: 60_000 };

describe('MemoryRateLimitStore (sliding window)', () => {
  it('allows up to the limit, then denies with a retry-after', async () => {
    const store = new MemoryRateLimitStore();
    const t0 = 1_000_000;
    for (let i = 0; i < 3; i++) {
      const r = await store.hit('k', POLICY, t0 + i);
      expect(r.allowed).toBe(true);
      expect(r.remaining).toBe(2 - i);
    }
    const denied = await store.hit('k', POLICY, t0 + 10);
    expect(denied.allowed).toBe(false);
    expect(denied.remaining).toBe(0);
    // The oldest hit (t0) leaves the window at t0 + 60s.
    expect(denied.retryAfterMs).toBe(60_000 - 10);
  });

  it('frees a slot once the oldest hit slides out of the window', async () => {
    const store = new MemoryRateLimitStore();
    const t0 = 5_000_000;
    await store.hit('k', POLICY, t0);
    await store.hit('k', POLICY, t0 + 1000);
    await store.hit('k', POLICY, t0 + 2000);
    expect((await store.hit('k', POLICY, t0 + 59_999)).allowed).toBe(false);
    expect((await store.hit('k', POLICY, t0 + 60_000)).allowed).toBe(true);
  });

  it('marks only the first refusal since the last request it allowed (the security log records that one, R6.4)', async () => {
    const store = new MemoryRateLimitStore();
    for (let i = 0; i < 3; i++) expect((await store.hit('k', POLICY, i)).firstRefusal).toBeFalsy();
    const first = await store.hit('k', POLICY, 10);
    expect([first.allowed, first.firstRefusal]).toEqual([false, true]);
    expect((await store.hit('k', POLICY, 11)).firstRefusal).toBe(false);
    expect((await store.hit('k', POLICY, 12)).firstRefusal).toBe(false);
    // Once a request is allowed again, the next refusal is a first again.
    expect((await store.hit('k', POLICY, 60_000)).allowed).toBe(true); // the hit at 0 slid out
    expect((await store.hit('k', POLICY, 60_000)).firstRefusal).toBe(true); // 1, 2 and 60 000 fill it again
  });

  it('keeps keys independent', async () => {
    const store = new MemoryRateLimitStore();
    for (let i = 0; i < 3; i++) await store.hit('a', POLICY, 1);
    expect((await store.hit('a', POLICY, 2)).allowed).toBe(false);
    expect((await store.hit('b', POLICY, 2)).allowed).toBe(true);
  });

  it('drops expired keys on sweep so memory stays bounded', async () => {
    const store = new MemoryRateLimitStore({ maxKeys: 10_000 });
    await store.hit('old', POLICY, 0);
    await store.hit('fresh', POLICY, 120_000);
    store.sweep(120_000);
    expect(store.size()).toBe(1);
  });

  it('evicts the oldest keys when over maxKeys', async () => {
    const store = new MemoryRateLimitStore({ maxKeys: 2 });
    await store.hit('a', POLICY, 1);
    await store.hit('b', POLICY, 2);
    await store.hit('c', POLICY, 3);
    expect(store.size()).toBeLessThanOrEqual(2);
  });
});

describe('rateLimit / enforceRateLimit', () => {
  beforeEach(() => setRateLimitStore(new MemoryRateLimitStore()));

  it('builds the key from policy id and parts', async () => {
    const r1 = await rateLimit(POLICY, ['1.2.3.4', 'A@x.com']);
    expect(r1.allowed).toBe(true);
    // Email part is case-insensitive.
    await rateLimit(POLICY, ['1.2.3.4', 'a@X.com']);
    await rateLimit(POLICY, ['1.2.3.4', 'a@x.com']);
    const r4 = await rateLimit(POLICY, ['1.2.3.4', 'a@x.com']);
    expect(r4.allowed).toBe(false);
  });

  it('returns null while allowed and a 429 with Retry-After when not', async () => {
    for (let i = 0; i < 3; i++) expect(await enforceRateLimit(POLICY, ['u1'])).toBeNull();
    const res = await enforceRateLimit(POLICY, ['u1']);
    expect(res).not.toBeNull();
    expect(res!.status).toBe(429);
    const retry = Number(res!.headers.get('Retry-After'));
    expect(retry).toBeGreaterThanOrEqual(1);
    expect(retry).toBeLessThanOrEqual(60);
    const body = await res!.json();
    expect(body.error).toMatch(/too many/i);
  });

  it('merges extra body fields into the 429 payload', async () => {
    for (let i = 0; i < 3; i++) await enforceRateLimit(POLICY, ['u2']);
    const res = await enforceRateLimit(POLICY, ['u2'], { fallback: true });
    expect((await res!.json()).fallback).toBe(true);
  });

  it('fails open (allows) when the store throws', async () => {
    setRateLimitStore({
      hit: async () => {
        throw new Error('store down');
      },
    });
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await enforceRateLimit(POLICY, ['u3'])).toBeNull();
    spy.mockRestore();
  });

  it('ships the documented policies', () => {
    expect(RATE_LIMITS.login).toMatchObject({ limit: 5, windowMs: 60_000 });
    expect(RATE_LIMITS.signup).toMatchObject({ limit: 3, windowMs: 3_600_000 });
    expect(RATE_LIMITS.insights).toMatchObject({ limit: 20, windowMs: 3_600_000 });
    expect(RATE_LIMITS.ingestPreview).toMatchObject({ limit: 10, windowMs: 3_600_000 });
    expect(RATE_LIMITS.assessments).toMatchObject({ limit: 30, windowMs: 3_600_000 });
    expect(RATE_LIMITS.pubchemEnrich).toMatchObject({ limit: 5, windowMs: 3_600_000 });
    // BLS / EIA / Metals lookups, one budget per user across the three.
    expect(RATE_LIMITS.costRates).toMatchObject({ id: 'cost-rates', limit: 60, windowMs: 3_600_000 });
  });
});

describe('clientIp', () => {
  it('takes the first x-forwarded-for hop', () => {
    const r = new Request('http://t/', { headers: { 'x-forwarded-for': ' 203.0.113.9 , 10.0.0.1' } });
    expect(clientIp(r)).toBe('203.0.113.9');
  });
  it('falls back to x-real-ip, then "unknown"', () => {
    expect(clientIp(new Request('http://t/', { headers: { 'x-real-ip': '198.51.100.2' } }))).toBe('198.51.100.2');
    expect(clientIp(new Request('http://t/'))).toBe('unknown');
  });
});

describe('store selection from env', () => {
  it('uses memory by default', () => {
    expect(createRateLimitStoreFromEnv({})).toBeInstanceOf(MemoryRateLimitStore);
  });
  it('uses the Upstash REST store when its URL and token are set', () => {
    const s = createRateLimitStoreFromEnv({
      UPSTASH_REDIS_REST_URL: 'https://example.upstash.io',
      UPSTASH_REDIS_REST_TOKEN: 't',
    });
    expect(s).toBeInstanceOf(UpstashRestRateLimitStore);
  });
  it('accepts Vercel KV variable names', () => {
    const s = createRateLimitStoreFromEnv({ KV_REST_API_URL: 'https://kv.example', KV_REST_API_TOKEN: 't' });
    expect(s).toBeInstanceOf(UpstashRestRateLimitStore);
  });
  it('uses Postgres in production (S-D4), and RATE_LIMIT_STORE=postgres chooses it anywhere', () => {
    expect(createRateLimitStoreFromEnv({ NODE_ENV: 'production' })).toBeInstanceOf(PostgresRateLimitStore);
    expect(createRateLimitStoreFromEnv({ RATE_LIMIT_STORE: 'postgres' })).toBeInstanceOf(PostgresRateLimitStore);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(createRateLimitStoreFromEnv({ NODE_ENV: 'production', RATE_LIMIT_STORE: 'memory' })).toBeInstanceOf(MemoryRateLimitStore);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/RATE_LIMIT_STORE=memory in production/));
    warn.mockRestore();
  });
  it('RATE_LIMIT_STORE=memory forces memory', () => {
    const s = createRateLimitStoreFromEnv({
      RATE_LIMIT_STORE: 'memory',
      UPSTASH_REDIS_REST_URL: 'https://example.upstash.io',
      UPSTASH_REDIS_REST_TOKEN: 't',
    });
    expect(s).toBeInstanceOf(MemoryRateLimitStore);
  });
});

describe('UpstashRestRateLimitStore (fixed window over REST)', () => {
  it('INCRs a per-window key with an expiry and maps the count', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify([{ result: 4 }, { result: 1 }]), { status: 200 }),
    );
    const store = new UpstashRestRateLimitStore('https://r.example/', 'tok', fetchImpl as any);
    const r = await store.hit('login:ip', POLICY, 125_000);
    expect(r.allowed).toBe(false);
    expect(r.retryAfterMs).toBe(180_000 - 125_000);
    const [url, init] = fetchImpl.mock.calls[0] as any[];
    expect(url).toBe('https://r.example/pipeline');
    expect(init.headers.Authorization).toBe('Bearer tok');
    const cmds = JSON.parse(init.body);
    expect(cmds[0]).toEqual(['INCR', 'rl:login:ip:2']);
    expect(cmds[1]).toEqual(['PEXPIRE', 'rl:login:ip:2', '60000']);
  });

  it('throws on a non-2xx so the caller can fail open', async () => {
    const fetchImpl = vi.fn(async () => new Response('nope', { status: 500 }));
    const store = new UpstashRestRateLimitStore('https://r.example', 'tok', fetchImpl as any);
    await expect(store.hit('k', POLICY, 1)).rejects.toThrow();
  });
});

describe('request-size guards', () => {
  it('reads the declared Content-Length', () => {
    const r = new Request('http://t/', { method: 'POST', headers: { 'content-length': '123' }, body: 'x' });
    expect(declaredContentLength(r)).toBe(123);
    expect(declaredContentLength(new Request('http://t/'))).toBeNull();
  });

  it('reads a body under the cap', async () => {
    const r = new Request('http://t/', { method: 'POST', body: 'hello' });
    const buf = await readBodyCapped(r, 10);
    expect(new TextDecoder().decode(buf)).toBe('hello');
  });

  it('stops reading and throws once the cap is passed, even without Content-Length', async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++;
        if (pulled > 100) return c.close();
        c.enqueue(new Uint8Array(1024));
      },
    });
    const r = new Request('http://t/', { method: 'POST', body, duplex: 'half' } as any);
    await expect(readBodyCapped(r, 4096)).rejects.toBeInstanceOf(PayloadTooLargeError);
    expect(pulled).toBeLessThan(10);
  });
});

describe('reads left without using one (education 2.11)', () => {
  it('the memory store peeks: what is left, unchanged by looking', async () => {
    const { MemoryRateLimitStore } = await import('@/lib/rate-limit')
    const store = new MemoryRateLimitStore()
    const policy = { id: 'peek-test', limit: 3, windowMs: 60_000 }
    expect((await store.peek('u1', policy, 1000)).remaining).toBe(3)
    await store.hit('u1', policy, 1000)
    await store.hit('u1', policy, 2000)
    expect((await store.peek('u1', policy, 3000)).remaining).toBe(1)
    expect((await store.peek('u1', policy, 3000)).remaining).toBe(1)
    await store.hit('u1', policy, 4000)
    const none = await store.peek('u1', policy, 5000)
    expect(none).toMatchObject({ allowed: false, remaining: 0 })
    expect(none.retryAfterMs).toBe(56_000)
    // Once the first hit leaves the window, one is back.
    expect((await store.peek('u1', policy, 61_001)).remaining).toBe(1)
  })

  it('the Upstash store reads the window key with GET and counts a missing key as none used', async () => {
    const { UpstashRestRateLimitStore } = await import('@/lib/rate-limit')
    const calls: string[] = []
    const fetchImpl = async (url: string) => {
      calls.push(url)
      return new Response(JSON.stringify({ result: url.includes('u2') ? '7' : null }), { status: 200 })
    }
    const store = new UpstashRestRateLimitStore('https://kv.example', 'token', fetchImpl as any)
    const policy = { id: 'ingest-preview', limit: 10, windowMs: 3_600_000 }
    expect((await store.peek('ingest-preview:u2', policy, 0)).remaining).toBe(3)
    expect((await store.peek('ingest-preview:u3', policy, 0)).remaining).toBe(10)
    expect(calls[0]).toMatch(/^https:\/\/kv\.example\/get\/rl%3Aingest-preview%3Au2%3A0$/)
  })
})

describe('a counter that fails (R6.3, S7)', () => {
  const broken = { hit: async () => { throw new Error('database is down') }, peek: async () => { throw new Error('database is down') } };
  beforeEach(() => setRateLimitStore(broken as any));

  it('a failClosed policy refuses for a minute and says the check is not answering (503)', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await rateLimit(RATE_LIMITS.login, ['198.51.100.1', 'a@example.com']);
    expect(r).toMatchObject({ allowed: false, unavailable: true, retryAfterMs: 60_000 });
    expect((await rateLimitStatus(RATE_LIMITS.loginAccount, ['a@example.com'])).allowed).toBe(false);
    const res = (await enforceRateLimit(RATE_LIMITS.signup, ['198.51.100.1']))!;
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('60');
    expect((await res.json()).error).toMatch(/not answering/);
    err.mockRestore();
  });

  it('any other policy allows the request and warns', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await rateLimit(RATE_LIMITS.reads, [7])).allowed).toBe(true);
    expect(await enforceRateLimit(RATE_LIMITS.uploads, [7])).toBeNull();
    expect((await rateLimitStatus(RATE_LIMITS.insights, [7])).allowed).toBe(true);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('a refused request past the limit is 429, not 503', async () => {
    const res = rateLimitResponse({ allowed: false, limit: 5, remaining: 0, retryAfterMs: 30_000 });
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('30');
  });
});

describe('PostgresRateLimitStore (its statements, the database is tests/db/rate-counters)', () => {
  it('one upsert per check, the key hashed, the window fixed; peek reads without counting', async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    let hits = 0;
    const store = new PostgresRateLimitStore(async (sql, params) => {
      calls.push({ sql, params });
      if (/INSERT INTO rate_counters/.test(sql)) return [{ hits: ++hits }];
      return [{ hits }];
    }, 60 * 60_000);
    const t = Date.UTC(2026, 11, 9, 12, 0, 30);
    expect((await store.hit('login:1.2.3.4:a@example.com', POLICY, t)).remaining).toBe(2);
    // The process's first check also sweeps rows past their window, after the count.
    expect(calls).toHaveLength(2);
    expect(calls[1].sql).toMatch(/DELETE FROM rate_counters WHERE expires_at < /);
    expect(calls[0].sql).toMatch(/ON CONFLICT \(policy, key_hash, window_start\) DO UPDATE SET hits = rate_counters\.hits \+ 1/);
    expect(calls[0].params).toEqual(['test', hashRateKey('login:1.2.3.4:a@example.com'), '2026-12-09T12:00:00.000Z', '2026-12-09T12:01:00.000Z']);
    expect(JSON.stringify(calls[0].params)).not.toContain('example.com');
    hits = 3;
    const peeked = await store.peek('login:1.2.3.4:a@example.com', POLICY, t);
    expect(peeked).toMatchObject({ allowed: false, remaining: 0, retryAfterMs: 30_000 });
    expect(calls[2].sql).toMatch(/^SELECT hits FROM rate_counters/);
    await store.hit('login:1.2.3.4:a@example.com', POLICY, t + 1000);
    expect(calls).toHaveLength(4); // no second sweep within the interval
  });

  it('a store answer with no count is an error, so the policy rule applies', async () => {
    const store = new PostgresRateLimitStore(async () => [], 60 * 60_000);
    await expect(store.hit('k', POLICY, Date.now())).rejects.toThrow(/no count/);
  });

  it('marks the refusal that takes the count one past the limit as the first, and no other', async () => {
    let hits = 0;
    const store = new PostgresRateLimitStore(async (sql) => (/INSERT INTO rate_counters/.test(sql) ? [{ hits: ++hits }] : []));
    const seen = [];
    for (let i = 0; i < POLICY.limit + 3; i++) seen.push((await store.hit("k", POLICY, Date.UTC(2026, 11, 9, 12, 0, 10))).firstRefusal ?? false);
    expect(seen).toEqual([...Array(POLICY.limit).fill(false), true, false, false]);
  });
});
