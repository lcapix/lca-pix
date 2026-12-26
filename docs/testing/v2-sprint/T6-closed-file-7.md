# T6: a seventh file kept closed until its single run

Written before the file was opened by a person or a program. The first six closed files failed
([1](T6-closed-file.md), [2](T6-closed-file-2.md), [3](T6-closed-file-3.md), [4](T6-closed-file-4.md), [5](T6-closed-file-5.md), [6](T6-closed-file-6.md)), the sixth
by one mark. Since then each simulated weight is named once, also for a part that stands under two names, and a list set apart by tabs or semicolons is no longer cut at the
commas in its names (`85687910`). **There is one run. Whatever it says is the result.**

| | |
|---|---|
| File | `Mechanical/BOM North Star Release 3.tsv` |
| What it is, by its name and place | the mechanical parts list of a headset for augmented reality, third release |
| Issuer | Leap Motion, **a business** |
| Source | [github.com/leapmotion/ProjectNorthStar](https://github.com/leapmotion/ProjectNorthStar), commit `45e62ed2a3dec8d42b359230f21a4b9e8caf598b`, git blob `a5e4974846d6936ce0a9793269df804959149cab` |
| Licence | GPL 3, by the repository's `LICENSE`. Not committed here |

**Why this file.** One list set aside before is left, `Ciclop-BOM.ods`. It is from the same company as the sixth, so it is likely laid out in the same way, and it stays closed. This one was
chosen from the names of 362 files in 118 public repositories, without opening any: another business, a whole product and not one circuit board, a file by itself, and an issuer none of
whose files was used before. It is the only kind of file, set apart by tabs, that no list so far had. It was not on this machine when it was chosen.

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
6. A row that is only the sum of rows listed under it is not a line beside them. **Nor is an assembly whose parts the file lists under it**, by level numbers, indents or its own
   words. The amount of such a part is the one for one product: times the number of assemblies where the file says its amounts are for one assembly, and else as it is written.
7. Weights and materials are **made up for the test and typed as simulated**, unless the file states its own weight for a line. Line n
   of the product weighs 10 g x n for one. Odd lines use the catalogue's aluminium ingot and even lines its hot rolled
   steel. Only the first 12 lines get these; with 12 lines or fewer, the last gets none. Two lines the file gives one part number are one part: it gets
   the weight of the first of them, which counts on both, and the second gets none of its own. **That is one simulated weight, and it is named once**, with one name or both. **A line whose amount is a length, an area or a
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
- **Every count in a sentence is right**, the "and N more" kind included. A sentence on inputs, parts or lines counts each line. One on *different* inputs counts a part once, however
  many lines it stands on.
- Both reading scripts find 0 wrong in each report, and no page looks wrong by eye. The pages are read by the lead, who did not run it.
- Each report says on its first page that the weights are simulated, and names every one that a figure in it rests on, each once.

One miss of any of these is a failure. **A line that the app proposes to leave out is a miss, though it asked.** Two inputs with one name and nothing in the
file to tell them apart, and a flag or a question that was not needed, are noted and are not misses. If the file's own words leave open whether a row is a
line, the hand answers say so before the drop, with both readings that are right.

**If the file turns out to hold no amounts, or no parts**, no report can be tested on it: that is said here, it counts as neither a pass nor a failure,
what the app said about the file is written down, and the next file in the order is taken with the same rule.

The hand answers are worked from the file after this is committed and before the drop, and stand below.

## What changed in the app after this rule was committed, and before the counts were read

The rule was committed at `7711a3ab` and the file was fetched after it. Two helpers counted it, each alone and in a different way, and were told to say nothing of what it holds. The lead changed the app
once more in that time, at `147fe7a0`, from lists made up for the purpose, and had seen nothing of the file but its name and its size, 3,518 bytes:

- "Material" beside "Part Number" and "Description" was taken for the part's name, so a rail was called "6061" and a clip "Steel". None of the 48 lists read by hand had shown it. A part is now
  never called by its material, or by how it is made ("3D print"), when another column says what it is.
- A short code under "Item" ("A-1") beside a description is now the part number, and the description the name.

The 48 lists read as before: 1,147 of 1,187 lines right and 1,510 of 1,697. The sixth closed file, open now, was saved again as text set apart by tabs and taken through the app by clicks: 131 of 131 lines, 5.006 kg
CO2e, 12 simulated weights each named once, and 0 wrong in every check. That is level 1. The reading script now asks for each simulated weight exactly once (`099e374c`), and finds the fault in the
sixth run's own reports.

## Its hand answers, written after the rule was committed at `7711a3ab` and before the drop

3,518 bytes, sha256 `f14c2d8202143bb8be497f2c15f60b68948ef00646976b356e3fb334ff8e24c1`. The git blob is the one above. Worked by `closed7.py` from the file alone: every row was read by eye, and the
script checks what the eye found. The amounts were counted a second time from the raw text, as the number behind each part number, and a third time from what was written down by eye: the same 134 pieces.
LibreOffice's own reading of the file has the same 49 rows with the same cells. The carbon was worked by the script, added up a second time by material, and worked a third time by `rule.py`: the same
total, the same 12 lines, the same counts.

**Two hand counts, made apart, agree:** the same 43 lines on the same rows, with the same amounts, names and part numbers, the same five rows with 0, and the same 2.759239 kg CO2e. The second one also asked whether the filament
on row 44 is a line, and also took it as one. The lead opened both counts, and saw the file's contents for the first time, after the app's code had passed every suite and was merged at `c69ddce2`.

**One list of plain text, set apart by tabs.** Row 1 has the headings: Part number, Quantity, Description, Source. **Every row from 2 to 49 names a part**, with a part number, a whole number under
Quantity and a description. There is no title, no blank row, no total, no note, no price, no unit, no weight and no second list. The parts come in two kinds: rows 2 to 31 are pieces to be 3D printed
(their descriptions end in "3DPRINT") and rows 32 to 49 are things to be bought, with a shop's link under Source.

| Sheet | Rows that are not empty | **Lines** | On rows | Pieces | Rows with an amount that are not lines |
|---|---|---|---|---|---|
| The one list, the product (`csv` in the checking scripts) | 49 | **43** | 2, 3, 6 to 14 and 18 to 49 | 134: 30 on the 25 printed lines, 104 on the 18 bought lines | **5, all with the amount 0**: rows 4, 5, 15, 16 and 17 |

No amount is blank, a range or words. No part number stands on two rows, so there are **43 lines and 43 different parts**. No line is a tool, a charge, a service or hours of work.

### The rows that are not lines, and why

| Row | Number | What stands there | Amount | Why it is not a line | Must the app say it left it out? |
|---|---|---|---|---|---|
| 1 | | Part number, Quantity, Description, Source | none | The headings | No, it names no part |
| 4 | #111-001 | LEFT DISPLAY TRAY - 75cm FOCAL - 3DPRINT | 0 | Rule 5: an amount of 0. The tray for 25 cm on row 6 is the one used | **Yes** |
| 5 | #112-001 | RIGHT DISPLAY TRAY - 75cm FOCAL - 3DPRINT | 0 | Rule 5. The tray for 25 cm on row 7 is the one used | **Yes** |
| 15 | #130-001 | SIMPLIFIED OPTICS MAIN BODY - 3DPRINT | 0 | Rule 5 | **Yes** |
| 16 | #131-001 | SIMPLIFIED DRIVER BOARD MOUNT - 3DPRINT | 0 | Rule 5 | **Yes** |
| 17 | #131-002 | SIMPLIFIED DP PORT HOLDER - 3DPRINT | 0 | Rule 5 | **Yes** |

The file does not say in words why these five are 0. By their names they are other versions of parts that the list does use: that is my reading, and the 0 alone is enough for the rule. One of them as an input
is a miss, unless the app has flagged that row or asked about it. **Any other part that the app leaves out, or proposes to leave out, is a miss.**

### What is unusual

- **Five parts have the amount 0**, in two places in the middle of the list. The rows around them are ordinary lines.
- **Quantity stands before Description.** The order is number, amount, name, shop.
- **Every part number begins with "#"**, as in "#110-001". It is part of the number as the file writes it.
- **The part numbers go up, but for rows 4 to 7**: #111-001, #112-001, #111-002, #112-002. There is a #700-002 and no #700-001. Nothing is missing from the text.
- Rows 14, 15 and 16 end one cell early, with nothing after the description. Row 44 has one empty cell too many at its end. No cell is out of its column.
- Source is empty on rows 2 to 31 and filled on rows 32 to 49. An empty one is no fault: those parts are printed.
- **Row 44 is the plastic that the printed parts are made from**, "eSun 1.75mm PLA Pro (PLA+) 3D Printer Filament Black", amount 1. See what was judged.
- All of it is plain letters. There are no quotes, no odd characters and no line break inside a cell, so the row a person sees is the line of the text. Two names have two spaces in a row (rows 40 and 41).

### The lines that count

| Line | Row | Number | Part | Amount in the file | Weight, made up | Carbon |
|---|---|---|---|---|---|---|
| 1 | 2 | #110-001 | OPTICS BRACKET MAIN BODY - 3DPRINT | 1 | 0.01 kg | 0.0464662 kg CO2e |
| 2 | 3 | #110-002 | SLIDE ENDCAP - 3DPRINT | **2** | 0.04 kg | 0.0620459 |
| 3 | **6** | #111-002 | LEFT DISPLAY TRAY - 25cm FOCAL - 3DPRINT | 1 | 0.03 kg | 0.1393987 |
| 4 | 7 | #112-002 | RIGHT DISPLAY TRAY - 25cm FOCAL - 3DPRINT | 1 | 0.04 kg | 0.0620459 |
| 5 | 8 | #113-001 | LEFT ROTATION ADJUSTMENT SLIDE MOUNT - 3DPRINT | 1 | 0.05 kg | 0.2323312 |
| 6 | 9 | #114-001 | RIGHT ROTATION ADJUSTMENT SLIDE MOUNT - 3D PRINT | 1 | 0.06 kg | 0.0930689 |
| 7 | 10 | #115-001 | FOREHEAD REST BASE SHAPE - 3DPRINT | 1 | 0.07 kg | 0.3252637 |
| 8 | 11 | #120-001 | HALO MAIN BODY - 3DPRINT | 1 | 0.08 kg | 0.1240919 |
| 9 | 12 | #120-002 | HALO LID - 3DPRINT | 1 | 0.09 kg | 0.4181962 |
| 10 | 13 | #121-001 | HALO ELECTRONICS HOLDER - 3DPRINT | 1 | 0.1 kg | 0.1551149 |
| 11 | 14 | #121-002 | HALO ELECTRONICS DP PORT HOLDER - 3DPRINT | 1 | 0.11 kg | 0.5111287 |
| 12 | **18** | #210-001 | FOREHEAD MAIN STRUCTURE - 3DPRINT | 1 | 0.12 kg | 0.1861378 |

Odd lines are aluminium ingot and even lines are hot rolled steel. These are plastic parts in truth: the metals are made up for the test, by the rule. **The numbering steps over the five rows with 0**, so line 3
is row 6 and line 12 is row 18.

### The other 31 lines, with no weight

They are the lines on rows 19 to 49, numbered 13 to 43 in the order of the file. Their amounts are 1, but for these: 2 on rows 20 to 23, 37, 39, 40 and 42; 21 on row 41; 28 on row 36; 36 on row 38. Their names are not
listed here, because the file is under GPL 3 and is not to be copied into this repository. `closed7.py` prints every one of them from the file.

### The carbon

| | By hand |
|---|---|
| Materials and parts (A1): 0.36 kg aluminium ingot, 0.44 kg steel | 2.355290 kg CO2e |
| Bringing them in (A2): line 1, 0.01 kg for 500 km | 0.0004425 |
| Making it (A3): 1.5 kWh on the SRVC grid | 0.403506 |
| **Together** | **2.759239 kg CO2e, shown as 2.759** |
| Inputs | 45: 14 counted (12 lines of parts, the truck and the power), 31 not |
| Why not | 31 lines have no factor and no weight. None has its amount not known |
| Resting on simulated weights | 2.356 of 2.759 kg, 85.4% |
| Share not counted, if it is given by cost | It cannot be: the file has no prices |

If rows 4 and 5 were numbered as lines 3 and 4, every weight after them would move down and the total would be 2.557795, shown as 2.558. **That is wrong by rules 5 and 7**, and it is the figure to look for if the
rows with 0 were taken in before the weights were typed.

**What each count in a sentence should come to:**

| Where | Right |
|---|---|
| Made of how many inputs (ISO report) | 45: 43 lines, the truck and the power |
| Made of how many *different* inputs | 45 as well: no part stands on two lines |
| Counted, and not counted | 14 and 31 |
| With their carbon: parts | 12 lines: 3 named and 9 more |
| With no carbon counted yet: parts | 31 lines: 3 named and 28 more |
| What is left out and why (ISO report) | 31 inputs, 5 named and 26 more |
| Not counted (EPD draft) | 31 inputs, 4 named and 27 more |
| By stage | A1: 12 counted, 31 not. A2: 1 counted. A3: 1 counted |
| Weights said to be simulated | 12, each named once |
| Parts with no weight on record | 31 |
| Parts with no amount on record | none |
| Rows left out of the list, not counting the headings | 5 |

If a sentence names a different number of parts first, its "more" is right when the two add up to the same whole.

**The 12 simulated weights to be named, each once**, are those of lines 1 to 12 in the table of the lines that count: OPTICS BRACKET MAIN BODY, SLIDE ENDCAP, LEFT DISPLAY TRAY - 25cm FOCAL, RIGHT DISPLAY TRAY - 25cm
FOCAL, LEFT ROTATION ADJUSTMENT SLIDE MOUNT, RIGHT ROTATION ADJUSTMENT SLIDE MOUNT, FOREHEAD REST BASE SHAPE, HALO MAIN BODY, HALO LID, HALO ELECTRONICS HOLDER, HALO ELECTRONICS DP PORT HOLDER, FOREHEAD MAIN
STRUCTURE. They stand here without the "3DPRINT" at the end of each. A figure rests on every one. The first of them is under the truck's figure too, and it is still one weight.

### What was judged, and what the file leaves open

No row is open as to whether it is a line, so none is marked "either".

| The question | Taken here | The other reading, and what it would come to |
|---|---|---|
| Which column is the name? | **Description.** It is the only one with words that a person who makes or buys the part can use. The numbers are the maker's own codes, and "#110-001" tells a buyer nothing | The number and the description together are right too, in either order. A bare part number is not a name |
| Is the description without its ending "- 3DPRINT" a name? | **Yes, my judgement.** The ending says how the part is made. "HALO LID" still says which part it is, and no two rows are alike without the ending | Only the full text is right. That changes no line, no amount and no carbon. **"LEFT DISPLAY TRAY" alone is not enough**: rows 4 and 6 both begin so, and the focus tells them apart |
| Is what stands under Source a name? | **Not by itself, my judgement.** It says where to buy: a shop's number or a link. Rows 32 and 33 have the same link. The full description with the source behind it is taken as right, as it still says which part it is | Count that as not the file's name. That changes no line, no amount and no carbon |
| Is the filament on row 44 a line? The printed parts are made from it, so its plastic is in the list twice, once as the spool and once as the parts | **A line, my judgement.** It has a number, an amount of 1 and a shop. It is no tool, charge or service, no row says that it is the sum of others, and the file does not say in words what is printed from it. No rule leaves out a material | To leave it out as the stuff of 25 other lines. That is sound for a real footprint, and it is what a person should think of before weighing both. The rule gives no ground for it. It has no weight here, so the carbon would stay the same, with 42 lines and 30 not counted |
| What is "1" of the filament, the rubber, the padding and the fabric (rows 44, 46, 47 and 48)? | **1 piece.** The file has no unit anywhere. Most likely it means one spool, one sheet, one cut as the shop sells it | Unit not given. The amount stays 1. An app that says the unit is not in the file is right too. A length, an area or a weight would be wrong |
| Is the welding headgear on row 45 a tool? | **A part.** By its place among the last parts, and by the printed "HEADGEAR SPAN" on row 19, I take it for the band that holds the headset on the head. It has a number and an amount | A tool to have at hand. Nothing in the file says so |
| Are "HALO MAIN BODY" or "LEFT SIDE MAIN SPAN WITH SLIDE BRAKE" assemblies, with the rows after them as their parts? | **No.** Each is one printed piece by its own words. There are no levels and no indents, and the numbers -001, -002, -003 are of one rank. #900-000 is the filament and not the heading of the rows after it | None that the file supports |
| Are the amounts for one headset? | **Yes.** The file speaks of no other number, and the lefts and rights, two displays and one driver board fit one headset | None |
| Does the file state a weight? | **No.** See the link on row 47 below | None |

### What could trip a reader

| The hard thing | What is right |
|---|---|
| **The five rows with 0** | Left out, and each of them named to the person. Not 1, not "amount not known", and not left out without a word |
| **Tabs, with commas inside seven cells** (Source on rows 34 to 38, 41 and 49: "McMaster #91420a016, https://...") | Four columns. A reader that cuts at the commas loses the columns |
| "#" at the start of every row but the first | A part number. Not a remark to pass over |
| Names that begin with a number: "0.304-in OD TORSION SPRING", "5/16 ID x 3/4 OD x 1/16in", "3x10x165mm 6061 AL. BAR SLIDE", "2mm THICK" | Part of the name and never an amount. "5/16" is a size in inches and not a date |
| Lengths inside names: "75cm FOCAL", "25cm FOCAL", "6mm LONG", "1.75mm" | Sizes. Every amount is a count of pieces |
| Pairs that differ in one word or one letter: LEFT and RIGHT on twelve lines (six pairs) of the printed parts and on the two reflectors, "L-HAND" and "R-HAND" on rows 34 and 35, CAP and BASE on the four hinge rows | Different parts with different numbers. None is a row written twice |
| The link on row 47 has "0.5-16-oz.-high-density-foam" in it | An address and **not a weight that the file states** for the padding |
| "3DPRINT" on 30 rows | How the part is made. The part is a line and not a printing service. It is no material either: the file does not say on those rows which plastic |
| Words that can mean something else: "DISPLAY DRIVER BOARD", "SLIDE BRAKE", "WELDING", "3D Printer Filament" | A circuit board, a printed brake, a headgear and a spool. No tool, no machine and no work |
| Materials named in some descriptions: STEEL (rows 36 and 37), ZINC PLATED and NYLON (39), NEOPRENE (40), "6061 AL." (49), PLA (44) | Words of the name. None of these lines gets a weight here, so none is counted. A proposal of a material from them is no miss |
| "FLAT HEAT SCREW" on row 36 | So it is written, most likely for "flat head". The name in the app must be the file's own |
| "(PLA+)" in the middle of row 44's name, "1440*1600" in row 42's | Part of the name. They must come out as they are |
| Part numbers of shops under Source, such as "#9271K603" | Not the file's own part number, which is in the first column |

### What will be answered if the app asks and proposes nothing

From the file itself: the list is a parts list. `Part number` is the part number, `Quantity` says how many go into one, `Description` names the part, and `Source` says where it is bought. There is no unit: the amounts
are pieces. The five rows with 0 are left out, and no other. The product is one, and it is called North Star Release 3, from the file's name.

**If the app makes no product from this file, that is a failure and not a void test**: the file does hold parts and amounts.

Said plainly: I had read the shared checking scripts (`common.py`, `rule.py`, `check_lines.py`, `check_counts.py`, `two_counts.py`, `as_read.py`, `which.py`, `mkplan.py`, `hand26.py`), the script of the sixth
file, and the page of the sixth file to its end, with what its run said. `common.py` and `rule.py` were changed by someone else while I worked, and I compared with the later ones. I had not seen the app's code, had not run
it, and had not seen the other count of this file. `closed7.py` has its own reader and its own sums.

## What the single run said, on 2026-12-26

**It passed: every mark is met.** All 43 lines were read right, with their amounts, names and part numbers, the five parts with an amount of 0 were flagged and kept out of the product, and the footprint is
right, 2.759 kg CO2e. The three reports name 12 simulated weights, each once. **It is the first pass in seven closed files.**

| | UTC |
|---|---|
| Hand answers committed, `f5e0bf36` | 15:53:00 |
| File dropped, once | 15:54:48 |
| Reports exported | between 15:58:02 and 15:58:06 |

One new company, all by clicks, in one piece. No script broke and nothing was done twice. The app's code was that of `099e374c`; nothing but documents and the hand answers' script was added after it.

### The marks, one by one

| The mark | | What was seen |
|---|---|---|
| Every line is there, with the file's own amount and a name that says which part it is | Passed | 43 of 43, in the file's order, each by its full description |
| No row that is not a line is an input, unless flagged or asked about | Passed | None. The other two inputs are the truck and the power |
| A row left out that names something is named by the app | Passed | The five rows with 0 stand on the check screen, with "a quantity of 0, so not a part of this product, on row 4, row 5, row 15, row 16, row 17" |
| Two lines are one part only where the file gives them one part number | Passed | 43 lines, 43 parts |
| The footprint is the hand answer, to the digit shown | Passed | 2.759 on the product page and in the ISO report. The EPD draft's own total is 2.898, and it says that 0.1389 of it is the grid's supply chains |
| Every line is in the ISO 14067 report, for the right reason | Passed | 12 lines of parts counted, 31 not, with "no factor" |
| Every count in a sentence is right | Passed | 24 looked for by the script, 0 wrong. "Made of 45 different inputs", as by hand |
| Both reading scripts find 0 wrong in each report | Passed | Quality 26 and 4 checks, ISO 46 and 15, EPD 73 and 161 |
| No page looks wrong by eye | Passed | 13 pages, read by the lead |
| The first page says the weights are simulated, and names each one a figure rests on, once | Passed | 12 named, each once; 2.356 of 2.759 kg, 85.4% |

### What was asked

One thing: to check how the columns were read. The app's own proposal was confirmed unchanged: Part number, Quantity and Description, with Source not used.

### What this pass does not show

- **The list is a tidy one.** One table, headings on the first row, an amount and a name on every row, no units, no totals, no second list. The files before it were harder, and each failed on something this one does not
  have. One pass does not say that the next list will be read right.
- The question about rows unlike the others did not come up, so it is still tested only on lists that are open.
- The weights and the materials are made up, so 2.759 kg says nothing of the real headset.

### Seen on the way, and not a miss

None of these is under a mark that was fixed before the drop. No code has been changed.

- **The product page's Results tab says "30 more, each smaller."** Those 30 parts have no carbon figure at all, so nobody knows that they are smaller. The same table gives them "0.0" as their share, beside "not known".
  `app/w/products/[id]/page.tsx:276`.
- The ISO report says "25 earlier versions" and then describes the last four of them, without saying that the other 21 are left out. The number is right.
- The product page says "44 inputs not counted". It means those with no price or no carbon figure. Just above it stands that carbon covers 14 of 45, so the two are easy to mix up.
- The check screen lists "Column 5" among the columns not used. The file has one tab too many at the end of one row, and nothing in it.

### Corrected afterwards, on Shreya's word

All four, in `34a52dcf`. The run above is of the code before it, and stays as it is.

| Where | It said | It says now |
|---|---|---|
| Product page, Results | "30 more, each smaller." | "30 more, with no carbon figure." With some of each: "3 more: 1 with no more carbon than these, and 2 with no carbon figure." A part with no figure has no share beside it either |
| ISO report | "25 earlier versions: version 22, ..." | "25 earlier versions, of which the last four: version 22, ..." |
| Product page, at the top | "44 inputs not counted" | "44 inputs are missing a cost or a carbon figure" |
| Check screen | "Not used: Source, Column 5." | "Not used: Source." A column with no heading is still named when anything stands in it |

The reading script now asks for the words "of which the last four", and counts the versions described.

**Checked:** each of the four was seen on the real screens and in the exported report, in a new company, by clicks, with 0 wrong in the three reports again. The file is open now, so that is level 1. The full run on
`34a52dcf`: unit 2,342 passed, database 377, API 2,712, journeys 159 with the same two known failures, older answers 102 with the same 29. Promise checks: 402 passed, none failed; P5 needs a Mac and was not run.
