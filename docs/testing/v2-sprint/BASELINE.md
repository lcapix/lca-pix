# V2 sprint: test results before any change

Run on 2026-12-24 on the code of 9ef1e09 (72f7367 plus the commit that turns off Vercel builds), Postgres 18.7, Node
22.24, with the test files kept outside this repository beside it. This replaces a first run made without those files.

| Suite | Passed | Failed | Skipped | Why the failures |
|---|---|---|---|---|
| Unit (`pnpm test`) | 1,725 | 0 | 20 | |
| Database (`pnpm test:db`) | 255 | 0 | 1 | |
| API (`pnpm test:api`) | 2,077 | 0 | 2 | |
| Answers (`pnpm test:answers`) | 104 | 29 | 4 | 19 open a held-out file, which stays sealed; 10 need the local services on port 8765 |
| Journeys (`pnpm test:journeys`) | 95 | 2 | 2 | 1 opens a held-out file; 1 needs the local services |
| Promise checks (`pnpm test:promises`), base plant set up by clicks | 6 checks green: floor 39, P1 39, P2 66, P3 100, P4 42, P6 29 | P5 | | P5 cannot finish here: it needs the local services. On a machine that has them, at 9ef1e09: 161 passed, 0 failed |
| Types (`tsc --noEmit`) | | 6 errors | | There before this sprint |

The database and API figures are from the first run: neither suite reads the outside files.

Cannot run here:

- Held-out files: 19 tests in `tests/answers/intake.test.ts`, and happy path 3 in `tests/journeys/happy-paths.test.ts`.
- Local services: `tests/answers/services.test.ts` (3), `matching.test.ts` (2), `documents.test.ts` (5: the two scans,
  and three tests that read the results of the scans), and the Grainger scan in `tests/journeys/happy-paths.test.ts`.
- Promise check P5 (local services): run on another machine, see the table. P5 compares the Odoo products' cost only; none of
  the five has a carbon figure at 9ef1e09.
- Promise check T4: its fresh plant's files are kept sealed, so it was not run.

A gate in this sprint compares with these figures: nothing that passes here may fail later.
