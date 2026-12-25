# T6: a third file kept closed until its single run

Written before the file was opened by a person or a program. The first two closed files failed
([T6-closed-file.md](T6-closed-file.md), [T6-closed-file-2.md](T6-closed-file-2.md)). What they showed was corrected afterwards. The owner asked
for this third test on 2026-12-25. **There is one run. Whatever it says is the result.**

| | |
|---|---|
| File | `Thelio Common/Bill of Materials (BOM)/thelio-systems-bom.csv`, 13,554 bytes |
| What it is, by its name and folder | the parts list of a family of desktop computers |
| Issuer | System76, **a business** that builds and sells computers |
| Source | [github.com/system76/thelio](https://github.com/system76/thelio), commit `fe3ddb398e3b5513129cef6b9a1daa3ec8a3f253`, git blob `461dab788bb1493918b6ceec059cbfdda4fd493b` |
| Licence | CC BY-SA 4.0. Not committed here |

**Why this one.** Thirteen open product repositories were listed by file name and licence only. This is the only one from a business with one
plain spreadsheet for a whole physical product and a licence that allows our use. The others had many small lists, no
list, no licence, or had been seen in this work before. No file in this repository, its test files or the research beside it names
this product.

## What will be done, fixed before opening

A new company, all by clicks, once, with the app's code as it stands at the commit that adds this page.

1. The site is a made-up shop in North Carolina on the SRVC grid, so no figure describes the real product.
2. Drop the file on Records. Where the app asks something, take its own proposal; where it proposes nothing, answer what the file itself
   says; where the file does not say, take the first choice offered. Make the product from the parts list.
3. **If the file lists more than one product**, make every product the app offers from it, and read the reports of the first one in
   the file.
4. A row with no part in it (a blank, a heading, a total) is not a line. The hand answers name each such row before the drop.
5. Weights and materials are **made up for the test and typed as simulated**, unless the file states its own weight for a line. Line n
   of the product weighs 10 g x n for one. Odd lines use the catalogue's aluminium ingot and even lines its hot rolled
   steel. Only the first 12 lines get these; with 12 lines or fewer, the last gets none.
6. The first line's part comes 500 km by truck. The last step uses 1.5 kWh.
7. Export the three reports by clicks, with a contact and a purpose typed in.

If the script that clicks breaks on its own fault, it goes on in the same company from where it stopped, and that is said. The file is
not dropped a second time.

## It passes when

- Every line of the product in the file is an input, with the file's own amount and a name a reader can find in the file.
- The footprint on the product page and in the reports is the hand answer, to the digit shown.
- Every line is in the ISO 14067 report, as counted or not counted.
- **Every count in a sentence is right**, the "and N more" kind included. The second run failed on one.
- Both reading scripts find 0 wrong in each report, and no page looks wrong by eye. The pages are read by the lead, who did not run it.
- Each report says on its first page that the weights are simulated.

One miss of any of these is a failure. **If the file turns out to hold no amounts, or no parts**, no report can be tested on it: that is
said here, it counts as neither a pass nor a failure, and what the app said about the file is written down.

The hand answers are worked from the file after this is committed and before the drop, and stand below.
