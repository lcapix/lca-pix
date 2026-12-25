# V2 sprint, wave 3: a part's weight from its 3D file

T8 merged into `v2-sprint` and run on 2026-12-25 on the machine of BASELINE.md, on commit c553067d. The track's hand answers, sources
and limits are in [T8.md](T8.md); how the 30 parts were chosen is in [T8-choice.md](T8-choice.md).

**The wave's one pass mark is not met: 25 of 30, against 27.** The owner saw the five misses and accepted 25 of 30 on 2026-12-25. The
mark was not changed, and the check still shows red on the 30.

**Left out: green building credits.** The owner took them out of this sprint on 2026-12-25. The rating system's licence, as far as it
could be read, does not allow commercial use without permission. Nothing was built for them and nothing from that system is here.

## Suites

| Suite | After wave 2 | Now | Failures now |
|---|---|---|---|
| Build | passes | passes | |
| Unit | 2,180 passed, 23 skipped | 2,224 passed, 23 skipped | none |
| Database | 378 passed | 378 passed | none |
| API | 2,712 passed, 2 skipped | 2,712 passed, 2 skipped | none |
| Journeys | 150 passed, 2 failed, 2 skipped | 158 passed, 2 failed, 2 skipped | the same two: one opens a held-out file, one needs the Mac's text-reading service |
| Older answer sets | 104 passed, 29 failed, 4 skipped | 104 passed, 29 failed, 4 skipped | the same 29, by name |
| Promise checks, set up by clicks | green | floor 89, P1 39, P2 66, P3 100, P4 42, P6 29, T7 18, T8 19: green | P5 needs the Mac's services: not run on this commit |
| Types | 6 errors | the same 6 | |

T8's check is green on its simple shapes. Run on the 30 real parts it is red, which is the true result.

## Pass marks

| Mark | Measured | Met | Level |
|---|---|---|---|
| A real part's weight within 5% of the published one, 27 of 30 | 25 of 30, by clicks | **no** | 1; measured at 2 and missed |
| It asks for the material | never filled in; Save stays off until a person says | yes | 2 |
| The volume itself, against a separate program | 29 of 29 read, within 0.0002%; the 30th file is over the size limit | yes, on the 29 | 2 |
| Second maker, sealed, one run | 5 of 5 as by hand; 1 of 5 within 5% of the published weight | the 5% is **not** met | 2 for the volume |

A customer's own part (level 3) was not available to anyone here.

## Found by the lead at this gate, and put right

- A 3D file of several bodies opened on "All one material", which is how three of the five misses are made. It now lists the bodies
  and asks. The 30 were run again after that: 25, as before.
- A product with none of its parts counted read "0 kg" on its drawing, because its hours of labour stood at 0 kg. It now says
  "carbon not known". This was there before wave 3.
- A 3D file over the size limit was told to "save one sheet, one year". It is now told what to do with a 3D file.
- After a weight is saved, the products it changed are named by name, not by code.

## A company that was there before

Migration 306 was applied by the app's own runner to a copy of the demo company as wave 2 left it, after 307 was already there. It
went on, and every screen opened.

## A second company, by clicks

Odoo's demo company again, from its seven exports. A demo company, so it is never level 2.

- The five products cost what they cost by hand and in waves 1 and 2: $278.00, $179.91, $10.00, $223.68 and $42.00.
- The Bolt, a bought item, was weighed from a simulated block: 0.061746 kg by hand and on the screen. Both products that use it took it
  in a new version. The Table holds 4, so 0.247 kg, as by hand. No cost moved.
- It has no carbon factor, so still no carbon figure is shown anywhere.
- No server or page error on any screen opened.

## Screens at three sizes

Three views at 1440x900, 1024x768 and 390x844: all nine open, none is wider than the screen. The pictures are kept outside the
repository. On a phone, 29 of 29 screens walked reach their end.

## The new table and its columns

| Migration | Table | Columns |
|---|---|---|
| 306 | `part_shapes`, one row for each body of a saved weight; `org_id` and row-level security, forced | part_shape_id, org_id, item_id, document_id, file_name, file_sha256, length_unit, unit_said_by (file or person), body_no, body_name, copies, volume_mm3, material, density_g_cm3, density_source, density_url, weight_kg (worked out by the database), simulated, added_by, added_at, ended_by, ended_at |

## Known limits

- One file can be at most 40 MB. One of the 30 real parts is larger.
- Every upload here went to a server on this machine, not a hosted one. The 4.5 MB limit named in the code is of V1's host; V2 is meant for
  its own server (V2_RUNBOOK.md).
- STEP files only. A zip is not opened, and a mesh (STL) is not read.
- A weight from a drawing knows nothing of coatings, print infill, or a screw the person does not notice.
