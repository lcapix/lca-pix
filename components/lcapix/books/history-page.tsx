'use client'

// Months and history (V2 Phase 9a; an interim screen, redesigned under D7):
// close and reopen months (reopening takes the owner, or the role named for
// closed months, and a reason), open the next fiscal year, and the books'
// history the database keeps (migrate-217), newest first.

import { useState } from 'react'
import { Button, Callout } from '@/components/lcapix/ds'
import { apiRequest } from '@/lib/api-client'
import { booksDate, booksMoney } from '@/lib/books/format'
import { FIRST_YEAR, LAST_YEAR } from '@/lib/ledger/requests'
import { BooksFrame } from './books-frame'
import { BooksSection, Field, FormRow, words } from './books-shared'
import { BooksTable } from './books-table'
import { useBooksAction } from './use-books-action'
import { useBooksApi } from './use-books-api'

type Period = { period_id: number; starts_on: string; ends_on: string; is_closed: boolean; closed_at: string | null }
type Event = {
  event_id: number
  occurred_at: string
  user_name: string | null
  action: string
  subject_id: number | null
  reason: string | null
  details: Record<string, any>
}

const ACTIONS: Record<string, string> = {
  'entry.posted': 'Postings',
  'entry.reversed': 'Reversals',
  'bill.voided': 'Bills voided',
  'invoice.voided': 'Invoices voided',
  'bank.matched': 'Bank matches',
  'period.closed': 'Months closed',
  'period.reopened': 'Months reopened',
  'year.closed': 'Years closed',
  'year.reopened': 'Years reopened',
  'account.created': 'Accounts added',
  'account.changed': 'Accounts changed',
  'settings.changed': 'Settings changed',
}

const monthName = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const shown = (v: unknown) => (v === null || v === undefined || v === '' ? 'none' : Array.isArray(v) ? v.join(', ') : String(v))
const changes = (changed: Record<string, [unknown, unknown]> | undefined) =>
  Object.entries(changed ?? {})
    .map(([k, [from, to]]) => `${words(k)} from ${shown(from)} to ${shown(to)}`)
    .join('; ')

/** One event in a sentence. */
export function describeEvent(e: Pick<Event, 'action' | 'subject_id' | 'details'>): string {
  const d = e.details
  switch (e.action) {
    case 'entry.posted':
      return `${d.is_opening ? 'Posted the opening' : `Posted entry ${e.subject_id}`}${d.memo ? `, "${d.memo}"` : ''}, dated ${booksDate(d.posting_date)}`
    case 'entry.reversed':
      return `Reversed entry ${d.reverses_entry_id} with entry ${e.subject_id}, dated ${booksDate(d.posting_date)}`
    case 'bill.voided':
    case 'invoice.voided':
      return `Voided ${e.action === 'bill.voided' ? 'bill' : 'invoice'} ${d.number ?? e.subject_id} (${booksMoney(d.total == null ? null : String(d.total), d.currency ?? 'USD')})`
    case 'bank.matched':
      return `Matched a bank line to ${d.payment_id ? `payment ${d.payment_id}` : `entry ${d.entry_id}`} for ${booksMoney(d.amount == null ? null : String(d.amount))}`
    case 'period.closed':
      return `Closed ${monthName(d.starts_on)}`
    case 'period.reopened':
      return `Reopened ${monthName(d.starts_on)}`
    case 'year.closed':
      return `Closed the year ${d.fiscal_year ?? ''}`.trim()
    case 'year.reopened':
      return `Reopened the year ${d.fiscal_year ?? ''}`.trim()
    case 'account.created':
      return `Added account ${d.account_number} ${d.account_name}`
    case 'account.changed':
      return `Changed account ${d.account_number}: ${changes(d.changed)}`
    case 'settings.changed':
      return `Changed settings: ${changes(d.changed)}`
    case 'draft.edited':
      return `Edited the draft of document ${d.document_id}${Array.isArray(d.changed) && d.changed.length ? `: ${d.changed.map((c: string) => c.replace(/_/g, ' ')).join(', ')}` : ''}`
    case 'draft.approved':
      return `Approved the draft of document ${d.document_id}${d.number ? ` as ${d.becomes === 'credit_memo' ? 'credit memo' : d.becomes === 'utility_bill' ? 'utility bill' : 'bill'} ${d.number}` : ''}`
    case 'draft.rejected':
      return `Rejected the draft of document ${d.document_id}`
    default:
      return words(e.action)
  }
}

export function HistoryPage() {
  const periods = useBooksApi<{ periods: Period[] }>('/api/books/periods')
  const [filter, setFilter] = useState('')
  const [older, setOlder] = useState<Event[]>([])
  const history = useBooksApi<{ events: Event[] }>(`/api/books/events?limit=100${filter ? `&action=${filter}` : ''}`)
  const action = useBooksAction()
  const [loadingOlder, setLoadingOlder] = useState(false)
  // The month being closed or reopened: either takes a reason, which the history keeps (T9).
  const [asking, setAsking] = useState<Period | null>(null)
  const [reason, setReason] = useState('')

  const list = periods.data?.periods ?? []
  const years = [...new Set(list.map((p) => p.starts_on.slice(0, 4)))]
  // The books open years from 1990 to 2100 (FIRST_YEAR, LAST_YEAR): a year outside them is not offered, since it
  // could only be refused.
  const later = years.length ? Number(years[years.length - 1]) + 1 : new Date().getUTCFullYear()
  const nextYear = later <= LAST_YEAR ? later : null
  // Older records (a bill from before the books began, the history a forecast backtests on) need the year before.
  const earlierYear = years.length && Number(years[0]) - 1 >= FIRST_YEAR ? Number(years[0]) - 1 : null
  // A year between two open ones that was never opened takes nothing dated in it: it can be opened here (T9).
  const missing = years.length ? Array.from({ length: Number(years.at(-1)) - Number(years[0]) + 1 }, (_, i) => Number(years[0]) + i).filter((y) => !years.includes(String(y))) : []
  const events = [...(history.data?.events ?? []), ...older]

  const reload = async () => {
    setOlder([])
    await Promise.all([periods.reload(), history.reload()])
  }
  const setClosed = async (p: Period, closed: boolean, why?: string) => {
    const r = await action.run(`/api/books/periods/${p.period_id}`, 'PUT', why ? { closed, reason: why } : { closed })
    if (r.ok) {
      setAsking(null)
      setReason('')
      await reload()
    }
  }
  const loadOlder = async () => {
    const last = events[events.length - 1]
    if (!last) return
    setLoadingOlder(true)
    try {
      const res = await apiRequest(`/api/books/events?limit=100&before=${last.event_id}${filter ? `&action=${filter}` : ''}`)
      if (res.ok) {
        const page = (await res.json()).events as Event[]
        setOlder((o) => [...o, ...page])
      }
    } finally {
      setLoadingOlder(false)
    }
  }

  return (
    <BooksFrame
      title="Months and history"
      refused={periods.refused}
      error={periods.error ?? history.error}
      onRetry={() => void reload()}
      loading={periods.loading && !periods.data}
    >
      {action.error && (
        <Callout lead="Not done.">
          {action.error}
        </Callout>
      )}

      <BooksSection
        title="Months"
        end={
          <span style={{ display: 'flex', gap: 8 }}>
            {earlierYear ? (
              <Button size="small" busy={action.busy} onClick={async () => (await action.run('/api/books/periods', 'POST', { year: earlierYear })).ok && reload()}>
                Open {earlierYear}, for older records
              </Button>
            ) : null}
            {missing.map((y) => (
              <Button key={y} size="small" busy={action.busy} onClick={async () => (await action.run('/api/books/periods', 'POST', { year: y })).ok && reload()}>
                Open {y}
              </Button>
            ))}
            {nextYear ? (
              <Button size="small" busy={action.busy} onClick={async () => (await action.run('/api/books/periods', 'POST', { year: nextYear })).ok && reload()}>
                Open {nextYear}
              </Button>
            ) : null}
          </span>
        }
      >
        <p style={{ fontSize: 13, color: 'var(--ds-text-2)', margin: '4px 0 8px' }}>
          A closed month refuses postings. Closing one takes a reason; reopening one takes the owner (or the role the owner named for closed months) and a reason, which the history keeps.
        </p>
        <BooksTable
          empty="No months yet: set up the books first."
          head={['Month', 'Status', 'Last closed', '']}
          rows={list.map((p) => [
            monthName(p.starts_on),
            p.is_closed ? 'Closed' : 'Open',
            p.closed_at ? booksDate(p.closed_at.slice(0, 10)) : '',
            p.is_closed ? (
              <Button key="r" size="small" onClick={() => { setReason(''); setAsking(p) }}>
                Reopen
              </Button>
            ) : (
              <Button key="c" size="small" onClick={() => { setReason(''); setAsking(p) }}>
                Close
              </Button>
            ),
          ])}
        />
        {asking && (
          <FormRow>
            <Field label={`Why ${asking.is_closed ? 'reopen' : 'close'} ${monthName(asking.starts_on)}?`}>
              {(id) => <input id={id} className="ds-input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} style={{ minWidth: 320 }} />}
            </Field>
            <Button variant="primary" busy={action.busy} disabled={!reason.trim()} onClick={() => void setClosed(asking, !asking.is_closed, reason.trim())}>
              {asking.is_closed ? 'Reopen' : 'Close it'}
            </Button>
            <Button onClick={() => setAsking(null)}>Cancel</Button>
          </FormRow>
        )}
      </BooksSection>

      <BooksSection
        title="History"
        end={
          <Field label="Show">
            {(id) => (
              <select
                id={id}
                className="ds-input"
                value={filter}
                onChange={(e) => {
                  setOlder([])
                  setFilter(e.target.value)
                }}
              >
                <option value="">Everything</option>
                {Object.entries(ACTIONS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            )}
          </Field>
        }
      >
        <p style={{ fontSize: 13, color: 'var(--ds-text-2)', margin: '4px 0 8px' }}>
          Written by the database as each change happens. Nothing here can be edited or deleted. Member changes are kept with the organisation&apos;s people.
        </p>
        <BooksTable
          empty="Nothing recorded yet."
          head={['When (UTC)', 'Who', 'What', 'Reason']}
          rows={events.map((e) => [e.occurred_at.replace('T', ' ').replace('Z', ''), e.user_name ?? 'the system', describeEvent(e), e.reason ?? ''])}
        />
        {events.length > 0 && events.length % 100 === 0 && (
          <FormRow>
            <Button size="small" busy={loadingOlder} onClick={() => void loadOlder()}>
              Older
            </Button>
          </FormRow>
        )}
      </BooksSection>
    </BooksFrame>
  )
}
