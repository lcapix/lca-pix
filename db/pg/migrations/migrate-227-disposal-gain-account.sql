-- migrate-227: a disposal's gain or loss has its own account (pilot fix,
-- 2026-11-03). The asset register posted it to 7100, classed as operating, so
-- the indirect cash-flow method left the gain in operating cash while the
-- proceeds also showed as investing. 7150 is classed gain_or_loss: the
-- indirect method takes it out (ASC 230, as lib/ledger/cash-flow.ts), and it reports on 7100's
-- line. Added to every chart that has the starting chart's 7100 and no 7150.

INSERT INTO gl_accounts (org_id, account_number, account_name, account_type, normal_balance, gaap_element, cost_category, cash_flow_class)
SELECT g.org_id, '7150', 'Gain or loss on disposal of assets', 'expense', 'debit', 'OtherNonoperatingIncomeExpense', 'other', 'gain_or_loss'
  FROM gl_accounts g
 WHERE g.account_number = '7100'
   AND NOT EXISTS (SELECT 1 FROM gl_accounts x WHERE x.org_id = g.org_id AND x.account_number = '7150');
