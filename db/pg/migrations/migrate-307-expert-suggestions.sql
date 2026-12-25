-- migrate-307: the expert's suggestions, in the rows the base agent's proposals already use (V2 sprint T7, S4 and V2).
-- Approved by Shreya on 2026-12-25 ("Add the six columns"). No new table, and no stored row changes.
--
-- The expert picks changes from the engine's own list and says why; the engine works every figure; a person accepts or
-- rejects each once. What goes to the API is written out in lib/agent/expert/payload.ts.
--
--   agent_runs         a run may be the expert's
--   agent_proposals    two more kinds of row, and six columns only they use (empty on every plant map row):
--     'change'   something to change: its code on the engine's list, money saved and kg CO2e avoided a year, its cost once.
--                A missing money or kg figure says why in `question`; it is accepted only with a money figure.
--     'record'   a record the expert asks for: its code, and the question. Accepted when the record has arrived,
--                rejected when the person says they do not have it. It never carries a figure.
--
-- What a suggestion says is never edited once written, decided or not. The plant map keeps its own rules.
-- 1. A run may be the expert's.
ALTER TABLE agent_runs DROP CONSTRAINT agent_runs_task_check;
ALTER TABLE agent_runs ADD CONSTRAINT agent_runs_task_check CHECK (task IN ('plant_map', 'expert'));

-- 2. Six new columns, empty on every plant map row.
ALTER TABLE agent_proposals
  ADD COLUMN change_code character varying(40) COLLATE ci,      -- which change, or which record, of the engine's own list this is
  ADD COLUMN saves_per_year numeric(18,2),                      -- money saved a year, worked by the engine
  ADD COLUMN kg_per_year numeric(24,9),                         -- kg CO2e avoided a year, worked by the engine
  ADD COLUMN cost_once numeric(18,2) CONSTRAINT agent_proposals_cost_once_check CHECK (cost_once >= 0), -- what it costs to do, once; empty when not known
  ADD COLUMN currency character(3) COLLATE ci CONSTRAINT agent_proposals_currency_check CHECK ((currency COLLATE "C") ~ '^[A-Z]{3}$'),
  ADD COLUMN initiative_id integer,                             -- the cut on Plan it became when accepted
  ADD CONSTRAINT agent_proposals_initiative_fkey FOREIGN KEY (initiative_id, org_id)
    REFERENCES initiatives(initiative_id, org_id) ON DELETE SET NULL (initiative_id);

-- 3. Two new kinds of row: a change, and a record the expert asks for.
ALTER TABLE agent_proposals DROP CONSTRAINT agent_proposals_item_kind_check;
ALTER TABLE agent_proposals ADD CONSTRAINT agent_proposals_item_kind_check
  CHECK (item_kind IN ('work_centre', 'line', 'operation', 'step', 'product', 'item', 'energy', 'change', 'record'));

-- 4. The plant map's two rules stay as they are for the plant map, and stop applying to the two new kinds.
--    A change is accepted only with a figure in money. A record request is accepted when the record has arrived, and
--    rejected when the person says they do not have it.
ALTER TABLE agent_proposals DROP CONSTRAINT agent_proposals_check;
ALTER TABLE agent_proposals ADD CONSTRAINT agent_proposals_check
  CHECK (item_kind IN ('change', 'record') OR (proposed_tier IS NULL) <> (question IS NULL));
ALTER TABLE agent_proposals DROP CONSTRAINT agent_proposals_check4;
ALTER TABLE agent_proposals ADD CONSTRAINT agent_proposals_check4
  CHECK (status <> 'accepted' OR coalesce(answered_tier, proposed_tier) IS NOT NULL OR (item_kind = 'change' AND saves_per_year IS NOT NULL) OR item_kind = 'record');

-- 5. What each kind must carry. A change has both its money and its kg, or says what is missing. A record request says
--    which record and asks for it, and carries no figure. A plant map row carries none of the six.
ALTER TABLE agent_proposals ADD CONSTRAINT agent_proposals_suggestion CHECK (
  CASE item_kind
    WHEN 'change' THEN change_code IS NOT NULL AND proposed_tier IS NULL AND answered_tier IS NULL
      AND ((saves_per_year IS NOT NULL AND kg_per_year IS NOT NULL) OR question IS NOT NULL)
    WHEN 'record' THEN change_code IS NOT NULL AND question IS NOT NULL AND proposed_tier IS NULL AND answered_tier IS NULL
      AND num_nonnulls(saves_per_year, kg_per_year, cost_once, currency, initiative_id) = 0
    ELSE num_nonnulls(change_code, saves_per_year, kg_per_year, cost_once, currency, initiative_id) = 0
  END);
ALTER TABLE agent_proposals ADD CONSTRAINT agent_proposals_money CHECK ((currency IS NOT NULL) = (num_nonnulls(saves_per_year, cost_once) > 0));

-- 6. Decided once, now for suggestions too. What a suggestion says (its name, code, figures, currency, question, reason and
--    place) is never edited after it is written, decided or not; the cut it became is set once. A place or a cut that is
--    deleted may still empty its own link. The plant map's part of the rule is word for word what it is today.
CREATE OR REPLACE FUNCTION lcapix_proposal_decided_once() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.item_kind IN ('change', 'record') OR NEW.item_kind IN ('change', 'record') THEN
    IF (NEW.item_kind, NEW.printed_name, NEW.change_code, NEW.saves_per_year, NEW.kg_per_year, NEW.cost_once, NEW.currency, NEW.question, NEW.why, NEW.model, NEW.run_id)
       IS DISTINCT FROM (OLD.item_kind, OLD.printed_name, OLD.change_code, OLD.saves_per_year, OLD.kg_per_year, OLD.cost_once, OLD.currency, OLD.question, OLD.why, OLD.model, OLD.run_id)
       OR (NEW.place_id IS DISTINCT FROM OLD.place_id AND NEW.place_id IS NOT NULL)
       OR (OLD.initiative_id IS NOT NULL AND NEW.initiative_id IS DISTINCT FROM OLD.initiative_id AND NEW.initiative_id IS NOT NULL) THEN
      RAISE EXCEPTION '%: what a suggestion says is never edited', OLD.printed_name USING ERRCODE = 'check_violation';
    END IF;
  END IF;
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
-- agent_proposal_products and agent_citations: no change.

COMMENT ON COLUMN agent_proposals.change_code IS 'T7: which change, or which record, of the engine''s own list a suggestion is (lib/agent/expert).';
COMMENT ON COLUMN agent_proposals.saves_per_year IS 'T7: money saved a year in `currency`, worked by the engine; empty with the reason in `question`.';
COMMENT ON COLUMN agent_proposals.kg_per_year IS 'T7: kg CO2e avoided a year, worked by the engine; empty with the reason in `question`.';
COMMENT ON COLUMN agent_proposals.cost_once IS 'T7: what the change costs to do, once, in `currency`; empty when not known.';
COMMENT ON COLUMN agent_proposals.initiative_id IS 'T7: the cut on Plan an accepted suggestion became, set once.';
