-- migrate-247: one row per made sub-assembly per company (S6 for made items, Stage 3; Shreya approved S4 to S8 on
-- 2026-12-02, and S6 is one row per material per company, made items included).
--
-- migrate-244 merged the items the products buy and left each made sub-assembly under its product's key
-- ('<product>/<item>'), with its own copy of the recipe. From here a sub-assembly the products make is one row too, keyed
-- by the model's own id with no product in front ('sg22'), with one recipe history: every product that uses it reads the
-- same recipe, and a change to that recipe names the other products it changes before it saves (lib/workspace).
--
-- The copies already kept are merged only where they agree in everything: the item's facts, prices and factors, and
-- every recipe row with its dates, operations and lines, a line's item compared as the same row (a bought item) or as
-- a made part that agrees in the same way, all the way down. A key whose copies differ, whose recipe uses an item that
-- is still a product's own row, or that is made of a part that stays its product's own, stays as it is, so no
-- product's cost changes here. A copy that is a product itself, is stocked, has stock moves or a frozen run is left
-- alone too.

CREATE TEMP TABLE m247_made ON COMMIT DROP AS
SELECT s.org_id, s.item_id, substr(s.item_key::text, strpos(s.item_key COLLATE "C", '/') + 1) AS local_key,
       md5(
         ROW(s.item_name, s.sku, s.category, s.stock_unit, s.purchase_unit, s.stock_per_purchase, s.per_purchase_state, s.owner,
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
       ) AS core,
       NULL::text AS deep, false AS stays
  FROM stock_items s
 WHERE s.item_key IS NOT NULL AND NOT s.library AND s.category = 'made' AND NOT s.stocked
   AND strpos(s.item_key COLLATE "C", '/') > 0
   AND NOT EXISTS (SELECT 1 FROM products p WHERE p.org_id = s.org_id AND p.item_id = s.item_id)
   AND NOT EXISTS (SELECT 1 FROM stock_moves m WHERE m.org_id = s.org_id AND m.item_id = s.item_id)
   AND NOT EXISTS (SELECT 1 FROM product_runs r WHERE r.org_id = s.org_id AND r.item_id = s.item_id);

-- A key the app could not read as the company's one row (empty, or itself with a "/") stays under its product.
DELETE FROM m247_made WHERE strpos(local_key COLLATE "C", '/') > 0 OR length(btrim(local_key)) = 0;

-- Each copy's whole content, worked out from the bottom up: a part's recipe lines name a made part by that part's own
-- content, and any other item by its row. A copy whose recipe uses a row that is still a product's own gets none.
DO $$
DECLARE n integer;
BEGIN
  LOOP
    UPDATE m247_made m SET deep = md5(m.core || '#' || coalesce((
      SELECT string_agg(x, ';' ORDER BY x COLLATE "C") FROM (
        SELECT ROW(r.version, r.valid_from, r.valid_to, r.base_quantity, r.base_unit, r.source, r.recipe_key,
                   (SELECT string_agg(y, ';' ORDER BY y COLLATE "C") FROM (
                      SELECT ROW(o.seq, o.operation_name, o.work_centre_id, o.group_label, o.outputs, o.remark, o.op_key)::text AS y
                        FROM operations o WHERE o.org_id = r.org_id AND o.recipe_id = r.recipe_id) ops),
                   (SELECT string_agg(z, ';' ORDER BY z COLLATE "C") FROM (
                      SELECT ROW(o.op_key, i.label, i.kind, i.quantity, i.unit, i.placed, i.source, i.source_url, i.source_kind, i.source_year, i.input_key,
                                 coalesce('made ' || c.deep, 'item ' || i.item_id))::text AS z
                        FROM recipe_inputs i
                        LEFT JOIN operations o ON o.org_id = i.org_id AND o.operation_id = i.operation_id
                        LEFT JOIN m247_made c ON c.org_id = i.org_id AND c.item_id = i.item_id
                       WHERE i.org_id = r.org_id AND i.recipe_id = r.recipe_id) ins))::text AS x
          FROM recipes r WHERE r.org_id = m.org_id AND r.item_id = m.item_id) a), ''))
     WHERE m.deep IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM recipes r
           JOIN recipe_inputs i ON i.org_id = r.org_id AND i.recipe_id = r.recipe_id
           JOIN stock_items t ON t.org_id = i.org_id AND t.item_id = i.item_id
           LEFT JOIN m247_made c ON c.org_id = i.org_id AND c.item_id = i.item_id
          WHERE r.org_id = m.org_id AND r.item_id = m.item_id
            AND ((c.item_id IS NOT NULL AND c.deep IS NULL)
              OR (c.item_id IS NULL AND strpos(coalesce(t.item_key, '/') COLLATE "C", '/') > 0)));
    GET DIAGNOSTICS n = ROW_COUNT;
    EXIT WHEN n = 0;
  END LOOP;
END $$;

-- A key stays under its products when any copy has no content worked out, when its copies differ, or when a row
-- already holds the bare key; then, all the way up, a key one of whose copies is made of a part that stays.
UPDATE m247_made m SET stays = true
 WHERE m.deep IS NULL
    OR EXISTS (SELECT 1 FROM stock_items b WHERE b.org_id = m.org_id AND b.item_key = m.local_key)
    OR EXISTS (SELECT 1 FROM m247_made o WHERE o.org_id = m.org_id AND o.local_key = m.local_key AND o.deep IS DISTINCT FROM m.deep);
DO $$
DECLARE n integer;
BEGIN
  LOOP
    UPDATE m247_made m SET stays = true
     WHERE NOT m.stays AND (
           EXISTS (SELECT 1 FROM m247_made o WHERE o.org_id = m.org_id AND o.local_key = m.local_key AND o.stays)
        OR EXISTS (SELECT 1 FROM recipes r
                     JOIN recipe_inputs i ON i.org_id = r.org_id AND i.recipe_id = r.recipe_id
                     JOIN m247_made c ON c.org_id = i.org_id AND c.item_id = i.item_id
                    WHERE r.org_id = m.org_id AND r.item_id = m.item_id AND c.stays));
    GET DIAGNOSTICS n = ROW_COUNT;
    EXIT WHEN n = 0;
  END LOOP;
END $$;

-- Where each copy goes: the first copy of its key.
CREATE TEMP TABLE m247_target ON COMMIT DROP AS
SELECT org_id, item_id, local_key, min(item_id) OVER (PARTITION BY org_id, local_key) AS target FROM m247_made WHERE NOT stays;

-- A made part is never bought or named on an invoice (S8 refuses one) and keeps no names (keepNewNames): if a copy
-- going away had either, stop here rather than lose it.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM bill_lines b JOIN m247_target t ON t.org_id = b.org_id AND t.item_id = b.item_id WHERE t.target <> t.item_id)
  OR EXISTS (SELECT 1 FROM item_identities ii JOIN m247_target t ON t.org_id = ii.org_id AND t.item_id = ii.item_id WHERE t.target <> t.item_id) THEN
    RAISE EXCEPTION 'migrate-247: a made copy to merge has bill lines or names; look before merging';
  END IF;
END $$;

-- The lines that named a copy name the one item.
UPDATE recipe_inputs i SET item_id = t.target
  FROM m247_target t
 WHERE i.org_id = t.org_id AND i.item_id = t.item_id AND t.target <> t.item_id;

-- The merged-away copies go, with their recipes, operations and lines, prices and factor links (cascade), and the
-- factor rows that were theirs alone.
CREATE TEMP TABLE m247_gone_factors ON COMMIT DROP AS
SELECT l.org_id, l.factor_id FROM item_factors l JOIN m247_target t ON t.org_id = l.org_id AND t.item_id = l.item_id WHERE t.target <> t.item_id;
DELETE FROM stock_items s USING m247_target t WHERE s.org_id = t.org_id AND s.item_id = t.item_id AND t.target <> t.item_id;
DELETE FROM ghg_factors g USING m247_gone_factors f
 WHERE g.org_id = f.org_id AND g.factor_id = f.factor_id
   AND NOT EXISTS (SELECT 1 FROM item_factors l WHERE l.org_id = g.org_id AND l.factor_id = g.factor_id)
   AND NOT EXISTS (SELECT 1 FROM emission_postings p WHERE p.org_id = g.org_id AND p.factor_id = g.factor_id);

-- The first copy of each key is now the item itself: keyed by the model's own id.
UPDATE stock_items s SET item_key = t.local_key
  FROM m247_target t
 WHERE t.target = t.item_id AND s.org_id = t.org_id AND s.item_id = t.item_id;
