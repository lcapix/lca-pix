'use client'

// Jobs (V2 Phase 3f): each job's cost, revenue and margin, final once it is
// closed; the identity the costing stands on for the latest allocation run
// (ledger = job costs + unused capacity + overhead, to the cent); margins by
// customer. An open job closes on a date. Phase 10a (interim, redesigned
// under D7): a job opened; hours recorded on it; an allocation run's activity
// rates charged to the hours; a closed job reopened.

import { useMemo, useState } from 'react'
import { Button, Callout, ConfirmDialog, SavedLine } from '@/components/lcapix/ds'
import { booksDate, booksMoney, booksNumber, isZeroText } from '@/lib/books/format'
import { ActionForm, useOptions } from './action-form'
import { BooksFrame } from './books-frame'
import { BooksSection } from './books-shared'
import { BooksTable } from './books-table'
import { CoveragePanel, marginHeading, type CoverageRow } from './coverage-panel'
import { useBooksAction } from './use-books-action'
import { useBooksApi } from './use-books-api'

type Totals = { currency: string; cost: string; revenue: string; margin: string; kg_co2e: string; work_in_process: string; margin_basis?: string }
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
  by_currency: Array<{ currency: string; revenue: string; cost: string; margin: string; revenue_on_no_job: string; margin_basis?: string }>
}
type Recon = {
  run_id: number
  period_from: string
  period_to: string
  by_currency: Array<{ currency: string; ledger: string; jobs: string; unused_capacity: string; overhead: string; difference: string }>
}

export function JobsPage() {
  const jobs = useBooksApi<{ jobs: Job[] }>('/api/books/jobs')
  const year = useMemo(() => {
    const years = (jobs.data?.jobs ?? []).map((j) => Number(j.opened_on.slice(0, 4))).filter((n) => Number.isFinite(n))
    return years.length ? String(Math.max(...years)) : null
  }, [jobs.data])
  const held = useBooksApi<{ coverage: CoverageRow[] }>(year ? `/api/books/reports/profit-and-loss?from=${year}-01-01&to=${year}-12-31` : null)
  const jobBases = [...new Set((jobs.data?.jobs ?? []).flatMap((j) => j.totals.map((t) => t.margin_basis)).filter(Boolean) as string[])]
  const jobMarginHead = jobBases.length === 1 ? marginHeading(jobBases[0]) : 'Margin'
  const margins = useBooksApi<{ customers: Margin[] }>('/api/books/margins')
  const customerBases = [...new Set((margins.data?.customers ?? []).flatMap((c) => c.by_currency.map((m) => m.margin_basis)).filter(Boolean) as string[])]
  const customerMarginHead = customerBases.length === 1 ? marginHeading(customerBases[0]) : 'Margin'
  const runs = useBooksApi<{ runs: Array<{ run_id: number; basis: string }> }>('/api/books/allocation-runs')
  const latestCost = runs.data?.runs.find((r) => r.basis === 'cost')
  const recon = useBooksApi<Recon>(latestCost ? `/api/books/cost-reconciliation?run_id=${latestCost.run_id}` : null)
  const [closing, setClosing] = useState<Job | null>(null)
  const [reopening, setReopening] = useState<Job | null>(null)
  const centreOpts = useOptions<{ cost_center_id: number; code: string; center_name: string }>('/api/books/cost-centers', 'cost_centers', (c) => ({
    value: String(c.cost_center_id),
    label: `${c.code} ${c.center_name}`,
  }))
  const customerOpts = useOptions<{ id: number; name: string }>('/api/books/customers', 'customers', (c) => ({ value: String(c.id), label: c.name }))
  const facilityOpts = useOptions<{ facility_id: number; facility_name: string }>('/api/books/facilities', 'facilities', (f) => ({ value: String(f.facility_id), label: f.facility_name }))
  const openJobOpts = (jobs.data?.jobs ?? []).filter((j) => j.status !== 'closed').map((j) => ({ value: String(j.job_id), label: j.job_number }))
  const runOpts = (runs.data?.runs ?? []).map((r) => ({ value: String(r.run_id), label: `run ${r.run_id} (${r.basis})` }))
  const reloadJobs = () => Promise.all([jobs.reload(), margins.reload(), recon.reload()])
  const [date, setDate] = useState('')
  // Close pressed with no "Closed on": say so beside the field (the gate found it did nothing a person could see).
  const [askDate, setAskDate] = useState(false)
  const action = useBooksAction()
  const [done, setDone] = useState<string | null>(null)

  const close = async () => {
    if (!closing) return
    if (!date) return setAskDate(true)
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
        {(held.data?.coverage ?? []).map((row) => (
          <CoveragePanel key={row.currency} row={row} />
        ))}
        <BooksTable
          empty="No jobs yet. A job carries the hours, material and revenue of an order."
          head={['Job', 'Opened', 'Status', 'Quantity', 'Hours', 'Cost', 'Revenue', jobMarginHead, 'In process', 'Carbon', '']}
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
                    setAskDate(false)
                    setClosing(j)
                  }}
                >
                  Close
                </Button>
              ) : i === 0 && j.status === 'closed' ? (
                <Button key="r" size="small" onClick={() => setReopening(j)} aria-label={`Reopen ${j.job_number}`}>
                  Reopen
                </Button>
              ) : (
                ''
              ),
            ]),
          )}
        />
      </BooksSection>

      {reopening && (
        <ActionForm
          title={`Reopen ${reopening.job_number}`}
          note="Its close is reversed on the date you give; the job takes hours and material again."
          url={`/api/books/jobs/${reopening.job_id}/reopen`}
          submitLabel="Reopen the job"
          fields={[
            { name: 'date', label: 'Reopen on', kind: 'date', required: true },
            { name: 'override_reason', label: 'Reason, for a closed month' },
          ]}
          onCancel={() => setReopening(null)}
          onDone={async () => {
            setReopening(null)
            await reloadJobs()
            return `${reopening.job_number} reopened.`
          }}
        />
      )}

      <BooksSection title="Open a job">
        <ActionForm
          note="An order's job carries its hours, material and revenue. A quantity (with its unit) gives cost and carbon per unit."
          url="/api/books/jobs"
          submitLabel="Open the job"
          fields={[
            { name: 'job_number', label: 'Job number', required: true },
            { name: 'opened_on', label: 'Opened on', kind: 'date', required: true },
            { name: 'customer_id', label: 'Customer', kind: 'id', options: customerOpts.options },
            { name: 'facility_id', label: 'Facility', kind: 'id', options: facilityOpts.options },
            { name: 'description', label: 'Description', width: 260 },
            { name: 'quantity', label: 'Quantity', kind: 'number' },
            { name: 'unit', label: 'Unit', width: 90 },
          ]}
          onDone={async () => {
            await reloadJobs()
            return 'Job opened.'
          }}
        />
      </BooksSection>

      <BooksSection title="Hours and charges">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 12 }}>
          <ActionForm
            title="Record hours on a job"
            note="Each centre's hours (or machine hours) on the job, with where they come from: a job ticket, a timesheet."
            url="/api/books/job-hours"
            submitLabel="Record the hours"
            fields={[
              { name: 'job_id', label: 'Job', kind: 'id', options: openJobOpts, required: true },
              { name: 'cost_center_id', label: 'Centre', kind: 'id', options: centreOpts.options, required: true },
              { name: 'work_date', label: 'Worked on', kind: 'date', required: true },
              { name: 'quantity', label: 'Hours', kind: 'number', required: true },
              { name: 'driver', label: 'Driver', width: 90, placeholder: 'h' },
              { name: 'is_rework', label: 'Rework', kind: 'checkbox' },
              { name: 'source', label: 'Source', required: true, width: 240 },
            ]}
            onDone={async () => {
              await reloadJobs()
              return 'Hours recorded.'
            }}
          />
          <ActionForm
            title="Charge a run's rates to jobs"
            note="The allocation run's activity rates times the hours not yet charged in its period, posted to each job's work in process."
            url="/api/books/job-charges"
            submitLabel="Charge the jobs"
            fields={[
              { name: 'run_id', label: 'Allocation run', kind: 'id', options: runOpts, required: true },
              { name: 'override_reason', label: 'Reason, for a closed month' },
            ]}
            onDone={async () => {
              await reloadJobs()
              return 'Hours charged.'
            }}
          />
        </div>
      </BooksSection>

      <BooksSection title="Margins by customer">
        <BooksTable
          empty="No margins yet: they come from jobs with revenue on them."
          head={['Customer', 'Jobs', 'Open', 'Revenue', 'Cost', customerMarginHead, 'Revenue on no job']}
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
        <input id="job-close-date" type="date" className="ds-input" value={date} onChange={(e) => { setDate(e.target.value); setAskDate(false) }} />
        {askDate && !date && (
          <p role="alert" style={{ color: 'var(--ds-error)', margin: '8px 0 0' }}>
            Give the date the job closed on first.
          </p>
        )}
      </ConfirmDialog>
    </BooksFrame>
  )
}
