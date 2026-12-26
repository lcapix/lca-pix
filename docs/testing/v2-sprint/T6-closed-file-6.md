# T6: a sixth file kept closed until its single run

Written before the file was opened by a person or a program. The first five closed files failed
([1](T6-closed-file.md), [2](T6-closed-file-2.md), [3](T6-closed-file-3.md), [4](T6-closed-file-4.md), [5](T6-closed-file-5.md)). Since the fifth, rows that
do not look like the others are shown to the person and asked about, and the reader was corrected on 22 more lists it had not seen
([T6-reader-batch.md](T6-reader-batch.md)). **There is one run. Whatever it says is the result.**

| | |
|---|---|
| File | `Witbox-BOM.ods` |
| What it is, by its name and place | the parts list of a desktop 3D printer sold as a finished product |
| Issuer | bq (Mundo Reader), **a business** |
| Source | [github.com/bq/witbox](https://github.com/bq/witbox), commit `0a8b98f65225cd3ed9652bee2115ae2f98e0cf68`, git blob `6ca66c692a298f655ddc90003f4c49de35b02118` |
| Licence | CC BY-SA 4.0. Not committed here |

It was set aside before the first batch was chosen, second of three. The third, `Ciclop-BOM.ods`, stays closed.

## What will be done, fixed before opening

A new company, all by clicks, once, with the app's code as it stands at the commit the run names.

1. The site is a made-up shop in North Carolina on the SRVC grid, so no figure describes the real product.
2. Drop the file on Records. Where the app asks something, take its own proposal; where it proposes nothing, answer what the file itself
   says; where the file does not say, take the first choice offered. The question about rows unlike the others is answered with its own proposals. Make the
   product from the parts list.
3. **If the file has several sheets or lists**, every sheet that holds parts with amounts is confirmed in the app and checked line by line. The product is
   made from the first of them in the file, and the three reports are read for that one. If one sheet holds several lists and the app asks which go in,
   its proposal is taken. The hand answers say, before the drop, which rows stand in which list, and which lists belong to the product by the file's own
   words. A proposal that leaves out a list that belongs to it, or takes in one that does not, is a miss.
4. A row with no part in it (a blank, a heading, a title, a total, a note) is not a line. **Nor is a charge (freight, tax, labour), a service bought, hours
   of work, or a hand tool** the list names so that a person has it to hand. The hand answers name each such row before the drop.
5. **A part with no amount in the file is a line**, with its amount not known. So is one whose amount is a range or words. **A part with an amount of 0 is
   not a line**, and neither is one the file marks as not fitted, or says to use in the place of another line.
6. A row that is only the sum of rows listed under it is not a line beside them.
7. Weights and materials are **made up for the test and typed as simulated**, unless the file states its own weight for a line. Line n
   of the product weighs 10 g x n for one. Odd lines use the catalogue's aluminium ingot and even lines its hot rolled
   steel. Only the first 12 lines get these; with 12 lines or fewer, the last gets none. Two lines the file gives one part number are one part: it gets
   the weight of the first of them, which counts on both, and the second gets none of its own. **A line whose amount is a length, an area or a
   volume** gets the same typed weight, which is for one piece and cannot weigh it: it is not counted, and the report must say that and not that a weight is
   missing. **A line whose amount is itself a weight** counts by that amount, and gets a catalogue material and no typed weight.
8. The first line's part comes 500 km by truck. The last step uses 1.5 kWh.
9. Export the three reports by clicks, with a contact and a purpose typed in.

If the script that clicks breaks on its own fault, it goes on in the same company from where it stopped, and that is said. The file is
not dropped a second time.

## It passes when

- Every line of the product in the file is an input, with the file's own amount and a name that is in the file and says which part it is. The same
  holds for the lines of the other sheets on their check screens.
- No row that is not a line is an input, **unless the app has flagged that row or asked about it**. A row left out that names something is named by the app;
  for a whole list left out by the answer to its question, its title or place and the right number of its lines are enough.
- Two lines are one part in the app only where the file gives them one part number.
- The footprint on the product page and in the reports is the hand answer, to the digit shown.
- Every line is in the ISO 14067 report, as counted or not counted, and for the right reason.
- **Every count in a sentence is right**, the "and N more" kind included.
- Both reading scripts find 0 wrong in each report, and no page looks wrong by eye. The pages are read by the lead, who did not run it.
- Each report says on its first page that the weights are simulated, and names every one that a figure in it rests on.

One miss of any of these is a failure. **A line that the app proposes to leave out is a miss, though it asked.** Two inputs with one name and nothing in the
file to tell them apart, and a flag or a question that was not needed, are noted and are not misses. If the file's own words leave open whether a row is a
line, the hand answers say so before the drop, with both readings that are right.

**If the file turns out to hold no amounts, or no parts**, no report can be tested on it: that is said here, it counts as neither a pass nor a failure,
what the app said about the file is written down, and the next file in the order is taken with the same rule.

The hand answers are worked from the file after this is committed and before the drop, and stand below.

## Its hand answers, written after the rule was committed at `2ca24d4b` and before the drop

Two helpers counted the file, each alone and in a different way. Neither saw the app's code or the other's count. The lead opened neither count until the app's
code was final, tested and merged at `2fe634e9`. **The two counts agree on all 131 lines**: row, amount, unit, name, part number and carbon.

56,570 bytes, sha256 `497fc9eaf957f225005ac4021e3d5f5b8ea14ec7cb25ef665b974aaf8a3009c1`. The git blob is the one above. Worked by `scripts/reports/closed6.py` from the file
alone: every row was read by eye, and the script checks what the eye found. Counted a second time from the raw text of the file by the numbers in it, and a third time from
LibreOffice's own copy of the sheet: the same lines, names, amounts, pieces and metres. The carbon was worked by the script, added up a second time by material, and worked a third time
by `rule.py`: the same total, the same 13 lines, the same counts.

**One sheet, one list.** The sheet is called `Witbox BOM`. Row 1 has the headings: Part Number, Description, Quantity, Units, Comments. **Every row from 2 to 132 is a part**, with a part
number, a description and an amount. There is no title, no blank row, no total, no note, no price and no second list. The product is made from this sheet.

| Sheet | Rows that are not empty | **Lines** | On rows | Pieces | Rows with an amount that are not lines |
|---|---|---|---|---|---|
| **Witbox BOM**, the product | 132 | **131** | 2 to 132 | 331 on 128 lines, and 1.479 m on 3 lines | none |

No amount is 0, blank, a range or words. No part is marked as not fitted or as standing in for another. No line is a tool, a charge, a service or hours of work. The file states no weight. Nothing is
hidden (no sheet, row or column), no cells are merged, no cell has a comment attached to it, nothing is struck out, and no value comes from a formula.

### What is unusual

**Four part numbers stand on more than one row**, 9 rows in all. By rule 7 each number is one part. Each row stays a line of its own with its own amount, so there are 131 lines and
**126 different parts**.

| Part number | Rows and lines | Amounts | What the rows call it |
|---|---|---|---|
| C04H020006 | rows 3 and 106, lines **2** and 105 | 8 and 1 | "Bearing MF105zz (5x10x4)" and "MF105zz (5x10x4) Bearing": the same words in another order |
| C04H050009 | rows 27 and 51, lines 26 and 50 | 34 and 6 | "Bolt M4 x 6 DIN 7984" on both |
| C04A010001 | rows 56, 99 and 113, lines 55, 98 and 112 | 2, 3 and 1 | "Black Strap 50X2.5x190" on all three |
| C04H030026 | rows 78 and 124, lines 77 and 123 | 1 and 1 | **"Arduino plastic base" and "ramps-plastic-suport"**: two names for one number |

**The first of these changes the carbon.** Line 2 is among the 12 lines that get a weight. Line 105 is the same part, so it has the same 20 g and the same steel, and it counts too. So 12 parts get a
weight and **13 lines are counted**.

**Three amounts are lengths in metres**, all of them tube: row 30 (0.079 m), row 35 (0.02 m) and row 57 (1.38 m). None is among the first 12, so none gets a weight or a material, and none is counted.

**Two rows have nothing under Units**: row 47 (a setscrew, 3) and row 58 (the cable chain, 1). They are lines, with the amounts 3 and 1.

### The lines that count

| Line | Row | Number | Part | Amount in the file | Weight, made up | Carbon |
|---|---|---|---|---|---|---|
| 1 | 2 | C04H030029 | XY Support | 1 | 0.01 kg | 0.0464662 kg CO2e |
| 2 | 3 | C04H020006 | Bearing MF105zz (5x10x4) | 8 | 0.16 kg | 0.2481838 |
| 3 | 4 | C04H030014 | Rear rod drive Ø5 – 487mm | 1 | 0.03 kg | 0.1393987 |
| 4 | 5 | C04H030017 | Front rod drive Ø5 – 50mm | 2 | 0.08 kg | 0.1240919 |
| 5 | 6 | C04H020003 | GT2 Pulley 20 teeth | 7 | 0.35 kg | 1.6263185 |
| 6 | 7 | C04H020014 | Y Belt -- GT2 2MR-280 | 1 | 0.06 kg | 0.0930689 |
| 7 | 8 | C04H020015 | Y Belt -- GT2 2MR-696 | 2 | 0.14 kg | 0.6505274 |
| 8 | 9 | C04H010011 | Nema17 Motor, 12VDC, 4000g.cm | 3 | 0.24 kg | 0.3722757 |
| 9 | 10 | C04H030034 | X Motor Support | 1 | 0.09 kg | 0.4181962 |
| 10 | 11 | C04H030030 | X carriage | 1 | 0.1 kg | 0.1551149 |
| 11 | 12 | C04H030031 | X-end-motor | 1 | 0.11 kg | 0.5111287 |
| 12 | 13 | C04H030032 | X-end | 1 | 0.12 kg | 0.1861378 |
| **105** | 106 | C04H020006 | MF105zz (5x10x4) Bearing | 1 | 0.02 kg, by the 20 g of line 2 | 0.0310230 |

Odd lines are aluminium ingot and even lines are hot rolled steel. Line 105 is odd, but its part got its material as line 2, so it is steel.

### The rows that are not lines, and why

| Sheet | Row | What stands there | Why it is not a line |
|---|---|---|---|
| Witbox BOM | 1 | Part Number, Description, Quantity, Units, Comments | The headings. They name no part, so nothing need be said of them |

So **any part that the app leaves out, or proposes to leave out, is a miss**, and no row of this file can be a wrong extra line but row 1.

### The carbon

| | By hand |
|---|---|
| Materials and parts (A1): 0.73 kg aluminium ingot, 0.78 kg steel | 4.601932 kg CO2e |
| Bringing them in (A2): line 1, 0.01 kg for 500 km | 0.0004425 |
| Making it (A3): 1.5 kWh on the SRVC grid | 0.403506 |
| **Together** | **5.005881 kg CO2e, shown as 5.006** |
| Inputs | 133: 15 counted (13 lines of parts, the truck and the power), 118 not |
| Why not | 118 lines have no factor and no weight. None has its amount not known |
| Resting on simulated weights | 4.602 of 5.006 kg, 91.9% |
| Share not counted, if it is given by cost | It cannot be: the file has no prices |

If line 105 were left without its weight, the total would be 4.974858, shown as 4.975. **That is wrong by rule 7**, and it is the figure to look for if the app takes rows 3 and 106 for two parts.

**What each count in a sentence should come to:**

| Where | Right |
|---|---|
| Made of how many inputs (ISO report) | 133: 131 lines, the truck and the power |
| Counted, and not counted | 15 and 118 |
| With their carbon: parts | 13 lines: 3 named and 10 more |
| With no carbon counted yet: parts | 118 lines: 3 named and 115 more |
| What is left out and why (ISO report) | 118 inputs, 5 named and 113 more |
| Not counted (EPD draft) | 118 inputs, 4 named and 114 more |
| By stage | A1: 13 counted, 118 not. A2: 1 counted. A3: 1 counted |
| Weights said to be simulated | 12, one for each part that got one, and each is named, as a figure rests on every one |
| Parts with no weight on record | 118 lines |
| Parts with no amount on record | none |

If a sentence names a different number of parts first, its "more" is right when the two add up to the same whole.

**Lines and different parts are two counts in this file.** This is my judgement, as the rule does not say which one a sentence must use. A count of inputs or lines is right as above. A sentence that
says it counts different parts, or names each part once, is right at 126 in all, 12 with a weight and carbon (3 named and 9 more) and 114 with none (3 named and 111 more). A sentence that mixes the two is
wrong: "133 inputs, 114 not counted" does not add up. If a report splits the 118 into those with no weight and the 3 in metres, it is right when the two add up to 118.

### What was judged, and what the file leaves open

No row is open as to whether it is a line, so none is marked "either".

| The question | Taken here | The other reading, and what it would come to |
|---|---|---|
| Which column is the name? There are two, Part Number and Description | **Description.** It is the only one with words that a person who buys the parts can use. The numbers look like the maker's own codes for its store, and "C04H030029" tells a buyer nothing | The number and the description together are right too, in either order. A bare part number is not a name |
| Is the description with the row's comment behind it a name, as in "XY Support 2mm metal sheet"? | **Yes, my judgement.** The full description is there and it still says which part it is. A comment by itself never does: "2mm metal sheet" stands on eight rows | Count it as not the file's name. That changes no line, no amount and no carbon |
| Rows 47 and 58 have no unit | **Pieces.** A setscrew is counted by the piece, and 126 of the other 129 rows say PCs. The cable chain is bought by length as well, but the file writes m where it means metres | Unit not given. The amounts stay 3 and 1. An app that says the unit is not in the file is right too. Metres would be wrong |
| Rows 78 and 124 have one number and two names. It could be a slip in the number | **One part**, by the rule's own words: the file gives them one number. By their names both go under a circuit board, so it may well be one thing written twice. Two lines, 1 and 1 | Two parts would make 127 different parts. Neither row has a weight, so the carbon and the counts of lines stay the same |
| What may such a line be called, if the app keeps one name for one part? | The name on its own row, first of all. **The name on the part's other row is right too, my judgement**: it is in the file and by the file's own number it says which part it is. This is for rows 3 and 106 and for rows 78 and 124. `LINES.json` has that name under `alsoInFile` and not under `alsoFine`, as it is not on the row | Only the name on the row is right. Then rows 106 and 124 are misses if they show the name of rows 3 and 78 |
| May the app add up the rows with one number, 34 and 6 bolts to 40? | **No.** Every line is an input with the file's own amount, so 34 and 6 | None. A sum beside the lines is no harm. One line of 40 in the place of two is a miss |
| The sticker, the mains cable, the USB cable and the spool holder (rows 25, 120, 122, 121) are not parts of the machine's body | **Lines.** Each has a number and an amount in the parts list, and nothing in the file sets it apart. The rule leaves out tools and charges, and these are neither | None that the file supports |

### What could trip a reader

| The hard thing | What is right |
|---|---|
| **One number on several rows** | One part, several lines, each with its own amount. Not a mistake in the file, not a repeated row to drop, and not a second list |
| **The unit changes on three rows**, and those amounts are below 1 or not whole | 0.079 m, 0.02 m and 1.38 m. Not pieces, not rounded, not 0 and not 1. A question or a flag about them is no miss. A proposal to leave them out is |
| Row 30's comment starts with a number: "3 parts (covers for drive bars)" | The amount is 0.079 m. The 3 says how many bits it is cut into |
| "4000g.cm" in line 8's name and "4800g.cm" in line 79's | The turning force of a motor and **not a weight**. The file states no weight for any line |
| Numbers in 71 of the 131 names: "0.4 nozzle", "40w Ceramic Cartridge Heater", "Screw 2.9 x 8", "USB Cable 1.8m A-B", "M4.2 x 16 ISO 7380" | Part of the name and never an amount |
| Words that can mean something else: "Support" (15 rows, one of them spelled "suport"), "Stepstick Drivers", "Screw Drive SWZ-W-104003", "Ramps 1.4 Kit" | A support here is a bracket and not a service. The drivers are circuit boards. The screw drive stands next to the lead screw of the Z axis (row 84), so I take it for the part that runs on it, and no screwdriver. The kit is one part, and no row says what is in it |
| Names of one or two plain words: "Lock", "Hinge", "Front Cover", "X-end" | Parts, with a number and an amount. Not headings |
| Two names differ only by the bracket at the end: "Metal Sheet Cover Corner" (row 115) and "Metal Sheet Cover Corner (short)" (row 116). "Fan 80 wires (left)" and "(right)" on rows 100 and 101 are told apart by the bracket alone | The bracket is part of the name. Without it two parts have one name. **A check that strips a bracket at the end would not see rows 115 and 116 mixed up**, so these four are to be looked at by eye |
| "PTFE Tube Ø4" (row 35) and "PTFE tube" (row 57) | Two parts with two numbers |
| Rows 43 and 98 have two lines of text in one cell | One row each. The name is the whole text. The first of its two lines alone is right too, as it says which part it is. A reader that takes the second line for a row of its own gets a wrong row, and every row number after it is off |
| "Ø" in nine names and the long dash "–" in eleven | They must come out as they are in the reports and not as a box or a question mark. A space too many in some names is no difference |
| Comments mixes what a part is made of, where it goes and what it is: "2mm metal sheet", "Y axis", "(male and female ends)". It is filled on 25 of 131 rows, and row 9 says "PTFE" beside a motor | A comment and not a material column. A motor made of PTFE would be wrong. An empty comment is no fault |
| 131 lines, of which 118 have no factor and no weight | All are named in the ISO report as not counted, and the "and N more" are the numbers above |

### What will be answered if the app asks and proposes nothing

From the file itself: the sheet is a parts list. `Part Number` is the part number, `Description` names the part, `Quantity` says how many go into one, `Units` is the unit of the amount
(PCs are pieces, m is metres), and `Comments` is a note on the row. Rows with one part number are one part and stay lines of their own. Rows 47 and 58 are pieces. No row is left out. The product is one, and it is called
Witbox, from the file's name and the sheet's. No other column is changed from what the app proposes.

**If the app makes no product from this file, that is a failure and not a void test**: the file does hold parts and amounts.

Said plainly: I had read the shared checking scripts `common.py` and `rule.py`, the script of the fifth file, and the page of the fifth file with the faults found in the app then. I had not seen the app's code, had not run it, and had not seen the
other count of this file. `closed6.py` has its own reader and its own sums.

## What the single run said, on 2026-12-26

**It failed, by one mark.** All 131 lines were read right, with their amounts, units, names and part numbers, and the footprint is right, 5.006 kg CO2e. But each of the
three reports names 13 simulated weights where 12 were typed. The bearing C04H020006 stands on two rows, with the words of its name in another order, and its one weight is named twice.

| | UTC |
|---|---|
| Hand answers committed, `bb08adb9` | 06:24:48 |
| File dropped, once | 06:26:34 |
| Reports exported | between 06:29:45 and 06:30:02 |

One new company, all by clicks, in one piece. No script broke and nothing was done twice. The app was the build of `b97037ea`; nothing but documents and the hand answers' script was
added after it.

### The marks, one by one

| The mark | | What was seen |
|---|---|---|
| Every line is there, with the file's own amount and a name that says which part it is | Passed | 131 of 131, in the file's order, with the three lengths in metres |
| No row that is not a line is an input, unless flagged or asked about | Passed | None. The other two inputs are the truck and the power |
| A row left out that names something is named by the app | Passed | No row was left out |
| Two lines are one part only where the file gives them one part number | Passed | Four numbers on nine rows, as by hand |
| The footprint is the hand answer, to the digit shown | Passed | 5.006 on the product page and in the ISO report. The EPD draft's own total is 5.145, and it says that 0.1389 of it is the grid's supply chains |
| Every line is in the ISO 14067 report, for the right reason | Passed | 13 lines of parts counted, 118 not, with "no factor" |
| Every count in a sentence is right | Passed for every number written. The list of weights is under the last mark | 20 looked for by the script. It marked "Made of 128 different inputs" as wrong because it looked for 133. The hand answers say before the drop that a sentence on different parts is right at 126. With the truck and the power that is 128 |
| Both reading scripts find 0 wrong in each report | Passed | Quality 26 and 4 checks, ISO 46 and 15, EPD 72 and 161 |
| No page looks wrong by eye | Passed, but for the list of weights | 15 pages, read by the lead |
| The first page says the weights are simulated, and names each one a figure rests on | **Missed** | All 12 are named, and one of them twice: "the weight of Bearing MF105zz (5x10x4)" and "the weight of MF105zz (5x10x4) Bearing". The kilograms and the share beside it are right, 4.602 of 5.006 kg, 91.9% |

**Why it is a miss.** The mark by itself asks that every weight is named, and every one is. But the hand answers said before the drop: 12, "one for each part that got one". A person who
counts the names finds 13 made-up weights, and there are 12. The stricter reading is the one that was written down first, so it is the one that holds.

### What was asked

One thing: to check how the columns were read. The app's own proposal was confirmed unchanged: Part Number, Description, Quantity and Units, with Comments not used. It did not ask about rows unlike the
others, as there are none in this file. **So this run did not test that question**, which is the main change since the fifth. It was tested only on lists that are open.

### The fault, and the code behind it

`lib/workspace/reports.ts`, in `simulatedThings`: what is simulated is gathered by the name on the line and not by the part. Two lines of one part with one name are said once; with two names, twice.
The same holds for a price or a factor that is simulated. Found after the drop, by reading the code. No code has been changed.

### Seen on the way, and not a miss

- The part on rows 78 and 124 has two names in the file. The ISO report lists the second as "ramps-plastic-suport" and gives the reason "no factor for Arduino plastic base". The hand answers allow
  either name, but the line is odd to read.
- The check screen says "Read as a parts list because a parts list: it has a column of part numbers and a column of quantities." The words "a parts list" stand twice.
- The check screen shows no unit for lines counted in pieces, though the file writes "PCs". Metres are shown.
- The app flagged the two part numbers that have two names, and asked the person to check them. That is right and was not required.

Before the drop the checking script was told to take the name on a part's other row as right, as the hand answers say. No line of the app needed it.
