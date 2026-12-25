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

## The open business file, worked by hand before the screens were driven

Opulo's `bottom-light.bom.tsv`: a cable of 0.35 m, two connectors, three wires of 3.1 m each.

As it is dropped it has no price, no weight and no material. So the product's cost, its carbon and its kilograms after
use must all be shown as not known, and each of the 6 parts named.

To test the sums, a person then types a price and a carbon figure for each part. They are what-ifs for the test, not
quotes and not facts about Opulo's parts.

| Part | Amount | Price | kg CO2e | Cost | Carbon |
|---|---|---|---|---|---|
| Cable | 0.35 m | $1.00 a m | 0.05 a m | 0.35 | 0.0175 |
| Connector, JST PH | 1 | $0.20 | 0.01 | 0.20 | 0.01 |
| Connector, JST XH | 1 | $0.10 | 0.01 | 0.10 | 0.01 |
| Wire, red, white and yellow | 3.1 m each | $0.30 a m | 0.02 a m | 2.79 | 0.186 |
| **The product** | | | | **3.44** | **0.2235** |

| Scenario or parameter | Working | Cost | kg CO2e |
|---|---|---|---|
| Shorter red wire, 2.0 m | 3.44 - 1.1 x 0.30; 0.2235 - 1.1 x 0.02 | 3.11 | 0.2015 |
| Dearer cable, $1.40 a m | 3.44 + 0.35 x 0.40 | 3.58 | 0.2235 |
| No XH connector | 3.44 - 0.10; 0.2235 - 0.01 | 3.34 | 0.2135 |
| Cable is `0.35*(1+slack)`, slack 0.10 | 3.44 + 0.035 x 1.00; 0.2235 + 0.035 x 0.05 | 3.475 | 0.22525 |
| The same, slack 0.20 | 3.44 + 0.07 x 1.00; 0.2235 + 0.07 x 0.05 | 3.51 | 0.227 |

After use: a part bought by the metre has no weight the app can hold (a weight is for one piece), so the total must stay
not known and name what has no weight. It must not show a total of the connectors alone.
