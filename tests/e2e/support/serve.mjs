#!/usr/bin/env node
/**
 * Playwright's webServer for the browser suite.
 *
 *   1. Builds a throwaway database lcapix_t_e2e_<time>_<hex> from nothing with
 *      scripts/db/fresh.mjs (db/pg schema + library + every migration) on the
 *      local Postgres named by DATABASE_HOST/PORT/USER/PASSWORD.
 *      Only 127.0.0.1 / localhost / ::1 are accepted (fresh.mjs refuses others).
 *      E2E_FROM_DB=<local database> starts it as a copy of that database
 *      instead (the production copy the load made), so a journey can run on
 *      real data; the copy is a throwaway like any other.
 *   2. Runs `next dev -p 3120` against it, with outbound network blocked
 *      (block-outbound.cjs) and every third-party key blanked.
 *   3. On SIGTERM / SIGINT (Playwright's gracefulShutdown) or when Next exits,
 *      drops the database. globalTeardown drops it too, so a hard kill of this
 *      process still leaves nothing behind. E2E_KEEP_DB=1 keeps it.
 *
 * Also drops lcapix_t_e2e_* databases left by runs that were killed more than
 * three hours ago (never a younger one: that may be a run in progress).
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFreshDatabase, dropDatabase, listThrowaway, serverFromEnv } from '../../../scripts/db/fresh.mjs';

// Keep in step with support/paths.ts.
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..', '..');
const PORT = Number(process.env.E2E_PORT || 3120);
const ARTIFACTS_DIR = process.env.E2E_ARTIFACTS_DIR || path.join(os.tmpdir(), `lcapix-e2e-${PORT}`);
const STATE_DIR = path.join(ARTIFACTS_DIR, 'state');
const SERVER_STATE = path.join(STATE_DIR, 'server.json');
const DB_PREFIX = 'lcapix_t_e2e_';

const envFile = path.join(REPO_ROOT, '.env.local');
if (existsSync(envFile)) process.loadEnvFile(envFile); // never overrides variables already set

const log = (s) => process.stderr.write(`[e2e serve] ${s}\n`);
const server = serverFromEnv();

// 1. Leftovers from killed runs.
const STALE_MS = 3 * 60 * 60 * 1000;
for (const name of await listThrowaway(server)) {
  const m = new RegExp(`^${DB_PREFIX}([0-9a-z]+)_[0-9a-f]{6}$`).exec(name);
  if (!m) continue;
  const t = parseInt(m[1], 36);
  if (Number.isFinite(t) && Date.now() - t > STALE_MS) {
    await dropDatabase(name, server);
    log(`dropped stale ${name}`);
  }
}

// 2. A fresh database.
const database = `${DB_PREFIX}${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`;
// E2E_FROM_DB: a copy of another local database (the production copy, for the
// release journey) instead of one built from the baseline.
await createFreshDatabase({
  name: database,
  server,
  log,
  ...(process.env.E2E_FROM_DB ? { fromTemplate: process.env.E2E_FROM_DB } : {}),
});
// E2E_AS_APP_ROLE=1 (DEPLOY_RUNBOOK part A.2): the server logs in as the least-privilege role, as production does.
let appLogin = null;
if (process.env.E2E_AS_APP_ROLE === '1') {
  const pg = (await import('pg')).default;
  const c = new pg.Client({ host: server.host, port: Number(server.port), user: server.user, password: server.password || undefined, database });
  await c.connect();
  try {
    await c.query(readFileSync(path.join(REPO_ROOT, 'db', 'pg', 'roles', 'app-role.sql'), 'utf8'));
    // The local test container only; a deployed database sets its own (DEPLOY_RUNBOOK part B.3).
    await c.query(`ALTER ROLE lcapix_app WITH LOGIN PASSWORD 'lcapix-app-local-tests-only'`);
  } finally {
    await c.end();
  }
  appLogin = { user: 'lcapix_app', password: 'lcapix-app-local-tests-only' };
  log(`E2E_AS_APP_ROLE=1: next dev connects as lcapix_app`);
}
mkdirSync(STATE_DIR, { recursive: true });
writeFileSync(SERVER_STATE, JSON.stringify({ database, port: PORT, pid: process.pid, startedAt: new Date().toISOString() }, null, 2));

let dropped = false;
async function dropOnce() {
  if (dropped) return;
  dropped = true;
  if (process.env.E2E_KEEP_DB === '1') {
    log(`E2E_KEEP_DB=1: kept ${database} (drop it with: node scripts/db/fresh.mjs --drop ${database})`);
    return;
  }
  try {
    await dropDatabase(database, server);
    log(`dropped ${database}`);
  } catch (e) {
    log(`could not drop ${database}: ${e?.message ?? e}`);
  }
}

// 3. The dev server. Blank every key that would let the server call out, even
//    if .env.local sets it (Next never overrides a variable that is already set,
//    empty or not).
const blanked = [
  'HF_TOKEN', 'HUGGINGFACE_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY',
  'GOOGLE_CLIENT_SECRET', 'NEXT_PUBLIC_GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_ID',
  'BLS_API_KEY', 'EIA_API_KEY', 'METALS_API_KEY', 'METALPRICE_API_KEY', 'ELECTRICITY_MAPS_API_KEY',
  'EMBER_API_KEY', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'KV_REST_API_URL', 'KV_REST_API_TOKEN',
];
const env = { ...process.env };
for (const k of blanked) env[k] = '';
Object.assign(env, {
  DATABASE_URL: '',
  DATABASE_HOST: server.host,
  DATABASE_PORT: server.port,
  DATABASE_USER: appLogin?.user ?? server.user,
  DATABASE_PASSWORD: appLogin?.password ?? server.password,
  DATABASE_NAME: database,
  JWT_SECRET: process.env.JWT_SECRET || `e2e-only-${randomBytes(16).toString('hex')}`,
  NEXT_PUBLIC_APP_URL: `http://localhost:${PORT}`,
  NEXT_TELEMETRY_DISABLED: '1',
  RATE_LIMIT_STORE: 'memory',
  // A bigger heap: next dev restarts itself ("approaching the used memory
  // threshold") after a few hundred page compiles, and requests hang meanwhile.
  NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --max-old-space-size=8192 --require ${path.join(REPO_ROOT, 'tests/e2e/support/block-outbound.cjs')}`.trim(),
});

const nextBin = path.join(REPO_ROOT, 'node_modules', 'next', 'dist', 'bin', 'next');
log(`next dev -p ${PORT} → ${database}`);
const child = spawn(process.execPath, [nextBin, 'dev', '-p', String(PORT)], {
  cwd: REPO_ROOT,
  env,
  stdio: ['ignore', 'inherit', 'inherit'],
});

let stopping = false;
function stop(signal) {
  if (stopping) return;
  stopping = true;
  log(`${signal}: stopping next dev`);
  if (child.exitCode === null) child.kill('SIGTERM');
  const force = setTimeout(() => {
    if (child.exitCode === null) child.kill('SIGKILL');
  }, 5000);
  force.unref();
}
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => stop(sig));

child.on('exit', async (code, signal) => {
  await dropOnce();
  process.exit(stopping ? 0 : code ?? (signal ? 1 : 0));
});
