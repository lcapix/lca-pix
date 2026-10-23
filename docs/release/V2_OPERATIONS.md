# V2 operations: hosting, backups, load, monitoring, a customer's data

What running V2 for a plant takes (Phase 8, decision D8: our cloud, each organisation kept apart,
wage-level data for the roles the owner names). Each item says what is built, how it is checked, and
what is still to do on the live systems.

## 1. The database role the app connects as

`db/pg/roles/app-role.sql` makes `lcapix_app`: not a superuser, never `BYPASSRLS`, owns nothing. It
reads and writes rows and calls the ledger's functions; it cannot alter or drop a table, trigger or
policy. Under it, row-level security holds on every organisation table even if a query forgets its
`org_id` (`tests/db/isolation.test.ts` runs the ledger under it and finds no row of another
organisation in any of the forced tables).

On Neon, as the database owner (`neondb_owner`), once per database:

```bash
psql "$NEON_OWNER_URL" -f db/pg/roles/app-role.sql
```

Then give it a password (`ALTER ROLE lcapix_app WITH LOGIN PASSWORD '...'`), and set the Vercel
project's `DATABASE_URL` to connect as `lcapix_app`. Migrations keep running as the owner.

## 2. Backups, and the drill that proves them

`scripts/ops/restore-drill.mjs --from=<database>` measures a database (every table's row count and
fingerprint, the schema, the migrations, the policies, that every entry balances), backs it up with
`pg_dump -Fc`, restores the file into a new database with `pg_restore`, measures that, and fails on
any difference. `--plant` deletes one restored row first, to show the drill fails when a restore
loses data. Local run on the database the DB suite leaves behind: 96 tables, 11,605 rows, every check
held; backup 0.3 s, restore 0.6 s.

On Neon: Neon keeps history and restores by branching from a past moment. The drill for it is the
same measure: branch from a moment, measure the branch and a copy of production taken at that moment
(`pg_dump` with a client of Neon's Postgres version, restored locally), and compare. Run it before
the first customer and after any change to the schema.

## 3. Load

`scripts/ops/load-test.mjs` builds a plant through the app's routes (WV0661's year as two utility
bills, an opening made of published examples), then runs `--users` people for `--seconds`, each
looping over the day's reads (trial balance, journal, bills, stock, benchmark, checks, readiness,
forecast, year-end totals), and reports p50, p95 and p99 per route. It runs against a production
build on a throwaway database only. `--target-p95` and `--max-errors` make it fail when over: **the
target is the plant's to set.** Local baseline (production build, local Postgres, 20 people for 60 s):
19,177 reads, no errors, p95 136 ms overall, the forecast slowest at p95 199 ms.

## 4. Error monitoring

Every server error goes through `lib/observability/report.ts` and is logged with `"alert": true`.
Monitoring is on once `ERROR_WEBHOOK_URL` is set in the Vercel project (an https endpoint that takes
a JSON POST: the team chat's incoming webhook, or a monitoring service's HTTP intake). Each report
carries the event, the route and the error's name, message and first frames, emails masked; never
SQL text or a request body. A slow or failing monitor never slows or fails a request. A Vercel log
drain filtered on `"alert":true` works without the variable.

## 5. A customer's data: roles, export, deletion

- Roles: owner (one), admin, accountant (the books, not the organisation), member (projects).
  `POST /api/orgs/members` adds a person by their account's email; only the owner makes an admin.
- Wages: `PUT /api/books/settings {wage_roles, payroll_detail}`, owner only. `payroll_detail:
  'totals'` keeps a payroll journal as totals by account and cost centre, with no line's words.
- Export: `GET /api/orgs/current/export` (owner): every table with the organisation's `org_id`, and
  everything under its projects, as JSON Lines in a ZIP with a manifest of counts; secrets left out.
- Year-end: `GET /api/books/year-end?fiscal_year=YYYY` (owner, admin, accountant): the AICPA Audit
  Data Standards' General Ledger files with their control totals, the fixed-asset schedule and the
  vendors' totals.
- Deletion: `DELETE /api/orgs/current {confirm_name, acknowledge_retention: true}` (owner). Records
  are the plant's to keep for as long as the law asks; **the retention period is to be confirmed with
  an accountant** before the first customer can delete. What was deleted is kept as counts only
  (`org_deletions`).
