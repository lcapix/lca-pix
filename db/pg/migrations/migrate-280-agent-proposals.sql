-- migrate-280: the base agent's proposals and decisions, in rows (S15; Shreya, 2026-12-02: "yes to both, go").
--
-- The base agent maps the names a plant's own files print (work centres, operations, products, the energy streams on
-- its bills) to the plant map's tiers: for each name a tier, a parent and the products it serves, each citing the file
-- rows it was given. It decides structure, never numbers (AG-1). Every proposal is a draft a person accepts or rejects
-- once (AG-2); accepted ones write the places (S10's parent and place kind on cost_centers) when the person saves.
--
--   agent_runs               one row per time the agent was asked: the model, when, tokens in and out, how it ended
--   agent_proposals          one row per proposed item: its kind and printed name, the proposed tier and parent (or the
--                            plain question when it could not place it), its status, who decided, when and why
--   agent_proposal_products  the products a proposed item serves (each one another proposal of the same run)
--   agent_citations          the file and row each proposal rests on
--
-- Nothing here is a number the engine uses. The agent's request carries names, kinds and row references only (what goes
-- to the API is written out in lib/agent/payload.ts).

CREATE TABLE agent_runs (
  run_id serial PRIMARY KEY,
  org_id integer NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
  facility_id integer NOT NULL,
  task character varying(12) COLLATE ci NOT NULL CHECK (task IN ('plant_map')),
  -- The model asked, and the model that answered (they differ only when the API fell back to another model).
  model character varying(60) COLLATE ci NOT NULL,
  served_by character varying(60) COLLATE ci,
  started_by integer REFERENCES account(id) ON DELETE SET NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  names_sent integer NOT NULL CHECK (names_sent >= 0),
  tokens_in integer CHECK (tokens_in >= 0),
  tokens_out integer CHECK (tokens_out >= 0),
  -- What the grounding check kept and dropped (a name not printed at its cited row, a row it was not given).
  kept integer CHECK (kept >= 0),
  dropped integer CHECK (dropped >= 0),
  status character varying(8) COLLATE ci NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'failed')),
  failure character varying(500) COLLATE ci,
  UNIQUE (run_id, org_id),
  CHECK ((status = 'running') = (finished_at IS NULL)),
  CHECK (status <> 'failed' OR failure IS NOT NULL),
  FOREIGN KEY (facility_id, org_id) REFERENCES facilities(facility_id, org_id) ON DELETE CASCADE
);
CREATE INDEX agent_runs__latest ON agent_runs (org_id, facility_id, run_id DESC);

CREATE TABLE agent_proposals (
  proposal_id serial PRIMARY KEY,
  org_id integer NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
  run_id integer NOT NULL,
  -- What the file row says the name is, and the name exactly as the file prints it.
  item_kind character varying(12) COLLATE ci NOT NULL CHECK (item_kind IN ('work_centre', 'line', 'operation', 'step', 'product', 'item', 'energy')),
  printed_name character varying(255) COLLATE ci NOT NULL CHECK (btrim(printed_name) <> ''),
  -- The proposal: a tier and a parent (another proposal of the run; none means the site), or a plain question.
  proposed_tier character varying(10) COLLATE ci CHECK (proposed_tier IN ('line', 'stage', 'operation', 'task', 'product', 'energy', 'not_drawn')),
  parent_id integer,
  question character varying(500) COLLATE ci,
  why character varying(500) COLLATE ci,
  -- A question is answered by the person: the tier and parent they chose.
  answered_tier character varying(10) COLLATE ci CHECK (answered_tier IN ('line', 'stage', 'operation', 'task', 'product', 'energy', 'not_drawn')),
  answered_parent_id integer,
  status character varying(8) COLLATE ci NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'accepted', 'rejected')),
  decided_by integer,
  decided_at timestamptz,
  reason character varying(500) COLLATE ci,
  model character varying(60) COLLATE ci NOT NULL,
  -- The place an accepted proposal wrote when the person saved (lines, stages, operations, tasks).
  place_id integer,
  UNIQUE (proposal_id, org_id),
  UNIQUE (proposal_id, run_id, org_id),
  CHECK ((proposed_tier IS NULL) <> (question IS NULL)),
  CHECK (proposed_tier IS NOT NULL OR parent_id IS NULL),
  CHECK ((status = 'draft') = (decided_at IS NULL)),
  CHECK (status = 'draft' OR decided_by IS NOT NULL),
  CHECK (status <> 'accepted' OR coalesce(answered_tier, proposed_tier) IS NOT NULL),
  CHECK (answered_parent_id IS NULL OR answered_tier IS NOT NULL),
  FOREIGN KEY (run_id, org_id) REFERENCES agent_runs(run_id, org_id) ON DELETE CASCADE,
  FOREIGN KEY (parent_id, run_id, org_id) REFERENCES agent_proposals(proposal_id, run_id, org_id),
  FOREIGN KEY (answered_parent_id, run_id, org_id) REFERENCES agent_proposals(proposal_id, run_id, org_id),
  FOREIGN KEY (place_id, org_id) REFERENCES cost_centers(cost_center_id, org_id) ON DELETE SET NULL (place_id)
);
CREATE INDEX agent_proposals__run ON agent_proposals (org_id, run_id);
CREATE UNIQUE INDEX agent_proposals__one_name ON agent_proposals (run_id, item_kind, printed_name);

CREATE TABLE agent_proposal_products (
  proposal_id integer NOT NULL,
  product_id integer NOT NULL,
  org_id integer NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
  run_id integer NOT NULL,
  PRIMARY KEY (proposal_id, product_id),
  CHECK (proposal_id <> product_id),
  FOREIGN KEY (proposal_id, run_id, org_id) REFERENCES agent_proposals(proposal_id, run_id, org_id) ON DELETE CASCADE,
  FOREIGN KEY (product_id, run_id, org_id) REFERENCES agent_proposals(proposal_id, run_id, org_id) ON DELETE CASCADE
);

CREATE TABLE agent_citations (
  citation_id serial PRIMARY KEY,
  org_id integer NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
  proposal_id integer NOT NULL,
  -- The file (a workbook's tab is its own file) and the row, as the reading names it: "... › operations.csv row 3".
  document_id integer NOT NULL,
  row_ref character varying(255) COLLATE ci NOT NULL CHECK (btrim(row_ref) <> ''),
  UNIQUE (proposal_id, document_id, row_ref),
  FOREIGN KEY (proposal_id, org_id) REFERENCES agent_proposals(proposal_id, org_id) ON DELETE CASCADE,
  FOREIGN KEY (document_id, org_id) REFERENCES documents(document_id, org_id) ON DELETE CASCADE
);
CREATE INDEX agent_citations__proposal ON agent_citations (org_id, proposal_id);

-- Decided once (AG-2): a proposal that is accepted or rejected keeps its decision. The one later write allowed is the
-- place its acceptance wrote, set once when the person saves.
CREATE FUNCTION lcapix_proposal_decided_once() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft' THEN
    IF (NEW.status, NEW.decided_by, NEW.decided_at, NEW.reason, NEW.answered_tier, NEW.answered_parent_id, NEW.proposed_tier, NEW.parent_id, NEW.printed_name, NEW.item_kind)
       IS DISTINCT FROM (OLD.status, OLD.decided_by, OLD.decided_at, OLD.reason, OLD.answered_tier, OLD.answered_parent_id, OLD.proposed_tier, OLD.parent_id, OLD.printed_name, OLD.item_kind)
       OR (OLD.place_id IS NOT NULL AND NEW.place_id IS DISTINCT FROM OLD.place_id AND NEW.place_id IS NOT NULL) THEN
      RAISE EXCEPTION '% was % already: a proposal is decided once', OLD.printed_name, OLD.status USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER agent_proposals__decided_once BEFORE UPDATE ON agent_proposals FOR EACH ROW EXECUTE FUNCTION lcapix_proposal_decided_once();

ALTER TABLE agent_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_runs FORCE ROW LEVEL SECURITY;
ALTER TABLE agent_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_proposals FORCE ROW LEVEL SECURITY;
ALTER TABLE agent_proposal_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_proposal_products FORCE ROW LEVEL SECURITY;
ALTER TABLE agent_citations ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_citations FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON agent_runs
  USING (org_id = NULLIF(current_setting('app.org_id', true), '')::integer)
  WITH CHECK (org_id = NULLIF(current_setting('app.org_id', true), '')::integer);
CREATE POLICY org_isolation ON agent_proposals
  USING (org_id = NULLIF(current_setting('app.org_id', true), '')::integer)
  WITH CHECK (org_id = NULLIF(current_setting('app.org_id', true), '')::integer);
CREATE POLICY org_isolation ON agent_proposal_products
  USING (org_id = NULLIF(current_setting('app.org_id', true), '')::integer)
  WITH CHECK (org_id = NULLIF(current_setting('app.org_id', true), '')::integer);
CREATE POLICY org_isolation ON agent_citations
  USING (org_id = NULLIF(current_setting('app.org_id', true), '')::integer)
  WITH CHECK (org_id = NULLIF(current_setting('app.org_id', true), '')::integer);

COMMENT ON TABLE agent_runs IS 'Each time the base agent was asked (S15): model, when, tokens, how it ended. What goes to the API: lib/agent/payload.ts.';
COMMENT ON TABLE agent_proposals IS 'One row per name the agent placed (S15): kind, printed name, tier, parent or a question; a draft a person decides once.';
COMMENT ON TABLE agent_citations IS 'The file rows a proposal rests on (S15).';
