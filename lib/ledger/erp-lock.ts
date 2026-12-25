/**
 * The books' hand-entry changes a company makes in its ERP when it keeps its books there (plan 08 P4, migrate-238):
 * entries and their reversal, costs set aside at month end, the chart, tax codes, bank, payments, opening balances and the period close. Bills,
 * utility bills, stock, assets, jobs and costing still post: they carry the quantities cost and carbon are made from.
 * One rule for the routes (lib/ledger/http.ts refuses) and the screens (V2's action forms say where it is done).
 */
export const ERP_LOCKED: readonly RegExp[] = [
  /^\/api\/books\/accounts(\/|$)/, /^\/api\/books\/entries(\/|$)/, /^\/api\/books\/tax-codes(\/|$)/,
  /^\/api\/books\/bank-accounts(\/|$)/, /^\/api\/books\/bank-lines\//, /^\/api\/books\/payments(\/|$)/,
  /^\/api\/books\/opening$/, /^\/api\/books\/year-close(\/|$)/, /^\/api\/books\/periods\//,
  /^\/api\/books\/accruals(\/|$)/,
]
export const erpLocked = (url: string): boolean => ERP_LOCKED.some((r) => r.test(url.split('?')[0]))
