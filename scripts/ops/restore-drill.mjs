#!/usr/bin/env node
/**
 * The backup and restore drill (V2 Phase 8): a backup is only a backup once
 * it has been restored and found equal.
 *
 *   node scripts/ops/restore-drill.mjs --from=<database> [--pg=docker:<container>|--pg=local] [--out=<dir>] [--keep] [--plant]
 *
 * 1. Takes the source's measure: every table's row count and fingerprint (md5
 *    over every row, in a fixed order, as scripts/db/rehearse.mjs does), the
 *    schema as sorted lines, the migrations applied, the row-level security
 *    policies, and the books' own rule that every entry balances.
 * 2. Backs it up with pg_dump in its custom format (-Fc), timed, to --out.
 * 3. Restores the file into a new database (lcapix_t_restore_*) with
 *    pg_restore, timed: how long a restore takes is the recovery time.
 * 4. Takes the same measure of the restored database: every table, every
 *    fingerprint, the schema, the migrations and the policies must be equal,
 *    and every entry must still balance.
 * --plant deletes one row of the restored copy before it is measured, to show
 * the drill fails when a restore loses data.
 * Prints counts, sizes and times, never row contents. Drops the restored
 * database unless --keep. Exit 0 when every check holds, 1 otherwise.
 *
 * pg_dump and pg_restore must be at least the server's version: --pg=docker:
 * runs them inside the database's own container (the local Postgres here),
 * --pg=local uses the ones on PATH. For Neon, the same drill runs against a
 * local copy of a pg_dump made with a client of Neon's version, and Neon's
 * own point-in-time restore (a branch from a past moment) is checked the same
 * way: measure the branch, measure production at that moment, compare.
 *
 *   node --env-file=<drill env> scripts/ops/restore-drill.mjs --compare
 *
 * --compare measures two databases named by connection URLs and compares them
 * by the same rules, backing up nothing: DATABASE_URL (the Neon branch made
 * from a past moment) and COMPARE_URL (a local restore of the dump taken at
 * that moment). The URLs come from the environment, never the command line;
 * TLS as the URL says (Neon's ?sslmode=require), with the server's
 * certificate verified (DEPLOY_RUNBOOK.md part A.7, B.11).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, statSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { dropDatabase, newName, serverFromEnv } from '../db/fresh.mjs';
import { pgConfigFromUrl } from '../db/migrate.mjs';

const args = process.argv.slice(2);
const opt = (k) => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const from = opt('from');
const via = opt('pg') ?? 'docker:lcapix-pg';
const out = opt('out') ?? path.join(process.env.TMPDIR ?? '/tmp', 'lcapix-restore-drill');
const keep = args.includes('--keep');
const plant = args.includes('--plant');
const compare = args.includes('--compare');
if (!from && !compare) {
  console.error('usage: restore-drill.mjs --from=<database> [--pg=docker:<container>|--pg=local] [--out=<dir>] [--keep]');
  process.exit(2);
}
const server = serverFromEnv();
const log = (s) => console.log(s);
/** A database on the local server by name, or any database by its postgres:// URL (TLS as the URL asks). */
const open = async (database) => {
  const c = new pg.Client(
    /^postgres(ql)?:\/\//.test(database)
      ? pgConfigFromUrl(database)
      : { host: server.host, port: Number(server.port), user: server.user, password: server.password || undefined, database },
  );
  await c.connect();
  return c;
};
/** A URL's host and database, for the log; never its password. */
const label = (database) => {
  if (!/^postgres(ql)?:\/\//.test(database)) return database;
  const u = new URL(database);
  return `${decodeURIComponent(u.pathname.slice(1))}@${u.hostname}`;
};

/** The measure of a database: tables (count, fingerprint), schema lines, migrations, policies, unbalanced entries. */
async function measure(database) {
  const c = await open(database);
  try {
    const names = (await c.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`)).rows.map((r) => r.table_name);
    const tables = {};
    for (const t of names) {
      const r = (await c.query(`SELECT count(*)::int AS n, md5(string_agg(x::text, '|' ORDER BY x::text COLLATE "C")) AS h FROM "${t}" x`)).rows[0];
      tables[t] = { n: r.n, h: r.h };
    }
    const q = async (sql) => (await c.query(sql)).rows.map((r) => Object.values(r).join(' | '));
    const schema = [
      ...(await q(`SELECT table_name, column_name, data_type, is_nullable, column_default, collation_name FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1, 2`)),
      ...(await q(`SELECT rel.relname, con.conname, pg_get_constraintdef(con.oid) FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid JOIN pg_namespace n ON n.oid = rel.relnamespace WHERE n.nspname = 'public' ORDER BY 1, 2`)),
      ...(await q(`SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1, 2`)),
      ...(await q(`SELECT c.relname, t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE NOT t.tgisinternal ORDER BY 1, 2`)),
      ...(await q(`SELECT p.proname, md5(p.prosrc) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' ORDER BY 1, 2`)),
    ];
    const migrations = await q(`SELECT filename, checksum FROM schema_migrations ORDER BY filename`);
    const policies = await q(`SELECT tablename, policyname, qual FROM pg_policies WHERE schemaname = 'public' ORDER BY 1, 2`);
    const forced = await q(`SELECT relname FROM pg_class WHERE relforcerowsecurity ORDER BY 1`);
    const unbalanced = names.includes('journal_lines')
      ? Number((await c.query(`SELECT count(*)::int AS n FROM (SELECT entry_id, currency FROM journal_lines GROUP BY entry_id, currency HAVING sum(debit) <> sum(credit)) x`)).rows[0].n)
      : 0;
    return { tables, schema, migrations, policies, forced, unbalanced };
  } finally {
    await c.end();
  }
}

/** pg_dump or pg_restore, in the database's container or from PATH. */
function pgTool(tool, toolArgs, input) {
  const conn = via.startsWith('docker:') ? ['-U', server.user] : ['-h', server.host, '-p', String(server.port), '-U', server.user];
  const [cmd, cmdArgs] = via.startsWith('docker:')
    ? ['docker', ['exec', ...(input ? ['-i'] : []), via.slice('docker:'.length), tool, ...conn, ...toolArgs]]
    : [tool, [...conn, ...toolArgs]];
  const r = spawnSync(cmd, cmdArgs, { input, maxBuffer: 1 << 30, env: { ...process.env, PGPASSWORD: server.password ?? '' } });
  if (r.status !== 0) throw new Error(`${tool} failed: ${r.stderr?.toString().trim()}`);
  return r.stdout;
}

let failed = 0;
const fail = (s) => {
  failed++;
  log(`FAIL  ${s}`);
};

/** Every check the drill makes, between two measures. */
function compareMeasures(before, after) {
  for (const [name, b] of Object.entries(before.tables)) {
    const a = after.tables[name];
    if (!a) fail(`${name}: missing in the second`);
    else if (a.n !== b.n) fail(`${name}: ${b.n} rows in the first, ${a.n} in the second`);
    else if (a.h !== b.h) fail(`${name}: same count, different rows`);
  }
  for (const name of Object.keys(after.tables)) if (!before.tables[name]) fail(`${name}: only in the second`);
  // A CHECK constraint reads back after a restore with its casts placed
  // differently (Postgres deparses ARRAY['a'::varchar]::text[] as
  // ARRAY[('a'::varchar)::text]): the same rule, so casts and brackets are
  // set aside when constraints are compared.
  const norm = (l) => l.replace(/::(character varying|text)(\[\])?/g, '').replace(/[()\s]/g, '');
  for (const k of ['schema', 'migrations', 'policies', 'forced']) {
    const [b, a] = [before[k].map(norm), after[k].map(norm)];
    const diff = [...b.filter((l) => !a.includes(l)), ...a.filter((l) => !b.includes(l))];
    if (diff.length) fail(`${k}: ${diff.length} line(s) differ, e.g. ${diff[0]}`);
    else log(`  ${k}: equal (${before[k].length})`);
  }
  if (after.unbalanced !== 0) fail(`${after.unbalanced} entries do not balance in the second`);
  else log('  every entry balances');
  log(`  tables: ${Object.keys(before.tables).length} compared, row for row`);
}

if (compare) {
  const first = process.env.DATABASE_URL;
  const second = process.env.COMPARE_URL;
  if (!first || !second) {
    console.error('--compare needs DATABASE_URL (the branch) and COMPARE_URL (the restore it is checked against) in the environment.');
    process.exit(2);
  }
  log(`drill: compare ${label(first)} with ${label(second)}`);
  const a = await measure(first);
  log(`  first: ${Object.keys(a.tables).length} tables, ${Object.values(a.tables).reduce((t, x) => t + x.n, 0)} rows`);
  const b = await measure(second);
  log(`  second: ${Object.keys(b.tables).length} tables, ${Object.values(b.tables).reduce((t, x) => t + x.n, 0)} rows`);
  compareMeasures(a, b);
  log(failed ? `${failed} check(s) failed` : 'every check held');
  process.exit(failed ? 1 : 0);
}
const target = `lcapix_t_restore_${newName().slice('lcapix_t_'.length)}`;
mkdirSync(out, { recursive: true });
const file = path.join(out, `${from}.dump`);
try {
  log(`drill: back up ${from}, restore into ${target}, compare`);
  const before = await measure(from);
  log(`  source: ${Object.keys(before.tables).length} tables, ${Object.values(before.tables).reduce((t, x) => t + x.n, 0)} rows, ${before.migrations.length} migrations, ${before.policies.length} policies, ${before.unbalanced} unbalanced entries`);

  let t = Date.now();
  writeFileSync(file, pgTool('pg_dump', ['-Fc', '-d', from]));
  const dumpSeconds = (Date.now() - t) / 1000;
  log(`  backup: ${(statSync(file).size / 1024).toFixed(0)} KiB in ${dumpSeconds.toFixed(1)} s (${file})`);

  const admin = await open('postgres');
  await admin.query(`CREATE DATABASE "${target}"`);
  await admin.end();
  t = Date.now();
  pgTool('pg_restore', ['--exit-on-error', '--no-owner', '-d', target], readFileSync(file));
  const restoreSeconds = (Date.now() - t) / 1000;
  log(`  restore: ${restoreSeconds.toFixed(1)} s`);

  if (plant) {
    const c = await open(target);
    const [t] = (await c.query(`SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.reltuples > 0 ORDER BY c.reltuples DESC LIMIT 1`)).rows;
    await c.query(`SET session_replication_role = replica`);
    await c.query(`DELETE FROM "${t.relname}" WHERE ctid = (SELECT ctid FROM "${t.relname}" LIMIT 1)`);
    await c.end();
    log(`  planted: one row of ${t.relname} deleted from the restored copy`);
  }
  const after = await measure(target);
  compareMeasures(before, after);
} finally {
  if (keep) log(`kept ${target} and ${file}`);
  else {
    await dropDatabase(target, server).catch(() => {});
    rmSync(file, { force: true });
  }
}
log(failed ? `${failed} check(s) failed` : 'every check held');
process.exit(failed ? 1 : 0);
