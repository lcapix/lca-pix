-- migrate-249: places (S10, LNK-1; Shreya approved S10 to S14 on 2026-12-02: "yes to S10 to S14 and both ITAC plants").
--
-- A site's places nest: site, then lines, stages, operations and tasks, to any depth (doc 12 section 3.2; the patent's
-- five tiers are names a place can carry, never a required depth). cost_centers becomes the place table: each place has
-- a parent (none for the site place) and a kind. Meters, bill lines, operations, stock locations and job hours already
-- point at a cost centre, so a bill, a meter or an operation sits on a line with no new column.
--
-- The migration gives each site one site place and puts today's centres under it as lines. From here, a new site gets
-- its site place when it is made, and a new centre that names no parent goes under its site's place, so the code that
-- makes centres (work centres from a routing, "General") needs no change. What is on no line stays at the site.

ALTER TABLE cost_centers
  ADD COLUMN parent_id integer,
  ADD COLUMN place_kind character varying(10) COLLATE ci NOT NULL DEFAULT 'line'
    CHECK (place_kind IN ('site', 'line', 'stage', 'operation', 'task')),
  ADD FOREIGN KEY (parent_id, facility_id, org_id) REFERENCES cost_centers(cost_center_id, facility_id, org_id);

CREATE UNIQUE INDEX cost_centers__one_site_place ON cost_centers (facility_id) WHERE place_kind = 'site';
CREATE INDEX cost_centers__children ON cost_centers (org_id, parent_id) WHERE parent_id IS NOT NULL;

-- One site place per site, and today's centres under it. Run as the tables' owner with row-level security not forced
-- (on Neon the migration role is the owner, not a superuser), as migrate-200's backfill does.
ALTER TABLE facilities NO FORCE ROW LEVEL SECURITY;
ALTER TABLE cost_centers NO FORCE ROW LEVEL SECURITY;
INSERT INTO cost_centers (org_id, facility_id, code, center_name, center_kind, place_kind)
SELECT f.org_id, f.facility_id,
       CASE WHEN EXISTS (SELECT 1 FROM cost_centers c WHERE c.facility_id = f.facility_id AND c.code = 'SITE') THEN 'SITE-' || f.facility_id ELSE 'SITE' END,
       left(f.facility_name, 120), 'administration', 'site'
  FROM facilities f
 WHERE NOT EXISTS (SELECT 1 FROM cost_centers c WHERE c.facility_id = f.facility_id AND c.place_kind = 'site');
UPDATE cost_centers c SET parent_id = s.cost_center_id
  FROM cost_centers s
 WHERE s.facility_id = c.facility_id AND s.place_kind = 'site' AND c.place_kind <> 'site' AND c.parent_id IS NULL;
ALTER TABLE facilities FORCE ROW LEVEL SECURITY;
ALTER TABLE cost_centers FORCE ROW LEVEL SECURITY;

-- The site place is the only one with no parent.
ALTER TABLE cost_centers ADD CONSTRAINT cost_centers_site_has_no_parent CHECK ((place_kind = 'site') = (parent_id IS NULL));

-- A new site gets its site place; a new centre with no parent goes under its site's place; a place is never its own
-- ancestor (within the organisation only: this runs before the foreign key).
CREATE FUNCTION lcapix_site_place() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO cost_centers (org_id, facility_id, code, center_name, center_kind, place_kind)
  VALUES (NEW.org_id, NEW.facility_id, 'SITE', left(NEW.facility_name, 120), 'administration', 'site');
  RETURN NEW;
END
$$;
CREATE TRIGGER facilities__site_place AFTER INSERT ON facilities FOR EACH ROW EXECUTE FUNCTION lcapix_site_place();

CREATE FUNCTION lcapix_place_parent() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE at integer; hops integer := 0;
BEGIN
  IF NEW.place_kind <> 'site' AND NEW.parent_id IS NULL THEN
    SELECT cost_center_id INTO NEW.parent_id FROM cost_centers
     WHERE org_id = NEW.org_id AND facility_id = NEW.facility_id AND place_kind = 'site';
  END IF;
  at := NEW.parent_id;
  WHILE at IS NOT NULL LOOP
    IF at = NEW.cost_center_id THEN
      RAISE EXCEPTION 'place % cannot sit under itself', NEW.center_name USING ERRCODE = 'check_violation';
    END IF;
    hops := hops + 1;
    IF hops > 64 THEN RAISE EXCEPTION 'places nest at most 64 deep' USING ERRCODE = 'check_violation'; END IF;
    SELECT parent_id INTO at FROM cost_centers WHERE org_id = NEW.org_id AND cost_center_id = at;
  END LOOP;
  RETURN NEW;
END
$$;
CREATE TRIGGER cost_centers__place_parent BEFORE INSERT OR UPDATE OF parent_id, place_kind ON cost_centers FOR EACH ROW EXECUTE FUNCTION lcapix_place_parent();

COMMENT ON COLUMN cost_centers.parent_id IS 'The place this one sits in (migrate-249, S10): a line in its site, a stage in its line. Null only for the site place.';
COMMENT ON COLUMN cost_centers.place_kind IS 'What the place is: site, line, stage, operation or task (doc 12 section 3.2). Names a place can carry, never a required depth.';
