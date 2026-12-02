-- FB-1 (decided by Shreya 2026-12-02): a bill line's carbon is re-posted when what it is counted at changes (the site's
-- grid region, say). Each bill line has one live posting; a posting replaced is kept, marked reversed by the run that
-- replaced it (its carbon taken back on the carbon ledger by that run's entry), so the history of what it was counted at
-- stays. Before: UNIQUE (source_line_id), so a line posted at the US average kept it after the region became NYCW.

DO $$
DECLARE cname text;
BEGIN
  SELECT conname INTO cname FROM pg_constraint
   WHERE conrelid = 'emission_postings'::regclass AND contype = 'u'
     AND pg_get_constraintdef(oid) = 'UNIQUE (source_line_id)';
  IF cname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE emission_postings DROP CONSTRAINT %I', cname);
  END IF;
END
$$;

-- One live posting per line; any number reversed before it.
CREATE UNIQUE INDEX emission_postings__one_live ON emission_postings (source_line_id) WHERE reversed_by_run_id IS NULL;
-- The run's "already posted?" look-up reads a line's postings, live and reversed.
CREATE INDEX emission_postings__by_line ON emission_postings (org_id, source_line_id);

-- A site's grid region, NAICS code or name changed is in the books' history, as org_settings changes are: the region
-- decides what every electricity line there is counted at, so a change to it re-posts them (the run's entry says so).
CREATE FUNCTION lcapix_facility_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  changed jsonb := '{}'::jsonb;
BEGIN
  IF NEW.region_code IS DISTINCT FROM OLD.region_code THEN
    changed := changed || jsonb_build_object('grid region of ' || NEW.facility_name, jsonb_build_array(OLD.region_code, NEW.region_code));
  END IF;
  IF NEW.naics_code IS DISTINCT FROM OLD.naics_code THEN
    changed := changed || jsonb_build_object('NAICS code of ' || NEW.facility_name, jsonb_build_array(OLD.naics_code, NEW.naics_code));
  END IF;
  IF NEW.facility_name IS DISTINCT FROM OLD.facility_name THEN
    changed := changed || jsonb_build_object('name of site ' || OLD.facility_name, jsonb_build_array(OLD.facility_name, NEW.facility_name));
  END IF;
  IF changed <> '{}'::jsonb THEN
    PERFORM lcapix_books_event(NEW.org_id, 'settings.changed', NEW.facility_id, jsonb_build_object('changed', changed));
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER facilities__event AFTER UPDATE ON facilities FOR EACH ROW EXECUTE FUNCTION lcapix_facility_event();
