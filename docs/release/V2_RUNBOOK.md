# V2: deploying it, step by step

V2 runs on one server of its own and its own Neon database (doc 15 R6.13; decided 2026-12-10: an Oracle Cloud Always
Free Ampere A1 machine, Neon's free plan, D4). V1 (branch `main`) stays as it is, on Vercel and its own database: a
push to `main` redeploys V1, so V2 is never pushed there. Steps marked **(Shreya)** need her accounts, keys or word.

What runs on the server (`deploy/compose.yaml`, all containers): the app (the repository's `Dockerfile`, Next.js's
standalone server), the services (`services/Dockerfile`: OCR, the local model and embeddings, about 2.4 GB of
memory once loaded), Caddy (HTTPS from Let's Encrypt, in front of the app), and a nightly database dump.

Why this host (providers' own pages, read 2026-12-10): the models need about 2.4 GB of memory held loaded. Railway's
free plan gives a service 0.5 GB (its trial 1 GB, for 30 days). Hugging Face's free CPU Spaces have 16 GB, but a
Docker Space there needs a paid subscription, sleeps after 48 hours idle and keeps no disk. Oracle's Always Free A1
gives 2 OCPU and 12 GB. That limit was cut from 4 and 24 in August 2026, and machines over the new limit were
disabled: that is the risk of this choice. If Oracle fails, the same compose file runs on any machine with Docker;
Railway's Hobby plan ($5 a month, use beyond its $5 credit billed) is the paid fallback.

## 0. Before

- R6.12's checks have passed on the commit to deploy (doc 15): the suites, the API suite once more as `lcapix_app`
  (`TEST_AS_APP_ROLE=1`), the gates on a production build that connects as `lcapix_app`, the URL sweep, smoke and load.
- Both images build on an ARM machine: `docker build -t lcapix-app .` and `docker build -t lcapix-services services`.
  Rehearsed on the Mac on 2026-12-10, the whole stack in Docker against a local database as `lcapix_app`, Caddy
  serving `localhost` with its own local certificate (Node trusts it with `NODE_EXTRA_CA_CERTS` pointing at
  `/data/caddy/pki/authorities/local/root.crt`, copied out of the caddy container): health with `rls: true`, http
  sent to https, the URL sweep, smoke in both modes, the settings check inside the image, the first backup and its
  restore drill, the load test on the app container. Results in V2_OPERATIONS.md sections 2, 3 and 7.

## 1. Accounts (Shreya)

- Oracle Cloud: a Free Tier account. Its home region is fixed at sign-up, and Always Free resources are made only
  there: pick the one nearest the plants (for NC and VA, US East, Ashburn).
- Neon: a new project (not V1's).
- Resend: the sending domain verified (its DNS records), an API key.
- The domain, and its DNS.
- Error monitoring: an https endpoint that takes a JSON POST. A Slack or Discord channel's incoming webhook works
  (each report carries `text` and `content`; inferred from their formats, check with a test alert).

## 2. Neon (Shreya)

A new project, Postgres 17 (DR-2), in the region nearest the server. On the free plan: 1 GB of data per project (the
files live in the database, so about four companies at their full 250 MB, inferred), 100 compute-hours a month, and
6 hours of restore history. Leave scale-to-zero on: a compute that never sleeps would use about 180 of the 100 hours
(0.25 CU all month, inferred). For the same reason nothing polls the database often: the containers check
`/api/health?live=1`, which does not touch it, and the uptime monitor checks `/api/health` every 30 minutes, not 5.

## 3. The schema, as the owner on the direct host

The owner's URL is Neon's direct host (no `-pooler`), in a file outside the repository (`<v2 env>`), never committed.
From a checkout of the commit to deploy:

```
node --env-file=<v2 env> scripts/db/baseline.mjs --allow-remote
node --env-file=<v2 env> scripts/db/migrate.mjs --allow-remote
psql "$OWNER_URL" -f db/pg/roles/app-role.sql
psql "$OWNER_URL" -c "ALTER ROLE lcapix_app WITH LOGIN PASSWORD '<new, generated>'"
node --env-file=<v2 env> scripts/db/check-migrations.mjs --force
```

Each remote step asks for the database's name to be typed back. `baseline.mjs` refuses a database that has any table.
The last command must pass. The app's `DATABASE_URL` is then the **pooled** host, as `lcapix_app`, with
`?sslmode=require`; the backup's is the direct host, as the owner.

## 4. The server (Shreya creates it; the rest over SSH)

1. A compute instance: shape `VM.Standard.A1.Flex`, 2 OCPU and 12 GB (the whole Always Free allowance), Ubuntu 24.04
   (aarch64), the default 50 GB boot volume (Always Free storage is 200 GB for boot and block volumes together), her
   SSH public key, a reserved public IP.
2. Ports 80 and 443 open in the subnet's security list (or a network security group). Then on the machine, its own
   firewall: `sudo iptables -L INPUT -n --line-numbers`. If a REJECT comes before any rule for 80 and 443, allow them
   above it (`sudo iptables -I INPUT <its line number> -p tcp -m multiport --dports 80,443 -j ACCEPT`, then
   `sudo netfilter-persistent save`). Not yet checked on a real Oracle machine.
3. Docker Engine and its compose plugin, from Docker's own apt repository (docs.docker.com/engine/install/ubuntu).
4. The code, a checkout of the commit to deploy in `~/lcapix`: `git clone` once it is pushed, or
   `git bundle create v2.bundle v2-harden` on the Mac, copied with `scp`, and cloned from the bundle.

## 5. Settings (Shreya makes the secrets)

```
cd ~/lcapix/deploy
cp production.env.example production.env    # fill in every line, then chmod 600
cp backup.env.example backup.env            # the owner's direct URL, then chmod 600
docker compose --env-file production.env run --rm --no-deps --build app node scripts/ops/env-check.mjs
```

The settings check names what to fix, never a value, and must print "settings: all pass": the database as
`lcapix_app`, the secret keys' format, Resend, error monitoring, the services' token. `JWT_SECRET`,
`LCAPIX_SECRET_KEYS` and `LCAPIX_SERVICES_TOKEN` are made fresh here (the commands are in the file), never V1's or a
test's.

## 6. Domain, mail and Google (Shreya)

- DNS: an A record for the domain to the server's reserved IP. Caddy gets the certificate on its first start, once
  the record resolves and ports 80 and 443 answer.
- Resend: the sending domain verified; `MAIL_FROM` on it.
- Google: register `https://<domain>/api/auth/google` as a redirect URI in LCAPIX's Google OAuth client.
- `app/legal/facts.ts`: set `HOSTING` to the host and the database host before the build, so the legal pages name
  them.

## 7. First start

```
cd ~/lcapix/deploy
LCAPIX_COMMIT=$(git rev-parse --short HEAD) docker compose --env-file production.env up -d --build
docker compose ps        # app, services and caddy healthy; backup running
docker compose logs -f caddy app
```

The first build downloads the models (about 2.5 GB, each file checked against the hub's record) and builds
llama.cpp; later builds reuse both. When the images are built on the server itself, `LLAMA_NATIVE=ON` in
production.env builds llama.cpp for its own CPU.

## 8. Smoke test (from the Mac)

```
SMOKE_INBOX='<you>+lcapix-{n}@<your mail domain>' node scripts/ops/smoke.mjs https://<domain>
```

Health; that row-level security binds (health says `rls: true`, which it does only as `lcapix_app`); the security
headers. Then two throwaway accounts sign up at `SMOKE_INBOX` with `{n}` filled in. Smoke asks for each confirmation
link, pasted from the email; each account sets up its second step and its books, enters the Green Button Alliance's
example bill ($68.27) and reads it in its profit and loss. Neither sees the other's, and each exports and deletes its
organisation. Then a person signs up and sets up books by hand. Sign-up allows 3 accounts an hour from one address:
run it at most once an hour.

Then read `/legal/privacy` and `/legal/security` on the live address: they must name the host, and list exactly the
outside AI services whose keys are set.

## 9. Platform admin

One SQL update, as the owner, for the platform admin's account: `UPDATE account SET account_type = 'admin' WHERE
email = '<their email>'`. No route does it.

## 10. Monitoring

- The error webhook receives a test alert (the throttle sends the same error once per 5 minutes).
- An uptime monitor (UptimeRobot's free plan, or the one chosen in DR-3) checks `https://<domain>/api/health` every 30
  minutes. It answers 503 when the database is down and, in production, when the connection skips row-level
  security.
- The first retention pass runs an hour after start and logs `retention` with its counts
  (`docker compose logs app | grep retention`).
- The first backup is in `deploy/backups/` within a minute of start, and `backups/last-ok` holds the last good one's
  time. A failed backup shows only in `docker compose logs backup`: look at `last-ok` weekly. The dumps are root's
  and readable by root only (each holds every company's records).

## 11. Restore drill

Copy the newest dump to the Mac (on the server, `sudo cp` it to the home folder and `sudo chown` it first; delete
both copies after), restore it into a new local database with a Postgres 18 `pg_restore`, and compare it with a Neon
branch taken at the dump's moment (V2_OPERATIONS.md section 2):

```
DATABASE_URL=<the branch's URL> COMPARE_URL=<the local restore's URL> node scripts/ops/restore-drill.mjs --compare
```

Put both URLs in an env file passed with `--env-file`, not on the command line. Every table must match row for row,
along with the schema, migrations and policies, and every entry must balance.

## 12. Record the deploy

Add a line below: the date, the commit, the migrations applied, who ran it, and the drill's result.

| Date | Commit | Migrations | Who | Restore drill |
|---|---|---|---|---|

## Rolling back

The code: check out the previous commit and run step 7 again (the images rebuild from it). Migrations only go
forward: a bad migration is fixed by a new one. The data: Neon's restore history (6 hours on the free plan), then the
nightly dumps in `deploy/backups/` (14 days).
