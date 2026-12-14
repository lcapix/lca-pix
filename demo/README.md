# LCAPIX V2 on your own computer

This folder runs LCAPIX V2 on your machine with two companies already in it:

- **DEMO base plant CC0015**: a North Carolina plant from a DOE Industrial Assessment Center (ITAC) assessment,
  fiscal year 2023, built from its own files all the way through Pools.
- **Practice plant**: an empty company, for building the same plant yourself from the files in `files/`.

Everything stays on your computer. The database is a copy made on 2026-12-14 from the `v2-commercial` branch.

## What you need

- **Docker Desktop**, running (Mac, Windows or Linux).
- **git** and **Chrome**.
- **An authenticator app** on your phone (Google Authenticator, Microsoft Authenticator, 1Password or similar). The
  app asks every owner for a second factor the first time they sign in.
- Some free disk: the two images came to about 1 GB on the Mac this was tested on (postgres:18 672 MB, the app
  368 MB), and the build needs more while it runs.

## Start it

```bash
git clone --branch v2-commercial https://github.com/lcapix/lca-pix.git
```

```bash
cd lca-pix/demo
```

```bash
docker compose up --build -d
```

The first start builds the app and loads the database once; that is the slow part, and later starts reuse both.
Check that it is up:

```bash
docker compose ps
```

When the `app` line says `healthy`, open **http://localhost:3000** in Chrome.

Port 3000 already in use? Pick another and use the same one every time (it is built into the app):
`LCAPIX_DEMO_PORT=3010 docker compose up --build -d`, then open http://localhost:3010.

## Sign in

| Company | Email | Password |
|---|---|---|
| DEMO base plant CC0015 | `promise-demo-mxnvlpcl-ee82db@example.com` | `-0Z4GgaYfcIJ7a` |
| Practice plant | `promise-practice-mxnvm393-70ccf7@example.com` | `2_MC1wDimIVr7a` |

These two accounts exist only in this copy, on your computer.

The first time each account signs in, the app asks you to **set up a second factor**: press "Show the QR code", scan
it with your authenticator app, type the six-digit code, keep the recovery codes it shows, tick that you kept them,
then Done. After that, signing in asks for the code from the app.

To have both companies open at once, use one normal Chrome window and one Incognito window (each keeps its own
sign-in).

## Walk through CC0015

Sign in as the DEMO account. Every figure below was read off this copy on 2026-12-14.

1. **Home.** $26,135,881.93 spent on making in 2023 and 960.301 t CO2e (scope 1 442.283 t, scope 2
   location-based 518.018 t). Energy is 0.9% of the spend.
2. **Records.** Every file, what it was read as, and what uses it.
3. **Site.** Where every dollar went: $9,107,173.71 in the two products, $4,326,829.43 of unused capacity and
   $12,701,878.79 of materials. The lines add up to the cent.
4. **Site, Carbon tab.** Scope 1 442.3 t, scope 2 location-based 518.0 t and market-based 525.7 t, on the SRVC grid.
5. **Site, Plant map tab.** What comes in on the left (electricity $142,940.17, natural gas $102,130.00, materials
   bought $12,701,878.79), the plant in the middle (Filter line $7,213,090.14; Machining $3,706,284.61 with 39.9% of its
   hours used; Assembly and test $3,506,805.53 with 39.1%; overheads $6,220,913.00), and what goes out on the right.
   Press Fit if it does not all show. Click any box to see what it is made of, down to the account and the file.
   Switch the map from Cost to Carbon for the same boxes in kg CO2e.
6. **Change something and see what moved.** Further down the plant map, set "Share the rest's cost by" to units made
   and press Save keys. "What this edit moved on the map" shows product 1 up $622,091.30 and product 2 down
   $622,091.30, and nothing else. Set it back to machine hours and Save keys to undo it.
7. **Products.** Product 1 costs $99.86 and 12.180 kg CO2e a piece; product 2 costs $149.79 and 19.229 kg. Each one
   opens to its recipe, inventory, results and history.
8. **Plan.** Press "Put them in the plan": 4 cuts from the ITAC recommendations, 33.242 t CO2e a year. Within a $20,000
   budget all four fit, costing $9,845 and saving $8,500 a year.
9. **Forecast.** Energy in 2026 is $245,070.17; by 2030 between $214,973 and $318,514 (2025 dollars).
10. **Reports.** After the plan, 6 of 8 are ready, among them the retailer and CDP pack: scope 1 and 2 of 960.301 t and
    12.636 kg CO2e per piece made.
11. **Library.** Every price and factor, where it comes from, and what uses it.

## Build it yourself in the Practice plant

Sign in as the Practice account. The steps below are the ones the CC0015 company was built with.

1. **Site.** At "Where is your site?": Site name `ITAC CC0015`, State `North Carolina`, Grid region `SRVC`, then
   Save the site.
2. **Records.** Click "Drop files here, or click" and pick these six files from `files/`:
   `CC0015-bills-monthly-simulated.xlsx`, `CC0015-recommendations.xlsx`, `CC0015-production-simulated.xlsx`,
   `CC0015-routing-parts-simulated.xlsx`, `CC0015-profit-and-loss-simulated.xlsx`, `CC0015-payroll-simulated.xlsx`.
   Open each file and confirm its reading. For the monthly bills, post them; the vendor is
   `Utility (the ITAC record does not name it)`.
3. **Products.** Make both products "From BOMs and routings", from the routing and parts workbook.
4. **Library.**
   - Electricity: price `0.0727` per kWh, source `CC0015 FY2023 record: $140,048.17 / 1,925,687 kWh`.
   - Add an item `Natural gas` (energy): price `12.26` per MMBtu, source
     `CC0015 FY2023 record: $102,130 / 8,327 MMBtu`.
   - Natural gas factor: `53.1143` kg CO2e per MMBtu, source
     `EPA GHG Emission Factors Hub, Jan 2025, Table 1 natural gas, AR6`, year 2025, US, secondary.
   - Use the three datasets the Library suggests.
5. **Plant map.** Add a line `Filter line` and put `Machining` and `Assembly and test` under it as operations. Then
   the five drivers:

   | Where | Driver | Basis | What | Where it comes from | Kind |
   |---|---|---|---|---|---|
   | Machining | Machine power | per hour of a step here | Electricity, 43.4 kWh | `SIMULATED: CC0015 FY2023 kWh x MECS 2018 NAICS 332 machine drive 51/124, over 18,240 machining hours` | simulated |
   | Machining | Machinist | per hour of a step here | Rate 26.38 | `BLS OEWS May 2025, North Carolina, machinists (51-4041), mean hourly` | published, 2025 |
   | Assembly and test | Assembler | per hour of a step here | Rate 20.71 | `BLS OEWS May 2025, North Carolina, assemblers and fabricators (51-2090), mean hourly` | published, 2025 |
   | The site | Lighting | per year, standing (no step) | Electricity, 201887 kWh | `SIMULATED: CC0015 FY2023 kWh x MECS 2018 NAICS 332 lighting 13/124` | simulated |
   | The site | Space heating | per year, standing (no step) | Natural gas, 2081.75 MMBtu | `SIMULATED: CC0015 FY2023 MMBtu x MECS 2018 NAICS 332 HVAC 31/124` | simulated |

6. **Pools.** Confirm each file's proposals and use each proposed capacity.

Then compare it with the DEMO company: the figures should match.

This was rehearsed on 2026-12-14 on a fresh copy of this folder, through the same requests these screens send: the
Practice plant came out the same as DEMO to the cent and the gram ($26,135,881.93 spent, 960.301 t CO2e,
$9,107,173.71 in the products).

## The other files

`files/` holds all 30 CC0015 files. Six build the plant (above). The rest are for other parts of the app: the
year's purchases, four waste manifests with their hauler invoices, twelve water and sewer bills, the fixed-asset list,
and the annual and energy records. `files/SOURCES.md` says where each one comes from. The recommendations and the
annual and energy records come from ITAC's public record; every other file is **simulated** from it, says so in its
name and first cell or page, and the screens say so too.

## Stop, start again, start over

```bash
docker compose stop
```

```bash
docker compose up -d
```

To throw away every change and go back to the copy (this also removes the second factors you set up):

```bash
docker compose down -v
```

## Good to know

- **Emails.** Nothing is sent. Invitations and sign-up links are written inside the app's container; list them with
  `docker compose exec app ls /tmp/mail-outbox` and read one with `docker compose exec app cat /tmp/mail-outbox/<name>`.
- **Not in this copy:** Magic Insights and the plant-map drawing agent (both need a model key), Google sign-in, and
  the services for scans and typed choices (OCR, a small local model and name matching; `deploy/compose.yaml` builds
  them). The six files above read without them; a file that needs them says so and reads nothing.
- **Old pages:** `/guide/api-reference` and the API card on `/docs` still list V1 endpoints that are gone.
- **Database connection:** the app connects as the database owner, so the health check reports row-level security as
  off. The production setup (`deploy/`) connects as `lcapix_app`, where it is on.
- **Something wrong?** `docker compose logs app` shows the app's log.
