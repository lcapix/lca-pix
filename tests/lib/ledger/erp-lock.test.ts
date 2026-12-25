/** The books' changes a company makes in its ERP when it keeps its books there (plan 08 P4): locked, and only those. */
import { describe, expect, it } from 'vitest'
import { erpLocked } from '@/lib/ledger/erp-lock'

describe('the ERP lock', () => {
  it('locks hand entries, costs set aside, the chart, tax codes, bank, payments, opening balances and the close', () => {
    for (const p of ['/api/books/entries', '/api/books/entries/12/reverse', '/api/books/accounts', '/api/books/accounts/3', '/api/books/tax-codes',
      '/api/books/bank-accounts', '/api/books/bank-accounts/2/statements', '/api/books/bank-lines/9/matches', '/api/books/payments',
      '/api/books/payments/4/allocations', '/api/books/opening', '/api/books/year-close', '/api/books/year-close/reopen', '/api/books/periods/7?x=1', '/api/books/accruals', '/api/books/accruals/5/take-back']) {
      expect(erpLocked(p), p).toBe(true)
    }
  })
  it('leaves what carries cost and carbon quantities open, and the dry checks', () => {
    for (const p of ['/api/books/bills', '/api/books/utility-bills', '/api/books/stock-moves', '/api/books/assets', '/api/books/jobs', '/api/books/allocation-runs',
      '/api/books/opening/check', '/api/books/opening/read', '/api/books/settings', '/api/books/periods', '/api/books/entriesx']) {
      expect(erpLocked(p), p).toBe(false)
    }
  })
})
