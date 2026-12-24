'use client'

// Closing a month (T9): a short checklist of what is done and what is not,
// the costs of late bills set aside, then Close with a reason the history
// keeps. A step that is not done only warns: the books refuse nothing here
// but debits that differ from credits. Reopening is on Months and history.

import { useContext, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Button, SavedLine } from '@/components/lcapix/ds'
import { apiRequest } from '@/lib/api-client'
import { booksDate, booksMoney, isZeroText, sumText } from '@/lib/books/format'
import { ActionForm, useOptions } from './action-form'
import { BooksErpContext } from './books-frame'
import { BooksSection, Field, FormRow } from './books-shared'
import { BooksTable } from './books-table'
import { useBooksAction } from './use-books-action'
import { useBooksApi } from './use-books-api'

type Period = { period_id: number; starts_on: string; ends_on: string; is_closed: boolean }
type SetAside = { entry_id: number; turned_back_on: string; vendor_name: string; account: string; amount: string; currency: string; basis: string | null }
type Late = { vendor_id: number; vendor_name: string; last_date: string; last_total: string; currency: string; account_id: number | null }
type Accruals = { set_aside: SetAside[]; maybe_late: Late[] }
type Step = { done: boolean | null; what: React.ReactNode; act?: React.ReactNode }

const monthName = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })

export function MonthClose({ onDone }: { onDone: () => unknown }) {
  const erp = useContext(BooksErpContext)
  const periods = useBooksApi<{ periods: Period[] }>('/api/books/periods')
  const entries = useBooksApi<{ entries: Array<{ posting_date: string; is_opening: boolean }> }>('/api/books/entries')
  const open = useMemo(() => (periods.data?.periods ?? []).filter((p) => !p.is_closed).sort((a, b) => (a.starts_on < b.starts_on ? -1 : 1)), [periods.data])
  // The oldest open month with entries of its own (the opening is not one), so a month is never skipped; else the first open.
  const dates = (entries.data?.entries ?? []).filter((e) => !e.is_opening).map((e) => e.posting_date)
  const next = open.find((p) => dates.some((d) => p.starts_on <= d && d <= p.ends_on))
  const [picked, setPicked] = useState<number | null>(null)
  const month = open.find((p) => p.period_id === picked) ?? next ?? open[0] ?? null
  const [said, setSaid] = useState<string | null>(null)
  if (erp || !periods.data || !entries.data) return null
  return (
    <BooksSection
      title="Close a month"
      end={
        open.length ? (
          <Field label="Month">
            {(id) => (
              <select id={id} className="ds-input" value={month?.period_id ?? ''} onChange={(e) => { setSaid(null); setPicked(Number(e.target.value)) }}>
                {open.map((p) => (
                  <option key={p.period_id} value={p.period_id}>{monthName(p.starts_on)}</option>
                ))}
              </select>
            )}
          </Field>
        ) : undefined
      }
    >
      {said && <SavedLine>{said}</SavedLine>}
      {month ? (
        <Checklist
          key={month.period_id}
          month={month}
          onDone={async () => { await onDone() }}
          onClosed={async () => {
            setSaid(`${monthName(month.starts_on)} is closed. To change something in it, reopen it on Months and history.`)
            setPicked(null)
            await Promise.all([periods.reload(), onDone()])
          }}
        />
      ) : (
        <p>No month is open. Open the next year on Months and history.</p>
      )}
    </BooksSection>
  )
}

function Checklist({ month, onDone, onClosed }: { month: Period; onDone: () => Promise<void>; onClosed: () => Promise<void> }) {
  const end = month.ends_on
  const name = monthName(month.starts_on)
  const tb = useBooksApi<{ nets: Record<string, string> }>(`/api/books/trial-balance?as_of=${end}`)
  const accruals = useBooksApi<Accruals>(`/api/books/accruals?month_end=${end}`)
  const assets = useBooksApi<{ assets: Array<{ status: string; placed_in_service: string; method: string }> }>('/api/books/assets')
  const runs = useBooksApi<{ depreciation: Array<{ period_end: string; total: string }> }>('/api/books/depreciation-runs')
  const banks = useBooksApi<{ bank_accounts: Array<{ bank_account_id: number }> }>('/api/books/bank-accounts')
  const bankLines = useUnmatched(banks.data?.bank_accounts, month)
  const accounts = useOptions<{ account_id: number; account_number: string; account_name: string; account_type: string }>('/api/books/accounts', 'accounts', (a) => ({ value: String(a.account_id), label: `${a.account_number} ${a.account_name}` }))
  const vendors = useOptions<{ id: number; name: string }>('/api/books/vendors', 'vendors', (v) => ({ value: String(v.id), label: v.name }))
  const run = useBooksAction()
  const back = useBooksAction()
  const close = useBooksAction()
  const [reason, setReason] = useState('')
  const [aside, setAside] = useState<Late | 'other' | null>(null)
  const [said, setSaid] = useState<string | null>(null)

  const nets = Object.values(tb.data?.nets ?? {})
  const balanced = tb.data ? nets.every(isZeroText) : null
  const inUse = (assets.data?.assets ?? []).filter((a) => a.status === 'in_service' && a.method !== 'macrs' && a.placed_in_service <= end).length
  const posted = (runs.data?.depreciation ?? []).filter((d) => d.period_end >= month.starts_on && d.period_end <= end)
  const late = accruals.data?.maybe_late.filter((l) => !accruals.data!.set_aside.some((s) => s.vendor_name === l.vendor_name)) ?? []

  const steps: Step[] = [
    { done: balanced, what: balanced === false ? 'Debits and credits differ. The month cannot be closed.' : 'Debits equal credits.' },
    {
      done: bankLines === null ? null : bankLines.unmatched === 0 && bankLines.lines > 0,
      what: bankLines === null ? 'Reading the bank…' : bankLines.lines === 0 ? 'No bank statement for this month is here yet.' : bankLines.unmatched === 0 ? `Every bank line of the month is matched (${bankLines.lines}).` : `${bankLines.unmatched} of ${bankLines.lines} bank lines not matched yet.`,
      act: bankLines && (bankLines.lines === 0 || bankLines.unmatched > 0) ? <Link href="/w/records/bank">Open Bank</Link> : undefined,
    },
    {
      done: assets.data && runs.data ? inUse === 0 || posted.length > 0 : null,
      what: inUse === 0 ? 'No machine or building to depreciate.' : posted.length > 0 ? `Depreciation posted: ${booksMoney(sumText(posted.map((p) => p.total)))}.` : `Depreciation not posted for ${inUse} asset${inUse === 1 ? '' : 's'}.`,
      act:
        inUse > 0 && posted.length === 0 ? (
          <Button
            size="small"
            busy={run.busy}
            onClick={async () => {
              const r = await run.run('/api/books/depreciation-runs', 'POST', { through: end })
              if (r.ok) {
                setSaid('Depreciation posted.')
                await Promise.all([runs.reload(), tb.reload(), onDone()])
              }
            }}
          >
            Post depreciation
          </Button>
        ) : undefined,
    },
    {
      done: accruals.data ? late.length === 0 : null,
      what:
        late.length > 0
          ? `${late.length} bill${late.length === 1 ? '' : 's'} may be late: ${late.map((l) => l.vendor_name).join(', ')} billed the month before and not this one.`
          : 'No bill looks late.',
    },
  ]

  return (
    <>
      <ul aria-label={`Checklist for ${name}`} style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
        {steps.map((s, i) => (
          <li key={i} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <strong style={{ minWidth: 64, color: s.done ? 'var(--ds-green)' : 'var(--ds-text-2)' }}>{s.done === null ? '' : s.done ? 'Done' : 'To do'}</strong>
            <span>{s.what}</span>
            {s.act}
          </li>
        ))}
      </ul>
      {run.error && <p role="alert" style={{ color: 'var(--ds-error)' }}>{run.error}</p>}

      <h3 style={{ margin: '16px 0 4px', fontSize: 15 }}>Costs set aside for late bills (accruals)</h3>
      <p style={{ margin: '0 0 8px', color: 'var(--ds-text-2)', fontSize: 13, maxWidth: 720 }}>
        Puts a cost in {name} before its bill arrives, and takes it off again the next day, so the bill itself leaves only the difference. It never changes a product’s cost or carbon.
      </p>
      {said && <SavedLine>{said}</SavedLine>}
      {back.error && <p role="alert" style={{ color: 'var(--ds-error)' }}>{back.error}</p>}
      {accruals.error && <p role="alert" style={{ color: 'var(--ds-error)' }}>{accruals.error}</p>}
      {(accruals.data?.set_aside.length ?? 0) > 0 && (
        <BooksTable
          label="Set aside"
          empty=""
          head={['Vendor', 'Cost', 'How it was worked out', 'Taken off on', 'Amount', '']}
          numeric={[4]}
          rows={accruals.data!.set_aside.map((s) => [
            s.vendor_name,
            s.account,
            s.basis ?? 'not known',
            booksDate(s.turned_back_on),
            booksMoney(s.amount, s.currency),
            <Button
              key="b"
              size="small"
              busy={back.busy}
              aria-label={`Undo the cost set aside for ${s.vendor_name}`}
              onClick={async () => {
                const r = await back.run(`/api/books/accruals/${s.entry_id}/take-back`, 'POST')
                if (r.ok) {
                  setSaid(`${booksMoney(s.amount, s.currency)} for ${s.vendor_name} is no longer set aside.`)
                  await Promise.all([accruals.reload(), tb.reload(), onDone()])
                }
              }}
            >
              Undo
            </Button>,
          ])}
        />
      )}
      {aside ? (
        <ActionForm
          key={aside === 'other' ? 'other' : aside.vendor_id}
          title={aside === 'other' ? 'Set a cost aside' : `Set a cost aside for ${aside.vendor_name}`}
          note={aside === 'other' ? undefined : `Their last bill, ${booksDate(aside.last_date)}, was ${booksMoney(aside.last_total, aside.currency)}.`}
          url="/api/books/accruals"
          submitLabel="Set it aside"
          fields={[
            { name: 'vendor_id', label: 'Vendor', kind: 'id', options: vendors.options, required: true, initial: aside === 'other' ? '' : String(aside.vendor_id) },
            { name: 'account_id', label: 'Cost it is', kind: 'id', options: accounts.options, required: true, width: 260, initial: aside === 'other' || !aside.account_id ? '' : String(aside.account_id) },
            { name: 'amount', label: 'Amount', kind: 'money', required: true },
            { name: 'basis', label: 'How you worked it out', required: true, width: 300 },
          ]}
          shape={(b) => ({ ...b, month_end: end })}
          onCancel={() => setAside(null)}
          onDone={async (_a, b) => {
            setSaid(`${booksMoney(String(b.amount))} set aside.`)
            setAside(null)
            await Promise.all([accruals.reload(), tb.reload(), onDone()])
          }}
        />
      ) : (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
          {late.map((l) => (
            <Button key={l.vendor_id} size="small" onClick={() => { setSaid(null); setAside(l) }}>Set aside for {l.vendor_name}</Button>
          ))}
          <Button size="small" onClick={() => { setSaid(null); setAside('other') }}>Set aside for another vendor</Button>
        </div>
      )}

      <h3 style={{ margin: '20px 0 4px', fontSize: 15 }}>Close {name}</h3>
      <p style={{ margin: 0, color: 'var(--ds-text-2)', fontSize: 13 }}>A closed month takes no more entries. A step still to do does not stop you; say why in the reason.</p>
      <FormRow>
        <Field label="Reason, kept in the history">{(id) => <input id={id} className="ds-input" maxLength={500} style={{ minWidth: 320 }} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        <Button
          variant="primary"
          busy={close.busy}
          disabled={!reason.trim() || balanced !== true}
          disabledReason={balanced === false ? 'Debits and credits differ' : !reason.trim() ? 'Give a reason first' : undefined}
          onClick={async () => {
            const r = await close.run(`/api/books/periods/${month.period_id}`, 'PUT', { closed: true, reason: reason.trim() })
            if (r.ok) await onClosed()
          }}
        >
          Close {name}
        </Button>
      </FormRow>
      {close.error && <p role="alert" style={{ color: 'var(--ds-error)' }}>{close.error}</p>}
    </>
  )
}

/** The month's bank lines, and how many are not matched, over every bank account; null while they are read. */
function useUnmatched(banks: Array<{ bank_account_id: number }> | undefined, month: Period) {
  const [found, setFound] = useState<{ lines: number; unmatched: number } | null>(null)
  const key = banks?.map((b) => b.bank_account_id).join(',')
  useEffect(() => {
    if (key === undefined) return
    let live = true
    void Promise.all(key.split(',').filter(Boolean).map(async (id) => {
      const res = await apiRequest(`/api/books/bank-accounts/${id}/lines`)
      return res.ok ? (((await res.json()).lines ?? []) as Array<{ posted_on: string; unallocated: string }>) : []
    })).then((all) => {
      if (!live) return
      const mine = all.flat().filter((l) => l.posted_on >= month.starts_on && l.posted_on <= month.ends_on)
      setFound({ lines: mine.length, unmatched: mine.filter((l) => !isZeroText(l.unallocated)).length })
    })
    return () => { live = false }
  }, [key, month.starts_on, month.ends_on])
  return found
}
