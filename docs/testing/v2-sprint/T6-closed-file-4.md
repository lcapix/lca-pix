# T6: a fourth file kept closed until its single run

Written before the file was opened by a person or a program. The first three closed files failed
([T6-closed-file.md](T6-closed-file.md), [T6-closed-file-2.md](T6-closed-file-2.md), [T6-closed-file-3.md](T6-closed-file-3.md)). What
they showed was corrected afterwards. The owner asked for this fourth test on 2026-12-25. **There is one run. Whatever it says is the result.**

| | |
|---|---|
| File | `OT-One Pro BOM .xlsx`, 13,136 bytes |
| What it is, by its name and place | the parts list of a laboratory robot |
| Issuer | Opentrons, **a business** that builds and sells laboratory robots |
| Source | [github.com/Opentrons/otone_hardware](https://github.com/Opentrons/otone_hardware), commit `5488af883a50c170301a0c1845abd50a51b9dfb3`, git blob `1094370ac4cd2ae4cf1c9fc3b0cc856646d33401` |
| Licence | Apache 2.0. Not committed here |

**Why this one.** 68 open hardware repositories were listed by file name and licence only. This is the only one with a parts list that is a
business's, is for a whole machine and not a circuit board, is in a file type the app reads (.csv, .xlsx or .xls), and has a licence that
allows our use. Ultimaker's printer met all but the last: its licence bars commercial use. Mycroft, bq and SeeMeCNC publish theirs as .ods, which
the app does not read. The same folder holds an older model's list, `OTOne_BOM.xls`; the newer file type was taken, and the older one stays
closed. No file in this repository, its test files or the research beside it names this company or this product.

## What will be done, fixed before opening

A new company, all by clicks, once, with the app's code as it stands at the commit that adds this page.

1. The site is a made-up shop in North Carolina on the SRVC grid, so no figure describes the real product.
2. Drop the file on Records. Where the app asks something, take its own proposal; where it proposes nothing, answer what the file itself
   says; where the file does not say, take the first choice offered. Make the product from the parts list.
3. **If the file lists more than one product**, make every product the app offers from it, and read the reports of the first one in
   the file.
4. A row with no part in it (a blank, a heading, a total) is not a line. The hand answers name each such row before the drop.
5. **A part with no amount in the file is a line**, with its amount not known. **A part with an amount of 0 is not a line.**
6. Weights and materials are **made up for the test and typed as simulated**, unless the file states its own weight for a line. Line n
   of the product weighs 10 g x n for one. Odd lines use the catalogue's aluminium ingot and even lines its hot rolled
   steel. Only the first 12 lines get these; with 12 lines or fewer, the last gets none.
7. The first line's part comes 500 km by truck. The last step uses 1.5 kWh.
8. Export the three reports by clicks, with a contact and a purpose typed in.

If the script that clicks breaks on its own fault, it goes on in the same company from where it stopped, and that is said. The file is
not dropped a second time.

## It passes when

- Every line of the product in the file is an input, with the file's own amount and a name a reader can find in the file.
- The footprint on the product page and in the reports is the hand answer, to the digit shown.
- Every line is in the ISO 14067 report, as counted or not counted, and for the right reason.
- **Every count in a sentence is right**, the "and N more" kind included.
- Both reading scripts find 0 wrong in each report, and no page looks wrong by eye. The pages are read by the lead, who did not run it.
- Each report says on its first page that the weights are simulated, and names every one that a figure in it rests on. (The third test's hand
  table expected the unused ones as well. That was too wide, and it is set right here before this file is opened.)

One miss of any of these is a failure. **If the file turns out to hold no amounts, or no parts**, no report can be tested on it: that is
said here, it counts as neither a pass nor a failure, and what the app said about the file is written down.

The hand answers are worked from the file after this is committed and before the drop, and stand below.

## Its hand answers, written after the rule was committed at `a35f70bb` and before the drop

sha256 `911321fe959369491a1908582cb70939fa3a296abc64ad68716ec4c1eec14026`. The size and the git blob are the ones above. Worked by
`scripts/reports/closed4.py` from the file alone, and counted a second time from the file's own XML: the same lines, pieces and total.

**One product, on the first of two sheets.** The headings are on its second row: section, type, part name, quantity, drawing, description.
The second sheet lists 15 names of screws and inserts under "Overall Quantity" and gives no quantity for any of them. It is a total that was
never filled in. Every name on it is on the first sheet already, so no row of it is a line and it is not a second product.

| First sheet: 108 rows | |
|---|---|
| **Lines** | **101**: 100 with a count, 383 pieces in all, and 1 with no amount (row 54, 3D Printed Z Holder) |
| Not lines | 7: row 2 has the headings; rows 1, 13 and 25 are blank; rows 38, 63 and 92 hold only the name of a section |
| With 0 | none |

The first 12 lines get the made-up weights. The file states no weight for any part.

| Line | Row | Part | Amount in the file | Weight, made up | Carbon |
|---|---|---|---|---|---|
| 1 | 3 | Corner Angle L-Bracket | 4 | 0.04 kg | 0.1858650 kg CO2e |
| 2 | 4 | Lrg. M5 Inserts | 8 | 0.16 kg | 0.2481838 |
| 3 | 5 | M5 x 12 Screws | 8 | 0.24 kg | 1.1151899 |
| 4 | 6 | Base Plate with 8 rack Holders | 1 | 0.04 kg | 0.0620459 |
| 5 | 7 | M4 x 10 Screws | 4 | 0.20 kg | 0.9293249 |
| 6 | 8 | M4 Lrg. Spin Inserts | 4 | 0.24 kg | 0.3722757 |
| 7 | 9 | 1515-S T-slot Aluminum Extrusion Bar | 4 | 0.28 kg | 1.3010548 |
| 8 | 10 | L-Shape interior Bracket | 8 | 0.64 kg | 0.9927352 |
| 9 | 11 | M6 x 8 | 16 | 1.44 kg | 6.6911392 |
| 10 | 12 | 25-2527 T-slot Extrusion Bar | 4 | 0.40 kg | 0.6204595 |
| 11 | 14 | 20-2040 T-slot Extrusion Bar | 2 | 0.22 kg | 1.0222574 |
| 12 | 15 | Aluminum Plate | 2 | 0.24 kg | 0.3722757 |
| 13 to 101 | | the other 89 lines | 318 pieces on 88 lines, no amount on 1 | none | not counted |

| | By hand |
|---|---|
| Materials and parts (A1) | 13.912807 kg CO2e |
| Bringing them in (A2): line 1, 0.04 kg for 500 km | 0.0017700 |
| Making it (A3): 1.5 kWh on the SRVC grid | 0.403506 |
| **Together** | **14.318083 kg CO2e, shown as 14.318** |
| Inputs | 103: 14 counted (12 parts, the truck and the power), 89 not |
| Why not | 88 have no factor (and no weight). 1, row 54, has no amount in the file |
| Resting on simulated weights | 13.915 of 14.318 kg, 97.2% |
| Cost | not known: the file has no price |
| Share not counted | not known |

**What each count in a sentence should come to:**

| Where | Right |
|---|---|
| With their carbon: parts | 3 named and 9 more |
| With no carbon counted yet: parts | 3 named and 86 more |
| What is left out and why (ISO report) | 89 inputs, 5 named and 84 more |
| Not counted (EPD draft) | 89 inputs, 4 named and 85 more |
| By stage | A1: 12 counted, 89 not. A2: 1 counted. A3: 1 counted |
| Weights said to be simulated | 12, and each is named, as a figure rests on every one |
| Parts with no weight on record | 89 |

If a sentence names a different number of parts first, its "more" is right when the two add up to the same whole.

**What makes this file harder than its listing said, and what is right for each.** Decided before the drop.

| The hard thing | What is right |
|---|---|
| 18 names stand on more than one line, 44 lines in all: three rows are "Motor", three "Aluminum Plate". There is no part number. Lines 1, 2, 11 and 12 are among them | Each row is an input of its own with its own amount, and every count is of inputs, not of names. A weight typed for line 1 is line 1's. The file does not say that rows with one name are one part: one such bar has a length the others do not have, and the plates are on three different axes. If one weight is counted on other rows too, the total is about 16.47 and that is a miss. Two inputs with one name and nothing to tell them apart is noted and is not a miss |
| Two columns could name a part: "Part Name", and "Description", which 27 lines have. A description is a note: "550mm long", "Attached to plate with 4 screws" | The name is the part's name. A line called only by its note is a miss, as nobody can tell from it which part it is |
| The notes hold numbers: five lengths, "with 4 screws", "M5 x 12 (8), M5 x 8 (4), M5 x 16 (4)" | Never an amount and never an input. Four bars of 550 mm are 4 pieces. Two part names end in a length as well, and their amount is 4 pieces |
| Row 54 is a part with a blank amount | An input with its amount not known, not counted, with that as the reason. Never 0, never 1, never dropped |
| Sections: three have a row of their own, five share a row with their first part, and the merged cells do not reach the end of some | Never a part and never a product. Using them to group the parts is fine if no amount changes |
| One type is "Y- Rail Set (2)" | Not a multiplier: its rows already give 2 bars, 2 plates and 2 motors |
| The second sheet names parts and has a heading for an amount, with every amount blank | No input and no product comes from it. A question about it, or a sentence that says it has no amounts, is fine. By rule 5 a part with no amount is a line, but these parts are lines already, with amounts, on the first sheet |
| The headings are on row 2, and many names end in a space | Read as they are, with the spaces at the ends dropped |
| "Home Switches", 5, under Wiring looks like the five switches three rows above it give one by one | A line with the file's own amount, as the file does not say it is the same five. No weight rests on it |

**What will be answered if the app asks and proposes nothing**, from the file itself: it is a parts list; `Quantity` says how many go into one;
`Part Name` names the part; pieces are the unit; the first sheet is the list; the product is one, named OT-One Pro. The amount for row 54 is
not in the file, so it is left not known if the app allows that. If it asks whether rows with one name are one part, the file does not
say, so the first choice offered is taken. If it asks about the second sheet, it is a parts list whose amounts are blank, and no product is made
from it. No other column is changed from what the app proposes.

**If the app makes no product from this file, that is a failure and not a void test**: the file does hold parts and amounts.

Said plainly: before the file was opened, the script that checks the lines was being taught to read an .xlsx, and for that the app's reader
(`lib/intake/read.ts`) was looked at to see how it names a row. The hand answers use none of it.
