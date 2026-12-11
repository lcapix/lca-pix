-- migrate-293: a machine keeps its own fields in `assets`, and its tax schedule without a journal entry (doc 14 item 2;
-- Shreya 2026-12-10, "Now": the proposal of the same day, Build 4 and option B).
--
-- A machine on a fixed-asset list is one row of `assets` (lib/plant/asset-rows.ts). Until now its power and maintenance
-- plan were read from the list's file each time, and the register made it say a book life the list never states.
--
-- assets learns the machine's fields, one value each, read with its row:
--   rated_kw x load_factor x hours_share  the kWh an hour of its place's work it draws (its place's Machine power adds
--                                         them up); hours_share keeps 18 places so a share like 1/22 stays exact enough
--   maintenance_plan, maintenance_per_year  its planned maintenance in the list's words, and what it costs a year (what
--                                         each forecast year puts in the pool; maintenance_events stays what was done)
--   document_id, source                   the file and row it came from
--
-- assets.method learns 'macrs': the tax book only (IRS Publication 946, Table A-1, GDS, half-year), with no book life,
-- so nothing is invented for a list that states only its tax method. macrs_class takes every Table A-1 class.
--
-- asset_depreciation learns its book. A 'tax' row is one tax year of the Pub 946 schedule: never posted, so it carries
-- no journal entry or usage, and the books' readers (the depreciation run, the year-close check, the register's
-- accumulated depreciation) read 'book' rows only. The year and its period stay unique within each book.

ALTER TABLE assets
  ADD COLUMN rated_kw numeric(12,4) CHECK (rated_kw > 0),
  ADD COLUMN load_factor numeric(5,4) CHECK (load_factor > 0 AND load_factor <= 1),
  ADD COLUMN hours_share numeric(19,18) CHECK (hours_share > 0 AND hours_share <= 1),
  ADD COLUMN maintenance_plan character varying(500) COLLATE ci,
  ADD COLUMN maintenance_per_year numeric(18,2) CHECK (maintenance_per_year >= 0),
  ADD COLUMN document_id integer,
  ADD COLUMN source character varying(255) COLLATE ci,
  ADD FOREIGN KEY (document_id, org_id) REFERENCES documents(document_id, org_id);

-- The method and class lists, found by what they say (migrate-200 left them unnamed).
DO $$
DECLARE cname text;
BEGIN
  SELECT conname INTO cname FROM pg_constraint
   WHERE conrelid = 'assets'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%method%ARRAY%straight_line%units%';
  EXECUTE format('ALTER TABLE assets DROP CONSTRAINT %I', cname);
  SELECT conname INTO cname FROM pg_constraint
   WHERE conrelid = 'assets'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%macrs_class%ARRAY%5-year%7-year%';
  EXECUTE format('ALTER TABLE assets DROP CONSTRAINT %I', cname);
END
$$;
ALTER TABLE assets
  ADD CONSTRAINT assets_method_check CHECK (method IN ('straight_line', 'units', 'macrs')),
  ADD CONSTRAINT assets_macrs_class_check CHECK (macrs_class IN ('3-year', '5-year', '7-year', '10-year', '15-year', '20-year')),
  ADD CONSTRAINT assets_macrs_has_class_check CHECK (method <> 'macrs' OR macrs_class IS NOT NULL);

-- A machine a list made before this was written straight line over its recovery period; it is the tax book only now.
UPDATE assets SET method = 'macrs', life_months = NULL WHERE left(COALESCE(tag, ''), 5) = 'list:' AND method = 'straight_line';

ALTER TABLE asset_depreciation
  ADD COLUMN book character varying(4) COLLATE ci NOT NULL DEFAULT 'book' CHECK (book IN ('book', 'tax'));
DO $$
DECLARE cname text;
BEGIN
  SELECT conname INTO cname FROM pg_constraint
   WHERE conrelid = 'asset_depreciation'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%amount = %0%entry_id IS NOT NULL%';
  EXECUTE format('ALTER TABLE asset_depreciation DROP CONSTRAINT %I', cname);
  SELECT conname INTO cname FROM pg_constraint
   WHERE conrelid = 'asset_depreciation'::regclass AND contype = 'u' AND pg_get_constraintdef(oid) = 'UNIQUE (asset_id, period_start)';
  EXECUTE format('ALTER TABLE asset_depreciation DROP CONSTRAINT %I', cname);
END
$$;
ALTER TABLE asset_depreciation
  ADD CONSTRAINT asset_depreciation_posted_check CHECK (amount = 0 OR entry_id IS NOT NULL OR book = 'tax'),
  ADD CONSTRAINT asset_depreciation_tax_check CHECK (book = 'book' OR (entry_id IS NULL AND usage_id IS NULL)),
  ADD CONSTRAINT asset_depreciation_period_key UNIQUE (asset_id, book, period_start);
