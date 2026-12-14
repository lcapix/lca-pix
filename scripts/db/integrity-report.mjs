#!/usr/bin/env node
/**
 * Referential-integrity and data-sanity checks, shared by the database tests
 * (tests/db/integrity.test.ts) and a read-only report for any LOCAL database.
 *
 *   node --env-file=.env.local scripts/db/integrity-report.mjs            report on DATABASE_NAME
 *   node --env-file=.env.local scripts/db/integrity-report.mjs --db=NAME  report on another local database
 *   ... --rows                                                            also print up to 10 offending rows each
 *
 * Every check is one SELECT (Postgres) that returns the offending rows, so
 * "0 rows" means clean. The report only reads. It refuses any host but
 * 127.0.0.1 / localhost / ::1: run it on a local copy, never on production.
 *
 * kind:
 *   tenant     user data (custom substances). The test suite seeds a small
 *              world and asserts every one is 0. (V1's project, case, step,
 *              flow, run and member checks left with V1's study tables,
 *              doc 18, 2026-12-14.)
 *   reference  library data (substances, factors). Asserted where the
 *              expectation is exact, reported otherwise.
 */
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { isLocalHost } from './migrate.mjs';

/** @type {{ id: string, kind: 'tenant' | 'reference', title: string, audit?: string, sql: string }[]} */
export const INTEGRITY_CHECKS = [
  {
    id: 'custom_substance_without_owner',
    kind: 'tenant',
    title: 'custom substances with no owner, or an owner account that is missing',
    audit: 'FAC-4',
    sql: `SELECT s.substance_id, s.substance_name, s.created_by FROM substances s
            LEFT JOIN account a ON a.id = s.created_by
           WHERE s.is_custom = 1 AND (s.created_by IS NULL OR a.id IS NULL)`,
  },
  {
    id: 'live_factor_with_quarantine_twin',
    kind: 'reference',
    title: "live factor rows that also have a 'QUARANTINE: <method>' twin",
    audit: 'E2',
    sql: `SELECT d.factor_id, d.substance_id, d.category_id, d.method_name, d.geographic_scope, q.factor_id AS quarantined_id
            FROM driver_impact_factors d
            JOIN driver_impact_factors q
              ON q.substance_id = d.substance_id AND q.category_id = d.category_id
             AND q.geographic_scope = d.geographic_scope
             AND q.method_name = 'QUARANTINE: ' || d.method_name
           WHERE d.method_name COLLATE "C" NOT ILIKE 'QUARANTINE%'`,
  },
  {
    id: 'duplicate_factor_keys',
    kind: 'reference',
    title: 'more than one factor row per substance / category / method / scope',
    sql: `SELECT substance_id, category_id, method_name, geographic_scope, COUNT(*) AS n
            FROM driver_impact_factors
           GROUP BY substance_id, category_id, method_name, geographic_scope HAVING COUNT(*) > 1`,
  },
  {
    id: 'factors_missing_substance_or_category',
    kind: 'reference',
    title: 'factor rows whose substance or category is missing',
    sql: `SELECT d.factor_id FROM driver_impact_factors d
            LEFT JOIN substances s ON s.substance_id = d.substance_id
            LEFT JOIN impact_categories ic ON ic.category_id = d.category_id
           WHERE s.substance_id IS NULL OR ic.category_id IS NULL`,
  },
  {
    id: 'substance_empty_category',
    kind: 'reference',
    title: "substances whose category is '' (not a valid ENUM value; legacy seed rows)",
    sql: `SELECT substance_id, substance_name FROM substances WHERE category = ''`,
  },
  {
    id: 'mojibake_text',
    kind: 'reference',
    title: 'factor provenance or substance text that was UTF-8 encoded twice (â€ sequences)',
    // 'â€' is the bytes C3 A2 E2 82 AC: an en or em dash encoded twice.
    sql: `SELECT 'factor' AS what, factor_id AS id FROM driver_impact_factors
           WHERE strpos(source_reference COLLATE "C", 'â€') > 0
          UNION ALL
          SELECT 'substance', substance_id FROM substances
           WHERE strpos(description COLLATE "C", 'â€') > 0
              OR strpos(substance_name COLLATE "C", 'â€') > 0`,
  },
];

// ---------------------------------------------------------------------------
// CLI: read-only report
// ---------------------------------------------------------------------------

async function main(argv) {
  const dbArg = argv.find((a) => a.startsWith('--db='));
  const showRows = argv.includes('--rows');
  const db = {
    host: (process.env.DATABASE_HOST || '127.0.0.1').trim(),
    port: (process.env.DATABASE_PORT || '5432').trim(),
    user: (process.env.DATABASE_USER || 'postgres').trim(),
    password: process.env.DATABASE_PASSWORD || '',
    database: (dbArg ? dbArg.slice('--db='.length) : process.env.DATABASE_NAME || '').trim(),
  };
  if (!db.database) {
    console.error('No database: set DATABASE_NAME or pass --db=NAME.');
    return 2;
  }
  if (!isLocalHost(db.host)) {
    console.error(`Refusing: ${db.host} is not a local host. Restore the data locally and report on that copy.`);
    return 2;
  }
  console.log(`Integrity report for ${db.database}@${db.host}:${db.port} (read-only)\n`);
  const client = new pg.Client({ host: db.host, port: Number(db.port), user: db.user, password: db.password || undefined, database: db.database });
  await client.connect();
  let problems = 0;
  try {
    for (const c of INTEGRITY_CHECKS) {
      const label = `${c.id}${c.audit ? ` [${c.audit}]` : ''}`;
      let rows;
      try {
        ({ rows } = await client.query(c.sql));
      } catch (e) {
        console.log(`  ERROR ${label}: ${e?.message ?? e}`);
        problems++;
        continue;
      }
      const n = rows.length;
      if (n) problems++;
      console.log(`  ${String(n).padStart(6)}  ${label}: ${c.title}`);
      if (showRows && n) {
        for (const row of rows.slice(0, 10)) console.log(`          ${JSON.stringify(row)}`);
        if (n > 10) console.log(`          ... ${n - 10} more`);
      }
    }
  } finally {
    await client.end();
  }
  console.log(`\n${problems} check(s) with findings.`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.error(String(e?.message ?? e));
      process.exit(1);
    },
  );
}
