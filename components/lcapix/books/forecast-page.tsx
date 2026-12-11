'use client'

// Forecast (V2 Phase 6): the next twelve months from a year's end, every
// figure a projection (arithmetic on the records) until a model has passed
// its gates on 24 months of the plant's own history; what that model still
// waits on; a scenario set beside it; the operating budgets. Phase 10a
// (interim, redesigned under D7): a budget revision entered by month and
// approved; how busy each month will be (volume plans); a scenario as a layer
// of overrides, or made from an initiative's planned savings.

import { useState } from 'react'
import { BigValue, Button, Callout, Card, SectionLabel } from '@/components/lcapix/ds'
import { ActionForm, useOptions } from './action-form'
import { Why } from '@/components/lcapix/workspace/ws'
import { booksDate, booksMoney, booksNumber, booksTonnes } from '@/lib/books/format'
import { BooksFrame } from './books-frame'
import { BooksSection, Field, plain, useBooksYears, words, YearSelect } from './books-shared'
import { BooksTable } from './books-table'
import { useBooksApi } from './use-books-api'

type Gap = { field: string; check: string; what: string; why: string; fix: string; waits: string[] }
type Forecast = {
  as_of: string
  months: string[]
  history: { from: string; to: string }
  label: string
  note: string
  budget_basis: string
  rows: Array<{
    account_id: number
    account_number: string
    account_name: string
    kind: string
    unit: string | null
    label: string
    reason: string
    interval_basis: string | null
    year: { cost: string; low: string; high: string; kg_co2e: string }
  }>
  totals: { months: Array<{ month: string; cost: string; kg_co2e: string; history?: boolean }>; year: { cost: string; kg_co2e: string; months_with_history?: number } }
  model: { ready: boolean; waits_on: string[]; gaps: Gap[] }
}
type Scenario = { scenario_id: number; scenario_name: string; overrides: Array<{ source: string | null }> }
type Budget = { budget_id: number; budget_name: string; revision: number; source: string; approved_on: string | null; lines: number; total: string }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`

export function ForecastPage() {
  const { years, year, setYear, entries } = useBooksYears()
  const scenarios = useBooksApi<{ scenarios: Scenario[] }>('/api/books/scenarios')
  const budgets = useBooksApi<{ budgets: Budget[] }>('/api/books/operating-budgets')
  const [approving, setApproving] = useState<Budget | null>(null)
  const accountOpts = useOptions<{ account_id: number; account_number: string; account_name: string }>('/api/books/accounts', 'accounts', (a) => ({
    value: String(a.account_id),
    label: `${a.account_number} ${a.account_name}`,
  }))
  const centreOpts = useOptions<{ cost_center_id: number; code: string; center_name: string }>('/api/books/cost-centers', 'cost_centers', (c) => ({
    value: String(c.cost_center_id),
    label: `${c.code} ${c.center_name}`,
  }))
  const initiativeOpts = useOptions<{ initiative_id: number; initiative_name: string }>('/api/books/initiatives', 'initiatives', (i) => ({
    value: String(i.initiative_id),
    label: i.initiative_name,
  }))
  const [scenario, setScenario] = useState('')
  const asOf = year ? `${year}-12-31` : null
  const base = useBooksApi<{ forecast: Forecast }>(asOf ? `/api/books/forecast?as_of=${asOf}` : null)
  const moved = useBooksApi<{ forecast: Forecast }>(asOf && scenario ? `/api/books/forecast?as_of=${asOf}&scenario_id=${scenario}` : null)
  const f = base.data?.forecast
  const s = scenario ? moved.data?.forecast : undefined
  const picked = scenarios.data?.scenarios.find((x) => String(x.scenario_id) === scenario)

  return (
    <BooksFrame
      title="Forecast"
      meta={f ? `The twelve months after ${year}, from ${f.history.from.slice(0, 4)}'s records` : undefined}
      refused={entries.refused}
      error={entries.error ?? base.error}
      onRetry={entries.reload}
      loading={entries.loading && !entries.data}
      actions={<YearSelect years={years} year={year} onChange={setYear} label="From the end of" />}
    >
      {years.length === 0 && <div className="ds-card ds-card-pad">Nothing posted yet: a forecast starts from the plant&apos;s own records.</div>}
      {f && (
        <>
          <Callout tone="info" lead={f.label === 'projection' ? 'A projection, not a forecast.' : undefined}>
            <Why id="books-forecast-note-why"><span>{plain(f.note)}</span></Why>
          </Callout>
          {!f.model.ready && f.model.gaps.length > 0 && (
            <BooksSection title="What a forecast model waits on">
              <BooksTable
                empty="Nothing."
                head={['What', 'What to do']}
                rows={f.model.gaps.map((g) => [<span key="w" title={plain(g.why)}>{plain(g.what)}</span>, plain(g.fix)])}
              />
            </BooksSection>
          )}

          <BooksSection
            title="The next twelve months"
            end={
              (scenarios.data?.scenarios ?? []).length > 0 && (
                <Field label="Beside a scenario">
                  {(id) => (
                    <select id={id} className="ds-input" value={scenario} onChange={(e) => setScenario(e.target.value)}>
                      <option value="">None</option>
                      {(scenarios.data?.scenarios ?? []).map((x) => (
                        <option key={x.scenario_id} value={x.scenario_id}>
                          {x.scenario_name}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              )
            }
          >
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 16, marginTop: 8 }}>
              <Card>
                <SectionLabel>Cost</SectionLabel>
                {f.totals.year.months_with_history === 0
                  ? <BigValue value="No history" unit="no records for the year before" />
                  : <BigValue value={booksMoney(f.totals.year.cost)} unit={s ? `${booksMoney(s.totals.year.cost)} with the scenario` : undefined} />}
                {f.totals.year.months_with_history != null && f.totals.year.months_with_history > 0 && f.totals.year.months_with_history < 12 && (
                  <p style={{ fontSize: 12, color: 'var(--ds-text-2)', margin: '6px 0 0' }}>
                    Covers {f.totals.year.months_with_history} of the 12 months: the others have no history in the records.
                  </p>
                )}
              </Card>
              <Card>
                <SectionLabel>Carbon</SectionLabel>
                {f.totals.year.months_with_history === 0
                  ? <BigValue value="No history" unit="no records for the year before" />
                  : <BigValue value={booksTonnes(f.totals.year.kg_co2e)} unit={s ? `t CO2e; ${booksTonnes(s.totals.year.kg_co2e)} with the scenario` : 't CO2e'} />}
              </Card>
            </div>
            {picked && (
              <p style={{ fontSize: 13, color: 'var(--ds-text-2)', margin: '8px 0 0' }}>
                {picked.scenario_name}: {picked.overrides.map((o) => o.source).filter(Boolean).join('; ')}.
              </p>
            )}
            <BooksTable
              label="By account"
              empty="Nothing to project: no bills, schedules or commitments in the year before."
              head={s ? ['Account', 'How', 'Year', 'Range', 'kg CO2e', 'With the scenario'] : ['Account', 'How', 'Year', 'Range', 'kg CO2e']}
              numeric={s ? [2, 3, 4, 5] : [2, 3, 4]}
              rows={f.rows.map((r) => {
                const cells = [
                  `${r.account_number} ${r.account_name}`,
                  `${words(r.label)}: ${r.reason}`,
                  booksMoney(r.year.cost),
                  `${booksMoney(r.year.low)} to ${booksMoney(r.year.high)}`,
                  booksNumber(r.year.kg_co2e, 0),
                ]
                if (s) cells.push(booksMoney(s.rows.find((x) => x.account_id === r.account_id && x.kind === r.kind)?.year.cost))
                return cells
              })}
            />
            <BooksTable
              label="By month"
              empty="No months."
              head={['Month', 'Cost', 'kg CO2e']}
              numeric={[1, 2]}
              rows={f.totals.months.map((m) => (m.history === false ? [monthLabel(m.month), 'no history', 'no history'] : [monthLabel(m.month), booksMoney(m.cost), booksNumber(m.kg_co2e, 0)]))}
            />
          </BooksSection>
        </>
      )}

      <BooksSection title="Operating budgets">
        <BooksTable
          empty={f ? `No operating budget yet (${f.budget_basis}).` : 'No operating budget yet.'}
          head={['Budget', 'Revision', 'Approved', 'Lines', 'Total', 'Source']}
          numeric={[1, 3, 4]}
          rows={(budgets.data?.budgets ?? []).map((b) => [
            b.budget_name,
            b.revision,
            b.approved_on ? (
              booksDate(b.approved_on)
            ) : (
              <Button key="a" size="small" onClick={() => setApproving(b)} aria-label={`Approve ${b.budget_name} revision ${b.revision}`}>
                Approve
              </Button>
            ),
            b.lines,
            booksMoney(b.total),
            b.source,
          ])}
        />
        {approving && (
          <ActionForm
            title={`Approve ${approving.budget_name}, revision ${approving.revision}`}
            note="Once approved its lines never change; a forecast dated after this day sets itself beside it."
            url={`/api/books/operating-budgets/${approving.budget_id}/approve`}
            submitLabel="Approve it"
            fields={[{ name: 'approved_on', label: 'Approved on', kind: 'date', required: true }]}
            onCancel={() => setApproving(null)}
            onDone={async () => {
              setApproving(null)
              await budgets.reload()
              return 'Budget approved.'
            }}
          />
        )}
<Why id="books-budget-form-why" label="Enter a budget revision">
        <ActionForm
          title="Enter a budget revision"
          note="The plant's own budget, month by month, account by account; a new revision of a budget with the same name takes the next number."
          url="/api/books/operating-budgets"
          submitLabel="Add the revision"
          fields={[
            { name: 'budget_name', label: 'Budget', required: true },
            { name: 'source', label: 'Source', required: true, width: 260 },
            { name: 'approved_on', label: 'Approve on', kind: 'date' },
          ]}
          lines={{
            name: 'lines',
            label: 'Lines',
            fields: [
              { name: 'month', label: 'Month (YYYY-MM)', required: true, width: 110, placeholder: '2025-01' },
              { name: 'account_id', label: 'Account', kind: 'id', options: accountOpts.options, required: true, width: 240 },
              { name: 'cost_center_id', label: 'Cost centre', kind: 'id', options: centreOpts.options },
              { name: 'amount', label: 'Amount', kind: 'money', required: true },
            ],
          }}
          onDone={async () => {
            await budgets.reload()
            return 'Budget revision added.'
          }}
        />
</Why>
      </BooksSection>

      <BooksSection title="Volume plans">
<Why id="books-volume-form-why" label="Add a volume plan">
        <ActionForm
          note="How busy a month will be against the same month last year (1 is as busy), for the plant or one cost centre, and where the figure comes from."
          url="/api/books/volume-plans"
          submitLabel="Add the plan"
          fields={[
            { name: 'month', label: 'Month (YYYY-MM)', required: true, width: 110, placeholder: '2025-01' },
            { name: 'cost_center_id', label: 'Cost centre', kind: 'id', options: centreOpts.options },
            { name: 'factor', label: 'As busy as (factor)', kind: 'number', required: true, width: 120 },
            { name: 'source', label: 'Source', required: true, width: 260 },
          ]}
          onDone={() => 'Volume plan added.'}
        />
</Why>
      </BooksSection>

      <BooksSection title="Scenarios">
<Why id="books-scenario-forms-why" label="Make or add a scenario">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 12 }}>
          <ActionForm
            title="Make a scenario from an initiative"
            note="Its planned savings, driver by driver, as overrides on the forecast."
            url="/api/books/scenarios/from-initiative"
            submitLabel="Make the scenario"
            fields={[
              { name: 'initiative_id', label: 'Initiative', kind: 'id', options: initiativeOpts.options, required: true, width: 260 },
              { name: 'scenario_name', label: 'Name' },
            ]}
            onDone={async () => {
              await scenarios.reload()
              return 'Scenario made.'
            }}
          />
          <ActionForm
            title="Add a scenario"
            note="A layer of overrides on the forecast, never a copy: a driver's quantity changed by so much a year or a month, a rate set, a volume factor."
            url="/api/books/scenarios"
            submitLabel="Add the scenario"
            fields={[
              { name: 'scenario_name', label: 'Name', required: true },
              { name: 'description', label: 'Description', width: 260 },
            ]}
            lines={{
              name: 'overrides',
              label: 'Overrides',
              min: 0,
              fields: [
                {
                  name: 'kind',
                  label: 'Kind',
                  kind: 'select',
                  required: true,
                  options: [
                    { value: 'driver_per_year', label: 'driver, a year' },
                    { value: 'driver_per_month', label: 'driver, a month' },
                    { value: 'rate', label: 'rate' },
                    { value: 'volume', label: 'volume' },
                  ],
                },
                { name: 'account_id', label: 'Account', kind: 'id', options: accountOpts.options, width: 220 },
                { name: 'cost_center_id', label: 'Cost centre', kind: 'id', options: centreOpts.options },
                { name: 'unit', label: 'Unit', width: 80 },
                { name: 'value', label: 'Value', required: true, width: 110 },
                { name: 'from_month', label: 'From (YYYY-MM)', width: 110 },
                { name: 'to_month', label: 'To (YYYY-MM)', width: 110 },
                { name: 'source', label: 'Source', required: true, width: 220 },
              ],
            }}
            onDone={async () => {
              await scenarios.reload()
              return 'Scenario added.'
            }}
          />
        </div>
</Why>
      </BooksSection>
    </BooksFrame>
  )
}
