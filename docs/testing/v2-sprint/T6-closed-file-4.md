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
