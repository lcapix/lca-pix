# T6: hand answers for the three reports, written before the code

Written on 2026-12-25. The two scripts share no code with the app: `scripts/ratings/hand.py` and `scripts/reports/hand.py`.

## The questions

| Report | The question it answers |
|---|---|
| Data quality ratings | How well does each number behind this product fit the product: the way it is made, the place and the year? |
| ISO 14067 report | What is this product's carbon footprint, what is in it, what is left out, and what do we not know? |
| EPD draft | Which EN 15804+A2 results can we give today, by stage, before anyone verifies them? |

## 1. Ratings

The rules are those of the PACT Methodology 3.0, section 4.2.3, Tables 12 and 13. Each score runs from 1 (best) to 5.
The app reads them from what a record says. What a record does not say is "not rated", with the reason.

`T6-ratings.csv` holds 20 real inputs: 9 from USLCI, 3 from eGRID, 1 from the EPA hub, 3 suppliers' declarations,
2 lines of a plant's bills, 1 fee, and 1 share of a site's bills. The amounts in the first product were chosen for the
test. The site is in the US, on the SRVC grid.

| Product | Carbon | Technology | Place | Time |
|---|---|---|---|---|
| X1, sixteen inputs, to 2026-12-25 | 8.44126 kg | 2.90 | 3.05 (2.2% of the carbon not rated) | 4.64 (11.4% not rated) |
| X2, the plant's electricity and gas, to 2023-12-31 | 960,300.28 kg | 3.00 | 2.00 | 2.84 (46.1% not rated) |

What is not rated counts as 5 in a product's figure, because section 4.2.3 says so. The report must say how much that is.

## 2 and 3. The rover

The open real product is NASA JPL's Open Source Rover: `tests/fixtures/import/nasa-jpl-osr/parts_list.csv`, with weights
from goBILDA's product pages. It has no site, no transport and no energy on record.

| | By hand |
|---|---|
| Inputs | 60: 50 counted, 10 with no factor |
| Carbon | 15.3635802196238 kg CO2e |
| Weight | 9.28375 kg, of which 5.61344 kg (60.5%) is not counted |
| Ratings, no site on record | technology 3.04; place 5.00, all of it not rated; time 5.00 |
| Ratings, a site on the RFCW grid | technology 3.04; place 2.11; time 5.00 |

### The ISO 14067 list

`T6-iso14067-items.csv` has 43 items, in our own words, each with the open source it comes from. The standard is sold, and
its text was not used. For the rover, 33 are present and 10 must read "Not stated": contact, purpose, product rules, place,
use, end of life, land use change, air freight, plant carbon in the product, and how far the figure could move.

G is the GHG Protocol Product Standard, P the PACT Methodology 3.0 (T14 its Table 14), E the report template in Annex E of the
European Commission's PEF method. The number is the section.

### EN 15804+A2 results for the rover

Only A1 has anything on record. A2 and A3 must read "not declared", and so must every later stage.

| Result | A1 | Result | A1 |
|---|---|---|---|
| Climate change, total | 15.36 | Resource use, minerals and metals | 0.00002519 |
| Climate change, fossil | 15.46 | Resource use, fossils | 163.1 |
| Climate change, biogenic | -0.09197 | Water use | 14.48 |
| Climate change, land use | not declared: not one emission in the data has a factor | Particulate matter | 0.000001145 |
| Ozone depletion | 2.814e-9 | Ionising radiation | 195,100,000, not reliable |
| Acidification | 0.1080 | Ecotoxicity, freshwater | 50.22 |
| Eutrophication, freshwater | 0.000005092 | Human toxicity, cancer | not declared: no factor loaded |
| Eutrophication, marine | 0.01176 | Human toxicity, non-cancer | 2.950e-7 |
| Eutrophication, land | 0.1285 | Land use | 0.4725 |
| Photochemical ozone formation | 0.04343 | | |

The 10 resource, 3 waste, 5 output and 2 plant carbon indicators are not modelled: all 20 must read "not declared", never 0.

## The forced reds

| Change | What must go red |
|---|---|
| USLCI's `SE` read as Sweden | the place of two real datasets, "Southeast" of the US |
| A publication year taken as the year of the data | inputs 13, 16, 18 and 20 |
| "Not rated" left out of a product's figure | X1's place and time |
| A by-product's share not taken off | the ratings, the primary share and the EPD of a step that makes two things |
| One item of the ISO list dropped | the check that all 43 are in the exported file |
| An indicator not modelled printed as 0 | the check of the EPD file |
