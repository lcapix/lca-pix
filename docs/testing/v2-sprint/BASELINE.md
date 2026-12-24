# V2 sprint: test results before any change

Run on 2026-12-24 at 9ef1e09 (72f7367 plus the commit that turns off Vercel builds), Postgres 18.7, Node 22.24.

| Suite | Passed | Failed | Skipped | Why the failures |
|---|---|---|---|---|
| Unit (`pnpm test`) | 1,680 | 3, and 3 files that do not load | 62 | All need files from the corpus kept outside this repository |
| Database (`pnpm test:db`) | 255 | 0 | 1 | |
| API (`pnpm test:api`) | 2,077 | 0 | 2 | |
| Answers (`pnpm test:answers`) | 20 | 111 | 6 | The corpus, and the local model services on port 8765 |
| Journeys (`pnpm test:journeys`) | 13 | 40 | 9 | The corpus, and the hand scripts kept beside it |
| Types (`tsc --noEmit`) | | 6 errors | | There before this sprint |
| Promise checks (`pnpm test:promises`) | not run | | | They need the corpus and the hand scripts |

Unit files that fail for want of the corpus: `tests/lib/agent/answer.test.ts`, `ground.test.ts`, `payload.test.ts`,
`tests/lib/intake/recommendations.test.ts`.

A gate in this sprint compares with these figures: nothing that passes here may fail later.
