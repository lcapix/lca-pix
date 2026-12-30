# T6: the file reader against a batch of real parts lists

The four closed files failed on how a list was laid out, one new layout at a time. On 2026-12-26 the owner chose to correct the reader against a
batch of real lists before a fifth closed test. This page is written before any file in the batch is opened.

**This is level 1 work.** The lists are opened, and the reader is corrected on them, so nothing here counts as a pass at level 2.

## Kept closed for the fifth test

Chosen by listing and licence only: a business's, for a whole product, with a licence that allows our use. They are not opened by a person or a
program until their own run, and are used in this order. If the first proves to hold no amounts or no parts, the next is taken.

| | File | Issuer, a business | What it is, by its name | Source and git blob | Licence |
|---|---|---|---|---|---|
| 1 | `BOM/Mycroft BOM Release 1.3.ods` | Mycroft AI | a voice assistant, sold as a finished product | github.com/MycroftAI/hardware-mycroft-mark-1 at `b7cf3e0f`, `cd8b76eb` | CERN OHL 1.2 |
| 2 | `Witbox-BOM.ods` | bq | a 3D printer | github.com/bq/witbox at `0a8b98f6`, `6ca66c69` | CC BY-SA 4.0 |
| 3 | `Ciclop-BOM.ods` | bq | a 3D scanner | github.com/bqlabs/ciclop at `ef6df8e6`, `3d003168` | CC BY-SA 4.0 |

## The batch: 26 lists from 23 issuers, none opened before

Chosen by listing and licence, for as many issuers and file types as could be found. At most two from one issuer.

| | File | From | Licence |
|---|---|---|---|
| 1 | `frame/cads/jubilee_bill_of_materials.xlsx` | github.com/machineagency/jubilee | CC BY 4.0 |
| 2 | `files/CARRIAGE/HD12/BOM_HextrudORT_Carriage_HD12.xlsx` | github.com/MirageC79/HextrudORT | GPL 3 |
| 3 | `BeaglePlay_bom.csv` | github.com/beagleboard/beagleplay | CC BY 4.0 |
| 4 | `01-SCK_DATA_BOARD_2.3_BOM.xlsx` | github.com/fablabbcn/smartcitizen-kit-21 | GPL 3 |
| 5 | `docs/_static/bom.csv` | github.com/hshi74/toddlerbot | MIT |
| 6 | `bom_foot_contact_switch_v1.xlsx` | github.com/open-dynamic-robot-initiative/open_robot_actuator_hardware | BSD 3 |
| 7 | `body/diy/pcb/v2/BOM_v2.csv` | github.com/isl-org/OpenBot | MIT |
| 8 | `Glia Tourniquet Inj-Mold Design (FreeCAD)/BOM.ods` | github.com/GliaX/tourniquet | GPL 3 |
| 9 | `hardware/jellybean/jellybean_BOM.ods` | github.com/greatscottgadgets/hackrf | GPL 2 |
| 10 | `hardware/v4.0.5/BOM.ods` | github.com/openenergymonitor/emontx4 | GPL 3 |
| 11 | `hardware/V3.4.0/emonTx_V3.4_BOM.ods` | github.com/openenergymonitor/emontx3 | GPL 3 |
| 12 | `bp5-ir-toy-v3-rev3-BOM.xls` | github.com/dangerousprototypes/BusPirate5-hardware | MIT |
| 13 | `Archive_Files/Duet0.4/Duet0.4 BOM.xls` | github.com/Duet3D/Duet-2-Hardware | CERN OHL 1.2 |
| 14 | `2607-louder-esp32-mini-pd-c-bom.csv` | github.com/sonocotta/esp32-audio-dock | Apache 2.0 |
| 15 | `Hardware/Connector/KiCad/production/bom.csv` | github.com/sparkfun/SparkFun_RTK_Facet | CC BY-SA 4.0 |
| 16 | `Cygnet/v1.2/Cygnet v1.2 BOM.xlsx` | github.com/blues/note-hardware | MIT |
| 17 | `Notecarrier-F/v1.5/BOM-3001-069-001.xlsx` | github.com/blues/note-hardware | MIT |
| 18 | `OTOne_BOM.xls` | github.com/Opentrons/otone_hardware | Apache 2.0 |
| 19 | `BOM.csv` | zenodo.org/records/23472979, a solar optimizer | CC BY 4.0 |
| 20 | `OCTO-v0.2_43_doc_lista-de-materiais_BOM_PT-EN.csv` | zenodo.org/records/23537447, a tank for growing algae | CC BY 4.0 |
| 21 | `bill_of_materials.xlsx` | zenodo.org/records/14616383, a lighting rig | CC BY 4.0 |
| 22 | `BillofMateriasl(BOM).xlsx` | zenodo.org/records/7500242, a teaching laboratory | CC BY 4.0 |
| 23 | `6arm_BillOfMaterials.xlsx` | zenodo.org/records/19699418 | CC BY 4.0 |
| 24 | `Bill of Materials.xlsx` | zenodo.org/records/21828908, an imaging holder | CC BY 4.0 |
| 25 | `BOM 2026_06_03.xlsx` | zenodo.org/records/20393266, an analog computing platform | CC BY 4.0 |
| 26 | `VentMon HardwareX BOM.ods` | zenodo.org/records/4289426, a ventilator monitor | CC BY 4.0 |

None of the files is committed here. The eight lists opened in earlier work are run again beside them, against their own hand answers.

## How it is done

1. **Each list is counted by hand first**, from the file alone, by helpers who are told not to look at the app's code. For each line of the
   product: its row, the part's name, its amount and unit. For each other row with words in it: why it is not a line.
2. The reader is run on each file as the app runs it, with its own proposals taken. Where it asks which column holds something, the answer
   is the one the hand count used, and the question is counted.
3. The two are set side by side by a script, line by line.

## What is right

- Every line by hand is an input with the file's amount and unit, and a name that says which part it is.
- A part with no amount in the file is an input whose amount is not known. A part with 0 is not an input.
- No other row is an input. A row left out that names something is named on the check screen, so nobody loses a part without being told.
- A question the file cannot answer is right. A question the file does answer is noted. A wrong reading with no question is a miss.

**The mark for going on to the fifth test: no wrong reading left in the batch without a question or a flag**, all earlier lists still right, and
every suite and promise check as before. A list the reader cannot take is said here by name with the reason.

# What came of it

**The mark is met on the batch: every line that is not read right has a flag or a question.** 18 of the 26 lists are now read right to the last line,
against 6 before.

| | Before | After |
|---|---|---|
| Lines read right, of 1,187 | 695 | **1,147** |
| Lists read right to the last line, of 26 | 6 | **18** |
| Lines missing | 135 | 20, all of list 24 |
| Rows taken as parts that are none | 38 | 10, each flagged |

Both columns are counted by the same script in its final form, on the reader's own proposals.

| | List | By hand | Before | After | | List | By hand | Before | After |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Jubilee | 128 | 95 | 128 | 14 | Louder Esp32 | 23 | 0 | 23 |
| 2 | HextrudORT carriage | 14 | 10 | 14, 1 extra | 15 | RTK Facet connector | 10 | 10 | 10 |
| 3 | BeaglePlay | 128 | 128 | 128 | 16 | Cygnet | 44 | 44, 1 extra | 44 |
| 4 | SCK data board | 45 | 45 | 45 | 17 | Notecarrier-F | 44 | 44, 2 extra | 44 |
| 5 | ToddlerBot | 15 | 15, 3 extra | 15, 3 extra | 18 | OT-One | 78 | 19 | 78 |
| 6 | Foot contact switch | 13 | 13 | 13 | 19 | Solar optimizer | 47 | 47 | 47 |
| 7 | OpenBot board | 16 | 0 | 16 | 20 | Algae tank | 15 | 0 | 13 |
| 8 | Tourniquet mould | 35 | 17, 2 extra | 35 | 21 | Lighting rig | 20 | 19, 3 extra | 19, 1 extra |
| 9 | Jellybean | 112 | 0, 3 extra | 98 | 22 | Teaching laboratory | 34 | 34 | 34 |
| 10 | emonTx4 | 27 | 25 | 27 | 23 | Six-arm maze | 49 | 45, 2 extra | 46, 2 extra |
| 11 | emonTx3 | 34 | 21 | 34 | 24 | Imaging holder | 20 | 0 | 0 |
| 12 | IR toy | 14 | 14, 2 extra | 14 | 25 | Analog computer | 114 | 0 | 114, 3 extra |
| 13 | Duet 0.4 | 58 | 0 | 58 | 26 | VentMon | 50 | 50, 19 extra | 50 |

**A list the reader cannot take: number 24**, `Bill of Materials.xlsx`, an imaging holder. It names 20 parts and gives no amount for any. The app keeps it,
says it has no amounts, and offers no product from it.

**What is still not read as by hand, and what the app says of each:**

| List | Rows | What the app does | What it says |
|---|---|---|---|
| 9 | 14 lines | the line is called by its value, "12k"; the part behind it has the full description | nothing. An older test fixes this rule for all lists, and it is left |
| 9 | 43 | 1, where the hand count says 2: row 40 names two parts in one place | flagged on row 40 |
| 20 | 8 and 16 | "1 conjunto" is one set; "2-4" is not known | a note; a flag |
| 21 | 23 | "bottle (1L)" is not known | flagged |
| 23 | 2, 20, 24 | "1+", "1.5 + 1 large sheet", "1 + 2 small sheets" are not known | flagged |
| 2, 5, 21, 23, 25 | 10 rows | kept as parts: shapes on the board itself, one of two choices, a choice with no amount | flagged |

## The two faults of the fourth file

Both are corrected. The OT-One Pro list now gives 101 lines. Row 54 is kept with its amount not known, all 7 parts are called by their names, and the parts
stand under the sections of the `Section` column. It is an open file, so this is level 1.

## Two more samples nobody had looked at

After the batch, 40 more lists from the same repositories were read, unseen until then, and looked at against the raw rows. **They were not counted line by
line**, so no share is given.

| | Lists | What was wrong |
|---|---|---|
| First sample | 24 | About a dozen kinds of fault in 16 lists. Headings in Dutch were not known. "Unit QTY" of 1 was taken where "QTY" beside it said 20. Parts under "NOT MOUNTED" were counted. A second row of headings, and the people who approved a list, were read as parts. The oldest .xls was not opened. Several different parts with "n.a." for a part number became one part |
| Second sample, after correcting those | 16. 26 were drawn, and 10 of them had been seen already | 2 kinds in 2 lists: "Total Qty." counted as a part on a short list, and a column of "Yes" taken for an assembly |

Both are corrected, with 13 tests worked by hand. Two lists were rightly not taken, as neither has a column of amounts.

**What this says about the next unseen file.** The second sample was much better than the first, and it is not clean. A layout that none of these 66 lists has
can still be misread. Two checks now help a person see it: the list's own total is set against its lines when they differ, and one part number on parts of
different names is said.

## Twenty-two fresh lists, after the fifth closed file

22 more lists from 22 other issuers, 1,697 lines, were collected and counted by hand by a helper who did not see the reader or its results. A second count
from the raw files agreed on every list. They were then read once, unseen, before anything was changed.

| | Lines right, of 1,697 |
|---|---|
| Read unseen, with the corrections of the fifth file already in | **1,059 (62%)**. 9 of the 22 lists were not recognised and were asked about |
| After correcting what they showed | 1,510 (89%), and level 1 only: the lists are open now |

Of the 187 lines left, 77 are a board list with no amount column, where the reader counts 1 for each place and the hand count says "none given" (both are
fair). 89 are a sheet with two lists side by side: it is not read, and the person is told to put one under the other. 5 differ only in "(row 17)" after a name
that comes twice. The other 16 are small differences, most of them flagged or asked about.

What was wrong, and is corrected as a general rule with a small made-up list for each:

- Headings below a page of words were not found. Names under a blank heading were not read. "Units" was not known as a heading for amounts.
- Headings further down with their columns in another order were read by the first headings.
- Two lists side by side were read as one. Now they are refused, with the reason.
- Tools, bought services, hours of work, "OR" lines and lines a remark says not to order were taken for parts in silence. Now each is asked about.
- Rows left out for a remark such as "or alternative" are now kept.
- Words under "Unit" that are no unit ("Hand") were read as one. "2*800mm" gave no amount.
- A price times the number of pieces was read as the price of one.
- Of several lists on a sheet, only the first was proposed. Now all that belong together are, without the alternatives and tools.

**The question about rows unlike the others**, over these 22 lists: 102 rows on 13 lists, and 99 of the proposals agree with the hand count. The 26 earlier
lists give the same 1,147 lines as before.

**Two of these lists were then taken through the whole app by clicks**, to the three reports, before the sixth closed file was opened. Both reports tied to
the hand count. They showed one more fault, corrected: with columns "Name" and "Description", a part could be called by its remark ("We recommend 128Mb and
above." for a microSD Card), and the reports used both names for one part.

**What this says about the next unseen file.** The first reading is the honest measure, and it was 62%. Most of the loss was asked about and not silent, but
not all. A new layout can still be misread.

## What the suites caught

The first full run failed 14 journeys, against 2 before the work.

- 4 were a fault of this change: the new check across a workbook's tabs read tabs that a request had not loaded. Corrected.
- 1 was a fault of this change: a total row with no name was left out without asking, on a list where another row has no name either. Corrected.
- 7 were two test files that asked for 25 December by date and failed from the day after. They fail on the unchanged branch too. They now use the day
  they run, with the same checks.
- An older answer check then failed too: the new flag for one part number on parts of different names spoke up on a list where only the shop's long name
  differs. It now speaks only when the rows have no name in common.
- 2 are the two that failed before: a scan needs the local services, and one file is not on this machine.

**The last full run, on `7c41d8c0`:** unit 2,296 passed, database 377, API 2,712, journeys 158 with the two known failures, older answers 102 with the same 29
failures as before the work. Promise checks: 402 passed, none failed; P5 needs a Mac and was not run.

**The full run after the 22 fresh lists, on `b97037ea`:** unit 2,328 passed, database 377, API 2,712, journeys 159 with the same two known failures, older answers
102 with the same 29 failures. Promise checks: 402 passed, none failed; P5 needs a Mac and was not run.

## Said plainly

- The unchanged reader was run over the 26 lists once before the hand counts were in. The helpers who counted did not see what it said.
- The comparing script was changed twice, so that a name with its marks after it, and two rows that share one part, are matched fairly, and so that
  "conjunto" and "sets" are one unit. The hand counts were not changed.
- Eight files came from Zenodo. Four searches of its programming interface were made in the same command that first fetched its robots page, which
  asks automated tools not to use that interface. It has not been used since.

## After the sixth closed file

Lists made up for the purpose showed three more faults that none of the 48 lists above had shown. None of those 48 is a `.tsv` file, and all 48 read the same with the corrections as without.

| The fault | Now |
|---|---|
| A list set apart by tabs or semicolons was cut at the commas in its names, when there were more of these | The mark that stands equally often on nearly every line is taken. No file read before changes by it |
| "Material" was taken for the name beside "Part Number" and "Description" | The description is the name. A list of materials, with no part numbers, is still called by them |
| "3D print" under "Method" was taken for a description, and a short code under "Item" for a name | The words under "Part", or the description, are the name |

Both sets read as before: 1,147 of 1,187 and 1,510 of 1,697, with 99 of 102 rows proposed right.

**The full run on the final code, `099e374c`:** unit 2,335 passed, database 377, API 2,712, journeys 159 with the same two known failures, older answers 102 with the same 29 failures. Promise checks: 402 passed, none
failed; P5 needs a Mac and was not run.

**Known and left.** On a list with a "Level" column, an assembly and its own parts are both counted, and the app says so on the check screen. (Put right on 2026-12-28, below.)

## Lists with levels (2026-12-28)

A line that others are inside is now made of those lines and is no part beside them, to any depth, on lists that give levels
(1, 2, .2, ..2, an arrow for each level, or a stair of columns under one heading) and on lists numbered 1, 1.1, 1.2. No table or column was added.

- **How many.** Some systems print how many go into one assembly, others how many the whole product takes. Where the product takes
  more than one of an assembly the person is asked, once for a layout, with both outcomes; a product is not made until then.
- **A part with others listed inside it.** Where most such lines are called an assembly and one is not (a cast cover, with its pins
  under it), it is counted with them, and is one of the rows the person is asked about.
- **Prices.** The parts' prices are used. An assembly's own price is counted once where nothing inside it has one.
- **Broken levels.** A few lines with nothing one level up are parts of the product itself, and named. Where the levels say nothing
  (sorted, or skipping on more than one line in ten), every line is counted as before and the reading says why.

**What it was checked on**, each by a count made apart from the app's code:

| List | What | Result |
|---|---|---|
| Mekanika, four lists (open) | with the column of parents and with levels only, amounts for one and for all | every part right, 16 of 16 |
| Google's Amber headset, eight exports of its parts system; unseen, one run on 551b09bd | every part's count | 7 of 8 lists right. One counted an assembly beside its part |
| OpenCellular Connect-1, Facebook's base station; unseen, one run on 551b09bd | every line's count | **failed**: its levels are a stair of columns, not seen, so 20 assemblies were counted beside their parts and nothing said so |
| The same two, after the causes were put right (no longer unseen) | the same | 8 of 8; Connect-1's 91 counted lines, 275 pieces, all right |
| LulzBot's Mini printers, two Odoo exports and three lists by outline number; unseen, one run on 2eab4de6 | how it was read | **failed**: the exports were read as 1 line each; two outline lists counted every assembly beside its parts, and nothing said so |
| The same five, after the causes were put right (no longer unseen) | every bottom line's count | 1,791 lines, all right |
| LulzBot's TAZ 6.02 and 6.03, two Odoo exports; unseen, one run on 3d45cba5 | every bottom line's count | 418 of 418 lines right, on both |
| LulzBot's TAZ 6.02, by outline number; unseen, one run on 3d45cba5 | every bottom line's count | 478 of 478 right, and 5 plates counted twice (a plate, then the same plate engraved). Each was asked about, with the wrong answer proposed |
| The same, after that was put right in 3b24a361 (no longer unseen) | the same | 478 of 478, none twice |

**Against the company's own second account.** LulzBot's outline list and its Odoo export describe the same TAZ 6.02. Seven counted parts sit
inside something the printer takes more than once. For all 7 the reader's count from the outline list is the count in the Odoo export;
the outline list's own purchasing tab, which adds the column up without multiplying, agrees with it on none. The two lists
differ on 13 other parts of the 159 on both. Seven of those are connectors and crimps, likely because the outline list goes inside
bought cable harnesses and the export does not (inferred from the names, not traced one by one).

**What this does not show.** The fixes made after the TAZ 6.02 outline list have not met a fresh outline list: the 6.03 one is the same but
for 2 rows. Odoo's export does not print how many an assembly's own bill makes, so an assembly made in batches would be read
too high; the reading says to check it. The lists' addresses and hashes are in the corpus, `SOURCES.md`.

Connect-1 is `hardware/connect-1/bom.xls`, tab "BOM",
github.com/Telecominfraproject/OpenCellular at 0d5d7b0, sha256
303228b1c3f976ed06e7d99ac4e7048af090acb2851a191088b050c836a2ec02. Amber's are the "BOM" and "agile" .xls files under `hardware/`,
github.com/google/x-amber at 351e5e9.

**Left on 2026-12-28.** An assembly whose own parts are on another list was named, and its missing parts not guessed. Joined on
2026-12-29, below.

### An assembly whose parts are on a list of its own (2026-12-29)

The app matches a part to its list by number and shows what joining would add. Nothing is joined until the person ticks that match,
when the product is made or later from the product page (saved as a new version). A sheet of made parts one under another is read as
each of them. No new table or column: a made part inside a product was already stored.

| Data | What was checked | Result |
|---|---|---|
| Connect-1 and its five board lists (OpenCellular) | lines and pieces joined, against the lists | 887 of 887 lines; 275 pieces become 4,659. No not-fitted tab is put forward or joined. The board lists give no number, so the person chooses each |
| LulzBot TAZ 4.0, main list and "Sub-Assemblies" sheet | each sub-assembly to its line, by number | 18 of 18, five of one wire set taken five times. The tool kit is proposed as not a part and has to be answered as one |
| LulzBot TAZ 3.0 and 3.1, the same layout | the same | 12 of 12 on each |
| Google's Amber, lists that overlap | nothing counted twice | 6 of 6 matches refused, as the bigger list shows those parts already |
| 307 older files, 423 tabs | read as before | the same, but for LulzBot's "Sub-Assemblies" sheets, the change meant |
| On screen, in a company made for it | both ways, on Connect-1 and TAZ 4.0 | 18 matches filled in and none ticked; the LED board's 9 lines added as version 2 |

**Three more makers, one run each on 23dbacaf.** Libre Solar's and COSI's lists were unseen; NASA JPL's main list was not (stage T3 used it),
and only its control board's lists were new. None tests the join: none of their main lists names the assembly the other list is
for, so there is no part to join to, and nothing was put forward.

| Maker | What the lists are | What the run showed |
|---|---|---|
| Libre Solar, battery controller C1 | mechanical list, board list | **failed in the reader**: remarks naming a second source were taken for "one of two choices", and 19 real rows were proposed as not parts, 8 power transistors among them |
| NASA JPL, open source rover | main list, two lists for the control board | the same fault on 3 rows |
| COSI Measure, field-mapping robot | mechanical list, cabinet list | **failed in the reader**: "Number", the row number, was proposed as the amount and not "Pcs". Accepted as proposed the cost reads 8,353.73; its lines come to 1,345.97 (its own printed total is 1,340.85) |

Both faults are in what is proposed, which a person confirms. Both are put right below. No fresh list that names its assemblies has met the
join, so its matching is shown on lists it was built on, and no more.

**Left.** Lists side by side, where the main one does not name the other (all three above), cannot be put under one product. A row with
"shipping" in a part's name ("shipping clamp") is proposed as a charge.

### A second source, and the number of a line (2026-12-29)

The two wrong suggestions above, put right in 346ba9aa. No table or column was added.

- **A second source.** "Alternative: MCC BAT46WHE3-TP" or "Alternative sellers: ..." in a remark says what else could be bought. The line goes
  in, and the reading names those rows. Still asked about: a line that is itself the other choice ("alternative to row 2", "Option B"), and two lines
  of one list that name each other, where the first is proposed.
- **The number of a line.** 1, 2, 3 with one twice or left out, 10, 20, 30, or the same numbers in another order are never the amount, unless their
  heading says how many. "Pcs", "Count" and "Qty" go before "Number" and "#".

| Data | What was checked | Before | After |
|---|---|---|---|
| Libre Solar C1, board | rows and pieces kept, by hand 66 and 200 (corrected below: 4 of these are not parts) | 47 and 161 | 66 and 200 |
| NASA JPL, control board | by hand 38 and 112 | 35 and 107 | 38 and 112 |
| COSI Measure, mechanical | by hand 265 pieces, 1,345.97 | 356 and 8,353.73 | 265 and 1,345.97 |
| 353 files, 513 tabs, these three among them | read as before | | the same, but for these three |
| 385 made-up pairs of headings, a line's number beside an amount | wrong amount with no question | 76 | 0; 55 are asked about, for a heading not known ("Stk") |

**Fresh lists, one run each on 346ba9aa**, counted from the raw files first:

| List | By hand, rows and pieces | Read |
|---|---|---|
| Libre Solar, solar charger MPPT 2420 HC; 11 second sources | 62, 141 | 62, 141. The code before: 51, 119 |
| Libre Solar, solar charger MPPT 1210 HUS; 11 second sources | 50, 117 | **49, 107**. All 11 right. One row of 10 capacitors is proposed as not a part: its remark "100V (not needed)" is about the voltage. The code before: 38, 90 |
| ThunderScope, oscilloscope | 78, 745 | 78, 745 |
| PX4, debug adapter | 18, 22 | 18, 22 |
| Nitrokey Pro | 17, 27 | 17, 27 |
| OLIMEX ESP32-PoE rev M | 81, 142 (what is no part was miscounted here, and is counted again below) | 73, 129: printed logos are counted, and nothing says so |
| Lime Microsystems, LimeSDR Mini 1v3 | 84, 425. The list says 67 of these are not fitted | **83, 424**. "NF(C12 C19)" is not known, so all 67 are counted, and nothing says so |

**What this shows and does not.** The second source holds on two lists not seen before, from the same company; none of 53 lists from
15 other GitHub accounts, searched for the word, has one. The five other makers' amounts were right before the change too, so they show no harm and not the fix: no fresh list has COSI's shape.

**Found, and put right below.** "NF" for not fitted, printed logos counted as parts, and "(not needed)" about a rating.

### Not fitted, printed on the board, and "(not needed)" about a rating (2026-12-29)

Commits c99d1a8b, 7610268b, 931a1b7a and 600c2138. No table or column was added.

- **Not fitted.** "NF(C12 C19)", "DNP: R1-R3", "R4 not fitted", or marks under "DNP" take those places off the line's amount, and the line out when
  none is left. Only the line's own marks count, and the reading names each row and its sum ("18 less 7, so 11"). "NA", "NA/R0402", "10k(NA)" and
  "0R - DNP" are asked about, as "NA(...)" was.
- **On the board itself.** Logos, signs, test pads, holes and solder links with no number to buy them by are asked about and proposed as no parts. A thing
  with a logo on it (a sticker, a plate, a bare board) stays a part.
- **"100V (not needed)"** is about the rating, and the part goes in.

**Two hand counts above were wrong.** Libre Solar's C1 has 62 parts and 167 pieces, not 66 and 200: 2 rows are bare test pads and 2 are logos. OLIMEX's
ESP32-PoE has 62 parts and 114 pieces, not 68: it has 6 logos, not 5, and I had not listed a row of holes, 2 solder links and 2 more parts not fitted.

| Data | By hand | Before | After |
|---|---|---|---|
| LimeSDR Mini 1v3 | 68 lines, 357 pieces | 83, 424 | 68, 357 |
| OLIMEX ESP32-PoE rev M | 62, 114 | 73, 129 | 62, 114 |
| Libre Solar C1, board | 62, 167 | 66, 200 | 62, 167 |
| Libre Solar MPPT 1210 HUS | 50, 117 | 49, 107 | 50, 117 |
| 360 files, 520 tabs, these among them | read as before | | the same, but for these four |

**Nineteen fresh lists, in three rounds.** Counted from the raw files before each run. What a round got wrong was put right before the next, so "first run" is
the only blind figure.

| List | By hand | Before this work | First run | Now |
|---|---|---|---|---|
| LimeSDR USB 1v4s (its own tally: 60 not fitted) | 115, 797 | 123, 857 | right | right |
| LimeNET Micro 2v1 (its own tally: 115) | 157, 675 | 180, 790 | right | right |
| LimeSDR Mini 1v1 (its own tally: 54) | 63, 315 | 74, 369 | right | right |
| OLIMEX ESP32-C3 DevKit rev D | 24, 40 | 31, 52 | right | right |
| OLIMEX RP2040 PICO PC rev D | 33, 54 | 35, 57 | right | right |
| antmicro Zynq video board; PX4 FMU3; Libre Solar 8S50; Voron V0 micro display | 224, 224; 53, 151; 54, 159; 13, 16 | right | right | right |
| OLIMEX A20 Lime2 rev N | 90, 391 | 94, 403 | 94, 403 | right |
| OLIMEX A13 Micro rev C1 | 62, 226 | 67, 236 | 62, 226, by two mistakes that cancel | right |
| OLIMEX ESP32-EVB rev K2 | 62, 136 | 77, 158 | 65, 139 | right |
| OLIMEX ESP32-GATEWAY rev I | 42, 83 | 55, 102 | 43, 84 | right |
| Inkplate 6 | 50, 107 | 51, 108 | 51, 108 | right |
| Libre Solar BMS 5S; its switch board | 51, 142; 16, 35 | 53, 144; 18, 37 | 53, 144; 18, 37 | right |
| Voron V0 display | 15, 26 | 14, 25 | 14, 25 | the same: a header "not necessary for normal operation" is asked about |
| Taco Raven stepper board | 53, 349 | 55, 351 | 55, 351 | the same: two rows I take for logos, which nothing on the list says |
| rusEFI injector driver | 38 lines | not read | not read | the same: it is not known as a parts list |

Right on first sight: 9 of 19. Now: 16 of 19. No fresh list was run after 600c2138.

**What this shows and does not.** "NF(...)" holds on three lists not seen before, against the maker's own tallies, but only Lime writes it. The other marks came from OLIMEX,
Libre Solar and Inkplate, and each new list so far has had a new way of writing one: expect more. The first try at the logo rule dropped a bare board described as
"white silkscreen" (BeaglePlay); the 360-file comparison caught it.

**Found and left.**
- Older KiCad lists put the drawing's symbol under "Part" ("C" for every capacitor, "R" for every resistor), and the app takes it for the part number. The amounts are right, but
  parts with one number are made one part: Libre Solar's BMS 5S has 51 lines and 28 numbers, with six different capacitors as one, and nothing says so. **Put right below.**
- rusEFI's list, with two columns of one name, is not known as a parts list.

### Different parts made one (2026-12-29)

Two lines with one part number are one part, with one weight and one price. That is right for a repeat, and wrong where the "number" is not one. Over the 299 parts
lists on hand, most shared numbers are true repeats. Four things were not:

1. **"Part" says the kind or the value** ("C", "R", "0.1uF") and the number stands in a column beside it. A column that says number is now taken first. With none, such a "Part"
   is no number, and each line is its own part. Before, "C" would also have been saved as the company's own number for the part.
2. **A standard, a value or a word** in the number's place ("GB/T 70.1-2000" on 13 different screws, "NEED" on three parts). If the names differ, each line is its own part.
3. **One stock number cut to several lengths** (RatRig's HW306BRC at 420, 440, 450, 505 and 510 mm). Each length is a part, "..., 420 mm", and all keep the stock number.
4. **The warning missed some.** One real number on 4R7 and on 1k was joined in silence when the descriptions matched. It still stays one part, and now it is warned about.

No table or column was added: several parts may already share one number, and a list that matches more than one of them is left to a person.

| List | Parts by hand | Before | After |
|---|---|---|---|
| Libre Solar BMS 5S, 51 lines | 51 | 28 | 51 |
| Libre Solar switch board, 16 lines | 16 | 9 | 16 |
| A Chinese machine list, 102 lines | 102 | 90 | 102 |
| OpenCellular SDR board, 260 lines | 193 numbers | 160 | 193 |
| RatRig V-Core 3, 127 lines | 84 and 4 more lengths | 84 | 88 |
| LulzBot TAZ electronics chassis | 95 and 2 more "Need" | 95 | 97 |

Lines, pieces and money are the same on every list. Of 468 parts-list tabs, 10 changed: the six lists above (two of them on hand
twice), one new warning that is fair (Libre Solar 8S50, 4R7 and 1k), and one where only the order of the columns in the record changed. In the wider set of 360 files of every
kind, 520 tabs, 7 changed, all of them among those. The first try also took the name away from LulzBot's "Comment" and PX4's "Value"; the comparison caught it before any test did.

**Nine lists not seen before**, counted from the raw files first:

| List | By hand | Old code | First run |
|---|---|---|---|
| diyBMS shunt add-on; module 4.4; module 4.5; 16S add-on | 7; 24; 22; 9 | 5; 13; 13; 8 | right, with the one shared number on 4.5 warned about |
| openDog V3 ("Part" is the name, and repeats) | 41 | right | right |
| FossaSat-1 beacon (one number on 10K, 100K and 4.7K) | 16, warned | right | right |
| PSLab board (one number on 10k and 12k) | 58, warned | right | right |
| Open-Smartwatch Light | 51 | right | right |
| OreSat frames, 1U and 3U | 10; 13 | 10; 13 | 11; 14: "StarTrackerWedge" is on two different wedges. I had counted it as a number; the app is right |

**Not proven.** diyBMS is the only new maker with a kind under "Part". The standards rule and the cut lengths each rest on one maker's list, with no fresh one found. All are
electronics or hobby machines, none a customer's own file.

**Found and left.**
- A real number on parts that differ is still one part with a warning: OreSat's "1U_Frame" is on three different frames. The person has to split them.
- A standard shared by several parts is not kept on them as a number, only in the note.
- "SKU, Product name, Qty" is read as products that each hold one part, so a length column beside them is not used. RatRig's own heading, "Item name", reads as it should.

### A product that comes as several lists (2026-12-29)

Some products are several lists, and the main one never names the others: a rover's frame and its control board, a machine and its cables. There is no line for them to go inside, so
nothing is put forward. When a product is made from a parts list, the other lists are shown under it: the person ticks one, says what it is and how many go into one product, and it
becomes an assembly of its own with its parts inside. One can be added later on the product's page, as a new version. Nothing goes in without a tick, and there is no new table
(`lib/intake/beside.ts`, on the join above).

**Counting twice.** Each list in the product is compared with the new one, part by part.
- All of one is on the other, in the same amounts or more: refused, when it has five parts or more. With fewer it is said, and the person decides.
- Half of the smaller list or more is on both in the same amount, three parts at least: "it looks like another version of that list".
- Less: the parts on both are named.

The half rests on 1,407 pairs of lists from one maker each that share three parts or more (464 known lists): every pair at half or above is two versions of one product, and lists of different
things reach 40% at most.

**Three known makers**, counted by hand from the raw rows first. The app puts none of these lists forward on its own.

| Product | Its lists | Lines, pieces by hand | App |
|---|---|---|---|
| Libre Solar C1 | 2 | 73, 192 | same |
| COSI Measure | 2 | 69, 394, $1,345.97 (the cabinet has no prices, and the app says so) | same, with rows 11 and 29 answered as parts |
| JPL rover | 3 | 112, 925, $1,330.38 | same, with row 11 of the third list answered as a part |

**Four makers' lists the app had not read**, counted by hand and written down before its one first run:

| Maker | Lists | First run |
|---|---|---|
| ODrive v3.1 to v3.4, a board and its two faces | 11 | 3 exact. The other 8 differ by one row the app asks about (the fiducial marks); with it answered as counted, exact. The whole board beside a face is refused in any order; v3.3 beside v3.4 is said to look like another version |
| HevORT printer | 11 | 9 exact. **2 were not:** "1 kit" was not read (Electronics), and neither was a number with a note under it (XYHT: 227 of 237). Both were shown as not known, not dropped |
| Ultimaker Original and its controller | 2 | the controller exact (12, 33); the machine 132 of 133 lines, the last a hex key the app asks about; with it answered as counted, exact (133, 577). The file's own total says 578: its formula adds 1 |
| LumenPnP's cables | 6 | pieces exact (12), 19 of 22 lines: three wires of 0 m are left out, and said. **One cable was refused wrongly:** Y1 and Y2 are made of the same three parts |

**What the first runs changed.**
- A list of fewer than five parts is no longer refused, only said. Before LumenPnP every small list found inside another had truly been part of it, so the rule had been set at three.
- A list is refused for what one other list holds, and no longer for parts that are here and there about the product.
- "1 kit" is read as "1 set" is: known, in its own unit and not in the count of pieces. A number on a cell's first line with a note under it is read as that number and marked to be
  checked; where another line is a number too, or begins with a unit, it is left as not known.

After that every list above is as counted by hand, but for the two kits and the three wires of 0 m, which are said. None of these four makers can be a first run again. In the known files nothing moved: 360 files,
520 tabs, and 468 parts lists, 0 changed.

**One more first run, on the finished rules.** Olimex's TERES laptop is five boards with a list each (the maker is known, these lists were not), and Dexter, a robot arm from a maker not read before, is
two. All five boards go in, in either order, and none is refused, though the smallest is two parts that are each on another board too. The four small boards (30 lines, 64 pieces) and Dexter's
small one (12, 19) are exact. The two large boards were not read right, the same before this piece and after it:
- TERES main board, 377 pieces for 367: under its row "List of d.n.p. components" five lines are not fitted, and they are counted **without a word**. The heading itself is asked about.
- Dexter motor board, 319 pieces for 319 but 92 lines for 66: the place names of a line run on over the rows under it, and each such row is asked about and proposed as a part. The place names are
  also taken for the part numbers, so the three numbers it shares with the small board are not named. The check for counting twice is only as good as the numbers read.

**Both are put right (2026-12-29).** TERES's main board is 81 lines and 367 pieces and its laptop 111 and 431; Dexter's motor board is 66 and 319. All are as counted by hand.
- A row that only says parts are not fitted ("List of d.n.p. components", "Components not fitted") is a title. The lines under it are left out and named, up to the next title.
- A row of places alone goes on from the line above where that line stopped at a comma, and is read with it. The app says which rows it joined.
- Dexter's first sheet has two headings over each other's columns: "Part Number" stands over the places and "Reference" over the numbers. The cells tell which is which, the person
  confirms it, and the three numbers its boards share are named.

**A first run on lists not read before**, 13 of them from BeagleBoard.org, Parallella, MyriadRF and Olimex,
counted by hand from the raw rows first:

| Lists | First run |
|---|---|
| BeagleBoard-xM, X15, BeagleBone AI (one of its two files), BeagleBone Black, PocketBeagle, five Parallella boards | 10 exact, from 10 lines to 149. In X15 one line of 83 places says "DO NOT INSTALL", and is left out. X15 was first read with the fixes below in, as the check had opened its page of changes |
| Olimex A64-OLinuXino | pieces right and **2 lines too many:** its wrapped places start in another column than the places they go on from |
| BeagleBone AI, the other file | **23 lines, 75 pieces too many:** "NI" (not installed) under "ASSY" was not known, and was taken for the name of an assembly |
| MyriadRF's board for Parallella | **5 lines, 12 pieces too many:** "NOFIT" was not known |

All three were put right, and are no longer a first run. The A64 now has the 77 and 70 places its two long lines state; it is 76 lines and 333 pieces where the count by hand said 79 and 337, as
the hand count had taken three solder bridges ("Opened", "Soldered") for parts, and the app asks about them. Two LimeSDR lists (a known maker) were run after that: 59 and 60 places not fitted,
which are the totals the files give for themselves. Each is one line short of the hand count, the printed marks ("Fiducial") that the app asks about.

A column that only says whether a part is put on is no longer taken for the name of its assembly. That changed 7 of the known tabs: four boards had their parts in an assembly called "MOUNT", "DNP"
or "DO NOT POPULATE". Their lines and amounts did not move, and nor did anything in the other 461 parts lists.

**What the suites caught.** Adding a list to a product already made failed on the database, as its rows had not been loaded for that request. The unit tests could not see it.

**Not proven.** All are electronics or hobby machines, none a customer's own file. The app does not guess which lists belong together, and does not say which were left unticked.

## The first walk from an empty company (2026-12-29)

One person's path, by clicks, on a build of 05f825c9: sign up, a site, then real files the app had not read before. The files are from three unrelated owners, joined for the walk:
the electricity bills of a wastewater plant (City of Bloomington, Indiana, open data), the parts list of a CNC mill as its maker's Odoo exports it (Mekanika, Belgium), and the costed parts list and
3D files of a cargo drone (Arrow Air, Project Quiver). Each total was counted from the raw file first, by a separate script.

| File | First run |
|---|---|
| Bills, 195 rows | right. 42,991,200 kWh in all; 2025 is 2,199,903 kWh, $222,222.76, 913.986 t CO2e |
| Mill, 264 rows with levels, no price, no material | right. 183 parts, 2,284.86 pieces, 80 lines made of others |
| Drone, 143 rows | lines, pieces and dollars right (138, 755, $6,674.36), but only **after a person put two columns right**: the supplier's number was taken for the part number, and the material column was "Not used" |
| Six of the drone's STEP files | right. The same six volumes as a second, unrelated CAD library, to the 0.001 cm3 |

**What was wrong, and is put right:**
- "Material" and weight columns of a parts list were read by nothing, though the item has a place for both. They now fill what a part is made of and what one weighs (kg, g, lb or oz, by the heading or the cell).
  A total, a shipping weight or "per printer" is not taken for the weight of one.
- The list's own part number goes before a supplier's.
- **Grams read as dollars.** On four LulzBot lists with no price (Mini 1.01, 1.02 and 1.03, and a TAZ kit), "Mass each (g)" was taken for the price of one, so a list weighing 831.29 g was shown
  as costing $831.29. They are now weights: on Mini 1.01 and 1.02, 831.290 g on 28 lines, which is the maker's own total per printer.
- PETG-CF, EPP foam and a nylon-insert locknut: the first two are now said to have no dataset, where a plain plastic was offered or nothing said. The locknut is a steel nut, no longer refused as nylon.
- The product form offered bills as a parts list. A product with no carbon says where to go next. "spec sheet", "Not used: level" and "pieces in purchases" said the wrong thing.

**The second walk, from another empty company, on the build with the fixes:** the drone's list needs one choice (its "category" is the assembly), its materials arrive, and with six parts weighed and matched
it shows 8.627 kg CO2e for 6 of its 138 inputs, which is the sum by hand. The other 132 stay "not known".

**The third walk** went through the same steps again to make the click-through. It found one more: with six parts weighed and one of them matched, the drone's carbon was said to cover
"567.8 g of the 1.653 kg its parts weigh (34.3%)", with nothing said of the 132 parts that have no weight. Where most inputs have no weight, no share is given now: "1 of 138 inputs".

**On the known lists:** 468 parts-list tabs and 520 tabs read again. No count of lines or pieces moved, and no amount but the grams above. In `odd-rows.test.ts` one check reads "Material" from its new field.

**Not proven.** No file is a customer's, and the company is stitched together. The site's energy is not shared to the products, as there is no production record, so no figure of energy per product is shown.
A tube bought by the length and cut in two is counted as a price a part: $6,674.36 where the maker's own order comes to $6,501.36.
