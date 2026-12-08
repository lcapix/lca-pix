-- migrate-285: the EPA hub's six fuel factors are in force from 2023-01-01, not 2024-01-01 (doc 14, R2 gate).
--
-- Found by the R2 gate: CC0015's fiscal year 2023 gas bill was posted and counted no carbon, because the seeded fuel
-- factors (natural gas, propane, LPG, fuel oil No. 2, purchased steam and heat) started 2024-01-01. The hub's editions of
-- September 2023 and June 2024 give the same figures as its January 2025 one (corpus/factors/epa-hub-2023,
-- epa-hub-2024, epa-ghg-emission-factors-hub-2025.xlsx: Table 1 and Table 7), so the factors hold for 2023 too.
-- New companies are seeded from 2023 (lib/carbon/emissions.ts seedFactors); this moves the rows already seeded. A
-- company's 2023 fuel bills are counted at its next emission run. Only rows still as seeded are moved, and none where
-- the company has its own factor for 2023 (ghg_factors__window allows one factor in force at a time).
UPDATE ghg_factors g
   SET valid_from = DATE '2023-01-01'
 WHERE g.factor_set = 'EPA GHG Emission Factors Hub 2025'
   AND g.valid_from = DATE '2024-01-01'
   AND g.unit = 'MMBtu'
   AND g.region_code IS NULL
   AND g.activity IN ('naturalGas', 'propane', 'lpg', 'fuelOil2', 'steam', 'heat')
   AND NOT EXISTS (
     SELECT 1 FROM ghg_factors o
      WHERE o.org_id = g.org_id AND o.activity = g.activity AND o.region_code IS NULL AND o.unit = g.unit
        AND o.factor_id <> g.factor_id AND o.valid_from <= DATE '2023-12-31' AND coalesce(o.valid_to, 'infinity'::date) >= DATE '2023-01-01'
   );
