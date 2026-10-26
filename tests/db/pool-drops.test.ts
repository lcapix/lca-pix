/**
 * The app's pool (lib/db) when the server closes one of its connections, as
 * Neon does when its compute suspends and as a network drop does
 * (57P01, "terminating connection due to administrator command"). pg reports
 * that as an 'error' event; with no listener, Node ends the process. Here the
 * suite's superuser connection closes a pooled connection with
 * pg_terminate_backend:
 *  - idle in the pool: the next query gets a fresh connection;
 *  - checked out inside a transaction: that connection refuses its next
 *    query, gives itself back, and the pool goes on;
 *  - mid-query: the query fails, and the pool goes on.
 * Before the fix each case ended in an uncaught exception, which vitest
 * reports as a failed run.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { closePool, getPool } from '@/lib/db';
import { connect } from './support/db';

type Admin = Awaited<ReturnType<typeof connect>>;
let admin: Admin;
let warn: MockInstance<typeof console.warn>;

beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  warn.mockRestore();
});

beforeAll(async () => {
  admin = await connect();
});

afterAll(async () => {
  await closePool();
  await admin.end();
});

/** Closes one backend and waits until the server no longer lists it. */
async function terminate(pid: number): Promise<void> {
  const [[{ done }]] = await admin.query('SELECT pg_terminate_backend(?) AS done', [pid]);
  expect(done).toBe(1);
  for (let i = 0; i < 100; i++) {
    const [left] = await admin.query('SELECT 1 FROM pg_stat_activity WHERE pid = ?', [pid]);
    if ((left as unknown[]).length === 0) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  // The client reads the server's goodbye on its own socket a moment later.
  await new Promise((r) => setTimeout(r, 100));
}

async function pidOf(conn: { query: (sql: string) => Promise<[any, unknown]> }): Promise<number> {
  const [[{ pid }]] = await conn.query('SELECT pg_backend_pid() AS pid');
  return pid;
}

/** The drop reached lib/db's listener (so it did not reach Node as uncaught), and the pool answers. */
async function poolStillAnswers(): Promise<void> {
  const drops = warn.mock.calls.map(([line]) => JSON.parse(String(line))).filter((l) => l.event === 'db_connection_dropped');
  expect(drops.length).toBeGreaterThan(0);
  // The server's 57P01, or (when a query in flight took that) the socket closing after it.
  for (const d of drops) expect(d.err.message).toMatch(/terminating connection due to administrator command|Connection terminated unexpectedly/);
  const [[{ ok }]] = await getPool().query('SELECT 1 AS ok');
  expect(ok).toBe(1);
}

describe('the pool when the server closes a connection', () => {
  it('drops an idle connection and answers on a fresh one', async () => {
    const conn = await getPool().getConnection();
    const pid = await pidOf(conn);
    conn.release();
    await terminate(pid);
    await poolStillAnswers();
  });

  it('a checked-out connection refuses its next query, goes back, and the pool goes on', async () => {
    const conn = await getPool().getConnection();
    await conn.beginTransaction();
    const pid = await pidOf(conn);
    await terminate(pid);
    await expect(conn.query('SELECT 1')).rejects.toThrow();
    conn.release();
    await poolStillAnswers();
  });

  it('a query in flight fails, and the pool goes on', async () => {
    const conn = await getPool().getConnection();
    const pid = await pidOf(conn);
    // Settled into a value at once, so its rejection is never left unhandled.
    const slow = conn.query('SELECT pg_sleep(30)').then(
      () => 'answered',
      (err: unknown) => err,
    );
    await new Promise((r) => setTimeout(r, 100));
    await terminate(pid);
    expect(await slow).toBeInstanceOf(Error);
    conn.release();
    await poolStillAnswers();
  });
});
