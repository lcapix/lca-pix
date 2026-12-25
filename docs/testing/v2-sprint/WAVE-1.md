# V2 sprint, wave 1: the six tracks together

The first round of T1, T2, T3, T4, T5 and T9 merged into `v2-sprint`, run on 2026-12-25 on the machine of BASELINE.md.
Second rounds of T2 and T3 are not in these figures. Each track's own marks, levels and sources are in its file here.

| Suite | Baseline | Six tracks | Failures |
|---|---|---|---|
| Unit | 1,725 passed, 20 skipped | 1,897 passed, 21 skipped | none; the extra skip is T5's test that needs a folder of real files |
| Database | 255 passed, 1 skipped | 341 passed | none |
| API | 2,077 passed, 2 skipped | 2,686 passed, 2 skipped | none |
| Journeys | 95 passed, 2 failed, 2 skipped | 123 passed, 2 failed, 2 skipped | the same two as the baseline |
| Answers | 104 passed, 29 failed, 4 skipped | 104 passed, 29 failed, 4 skipped | the same 29 as the last run |
| Promise checks | floor 39, P1 39, P2 66, P3 100, P4 42, P6 29: green | floor 49, for ten new screens; the rest the same: green | none. P5 needs a machine with the local services: not run on this code yet |
| Types | 6 errors | 6 errors | |

The API and Answers figures are from the merge (0bdf1d95); the other suites ran again on the changes below.

What the promise checks found after the merge, and what was changed:

- Home (209 words, at most 162) and Plan (201, at most 172) had gone over their word limits. With no bill from a year
  before, Home now lists the bill check under "What is missing" with its reason, in place of a card with nothing to compare.
  Plan's target form opens from "Set a target". Now 162 and 171. The limit is read on a plant with one year of bills: a
  company with two years also sees the bill card, which adds words this check does not count.
- Library showed 35870 kg; now 35,870 kg.
- Reports names the standard EN 15804+A2, which the raw-number rule took for a figure. It is on P6's list of names a screen
  may show, beside ISO 14044.
- The checks press Library's "Use the first match for all 3 items whose material is stated", the button's new wording. They
  still ask for exactly three.
- A long dollar figure on Home ran into the next tile; it is now drawn smaller.
