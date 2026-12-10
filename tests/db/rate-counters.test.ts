/**
 * Rate-limit counters in Postgres (migrate-288; doc 15 R6.3, SECURITY_PLAN S7 and S-D4), against the suite's
 * database through a pool, as the app's server processes share it:
 *  - one atomic upsert per check: 40 requests at once on one key with a limit of 10 let exactly 10 through, and the
 *    row counts all 40;
 *  - the window: the next window starts from nothing, and Retry-After is the time to the window's end;
 *  - peek counts nothing;
 *  - the caller is stored as the key's SHA-256 only, never as the email or address;
 *  - rows past their window are deleted by the store's sweep;
 *  - the table refuses a key that is not a hash and a count below one.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { PG_TYPES, runner } from '@/lib/db';
import { PostgresRateLimitStore, hashRateKey, type RateLimitPolicy, type RowsRunner } from '@/lib/rate-limit';
import { connect, rows, testDb } from './support/db';

type Conn = Awaited<ReturnType<typeof connect>>;
let conn: Conn;
let pool: pg.Pool;
let run: RowsRunner;

const MINUTE = 60_000;
const policy = (id: string, limit = 10): RateLimitPolicy => ({ id, limit, windowMs: MINUTE });
// A fixed instant inside a window, so the tests do not straddle a minute.
const T0 = Date.UTC(2026, 11, 9, 12, 0, 10);

beforeAll(async () => {
  conn = await connect();
  const db = testDb();
  pool = new pg.Pool({ host: db.host, port: Number(db.port), user: db.user, password: db.password || undefined, database: db.database, types: PG_TYPES, max: 10 });
  const r = runner(pool);
  run = async (sql, params) => (await r.query(sql, params as any[]))[0] as any[];
  await rows(conn, `DELETE FROM rate_counters WHERE left(policy, 7) = 'dbtest-'`);
});

afterAll(async () => {
  await rows(conn, `DELETE FROM rate_counters WHERE left(policy, 7) = 'dbtest-'`);
  await pool.end();
  await conn.end();
});

describe('rate_counters', () => {
  it('40 requests at once on one key with a limit of 10: exactly 10 allowed, all 40 counted', async () => {
    const store = new PostgresRateLimitStore(run, 60 * MINUTE);
    const p = policy('dbtest-burst', 10);
    const results = await Promise.all(Array.from({ length: 40 }, () => store.hit('dbtest-burst:7', p, T0)));
    expect(results.filter((r) => r.allowed)).toHaveLength(10);
    expect(results.filter((r) => !r.allowed).every((r) => r.remaining === 0 && r.retryAfterMs === 50_000)).toBe(true);
    const [row] = await rows(conn, `SELECT hits FROM rate_counters WHERE policy = 'dbtest-burst'`);
    expect(Number(row.hits)).toBe(40);
  });

  it('the next window starts from nothing; peek counts nothing', async () => {
    const store = new PostgresRateLimitStore(run, 60 * MINUTE);
    const p = policy('dbtest-window', 2);
    expect((await store.hit('dbtest-window:a', p, T0)).remaining).toBe(1);
    expect((await store.hit('dbtest-window:a', p, T0 + 1000)).allowed).toBe(true);
    const third = await store.hit('dbtest-window:a', p, T0 + 2000);
    expect(third.allowed).toBe(false);
    expect(third.retryAfterMs).toBe(48_000);
    expect((await store.peek('dbtest-window:a', p, T0 + 3000)).remaining).toBe(0);
    expect((await store.peek('dbtest-window:a', p, T0 + 3000)).allowed).toBe(false);
    // Another key is untouched, and the next minute is a new window.
    expect((await store.hit('dbtest-window:b', p, T0 + 2000)).allowed).toBe(true);
    expect((await store.peek('dbtest-window:a', p, T0 + MINUTE)).remaining).toBe(2);
    expect((await store.hit('dbtest-window:a', p, T0 + MINUTE)).allowed).toBe(true);
    const counted = await rows(conn, `SELECT hits FROM rate_counters WHERE policy = 'dbtest-window' ORDER BY window_start, hits`);
    expect(counted.map((r) => Number(r.hits))).toEqual([1, 3, 1]);
  });

  it('the caller is stored as the SHA-256 of the key, never as text', async () => {
    const store = new PostgresRateLimitStore(run, 60 * MINUTE);
    const key = 'dbtest-hash:person@example.com';
    await store.hit(key, policy('dbtest-hash'), T0);
    const stored = await rows(conn, `SELECT policy, key_hash, window_start, expires_at FROM rate_counters WHERE policy = 'dbtest-hash'`);
    expect(stored).toHaveLength(1);
    expect(stored[0].key_hash).toBe(hashRateKey(key));
    expect(JSON.stringify(stored)).not.toContain('example.com');
    expect(new Date(stored[0].expires_at).getTime() - new Date(stored[0].window_start).getTime()).toBe(MINUTE);
  });

  it('a hit sweeps away rows whose window has passed', async () => {
    const old = new Date(T0 - 3 * MINUTE).toISOString();
    await rows(conn, `INSERT INTO rate_counters (policy, key_hash, window_start, hits, expires_at) VALUES ('dbtest-sweep', ?, ?::timestamptz - interval '1 minute', 4, ?::timestamptz)`, [hashRateKey('dbtest-sweep:old'), old, old]);
    const store = new PostgresRateLimitStore(run, 0);
    await store.hit('dbtest-sweep:new', policy('dbtest-sweep'), T0);
    let left: any[] = [];
    for (let i = 0; i < 50; i++) {
      left = await rows(conn, `SELECT hits FROM rate_counters WHERE policy = 'dbtest-sweep' ORDER BY hits`);
      if (left.length === 1) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(left.map((r) => Number(r.hits))).toEqual([1]);
  });

  it('refuses a key that is not a hash, and a count below one', async () => {
    const at = new Date(T0).toISOString();
    await expect(rows(conn, `INSERT INTO rate_counters (policy, key_hash, window_start, hits, expires_at) VALUES ('dbtest-check', 'person@example.com', ?::timestamptz, 1, ?::timestamptz + interval '1 minute')`, [at, at])).rejects.toThrow();
    await expect(rows(conn, `INSERT INTO rate_counters (policy, key_hash, window_start, hits, expires_at) VALUES ('dbtest-check', ?, ?::timestamptz, 0, ?::timestamptz + interval '1 minute')`, [hashRateKey('x'), at, at])).rejects.toThrow();
  });
});
