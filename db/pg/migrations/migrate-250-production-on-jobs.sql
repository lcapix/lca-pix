-- migrate-250: production activity on jobs (S11, LNK-2; Shreya approved S10 to S14 on 2026-12-02).
--
-- A job is production activity (doc 12 section 9: jobs = production activity): a batch-log row or a production order
-- is a job with what it made, where, how much, when, and the row it came from. Until now a job held a customer order's
-- number, quantity and dates only.
--   item_id         the item made, when the company has it (null until a product of that name exists);
--   made_name       the product as the record names it ("Carpet Underlay", "Drawer"), so a job finds its product later;
--   cost_center_id  the place it was made (the site place when the record names no line);
--   document_id, source_row   the file and row it came from.
-- A record may state a quantity with no unit (ITAC GT1003's production level): the unit stays missing, never guessed,
-- so a quantity no longer needs a unit; a unit still needs a quantity.

ALTER TABLE jobs
  ADD COLUMN item_id integer,
  ADD COLUMN made_name character varying(200) COLLATE ci,
  ADD COLUMN cost_center_id integer,
  ADD COLUMN document_id integer,
  ADD COLUMN source_row character varying(255) COLLATE ci,
  ADD FOREIGN KEY (item_id, org_id) REFERENCES stock_items(item_id, org_id) ON DELETE SET NULL (item_id),
  ADD FOREIGN KEY (cost_center_id, facility_id, org_id) REFERENCES cost_centers(cost_center_id, facility_id, org_id),
  ADD FOREIGN KEY (document_id, org_id) REFERENCES documents(document_id, org_id) ON DELETE SET NULL (document_id);

DO $$
DECLARE cname text;
BEGIN
  SELECT conname INTO cname FROM pg_constraint
   WHERE conrelid = 'jobs'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%quantity IS NULL) = (unit IS NULL)%';
  IF cname IS NOT NULL THEN EXECUTE format('ALTER TABLE jobs DROP CONSTRAINT %I', cname); END IF;
END
$$;
ALTER TABLE jobs ADD CONSTRAINT jobs_unit_needs_quantity CHECK (unit IS NULL OR quantity IS NOT NULL);

CREATE INDEX jobs__made ON jobs (org_id, cost_center_id, opened_on) WHERE item_id IS NOT NULL OR made_name IS NOT NULL;

COMMENT ON COLUMN jobs.item_id IS 'The item the job made (migrate-250, S11); null until the company has an item of that name.';
COMMENT ON COLUMN jobs.made_name IS 'The product as the record names it, kept so the job finds its product (S11).';
COMMENT ON COLUMN jobs.cost_center_id IS 'The place it was made: a line, or the site place when the record names none (S11).';
COMMENT ON COLUMN jobs.source_row IS 'The file row the job was read from, as a person sees it (S11).';
