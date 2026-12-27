# V2 sprint, wave 2: the reports and the expert's suggestions together

T6 and T7 merged into `v2-sprint` and run on 2026-12-25 on the machine of BASELINE.md, on commit 985ed281. Each track's hand
answers, sources and limits are in its own file here: [T6.md](T6.md), [T7.md](T7.md).

**Not every pass mark is met, so wave 3 has not been started.**

## Suites

| Suite | After wave 1 | Now | Failures now |
|---|---|---|---|
| Build | passes | passes | |
| Unit | 2,015 passed, 23 skipped | 2,180 passed, 23 skipped | none |
| Database | 343 passed | 378 passed | none |
| API | 2,686 passed, 2 skipped | 2,712 passed, 2 skipped | none |
| Journeys | 128 passed, 2 failed, 2 skipped | 150 passed, 2 failed, 2 skipped | the same two: one opens a held-out file, one needs the Mac's text-reading service |
| Older answer sets | 104 passed, 29 failed, 4 skipped | 104 passed, 29 failed, 4 skipped | the same 29, by name |
| Promise checks, set up by clicks | green | floor 87 (38 of them the new phone check), P1 39, P2 66, P3 100, P4 42, P6 29, T7 18: green | P5 needs the Mac's services: not run on this commit |
| Types | 6 errors | the same 6 | |

## Pass marks

Level 1 is the math against a hand answer. Level 2 is real files of the kind a customer has, from two issuers, dropped by clicks,
one of them sealed until its single run. Level 3, a customer's own files, was not available to anyone here.

| Track | Mark | Measured | Met | Level |
|---|---|---|---|---|
| T6 | 20 inputs' data quality scores equal the hand scores | 60 of 60 scores | yes | 1 |
| T6 | ISO 14067 report: 0 items missing | 43 of 43, on a list made from open sources; the standard itself was not read | yes | 1 |
| T6 | EPD draft: every EN 15804+A2 indicator per stage modelled | 39 of 39 listed for A1 to A3, 17 with a figure, the rest marked not declared; 14 later stages not declared | yes | 1 |
| T6 | EPD figures equal the product page | every figure on 5 products | yes | |
| T6 | Three reads of each report, no wrong figure | 0 wrong at the end in 1,241 checks and on 54 pages | yes, after fixes | |
| T6 | A sealed real file, single run | first file failed (1.334 against 1.953 kg CO2e by hand: the file reader missed "2 pcs"); second file, a motor controller's 42 lines: every amount and 10.683 kg CO2e as by hand, but one sentence counted 29 inputs left out, not 30, and one part had a meaningless name | **no, twice**; no third file was tried | 1 |
| T7 | No figure without a source | 0 in every run | yes | 2 |
| T7 | A missing record: asks for the right one | 20 of 20 made-up plants | yes | 1 |
| T7 | Assessors' recommendations in the top ten: 50.4%, gain clear of zero | engine alone 41.5%; gain +0.5 points (-0.4 to +1.4) | **no**. Run with the model on 2026-12-27: 36.0%, -5.0 points (-7.7 to -2.5), worse than the engine alone (T7.md) | |
| T7 | Savings within a factor of two: 55% | 39.6% (428 of 1,080) | **no**; the model writes no figure, so it cannot move this | |
| T7 | Bad replies refused | 31 of 31 | yes | 1 |
| T7 | Chemical reuse found on DOE plants: 80% | 47.0% (133 of 283); at most 78% could be found from that data | **no** | 1 |
| T7 | Chemical reuse false: at most 5% | 3.1% | yes | 1 |
| T7 | Energy audit reports from two issuers | one issuer, two reports, no wrong figure | **no, one of two** | 2 for one issuer |

## Found by the lead at this gate, and put right

- **On a phone no screen scrolled.** Since the design of 2026-12-04 the page was held to one screen's height, so 22 of 28 screens
  read were cut off under the bar along the bottom. WAVE-1.md's phone pictures show only the first view, so they did not show it.
  All 28 now reach their end. The floor check scrolls every screen on a phone, so it cannot come back unseen.
- On a phone the drawing of a product had no width beside its 380 px panel, and Plant and Public prices ran off the side. They fit now.
- A parts list's amounts with the unit in the cell ("2 pcs", "1 m") are read. A column of marks is never counted in their place.
  14 other real parts lists on the machine read exactly as before.
- "100.0% of its mass" was said beside parts of no known weight. It now says how many parts have no weight.
- After a parameter that moved nothing, "No amount moved." was never shown. It is now.
- From the second closed file, after its run: a count of inputs counts inputs, so two parts with one name are two; "[NoValue]" is
  never a part's name; Records shows a part number of digits as printed, without commas. The run itself stays a failure.
- Figures read from a file that says it is simulated are named so in every report. Before, only what was typed as simulated was.

## A second company, by clicks

Odoo's demo company again: its seven exports dropped on Records of an empty account and confirmed, the products made from them. A
demo company, so it is never level 2.

- The five products cost what they cost by hand and in wave 1: $278.00, $179.91, $10.00, $223.68 and $42.00.
- With no bills, Plan's suggestions show no figure and say "Nothing to work from yet".
- With no carbon counted, the three new reports are "not yet", each with its reason and a link to find factors.
- No server or page error on any screen opened.

## Screens at three sizes

Seven views of the new work at 1440x900, 1024x768 and 390x844: all 21 open, none is wider than the screen. The pictures are kept
outside the repository. On a phone, 29 of 29 screens walked by hand reach their end; before the correction it was 6 of 28.

## New tables and their columns

Both have `org_id` and row-level security, forced.

| Migration | Table | Columns |
|---|---|---|
| 302 | `input_quality_ratings` | rating_id, org_id, item_id, input_key, indicator (technology, place, time), score (1 to 5), reason, rule_score, factor_said, added_by, added_at, ended_by, ended_at |
| 307 | `agent_proposals`, six columns more | change_code, saves_per_year, kg_per_year, cost_once, currency, initiative_id |

307 also lets `agent_proposals` hold two more kinds ("change" and "record") and `agent_runs` one more task ("expert").

## Known limits

- The engine's exam was scored on a slightly older learned table (2 of 5,342 plants in the wrong size group). It was not run again.
- An audit report's measure and the engine's suggestion can name the same change twice on Plan.
- Suggestions come from past factories. The two real sites they were tried on are housing.
- The EPD's climate figure uses another list of factors than the product page's headline. The report says by how much.
- The state typed for a site is not kept, so the ISO report says it is not on record.
- The ISO report's contact and purpose are typed each time and not kept. (Changed on 2026-12-26: they are saved with the product, migrate-308.)
