# T6: a sixth file kept closed until its single run

Written before the file was opened by a person or a program. The first five closed files failed
([1](T6-closed-file.md), [2](T6-closed-file-2.md), [3](T6-closed-file-3.md), [4](T6-closed-file-4.md), [5](T6-closed-file-5.md)). Since the fifth, rows that
do not look like the others are shown to the person and asked about, and the reader was corrected on 22 more lists it had not seen
([T6-reader-batch.md](T6-reader-batch.md)). **There is one run. Whatever it says is the result.**

| | |
|---|---|
| File | `Witbox-BOM.ods` |
| What it is, by its name and place | the parts list of a desktop 3D printer sold as a finished product |
| Issuer | bq (Mundo Reader), **a business** |
| Source | [github.com/bq/witbox](https://github.com/bq/witbox), commit `0a8b98f65225cd3ed9652bee2115ae2f98e0cf68`, git blob `6ca66c692a298f655ddc90003f4c49de35b02118` |
| Licence | CC BY-SA 4.0. Not committed here |

It was set aside before the first batch was chosen, second of three. The third, `Ciclop-BOM.ods`, stays closed.

## What will be done, fixed before opening

A new company, all by clicks, once, with the app's code as it stands at the commit the run names.

1. The site is a made-up shop in North Carolina on the SRVC grid, so no figure describes the real product.
2. Drop the file on Records. Where the app asks something, take its own proposal; where it proposes nothing, answer what the file itself
   says; where the file does not say, take the first choice offered. The question about rows unlike the others is answered with its own proposals. Make the
   product from the parts list.
3. **If the file has several sheets or lists**, every sheet that holds parts with amounts is confirmed in the app and checked line by line. The product is
   made from the first of them in the file, and the three reports are read for that one. If one sheet holds several lists and the app asks which go in,
   its proposal is taken. The hand answers say, before the drop, which rows stand in which list, and which lists belong to the product by the file's own
   words. A proposal that leaves out a list that belongs to it, or takes in one that does not, is a miss.
4. A row with no part in it (a blank, a heading, a title, a total, a note) is not a line. **Nor is a charge (freight, tax, labour), a service bought, hours
   of work, or a hand tool** the list names so that a person has it to hand. The hand answers name each such row before the drop.
5. **A part with no amount in the file is a line**, with its amount not known. So is one whose amount is a range or words. **A part with an amount of 0 is
   not a line**, and neither is one the file marks as not fitted, or says to use in the place of another line.
6. A row that is only the sum of rows listed under it is not a line beside them.
7. Weights and materials are **made up for the test and typed as simulated**, unless the file states its own weight for a line. Line n
   of the product weighs 10 g x n for one. Odd lines use the catalogue's aluminium ingot and even lines its hot rolled
   steel. Only the first 12 lines get these; with 12 lines or fewer, the last gets none. Two lines the file gives one part number are one part: it gets
   the weight of the first of them, which counts on both, and the second gets none of its own. **A line whose amount is a length, an area or a
   volume** gets the same typed weight, which is for one piece and cannot weigh it: it is not counted, and the report must say that and not that a weight is
   missing. **A line whose amount is itself a weight** counts by that amount, and gets a catalogue material and no typed weight.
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

One miss of any of these is a failure. **A line that the app proposes to leave out is a miss, though it asked.** Two inputs with one name and nothing in the
file to tell them apart, and a flag or a question that was not needed, are noted and are not misses. If the file's own words leave open whether a row is a
line, the hand answers say so before the drop, with both readings that are right.

**If the file turns out to hold no amounts, or no parts**, no report can be tested on it: that is said here, it counts as neither a pass nor a failure,
what the app said about the file is written down, and the next file in the order is taken with the same rule.

The hand answers are worked from the file after this is committed and before the drop, and stand below.
