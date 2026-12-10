# V2 operations: hosting, backups, load, monitoring, retention, a customer's data

What running V2 for a plant takes (Phase 8, decision D8: our cloud, each organisation kept apart,
wage-level data for the roles the owner names; brought up to date at doc 15 R6.12). Each item says
what is built, how it is checked, and what is still to do on the live systems. The host is chosen at
R6.13 (not Vercel); nothing here depends on which one.

## 1. The database role the app connects as

`db/pg/roles/app-role.sql` makes `lcapix_app`: not a superuser, never `BYPASSRLS`, owns nothing. It
reads and writes rows and calls the ledger's functions; it cannot alter or drop a table, trigger or
policy. Under it, row-level security holds on every organisation table even if a query forgets its
`org_id` (`tests/db/isolation.test.ts` runs the ledger under it and finds no row of another
organisation in any of the forced tables).

As the database owner, once per database:

```bash
psql "$OWNER_URL" -f db/pg/roles/app-role.sql
```

Then give it a password (`ALTER ROLE lcapix_app WITH LOGIN PASSWORD '...'`, made by the owner of the
deployment) and set the app's `DATABASE_URL` to connect as `lcapix_app`. Migrations keep running as
the owner.

How it is held (R6.12, gap 2):

- `node scripts/ops/env-check.mjs` fails when `DATABASE_URL` (or `DATABASE_USER`) is anyone else.
- `GET /api/health` answers `rls: true` only when the connection's role is neither a superuser nor
  `BYPASSRLS`; in production a connection that skips it answers **503 `unsafe`**, so the host's health
  check and the uptime monitor both see it. It never names the role.
- At start, a production server that finds its connection skipping row-level security reports it to
  error monitoring (`db.role_skips_rls`).
- `node scripts/ops/smoke.mjs https://<domain>` fails unless health says `rls: true`.
- The whole API suite runs as `lcapix_app` with `TEST_AS_APP_ROLE=1`: 80 files, 3,128 passed and 1 skipped (the
  owner-only case of the 503) on 2026-12-10. The gates ran against a production build connected as `lcapix_app` the
  same night, and smoke passed its row-level security step.

## 2. Backups, and the drill that proves them

`scripts/ops/restore-drill.mjs --from=<database>` measures a database (every table's row count and
fingerprint, the schema, the migrations, the policies, that every entry balances), backs it up with
`pg_dump -Fc`, restores the file into a new database with `pg_restore`, measures that, and fails on
any difference. `--plant` deletes one restored row first, to show the drill fails when a restore
loses data. Local run on the database the DB suite leaves behind: 96 tables, 11,605 rows, every check
held; backup 0.3 s, restore 0.6 s.

In production (R6.13, Neon's free plan) there are two layers. Neon's own history covers the last 6
hours: restore or branch to a moment in it. Behind that, the `backup` container (`deploy/backup.sh`)
dumps the whole database as the owner with `pg_dump -Fc` once a day into `deploy/backups/` on the server,
keeps 14 days, and writes the last good time to `backups/last-ok`. The dumps are root's, readable by
root only, because each holds every company's records: copy one off with sudo. A failed dump shows only
in `docker compose logs backup`, so read `last-ok` weekly. A deleted company's rows survive in the
dumps for those 14 days; the privacy page says copies "age out".

Prove a dump by restoring it into a new local database and comparing it with its source:
`node --env-file=<drill env> scripts/ops/restore-drill.mjs --compare`, with `DATABASE_URL` the source
(in production, a Neon branch taken at the dump's moment) and `COMPARE_URL` the restore. Rehearsed on
2026-12-10 with the containers on the Mac: the backup container's first dump (4.5 MB) restored with
`pg_restore` from the postgres:18 image into a new database, and compared with its source: 142 tables
and 109,755 rows row for row, schema, migrations, 99 policies and their forcing equal, every entry
balancing. Run it before the first customer and after any change to the schema.

## 3. Load

`scripts/ops/load-test.mjs` builds a plant through the app's routes (WV0661's year as two utility
bills, an opening made of published examples), then runs `--users` people for `--seconds`, each
looping over the day's reads (trial balance, journal, bills, stock, benchmark, checks, readiness,
forecast, year-end totals), and reports p50, p95 and p99 per route. It runs against a production
build on a throwaway database only. `--target-p95` and `--max-errors` make it fail when over: **the
target is the plant's to set.** Local baseline (production build, local Postgres, 20 people for 60 s):
19,177 reads, no errors, p95 136 ms overall, the forecast slowest at p95 199 ms.

It spreads its people over made-up `x-forwarded-for` addresses, so the per-address limits do not
throttle it. Caddy (R6.13) discards a client's own `x-forwarded-for` and sends the real one: checked on
2026-12-10, a sign-in failure sent with a forged address was logged under the real peer. So through
Caddy the load test stops at the sign-up limit, as any one address should. Run it against the app
container directly (`127.0.0.1` only): on 2026-12-10, 5 people for 20 s gave 1,267 requests, no
errors, p95 253 ms, with the app container at 315 MB.

## 4. Error monitoring

Every server error goes through `lib/observability/report.ts` and is logged with `"alert": true`.
Monitoring is on once `ERROR_WEBHOOK_URL` is set (an https endpoint that takes a JSON POST; the
settings check requires it). Each report carries one plain line as `text` (what a Slack incoming
webhook posts) and as `content` (what a Discord one posts), and then the event, the route and the
error's name, message and first frames, with emails masked. It never carries SQL text or a request
body. Since R6.12 it is throttled: the same error goes once every 5 minutes, and at most 30 reports
go in a minute. What was held back is counted on the next report (`held_back`). A slow or failing
monitor never slows or fails a request. A host log drain filtered on `"alert":true` works without the
variable.

That Slack and Discord take this body is read from their webhook formats (inferred). It is not yet
sent to either: send one test alert at R6.13.

## 5. A customer's data: roles, export, deletion

- Roles: owner (one), admin, accountant (the books, not the organisation), member (projects).
  People join only by invitation (R6.6): `POST /api/orgs/invitations` emails a link that lasts 7
  days; the person accepts it signed in as that address. Only the owner invites an admin.
- Wages: `PUT /api/books/settings {wage_roles, payroll_detail}`, owner only. `payroll_detail:
  'totals'` keeps a payroll journal as totals by account and cost centre, with no line's words.
- Export: `POST /api/orgs/current/export {password}` (owner, R6.10): every table with the
  organisation's `org_id`, and everything under its projects, as JSON Lines in a ZIP with a manifest
  of counts; secrets left out. `GET` answers 405.
- Year-end: `GET /api/books/year-end?fiscal_year=YYYY` (owner, admin, accountant): the AICPA Audit
  Data Standards' General Ledger files with their control totals, the fixed-asset schedule and the
  vendors' totals.
- Deletion: `DELETE /api/orgs/current {confirm_name, acknowledge_retention: true, password}` (owner,
  R6.10). Records are the plant's to keep for as long as the law asks; **the retention period is to be
  confirmed with an accountant** before the first customer can delete. What was deleted is kept as
  counts only (`org_deletions`).
- A person's own account: no route deletes it yet. The privacy page says it is done on request.

## 6. What is kept, and for how long (R6.12)

`lib/ops/retention.ts` runs once a day in each production server (scheduled in `instrumentation.ts`:
the first pass an hour after start). An advisory lock (7238) makes it run on one server at a time. It
deletes, in one transaction:

| Table | Goes when |
|---|---|
| `security_events` | over a year old (the table's own trigger refuses anything younger) |
| `auth_sessions` | 30 days after it ended (signed out, replaced, or past its 24 hours) |
| `auth_tokens` | 30 days after it was used or expired (email links, sign-in tickets, passkey set-up) |
| `org_invitations` | 30 days after it was accepted, declined, cancelled or expired |
| `rate_counters` | once its window is over |

A company's records are never touched. The counts are logged as `retention`, and a failed pass goes to
error monitoring (`retention.failed`); the next day tries again. Checked by
`tests/api-real/security/retention.test.ts`, as the owner and as `lcapix_app`.

## 7. The services (OCR, the local model, embeddings)

`~/lca/lcapix-services/serve.py` holds about 2.4 GB of models in memory and listens on this machine
only by default. On a server of its own (R6.12), `LCAPIX_SERVICES_TOKEN` (at least 32 characters, the
same value on the app) makes it answer only requests that carry it (401 otherwise, compared in
constant time), and `LCAPIX_SERVICES_HOST=0.0.0.0` lets it listen beyond the machine. It refuses to
start with a wide host and no token. The app sends the token from `lib/services/client.ts`, and the
settings check asks for it whenever `LCAPIX_SERVICES_URL` is off this machine. Checked by hand on
2026-12-10 on port 8766: no token, or a wrong one, got 401; the right one got 200 on /health and
/embed; a wide host without a token exited 1.

In production it runs from `services/` (R6.13): the same `serve.py`, the same package versions pinned
to every sha256 PyPI publishes for them, the models checked against the hub's own record at image
build. The container gets only its token. Compared with the Mac's copy on 2026-12-10, on the first
page of two corpus PDFs (`sds/nydot_coating_msds.pdf`, `epd/thyssenkrupp_hot_rolled_steel_coil_epd.pdf`):
OCR gave the same 137 boxes in the same places, embeddings of 32 of those lines agreed to a cosine of
0.99996 or more, and the model's two choices were the same. On the CPU in Docker a choice took 10 to
13 s against 1.5 to 4.7 s on the Mac's GPU; the app waits up to 120 s for one, and a timed-out choice
leaves that field unproposed. Speed on the server's 2 cores is not yet measured. With all three models
used, the container held 1.0 GB (the model file is mapped from disk, so the page cache is not counted).

## 8. The legal pages

`/legal/privacy` and `/legal/security` list the outside AI services from the settings that switch them
on (`app/legal/facts.ts`, read at request time): Anthropic when `ANTHROPIC_API_KEY` is set, Hugging
Face when `HF_TOKEN` is. At R6.13, fill in `HOSTING` in `app/legal/facts.ts` with the host and the
database host. Until then the pages say the host is named before the service opens.
