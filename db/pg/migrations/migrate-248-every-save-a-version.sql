-- migrate-248: every save is its own version (S9, MOD-8, FB-4; Shreya approved S9 on 2026-12-02: "yes to S9").
--
-- migrate-235 kept one version a day (D1): a second save that day replaced the day's version in place, its note
-- included. With a part made for several products (S6), saving its recipe from one product gave every other product a
-- version too, and that replaced whatever the other product had saved earlier the same day. From here each save is a
-- new row with the next number and its own note, so no save replaces another.
--
-- Only the one-a-day rule goes. Versions already kept stay as they are: a day's version that was replaced keeps its
-- count in `replaced`, and its replacements stay in books_events as 'product.version_replaced'. Nothing is rewritten.
--
-- What it does not change: the recipes, prices and factors a version reads are still dated by the day, so a save
-- followed by another save the same day is listed with its note and number, and its figures are those of the day's
-- last save (lib/workspace says so where it shows them).

ALTER TABLE product_versions DROP CONSTRAINT IF EXISTS product_versions_item_id_saved_on_key;

COMMENT ON TABLE product_versions IS
  'A saved version of a product: one row per save (migrate-248, S9), numbered in order, each with its own note. Rows saved before migrate-248 were one a day; replaced counts how many times such a day''s version was replaced.';
COMMENT ON COLUMN product_versions.replaced IS
  'How many times this day''s version was replaced in place before migrate-248 (one version a day). Saves since then are new rows, so this stays 0 for them.';
