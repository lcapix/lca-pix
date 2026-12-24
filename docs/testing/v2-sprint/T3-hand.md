# T3: hand answers, written before any code

Worked by hand on 2026-12-24, before the features were built. No app code was used. The tests hold these figures as
plain numbers.

## The hand product: a painted bracket, per piece

| Step | Uses | Amount | Price | Carbon | Cost | kg CO2e |
|---|---|---|---|---|---|---|
| 10 Cut | steel sheet | 1.5 kg | $2.40 a kg | 2.1 a kg | 3.60 | 3.15 |
| 10 Cut | electricity | 0.8 kWh | $0.12 a kWh | 0.35 a kWh | 0.096 | 0.28 |
| 20 Paint | paint | 0.05 kg | $9.00 a kg | 3.2 a kg | 0.45 | 0.16 |
| 30 Pack | carton | 0.2 kg | $3.25 a kg | 0.9 a kg | 0.65 | 0.18 |
| | | | | **Total** | **4.796** | **3.77** |

These prices and factors are made up for the arithmetic. They count for level 1 only.

## Three scenarios (R9a)

| | As it is | Lighter sheet | Recycled sheet | No paint |
|---|---|---|---|---|
| Change | | steel 1.5 to 1.2 kg | steel $2.70 and 0.7 a kg | paint removed, electricity 0.8 to 1.0 kWh |
| Working, cost | 4.796 | 4.796 - 0.3 x 2.40 | 4.796 + 1.5 x 0.30 | 4.796 - 0.45 + 0.2 x 0.12 |
| Cost | 4.796 | **4.076** | **5.246** | **4.37** |
| Difference | | -0.72 | +0.45 | -0.426 |
| Working, carbon | 3.77 | 3.77 - 0.3 x 2.1 | 3.77 - 1.5 x 1.4 | 3.77 - 0.16 + 0.2 x 0.35 |
| kg CO2e | 3.77 | **3.14** | **1.67** | **3.68** |
| Difference | | -0.63 | -2.10 | -0.09 |

Put in the plan at 1,000 a year: Lighter sheet saves $720.00 and 630 kg a year.

## After use (R9b)

Mass: 1.5 + 0.05 + 0.2 = 1.75 kg. Steel: 80% recycled, 20% landfill. Every other part: 70% landfill, 30% burned.
Treatment, kg CO2e a kg: recycling 0.04, landfill 0.02, burning 0.5. Credit for recycled steel: 1.2 a kg.

| | Recycled | Landfill | Burned | Sum |
|---|---|---|---|---|
| Steel, 1.5 kg | 1.2 | 0.3 | 0 | 1.5 |
| Paint, 0.05 kg | 0 | 0.035 | 0.015 | 0.05 |
| Carton, 0.2 kg | 0 | 0.14 | 0.06 | 0.2 |
| **kg** | **1.2** | **0.475** | **0.075** | **1.75** |
| kg CO2e | 0.048 | 0.0095 | 0.0375 | **0.095** |

Credit, on its own line and in no total: 1.2 x 1.2 = **1.44**.

Replace the steel part: new steel 3.60 and 3.15, old steel after use 1.2 x 0.04 + 0.3 x 0.02 = 0.054.
So **$3.60 and 3.204 kg**. Throw the whole bracket away and make another: **$4.796 and 3.77 + 0.095 = 3.865 kg**.
Replacing the part saves **$1.196 and 0.661 kg**.

A split that does not divide evenly: 1 kg at 33.333333%, 33.333333% and 33.333334% must still add to 1 kg exactly.

## Parameters and formulas (R9c)

length 2.4, width 0.6, thick 1.5, density 7.85, scrap 0.08, holes 12, coats 2, speed 3.5.

Twenty that work:

| # | Formula | Answer |
|---|---|---|
| 1 | `2.5` | 2.5 |
| 2 | `length*width` | 1.44 |
| 3 | `length*width*thick*density` | 16.956 |
| 4 | `length*width*thick*density*(1+scrap)` | 18.31248 |
| 5 | `2+3*4` | 14 |
| 6 | `(2+3)*4` | 20 |
| 7 | `10-4-3` | 3 |
| 8 | `24/4/2` | 3 |
| 9 | `2^3^2` | 512 (powers from the right) |
| 10 | `-2+5` | 3 |
| 11 | `2*-3+10` | 4 |
| 12 | `holes*0.35/60` | 0.07 |
| 13 | `max(length, 3)*2` | 6 |
| 14 | `min(coats, 3, 1.5)` | 1.5 |
| 15 | `ceil(length/speed*10)` | 7 (6.857 up) |
| 16 | `floor(7.9)+round(2.5)` | 10 (7 and 3) |
| 17 | `0.1+0.2` | 0.3 exactly |
| 18 | `LENGTH * Width` | 1.44 |
| 19 | `sqrt(16)*coats` | 8 |
| 20 | `1/(1-scrap)` | 1.086956522 (nine places) |

Ten that must be refused, in words: empty; `length*`; `(length+width`; `length*wdth` (no such name); `length/0`;
`width-length` (below zero); `length width` (no sign between); `tan(3)` (no such function); `length; width`;
`sqrt(0-4)`.

Added on 2026-12-24, after the parser was written and before the unit check was: with length and width in m, thick in mm
and density in kg/m2/mm, `length*width*thick*density` comes out in kg, so on a kg line it stands (16.956) and on a kWh
line it is refused. `length+thick` is refused (m and mm). A plain number says nothing about units, so `coats*0.12` is
never refused for one. A loop cannot be written: a parameter is a number, so `scrap*2` typed as a value is refused.

One change moves only what uses it: scrap from 0.08 to 0.10 moves formula 4 to 16.956 x 1.10 = **18.6516**. A line of
`coats*0.12` stays 0.24 and a line typed as 0.8 stays 0.8.

## Co-products (R9e)

The bracket's Cut step also makes 0.3 kg of offcuts sold beside 1.2 kg of bracket. By mass 80% and 20%. Up to and with
Cut: $3.696 and 3.43 kg. The offcuts take 0.7392 and 0.686. The bracket: **$4.0568 and 3.084 kg**.

Published worked cases, each split again by hand from the published inputs:

| # | Source | Basis | Inputs | Published split |
|---|---|---|---|---|
| 1 | European Commission JRC, PEF method (JRC115959), Table 17, beef | value | 49.0 x 3.00, 8.0 x 0.19, 7.0 x 0.40, 7.0 x 0.18, 7.0 x 0.80 (sum 158.18) | 92.9, 1.0, 1.8, 0.8, 3.5 % |
| 2 | The same, Table 19, sheep | value | 44 x 7, 4 x 0.01, 6 x 0.01, 13 x 0.15, 14 x 0.35 (sum 314.95) | 97.8, 0.0127, 0.0190, 0.618, 1.6 % |
| 3 | GHG Protocol, Pulp and Paper guidance v1.1, Table B1, heat content | energy | 245, 1178, 947, 639 GJ (sum 3009), 174,000 t | 14,167; 68,120; 54,762; 36,951 t |
| 4 | The same, Table B2, work potential | energy | 245, 320, 210, 109 GJ (sum 884), 174,000 t | 48,200; 63,000; 41,200; 21,500 t |
| 5 | GHG Protocol, Product Standard, Figure 9.3 | mass | 60 and 40 parts of the load | 60 and 40 % |

By hand: case 1: 92.932, 0.961, 1.770, 0.797, 3.540. Case 2: 97.793, 0.0127, 0.0191, 0.619, 1.556.
Case 3: 14,167.5; 68,119.6; 54,761.7; 36,951.1. Case 4: 48,223.98; 62,986.43; 41,334.84; 21,454.75. Case 5: 60, 40.
Each must match the published figure at the places it is printed to, or, where the source's own printed inputs are
rounded (cases 2 and 4), within 1% of it. Case 5 is a shared truck, not a factory: it is the one mass split with numbers found.

Table 18 of the PEF method (pigs) is not used: its printed prices are rounded too far to give its printed split back
(0.33 / 73.32 = 0.45%, printed 0.47%).

## A real product: the JPL Open Source Rover (worked before the screens were driven)

From the raw parts list NASA's Jet Propulsion Laboratory published, by a script that shares no code with the app: cost
$1,330.38; the parts weigh 9.28375 kg; 15.960772 kg CO2e with every suggested dataset used (motors, nylon and unnamed
plastics not counted). The parts list has 6 wheels at $24.99, 6 drive motors at $42.99 and 6 clamping mounts at $6.99.
One mount is 16 g of aluminium at 4.64662441 kg CO2e a kg.

| Scenario | Working, cost | Cost | Working, carbon | kg CO2e |
|---|---|---|---|---|
| Cheaper wheels, $20.00 | 1330.38 - 6 x 4.99 | 1300.44 | not touched | 15.960772 |
| Cheaper drive motors, $39.99 | 1330.38 - 6 x 3.00 | 1312.38 | not touched | 15.960772 |
| No clamping mounts | 1330.38 - 6 x 6.99 | 1288.44 | 15.960772 - 0.096 x 4.64662441 | 15.514696 |

After use, every part 60% recycled and 40% landfill, at EPA's figures for mixed metals (0.23 and 0.02 metric tons a
short ton, so 0.253531603 and 0.022046226 kg a kg): 5.57025 kg and 3.7135 kg, together 9.28375; 1.494103 kg CO2e.
The shares and the new prices are what-ifs typed for the test, not facts about the rover.

A formula on the rover: the clamping mount at one drive wheel is `1+spare`. With spare 0.05: 1330.38 + 6 x 0.05 x 6.99 =
**$1,332.477** and 15.960772 + 6 x 0.05 x 0.016 x 4.64662441 = **15.983076**. With spare 0.10: **$1,334.574** and
**16.005380**. No other line moves.
