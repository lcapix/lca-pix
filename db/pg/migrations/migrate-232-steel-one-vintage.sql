-- migrate-232: every steel factor from one worldsteel table and one year.
--
-- The library mixed two years: global-average steel was 1.9 ("worldsteel 2022
-- global average") while the route factors came from the 2024 report's 2023
-- column. Read 2026-11-10 at
-- https://worldsteel.org/wider-sustainability/sustainability-indicators/
-- (Sustainability Indicators Report 2025, table "CO2 emissions and energy
-- intensity, 2022-2024", added February 2026), tonnes CO2 per tonne of crude
-- steel, 2024: global average 1.92, BF-BOF 2.34, scrap-EAF 0.69, DRI-EAF 1.47.
-- worldsteel revised the earlier years in the same table (2023: BF-BOF 2.33,
-- scrap-EAF 0.69, DRI-EAF 1.43), so the 2024 column is used for all four.
-- This is the CO2 emissions intensity, the same indicator as before; the
-- expanded GHG indicator (methane, N2O, upstream mining) is 2.18 for 2024 and
-- is not used here. Cast iron had borrowed steel's 1.9 with no sign that it
-- was a stand-in; it now says so.

UPDATE driver_impact_factors SET factor_value = 1.92, temporal_scope = '2024', updated_at = now(),
  source_reference = 'worldsteel, Sustainability Indicators Report 2025, table "CO2 emissions and energy intensity, 2022-2024" (added February 2026): global average, 2024 = 1.92 tonnes CO2 per tonne of crude steel = 1.92 kg/kg. CO2 emissions intensity; the expanded GHG indicator for 2024 is 2.18 (not used).'
WHERE substance_id = (SELECT substance_id FROM substances WHERE substance_id = 3272 AND substance_name = 'Steel')
  AND unit = 'kg CO2 eq';

UPDATE driver_impact_factors SET factor_value = 2.34, temporal_scope = '2024', updated_at = now(),
  source_reference = 'worldsteel, Sustainability Indicators Report 2025, same table: BF-BOF, 2024 = 2.34 tonnes CO2 per tonne of crude steel = 2.34 kg/kg (2023 in the same table: 2.33). Same indicator and year as the global average of 1.92.'
WHERE substance_id = 3296 AND unit = 'kg CO2 eq';

UPDATE driver_impact_factors SET factor_value = 0.69, temporal_scope = '2024', updated_at = now(),
  source_reference = 'worldsteel, Sustainability Indicators Report 2025, same table: scrap-EAF, 2024 = 0.69 tonnes CO2 per tonne of crude steel = 0.69 kg/kg. Same indicator and year as the global average of 1.92.'
WHERE substance_id = 3295 AND unit = 'kg CO2 eq';

UPDATE driver_impact_factors SET factor_value = 1.47, temporal_scope = '2024', updated_at = now(),
  source_reference = 'worldsteel, Sustainability Indicators Report 2025, same table: DRI-EAF, 2024 = 1.47 tonnes CO2 per tonne of crude steel = 1.47 kg/kg. worldsteel notes the DRI denominator is estimated from its own databases, not collected.'
WHERE substance_id = 3297 AND unit = 'kg CO2 eq';

UPDATE driver_impact_factors SET factor_value = 1.92, temporal_scope = '2024', updated_at = now(),
  source_reference = 'Stand-in: steel''s global average (worldsteel, Sustainability Indicators Report 2025, 2024 = 1.92 kg CO2 per kg crude steel) used for cast iron, which has no figure of its own in this library.'
WHERE substance_id = 22 AND unit = 'kg CO2 eq' AND source_reference = 'worldsteel (cast iron representative)';
