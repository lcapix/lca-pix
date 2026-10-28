-- migrate-219: cost categories on accounts (V2 Phase 10b).
--
-- An income or expense account may say what kind of cost it is, so the
-- coverage panel can tell which costs the books hold. A plant's own accounts
-- stay uncategorised until someone picks one. The transfers 5050 and 5900
-- stay without one: they move cost onto jobs and are not a cost themselves.
-- Existing books are filled in for the starting chart's numbers only.

ALTER TABLE gl_accounts
  ADD COLUMN cost_category character varying(32) COLLATE ci,
  ADD CONSTRAINT gl_accounts__cost_category CHECK (
    cost_category IS NULL
    OR (
      account_type IN ('income', 'expense')
      AND cost_category IN (
        'materials', 'outside_processing', 'freight', 'production_labour', 'indirect_labour',
        'electricity', 'fuels', 'water_and_sewer', 'waste', 'permits_and_lab_tests',
        'maintenance', 'depreciation', 'rent_and_property', 'insurance', 'professional_fees',
        'office_and_other', 'bank_charges', 'bad_debts', 'interest', 'other', 'income_tax'
      )
    )
  );

UPDATE gl_accounts SET cost_category = CASE account_number
  WHEN '5000' THEN 'materials'
  WHEN '5010' THEN 'materials'
  WHEN '5100' THEN 'production_labour'
  WHEN '5200' THEN 'electricity'
  WHEN '5210' THEN 'electricity'
  WHEN '5220' THEN 'electricity'
  WHEN '5300' THEN 'fuels'
  WHEN '5400' THEN 'water_and_sewer'
  WHEN '5500' THEN 'waste'
  WHEN '5600' THEN 'permits_and_lab_tests'
  WHEN '5700' THEN 'maintenance'
  WHEN '5800' THEN 'depreciation'
  WHEN '6000' THEN 'indirect_labour'
  WHEN '6100' THEN 'rent_and_property'
  WHEN '6200' THEN 'insurance'
  WHEN '6300' THEN 'professional_fees'
  WHEN '6400' THEN 'office_and_other'
  WHEN '6500' THEN 'depreciation'
  WHEN '6600' THEN 'bank_charges'
  WHEN '6700' THEN 'bad_debts'
  WHEN '7000' THEN 'interest'
  WHEN '7100' THEN 'other'
  WHEN '8000' THEN 'income_tax'
END
WHERE account_number IN (
  '5000', '5010', '5100', '5200', '5210', '5220', '5300', '5400', '5500', '5600', '5700', '5800',
  '6000', '6100', '6200', '6300', '6400', '6500', '6600', '6700', '7000', '7100', '8000'
);
