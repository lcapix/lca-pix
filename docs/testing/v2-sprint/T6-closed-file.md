# T6: the file kept closed until its single run

Written before the file was opened by a person or a program. Only its listing was read.

| | |
|---|---|
| File | `BOM_LT-PAM.csv`, 957 bytes |
| Record | "Low-Cost and Tough Pneumatic Artificial Muscle (LT-PAM): Design Files and Documentation", [Zenodo 21862439](https://doi.org/10.5281/zenodo.21862439) |
| Issuer | Authors at Hokkaido University of Science, Osaka Institute of Technology and NIT Matsue College |
| Licence | CC BY 4.0. Not committed here |
| sha256 | `d565ae6f1856ff4ea3c570283c84f02ad21bd179e735dd874dd3b99205a89892` |

**Why this one.** Its listing says it holds every bought part with its supplier, part number, quantity and cost. That is one table
with the columns the app needs, so the run tests the reports and not the file reader. **The issuer is a university and not a
business**, and the parts list is short. No opened list comes from it.

## What will be done, fixed before opening

A new company, all by clicks, once. Whatever the run says is the result.

1. The site is a made-up shop in North Carolina on the SRVC grid. The real maker is in Japan, so no figure describes the real product.
2. Drop the file on Records. Where the app asks something, take its own proposal.
3. The listing names no weight and no material, so these are **made up for the test and typed as simulated**. Line n weighs 10 g x n.
   Odd lines use the catalogue's aluminium ingot and even lines its hot rolled steel.
4. The last line gets no weight and no material, so the reports have something not counted.
5. The first line's part comes 500 km by truck. The last step uses 1.5 kWh.
6. Export the three reports by clicks, with a contact and a purpose typed in.

**It passes when** both reading scripts find 0 wrong figures in each report, no page looks wrong by eye, every line of the file is
in the ISO 14067 report as counted or not counted, and the reports say the weights are simulated.

The hand answers are worked from the file after the code is committed and before the drop, and stand below.

## Its hand answers, written after the code was committed at `ee22cedd` and before the drop

Worked by `scripts/reports/closed.py` from the file alone. It has 8 lines: 7 parts and one tool.

| Line | Part | Amount | Weight, made up | Carbon |
|---|---|---|---|---|
| 1 | Braided sleeve | 1 m | 0.01 kg | 0.0464662 kg CO2e |
| 2 | Silicone tube | 1 m | 0.02 kg | 0.0310230 |
| 3 | Hose clamp (two-ear) | 2 pieces | 0.06 kg | 0.2787975 |
| 4 | One-touch straight union fitting | 2 pieces | 0.08 kg | 0.1240919 |
| 5 | ABS cement | 1 | 0.05 kg | 0.2323312 |
| 6 | 3D-printed ABS end plug | 2 pieces | 0.12 kg | 0.1861378 |
| 7 | 3D-printed mounting holder | 2 pieces | 0.14 kg | 0.6505274 |
| 8 | Crimping tool | 1 | none | not counted |

| | By hand |
|---|---|
| Materials and parts (A1) | 1.549375 kg CO2e |
| Bringing them in (A2): line 1, 500 km | 0.000442 |
| Making it (A3): 1.5 kWh on the SRVC grid | 0.403506 |
| **Together** | **1.953324 kg CO2e** |
| Inputs | 10: 9 counted, 1 not |

What makes this file harder than its listing said:

- **Its prices are in yen.** The app works in dollars, so ¥648 must not become $648. Right is "not known", or a question.
- **Two lines are in metres**, with the unit inside the amount ("1 m"). A weight for one is then a weight for one metre. If the app
  cannot weigh a metre, right is "not counted" with the reason for lines 1 and 2, and for the truck that brings line 1. The
  total is then 1.875392 kg.
- **The tool is not part of the product.** Its note says it is reusable and outside the unit cost. The file has no column that
  says so in a word the app reads, so counting it as a line is what is expected. A person would take it out.

## What the single run said, on 2026-12-25

**It failed.** The file's amounts were not read, so the product's footprint is wrong against the file: 1.334 kg CO2e, and by hand 1.953.

| | By hand, from the file | On screen and in the reports |
|---|---|---|
| Hose clamp, union fitting, end plug, mounting holder | 2 of each | **1 of each** |
| Braided sleeve, silicone tube | 1 metre of each | **1 piece of each** |
| Materials and parts (A1) | 1.549 kg CO2e | **0.930** |
| Making it (A3) | 0.404 | 0.404 |
| Together | 1.953 | **1.334** |
| Lines in the ISO 14067 report | 8 of 8 | 8 of 8: 7 counted, the tool named as not counted |
| Yen | never read as dollars | right: "not in US dollars", and the cost is not known |
| Said to be simulated | yes | yes, on the first page of each report |

**Why.** The app's file reader left the column "Quantity" out, because its cells hold a number and a unit together ("1 m", "2 pcs").
It then counted one part for each mark in "Designator". The check screen did list Quantity under "Not used", and the run
confirmed it, as a hurried person would. A person can set the column by hand. This is the file reader and not the reports, and it is
not corrected here. The right behaviour is to read the unit in the cell, or to ask, and never to count marks when a column is
headed "Quantity".

**The reports against the app's own records**, as they came out of the run:

| | Read 1 | Read 2 | By eye |
|---|---|---|---|
| Data quality ratings | 6 checks, 0 wrong | 4 checks, 0 wrong | 2 pages, 0 wrong |
| ISO 14067 report | 14 checks, 0 wrong | 15 checks, 0 wrong | 5 pages, **1 wrong**: "Bringing them in: 0.000 kg, 0%", which is 0.0004 kg |
| EPD draft | 48 checks, 0 wrong | 161 checks, 0 wrong | 3 pages, 0 wrong |

The 0.000 was put right after the run ("under 0.001 kg, under 0.1%"), and both scripts now look for it. The run's result stays as it was.

**A first try at 08:13 UTC stopped before the file was dropped**: the app allows three sign-ups an hour from one address, and the test
had used them. No company was made and the app never saw the file. The run was made after the hour had passed.

The file is an open file from now on.
