# T6: a seventh file kept closed until its single run

Written before the file was opened by a person or a program. The first six closed files failed
([1](T6-closed-file.md), [2](T6-closed-file-2.md), [3](T6-closed-file-3.md), [4](T6-closed-file-4.md), [5](T6-closed-file-5.md), [6](T6-closed-file-6.md)), the sixth
by one mark. Since then each simulated weight is named once, also for a part that stands under two names, and a list set apart by tabs or semicolons is no longer cut at the
commas in its names (`85687910`). **There is one run. Whatever it says is the result.**

| | |
|---|---|
| File | `Mechanical/BOM North Star Release 3.tsv` |
| What it is, by its name and place | the mechanical parts list of a headset for augmented reality, third release |
| Issuer | Leap Motion, **a business** |
| Source | [github.com/leapmotion/ProjectNorthStar](https://github.com/leapmotion/ProjectNorthStar), commit `45e62ed2a3dec8d42b359230f21a4b9e8caf598b`, git blob `a5e4974846d6936ce0a9793269df804959149cab` |
| Licence | GPL 3, by the repository's `LICENSE`. Not committed here |

**Why this file.** One list set aside before is left, `Ciclop-BOM.ods`. It is from the same company as the sixth, so it is likely laid out in the same way, and it stays closed. This one was
chosen from the names of 362 files in 118 public repositories, without opening any: another business, a whole product and not one circuit board, a file by itself, and an issuer none of
whose files was used before. It is the only kind of file, set apart by tabs, that no list so far had. It was not on this machine when it was chosen.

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
6. A row that is only the sum of rows listed under it is not a line beside them. **Nor is an assembly whose parts the file lists under it**, by level numbers, indents or its own
   words. The amount of such a part is the one for one product: times the number of assemblies where the file says its amounts are for one assembly, and else as it is written.
7. Weights and materials are **made up for the test and typed as simulated**, unless the file states its own weight for a line. Line n
   of the product weighs 10 g x n for one. Odd lines use the catalogue's aluminium ingot and even lines its hot rolled
   steel. Only the first 12 lines get these; with 12 lines or fewer, the last gets none. Two lines the file gives one part number are one part: it gets
   the weight of the first of them, which counts on both, and the second gets none of its own. **That is one simulated weight, and it is named once**, with one name or both. **A line whose amount is a length, an area or a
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
- **Every count in a sentence is right**, the "and N more" kind included. A sentence on inputs, parts or lines counts each line. One on *different* inputs counts a part once, however
  many lines it stands on.
- Both reading scripts find 0 wrong in each report, and no page looks wrong by eye. The pages are read by the lead, who did not run it.
- Each report says on its first page that the weights are simulated, and names every one that a figure in it rests on, each once.

One miss of any of these is a failure. **A line that the app proposes to leave out is a miss, though it asked.** Two inputs with one name and nothing in the
file to tell them apart, and a flag or a question that was not needed, are noted and are not misses. If the file's own words leave open whether a row is a
line, the hand answers say so before the drop, with both readings that are right.

**If the file turns out to hold no amounts, or no parts**, no report can be tested on it: that is said here, it counts as neither a pass nor a failure,
what the app said about the file is written down, and the next file in the order is taken with the same rule.

The hand answers are worked from the file after this is committed and before the drop, and stand below.

## What changed in the app after this rule was committed, and before the counts were read

The rule was committed at `7711a3ab` and the file was fetched after it. Two helpers counted it, each alone and in a different way, and were told to say nothing of what it holds. The lead changed the app
once more in that time, at `147fe7a0`, from lists made up for the purpose, and had seen nothing of the file but its name and its size, 3,518 bytes:

- "Material" beside "Part Number" and "Description" was taken for the part's name, so a rail was called "6061" and a clip "Steel". None of the 48 lists read by hand had shown it. A part is now
  never called by its material, or by how it is made ("3D print"), when another column says what it is.
- A short code under "Item" ("A-1") beside a description is now the part number, and the description the name.

The 48 lists read as before: 1,147 of 1,187 lines right and 1,510 of 1,697. The sixth closed file, open now, was saved again as text set apart by tabs and taken through the app by clicks: 131 of 131 lines, 5.006 kg
CO2e, 12 simulated weights each named once, and 0 wrong in every check. That is level 1. The reading script now asks for each simulated weight exactly once (`099e374c`), and finds the fault in the
sixth run's own reports.
