'use client'

// The bank (V2 Phase 10a): the plant's bank
// accounts, each tied to its asset account; statements brought in as the
// bank exports them (OFX, or CSV through a column map), the same file twice
// changing nothing; and each statement line matched to the payment or entry
// it is, until nothing is left unmatched.

import { useEffect, useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { apiRequest } from '@/lib/api-client'
import { booksDate, booksMoney, isZeroText } from '@/lib/books/format'
import { ActionForm, UploadForm, useOptions } from './action-form'
import { BooksFrame } from './books-frame'
import { BooksSection, useBooksCurrency } from './books-shared'
import { BooksTable } from './books-table'
import { useBooksApi } from './use-books-api'

type BankAccount = { bank_account_id: number; account_name: string; currency: string; account_last4: string | null; gl_account_id: number }
type Line = { statement_line_id: number; posted_on: string; amount: string; trn_type: string | null; check_number: string | null; payee: string | null; memo: string | null; allocated: string; unallocated: string }
type Entry = { entry_id: number; posting_date: string; memo: string | null; is_cancelled: boolean; reverses_entry_id: number | null; document_id: number | null; lines: Array<{ account_id: number; debit: string; credit: string }> }
type Payment = { payment_id: number; direction: string; bank_account_id: number; payment_date: string; amount: string; currency: string; reference: string | null }

/** The entries that moved this bank's account the way the line does, nearest its date first. */
function bankEntries(entries: Entry[], bank: BankAccount, line: Line): Array<{ entry_id: number; label: string }> {
  const out = line.amount.startsWith('-')
  const far = (d: string) => Math.abs(Date.parse(d) - Date.parse(line.posted_on))
  return entries
    .filter((e) => !e.is_cancelled && e.reverses_entry_id === null)
    .flatMap((e) => {
      const l = e.lines.find((x) => x.account_id === bank.gl_account_id && !isZeroText(out ? x.credit : x.debit))
      return l ? [{ e, amount: out ? l.credit : l.debit }] : []
    })
    .sort((a, b) => far(a.e.posting_date) - far(b.e.posting_date))
    .slice(0, 50)
    .map(({ e, amount }) => ({ entry_id: e.entry_id, label: `${booksDate(e.posting_date)} ${booksMoney(amount, bank.currency)}${e.memo ? ` · ${e.memo}` : ''}` }))
}

export function BankPage() {
  const home = useBooksCurrency()
  const banks = useBooksApi<{ bank_accounts: BankAccount[] }>('/api/books/bank-accounts')
  const payments = useBooksApi<{ payments: Payment[] }>('/api/books/payments')
  const assetAccounts = useOptions<{ account_id: number; account_number: string; account_name: string; account_type: string }>('/api/books/accounts', 'accounts', (a) => ({
    value: String(a.account_id),
    label: `${a.account_number} ${a.account_name}`,
  }))
  // What a line can be besides a payment: an entry that moved the bank's account (a fee, interest, payroll).
  const entries = useBooksApi<{ entries: Entry[] }>('/api/books/entries')
  const [lines, setLines] = useState<Record<number, Line[]>>({})
  const [matching, setMatching] = useState<{ bank: BankAccount; line: Line } | null>(null)

  const loadLines = async (list: BankAccount[]) => {
    const next: Record<number, Line[]> = {}
    for (const b of list) {
      const res = await apiRequest(`/api/books/bank-accounts/${b.bank_account_id}/lines`)
      next[b.bank_account_id] = res.ok ? ((await res.json()).lines ?? []) : []
    }
    setLines(next)
  }
  useEffect(() => {
    if (banks.data) void loadLines(banks.data.bank_accounts)
  }, [banks.data])

  return (
    <BooksFrame title="Bank" refused={banks.refused} error={banks.error} onRetry={banks.reload} loading={banks.loading && !banks.data}>
      <BooksSection title="Bank accounts">
        <BooksTable
          empty="No bank accounts yet."
          head={['Account', 'Currency', 'Last four']}
          rows={(banks.data?.bank_accounts ?? []).map((b) => [b.account_name, b.currency, b.account_last4 ?? 'not given'])}
        />
        <ActionForm
          title="Add a bank account"
          note="Choose the account in the books that is this bank account (1000 Cash at bank, in the starting list)."
          url="/api/books/bank-accounts"
          submitLabel="Add the account"
          fields={[
            { name: 'account_name', label: 'Name', required: true },
            { name: 'gl_account_id', label: 'Account in the books', kind: 'id', options: assetAccounts.options, required: true, width: 260 },
            { name: 'currency', label: 'Currency', placeholder: home, width: 90 },
          ]}
          onDone={async () => {
            await banks.reload()
            return 'Bank account added.'
          }}
        />
      </BooksSection>

      {(banks.data?.bank_accounts ?? []).map((b) => {
        const mine = lines[b.bank_account_id] ?? []
        return (
          <BooksSection key={b.bank_account_id} title={`${b.account_name}${b.account_last4 ? ` ····${b.account_last4}` : ''} · ${b.currency}`}>
            <BooksTable
              empty="No statement brought in yet."
              label={`${b.account_name} statement lines`}
              head={['Posted', 'Transaction', 'Amount', 'Not matched', '']}
              numeric={[2, 3]}
              rows={mine.map((l) => [
                booksDate(l.posted_on),
                [l.trn_type, l.check_number ? `check ${l.check_number}` : null, l.payee, l.memo].filter(Boolean).join(' · ') || 'not described',
                booksMoney(l.amount, b.currency),
                isZeroText(l.unallocated) ? 'matched' : booksMoney(l.unallocated, b.currency),
                isZeroText(l.unallocated) ? (
                  ''
                ) : (
                  <Button key="m" size="small" onClick={() => setMatching({ bank: b, line: l })}>
                    Match
                  </Button>
                ),
              ])}
            />
            {matching?.bank.bank_account_id === b.bank_account_id && (
              <ActionForm
                key={matching.line.statement_line_id}
                title={`Match ${booksMoney(matching.line.amount, b.currency)} on ${booksDate(matching.line.posted_on)}`}
                note="Choose the payment it is, or the entry (payroll, a bank fee, interest). Part of a line can be matched and the rest later."
                url={`/api/books/bank-lines/${matching.line.statement_line_id}/matches`}
                submitLabel="Match"
                fields={[
                  {
                    name: 'payment_id',
                    label: 'Payment',
                    kind: 'id',
                    width: 320,
                    options: (payments.data?.payments ?? [])
                      .filter((p) => p.bank_account_id === b.bank_account_id)
                      .map((p) => ({ value: String(p.payment_id), label: `${booksDate(p.payment_date)} ${p.direction === 'out' ? 'paid' : 'received'} ${booksMoney(p.amount, p.currency)}${p.reference ? ` · ${p.reference}` : ''}` })),
                  },
                  {
                    name: 'entry_id',
                    label: 'Or the entry it is',
                    kind: 'id',
                    width: 320,
                    options: bankEntries(entries.data?.entries ?? [], b, matching.line).map((e) => ({ value: String(e.entry_id), label: e.label })),
                  },
                  { name: 'amount', label: 'Amount', kind: 'money', required: true, initial: matching.line.unallocated },
                ]}
                onCancel={() => setMatching(null)}
                onDone={async () => {
                  setMatching(null)
                  await loadLines(banks.data?.bank_accounts ?? [])
                  return 'Matched.'
                }}
              />
            )}
            <UploadForm
              title={`Bring in a statement: ${b.account_name}`}
              note="OFX as the bank exports it; or CSV, naming the columns. The same file twice changes nothing."
              url={`/api/books/bank-accounts/${b.bank_account_id}/statements`}
              accept=".ofx,.qfx,.xml,.csv,text/csv,application/x-ofx"
              fields={[
                { name: 'format', label: 'Format', kind: 'select', options: [{ value: 'ofx', label: 'OFX' }, { value: 'csv', label: 'CSV' }], required: true, initial: 'ofx' },
                { name: 'date', label: 'CSV: date column' },
                { name: 'amount', label: 'CSV: amount column' },
                { name: 'debit', label: 'CSV: or money-out column' },
                { name: 'credit', label: 'CSV: and money-in column' },
                { name: 'description', label: 'CSV: description column' },
                {
                  name: 'date_format',
                  label: 'CSV: date format',
                  kind: 'select',
                  options: [
                    { value: 'YYYY-MM-DD', label: 'YYYY-MM-DD' },
                    { value: 'MM/DD/YYYY', label: 'MM/DD/YYYY' },
                    { value: 'DD/MM/YYYY', label: 'DD/MM/YYYY' },
                  ],
                },
              ]}
              parts={(v): Record<string, string> => {
                if (v.format !== 'csv') return { format: 'ofx' }
                const map = Object.fromEntries(
                  ['date', 'amount', 'debit', 'credit', 'description', 'date_format'].filter((k) => (v[k] ?? '').trim()).map((k) => [k, v[k].trim()]),
                )
                return { format: 'csv', csv_map: JSON.stringify(map) }
              }}
              submitLabel="Bring it in"
              onDone={async (a) => {
                await loadLines(banks.data?.bank_accounts ?? [])
                return a.already_imported ? 'That statement is in already: nothing changed.' : `${a.added} line${a.added === 1 ? '' : 's'} brought in${a.skipped ? `; ${a.skipped} already here from an earlier statement` : ''}.`
              }}
            />
          </BooksSection>
        )
      })}
    </BooksFrame>
  )
}
