-- migrate-282: figures_said (migrate-281) compares text as every other string column does, with the case- and
-- accent-blind collation ci (tests/db/schema.test.ts). migrate-281 added it without; the look gate's DB suite found it.
-- No data changes: the column keeps its type and length.

ALTER TABLE product_versions
  ALTER COLUMN figures_said TYPE character varying(2000) COLLATE ci;
