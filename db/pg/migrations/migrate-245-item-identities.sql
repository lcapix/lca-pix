-- migrate-245: the names an item goes by (S7) and the item a purchase line names (S8) (Stage 3; Shreya approved S4 to
-- S8 on 2026-12-02: "yes to all five storage changes").
--
-- An item is known by several names: its Library name, the name on a formula or parts list, the company's own item
-- number (an SAP number, say), a supplier's code for it, the text on an invoice line. Each is kept as a row with the
-- document and the place in it (its row or line) it came from, and how it was matched to its item: it is the item's
-- own name ('own'), a rule matched it ('rule': the same company item number, the same supplier code, or the same name
-- once case and spaces are normalised), or a person confirmed it ('person', with who and when). A name no rule could
-- match has no item: it "needs you" until a person says which item it is. The candidates offered are worked out when
-- the screen asks, not stored.
--
-- A purchase line names its item (bill_lines.item_id, may be empty): the emission run counts it at the item's factor,
-- else from its spend by account (LNK-4).

CREATE TABLE item_identities (
  identity_id serial PRIMARY KEY,
  org_id integer NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
  -- Empty: no item yet, the name needs a person. An item that goes leaves its names needing one again.
  item_id integer,
  kind character varying(16) COLLATE ci NOT NULL CHECK (kind IN ('formula_name', 'invoice_text', 'sap_number', 'supplier_code', 'library_name')),
  name character varying(255) COLLATE ci NOT NULL CHECK (btrim(name) <> ''),
  -- The rule's "same name": lower case, spaces trimmed and runs of spaces made one.
  name_norm character varying(255) COLLATE ci GENERATED ALWAYS AS (lower(regexp_replace(btrim(name COLLATE "C"), '\s+', ' ', 'g'))) STORED,
  -- Whose code a supplier code is (and who sent the invoice an invoice text came on).
  vendor_id integer,
  document_id integer,
  -- Where in the document, as the document names it: "row 5", "A_BillOfMaterialItem[5]", "line 1".
  found_at character varying(255) COLLATE ci,
  matched_by character varying(6) COLLATE ci CHECK (matched_by IN ('own', 'rule', 'person')),
  rule character varying(13) COLLATE ci CHECK (rule IN ('sap_number', 'supplier_code', 'name')),
  confirmed_by integer,
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (identity_id, org_id),
  CHECK ((matched_by = 'rule') = (rule IS NOT NULL)),
  CHECK (matched_by IS DISTINCT FROM 'person' OR (confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL)),
  CHECK (kind <> 'supplier_code' OR vendor_id IS NOT NULL),
  FOREIGN KEY (item_id, org_id) REFERENCES stock_items(item_id, org_id) ON DELETE SET NULL (item_id),
  FOREIGN KEY (vendor_id, org_id) REFERENCES vendors(vendor_id, org_id),
  FOREIGN KEY (document_id, org_id) REFERENCES documents(document_id, org_id)
);
-- One row per name, kind, supplier and item; one "needs you" row per name, kind and supplier.
CREATE UNIQUE INDEX item_identities__one ON item_identities (org_id, kind, coalesce(vendor_id, 0), name_norm, coalesce(item_id, 0));
CREATE INDEX item_identities__by_name ON item_identities (org_id, name_norm);
CREATE INDEX item_identities__by_item ON item_identities (org_id, item_id);

ALTER TABLE item_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE item_identities FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON item_identities
  USING (org_id = NULLIF(current_setting('app.org_id', true), '')::integer)
  WITH CHECK (org_id = NULLIF(current_setting('app.org_id', true), '')::integer);

-- S8: the item a purchase line names (empty until a rule or a person says).
ALTER TABLE bill_lines ADD COLUMN item_id integer;
ALTER TABLE bill_lines ADD FOREIGN KEY (item_id, org_id) REFERENCES stock_items(item_id, org_id) ON DELETE SET NULL (item_id);
CREATE INDEX bill_lines__by_item ON bill_lines (org_id, item_id) WHERE item_id IS NOT NULL;

-- The names the items already go by. A Library item: its Library name. An item a product's recipe names (not a made
-- item, not work-centre time): its name on that recipe, and the company's own item number when it has one, each with
-- the product's file the recipe line came from and the line's own place in it.
INSERT INTO item_identities (org_id, item_id, kind, name, matched_by)
SELECT s.org_id, s.item_id, 'library_name', left(btrim(s.item_name), 255), 'own'
  FROM stock_items s WHERE s.library AND btrim(s.item_name) <> ''
ON CONFLICT DO NOTHING;

CREATE TEMP TABLE m245_first_use ON COMMIT DROP AS
SELECT DISTINCT ON (ri.org_id, ri.item_id) ri.org_id, ri.item_id, left(ri.source, 255) AS found_at, d.document_id
  FROM recipe_inputs ri
  JOIN recipes r ON r.recipe_id = ri.recipe_id AND r.org_id = ri.org_id
  JOIN stock_items m ON m.item_id = r.item_id AND m.org_id = r.org_id
  LEFT JOIN products p ON p.org_id = m.org_id AND (m.item_key = p.product_key OR left(m.item_key COLLATE "C", length(p.product_key) + 1) = (p.product_key || '/') COLLATE "C")
  LEFT JOIN product_documents pd ON pd.org_id = p.org_id AND pd.item_id = p.item_id
  LEFT JOIN documents d ON d.document_id = pd.document_id AND d.org_id = pd.org_id AND ri.source IS NOT NULL
   AND strpos(ri.source COLLATE "C", d.file_name COLLATE "C") > 0
 ORDER BY ri.org_id, ri.item_id, (d.document_id IS NULL), ri.recipe_id, ri.input_id;

INSERT INTO item_identities (org_id, item_id, kind, name, document_id, found_at, matched_by)
SELECT s.org_id, s.item_id, k.kind, left(btrim(k.name), 255), f.document_id, f.found_at, 'own'
  FROM stock_items s
  JOIN m245_first_use f ON f.org_id = s.org_id AND f.item_id = s.item_id
  CROSS JOIN LATERAL (VALUES ('formula_name', s.item_name), ('sap_number', s.sku)) k(kind, name)
 WHERE s.category IS DISTINCT FROM 'made' AND s.category IS DISTINCT FROM 'labour'
   AND k.name IS NOT NULL AND btrim(k.name) <> ''
ON CONFLICT DO NOTHING;
