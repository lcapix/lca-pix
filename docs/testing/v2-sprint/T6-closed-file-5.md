# T6: a fifth file kept closed until its single run

Written before the file was opened by a person or a program. The first four closed files failed
([1](T6-closed-file.md), [2](T6-closed-file-2.md), [3](T6-closed-file-3.md), [4](T6-closed-file-4.md)). The reader was then corrected against 26 real
lists counted by hand, and 40 more looked at ([T6-reader-batch.md](T6-reader-batch.md)). **There is one run. Whatever it says is the result.**

| | |
|---|---|
| File | `BOM/Mycroft BOM Release 1.3.ods` |
| What it is, by its name and place | the parts list of a voice assistant sold as a finished product |
| Issuer | Mycroft AI, **a business** |
| Source | [github.com/MycroftAI/hardware-mycroft-mark-1](https://github.com/MycroftAI/hardware-mycroft-mark-1), commit `b7cf3e0f52d69d1f1e12ea5336f70a2fcb963a1d`, git blob `cd8b76eba0d7242fa7e6c428fac6423e377543cb` |
| Licence | CERN OHL 1.2. Not committed here |

It was set aside before the batch was chosen, first of three. The other two, bq's, stay closed.

## What will be done, fixed before opening

A new company, all by clicks, once, with the app's code as it stands at the commit that adds this page.

1. The site is a made-up shop in North Carolina on the SRVC grid, so no figure describes the real product.
2. Drop the file on Records. Where the app asks something, take its own proposal; where it proposes nothing, answer what the file itself
   says; where the file does not say, take the first choice offered. Make the product from the parts list.
3. **If the file has several sheets or lists**, every sheet that holds parts with amounts is confirmed in the app and checked line by line. The product is
   made from the first of them in the file, and the three reports are read for that one. If one sheet holds several lists and the app asks which to
   read, its proposal is taken, and the hand answers have the product both ways, all of them together and the first alone.
4. A row with no part in it (a blank, a heading, a total, a note) is not a line. The hand answers name each such row before the drop.
5. **A part with no amount in the file is a line**, with its amount not known. So is one whose amount is a range or words. **A part with an amount of 0 is
   not a line**, and neither is one the file marks as not fitted.
6. A row that is only the sum of rows listed under it is not a line beside them.
7. Weights and materials are **made up for the test and typed as simulated**, unless the file states its own weight for a line. Line n
   of the product weighs 10 g x n for one. Odd lines use the catalogue's aluminium ingot and even lines its hot rolled
   steel. Only the first 12 lines get these; with 12 lines or fewer, the last gets none. Two lines the file gives one part number are one part: it gets
   the weight of the first of them, which counts on both, and the second gets none of its own.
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

One miss of any of these is a failure. Two inputs with one name and nothing in the file to tell them apart, and a flag that was not needed, are noted and
are not misses. If the file's own words leave open whether a row is a line, the hand answers say so before the drop, with both readings that are right.

**If the file turns out to hold no amounts, or no parts**, no report can be tested on it: that is said here, it counts as neither a pass nor a failure,
what the app said about the file is written down, and the next file in the order is taken with the same rule.

The hand answers are worked from the file after this is committed and before the drop, and stand below.

## Its hand answers, written after the rule was committed at `967e5abf` and before the drop

28,634 bytes, sha256 `4d1efa76694169abdc64715820fd0f9322b227136933ffc71298cd886673844b`. The git blob is the one above. Worked by
`scripts/reports/closed5.py` from the file alone. Counted a second time from LibreOffice's own copy of each sheet, by the amounts and not by the part
numbers, with the carbon added up by material: the same lines, pieces and total.

**Four sheets of one form**, none hidden. Row 1 is a sentence on what the sheet is for, row 2 has the headings, and the parts start on row 3. The first four
columns are Quantity, Part Number, Part Name and Description. Each sheet holds one list. The product is made from the first sheet.

| Sheet | Rows | **Lines** | On rows | Pieces | Rows with an amount that are not lines |
|---|---|---|---|---|---|
| **Purchased Parts**, the product | 26 | **20** | 3 to 22 | 33 | 1: row 24 |
| Fabricated Parts | 18 | **7** | 3 to 9 | 6 on 6 lines. Row 7, knob, has no amount | 2: rows 10 and 11 |
| PCBA | 13 | **4** | 3 to 6 | 5 | none |
| Packaging | 21 | **5** | 3 to 7 | 5 | 1: row 8 |
| Together | 78 | **36** | | 49 | 4 |

No amount is 0, a range or words, no part is marked as not fitted, and the file states no weight. The 36 part numbers all differ, and so do the 36 names, so
**no two lines are one part**.

### The lines of the product

| Line | Row | Number | Part | Amount in the file | Weight, made up | Carbon |
|---|---|---|---|---|---|---|
| 1 | 3 | 3001 | Raspberry Pi 3 Model B | 1 | 0.01 kg | 0.0464662 kg CO2e |
| 2 | 4 | 3004 | hdmi cable-inside | 1 | 0.02 kg | 0.0310230 |
| 3 | 5 | 3009 | MicroSD Card (8gb) | 1 | 0.03 kg | 0.1393987 |
| 4 | 6 | 3010 | Arduino Pro Mini 5v | 1 | 0.04 kg | 0.0620459 |
| 5 | 7 | 3012 | Power Supply | 1 | 0.05 kg | 0.2323312 |
| 6 | 8 | 3013 | Speaker | 1 | 0.06 kg | 0.0930689 |
| 7 | 9 | 3002 | Housing Screws | 4 | 0.28 kg | 1.3010548 |
| 8 | 10 | 3003 | Speaker and Encoder Screws | 6 | 0.48 kg | 0.7445514 |
| 9 | 11 | 3005 | jst Mic Cable 1 | 1 | 0.09 kg | 0.4181962 |
| 10 | 12 | 3006 | jst cable for front pcb | 1 | 0.10 kg | 0.1551149 |
| 11 | 13 | 3008 | Rotary Encoder Cable | 1 | 0.11 kg | 0.5111287 |
| 12 | 14 | 3011 | 18 mm standoffs | 3 | 0.36 kg | 0.5584135 |
| 13 | 15 | 3014 | speaker wire | 1 | none | not counted |
| 14 | 16 | 3016 | RCA mounting screw | 1 | none | not counted |
| 15 | 17 | 3017 | hdmi panel screws | 2 | none | not counted |
| 16 | 18 | 3018 | Serial Number and FCC label | 1 | none | not counted |
| 17 | 19 | 3019 | ethernet cable | 1 | none | not counted |
| 18 | 20 | 3020 | rear 40 pin connector | 1 | none | not counted |
| 19 | 21 | 3021 | Raspberry Pi 40 pin connector | 1 | none | not counted |
| 20 | 22 | 3022 | Arduino 12 pin Headers | 3 | none | not counted |

### The lines of the other sheets, read on their check screens

| Sheet | Lines: row, number, part, amount |
|---|---|
| Fabricated Parts | 3, 2001, Housing Top, 1. 4, 2002, Housing Bottom, 1. 5, 2003, Expansion Plug R, 1. 6, 2004, Expansion Plug L, 1. 7, 2005, knob, **not known**. 8, 2006, Back Plate, 1. 9, 2007, Front Plate, 1 |
| PCBA | 3, 1001, Main_PCB, 1. 4, 1002, Front_PCB, 1. 5, 1003, Encoder_PCB, 1. 6, 1004, NeoPixel PCB, 2 |
| Packaging | 3, PACK001, Product Box, 1. 4, PACK002, Product Box Tape, 1. 5, PACK003, Product Box Insert, 1. 6, PACK004, Product Bag, 1. 7, PACK005, Quick Start Guide, 1 |

### The rows that are not lines, and why

| Sheet | Row | What stands there | Why it is not a line |
|---|---|---|---|
| Purchased Parts | 24 | amount 1, name "Freight", 6.00 USD | **Has an amount and is not a part.** Freight is the price of carriage. Nothing of it is in the product, and it is the only row of this sheet with a name and no part number |
| Fabricated Parts | 10 | amount 1, description "Freight Injection molding", 0.50 USD | **Has an amount and is not a part.** The same, for the moulded parts. No number and no name |
| Fabricated Parts | 11 | amount 1, description "Freight Front Plate", 0.50 USD | **Has an amount and is not a part.** The same, for the front plate, which is a line already on row 9 |
| Packaging | 8 | amount 1, "freight" under Part Number, 0.50 USD | **Has an amount and is not a part.** The same. The word stands in the wrong column, and there is no name |
| Packaging | 15, 17, 19, 21 | under Part Name: "$1.006 per box for 1000 quantity", "Fixed cost:", "Die Cost: $854.00", "Print Plate: $611.00" | Notes on the price of the box in row 3, with no number and no amount. Row 3's unit cost is 1.006, and its fixed cost is written in the file as 854 + 611 |
| Purchased Parts | 26 | "TOTAL", 65.803 | The sum of the prices of rows 3 to 24 |
| Fabricated Parts | 18 | 6.700, no word | The sum of the prices of rows 2 to 13 |
| PCBA | 13 | "TOTAL", 43.020 | The sum of the prices of rows 3 to 6 |
| Packaging | 12 | 3.726, no word | The sum of the prices of rows 3 to 9 |
| Fabricated Parts | 12 | 0.000 twice | A price of 0 and nothing else |
| PCBA | 7, 8 | 0.000 | A price of 0 and nothing else |
| Packaging | 9, 10, 11, 13, 14, 16 | 0.000 | A price of 0 and nothing else |
| all four | 1, 2 | a sentence of the form, and the headings | They name no part of this product. "Accessories, fasteners" on row 1 is the form's own example |
| | | Purchased Parts 23 and 25; Fabricated Parts 13 to 17; PCBA 9 to 12; Packaging 18 and 20 | Blank |

**What is right for a freight row in the app:** left out and named, or flagged, or asked about. As an input with nothing said it is a miss.

### The carbon

| | By hand |
|---|---|
| Materials and parts (A1): 0.57 kg aluminium ingot, 1.06 kg steel | 4.292794 kg CO2e |
| Bringing them in (A2): line 1, 0.01 kg for 500 km | 0.0004425 |
| Making it (A3): 1.5 kWh on the SRVC grid | 0.403506 |
| **Together** | **4.696743 kg CO2e, shown as 4.697** |
| Inputs | 22: 14 counted (12 parts, the truck and the power), 8 not |
| Why not | lines 13 to 20 have no factor (and no weight). None has its amount not known |
| Resting on simulated weights | 4.293 of 4.697 kg, 91.4% |
| Cost of the 20 lines | 59.80 USD. With the freight 65.80, which is the file's own total |
| Share not counted, if it is given by cost | 1.91 of 59.80 USD, 3.19%. A few cents for the power do not change it |

**What each count in a sentence should come to:**

| Where | Right |
|---|---|
| With their carbon: parts | 3 named and 9 more |
| With no carbon counted yet: parts | 3 named and 5 more |
| What is left out and why (ISO report) | 8 inputs, 5 named and 3 more |
| Not counted (EPD draft) | 8 inputs, 4 named and 4 more |
| By stage | A1: 12 counted, 8 not. A2: 1 counted. A3: 1 counted |
| Weights said to be simulated | 12, and each is named, as a figure rests on every one |
| Parts with no weight on record | 8 |
| Parts with no amount on record | none |

If a sentence names a different number of parts first, its "more" is right when the two add up to the same whole.

### What the file leaves open, with both readings

| The question | Taken here | The other reading, and what it would come to |
|---|---|---|
| Is a freight row a line? The form calls its first column "the quantity of the part", and these four rows have a 1 there | **No.** The word says what it is, and it is no thing in the product. We do not hold this to be open | As lines: 21, 9, 4 and 6 lines, 40 in all. The product has 23 inputs, 14 counted and 9 not. The carbon is the same, 4.697, as line 21 gets no weight |
| Do the four notes on Packaging name something, so that the app must say it left them out? They stand under Part Name | **Yes**, by the rule's own words: each has words that name a thing or a cost, and a reader of the screen should learn of it | A note names no part, so nothing need be said of it. This changes no line, no count and no carbon |

**Settled by the lead before the drop, both on the strict reading:**

1. A freight row is not a line. As an input with nothing said by the app, it is a miss.
2. The four price notes on Packaging (rows 15, 17, 19 and 21) must be said to be left out, or flagged. Left out in silence is a miss.

The lead's separate count, written before this one was seen, agrees on every sheet, line, amount and piece, and its own sum of the carbon is 4.696743 kg.

Not open: **the knob** (Fabricated Parts, row 7) is a part with a number, a name and a material, and its amount is blank. By rule 5 it is a line with its amount
not known: never 0, never 1, never dropped. **A price of 0** on four moulded parts (rows 4, 5, 6 and 8) is a price and not an
amount: each of them has an amount of 1 and is a line.

**What makes this file harder than its name said, and what is right for each.**

| The hard thing | What is right |
|---|---|
| The parts are on four sheets, and one device is made of all of them | The rule makes the product from the first sheet alone, so the figure is of the bought parts and not of the whole device. The other three are read on their check screens |
| Four columns could say which part it is: Part Number, Part Name, Description, MPN | The name is the Part Name, alone or with its number. The Description alone is right too where it says which part it is. It does not on rows 3, 4 and 7 of the first sheet (the Raspberry Pi, the hdmi cable, the power supply), nor on rows 10 and 17, which have the same words. A bare number such as "3001" is not a name |
| Most headings have a comment on them, such as "The quantity of the part required for each fully-assembled product." | Not a part of the heading, and never a line or a note of the file |
| The first sheet hides 10 of its columns and Fabricated Parts hides 7. None of the first four is among them, nor the unit cost | Nothing changes. What stands in a hidden column is no reason to drop or to add a line |
| Numbers in other columns: "8.5" speaker wire", "180-210 mm", "12W 8 Ohm", "6' ethernet cable" under Manufacturer, days to deliver, layers of a board | Never an amount |
| "???" and "??" stand where a maker's number and a delivery time are not known | Never an amount and never a reason to doubt the amount, which is there |
| The price of the hdmi panel screws is saved as words, and prices are shown rounded: 0.179 stands for 0.17914 | The price is no mark of this test. If a cost is shown for the 20 lines, it is 59.80 |

**What will be answered if the app asks and proposes nothing**, from the file itself: each sheet is a parts list; `Quantity` says how many go into one;
`Part Number` is the part number; `Part Name` names the part; `Description` describes it; `Manufacturer` is the maker and `MPN` the maker's number;
`Unit Cost (USD)` is the price of one and `Ext. Cost (USD)` the price of the row; pieces are the unit, as the file names none. A freight row is not a part. The knob's
amount is not in the file, so it is left not known if the app allows that. The product is one, made from Purchased Parts, and is called Mycroft, from the file's
name, as no sheet names the product. If the app asks whether the four sheets are one product, the rule has settled it: the first alone. No other column is changed from what the app
proposes.

**If the app makes no product from this file, that is a failure and not a void test**: the file does hold parts and amounts.

Said plainly: the lead opened the file first and counted it apart from this, and this was written without sight of that count. The scripts that click had been
rehearsed on an open file and on a made-up one, so some faults of the app were known by then. They are not used here, and the app's code was not changed.

## What the single run said, on 2026-12-26

**It failed.** The footprint is right, 4.697 kg CO2e, and all 20 parts of the product are there with their names and amounts. But the app took all four freight
rows for parts and said nothing about it, so the product has 21 lines and not 20, and every count that rests on them is one too high. On Fabricated Parts it left out a
real part, the knob, and called it a note.

| | UTC |
|---|---|
| Hand answers committed, `21524221` | 04:09:41 |
| File dropped, once | between 04:10:59 and 04:11:29 |
| Reports exported | 04:15:11 to 04:15:14 |

One new company, all by clicks, in one piece. No script broke and nothing was done twice. The app was the build of this branch, no code changed.

### The marks, one by one

| The mark | | What was seen |
|---|---|---|
| Every line is there, with the file's own amount and a name that says which part it is | **Missed** | The product: 20 of 20, passed. The other sheets: 15 of 16. **The knob** (Fabricated Parts, row 7) is no line. Of the 15, the 11 on Fabricated Parts and Packaging have **no amount to be seen on their check screens**: the table has no column for it. What the app holds behind the screen is right, 1 each |
| No row that is not a line is an input, unless flagged or asked about | **Missed** | **Four freight rows are lines**: Purchased Parts 24, Fabricated Parts 10 and 11, Packaging 8. None was flagged and nothing was asked. The first is an input of the product, called "Freight", 1 piece |
| A row left out that names something is named by the app | Passed | The four price notes on Packaging are named, row 15 in a flag and rows 17, 19 and 21 in a note |
| Two lines are one part only where the file gives them one part number | Passed | 20 parts, 20 numbers, none joined |
| The footprint is the hand answer, to the digit shown | Passed | 4.697 on the product page and in the ISO report, and in the sentence on the simulated weights of all three. The EPD draft's own total is 4.836, and it says that 0.1389 of it is the grid's supply chains |
| Every line is in the ISO 14067 report, for the right reason | Passed | 12 counted, 8 not counted with "no factor". "Freight" stands beside them as a ninth |
| Every count in a sentence is right | **Missed** | **13 wrong of 24 looked for**, listed below. Each is one too high, and each comes from the one freight row |
| Both reading scripts find 0 wrong in each report | Passed | Quality 24 and 4 checks, ISO 44 and 15, EPD 72 and 161. They check a report against the app's own product, which has the freight in it, so they cannot see this fault |
| No page looks wrong by eye | Passed for the eleven report pages, but for the counts | Read by the lead, who did not run it. The layout is right on all of them. The same wrong count stands in two more places than were looked for, and one sentence of the EPD draft misleads: see "What the lead saw" |
| The first page says the weights are simulated, and names each one a figure rests on | Passed | All three reports, the 12 of them by name, 4.293 of 4.697 kg, 91.4% |

### The counts that are wrong

| Where | By hand | The app |
|---|---|---|
| ISO: "Made of N different inputs" | 22 | 23 |
| ISO: first page, inputs with no carbon figure | 8 | 9 |
| ISO: with no carbon counted yet, parts | 3 named and 5 more | 3 named and 6 more |
| ISO: by stage, materials and parts not counted | 8 | 9 |
| ISO: what is left out and why, how many | 8 | 9 |
| ISO: what is left out and why, the list | 5 named and 3 more | 5 named and 4 more |
| ISO: the cut-off, inputs that could not be counted | 8 | 9 |
| ISO: parts with no weight on record | 8 | 9 |
| EPD: with no carbon counted yet, parts | 3 named and 5 more | 3 named and 6 more |
| EPD: parts with no weight on record | 8 | 9 |
| EPD: not counted, how many | 8 | 9 |
| EPD: not counted, the list | 4 named and 4 more | 4 named and 5 more |
| Product page: the carbon covers | 14 of 22 inputs | 14 of 23 inputs |

The same row makes a share wrong that is no count: both reports say **12%** is left out, by cost. It is **3.19%**, 1.91 of 59.80 USD. The 6.00 USD of freight are in the
rest. The product page shows a cost of 65.93 USD with the freight in it, and does not say so.

### What was asked, and what was answered

The app asked one thing of each sheet: to check how it read the columns. Each time its own proposal was confirmed unchanged, as the rule says. It asked nothing else, so no answer
from the file was needed. The product was made from Purchased Parts and named Mycroft.

| Sheet | Proposed and confirmed | Left as "Not used" |
|---|---|---|
| Purchased Parts | Quantity, Part Number, Part Name, Description, Unit Cost, Ext. Cost, manufacturer link | Manufacturer, MPN, Digikey PN and 8 more |
| Fabricated Parts, PCBA | Quantity, Part Number, Part Name, Description, Unit Cost, Ext. Cost | the rest |
| Packaging | the same, but **Fixed Cost (USD) as the price of one** | Unit Cost (USD) and 4 more |

### What the check screens said, word for word

| The rows | What the app said |
|---|---|
| Freight, Purchased Parts 24 | Nothing about the row. It is a line of the table: "Freight", 1, 6. Above the table, before it was confirmed: "On all 21 lines "Ext. Cost (USD)" is "Quantity" times "Unit Cost (USD)" ($65.80 in all)." |
| Freight, Fabricated Parts 10 and 11 | Nothing about the rows. Two lines with no name and no number, a price of 0.5, and "Freight Injection molding" and "Freight Front Plate" as the part's description, in a column that runs off the edge of the panel. "On all 8 lines "Ext. Cost (USD)" is "Quantity" times "Unit Cost (USD)" ($6.70 in all)." |
| Freight, Packaging 8 | Nothing about the row. A line with "freight" as the part number and all else blank |
| The knob, Fabricated Parts 7 | "Flags: a note, a document or words beside the list and not a line of it, so left out, on row 7 (knob)" |
| The notes, Packaging 15, 17, 19 and 21 | "Flags: a note, a document or words beside the list and not a line of it, so left out, on row 15 ($1.006 per box for 1000 quantity); quantity x unit price is not the line total on row 3". "Notes: one cell filled and no amount, so read as words for the lines beside it and not as a part: row 17, row 19, row 21" |
| The totals, Purchased Parts 26, Fabricated Parts 18, PCBA 13, Packaging 12 | Nothing, on any sheet. They are no lines, which is right, and that they were left out is not said. The hand answers did not ask for it before the drop, so it is written here and not counted as a miss |
| The rows with only a price of 0 | Nothing |

### The faults, and the code behind them

Found after the drop, by reading the code and by asking the app's own reader about the same file outside the app. It gave the same lines and the same words as the run.

| | The fault | The code |
|---|---|---|
| 1 | **A freight row with an amount is read as a part, and nothing is said** | `lib/intake/read.ts:110` has a list of words that name no part, and "freight" is in it. It is only asked on line 230, inside the branch for a row with **no** amount that starts on line 217. These rows have a 1, so they pass it and become lines on line 286. Asked there, it would still miss rows 10 and 11 of Fabricated Parts: it wants "freight" alone, and these say "Freight Injection molding" and "Freight Front Plate" |
| 2 | **The knob is left out as a note** | `lib/intake/read.ts:228` takes a row with no amount for a note when it lacks more than half of the columns that nearly every row with an amount fills (lines 177 and 179). On this sheet these were three: Description, Unit Cost and Ext. Cost. The knob has no cost, so it lacks two of three, though it has a number, a name, a process, a material and a finish. **It follows from fault 1**: the two freight rows have no number and no name, so those columns no longer count as filled by nearly all. Without the two rows the same reader keeps the knob, with its amount not known |
| 3 | **The amounts are not on two of the check screens** | `app/w/records/page.tsx:582` leaves out every column that says the same on all lines. The amount is 1 on every line of Fabricated Parts and Packaging, so the one column a person has to check is gone |
| 4 | The price of a box is read as 1,465 USD and not 1.006, and four prices are not read | `lib/intake/rules.ts:449` takes the first column with "cost" in its heading where more than half of the values are written as money. "Fixed Cost (USD)" has one value and it is written so. "Unit Cost (USD)" has 3 of 8. The better test, a heading that says "unit", is on `lib/intake/parts-list.ts:214` and is not reached once a price column is taken. The screen did warn: "on 0 of 1 lines only: check which column holds the price of one". By the rule its proposal was taken. No mark rests on a price |
| 5 | A total with no name beside it is left out in silence | `lib/intake/read.ts:226` drops a row with no name and no amount before line 235, which would know a total and name it |
| 6 | "A part-number column and a quantity column on every line" is said of sheets where it is not so | `lib/intake/rules.ts:308`. Purchased Parts row 24 has no part number, Fabricated Parts rows 10 and 11 have none, and row 7 has no quantity |
| 7 | The drawing on "As made" is cut off at the right at a width of 1440. It can be scrolled to | `components/lcapix/workspace/as-made-drawing.tsx:172` makes the drawing as wide as its widest part, here the key of colours, and centres the boxes in that |
| 8 | The ISO report says the state is not on record, though it was chosen on the site form | `components/lcapix/workspace/site-first.tsx:29`, known from the rehearsal |
| 9 | "ODS number format may be incorrect", 12 times in the server's log as an error with an alert | `node_modules/xlsx/xlsx.js:22965` and `lib/observability/console-json.ts:36`, known from the rehearsal |

### What the lead saw on the pages

- **Two more counts are one too high**, from the same freight row: "9 inputs not counted" under "The limits" on page 4 of the ISO report, and "12 inputs counted, 9 with no factor" at
  stage A1 of the EPD draft. By hand both are 8. With them it is 15 wrong counts. The product page repeats it as "9 parts have no weight" and "covers 22 of 23 inputs", and the drawing as
  "23 inputs".
- **A sentence of the EPD draft misleads.** Page 3 says that its total "is the figure on the product's own page". The draft shows 4.836 and the top of the product page 4.697. The 4.836 is on
  that page only when EN 15804+A2 is picked under Results. The first page of the draft does say what the difference is, 0.1389 kg for the grid's supply chains.
  `lib/workspace/epd-draft.ts:132`. The sentence was the same in the third and fourth tests, and the lead did not see it then.
- **The check screen of Purchased Parts opens on the web links.** The name of the part, its number and its amount stand to the right, outside the panel, and the file's name is written again on
  every row. A person who is asked to check the lines has to scroll sideways for all that matters. `app/w/records/page.tsx:577` takes the columns in the order the file's first line
  has them.
- **The drawing on "As made" cuts through both of its boxes** at a width of 1440 (fault 7). A screen and not a report page, so no mark rests on it, and it looks wrong.

Noted, and not a fault: the product page says "10 inputs not counted" where the reports say 9. The page adds the truck, which has carbon and no cost. By hand it would be 9 and 8.
