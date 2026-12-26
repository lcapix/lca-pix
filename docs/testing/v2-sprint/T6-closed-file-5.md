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
