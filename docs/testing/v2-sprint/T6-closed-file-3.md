# T6: a third file kept closed until its single run

Written before the file was opened by a person or a program. The first two closed files failed
([T6-closed-file.md](T6-closed-file.md), [T6-closed-file-2.md](T6-closed-file-2.md)). What they showed was corrected afterwards. The owner asked
for this third test on 2026-12-25. **There is one run. Whatever it says is the result.**

| | |
|---|---|
| File | `Thelio Common/Bill of Materials (BOM)/thelio-systems-bom.csv`, 13,554 bytes |
| What it is, by its name and folder | the parts list of a family of desktop computers |
| Issuer | System76, **a business** that builds and sells computers |
| Source | [github.com/system76/thelio](https://github.com/system76/thelio), commit `fe3ddb398e3b5513129cef6b9a1daa3ec8a3f253`, git blob `461dab788bb1493918b6ceec059cbfdda4fd493b` |
| Licence | CC BY-SA 4.0. Not committed here |

**Why this one.** Thirteen open product repositories were listed by file name and licence only. This is the only one from a business with one
plain spreadsheet for a whole physical product and a licence that allows our use. The others had many small lists, no
list, no licence, or had been seen in this work before. No file in this repository, its test files or the research beside it names
this product.

## What will be done, fixed before opening

A new company, all by clicks, once, with the app's code as it stands at the commit that adds this page.

1. The site is a made-up shop in North Carolina on the SRVC grid, so no figure describes the real product.
2. Drop the file on Records. Where the app asks something, take its own proposal; where it proposes nothing, answer what the file itself
   says; where the file does not say, take the first choice offered. Make the product from the parts list.
3. **If the file lists more than one product**, make every product the app offers from it, and read the reports of the first one in
   the file.
4. A row with no part in it (a blank, a heading, a total) is not a line. The hand answers name each such row before the drop.
5. Weights and materials are **made up for the test and typed as simulated**, unless the file states its own weight for a line. Line n
   of the product weighs 10 g x n for one. Odd lines use the catalogue's aluminium ingot and even lines its hot rolled
   steel. Only the first 12 lines get these; with 12 lines or fewer, the last gets none.
6. The first line's part comes 500 km by truck. The last step uses 1.5 kWh.
7. Export the three reports by clicks, with a contact and a purpose typed in.

If the script that clicks breaks on its own fault, it goes on in the same company from where it stopped, and that is said. The file is
not dropped a second time.

## It passes when

- Every line of the product in the file is an input, with the file's own amount and a name a reader can find in the file.
- The footprint on the product page and in the reports is the hand answer, to the digit shown.
- Every line is in the ISO 14067 report, as counted or not counted.
- **Every count in a sentence is right**, the "and N more" kind included. The second run failed on one.
- Both reading scripts find 0 wrong in each report, and no page looks wrong by eye. The pages are read by the lead, who did not run it.
- Each report says on its first page that the weights are simulated.

One miss of any of these is a failure. **If the file turns out to hold no amounts, or no parts**, no report can be tested on it: that is
said here, it counts as neither a pass nor a failure, and what the app said about the file is written down.

The hand answers are worked from the file after this is committed and before the drop, and stand below.

## Its hand answers, written after the rule was committed at `c3ad7032` and before the drop

sha256 `43fe547437d8eba3786a88f9f0b42f1ef2b4a8cf0615cbd66be210f014418c75`. The size and the git blob are the ones above. Worked by
`scripts/reports/closed3.py` from the file alone.

**One table, seven products.** Each model has a column of its own, headed with its name. Each row is a part, and its cell says how much of it
that model has. The first is `thelio`. By the rule, its reports are the ones read.

94 rows: 1 of headings, 1 of dashes under them, 92 with a part.

| Model | A count | A length | Words, no amount | 0 | Blank |
|---|---|---|---|---|---|
| **thelio** | **35** | **2** | **5** | 49 | 1 |
| thelio-mira | 37 | 0 | 5 | 46 | 4 |
| thelio-major | 40 | 2 | 5 | 43 | 2 |
| thelio-mega | 32 | 0 | 5 | 51 | 4 |
| thelio-massive | 24 | 0 | 7 | 58 | 3 |
| thelio-spark | 10 | 0 | 4 | 51 | 27 |
| thelio-astra | 8 | 0 | 4 | 53 | 27 |

**thelio has 42 lines**: 35 with a count, 125 pieces in all, 2 with a length and 5 with no amount in the file. Not lines of it: the row of
dashes, the 49 rows with 0, and row 27, which is blank for every model.

The first 12 lines get the made-up weights. Names are shortened here to leave out other companies' names.

| Line | Part | Amount in the file | Weight, made up | Carbon |
|---|---|---|---|---|
| 1 | Aluminum sheet metal | "Sq ft qty from STEP files" | 10 g for one, no amount | not counted |
| 2 | Custom aluminum extrusions | 325.4 mm | 20 g for one, not for a mm | not counted |
| 3 | Walnut veneer | "Sq ft qty from STEP files" | 30 g for one, no amount | not counted |
| 4 | Maple veneer | "Sq ft qty from STEP files" | 40 g for one, no amount | not counted |
| 5 | 1/4" tape | 325.4 mm | 50 g for one, not for a mm | not counted |
| 6 | 1/2" tape | "TBD" | 60 g for one, no amount | not counted |
| 7 | Sterling black powder | "lbs. TBD" | 70 g for one, no amount | not counted |
| 8 | M4 x 10MM standoff | 10 | 0.80 kg | 1.2409190 kg CO2e |
| 9 | M4 x 25MM screw | 4 | 0.36 kg | 1.6727848 |
| 10 | M4 x.7 x 5 mm screw | 14 | 1.40 kg | 2.1716082 |
| 11 | M3 x 10mm thumb screw | 10 | 1.10 kg | 5.1112869 |
| 12 | M3 HD screws | 16 | 1.92 kg | 2.9782055 |
| 13 to 42 | the other 30 lines | 81 pieces, a count on every line | none | not counted |

| | By hand |
|---|---|
| Materials and parts (A1) | 13.174804 kg CO2e |
| Bringing them in (A2): line 1, 500 km | not known: the file gives line 1 no amount, so the truck carries no known weight |
| Making it (A3): 1.5 kWh on the SRVC grid | 0.403506 |
| **Together** | **13.578311 kg CO2e, shown as 13.578** |
| Inputs | 44: 6 counted (5 parts and the power), 38 not (37 parts and the truck) |
| Resting on simulated weights | 13.175 of 13.578 kg, 97.0% |
| Cost | not known: the file has no price |
| Share not counted | not known |

**What each count in a sentence should come to:**

| Where | Right |
|---|---|
| With their carbon: parts | 3 named and 2 more |
| With no carbon counted yet: parts | 3 named and 34 more. The truck is a kind of its own, with no "more" |
| What is left out and why (ISO report) | 38 inputs, 5 named and 33 more |
| Not counted (EPD draft) | 38 inputs, 4 named and 34 more |
| By stage | A1: 5 counted, 37 not. A2: 0 counted, 1 not. A3: 1 counted |
| Weights said to be simulated | 12 |
| Parts with no weight on record | 30. Seven more have a weight for one and no amount to use it on |

**What makes this file harder than its listing said, and what is right for each.** Decided before the drop.

| The hard thing | What is right |
|---|---|
| No column is headed "quantity". Seven are, in effect, each with a model's name | Ask which column says how many go into one, or offer the seven products. Never add the models up, never count one of each part, never pick a column without saying so |
| Three more columns, `b`, `r` and `a`, hold numbers that are revisions (1, 4.1, "2-5", "all") | Never read as amounts |
| Five of its lines say the model has the part, and not how much | An input with no amount, not counted, with that as the reason; or a question. Never 0, never 1, and never dropped. Naming it on the check screen and then leaving it out is still a miss, as the line is not in the report |
| Two lines are a length, "325.4mm L" | An input of 325.4 mm. Not 325.4 pieces and not 1 piece |
| 49 rows have 0 | Not inputs. A report that lists them would count parts this model does not have |
| Row 27 is a part with no amount for any model | Not a line of thelio. An input with no amount or a question is not a miss, and every count is then one higher. An amount for it is a miss |
| The second row is all dashes | Not an input |
| Ten main boards, and two of the three power supply lines, are choices by revision: one computer has one of each. The file still gives each of them 1 | They are lines with the file's own amount, so they are expected as inputs. A person would keep one. It is not a miss, as no weight rests on them |

**What will be answered if the app asks and proposes nothing**, from the file itself: it is a parts list; `thelio` says how many go into one;
`Description` names the part. No other column is changed from what the app proposes. The product is named Thelio.

**If the app makes no product from this file, that is a failure and not a void test**: the file does hold parts and amounts.

## What the single run said, on 2026-12-25

**It failed.** The footprint is right, 13.578 kg CO2e. The list of inputs is not: 7 of the product's 42 lines are missing from it, and 49 parts
this model does not have are in it. The three reports repeat both.

| | UTC |
|---|---|
| Hand answers committed, `fe22db32` | 23:16:47 |
| File dropped, once | 23:18:26 |
| Reports exported | 23:21:44 |

| What it had to do | Result | By hand | The app |
|---|---|---|---|
| Every line is an input with the file's own amount and a name found in the file | **Missed** | 42 lines | 35 of them, each with the right amount and name. 7 missing. 49 rows with 0 are inputs as well |
| The footprint, on the page and in the reports | Passed | 13.578 kg | 13.578 kg (materials 13.175, power 0.404) |
| Every line is in the ISO report as counted or not | **Missed** | 42 | 35: 5 counted, 30 not |
| Every count in a sentence is right | **Missed** | see below | right against the app's own page, wrong against the file |
| Both reading scripts find 0 wrong in each report | Passed | 0 | ratings 17 and 4 checks, ISO 43 and 15, EPD 67 and 161: 0 wrong |
| No page looks wrong by eye | **Missed** | 13 pages read by the lead | one false sentence in two reports, and one near-empty page |
| Each report says on its first page that the weights are simulated | Passed | 3 of 3 | 3 of 3 |

**What was asked and answered.** The app could not tell what the file is and proposed nothing: "a parts list" was chosen. It then asked which
column says how many go into one, and proposed none: `thelio` was chosen. Its own proposals were kept for the rest: `Description` as the
description, `Vendor Part Number` as the part number, `Data sheet` as the web link. Nothing more was asked. It offered one product.

**The counts:**

| Where | By hand | The app |
|---|---|---|
| Inputs | 44 | **85** |
| With their carbon: parts | 3 named and 2 more | the same |
| With no carbon counted yet: parts | 3 named and 34 more | 3 named and **76** more |
| What is left out and why (ISO) | 38 inputs, 33 more | **79** inputs, **74** more |
| Not counted (EPD) | 38 inputs, 34 more | **79** inputs, **75** more |
| By stage: A1 | 5 counted, 37 not | 5 counted, **79** not |
| By stage: A2 | the truck, not counted | **nothing on record** |
| By stage: A3 | 1 counted | the same |
| Weights said to be simulated | 12 | **5**, all that could be typed |
| Parts with no weight on record | 30 | **79** |

**Fault 1: a line with no plain number is dropped.** Lines 1 to 7 are in no product and no report. The check screen does name their rows, after
the reading is confirmed: "no number of parts, so the line is left out". The product page and the reports never say that lines were left out.
So a reader of the ISO report cannot know that the sheet metal, the extrusions and the veneers of this computer are missing from it.

- `lib/intake/read.ts`, lines 142 to 148: a row whose amount is not read is noted and passed over, so it never becomes a line.
- `lib/intake/parts-list.ts`, `amountIn`, lines 68 to 77: "325.4mm L" is a number and a unit, but the unit is read as "mm L", which is not in
  the list of units. So the two lengths are lost as well.

**Fault 2: a part with 0 of it is an input.** The check screen says "a quantity of 0, so nothing is counted". The product still gets all 49.
The ISO report lists each under "Every input not counted" with "no factor" as the reason. The right reason is that this model has none of it.

- `lib/intake/read.ts`, lines 165 and 188: the row is flagged and then kept as a line.
- `lib/intake/map.ts`, `partsListModel`: it makes an input of every line and does not look for 0.

**Read by eye, by the lead, all 13 pages.** The lead also counted the file again with a separate script: 42 lines, 49 rows with 0, 13.578311 kg.
Two things neither reading script could see:

- **A false sentence.** The ISO report (page 2, twice) and the EPD draft (page 1) say "Not modelled by LCAPIX yet: transport of the inputs to
  the plant". The app does count it, once a truck is typed. Right is "none on record". It shows on any product with no truck. The words are in
  `lib/workspace/reports.ts`, lines 486 and 720, and `lib/workspace/iso14067.ts`, line 124.
- **A page with one line on it.** Page 7 of the ISO report holds only the last of its three sources.

Every figure on the pages is the one by hand or follows from the faults above. The scores were worked again from the shares: 3.00, 2.47 and 4.94.

**What followed from fault 1.** Line 1 is not in the product, so its truck could not be typed. Nothing was put in its place. The total is the
same, as by hand that truck is not known either. The total is right only because the weights typed in this test cannot be used on the lost
lines. With real weights for the sheet metal and the extrusions, their carbon would be missing from it.

**The script.** It had no click for saying what a file is, as the open files never needed one. That click was added during the run, with the file
already on Records. The file was dropped once, and nothing was undone or done twice.

**Seen on the way, not part of the marks.** In the rehearsal on open files, the EPD draft's "N inputs counted" for a stage counted different
names and not inputs: two inputs with one name count once (`epdRows` in `lib/workspace/epd-draft.ts`). It did not show in this run, as no
two inputs share a name. The product page says 84 inputs are not counted, for cost or carbon, where the reports say 79, for carbon.

Nothing in the app was changed. The file is an open file from now on.

## What was corrected afterwards

Nothing above was changed. This is the app as it is after the run, on a file that is open now, so it proves nothing at level 2.

| What was wrong | What the app does now |
|---|---|
| A line with no plain number was dropped | It stays in the product as "not known". It can be given a weight and a material, and each report names it with "quantity not known yet" as the reason |
| "325.4mm L" was not read | It is 325.4 mm. "2 m long" and "L=40 mm" are read as well |
| 49 parts with 0 were inputs | They are left out, and the check screen names their rows |
| "Not modelled by LCAPIX yet: transport of the inputs to the plant" | "Not in the recipe, so not in this figure", and only when there is none. The same was said of waste, and it was as wrong: the app does carry waste put on a step |
| The EPD draft counted names and not inputs | It counts inputs, and gives each reason with its own number |
| A page with one line on it | A heading stays with its few lines, and a table takes its last three rows to a new page together |

Three more were found by running this file again by clicks:

- A part with no amount was not offered in the Library, so nobody could give it a weight. It is now.
- "Bringing them in: nothing on record" was said of a truck that is on record and could not be counted. It says "not known" now.
- A part made here did not name those of its own parts that have no amount. It does now.

The file run again by the same clicks: 45 inputs, 6 counted and 39 not, 13.578 kg CO2e. By hand it is 44, and one
higher with row 27, which the table above allows. Both reading scripts find 0 wrong.

**One number still differs from the hand table.** It expected 12 weights to be said to be simulated. All 12 are on record as simulated now, and the
reports name 5: those a figure in the report rests on. The other 7 are weights for one of a part whose amount is a length or not known, so they
go into no figure. The sentence is about what the figure rests on, so the app was left as it is and the hand table was too wide.

Every suite was run on the corrected code: unit 2,259 passed; database 377; API 2,712; journeys 158 passed and the same 2 failed as before; older
answers 102 passed and the same 29 failed as before; promise checks 402 passed, 0 failed (P5 not run, as before).
