-- migrate-251: keys (S12, LNK-1; Shreya approved S10 to S14 on 2026-12-02).
--
-- A key shares a place's energy, labour and overhead to what is made there (doc 12 section 3.5).
--   - One rule serves cost and carbon: basis 'both' (a rule could only be one or the other), so dollars and kg are
--     split the same way. 'cost' and 'carbon' rules stay as they were.
--   - A "made" key: the quantity made at the place in the period, read from the jobs (S11); its shares are worked out
--     at each run, so a made rule stores none.
--   - A share can reach a product, not only a centre: to_item_id, or to_center_id, one of the two.

DO $$
DECLARE cname text;
BEGIN
  SELECT conname INTO cname FROM pg_constraint
   WHERE conrelid = 'allocation_rules'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%basis%';
  EXECUTE format('ALTER TABLE allocation_rules DROP CONSTRAINT %I', cname);
  SELECT conname INTO cname FROM pg_constraint
   WHERE conrelid = 'allocation_rules'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%key_kind%';
  EXECUTE format('ALTER TABLE allocation_rules DROP CONSTRAINT %I', cname);
END
$$;
ALTER TABLE allocation_rules ADD CONSTRAINT allocation_rules_basis_check CHECK (basis IN ('cost', 'carbon', 'both'));
ALTER TABLE allocation_rules ADD CONSTRAINT allocation_rules_key_kind_check
  CHECK (key_kind IN ('area', 'headcount', 'kWh', 'peak_share', 'labor_h', 'machine_h', 'fixed_share', 'made', 'other'));

ALTER TABLE allocation_rule_shares
  ALTER COLUMN to_center_id DROP NOT NULL,
  ADD COLUMN to_item_id integer,
  ADD FOREIGN KEY (to_item_id, org_id) REFERENCES stock_items(item_id, org_id),
  ADD CONSTRAINT allocation_rule_shares_one_target CHECK ((to_center_id IS NULL) <> (to_item_id IS NULL)),
  ADD CONSTRAINT allocation_rule_shares_rule_id_to_item_id_key UNIQUE (rule_id, to_item_id);

COMMENT ON COLUMN allocation_rules.basis IS 'cost, carbon, or both (migrate-251, S12): one rule, the same split for dollars and kg CO2e.';
COMMENT ON COLUMN allocation_rule_shares.to_item_id IS 'A share that reaches a product (S12), instead of a centre.';
