'use client'

// Jobs (V2 Phase 3f): each job's cost, revenue and margin, final once it is
// closed; the identity the costing stands on for the latest allocation run
// (ledger = job costs + unused capacity + overhead, to the cent); margins by
// customer. An open job closes on a date.

import { useState } from 'react'
import { Button, Callout, ConfirmDialog, SavedLine } from '@/components/lcapix/ds'
import { booksDate, booksMoney, booksNumber, isZeroText } from '@/lib/books/format'
import { BooksFrame } from './books-frame'
import { BooksSection } from './books-shared'
import { BooksTable } from './books-table'
import { useBooksAction } from './use-books-action'
import { useBooksApi } from './use-books-api'

type Totals = { currency: string; cost: string; revenue: string; margin: string; kg_co2e: string; work_in_process: string }
type Job = {
  job_id: number
  job_number: string
  description: string | null
  quantity: string | null
  unit: string | null
  status: string
  opened_on: string
  closed_on: string | null
  totals: Totals[]
  hours: { charged: string }
  carbon_uncounted: boolean
  margin_final: boolean
}
type Margin = {
  customer_id: number | null
  customer_name: string
  jobs: number
  open_jobs: number
  by_currency: Array<{ currency: string; revenue: string; cost: string; margin: string; revenue_on_no_job: string }>
}
type Recon = {
  run_id: number
  period_from: string
  period_to: string
  by_currency: Array<{ currency: string; ledger: string; jobs: string; unused_capacity: string; overhead: string; difference: string }>
}

export function JobsPage() {
  const jobs = useBooksApi<{ jobs: Job[] }>('/api/books/jobs')
  const margins = useBooksApi<{ customers: Margin[] }>('/api/books/margins')
  const runs = useBooksApi<{ runs: Array<{ run_id: number; basis: string }> }>('/api/books/allocation-runs')
  const latestCost = runs.data?.runs.find((r) => r.basis === 'cost')
  const recon = useBooksApi<Recon>(latestCost ? `/api/books/cost-reconciliation?run_id=${latestCost.run_id}` : null)
  const [closing, setClosing] = useState<Job | null>(null)
  const [date, setDate] = useState('')
  const action = useBooksAction()
  const [done, setDone] = useState<string | null>(null)

  const close = async () => {
    if (!closing || !date) return
    const r = await action.run(`/api/books/jobs/${closing.job_id}/close`, 'POST', { date })
    if (r.ok) {
      setDone(`${closing.job_number} closed on ${booksDate(date)}; its margin is final.`)
      setClosing(null)
      await Promise.all([jobs.reload(), margins.reload(), recon.reload()])
    }
  }

  return (
    <BooksFrame title="Jobs" refused={jobs.refused} error={jobs.error} onRetry={jobs.reload} loading={jobs.loading && !jobs.data}>
      {recon.data &&
        recon.data.by_currency.map((r) =>
          isZeroText(r.difference) ? (
            <Callout key={r.currency} tone="info" lead="The costing holds.">
              {booksDate(recon.data!.period_from)} to {booksDate(recon.data!.period_to)}: the ledger&apos;s {booksMoney(r.ledger, r.currency)} = jobs{' '}
              {booksMoney(r.jobs, r.currency)} + unused capacity {booksMoney(r.unused_capacity, r.currency)} + overhead {booksMoney(r.overhead, r.currency)}.
            </Callout>
          ) : (
            <Callout key={r.currency} lead="The costing does not reach the ledger.">
              {booksMoney(r.difference, r.currency)} of the ledger&apos;s {booksMoney(r.ledger, r.currency)} is in no job, no unused capacity and no overhead. Something
              posted after the allocation ran: run the period again on Rates and allocation.
            </Callout>
          ),
        )}
      {done && <SavedLine>{done}</SavedLine>}

      <BooksSection title="Jobs">
        <BooksTable
          empty="No jobs yet. A job carries the hours, material and revenue of an order."
          head={['Job', 'Opened', 'Status', 'Quantity', 'Hours', 'Cost', 'Revenue', 'Margin', 'In process', 'Carbon', '']}
          numeric={[3, 4, 5, 6, 7, 8]}
          rows={(jobs.data?.jobs ?? []).flatMap((j) =>
            (j.totals.length ? j.totals : [null]).map((t, i) => [
              i === 0 ? (
                <div key="j" style={{ minWidth: 180 }}>
                  {j.job_number}
                  {j.description && <div style={{ color: 'var(--ds-text-2)', fontSize: 12, marginTop: 2 }}>{j.description}</div>}
                </div>
              ) : (
                ''
              ),
              i === 0 ? booksDate(j.opened_on) : '',
              i === 0 ? (j.status === 'closed' ? `closed ${booksDate(j.closed_on)}` : j.status) : '',
              i === 0 && j.quantity ? `${booksNumber(j.quantity, 0)} ${j.unit ?? ''}` : '',
              i === 0 ? booksNumber(j.hours.charged, 1) : '',
              t ? booksMoney(t.cost, t.currency) : '–',
              t ? booksMoney(t.revenue, t.currency) : '–',
              t ? `${booksMoney(t.margin, t.currency)}${j.margin_final ? '' : ' so far'}` : '–',
              t ? booksMoney(t.work_in_process, t.currency) : '–',
              j.carbon_uncounted ? 'partly uncounted' : t ? `${booksNumber(t.kg_co2e, 1)} kg CO2e` : '–',
              i === 0 && j.status !== 'closed' ? (
                <Button
                  key="c"
                  size="small"
                  onClick={() => {
                    action.clearError()
                    setDate('')
                    setClosing(j)
                  }}
                >
                  Close
                </Button>
              ) : (
                ''
              ),
            ]),
          )}
        />
      </BooksSection>

      <BooksSection title="Margins by customer">
        <BooksTable
          empty="No margins yet: they come from jobs with revenue on them."
          head={['Customer', 'Jobs', 'Open', 'Revenue', 'Cost', 'Margin', 'Revenue on no job']}
          numeric={[1, 2, 3, 4, 5, 6]}
          rows={(margins.data?.customers ?? []).flatMap((c) =>
            c.by_currency.map((m) => [
              c.customer_name,
              c.jobs,
              c.open_jobs,
              booksMoney(m.revenue, m.currency),
              booksMoney(m.cost, m.currency),
              booksMoney(m.margin, m.currency),
              booksMoney(m.revenue_on_no_job, m.currency),
            ]),
          )}
        />
      </BooksSection>

      <ConfirmDialog
        open={!!closing}
        title={closing ? `Close ${closing.job_number}` : 'Close the job'}
        consequence={action.error ?? 'Its work in process moves to jobs delivered and its margin becomes final. It is refused while hours on the job are not charged. A closed job can be reopened.'}
        confirmLabel="Close the job"
        danger={false}
        role="dialog"
        busy={action.busy}
        onConfirm={close}
        onCancel={() => setClosing(null)}
      >
        <label className="ds-label" htmlFor="job-close-date" style={{ marginBottom: 0 }}>
          Closed on
        </label>
        <input id="job-close-date" type="date" className="ds-input" value={date} onChange={(e) => setDate(e.target.value)} />
      </ConfirmDialog>
    </BooksFrame>
  )
}
