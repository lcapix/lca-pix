# T3: reading an ordinary parts list

## Hand counts, written before the app read these files

Counted on 2026-12-25 from the raw files, by a script that shares no code with the app.

| File | Issuer | Lines | Quantity column | Adds up to | Price column | Amount |
|---|---|---|---|---|---|---|
| `parts_list.csv` | NASA JPL | 60 | `# req in assy`, times `assembly multiplier` | 172 parts | `cost pp` | $1,330.38 |
| `y1-motor.bom.tsv` | Opulo | 3 | `Qty`, in `Unit` | 2 pieces, 0.8 m | none | not known |
| `y2-motor.bom.tsv` | Opulo | 3 | `Qty`, in `Unit` | 2 pieces, 1.2 m | none | not known |
| `bottom-light.bom.tsv` | Opulo | 6 | `Qty`, in `Unit` | 2 pieces, 9.65 m | none | not known |
| `bottom-camera.bom.tsv` | Opulo | 6, three of them 0 m | `Qty`, in `Unit` | 2 pieces, 0.7 m | none | not known |
| `mobo-blade1.bom.tsv` | Opulo | 2 | `Qty`, in `Unit` | 2 pieces, 0.8 m | none | not known |
| `blade-jumper.bom.tsv` | Opulo | 2 | `Qty`, in `Unit` | 2 pieces, 0.04 m | none | not known |
| `2022_09_AFE_bom` (sheet) | Dartmouth College | 51 | `Quantity` | 167 parts | none | not known |
| `HardwareX BOM` (sheet) | Dartmouth College | 57, in 3 sections | `Number` | 261 parts | `Cost/Unit` | $650.195 (the sheet prints the same) |
| `bills_of_materials.csv` | Odoo | 17, in 8 lists | `BoM Lines/Quantity` | 38 | none | not known |

An empty unit cell on Opulo's lists is a piece. The HardwareX sheet heads two columns `Total Cost`; the second is empty.

## The open business file, worked by hand before the screens were driven

Opulo's `bottom-light.bom.tsv`: a cable of 0.35 m, two connectors, three wires of 3.1 m each.

As it is dropped it has no price, no weight and no material. So the product's cost, its carbon and its kilograms after
use must all be shown as not known, and each of the 6 parts named.

To test the sums, a person then types a price and a carbon figure for each part. They are what-ifs for the test, not
quotes and not facts about Opulo's parts.

| Part | Amount | Price | kg CO2e | Cost | Carbon |
|---|---|---|---|---|---|
| Cable | 0.35 m | $1.00 a m | 0.05 a m | 0.35 | 0.0175 |
| Connector, JST PH | 1 | $0.20 | 0.01 | 0.20 | 0.01 |
| Connector, JST XH | 1 | $0.10 | 0.01 | 0.10 | 0.01 |
| Wire, red, white and yellow | 3.1 m each | $0.30 a m | 0.02 a m | 2.79 | 0.186 |
| **The product** | | | | **3.44** | **0.2235** |

| Scenario or parameter | Working | Cost | kg CO2e |
|---|---|---|---|
| Shorter red wire, 2.0 m | 3.44 - 1.1 x 0.30; 0.2235 - 1.1 x 0.02 | 3.11 | 0.2015 |
| Dearer cable, $1.40 a m | 3.44 + 0.35 x 0.40 | 3.58 | 0.2235 |
| No XH connector | 3.44 - 0.10; 0.2235 - 0.01 | 3.34 | 0.2135 |
| Cable is `0.35*(1+slack)`, slack 0.10 | 3.44 + 0.035 x 1.00; 0.2235 + 0.035 x 0.05 | 3.475 | 0.22525 |
| The same, slack 0.20 | 3.44 + 0.07 x 1.00; 0.2235 + 0.07 x 0.05 | 3.51 | 0.227 |

After use: a part bought by the metre has no weight the app can hold (a weight is for one piece), so the total must stay
not known and name what has no weight. It must not show a total of the connectors alone.

## What the reader did, before and after

| | Before | After |
|---|---|---|
| Real parts lists read, of the ten above | 2: JPL's and Odoo's | 10. Every line, part and amount count equals the hand count |
| 134 open tables on this machine | | 121 read the same in every way. The 13 that differ are the 8 new parts lists, and 5 factor or statistics tables that are still not recognised and from which nothing is read |
| Older answer set, stage C1 | 19 pass | 19 pass |
| Older answer sets, documents and matching | 14 pass, 7 fail | the same 14 and the same 7: they need the text-reading service, which was not running |
| Bill logs, production log, distributor order, purchases ledger, spend file, payroll, assets, routing | 12 guard tests written first | the same 12 pass, unchanged |

One amount is rounded: the HardwareX sheet's $650.195 shows as $650.20.

## Opulo's list, by clicks

Dropped on Records, confirmed as proposed, made into a product.

| Check | Hand answer | On screen |
|---|---|---|
| As dropped: cost and carbon | not known | not known on Products and on every tab. Four tabs showed $0.00 or 0 at first: corrected |
| With the what-if prices | $3.44, 0.2235 kg | $3.44, 0.224 kg |
| Shorter red wire | $3.11, 0.2015 kg | $3.11, 0.202 kg |
| Dearer cable | $3.58, 0.2235 kg | $3.58, 0.224 kg |
| No XH connector | $3.34, 0.2135 kg | $3.34, 0.214 kg |
| Slack 0.10, then 0.20 | $3.475 and 0.22525 kg, then $3.51 and 0.227 kg | $3.48 and 0.225 kg, then $3.51 and 0.227 kg |
| After use | not known, naming the cable and wires | no number, naming the cable and the three wires |

Two faults were found and corrected on the way: a price or a carbon figure a metre was refused, and After use called the
kilograms of the two connectors "All of it".

After use cannot give a total for this list. A weight is kept for one piece, and four of its six parts are used by the
metre. A weight a metre needs a new column on the parts table, which is Shreya's to approve.

## The sealed business file, chosen from its listing

| | |
|---|---|
| File | `electronics/trezor_one/trezor_v1.1_BOM.csv`, 1,043 bytes |
| Issuer | Trezor (SatoshiLabs), which sells the Trezor One |
| Source | [github.com/trezor/trezor-hardware](https://github.com/trezor/trezor-hardware), commit `d99ad42320a19875c124445195fa56f0dbaff6db` |
| Licence | CERN Open Hardware Licence version 2, strongly reciprocal. Not committed here |
| sha256 | `81cc8beacce39ef21e8d998dd29a6587b3e75ebce7c101b0cf21e9b92a0a8fd2` |

Only the repository's file names and its licence were read. The file itself was not opened before this was committed.

### Its hand answers, written after the code was committed at `a6ae7bd3` and before the drop

Counted by a script that shares no code with the app: 23 lines, 37 parts. The quantity column is `Qty`, the value column
names the part, `Parts` holds the marks on the board. There is no price, no unit and no weight. Two lines have the same
value, `2u2`, in two different packages: they are two parts.

As dropped, cost, carbon and kilograms after use must be not known.

The what-ifs typed for the test: line n of the list costs $0.01 x n, carries 0.001 x n kg CO2e and weighs 0.1 g x n. None
is a fact about the Trezor.

| Check | Cost | kg CO2e |
|---|---|---|
| The product | $3.54 | 0.354 |
| Scenario: a cheaper main chip, $0.05 | $3.39 | 0.354 |
| Scenario: three `1u`, not five | $3.42 | 0.342 |
| Scenario: no `SWD` connector | $3.33 | 0.333 |
| Parameter: `100n` is `7+spare`, spare 1 | $3.55 | 0.355 |
| The same, spare 2 | $3.56 | 0.356 |

After use, 60% recycled and 40% landfill at EPA's figures for mixed metals: 0.0354 kg in all, 0.02124 and 0.01416 kg,
0.005697 kg CO2e to treat it.

### The sealed result: failed

Dropped once on Records, by clicks, on the built app at `a6ae7bd3`, in a new company.

| Step | Result |
|---|---|
| Recognised as a parts list, with no help | pass |
| Columns: quantity, name, marks, description | pass, all four as the hand answer has them |
| 23 lines, 37 parts, no price | pass, and the page says the cost will show as not known |
| Make the product | **failed**: "A value broke a rule of the stock items (stock_items_item_name_check)." |
| Scenarios, after use, parameters | not reached: there is no product |

The cause: the list has a `Description` column that is empty on 18 of its 23 lines. A part takes its name from its
description when the line has one, and an empty description was taken as one, so the part had no name and the whole
product was refused. It is one line in `lib/intake/map.ts` (`partsListModel`). The message is also not one a person can act on.

Nothing was changed after the run. The file has now been seen and cannot be the sealed file again.

This result stays on record as a failed sealed run. From here on the Trezor list is an open file, used to check the fix.

## What was changed after it

A part is named from what its row does say: the description, then the name, the part number, the marks on the board, the
maker's number, the seller's number. Words such as `n/a` or `generic` name nothing. A row that says nothing is asked about on
Records ("Row 7 has a quantity of 2 and does not say what the part is. What is it called?"), and no product is made until
it is answered. Two parts with one name and no number carry their marks, so Trezor's two `2u2` show as `2u2 (C6, C8)` and
`2u2 (C5)`.

Also changed, each a general rule with a test in `tests/lib/intake/parts-list.test.ts` or `table-text.test.ts`:

- A column naming the parent or the assembly is the group a line goes into, never the part's own name.
- A first row alone at the top level is the product itself and is not counted as one of its own parts.
- A row with a negative or empty quantity is left out, and a negative price is not used. Both are said.
- Text saved as UTF-16 or by an older Windows program, decimal commas, and a workbook with a `.csv` name are read.

## The third sealed file, chosen from its listing

| | |
|---|---|
| File | `BW1098OAK_USB3C/Docs/Assembly Outputs/BOM/BOM-BW1098OAK(Production).xlsx`, 16,729 bytes |
| Issuer | Luxonis, which sells the board in its OAK-D camera |
| Source | [github.com/luxonis/depthai-hardware](https://github.com/luxonis/depthai-hardware), commit `0df22b26389f14305365ea69a5eaf1f9565bb56a` |
| Licence | MIT. Not committed here |
| sha256 | `405f0664dd25297f3a51a322dc34e8a3b81c287f2400dad6b8fe7e601a81a8a3` |

Chosen because, of the four unused issuers attached for this run (Luxonis, Ultimaker, mjbots, Prusa), it is the only one whose
listing shows a parts list as a spreadsheet. Only the listing, the front page and the licence were read. The file was
downloaded closed. Its hand answers are written below, after the code is committed and before the drop.

### Its hand answers, written after the code was committed at `ffc1fcee` and before the drop

Counted by a script that shares no code with the app: one sheet with 37 lines and 112 parts, and two empty sheets. On every
line the quantity equals the number of marks on the board.

| Column | What it is |
|---|---|
| `Quantity` | how many go into one board |
| `Description` | the part's description |
| `Comment` | a short name for the part |
| `Designator` | the marks on the board |
| `Manufacturer Part Number 1` | the maker's part number |
| `Manufacturer 1`, `Footprint`, `DesignItemId`, `LibRef` | nothing the app needs |

There is no price, no unit and no weight. As dropped, cost, carbon and kilograms after use must be not known.

The what-ifs typed for the test: line n costs $0.01 x n, carries 0.001 x n kg CO2e and weighs 0.1 g x n. None is a fact
about the board.

| Check | Cost | kg CO2e |
|---|---|---|
| The product | $14.63 | 1.463 |
| Scenario: line 36 (BNO085) at $0.05 | $14.32 | 1.463 |
| Scenario: 15 of line 2 (10uF 0603), not 19 | $14.55 | 1.455 |
| Scenario: line 15 (the barrel jack) left out | $14.48 | 1.448 |
| Parameter: line 1 (0.1uF 0402) is `12+spare`, spare 1 | $14.64 | 1.464 |
| The same, spare 2 | $14.65 | 1.465 |

After use, 60% recycled and 40% landfill at EPA's figures for mixed metals: 0.1463 kg in all, 0.08778 and 0.05852 kg,
0.023545 kg CO2e to treat it.

It passes only if the file is read with no help beyond the one confirmation, the product is made, and every figure above is on
screen to the cent and the gram.

### The sealed result: passed

Dropped once on Records, by clicks, in a new company, on the built app at `ffc1fcee`. Nothing was changed after the run.

| Step | Hand answer | On screen |
|---|---|---|
| Recognised as a parts list, with no help | yes | yes, after the one confirmation a new layout asks for |
| Columns | the five above | the same five, and the other four not used |
| Lines and parts | 37 and 112 | 37 inputs and 112 |
| The product, as dropped | not known | made; cost and carbon not known, no $0 on any tab |
| With the what-ifs | $14.63, 1.463 kg | $14.63, 1.463 kg |
| Line 36 at $0.05 | $14.32, 1.463 kg | $14.32, 1.463 kg |
| 15 of line 2, not 19 | $14.55, 1.455 kg | $14.55, 1.455 kg |
| Line 15 left out | $14.48, 1.448 kg | $14.48, 1.448 kg |
| After use | 0.1463 kg; 0.08778 and 0.05852; 0.023545 kg CO2e | 0.146 kg; 0.088 and 0.059; 0.024 kg CO2e, shown to the gram |
| Spare 1, then spare 2 | $14.64 and 1.464 kg, then $14.65 and 1.465 kg | the same |

What this pass does not show:

- The file gives the parts and how many. The prices, carbon figures, weights, split, scenarios and formula were typed for the test.
- This list is tidier than Trezor's. Every row has a description, so it does not test the fix for an empty one. Trezor's list
  does, as an open file.
- It is one board of small parts, all counted by the piece.

## Every open list, by clicks, on the changed reader

Run at `210f366d` in a new company, before the third sealed file was opened. Each list was dropped, confirmed and made into a
product, and every tab was searched for a $0.

| List | Inputs | Cost |
|---|---|---|
| JPL rover | 60 | $1,330.38, the hand answer |
| Opulo, six lists | 2 to 6 | not known |
| Dartmouth, front end | 51 | not known |
| Dartmouth, HardwareX | 57 | $650.20, the hand answer is $650.195 |
| Trezor One | 23 | not known |
| Jubilee | 128 | not known |
| Mekanika, four machines | 50, 214, 215 and 214 | not known |
| Odoo | 6 products made from its 8 lists; the other two are inputs of these | not known |

No tab showed a $0. Trezor's list was then taken through its hand answers above: $3.54, $3.39, $3.42, $3.33, $3.55 and $3.56,
the carbon beside each, and 0.03540, 0.02124 and 0.01416 kg after use. All are equal. The 0.005697 kg CO2e to treat it shows as 0.006.

## Limits found, not corrected

- *(Put right 2026-12-28: see T6-reader-batch.md, "Lists with levels".)* A list that shows parts inside other parts (Mekanika's) is read flat. A made part and its own parts are both counted, and what
  goes into two of something is counted once. The page says that both are counted.
- A layout confirmed while its price or unit column was empty is remembered without that column. A later file of the same
  columns with prices in it shows the cost as not known, and does not say why.
- A list whose every quantity is 0 makes a product with a cost of 0.
- A part with both a name and a description shows its description on Library and its name on the product's own page.
