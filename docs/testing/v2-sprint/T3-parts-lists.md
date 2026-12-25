# T3: reading an ordinary parts list

## Hand counts, written before the app read these files

Counted on 2026-12-25 from the raw files, by a script that shares no code with the app.

| File | Issuer | Lines | Quantity column | Adds up to | Price column | Amount |
|---|---|---|---|---|---|---|
| `parts_list.csv` | NASA JPL | 60 | `# req in assy`, times `assembly multiplier` | 172 parts | `cost pp` | $1,330.38 |
| `y1-motor.bom.tsv` | Opulo | 3 | `Qty`, in `Unit` | 2 pieces, 0.8 m | none | not known |
| `y2-motor.bom.tsv` | Opulo | 3 | `Qty`, in `Unit` | 2 pieces, 1.2 m | none | not known |
| `bottom-light.bom.tsv` | Opulo | 6 | `Qty`, in `Unit` | 2 pieces, 9.65 m | none | not known |
| `bottom-camera.bom.tsv` | Opulo | 6, three of them 0 m | `Qty`, in `Unit` | 2 pieces, 0.7 m | none | not known |
| `mobo-blade1.bom.tsv` | Opulo | 2 | `Qty`, in `Unit` | 2 pieces, 0.8 m | none | not known |
| `blade-jumper.bom.tsv` | Opulo | 2 | `Qty`, in `Unit` | 2 pieces, 0.04 m | none | not known |
| `2022_09_AFE_bom` (sheet) | Dartmouth College | 51 | `Quantity` | 167 parts | none | not known |
| `HardwareX BOM` (sheet) | Dartmouth College | 57, in 3 sections | `Number` | 261 parts | `Cost/Unit` | $650.195 (the sheet prints the same) |
| `bills_of_materials.csv` | Odoo | 17, in 8 lists | `BoM Lines/Quantity` | 38 | none | not known |

An empty unit cell on Opulo's lists is a piece. The HardwareX sheet heads two columns `Total Cost`; the second is empty.
