# T6: the second file kept closed until its single run

Written before the file was opened by a person or a program. The first closed file failed ([T6-closed-file.md](T6-closed-file.md)).
The cause, in the file reader, was corrected on v2-sprint after that. **There is no third file: whatever this run says is the result.**

| | |
|---|---|
| File | `v3/v3.4docs/BOM_v3.4_24V.csv`, 4,200 bytes |
| What it is, by its name and folder | the parts list of one circuit board, version 3.4 of a motor controller, the 24 volt kind |
| Issuer | ODrive Robotics, **a business** that makes and sells motor controllers |
| Source | [github.com/odriverobotics/ODriveHardware](https://github.com/odriverobotics/ODriveHardware), commit `079f30ac58f193226fcc552e4d6ba24553027ee1` |
| Licence | MIT. Not committed here |
| sha256 | `91678adb82382cb4dbef7f3c888349de06b6dbd876992074713efc49835ebd87` |

**Why this one.** Only the repository's file names and its licence were read. It is the only open business list found in that listing
search with a plain spreadsheet of a whole product and a licence that allows our use. No word in this repository or its test files
names this company, so nobody here has opened it. **It is one board of small parts again**, as Luxonis's was.

## What will be done, fixed before opening

A new company, all by clicks, once, on the code at `a0f2557f`.

1. The site is a made-up shop in North Carolina on the SRVC grid, so no figure describes the real product.
2. Drop the file on Records. Where the app asks something, take its own proposal. Make the product from the parts list.
3. Weights and materials are **made up for the test and typed as simulated**. Line n of the file weighs 10 g x n for one. Odd lines
   use the catalogue's aluminium ingot and even lines its hot rolled steel. Only the first 12 lines get these.
4. Every later line gets no weight and no material, so the reports have something not counted. With 12 lines or fewer, the last gets none.
5. The first line's part comes 500 km by truck. The last step uses 1.5 kWh.
6. Export the three reports by clicks, with a contact and a purpose typed in.

If the script that clicks breaks on its own fault, it goes on in the same company from where it stopped, and that is said. The file is
not dropped a second time.

## It passes when

- Every line of the file is an input of the product, with the file's own amount.
- The footprint on the product page and in the reports is the hand answer, to the digit shown.
- Every line is in the ISO 14067 report, as counted or not counted.
- Both reading scripts find 0 wrong figures in each report, and no page looks wrong by eye.
- Each report says on its first page that the weights are simulated.

One miss of any of these is a failure.

The hand answers are worked from the file after this is committed and before the drop, and stand below.
