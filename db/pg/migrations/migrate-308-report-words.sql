-- migrate-308: who to ask about a product's footprint report, and why it was made (V2 sprint, R11b).
-- Approved by Shreya on 2026-12-26 ("Add the two columns"). No new table, and no stored row changes: both are empty.
--
-- The ISO 14067 report states both, and only a person knows them. Saved with the product, so they are typed once. A report
-- can still be made with other words, which are then not saved. They may name a person: no other report, no footprint sent
-- to a customer and nothing the expert agent sees carries them.
--
-- products has row-level security by org_id already (migrate-235), which covers its new columns.
ALTER TABLE products
  ADD COLUMN report_contact character varying(500) COLLATE ci CONSTRAINT products_report_contact_check CHECK (length(btrim(report_contact)) > 0),
  ADD COLUMN report_purpose character varying(500) COLLATE ci CONSTRAINT products_report_purpose_check CHECK (length(btrim(report_purpose)) > 0);

COMMENT ON COLUMN products.report_contact IS 'R11b: who to ask about its carbon footprint report, as a person typed it; null when nobody said.';
COMMENT ON COLUMN products.report_purpose IS 'R11b: why the report is made, and for whom, as a person typed it; null when nobody said.';
