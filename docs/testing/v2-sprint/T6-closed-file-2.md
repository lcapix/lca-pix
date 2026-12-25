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

## Its hand answers, written after the choice was committed at `1c4d25cc` and before the drop

Worked by `scripts/reports/closed.py` from the file alone. It has 42 lines and 196 pieces. Every quantity is a whole number of pieces.

| Line | Part | Amount | Weight, made up | Carbon |
|---|---|---|---|---|
| 1 | Capacitor 2.2 uF | 14 | 0.14 kg | 0.6505274 kg CO2e |
| 2 | Capacitor 10 pF | 2 | 0.04 kg | 0.0620459 |
| 3 | Capacitor 0.1 uF | 18 | 0.54 kg | 2.5091772 |
| 4 | Capacitor 470 uF | 8 | 0.32 kg | 0.4963676 |
| 5 | Capacitor 4.7 uF | 8 | 0.40 kg | 1.8586498 |
| 6 | Capacitor 82 pF | 1 | 0.06 kg | 0.0930689 |
| 7 | Capacitor 270 pF | 1 | 0.07 kg | 0.3252637 |
| 8 | Capacitor 68 uF | 1 | 0.08 kg | 0.1240919 |
| 9 | Capacitor 0.022 uF | 2 | 0.18 kg | 0.8363924 |
| 10 | Capacitor 2200 pF | 10 | 1.00 kg | 1.5511487 |
| 11 | Rectifier diode | 2 | 0.22 kg | 1.0222574 |
| 12 | 1 mm fiducial | 4 | 0.48 kg | 0.7445514 |
| 13 to 42 | the other 30 lines | 125 | none | not counted |

| | By hand |
|---|---|
| Materials and parts (A1) | 10.273542 kg CO2e |
| Bringing them in (A2): line 1, 500 km | 0.006195 |
| Making it (A3): 1.5 kWh on the SRVC grid | 0.403506 |
| **Together** | **10.683244 kg CO2e** |
| Inputs | 44: 14 counted, 30 not |
| Cost | not known: the file has no price |
| Share not counted | not known: 30 lines have no weight and no price |

What makes this file harder than its listing said:

- **One line has no description** (line 35, one piece). Its two other columns name it SN65HVD232D. It must be an input under that name, or be asked about.
- **Three lines are no part at all**: 4 fiducials and 12 holes in the board are marks on the drawing. They are lines of the file, so
  they are expected as inputs. A person would take them out.
- **It is not in UTF-8.** The micro, degree and plus-minus signs are in an older encoding. They must read as those signs, or at least not stop the file.
- **Its designators and its quantities say the same thing**, so counting marks would not show here as a wrong amount.
