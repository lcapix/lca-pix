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

## A second company, by clicks

Odoo's demo company: its seven exports dropped on Records of an empty account, each reading confirmed, the products made from
them. Run on df507957. The answers were worked by hand before the run. A demo company, so it is never level 2.

| What | By hand | On the screen |
|---|---|---|
| Desk Combination | $278.00 | $278.00 |
| Drawer (two lists of the same parts, counted once) | $179.91 | $179.91 |
| Plastic Laminate | $10.00 | $10.00 |
| Table (its top opened down to the ply) | $223.68 | $223.68 |
| Table Kit | $42.00 | $42.00 |
| Carbon of each | none, no item has a factor | "no number, no carbon counted" |
| Journal | 67 rows, $233,541.74 each side, 28 entries balance | the same |

The same five costs came out on 9ef1e09, so the sprint moved none of them. No server or page error on any screen opened.

What it found:

- Site called the company's sales, $50,074.00, the cost of making. A whole ledger adds up to zero, so its unplaced accounts
  always add up to the sales. The same on 9ef1e09. By hand the only cost account is Expenses, $622.27.
  Now Site says the cost is not known yet and that 6 accounts wait; placed as proposed, it says $622.27. The journey test
  held $50,074.00 as the expected figure, which was the fault itself; it now expects "not known", then $622.27.
- Carbon opened with six figures of 0.0 t where nothing was counted. It now says "none counted".

## Screens at three sizes

35 screens at 1440x900, 1024x768 and 390x844, on 9ef1e09 and on df507957. The three addresses missing before are the new
screens. After: all 105 open, none scrolls sideways. On a phone the new Scenarios tab had pushed a product's History tab out of
reach; the row now scrolls. Library's one yes for many items ran off a phone's screen; it now wraps.
