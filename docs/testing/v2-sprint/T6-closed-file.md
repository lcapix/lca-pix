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
