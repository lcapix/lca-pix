'use client'

// The documents inbox (V2 Phase 2h, 11.7): what has come into the books and
// what is still open on it. Kept files first, with the draft each one reads
// as and whether it waits for a person, was approved or was rejected; a held
// draft opens beside its original for review. Then bills with what is owed,
// utility bills with their service period and charges by type, bank lines not
// yet matched to a payment, and payroll journals with whether their hours
// came with them.

import { useEffect, useState } from 'react'
import { Button, CountPill, SavedLine, SectionLabel, Tabs } from '@/components/lcapix/ds'
import { apiRequest } from '@/lib/api-client'
import { FILE_MAX_BYTES, fileTooLarge, sizeWords } from '@/lib/uploads/limits'
import { booksDate, booksMoney, isZeroText } from '@/lib/books/format'
import { BooksFrame } from './books-frame'
import { BooksTable } from './books-table'
import { DraftReview } from './draft-review'
import { useBooksApi } from './use-books-api'

type Bill = { bill_id: number; kind: string; number: string; date: string; due_date: string | null; currency: string; total: string; open: string; vendor_name: string; is_void: boolean }
type UtilityBill = { bill_id: number; bill_number: string; service_start: string | null; service_end: string | null; total: string; currency: string; meter: { service_kind: string; meter_number: string | null }; charges: Array<{ charge_type: string; amount: string; quantity: number | null; unit: string | null }> }
type BankAccount = { bank_account_id: number; account_name: string; currency: string; account_last4: string | null }
type BankLine = { statement_line_id: number; posted_on: string; amount: string; trn_type: string | null; check_number: string | null; payee: string | null; unallocated: string }
type PayrollRun = { payroll_run_id: number; pay_date: string; provider: string | null; hours: number | null; hours_complete: boolean }

type Kept = {
  document_id: number
  file_name: string | null
  recognised: string
  received_at: string
  status: 'kept' | 'held' | 'approved' | 'rejected'
  draft_id: number | null
  becomes: string | null
  checks: number
  lines_held: number
  lines_posted: number
  reject_reason: string | null
}

type Tab = 'inbox' | 'bills' | 'utility' | 'bank' | 'payroll'

const KIND: Record<string, string> = { bill: 'bill', credit_memo: 'credit memo', utility_bill: 'utility bill' }
const RECOGNISED: Record<string, string> = {
  peppol_invoice: 'Peppol invoice',
  peppol_credit_note: 'Peppol credit note',
  ubl_invoice: 'UBL invoice',
  ubl_credit_note: 'UBL credit note',
  factur_x: 'Factur-X invoice',
  green_button: 'Green Button bill',
  ofx: 'bank statement (OFX)',
  pdf_text: 'PDF with text',
  scan: 'scan',
  csv: 'spreadsheet (CSV)',
  xml: 'XML',
  text: 'text',
}

function statusOf(d: Kept): string {
  if (d.status === 'held') return `Waiting for review: ${d.lines_held} line${d.lines_held === 1 ? '' : 's'}${d.checks ? `, ${d.checks} check${d.checks === 1 ? '' : 's'} failed` : ''}`
  if (d.status === 'approved') return `Approved: ${KIND[d.becomes ?? ''] ?? d.becomes} posted, ${d.lines_posted} line${d.lines_posted === 1 ? '' : 's'}`
  if (d.status === 'rejected') return `Rejected: ${d.reject_reason ?? ''}`
  return 'Kept; no reader for this kind yet'
}

export function DocumentsPage() {
  const [tab, setTab] = useState<Tab>('inbox')
  const documents = useBooksApi<{ documents: Kept[] }>('/api/books/documents')
  const [reviewing, setReviewing] = useState<number | null>(null)
  const [decided, setDecided] = useState<string | null>(null)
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

  const [kept, setKept] = useState<string | null>(null)
  const [uploadProblem, setUploadProblem] = useState<string | null>(null)
  async function keepFile(file: File) {
    setKept(null)
    if (file.size > FILE_MAX_BYTES) {
      setUploadProblem(fileTooLarge(file.name, file.size))
      return
    }
    setUploadProblem(null)
    const body = new FormData()
    body.append('file', file)
    const res = await apiRequest('/api/books/documents', { method: 'POST', body })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) {
      setUploadProblem(typeof json.error === 'string' ? json.error : 'The file was not kept.')
      return
    }
    setKept(
      json.duplicate
        ? `${file.name} is already kept.`
        : json.draft
          ? `${file.name} is kept and read as a ${KIND[json.draft.becomes] ?? json.draft.becomes}. Nothing is posted until someone approves it.`
          : `${file.name} is kept. No reader for this kind yet, so there is nothing to review.`,
    )
    await documents.reload()
    setTab('inbox')
    setDecided(null)
    if (json.draft) setReviewing(json.draft.draft_id)
  }
  const openBills = (bills.data?.bills ?? []).filter((b) => !b.is_void && !isZeroText(b.open))
  const unmatched = Object.values(lines).flat().filter((l) => !isZeroText(l.unallocated))
  const waiting = (documents.data?.documents ?? []).filter((d) => d.status === 'held')
  const tabs = [
    { id: 'inbox' as const, label: 'Inbox', badge: waiting.length ? <CountPill n={waiting.length} label={`${waiting.length} waiting for review`} /> : undefined, controls: 'docs-panel' },
    { id: 'bills' as const, label: 'Bills', badge: openBills.length ? <CountPill n={openBills.length} label={`${openBills.length} open`} /> : undefined, controls: 'docs-panel' },
    { id: 'utility' as const, label: 'Utility bills', controls: 'docs-panel' },
    { id: 'bank' as const, label: 'Bank', badge: unmatched.length ? <CountPill n={unmatched.length} label={`${unmatched.length} not matched`} /> : undefined, controls: 'docs-panel' },
    { id: 'payroll' as const, label: 'Payroll', controls: 'docs-panel' },
  ]
  return (
    <BooksFrame title="Documents" refused={bills.refused} error={bills.error} onRetry={bills.reload} loading={bills.loading && !bills.data}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const file = (e.currentTarget.elements.namedItem('original') as HTMLInputElement).files?.[0]
          if (file) void keepFile(file)
        }}
      >
        <SectionLabel>Keep a file</SectionLabel>
        <p style={{ margin: '0 0 8px', maxWidth: 720 }}>
          The original is kept as it arrived. A Peppol, UBL or Factur-X invoice and a Green Button bill are read into a draft that waits in the
          Inbox; nothing is posted until someone approves it. A file over {sizeWords(FILE_MAX_BYTES)} is not sent.
        </p>
        <input name="original" type="file" aria-label="File to keep" onChange={(e) => { const file = e.target.files?.[0]; if (file) void keepFile(file) }} />
        {uploadProblem && <p role="alert">{uploadProblem}</p>}
        {kept && <p>{kept}</p>}
      </form>
      <Tabs tabs={tabs} selected={tab} onSelect={setTab} label="Documents" />
      <div id="docs-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'inbox' && (
          <>
            {decided && <SavedLine>{decided}</SavedLine>}
            <BooksTable
              empty="Nothing kept yet. Keep a file above."
              head={['Received', 'File', 'Read as', 'Status', '']}
              rows={(documents.data?.documents ?? [])
                .slice()
                .reverse()
                .map((d) => [
                  booksDate(d.received_at.slice(0, 10)),
                  d.file_name ?? `document ${d.document_id}`,
                  RECOGNISED[d.recognised] ?? d.recognised,
                  statusOf(d),
                  d.draft_id ? (
                    <Button key="r" size="small" variant={d.status === 'held' ? 'primary' : 'secondary'} onClick={() => { setDecided(null); setReviewing(d.draft_id) }} aria-label={`${d.status === 'held' ? 'Review' : 'Open'} ${d.file_name ?? `document ${d.document_id}`}`}>
                      {d.status === 'held' ? 'Review' : 'Open'}
                    </Button>
                  ) : (
                    ''
                  ),
                ])}
            />
            {reviewing !== null && (
              <DraftReview
                key={reviewing}
                draftId={reviewing}
                onClose={() => setReviewing(null)}
                onDecided={(said) => {
                  setReviewing(null)
                  setDecided(said)
                  void documents.reload()
                  void bills.reload()
                  void utility.reload()
                }}
              />
            )}
          </>
        )}
        {tab === 'bills' && (
          <BooksTable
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
          <BooksTable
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
                <BooksTable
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
          <BooksTable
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
