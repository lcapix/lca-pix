/**
 * GET /api/health: for an uptime monitor and the post-deploy smoke test.
 * Public, cheap (two small reads, given 3 s), never cached. Says whether the
 * database answers, whether row-level security binds the app's connection
 * (R6.12, gap 2: yes only as lcapix_app) and which commit is running; nothing
 * about where the database is, what it holds or which role it is. 200 when
 * healthy; 503 when the database is not, or, in production, when the
 * connection skips row-level security. GET /api/health?live=1 answers 200
 * without the database (liveness, for the container's own check).
 */
import { NextResponse } from 'next/server';
import pool from '@/lib/db';
import { checkAppRole } from '@/lib/ops/app-role';

export const dynamic = 'force-dynamic';

export async function GET(request?: Request) {
  // ?live=1 (R6.13): the container's own check, every 30 s. It answers without touching the database, so it never
  // keeps a database that sleeps when idle (Neon's free plan) awake. The uptime monitor uses the full check.
  if (request && new URL(request.url).searchParams.has('live')) {
    return NextResponse.json({ status: 'live' }, { headers: { 'cache-control': 'no-store' } });
  }
  const started = performance.now();
  let db: 'ok' | 'down' = 'ok';
  let rls: boolean | null = null;
  try {
    await Promise.race([
      (async () => {
        await pool.query('SELECT 1');
        rls = (await checkAppRole()).binds;
      })(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 3000)),
    ]);
  } catch {
    db = 'down';
  }
  // In production the connection must be lcapix_app's; elsewhere (local development, the suites) the owner's is usual.
  const unsafe = db === 'ok' && rls === false && process.env.NODE_ENV === 'production';
  const commit = (process.env.LCAPIX_COMMIT || process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7) || 'local';
  return NextResponse.json(
    {
      status: db !== 'ok' ? 'degraded' : unsafe ? 'unsafe' : 'ok',
      db,
      rls,
      commit,
      ms: Math.round(performance.now() - started),
    },
    { status: db === 'ok' && !unsafe ? 200 : 503, headers: { 'cache-control': 'no-store' } },
  );
}
