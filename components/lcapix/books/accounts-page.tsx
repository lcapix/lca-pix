'use client'

// The chart of accounts (V2 Phase 2h): each account with its type, the US GAAP
// reporting line it rolls into, and for a cost of goods account the line of
// IRS Form 1125-A it feeds. Retired accounts stay, marked, with their history.

import { BooksFrame } from './books-frame'
import { elementLabel } from './statements-page'
import { useBooksApi } from './use-books-api'

type Account = { account_id: number; account_number: string; account_name: string; account_type: string; normal_balance: string; gaap_element: string | null; form_1125a_line: number | null; is_active: boolean }

export function AccountsPage() {
  const read = useBooksApi<{ accounts: Account[] }>('/api/books/accounts')
  const list = read.data?.accounts ?? []
  return (
    <BooksFrame
      title="Chart of accounts"
      meta={read.data ? `${list.length} accounts` : undefined}
      refused={read.refused}
      error={read.error}
      onRetry={read.reload}
      loading={read.loading && !read.data}
    >
      {list.length === 0 ? (
        <div className="ds-card ds-card-pad">No accounts yet: set up the books from the overview.</div>
      ) : (
        <div className="ds-table-wrap" style={{ overflowX: 'auto' }}>
          <table className="ds-table">
            <thead>
              <tr>
                <th scope="col">Number</th>
                <th scope="col">Account</th>
                <th scope="col">Type</th>
                <th scope="col">Reports under (US GAAP)</th>
                <th scope="col">Form 1125-A</th>
              </tr>
            </thead>
            <tbody>
              {list.map((a) => (
                <tr key={a.account_id}>
                  <td className="ds-num" style={{ textAlign: 'left' }}>
                    {a.account_number}
                  </td>
                  <td>
                    {a.account_name}
                    {!a.is_active && <span className="ds-flag" style={{ marginLeft: 8 }}>Retired</span>}
                  </td>
                  <td>
                    {a.account_type}
                    {a.normal_balance !== (a.account_type === 'asset' || a.account_type === 'expense' ? 'debit' : 'credit') ? ' (contra)' : ''}
                  </td>
                  <td>{elementLabel(a.gaap_element)}</td>
                  <td>{a.form_1125a_line ? `line ${a.form_1125a_line}` : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </BooksFrame>
  )
}
