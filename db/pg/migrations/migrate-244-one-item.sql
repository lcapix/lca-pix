-- migrate-244: one item per material per company (S6, Stage 3; Shreya approved S4 to S8 on 2026-12-02: "yes to all
-- five storage changes").
--
-- Until now each product kept its own copy of every item it uses (stock_items.item_key '<product>/<item>'), a Library
-- item used by a product included. From here a material the products use is one row, keyed by the model's own id with
-- no product in front ('kronos-2310'), and a Library item is that row: one dated price history and one dated factor
-- history, each value with its source, read by the Library, Stock and every product. Made items and the product's own
-- item stay under the product's key (their recipes are that product's).
--
-- The copies already kept are merged only where their histories agree: the same facts, the same dated prices and the
-- same dated factors, each with its source. A copy that disagrees stays as it is, under its product's key, so no
-- product's cost changes here. A copy with stock moves or a frozen run is left alone too.
--
-- Stock moves are allowed on any plant item (lib/costing/inventory.ts gives a model item the starting chart's inventory
-- and consumption accounts on its first move). Names stay unique only among the books' own stocked items; an item the
-- model keeps is known by its key.

CREATE TEMP TABLE m244_rows ON COMMIT DROP AS
SELECT s.org_id, s.item_id, s.library, s.item_key, s.sku::text AS sku,
       CASE WHEN s.library THEN s.item_key::text ELSE substr(s.item_key::text, strpos(s.item_key COLLATE "C", '/') + 1) END AS local_key,
       -- Everything but the company's own code (sku), which a Library row may lack while every product's copy has it.
       md5(
         ROW(s.item_name, s.category, s.stock_unit, s.purchase_unit, s.stock_per_purchase, s.per_purchase_state, s.owner,
             s.weight_kg, s.weight_source, s.weight_source_kind, s.weight_source_url, s.weight_source_year, s.material, s.recipe_key,
             s.density_kg_per_l, s.density_source, s.density_source_kind, s.density_source_url, s.density_source_year,
             s.rate_card_id, s.kg_co2e_per_unit, s.carbon_source, s.is_active)::text
         || '#' || coalesce((SELECT string_agg(x, ';' ORDER BY x COLLATE "C") FROM (
                     SELECT ROW(p.price, p.currency, p.per_unit, p.valid_from, p.valid_to, p.source, p.source_url, p.source_kind, p.source_year)::text AS x
                       FROM item_prices p WHERE p.org_id = s.org_id AND p.item_id = s.item_id) a), '')
         || '#' || coalesce((SELECT string_agg(x, ';' ORDER BY x COLLATE "C") FROM (
                     SELECT ROW(l.rule, l.source_kind, l.source_year, g.scope, g.scope3_category, g.region_code, g.unit, g.co2_kg, g.ch4_kg, g.n2o_kg,
                                g.co2e_kg, g.valid_from, g.valid_to, g.source, g.source_url, g.basis, g.gwp_set)::text AS x
                       FROM item_factors l JOIN ghg_factors g ON g.factor_id = l.factor_id AND g.org_id = l.org_id
                      WHERE l.org_id = s.org_id AND l.item_id = s.item_id) b), '')
       ) AS core
  FROM stock_items s
 WHERE s.item_key IS NOT NULL
   AND (s.library OR (
         strpos(s.item_key COLLATE "C", '/') > 0 AND s.category IS DISTINCT FROM 'made' AND NOT s.stocked
     AND NOT EXISTS (SELECT 1 FROM products p WHERE p.org_id = s.org_id AND p.item_id = s.item_id)
     AND NOT EXISTS (SELECT 1 FROM recipes r WHERE r.org_id = s.org_id AND r.item_id = s.item_id)
     AND NOT EXISTS (SELECT 1 FROM stock_moves m WHERE m.org_id = s.org_id AND m.item_id = s.item_id)
     AND NOT EXISTS (SELECT 1 FROM product_runs r WHERE r.org_id = s.org_id AND r.item_id = s.item_id)));

-- Where each copy goes: the Library row of its key when their histories agree (a Library row with no code takes the one
-- code every copy has); otherwise, when every copy of a key agrees and no row holds the bare key yet, the first copy
-- (re-keyed below).
CREATE TEMP TABLE m244_target ON COMMIT DROP AS
WITH copies AS (SELECT * FROM m244_rows WHERE NOT library AND strpos(local_key COLLATE "C", '/') = 0 AND length(btrim(local_key)) > 0),
lib AS (SELECT * FROM m244_rows WHERE library),
to_lib AS (
  SELECT c.org_id, c.local_key FROM copies c JOIN lib l ON l.org_id = c.org_id AND l.local_key = c.local_key
   GROUP BY c.org_id, c.local_key
  HAVING bool_and(l.core = c.core) AND count(DISTINCT coalesce(c.sku, '')) = 1 AND bool_and(l.sku IS NULL OR l.sku = c.sku)
),
free AS (
  SELECT c.org_id, c.local_key FROM copies c
   WHERE NOT EXISTS (SELECT 1 FROM stock_items b WHERE b.org_id = c.org_id AND b.item_key = c.local_key)
   GROUP BY c.org_id, c.local_key HAVING count(DISTINCT (c.core, coalesce(c.sku, ''))) = 1
)
SELECT c.org_id, c.item_id, l.item_id AS target, false AS rekey
  FROM copies c JOIN to_lib k ON k.org_id = c.org_id AND k.local_key = c.local_key
  JOIN lib l ON l.org_id = c.org_id AND l.local_key = c.local_key
UNION ALL
SELECT c.org_id, c.item_id, min(c.item_id) OVER (PARTITION BY c.org_id, c.local_key), true
  FROM copies c JOIN free f ON f.org_id = c.org_id AND f.local_key = c.local_key;

-- A Library row with no code takes the code its copies all had.
UPDATE stock_items s SET sku = c.sku
  FROM m244_target t JOIN m244_rows c ON c.org_id = t.org_id AND c.item_id = t.item_id
 WHERE NOT t.rekey AND s.org_id = t.org_id AND s.item_id = t.target AND s.sku IS NULL AND c.sku IS NOT NULL;

-- The inputs that named a copy name the one item.
UPDATE recipe_inputs i SET item_id = t.target
  FROM m244_target t
 WHERE i.org_id = t.org_id AND i.item_id = t.item_id AND t.target <> t.item_id;

-- The merged-away copies go, with their prices and factor links (cascade) and the factor rows that were theirs alone
-- (each copy's factor rows were written for it: activity 'i<item>f<n>').
CREATE TEMP TABLE m244_gone_factors ON COMMIT DROP AS
SELECT l.org_id, l.factor_id FROM item_factors l JOIN m244_target t ON t.org_id = l.org_id AND t.item_id = l.item_id WHERE t.target <> t.item_id;
DELETE FROM stock_items s USING m244_target t WHERE s.org_id = t.org_id AND s.item_id = t.item_id AND t.target <> t.item_id;
DELETE FROM ghg_factors g USING m244_gone_factors f
 WHERE g.org_id = f.org_id AND g.factor_id = f.factor_id
   AND NOT EXISTS (SELECT 1 FROM item_factors l WHERE l.org_id = g.org_id AND l.factor_id = g.factor_id)
   AND NOT EXISTS (SELECT 1 FROM emission_postings p WHERE p.org_id = g.org_id AND p.factor_id = g.factor_id);

-- The first copy of a key no row held is now the item itself: keyed by the model's own id.
UPDATE stock_items s SET item_key = r.local_key
  FROM m244_target t JOIN m244_rows r ON r.org_id = t.org_id AND r.item_id = t.item_id
 WHERE t.rekey AND t.target = t.item_id AND s.org_id = t.org_id AND s.item_id = t.item_id;

-- Stock moves on any plant item: names stay unique among the books' own stocked items; a model item has its key.
DROP INDEX stock_items__stocked_name;
CREATE UNIQUE INDEX stock_items__stocked_name ON stock_items (org_id, item_name) WHERE stocked AND item_key IS NULL;
