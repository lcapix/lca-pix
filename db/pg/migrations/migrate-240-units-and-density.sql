-- MOD-2 and MOD-3 (stage 2a, approved by Shreya 2026-12-02 as S1 and S2).
--
-- S1. A recipe's batch is in a unit: SAP's BOM states one on every header (Paint Purple: 200 L), a formula sheet states
--     its batch in litres or kilograms. That unit is the product's declared unit (per L, per kg, per piece) and the unit
--     a premix or slurry is costed in when another recipe uses it. Every recipe kept so far was per piece.
ALTER TABLE recipes
  ADD COLUMN base_unit character varying(20) COLLATE ci NOT NULL DEFAULT 'piece';

-- S2. How litres and kilograms of an item convert: kg per litre, as a record or a person states it, with where it comes
--     from (the same four source columns weight has). No density, no conversion: the screen says so, never 0.
ALTER TABLE stock_items
  ADD COLUMN density_kg_per_l numeric(12,6) CHECK (density_kg_per_l IS NULL OR density_kg_per_l > 0),
  ADD COLUMN density_source character varying(500) COLLATE ci,
  ADD COLUMN density_source_kind character varying(10) COLLATE ci,
  ADD COLUMN density_source_url character varying(500) COLLATE ci,
  ADD COLUMN density_source_year smallint,
  ADD CONSTRAINT stock_items_density_sourced CHECK (density_kg_per_l IS NULL OR density_source IS NOT NULL);
