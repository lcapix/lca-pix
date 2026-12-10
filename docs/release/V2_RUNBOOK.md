# V2: deploying it, step by step

V2 (branch `v2-commercial`) runs on its own Vercel project and its own Neon database. V1 (branch `main`) stays as it
is, on its own project and database. This is part B of the plan's runbook (`~/lca/research/v2/DEPLOY_RUNBOOK.md`),
kept next to the code. A person runs it, in this order: the database, then the project's settings, then the first
build.

## 0. Before

- The pre-online run has passed on the commit to deploy: types, unit, database and API suites, the build, the nine
  browser journeys; the API suite once with `TEST_AS_APP_ROLE=1` and the journeys with `E2E_AS_APP_ROLE=1` (the app as
  `lcapix_app`, so row-level security holds as it will in production); the restore drill; the load test; one
  accessibility report.
- Decided: the Neon plan (DR-1), Postgres 17 (DR-2), monitoring (DR-3), the domain (DR-4), preview databases (DR-5).

## 1. Accounts

A Vercel Pro team for the commercial project (Hobby is for non-commercial use). The domain.

## 2. Neon

A new project in AWS us-east-1, Postgres 17, the plan decided in DR-1, scale-to-zero off.

## 3. The schema, as the owner on the direct host

The owner's URL is Neon's direct host (no `-pooler`), in a file outside the repository (`<v2 env>`), never committed:

```
node --env-file=<v2 env> scripts/db/baseline.mjs --allow-remote
node --env-file=<v2 env> scripts/db/migrate.mjs --allow-remote
psql "$OWNER_URL" -f db/pg/roles/app-role.sql
psql "$OWNER_URL" -c "ALTER ROLE lcapix_app WITH LOGIN PASSWORD '<new, generated>'"
node --env-file=<v2 env> scripts/db/check-migrations.mjs --force
```

Each remote step asks for the database's name to be typed back. `baseline.mjs` refuses a database that has any table.
The last command must pass.

## 4. The Vercel project

Import the GitHub repository. Production Branch `v2-commercial`; Node 22 (`package.json` engines); functions in
`iad1` (`vercel.json`). On V1's project, set its Ignored Build Step so it never builds `v2-commercial` previews with
V1's environment. `pnpm deploy:v1` (V1's alias to `lcapix.vercel.app`) refuses to run outside `main`.

## 5. Environment variables (Production)

See `.env.example` for every variable the code reads.

- `DATABASE_URL`: Neon's pooled host, as `lcapix_app`, with `?sslmode=require`.
- `JWT_SECRET`: new, 64 random bytes, never V1's.
- `NEXT_PUBLIC_APP_URL`: the domain, no trailing slash. Set before the first build (it is built in).
- `ERROR_WEBHOOK_URL`: https, per DR-3.
- Optional: `NEXT_PUBLIC_GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, `HF_TOKEN`, `UPSTASH_REDIS_REST_URL` and
  `UPSTASH_REDIS_REST_TOKEN`.
- `RESEND_API_KEY` and `MAIL_FROM` (a sender on a domain verified at Resend): sign-up and password reset send links,
  and answer 503 without them (doc 15 R6.5). Never `MAIL_OUTBOX_DIR` in production.
- Optional, SAP: `SAP_BASE_URL` with `SAP_API_KEY` (or `SAP_USER` and `SAP_PASSWORD`), and `SAP_ORG_ID`, the one
  company the connection belongs to (doc 15 R6.9). Without `SAP_ORG_ID` production treats SAP as not connected.
- Then check them: `node scripts/ops/env-check.mjs` with the production settings loaded. It names what to fix, never a
  value, and must print "settings: all pass".
- Preview deployments get their own database through Neon's Vercel integration (DR-5), never the production URL.

## 6. Domain and Google

Add the domain in Vercel and its DNS record (an A record for an apex, the project's CNAME for a subdomain). Register
`https://<domain>/api/auth/google` as Google's redirect URI; Google sign-in works only on that host.

## 7. First deploy

Push `v2-commercial`. The build's database check (`vercel-build` runs `check-migrations.mjs` first) must pass.

## 8. Smoke test

```
node scripts/ops/smoke.mjs https://<domain>
```

Health and the security headers; two throwaway accounts sign up, set up their books, enter the Green Button
Alliance's example bill ($68.27) and read it in their profit and loss; neither sees the other's; each exports and
deletes its organisation. Then a person signs up and sets up books by hand. Sign-up allows 3 accounts an hour from
one address: run the smoke test at most once an hour.

## 9. Platform admin

One SQL update, as the owner, for the platform admin's account: `UPDATE account SET account_type = 'admin' WHERE
email = '<their email>'`. No route does it.

## 10. Monitoring

The webhook receives a test alert; UptimeRobot (or the monitor chosen in DR-3) watches `/api/health` every 5 minutes.

## 11. Restore drill on Neon

Take a dump of production with a client of Neon's version, and note the moment. Branch production from that moment in
Neon. Restore the dump into a local database. Then compare the branch with the restore:

```
DATABASE_URL=<the branch's URL> COMPARE_URL=<the local restore's URL> node scripts/ops/restore-drill.mjs --compare
```

Put both URLs in an env file passed with `--env-file`, not on the command line. Every table must match row for row,
along with the schema, migrations and policies, and every entry must balance.

## 12. Rate limit at the edge (optional)

One Vercel WAF rule by IP. It's a setting, not code, and worth having while the per-route limits wait for the later
security stage.

## 13. Record the deploy

Add a line below: the date, the commit, the migrations applied, who ran it, and the drill's result.

| Date | Commit | Migrations | Who | Restore drill |
|---|---|---|---|---|

## Rolling back

Vercel's Instant Rollback returns the code only. Migrations only go forward: a bad migration is fixed by a new one.
Neon's restore history (DR-1) is the last resort for data.
