-- migrate-221: cash-flow class on accounts (V2 Phase 9c).
-- An account with no class is listed on the statement, not guessed.
-- Starting-chart numbers are filled in. A plant's own accounts stay blank.

ALTER TABLE gl_accounts
  ADD COLUMN cash_flow_class character varying(32) COLLATE ci,
  ADD CONSTRAINT gl_accounts__cash_flow_class CHECK (
    cash_flow_class IS NULL
    OR cash_flow_class IN (
      'cash', 'operating', 'operating_working_capital', 'non_cash_expense', 'gain_or_loss', 'investing', 'financing'
    )
  );

UPDATE gl_accounts SET cash_flow_class = CASE account_number
  WHEN '1000' THEN 'cash'
  WHEN '1100' THEN 'operating_working_capital'
  WHEN '1200' THEN 'operating_working_capital'
  WHEN '1210' THEN 'operating_working_capital'
  WHEN '1220' THEN 'operating_working_capital'
  WHEN '1300' THEN 'operating_working_capital'
  WHEN '1500' THEN 'investing'
  WHEN '1510' THEN 'investing'
  WHEN '2000' THEN 'operating_working_capital'
  WHEN '2100' THEN 'operating_working_capital'
  WHEN '2110' THEN 'operating_working_capital'
  WHEN '2200' THEN 'operating_working_capital'
  WHEN '2300' THEN 'operating_working_capital'
  WHEN '2400' THEN 'financing'
  WHEN '2500' THEN 'financing'
  WHEN '3000' THEN 'financing'
  WHEN '3100' THEN 'financing'
  WHEN '5800' THEN 'non_cash_expense'
  WHEN '6500' THEN 'non_cash_expense'
  ELSE CASE WHEN account_type IN ('income', 'expense') THEN 'operating' END
END;
