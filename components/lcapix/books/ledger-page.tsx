'use client'

// The ledger (V2 Phase 2h): the journal, newest first, each entry with its
// lines (account, cost centre, debit, credit, quantity), and the trial
// balance. A reversed entry and its reversal say so; amounts are the books'
// exact text, never rounded through a float. Phase 10a (interim, redesigned
// under D7): an entry posted by hand, and a posted entry reversed on a date
// (the books never edit one).

import { useState } from 'react'
import { Button, SectionLabel } from '@/components/lcapix/ds'
import { ActionForm, useOptions } from './action-form'
import { booksDate, booksMoney } from '@/lib/books/format'
import { BooksFrame } from './books-frame'
import { useBooksCurrency } from './books-shared'
import { useBooksApi } from './use-books-api'

type Line = { line_id: number; account_number: string; account_name: string; cost_center_code: string; debit: string; credit: string; currency: string; quantity: number | null; unit: string | null; memo: string | null }
type Entry = { entry_id: number; posting_date: string; memo: string | null; is_cancelled: boolean; reverses_entry_id: number | null; lines: Line[] }
type TbRow = { account_number: string; account_name: string; currency: string; debit: string; credit: string; balance: string }

export function LedgerPage() {
  const home = useBooksCurrency()
  const entries = useBooksApi<{ entries: Entry[] }>('/api/books/entries')
  const tb = useBooksApi<{ rows: TbRow[]; nets: Record<string, string> }>('/api/books/trial-balance')
  const list = entries.data?.entries ?? []
  const accounts = useOptions<{ account_id: number; account_number: string; account_name: string }>('/api/books/accounts', 'accounts', (a) => ({
    value: String(a.account_id),
    label: `${a.account_number} ${a.account_name}`,
  }))
  const centres = useOptions<{ cost_center_id: number; code: string; center_name: string }>('/api/books/cost-centers', 'cost_centers', (c) => ({
    value: String(c.cost_center_id),
    label: `${c.code} ${c.center_name}`,
  }))
  const [reversing, setReversing] = useState<Entry | null>(null)
  const reloadAll = () => Promise.all([entries.reload(), tb.reload()])
  return (
    <BooksFrame
      title="Ledger"
      meta={entries.data ? `${list.length} ${list.length === 1 ? 'entry' : 'entries'}` : undefined}
      refused={entries.refused}
      error={entries.error ?? tb.error}
      onRetry={() => void Promise.all([entries.reload(), tb.reload()])}
      loading={entries.loading && !entries.data}
    >
      <section aria-labelledby="journal">
        <SectionLabel as="h2" id="journal">Journal</SectionLabel>
        {reversing && (
          <ActionForm
            title={`Reverse ${reversing.memo ?? `entry ${reversing.entry_id}`}`}
            note="A new entry with every line's debit and credit swapped, on the date you give; the original stays, marked reversed. Entries a bill, a stock move, depreciation or a job posted are answered by their own records instead."
            url={`/api/books/entries/${reversing.entry_id}/reverse`}
            submitLabel="Reverse the entry"
            fields={[
              { name: 'posting_date', label: 'Reverse on', kind: 'date', required: true },
              { name: 'memo', label: 'Memo', width: 260 },
              { name: 'override_reason', label: 'Reason, for a closed month' },
            ]}
            onCancel={() => setReversing(null)}
            onDone={async () => {
              setReversing(null)
              await reloadAll()
              return 'Entry reversed.'
            }}
          />
        )}
        {list.length === 0 ? (
          <div className="ds-card ds-card-pad">No entries yet. Bills, invoices, payments and journals post here.</div>
        ) : (
          <div className="ds-table-wrap" style={{ marginTop: 8, overflowX: 'auto' }}>
            <table className="ds-table">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Entry</th>
                  <th scope="col">Account</th>
                  <th scope="col">Centre</th>
                  <th scope="col" className="ds-num" style={{ textAlign: 'right' }}>Debit</th>
                  <th scope="col" className="ds-num" style={{ textAlign: 'right' }}>Credit</th>
                  <th scope="col" className="ds-num" style={{ textAlign: 'right' }}>Quantity</th>
                </tr>
              </thead>
              <tbody>
                {list.flatMap((e) =>
                  e.lines.map((l, i) => (
                    <tr key={l.line_id}>
                      <td style={{ whiteSpace: 'nowrap' }}>{i === 0 ? booksDate(e.posting_date) : ''}</td>
                      <td>
                        {i === 0 ? (
                          <>
                            {e.memo ?? `Entry ${e.entry_id}`}
                            {e.is_cancelled && <span className="ds-flag" style={{ marginLeft: 8 }}>Reversed</span>}
                            {e.reverses_entry_id !== null && <span className="ds-flag" style={{ marginLeft: 8 }}>Reversal</span>}
                            {!e.is_cancelled && e.reverses_entry_id === null && (
                              <Button size="small" onClick={() => setReversing(e)} aria-label={`Reverse ${e.memo ?? `entry ${e.entry_id}`}`} style={{ marginLeft: 8 }}>
                                Reverse
                              </Button>
                            )}
                          </>
                        ) : (
                          ''
                        )}
                      </td>
                      <td>
                        {l.account_number} {l.account_name}
                      </td>
                      <td>{l.cost_center_code}</td>
                      <td className="ds-num">{l.debit !== '0.00' ? booksMoney(l.debit, l.currency) : ''}</td>
                      <td className="ds-num">{l.credit !== '0.00' ? booksMoney(l.credit, l.currency) : ''}</td>
                      <td className="ds-num" style={{ whiteSpace: 'nowrap' }}>{l.quantity !== null ? `${l.quantity.toLocaleString('en-US')} ${l.unit ?? ''}` : ''}</td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section aria-labelledby="post-entry" style={{ marginTop: 20 }}>
        <SectionLabel as="h2" id="post-entry">Post an entry</SectionLabel>
        <ActionForm
          note="Debits equal credits in each currency, or the books refuse it. A line with no cost centre takes the organisation's default."
          url="/api/books/entries"
          submitLabel="Post the entry"
          fields={[
            { name: 'posting_date', label: 'Date', kind: 'date', required: true },
            { name: 'memo', label: 'Memo', width: 300 },
            { name: 'override_reason', label: 'Reason, for a closed month' },
          ]}
          lines={{
            name: 'lines',
            label: 'Lines',
            min: 2,
            fields: [
              { name: 'account_id', label: 'Account', kind: 'id', options: accounts.options, required: true, width: 240 },
              { name: 'cost_center_id', label: 'Cost centre', kind: 'id', options: centres.options },
              { name: 'debit', label: 'Debit', kind: 'money' },
              { name: 'credit', label: 'Credit', kind: 'money' },
              { name: 'currency', label: 'Currency', width: 80, placeholder: home },
              { name: 'quantity', label: 'Quantity', kind: 'number' },
              { name: 'unit', label: 'Unit', width: 80 },
              { name: 'memo', label: 'Line memo', width: 200 },
            ],
          }}
          onDone={async () => {
            await reloadAll()
            return 'Entry posted.'
          }}
        />
      </section>

      <section aria-labelledby="trial-balance">
        <SectionLabel as="h2" id="trial-balance">Trial balance</SectionLabel>
        {(tb.data?.rows.length ?? 0) === 0 ? (
          <div className="ds-card ds-card-pad">Nothing posted yet.</div>
        ) : (
          <div className="ds-table-wrap" style={{ marginTop: 8, overflowX: 'auto' }}>
            <table className="ds-table">
              <thead>
                <tr>
                  <th scope="col">Account</th>
                  <th scope="col">Currency</th>
                  <th scope="col" className="ds-num" style={{ textAlign: 'right' }}>Debits</th>
                  <th scope="col" className="ds-num" style={{ textAlign: 'right' }}>Credits</th>
                  <th scope="col" className="ds-num" style={{ textAlign: 'right' }}>Balance</th>
                </tr>
              </thead>
              <tbody>
                {tb.data!.rows.map((r) => (
                  <tr key={`${r.account_number}-${r.currency}`}>
                    <td>
                      {r.account_number} {r.account_name}
                    </td>
                    <td>{r.currency}</td>
                    <td className="ds-num">{booksMoney(r.debit, r.currency)}</td>
                    <td className="ds-num">{booksMoney(r.credit, r.currency)}</td>
                    <td className="ds-num">{booksMoney(r.balance, r.currency)}</td>
                  </tr>
                ))}
                {Object.entries(tb.data!.nets).map(([cur, net]) => (
                  <tr key={`net-${cur}`}>
                    <td>
                      <strong>Nets to</strong>
                    </td>
                    <td>{cur}</td>
                    <td />
                    <td />
                    <td className="ds-num">
                      <strong>{booksMoney(net, cur)}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </BooksFrame>
  )
}
