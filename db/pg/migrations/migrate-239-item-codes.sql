-- ID-4 (stage 1, 2026-12-01): stock_items.sku is the company's own item code (its spreadsheet's part number, or SAP's
-- material number), shown on the product list and sent as the PACT product id. Until now the workspace wrote the model's
-- key there, which for sheet-built items is a slug of the name ("table", "steel-sheet"), not a code anyone uses. Those
-- slugs are cleared once; a code a company gave (SAP's material numbers, a parts list's part numbers) is kept.
-- A slug always has a lower-case letter; the codes kept here have none, and a workspace save writes the real code again.
UPDATE stock_items
   SET sku = NULL
 WHERE item_key IS NOT NULL
   AND sku IS NOT NULL
   AND (sku COLLATE "C") = left(item_key COLLATE "C", 60)
   AND (sku COLLATE "C") ~ '[a-z]';
