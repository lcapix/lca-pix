# T8: which 30 parts, chosen before any volume was worked out

**The mark:** the weight from a part's 3D file is within 5% of the weight its maker publishes, on at least 27 of 30 real parts.

## The rule, written before any 3D file was opened

A part is taken when all four hold:

1. its product page names exactly one material ("Aluminum", "Steel", "ABS Plastic"); a page naming two, or none, is passed over;
2. it publishes a weight of 10 g or more for one piece (the pages round to two figures, so a lighter part's own rounding can
   pass 5%);
3. goBILDA serves a STEP file for its part number;
4. it is not on the list already.

**Places 1 to 21:** the 58 product pages already gathered on 2026-11-11, in that file's order. 21 meet points 1 and 2.
If one of them has no STEP file, it is passed over here and named.

**The rest, up to 30:** the site's own product categories, in the order its menu lists them. From each category page in turn, the
products in the order the page shows them; the first one that meets the rule is taken, one a category. At most the first
five products of a category are opened. If the categories run out before 30, a second round starts at the first category.

**Added when the category pages were opened, still before any 3D file was measured:** most category pages list series, not parts.
From each, the first series that has no part on the list yet is opened, and in it the first five parts as above. A category
address that sends the reader on to another page is followed. This makes the list more varied, so harder.

A part is never dropped afterwards because its weight misses. A miss is explained here and stays counted.

## Places 1 to 21

| Place | Part | Published weight | Published material |
|---|---|---|---|
| 1 | 1401-0043-0036, clamping mount | 16 g | Aluminum |
| 2 | 1310-0016-4008, hub | 23 g | Aluminum |
| 3 | 1120-0002-0072, U-channel, 2 hole | 51 g | Aluminum |
| 4 | 1109-0024-0144, rail, 144 mm | 77 g | Aluminum |
| 5 | 1121-0004-0120, low-side U-channel | 42 g | Aluminum |
| 6 | 1120-0001-0048, U-channel, 1 hole | 35 g | Aluminum |
| 7 | 1309-0016-0008, hub | 14 g | Aluminum |
| 8 | 2100-0008-0050, 8 mm shaft, 50 mm | 20 g | Stainless Steel |
| 9 | 1126-0001-0001, flat bracket | 14 g each | Steel |
| 10 | 1111-0003-0001, angle bracket, 3-1 | 70 g | Aluminum |
| 11 | 1118-0024-0096, open rail, 96 mm | 48 g | Aluminum |
| 12 | 1118-0024-0288, open rail, 288 mm | 145 g | Aluminum |
| 13 | 1111-0001-0001, angle bracket, 1-1 | 25 g | Aluminum |
| 14 | 1137-0001-0001, flat grid bracket | 33 g each | Steel |
| 15 | 1916-0014-0072, control arm | 12 g | ABS Plastic |
| 16 | 1118-0024-0120, open rail, 120 mm | 60 g | Aluminum |
| 17 | 1106-0029-0232, square beam, 232 mm | 27 g | Aluminum |
| 18 | 1106-0041-0328, square beam, 328 mm | 39 g | Aluminum |
| 19 | 1106-0012-0096, square beam, 96 mm | 11 g | Aluminum |
| 20 | 1101-0041-0328, U-beam, 328 mm | 45 g | Aluminum |
| 21 | 2913-0004-0241, ball linkage | 10 g each | Steel |

## Places 22 to 30, from the site's own categories

Read on 2026-12-25, in the menu's order. Beams, Mounts and Clamping Mounts gave none: the first five parts of the series opened
there weigh 1.9 to 5.9 g, 1.1 and 0.69 g, and 6.3 to 8.3 g, under the 10 g of point 2.

| Place | Category | Part | Published weight | Published material |
|---|---|---|---|---|
| 22 | Channel | 1143-0001-0048, mini low-side U-channel | 14 g | Aluminum |
| 23 | goRAIL | 1201-0024-0001, quad block pattern mount | 14 g | Aluminum |
| 24 | Shafting & Tubing | 2101-0006-0050, 6 mm D-shaft, 50 mm (the first four, 20 to 40 mm, are under 10 g) | 11 g | Stainless Steel |
| 25 | Grid Plates | 1139-0024-0056, steel grid plate | 21 g each | Steel |
| 26 | Pattern Plates | 1123-0043-0240, pattern plate | 48 g | Aluminum |
| 27 | Brackets | 1108-0001-0001, flat pattern bracket | 12 g | Aluminum |
| 28 | Baseplates | 1140-0006-0144, round baseplate | 232 g | Aluminum |
| 29 | Pattern Adaptors | 1206-0016-0012, pattern adaptor | 14 g | Aluminum |
| 30 | Pattern Spacers | 1517-0032-0080, counterbored spacer (the first, 6.4 g, is under 10 g) | 13 g | Aluminum |

Place 23's STEP file is 62 MB, more than this app takes in one file (40 MB). It stays on the list.
Place 14's zip holds a file named for another part number, 1126-0002-0001. It is used as served.

## The density used for each published word, decided before the run

The maker names no alloy, so the word alone does not settle a density. These are the most common grade of each, chosen before
any volume was worked out. The app never picks one: the person does.

| The page says | Taken as | g/cm3 | From |
|---|---|---|---|
| Aluminum | aluminum 6061 | 2.70 | PNNL-15870 Rev. 2 |
| Steel | low carbon steel 1008 | 7.872 | PNNL-15870 Rev. 2 |
| Stainless Steel | stainless 304 | 8.03 | PNNL-15870 Rev. 2 |
| ABS Plastic | ABS | 1.06 | FreeCAD 1.0.0, material card ABS-Generic |

PNNL-15870 Rev. 2 is Pacific Northwest National Laboratory's Compendium of Material Composition Data, read from the
`materials-compendium` 0.1.2 package on PyPI (BSD 2-Clause; wheel sha256
`577ad58cd109c8c850a91dc2ff7c523c7ffa23e5ff00273695fd48c3461308e7`; its MaterialsCompendium.json sha256
`5db6f9ca58793659e73c66cfd624736ffa59846239cd423c11eb6dbe5a56607b`). The FreeCAD card is CC BY 3.0, by Juergen Riegel (sha256
`b5d29ee316c77d9cbf11507767fbd1a3647e6c8961bb13e0a0dfc3754741f3c6`).

**Files with more than one body.** Places 1, 2, 7 and 21 are written as small assemblies: a clamping hub's file includes its
steel screw. The page names one material for the whole, so that material is given to every body, as a person reading the page
would. Where that makes a miss, it is explained and stays a miss.

## What the hand answers say, before the app has opened one of these files

`T8-hand.tsv`: each volume by Open CASCADE (`scripts/shapes/occ-volume.py`, no code of the app), times the density above, beside
the published weight. 26 of 30 are within 5%. The four that are not: the three clamping hubs and mounts with a steel screw in
the file (places 1, 2 and 7, 15% to 20% light when the screw is taken as aluminum) and the ABS arm (place 15, 14% heavy).
So with the rule as fixed here the mark of 27 cannot be met by any reader, however right its volumes are. The rule stays.
