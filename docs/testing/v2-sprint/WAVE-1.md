# V2 sprint, wave 1: the six tracks together

T1, T2, T3, T4, T5 and T9, with the later rounds of T2, T3 and T9, merged into `v2-sprint` and run on 2026-12-25 on the machine
of BASELINE.md, on commit 484c58b0. Each track's hand answers, sources and limits are in its own file here.

**Not every pass mark is met, so wave 2 has not been started.**

## Suites

| Suite | Before the sprint | Now | Failures now |
|---|---|---|---|
| Build | passes | passes | |
| Unit | 1,725 passed, 20 skipped | 2,015 passed, 23 skipped | none |
| Database | 255 passed, 1 skipped | 343 passed | none |
| API | 2,077 passed, 2 skipped | 2,686 passed, 2 skipped | none |
| Journeys | 95 passed, 2 failed, 2 skipped | 128 passed, 2 failed, 2 skipped | the same two: one opens a held-out file, one needs the Mac's text-reading service |
| Older answer sets | 104 passed, 29 failed, 4 skipped | 104 passed, 29 failed, 4 skipped | the same 29 as every run on this machine |
| Promise checks, set up by clicks | green | floor 49, P1 39, P2 66, P3 100, P4 42, P6 29: green | P5 needs the Mac's services: not run on this commit |
| Types | 6 errors | the same 6 | |

## Pass marks

Level 1 is the math against a hand answer. Level 2 is real files of the kind a customer has, from two issuers, dropped by clicks, one
of them sealed until its single run. Level 3, a customer's own files, was not available to anyone here.

| Track | Mark | Measured | Met | Level |
|---|---|---|---|---|
| T1 | Typical miss at most 6.5% kWh and 13.9% dollars | 6.45% and 13.83% | yes | 2 for one issuer |
| T1 | A 90% range holds 80% to 98% on unseen housing meters | 90.9% to 94.8% | yes | 2 for one issuer |
| T1 | The same on a non-housing source | five of six counts; one range too wide (99.6%) | **no**: no range is shown | |
| T1 | Production forecast beats last year at two real sites | 3 of 5 Austin water plants; no factory tested, and the screen says so | yes, with that limit | |
| T1 | The gap's parts add to the cent | 36 awkward bills | yes | 1 |
| T1 | False alarms at most 6% | 7.7% of 29,302 | **no** | |
| T1 | A 30% jump caught at least 80% | 80.0% on housing; 52.6% at industrial customers | housing only | |
| T2 | Right factor in the top three for 90% of lines | 93 of 100 on the open list; 112 of 128 (87.5%) and 188 of 236 (79.7%) on the two sealed lists | **no** | files of two issuers dropped by clicks; the sealed ones missed the mark |
| T2 | 80% of the weight covered | 69.8%; 72.4% is the most the open factor set allows on this list | **no** | |
| T2 | No factor taken without a person | 0 | yes | |
| T2 | Within 0.1% of openLCA on 50 datasets | 49 of 50 | **no, by one** | 1 |
| T3 | Three scenarios equal the hand answer | equal to the cent and the gram | yes | 2 |
| T3 | End of life balances; one part against throwing it all away | exact; $3.60 and 3.204 kg against $4.796 and 3.865 kg | yes | 2 for parts counted by the piece |
| T3 | 30 formulas | 20 right, 10 refused in words | yes | 2 |
| T3 | Co-products add to 100% and match five published cases | five of five, two within 1% as printed | yes | 1 |
| T4 | Refrigerants, travel, commuting, freight, scope 3 | 10 of 10, 6 of 6, 15 of 15 | yes | 1 |
| T4 | Manifests within 10% of the Biennial Report at 16 of 20 sites | 10 of 20 on the open set; 19 of 20 on the sealed set | **no** on the open set | agency data by a script, not by clicks |
| T4 | Generator size and chemical limits | 20 of 20 each | yes | 1 |
| T4 | Targets; two sites sum to the company | equal; no leak | yes | 1 |
| T5 | Mandatory WBCSD conformance tests | 42 of 42 | yes | 1 |
| T5 | Catena-X file valid against its schema | 0 errors | yes | 1 |
| T5 | 10 real supplier files, 5 sealed, no wrong figure | 0 wrong, 4 right, 6 asked | yes | 2 for product declarations |
| T5 | A supplier sees only its own request | two companies, three suppliers | yes | 1 |
| T9 | One month by clicks; three statements equal the hand answer | 16 of 16 lines; difference 0.00 | yes | 1 |
| T9 | A year closed, reopened, closed; books here or elsewhere | the same each time | yes | 1 |
| T9 | Real ledgers from two issuers, one sealed | 1 of 2: Oklahoma 582 of 582 accounts; the sealed one 55 of 65 | **no** | |
| T9 | Every recovered route passes role, limit, session and two-company checks | 24 route files | yes | |

T3's mark names no parts list, but its features need a real one for level 2. Three lists were sealed, one run each: Dartmouth's was
misread, Trezor's was read but could not be made into a product, and Luxonis's passed (37 lines, 112 parts, every figure).
T2's and T9's faults found by a sealed file were mended after its run and are not counted here.

## What the promise checks found after the first merge, and what was changed


- Home (209 words, at most 162) and Plan (201, at most 172) had gone over their word limits. With no bill from a year
  before, Home now lists the bill check under "What is missing" with its reason, in place of a card with nothing to compare.
  Plan's target form opens from "Set a target". Now 162 and 171. The limit is read on a plant with one year of bills: a
  company with two years also sees the bill card, which adds words this check does not count.
- Library showed 35870 kg; now 35,870 kg.
- Reports names the standard EN 15804+A2, which the raw-number rule took for a figure. It is on P6's list of names a screen
  may show, beside ISO 14044.
- The checks press Library's "Use the first match for all 3 items whose material is stated", the button's new wording. They
  still ask for exactly three.
- A long dollar figure on Home ran into the next tile; it is now drawn smaller.

## A second company, by clicks

Odoo's demo company: its seven exports dropped on Records of an empty account, each reading confirmed, the products made from
them. Run on df507957 and again on 484c58b0. The answers were worked by hand before the run. A demo company, so it is never level 2.

| What | By hand | On the screen |
|---|---|---|
| Desk Combination | $278.00 | $278.00 |
| Drawer (two lists of the same parts, counted once) | $179.91 | $179.91 |
| Plastic Laminate | $10.00 | $10.00 |
| Table (its top opened down to the ply) | $223.68 | $223.68 |
| Table Kit | $42.00 | $42.00 |
| Carbon of each | none, no item has a factor | "no number, no carbon counted" |
| Journal | 67 rows, $233,541.74 each side, 28 entries balance | the same |

The same five costs came out on 9ef1e09, so the sprint moved none of them. No server or page error on any screen opened.

What it found:

- Site called the company's sales, $50,074.00, the cost of making. A whole ledger adds up to zero, so its unplaced accounts
  always add up to the sales. The same on 9ef1e09. By hand the only cost account is Expenses, $622.27.
  Now Site says the cost is not known yet and that 6 accounts wait; placed as proposed, it says $622.27. The journey test
  held $50,074.00 as the expected figure, which was the fault itself; it now expects "not known", then $622.27.
- Carbon opened with six figures of 0.0 t where nothing was counted. It now says "none counted".

## Screens at three sizes

**Corrected in wave 2:** the phone pictures here show only the first view. No screen scrolled past it on a phone. See [WAVE-2.md](WAVE-2.md).

35 screens at 1440x900, 1024x768 and 390x844, on 9ef1e09 and on 484c58b0. Before, the new screens'
addresses are missing or lead to the screen above them. After: all 105 open, none scrolls sideways. On a phone the new Scenarios tab had pushed a product's History tab out of
reach; the row now scrolls. Library's one yes for many items ran off a phone's screen; it now wraps.

## New tables and their columns

Read from a migrated database. Each table with `org_id` has row-level security, forced. `lcia_methods` and `regulatory_thresholds`
are public reference data and hold no company's records.

| Migration | Table | Columns |
|---|---|---|
| 295 | `forecast_runs` | run_id, org_id, made_at, made_by, method, bills_count, bills_from, bills_to, months_billed, first_month, amount, amount_low, amount_high, kg_co2e, no_range_why |
| 295 | `forecast_run_months` | run_id, org_id, meter_id, month, from_month, from_days, unit, quantity, quantity_low, quantity_high, amount, amount_low, amount_high, kg_co2e |
| 296 | `bill_checks` | check_id, org_id, bill_id, run_id, expected, actual, units_part, price_part, rest_part, answer, note, answered_by, answered_at, ended_by, ended_at |
| 297 | `lcia_methods` | method, version, publisher, licence, licence_read_on, acknowledgement, source_url, note |
| 298 | `product_parameters` | parameter_id, org_id, item_id, parameter_name, value, unit, source, added_by, added_at, ended_by, ended_at |
| 299 | `end_of_life_routes` | route_id, org_id, item_id, part_key, route, share_pct, kg_co2e_per_kg, source, source_url, credit_kg_co2e_per_kg, credit_source, added_by, added_at, ended_by, ended_at |
| 300 | `recipe_outputs` | output_id, org_id, recipe_id, operation_id, seq, label, is_product, mass_kg, energy_mj, value_usd, basis, reason, created_at |
| 301 | `supplier_requests` | request_id, org_id, direction, supplier_name, item_key, item_name, item_unit, period_start, period_end, note, token_hash, expires_at, created_by, created_at, opened_at, answered_at, closed_at, withdrawn_at, client_id, event_id, event_source, product_ids, outcome, outcome_at, refusal |
| 301 | `supplier_replies` | reply_id, org_id, direction, request_id, kind, file_name, file_sha256, file_bytes, size_bytes, figure_names, figure_values, figure_amounts, figure_units, figure_refs, questions, product_name, supplier_name, document_number, boundary, period_start, period_end, valid_from, valid_to, issued_on, geography, primary_share, calc_units, calc_kwh, calc_grid, calc_grid_factor, calc_grid_source, calc_fuel, calc_fuel_amount, calc_fuel_unit, calc_fuel_factor, calc_materials, calc_material_kg, calc_material_factors, calc_complete, created_at, decision, decided_at, decided_by, decided_value, decided_amount, decided_unit, decided_note, footprint_id, item_key, client_id, created_by, withdrawn_at |
| 301 | `pact_clients` | client_id, org_id, name, client_key, secret_hash, base_url, auth_url, their_client, their_secret_sealed, created_by, created_at, last_used_at, revoked_at |
| 303 | `refrigerant_events` | refrigerant_event_id, org_id, facility_id, serviced_on, equipment, gas, quantity_added, quantity_recovered, unit, is_first_fill, invoice_number, document_id, source, source_kind, added_by, added_at, ended_by, ended_at |
| 303 | `activity_records` | activity_record_id, org_id, facility_id, kind, happened_on, description, mode, distance, distance_unit, times, quantity, quantity_unit, cas_number, chemical_use, in_alloy, document_id, file_row, source, source_kind, added_by, added_at, ended_by, ended_at |
| 304 | `regulatory_thresholds` | threshold_id, program, category, subject, cas_number, counts_as, amount_of, outcome, comparison, quantity, unit, period, citation, source_name, source_url, effective_from, effective_to |
| 305 | `carbon_targets` | carbon_target_id, org_id, facility_id, base_year, target_year, cut_percent, base_kg_co2e, base_source, source_kind, added_by, added_at, ended_by, ended_at |

Also: 297 lets `lci_dataset_impacts` hold more methods; 298 adds `formula` to `recipe_inputs`.

## Sites this machine could not reach

- A second issuer's utility bills: data.buffalony.gov, data.cambridgema.gov, data.cityofchicago.org, data.kcmo.org, data.lacity.org,
  data.montgomerycountymd.gov, data.nola.gov, data.ny.gov, data.sfgov.org, data.wa.gov, data.sustainablesm.org, data.sonomacounty.ca.gov
- Another real ledger: data.a2gov.org
- A real co-product file: www.equinor.com
- Rules and factors: www.ecfr.gov, www.ipcc.ch, 19january2017snapshot.epa.gov, ghgptechassistance.zendesk.com, pasteur.epa.gov,
  knowledge4policy.ec.europa.eu, flcac-admin.github.io, www.organisatiegids.universiteitleiden.nl, pkg-containers.githubusercontent.com
- Suppliers: environdec.com with its api. and data. addresses, huggingface.co, web.archive.org, unblock.federalregister.gov
