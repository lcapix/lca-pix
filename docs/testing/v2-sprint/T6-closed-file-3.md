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
