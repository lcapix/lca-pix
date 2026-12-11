# The promise checks (doc 17)

One check per promise of the plan, read off the rendered screen in a real browser and compared with the hand work.
The API's JSON is never the thing compared. Plan: `research/v2/redesign/17-test-redefinition-DRAFT.md`.

| Check | The promise | Read on screen | Against |
|---|---|---|---|
| floor | Every screen a person can reach opens | Every page under `app/w`, every `/w` link a screen shows, every product tab | No error page, no console error, no "NaN", "undefined", "cannot be", "could not" (allow list in `checks/floor.mjs`, each with its reason) |
| P1 | A stranger's files lead to cost and kg CO2e per product | Records, Products, the product page, Home, Forecast's first year, the customer pack, History, Recipe, Inventory's sources; and a product built by clicks from the Library (New product, one step, one Library input, Save), its Recipe | The hand script `answer-sets/r5a-abc/r5a-hand.py`; the plant's own parts sheet; the item and amount typed |
| P2 | The ties hold to the cent | Pools, each place's pool and rate, the bills check, Site's tie, Home's split; Site's ledger of where the making cost went, before and after the plant's purchases ledger is dropped and confirmed (its last journey), and the product pages after | The files' own totals and the hand scripts (`r5a-abc`, `purchases/purchases-hand.py`), added up here from the shown figures |
| P3 | One edit moves the same number everywhere | Products, the product page, the map's card, Forecast, Plan, the pack; after each edit and after putting it back | The hand script with the edit (`hand/edit-hand.py`) |
| P4 | The step panel and Inventory edit the model | Step boxes, the panel's rows, Enter, Save, History, Inventory; its last journey drops the plant's four waste manifests and four hauler invoices, answers the density, reads Home's waste line, places the waste and reads Machining's waste row and Home again | The rows' own arithmetic, the hand scripts (`waste/waste-hand.py`) and the P&L file's own line 6130 |
| P5 | Odd files read the same, or say what was not read | Records for each file (and the Review queue it points to), Products for the Odoo companies; the base plant's 31 odd files (`corpus/base-plant-cc0015-odd`) on a company of their own: each file's or tab's kind, lines and totals, and for the 5 that cannot be read as their parent, the agreed words and a question | `tests/answers/expected/<id>.json`; the same content in two forms; each odd file's `<file>.expected.json` |
| P6 | The five tiers and the bottom-up flow stay clear | The As made drawing (boxes by their place on the page), the Plant map, the words on every screen | The patent's five names; the routing's order; the words scan's rules |
| T4 | A fresh plant no gate has used works by clicks (before a release) | ITAC NC0656 (saw blades, NC, FY2021, Shreya's pick 2026-12-10) from an empty company: Records, Site, Carbon, Products, the product page, Plan; Forecast and Reports written down | The record's own cells (ASSESS row 11836, RECC rows 87617 to 87620) and the cited factors, worked in the check's head comment with none of the app's code; `t4-record.md` writes down what it read and what it said |

A part of a check whose feature is not built yet is recorded as "waits on item N", never as a pass.

## Run it

Everything runs on its own stack: a throwaway `lcapix_t_` database, this tree built, a server on 3310 to 3319, all
taken down after. A port counts as free only when nothing answers on it, and no check runs until the server that
answers serves the build just made (its build id), so a check can never read another tree's server. Never port 3300, never another database; the local services on 8765 are only called.

The env file is a gitignored `.env*.local` holding the database connection, `LCAPIX_SECRET_KEYS` (a generated test key,
so the sign-up's second factor works), `MAIL_OUTBOX_DIR` (the local outbox the sign-up link is read from) and
`LCAPIX_SERVICES_URL`. `ANSWERS_CORPUS_DIR` (the corpus) and `LCA_ROOT` (the folder holding `research/` and
`lcapix-ingest/.venv`, for the hand scripts) come from the env file or the shell.

Per change (her lighter rule): the base plant set up through the real routes, signed in as a person, then the check
the change touches.

```bash
node tests/promises/stack.mjs --env .env.tests.local -- --checks floor,P1 --setup routes
```

Before a release: every check, the base plant set up by clicks from an empty company, the Library included.

```bash
node tests/promises/stack.mjs --env .env.tests.local -- --checks floor,P1,P2,P3,P4,P5,P6,T4 --setup clicks
```

T4's two files are outside `corpus/itac` on purpose (so no build session is pointed at them), in
`research/v2/redesign/t4-fresh-plant/files` (or `T4_FILES`); `corpus/SOURCES.md` says how they were assembled.

Against another checkout (a sibling session's branch, or a scratch copy with a forced red), the checks run from here:

```bash
node tests/promises/stack.mjs --env .env.tests.local --app ../some-tree -- --checks floor
```

Order: the checks on the base plant run first in the order given, then the last journeys, P1's (it adds a product),
P2's (the purchases ledger) and P4's (the waste), since each adds to the plant and so waits until the others have read
it as the hand work has it; P4's compares the product before and after the waste, so the purchases before it do not
matter. Then P5 and T4, which sign up their own companies and leave the page signed in as the last of them.

With a server already up: `node tests/promises/run.mjs --checks P2` (it reads `PROMISES_BASE`, default
`http://localhost:3310`). `--headed` shows the browser.

Each run writes `tests/promises/out/<run>/`: `summary.md` (each check's screen figure, hand figure and result),
`result.json`, `screens/` (a screenshot of every screen a check read, and of every failure) and, for P6,
`words-per-screen.json` (the words on each screen, the baseline for item 4). Looking at the screenshots is part of P6.

## Forced reds

Each check must go red on its own fault. They are made in a scratch copy, never in a tree a person works in, and run
with `--app` pointing at it. P4's fault saves on Enter partway through its edit, which leaves product 1 in a state the
later checks do not expect, so P6's fault is judged in a run without P4:

| Check | The fault put in |
|---|---|
| P1 | The Library-item bug b9750a7 fixed: `productExplosion(p, asOf)` without the Library (`lib/workspace/api.ts`). CC0015's Recipe then lists electricity as a part, beside the sheet's parts |
| floor | A syntax error in the Forecast page: `next build` fails, so no check runs |
| P2 | One product's share on Site's tie a cent off (`app/w/site/page.tsx`) |
| P3 | Forecast keeps each product's figure from its first read and never refreshes it after an edit (`lib/forecast/production.ts`). Reading an earlier save does not work as a fault: every saved version carries the latest model unless that product's history is asked for (`lib/workspace/sql.ts`) |
| P4 | Enter in a step's amount saves (`components/lcapix/workspace/product-step-panel.tsx`) |
| P5 | A parts list with groups read as a routing, the 2026-11-10 behaviour (`lib/intake/rules.ts`) |
| P6 | The drawing top down: its `.reverse()` taken out (`components/lcapix/workspace/as-made-drawing.tsx`) |

## The rest of the tests

- `pnpm test`: unit tests of V2 code. `pnpm test:legacy`: the 51 tests of code no V2 screen reaches, listed with their
  evidence in `tests/legacy-not-on-v2.json` (doc 17 T3); out of the per-change and release runs, nothing deleted.
- `pnpm test:journeys`: the API lane. It walks the routes and the data, no page, and is the oracle P1 to P3 lean on.
- `pnpm test:answers`, `test:db`, `test:api`: unchanged.

Passing checks do not make a version demo-ready. Shreya's from-scratch run (R7) does.
