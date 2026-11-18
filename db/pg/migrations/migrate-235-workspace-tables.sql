-- migrate-235: the redesign's /w area onto V2's tables (plan 08, stage P1; Shreya's decisions of 2026-11-18).
--
-- Until now /w kept each company in one JSON document (migrate-234). From here every part of it lives in V2's typed
-- tables, adding only what V2 has no place for:
--   files and their readings   documents, document_files, document_drafts (one review queue for every kind of file:
--                              becomes 'reading'; the reading itself kept as JSON evidence) and document_draft_answers
--   the Library and products   stock_items (a stable item key; Library items flagged; model items need not have unique
--                              names, only Books' stocked items do), item_prices, item_factors, recipes, operations and
--                              recipe_inputs (stable keys, so a canvas card keeps its place across versions)
--   a product                  products, product_versions (D1: one save per day), product_positions,
--                              product_documents, product_answers
--   a product's open draft     scenarios (one draft scenario per product) with typed scenario_changes (D2: a kind and
--                              typed columns per kind, as V2's own scenario_overrides; the jsonb column goes)
--   company settings           org_settings (forecast years and outlook case; the ITAC plant id, until P2 makes ITAC
--                              one importer into facilities and meters)
--   intake's layout answers    intake_layout_answers
-- A file may be up to 40 MB, as /w took (the DOE ITAC workbook is about 17 MB).

-- ---- Files ---------------------------------------------------------------------------------------------------------
DO $$
DECLARE cname text;
BEGIN
  SELECT conname INTO cname FROM pg_constraint
   WHERE conrelid = 'document_files'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%size_bytes%';
  EXECUTE format('ALTER TABLE document_files DROP CONSTRAINT %I', cname);
END
$$;
ALTER TABLE document_files ADD CONSTRAINT document_files_size_bytes_check CHECK (size_bytes >= 0 AND size_bytes <= 41943040);

-- One review queue for every kind of file (D3). A reading is what intake made of the file, page by page, before anyone
-- decides: evidence, so it stays as JSON; what a confirmed reading says goes into typed tables.
DO $$
DECLARE cname text;
BEGIN
  SELECT conname INTO cname FROM pg_constraint
   WHERE conrelid = 'document_drafts'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%becomes%';
  EXECUTE format('ALTER TABLE document_drafts DROP CONSTRAINT %I', cname);
END
$$;
ALTER TABLE document_drafts
  ADD CONSTRAINT document_drafts_becomes_check CHECK (becomes IN ('bill', 'credit_memo', 'utility_bill', 'manifest', 'payroll_run', 'reading')),
  ADD COLUMN intake_kind character varying(24) COLLATE ci,
  ADD COLUMN reading jsonb CHECK (reading IS NULL OR jsonb_typeof(reading) = 'object'),
  ADD CONSTRAINT document_drafts_reading_kept CHECK ((becomes = 'reading') = (reading IS NOT NULL AND intake_kind IS NOT NULL));

-- A person's answers to a reading's questions, one row per question.
CREATE TABLE document_draft_answers (
  draft_id integer NOT NULL,
  org_id integer NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
  code character varying(60) COLLATE ci NOT NULL CHECK (length(btrim(code)) > 0),
  answer text COLLATE ci NOT NULL CHECK (length(answer) <= 200000),
  answered_by integer REFERENCES account(id) ON DELETE SET NULL,
  answered_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (draft_id, code),
  FOREIGN KEY (draft_id, org_id) REFERENCES document_drafts(draft_id, org_id) ON DELETE CASCADE
);

-- ---- Items: a stable key, Library items, names unique only for Books' stocked items --------------------------------
ALTER TABLE stock_items
  ADD COLUMN item_key character varying(200) COLLATE ci,
  ADD COLUMN library boolean NOT NULL DEFAULT false,
  -- Where a weight was read, kept whole (migrate-233 kept only its label), so a model reads back as it was written.
  ADD COLUMN weight_source_kind source_kind,
  ADD COLUMN weight_source_url character varying(500) COLLATE ci,
  ADD COLUMN weight_source_year smallint CHECK (weight_source_year BETWEEN 1900 AND 2200),
  -- Pieces in a purchase: unknown (a question for a person) or not stated, beside stock_per_purchase's number.
  ADD COLUMN per_purchase_state character varying(7) COLLATE ci CHECK (per_purchase_state IN ('unknown', 'unset')),
  -- A made item: the recipe (by its key) that makes it.
  ADD COLUMN recipe_key character varying(200) COLLATE ci;
-- A factor's source kind and year as this item uses it (an EPD is the company's own record, a database is published).
ALTER TABLE item_factors
  ADD COLUMN source_kind source_kind,
  ADD COLUMN source_year smallint CHECK (source_year BETWEEN 1900 AND 2200);
CREATE UNIQUE INDEX stock_items__key ON stock_items (org_id, item_key) WHERE item_key IS NOT NULL;
ALTER TABLE stock_items DROP CONSTRAINT stock_items_org_id_item_name_key;
CREATE UNIQUE INDEX stock_items__stocked_name ON stock_items (org_id, item_name) WHERE stocked;

-- Stable keys: the model's own ids, so a version, a draft and a canvas position name the same thing across versions.
ALTER TABLE recipes ADD COLUMN recipe_key character varying(200) COLLATE ci;
ALTER TABLE operations ADD COLUMN op_key character varying(200) COLLATE ci;
ALTER TABLE recipe_inputs ADD COLUMN input_key character varying(200) COLLATE ci;
CREATE UNIQUE INDEX operations__key ON operations (recipe_id, op_key) WHERE op_key IS NOT NULL;
CREATE UNIQUE INDEX recipe_inputs__key ON recipe_inputs (recipe_id, input_key) WHERE input_key IS NOT NULL;

-- ---- Products ------------------------------------------------------------------------------------------------------
-- A product is a made item the company models; its items and recipes are its own (keys under the product's key), as
-- /w kept them, while Library items are the company's.
CREATE TABLE products (
  item_id integer PRIMARY KEY,
  org_id integer NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
  product_key character varying(60) COLLATE ci NOT NULL CHECK (length(btrim(product_key)) > 0),
  product_name character varying(200) COLLATE ci NOT NULL CHECK (length(btrim(product_name)) > 0),
  -- Units a year, when known (the site's production level for its one product), and where it was read.
  units_per_year numeric(24,9) CHECK (units_per_year > 0),
  -- Raised on every change to the product or its draft; a change sent with an older revision is refused.
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_by integer REFERENCES account(id) ON DELETE SET NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  FOREIGN KEY (item_id, org_id) REFERENCES stock_items(item_id, org_id) ON DELETE CASCADE,
  UNIQUE (org_id, product_key),
  UNIQUE (item_id, org_id)
);
CREATE TRIGGER products__set_updated_at BEFORE UPDATE ON products FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- A saved version: one per day (D1). A second save on the same day replaces that day's version; the recipes, prices
-- and factors in force on its day are what it was.
CREATE TABLE product_versions (
  version_id integer GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  org_id integer NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
  item_id integer NOT NULL,
  version_no integer NOT NULL CHECK (version_no >= 1),
  saved_on date NOT NULL,
  note character varying(1000) COLLATE ci NOT NULL CHECK (length(btrim(note)) > 0),
  -- How many times this day's version was replaced (D1: each replacement is also an event in books_events).
  replaced integer NOT NULL DEFAULT 0 CHECK (replaced >= 0),
  saved_by integer REFERENCES account(id) ON DELETE SET NULL,
  saved_at timestamp with time zone NOT NULL DEFAULT now(),
  FOREIGN KEY (item_id, org_id) REFERENCES products(item_id, org_id) ON DELETE CASCADE,
  UNIQUE (item_id, version_no),
  UNIQUE (item_id, saved_on)
);

-- Where a canvas card sits, by the node's stable key.
CREATE TABLE product_positions (
  item_id integer NOT NULL,
  org_id integer NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
  node_key character varying(200) COLLATE ci NOT NULL CHECK (length(btrim(node_key)) > 0),
  x integer NOT NULL,
  y integer NOT NULL,
  PRIMARY KEY (item_id, node_key),
  FOREIGN KEY (item_id, org_id) REFERENCES products(item_id, org_id) ON DELETE CASCADE
);

-- The files a product was built from, took a factor from, or (the site's product) its record.
CREATE TABLE product_documents (
  item_id integer NOT NULL,
  org_id integer NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
  document_id integer NOT NULL,
  role character varying(12) COLLATE ci NOT NULL CHECK (role IN ('built_from', 'factor_from')),
  seq smallint NOT NULL DEFAULT 0,
  PRIMARY KEY (item_id, document_id, role),
  FOREIGN KEY (item_id, org_id) REFERENCES products(item_id, org_id) ON DELETE CASCADE,
  FOREIGN KEY (document_id, org_id) REFERENCES documents(document_id, org_id)
);

-- The answers a product was built with (whether quantities count packs, the pages that moved, Odoo's allocation).
CREATE TABLE product_answers (
  item_id integer NOT NULL,
  org_id integer NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
  code character varying(60) COLLATE ci NOT NULL CHECK (length(btrim(code)) > 0),
  answer text COLLATE ci NOT NULL CHECK (length(answer) <= 200000),
  PRIMARY KEY (item_id, code),
  FOREIGN KEY (item_id, org_id) REFERENCES products(item_id, org_id) ON DELETE CASCADE
);

-- ---- A product's open draft: a scenario of typed changes (D2) -------------------------------------------------------
ALTER TABLE scenarios ADD COLUMN item_id integer;
ALTER TABLE scenarios ADD CONSTRAINT scenarios_item_fk FOREIGN KEY (item_id, org_id) REFERENCES products(item_id, org_id) ON DELETE CASCADE;
CREATE UNIQUE INDEX scenarios__product_draft ON scenarios (org_id, item_id) WHERE item_id IS NOT NULL;

-- migrate-233 kept each change as jsonb; V2 keeps its own overrides typed (scenario_overrides), and so do these now.
-- No company has used them (V2 has no outside users; plan 08 rule 2), so the old rows go with the column.
DELETE FROM scenario_changes;
ALTER TABLE scenario_changes
  DROP COLUMN change,
  ADD COLUMN kind character varying(16) COLLATE ci NOT NULL CHECK (kind IN (
    'input.quantity', 'input.move', 'input.add', 'input.remove', 'item.price', 'item.factor',
    'operation.add', 'item.add', 'operation.update', 'operation.remove')),
  -- What the change names, by the model's stable keys (an input, operation, item or recipe), and what it adds.
  ADD COLUMN input_ref character varying(200) COLLATE ci,
  ADD COLUMN operation_ref character varying(200) COLLATE ci,
  ADD COLUMN item_ref character varying(200) COLLATE ci,
  ADD COLUMN recipe_ref character varying(200) COLLATE ci,
  ADD COLUMN new_ref character varying(200) COLLATE ci,
  -- An input's quantity (null: not known), unit, label, kind and how it was placed.
  ADD COLUMN quantity numeric(24,9) CHECK (quantity >= 0),
  ADD COLUMN unit character varying(20) COLLATE ci,
  ADD COLUMN label character varying(200) COLLATE ci,
  ADD COLUMN input_kind character varying(9) COLLATE ci CHECK (input_kind IN ('component', 'driver')),
  ADD COLUMN placed character varying(15) COLLATE ci CHECK (placed IN ('named', 'first-operation')),
  -- A price (USD) or factor (kg CO2e) per unit, its dates and, for a factor, its rule.
  ADD COLUMN value numeric(30,18) CHECK (value >= 0),
  ADD COLUMN per_unit character varying(20) COLLATE ci,
  ADD COLUMN valid_from date,
  ADD COLUMN valid_to date,
  ADD COLUMN rule character varying(8) COLLATE ci CHECK (rule IN ('supplier', 'industry', 'global', 'proxy')),
  -- Where the value came from.
  ADD COLUMN source_label character varying(255) COLLATE ci,
  ADD COLUMN source_kind source_kind,
  ADD COLUMN source_url character varying(500) COLLATE ci,
  ADD COLUMN source_year smallint CHECK (source_year BETWEEN 1900 AND 2200),
  -- An operation's name, sequence, line, work centre and remark; for an update, which of them it changes.
  ADD COLUMN op_name character varying(160) COLLATE ci,
  ADD COLUMN op_seq integer CHECK (op_seq >= 0),
  ADD COLUMN group_label character varying(120) COLLATE ci,
  ADD COLUMN work_centre character varying(160) COLLATE ci,
  ADD COLUMN remark character varying(255) COLLATE ci,
  ADD COLUMN patched character varying(60) COLLATE ci,
  ADD CONSTRAINT scenario_changes_kind_fields CHECK (
    (kind = 'input.quantity' AND input_ref IS NOT NULL)
    OR (kind = 'input.move' AND input_ref IS NOT NULL AND operation_ref IS NOT NULL)
    OR (kind = 'input.add' AND operation_ref IS NOT NULL AND new_ref IS NOT NULL AND item_ref IS NOT NULL AND label IS NOT NULL
        AND input_kind IS NOT NULL AND unit IS NOT NULL AND source_label IS NOT NULL AND source_kind IS NOT NULL)
    OR (kind = 'input.remove' AND input_ref IS NOT NULL)
    OR (kind = 'item.price' AND item_ref IS NOT NULL AND value IS NOT NULL AND per_unit IS NOT NULL AND source_label IS NOT NULL AND source_kind IS NOT NULL)
    OR (kind = 'item.factor' AND item_ref IS NOT NULL AND value IS NOT NULL AND per_unit IS NOT NULL AND rule IS NOT NULL
        AND source_label IS NOT NULL AND source_kind IS NOT NULL)
    OR (kind = 'operation.add' AND recipe_ref IS NOT NULL AND new_ref IS NOT NULL AND op_name IS NOT NULL AND op_seq IS NOT NULL)
    OR (kind = 'item.add' AND item_ref IS NOT NULL)
    OR (kind = 'operation.update' AND operation_ref IS NOT NULL AND patched IS NOT NULL)
    OR (kind = 'operation.remove' AND operation_ref IS NOT NULL)
  ),
  ADD CONSTRAINT scenario_changes_dates CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to >= valid_from);

-- ---- Company settings and intake's layout answers -------------------------------------------------------------------
ALTER TABLE org_settings
  ADD COLUMN forecast_years smallint NOT NULL DEFAULT 5 CHECK (forecast_years BETWEEN 1 AND 30),
  ADD COLUMN outlook_case character varying(9) COLLATE ci NOT NULL DEFAULT 'reference' CHECK (outlook_case IN ('reference', 'low', 'high')),
  ADD COLUMN itac_plant character varying(20) COLLATE ci;

-- What a person answered for a file's layout (the columns confirmed, a pack question), so the same layout is read the
-- same way again; intake's own memory, by layout and question.
CREATE TABLE intake_layout_answers (
  org_id integer NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
  layout character varying(2000) COLLATE ci NOT NULL CHECK (length(btrim(layout)) > 0),
  code character varying(60) COLLATE ci NOT NULL CHECK (length(btrim(code)) > 0),
  answer text COLLATE ci NOT NULL CHECK (length(answer) <= 200000),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, layout, code)
);
CREATE TRIGGER intake_layout_answers__set_updated_at BEFORE UPDATE ON intake_layout_answers FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- D1: a version replaced on its own day is logged in the books' history, so nothing disappears unseen. The list is
-- migrate-228's (the latest before this one, with 'factor.ended') plus the new action.
DO $$
DECLARE cname text;
BEGIN
  SELECT conname INTO cname FROM pg_constraint
   WHERE conrelid = 'books_events'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%entry.posted%';
  EXECUTE format('ALTER TABLE books_events DROP CONSTRAINT %I', cname);
END
$$;
ALTER TABLE books_events ADD CONSTRAINT books_events_action_check CHECK (action IN (
  'entry.posted', 'entry.reversed', 'bill.voided', 'invoice.voided', 'bank.matched',
  'period.closed', 'period.reopened', 'account.created', 'account.changed', 'settings.changed',
  'year.closed', 'year.reopened', 'draft.approved', 'draft.rejected', 'draft.edited', 'factor.ended', 'product.version_replaced'));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['document_draft_answers', 'products', 'product_versions', 'product_positions', 'product_documents',
                           'product_answers', 'intake_layout_answers'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY org_isolation ON %I
      USING (org_id = NULLIF(current_setting('app.org_id', true), '')::integer)
      WITH CHECK (org_id = NULLIF(current_setting('app.org_id', true), '')::integer)$p$, t);
  END LOOP;
END
$$;
