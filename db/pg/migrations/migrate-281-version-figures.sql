-- migrate-281: a saved version keeps the figures it had when it was saved (Shreya's go, 2026-12-04, History choice a).
--
-- The recipes, prices and factors a version reads are dated by the day (D1), so when a product is saved twice in one day
-- the earlier save could not be worked out again: History showed it with no figures (migrate-248 said so). From here a
-- save also keeps its cost and kg CO2e as the engine worked them out at that moment, or, where the product's own check
-- held a figure back, no figure and the reason. History shows the kept figures for a save that a later save the same day
-- covers; every other version is still worked out as of its day, as before.
--
-- Rows saved before this migration keep nothing here (figures_kept false) and show as they did.

ALTER TABLE product_versions
  ADD COLUMN IF NOT EXISTS cost numeric,
  ADD COLUMN IF NOT EXISTS kg_co2e numeric,
  ADD COLUMN IF NOT EXISTS figures_said character varying(2000),
  ADD COLUMN IF NOT EXISTS figures_kept boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN product_versions.cost IS
  'The cost of one, in the company''s currency, as worked out when this version was saved (migrate-281). Null when no figure was given or none was kept.';
COMMENT ON COLUMN product_versions.kg_co2e IS
  'kg CO2e of one, as worked out when this version was saved (migrate-281). Null when no figure was given or none was kept.';
COMMENT ON COLUMN product_versions.figures_said IS
  'Why a figure was held back when this version was saved (the product''s own check, CHK-1), in the words History shows.';
COMMENT ON COLUMN product_versions.figures_kept IS
  'True when cost, kg_co2e and figures_said were kept at save time (migrate-281); false for saves before it.';
