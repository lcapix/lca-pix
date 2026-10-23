'use client'

// Forecast (V2 Phase 6): the next twelve months from a year's end, every
// figure a projection (arithmetic on the records) until a model has passed
// its gates on 24 months of the plant's own history; what that model still
// waits on; a scenario set beside it; the operating budgets.

import { useState } from 'react'
import { BigValue, Callout, Card, SectionLabel } from '@/components/lcapix/ds'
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
  totals: { months: Array<{ month: string; cost: string; kg_co2e: string }>; year: { cost: string; kg_co2e: string } }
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
            {plain(f.note)}
          </Callout>
          {!f.model.ready && f.model.gaps.length > 0 && (
            <BooksSection title="What a forecast model waits on">
              <BooksTable
                empty="Nothing."
                head={['What', 'Why it matters', 'What to do']}
                rows={f.model.gaps.map((g) => [plain(g.what), plain(g.why), plain(g.fix)])}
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
                <BigValue value={booksMoney(f.totals.year.cost)} unit={s ? `${booksMoney(s.totals.year.cost)} with the scenario` : undefined} />
              </Card>
              <Card>
                <SectionLabel>Carbon</SectionLabel>
                <BigValue value={booksTonnes(f.totals.year.kg_co2e)} unit={s ? `t CO2e; ${booksTonnes(s.totals.year.kg_co2e)} with the scenario` : 't CO2e'} />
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
              rows={f.totals.months.map((m) => [monthLabel(m.month), booksMoney(m.cost), booksNumber(m.kg_co2e, 0)])}
            />
          </BooksSection>
        </>
      )}

      <BooksSection title="Operating budgets">
        <BooksTable
          empty={f ? `No operating budget yet (${f.budget_basis}).` : 'No operating budget yet.'}
          head={['Budget', 'Revision', 'Approved', 'Lines', 'Total', 'Source']}
          numeric={[1, 3, 4]}
          rows={(budgets.data?.budgets ?? []).map((b) => [b.budget_name, b.revision, b.approved_on ? booksDate(b.approved_on) : 'not yet', b.lines, booksMoney(b.total), b.source])}
        />
      </BooksSection>
    </BooksFrame>
  )
}
