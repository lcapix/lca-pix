'use client'

// The documents inbox (V2 Phase 2h): what has come into the books and what is
// still open on it. Bills with what is owed, utility bills with their service
// period and charges by type, bank lines not yet matched to a payment, and
// payroll journals with whether their hours came with them.

import { useEffect, useState } from 'react'
import { CountPill, SectionLabel, Tabs } from '@/components/lcapix/ds'
import { apiRequest } from '@/lib/api-client'
import { booksDate, booksMoney, isZeroText } from '@/lib/books/format'
import { BooksFrame } from './books-frame'
import { useBooksApi } from './use-books-api'

type Bill = { bill_id: number; kind: string; number: string; date: string; due_date: string | null; currency: string; total: string; open: string; vendor_name: string; is_void: boolean }
type UtilityBill = { bill_id: number; bill_number: string; service_start: string | null; service_end: string | null; total: string; currency: string; meter: { service_kind: string; meter_number: string | null }; charges: Array<{ charge_type: string; amount: string; quantity: number | null; unit: string | null }> }
type BankAccount = { bank_account_id: number; account_name: string; currency: string; account_last4: string | null }
type BankLine = { statement_line_id: number; posted_on: string; amount: string; trn_type: string | null; check_number: string | null; payee: string | null; unallocated: string }
type PayrollRun = { payroll_run_id: number; pay_date: string; provider: string | null; hours: number | null; hours_complete: boolean }

type Tab = 'bills' | 'utility' | 'bank' | 'payroll'

export function DocumentsPage() {
  const [tab, setTab] = useState<Tab>('bills')
  const bills = useBooksApi<{ bills: Bill[] }>('/api/books/bills')
  const utility = useBooksApi<{ utility_bills: UtilityBill[] }>('/api/books/utility-bills')
  const banks = useBooksApi<{ bank_accounts: BankAccount[] }>('/api/books/bank-accounts')
  const payroll = useBooksApi<{ payroll_runs: PayrollRun[] }>('/api/books/payroll-runs')
  const [lines, setLines] = useState<Record<number, BankLine[]>>({})
  useEffect(() => {
    for (const b of banks.data?.bank_accounts ?? []) {
      void apiRequest(`/api/books/bank-accounts/${b.bank_account_id}/lines`)
        .then((r) => r.json())
        .then((d) => setLines((cur) => ({ ...cur, [b.bank_account_id]: d.lines ?? [] })))
        .catch(() => {})
    }
  }, [banks.data])

  const openBills = (bills.data?.bills ?? []).filter((b) => !b.is_void && !isZeroText(b.open))
  const unmatched = Object.values(lines).flat().filter((l) => !isZeroText(l.unallocated))
  const tabs = [
    { id: 'bills' as const, label: 'Bills', badge: openBills.length ? <CountPill n={openBills.length} label={`${openBills.length} open`} /> : undefined, controls: 'docs-panel' },
    { id: 'utility' as const, label: 'Utility bills', controls: 'docs-panel' },
    { id: 'bank' as const, label: 'Bank', badge: unmatched.length ? <CountPill n={unmatched.length} label={`${unmatched.length} not matched`} /> : undefined, controls: 'docs-panel' },
    { id: 'payroll' as const, label: 'Payroll', controls: 'docs-panel' },
  ]
  return (
    <BooksFrame title="Documents" refused={bills.refused} error={bills.error} onRetry={bills.reload} loading={bills.loading && !bills.data}>
      <Tabs tabs={tabs} selected={tab} onSelect={setTab} label="Documents" />
      <div id="docs-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'bills' && (
          <Table
            empty="No bills yet."
            head={['Date', 'Vendor', 'Number', 'Total', 'Open']}
            rows={(bills.data?.bills ?? []).map((b) => [
              booksDate(b.date),
              b.vendor_name,
              `${b.kind === 'credit_memo' ? 'Credit memo ' : ''}${b.number}${b.is_void ? ' (void)' : ''}`,
              booksMoney(b.total, b.currency),
              booksMoney(b.open, b.currency),
            ])}
            numeric={[3, 4]}
          />
        )}
        {tab === 'utility' && (
          <Table
            empty="No utility bills yet. A Green Button file from the utility, or a bill typed in, lands here."
            head={['Meter', 'Bill', 'Service period', 'Charges', 'Total']}
            rows={(utility.data?.utility_bills ?? []).map((u) => [
              `${u.meter.service_kind}${u.meter.meter_number ? ` ${u.meter.meter_number}` : ''}`,
              u.bill_number,
              u.service_start ? `${booksDate(u.service_start)} to ${booksDate(u.service_end)}` : 'not stated',
              u.charges.map((c) => `${c.charge_type} ${booksMoney(c.amount, u.currency)}${c.quantity !== null ? ` (${c.quantity.toLocaleString('en-US')} ${c.unit ?? ''})` : ''}`).join(' · '),
              booksMoney(u.total, u.currency),
            ])}
            numeric={[4]}
          />
        )}
        {tab === 'bank' &&
          ((banks.data?.bank_accounts ?? []).length === 0 ? (
            <div className="ds-card ds-card-pad">No bank accounts yet.</div>
          ) : (
            (banks.data?.bank_accounts ?? []).map((b) => (
              <section key={b.bank_account_id} style={{ marginTop: 12 }} aria-label={b.account_name}>
                <SectionLabel as="h2">
                  {b.account_name}
                  {b.account_last4 ? ` ····${b.account_last4}` : ''} · {b.currency}
                </SectionLabel>
                <Table
                  empty="No statement imported yet."
                  head={['Posted', 'Transaction', 'Amount', 'Not matched']}
                  rows={(lines[b.bank_account_id] ?? []).map((l) => [
                    booksDate(l.posted_on),
                    [l.trn_type, l.check_number ? `cheque ${l.check_number}` : null, l.payee].filter(Boolean).join(' · ') || '–',
                    booksMoney(l.amount, b.currency),
                    isZeroText(l.unallocated) ? 'matched' : booksMoney(l.unallocated, b.currency),
                  ])}
                  numeric={[2, 3]}
                />
              </section>
            ))
          ))}
        {tab === 'payroll' && (
          <Table
            empty="No payroll journals yet. The journal your payroll provider exports posts here."
            head={['Pay date', 'Provider', 'Hours', 'Hours split']}
            rows={(payroll.data?.payroll_runs ?? []).map((p) => [
              booksDate(p.pay_date),
              p.provider ?? '–',
              p.hours === null ? '–' : p.hours.toLocaleString('en-US'),
              p.hours_complete ? 'complete' : 'missing on production labour',
            ])}
            numeric={[2]}
          />
        )}
      </div>
    </BooksFrame>
  )
}

function Table({ head, rows, numeric = [], empty }: { head: string[]; rows: string[][]; numeric?: number[]; empty: string }) {
  if (!rows.length) return <div className="ds-card ds-card-pad" style={{ marginTop: 8 }}>{empty}</div>
  return (
    <div className="ds-table-wrap" style={{ marginTop: 8, overflowX: 'auto' }}>
      <table className="ds-table">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={h} scope="col" className={numeric.includes(i) ? 'ds-num' : undefined} style={numeric.includes(i) ? { textAlign: 'right' } : undefined}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j} className={numeric.includes(j) ? 'ds-num' : undefined}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
