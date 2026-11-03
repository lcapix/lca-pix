#!/usr/bin/env node
/**
 * Load the baseline into an empty database (DEPLOY_RUNBOOK.md part A.1): the
 * first step on a new Neon project, before migrate.mjs. fresh.mjs does the
 * same for a local throwaway database; this is the one for a database that
 * already exists and must stay (no create, no drop).
 *
 *   node --env-file=<v2 env> scripts/db/baseline.mjs                 local
 *   node --env-file=<v2 env> scripts/db/baseline.mjs --allow-remote  Neon, as the owner on the direct host
 *
 * - Refuses a database that has any table: it never loads over a schema.
 * - Applies db/pg/000-schema.sql and 001-reference.sql in one transaction and
 *   records both in schema_migrations with their sha256 and baseline = 1, as
 *   fresh.mjs does; a failure leaves the database as it was.
 * - A host other than 127.0.0.1 / localhost / ::1 needs --allow-remote AND the
 *   database name typed back at an interactive prompt, as migrate.mjs asks.
 *
 * Connection: DATABASE_URL, or DATABASE_HOST, DATABASE_PORT, DATABASE_USER,
 * DATABASE_PASSWORD, DATABASE_NAME (DATABASE_SSL=true for TLS).
 */
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { baselineEntries, connectionFromEnv, isLocalHost } from './migrate.mjs';

function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) =>
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    }),
  );
}

/**
 * Apply the baseline to an empty database through `client`. Throws, changing
 * nothing, when a table exists or a file fails.
 * @param {pg.Client} client
 * @param {(s: string) => void} [log]
 */
export async function loadBaseline(client, log = () => {}) {
  const { rows } = await client.query(`SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'`);
  if (rows[0].n > 0) throw new Error(`Refusing: the database already has ${rows[0].n} table(s). The baseline loads only into an empty database.`);
  const files = baselineEntries();
  await client.query('BEGIN');
  try {
    for (const f of files) {
      await client.query(readFileSync(f.path, 'utf8'));
      log(`applied   ${f.filename}`);
    }
    for (const f of files) {
      await client.query('INSERT INTO schema_migrations (filename, checksum, baseline) VALUES ($1, $2, 1)', [f.filename, f.checksum]);
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  }
  return files.map((f) => f.filename);
}

async function main(argv) {
  const allowRemote = argv.includes('--allow-remote');
  const unknown = argv.filter((a) => a !== '--allow-remote');
  if (unknown.length) {
    console.error(`Unknown argument(s): ${unknown.join(' ')}`);
    return 2;
  }
  const conn = connectionFromEnv();
  if (!conn) {
    console.error('DATABASE_NAME (or DATABASE_URL) is not set. Run with: node --env-file=<v2 env> scripts/db/baseline.mjs');
    return 2;
  }
  if (!isLocalHost(conn.host)) {
    if (!allowRemote) {
      console.error(`Refusing to load the baseline into ${conn.database} on non-local host ${conn.host}: pass --allow-remote and confirm.`);
      return 2;
    }
    if (!process.stdin.isTTY) {
      console.error(`Refusing --allow-remote for ${conn.host}: the confirmation must be typed at an interactive terminal.`);
      return 2;
    }
    const answer = await ask(`About to load the baseline into REMOTE host ${conn.host}, database ${conn.database}.\nType the database name to continue: `);
    if (String(answer).trim() !== conn.database) {
      console.error('Confirmation did not match. Nothing was run.');
      return 2;
    }
  }
  const client = new pg.Client(conn.config);
  await client.connect();
  try {
    await loadBaseline(client, (s) => console.log(s));
    console.log(`Baseline loaded into ${conn.database}@${conn.host}. Next: scripts/db/migrate.mjs, then db/pg/roles/app-role.sql.`);
    return 0;
  } catch (e) {
    console.error(String(e?.message ?? e));
    return 1;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(err?.stack || String(err));
      process.exit(1);
    },
  );
}
