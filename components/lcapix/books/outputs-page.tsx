'use client'

// Checks and exports (V2 Phase 7): a year's ledger checks; the facility set
// beside its ITAC peers; its inventory as the GHG Protocol's chapter 9 asks;
// and the accountant's year-end set, with its control totals, as one ZIP.

import { useState } from 'react'
import { Button, Callout, ErrorCard, KeyValue, Card } from '@/components/lcapix/ds'
import { booksMoney, booksNumber, booksShare } from '@/lib/books/format'
import { ActionForm, useOptions } from './action-form'
import { BooksFrame } from './books-frame'
import { BooksSection, Field, useBooksYears, withFacilityNames, YearSelect } from './books-shared'
import { BooksTable } from './books-table'
import { downloadFromBooks, saveText } from './use-books-action'
import { useBooksApi } from './use-books-api'

type Finding = { check: string; what: string; why: string; fix: string }
type Checks = { findings: Finding[]; checked: Record<string, number>; passed?: string[] }
type Peer = { group: string; plants: number; p25: number; median: number; p75: number; where: string | null }
type Benchmark = {
  facility_name: string
  naics_code: string | null
  peers: { source: string; from_fiscal_year: number }
  metrics: Array<{ metric: string; value: string | null; beside: Peer[] }>
  readiness: { ready: boolean; gaps: Array<{ what: string; fix: string }> }
}
type Ghg = {
  scope_1: { t_co2e: string }
  scope_2: { location_based: { t_co2e: string }; market_based: unknown; market_based_note: string }
  exclusions: Array<{ what: string; reason: string }>
  methodologies: { emission_factor_sources: string[] }
  scope_3: { summary: string; categories: Array<{ category: number; name: string; counted: boolean; t_co2e: string | null; said: string }> }
}
type YearEnd = {
  fiscal_year: number
  files: string[]
  control: {
    lines: number
    by_currency: Array<{ currency: string; lines: number; debits: string; credits: string; trial_balance_accounts: number; trial_balance_ending_total: string }>
    nonbalancing_entries: unknown[]
    roll_forward_differences: unknown[]
  }
}
type Facility = { facility_id: number; facility_name: string }

const METRICS: Record<string, { label: string; show: (v: string | number) => string }> = {
  non_kwh_share: { label: 'Share of the electricity bill not for kWh', show: (v) => booksShare(String(v)) },
  energy_cost_per_sales: { label: 'Energy cost per dollar of sales', show: (v) => booksShare(String(v), 1) },
  kwh_per_production_hour: { label: 'kWh per production hour', show: (v) => booksNumber(String(v), 0) },
  electricity_cost_per_kwh: { label: 'Electricity cost per kWh', show: (v) => `$${booksNumber(String(v), 4)}` },
  gas_cost_per_mmbtu: { label: 'Gas cost per MMBtu', show: (v) => `$${booksNumber(String(v), 2)}` },
}
const metric = (m: string) => METRICS[m] ?? { label: m.replace(/_/g, ' '), show: (v: string | number) => String(v) }

export function OutputsPage() {
  const { years, year, setYear, entries } = useBooksYears()
  const facilities = useBooksApi<{ facilities: Facility[] }>('/api/books/facilities')
  const [facility, setFacility] = useState<string>('')
  const fid = facility || String(facilities.data?.facilities[0]?.facility_id ?? '')
  const range = year ? `from=${year}-01-01&to=${year}-12-31` : null
  const checks = useBooksApi<{ checks: Checks }>(range ? `/api/books/checks?${range}` : null)
  const bench = useBooksApi<{ benchmark: Benchmark }>(range && fid ? `/api/books/benchmarks?facility_id=${fid}&${range}` : null)
  // The inventory and the year-end set are exports, and exports are limited (60 an hour a person). Read to show here,
  // each is read once and kept until the books change (their entries' count, newest entry and cancellations), never on
  // every open.
  const list = (entries.data?.entries ?? []) as Array<{ entry_id?: number | string; is_cancelled?: boolean }>
  const mark = entries.data ? `${list.length}:${list.reduce((m, e) => Math.max(m, Number(e.entry_id) || 0), 0)}:${list.filter((e) => e.is_cancelled).length}` : undefined
  const ghg = useBooksApi<Ghg>(range && mark ? `/api/books/exports/facility-inventory?${range}` : null, mark)
  const yearEnd = useBooksApi<YearEnd>(year && mark ? `/api/books/year-end?fiscal_year=${year}&format=json` : null, mark)
  const notShown = [ghg.error && 'the GHG Protocol inventory', yearEnd.error && 'the year-end set'].filter(Boolean) as string[]
  const [busy, setBusy] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  const download = async (what: string, url: string, name: string) => {
    setBusy(what)
    setFailed(null)
    try {
      await downloadFromBooks(url, name)
    } catch (e: any) {
      setFailed(String(e?.message ?? e))
    } finally {
      setBusy(null)
    }
  }
  const c = yearEnd.data?.control
  const b = bench.data?.benchmark

  return (
    <BooksFrame
      title="Checks and exports"
      refused={entries.refused}
      error={entries.error}
      onRetry={entries.reload}
      loading={entries.loading && !entries.data}
      actions={<YearSelect years={years} year={year} onChange={setYear} />}
    >
      {years.length === 0 && <div className="ds-card ds-card-pad">Nothing posted yet: the checks and exports read the books.</div>}
      {failed && <ErrorCard title="The download did not start" cause={failed} />}
      {notShown.length > 0 && (
        <Callout lead={`Not shown: ${notShown.join(' and ')}.`}>
          {/* Said, never silent: both are read as exports, and a refusal (the hour's limit) gives its wait. */}
          {ghg.error ?? yearEnd.error}{/^Too many requests/.test(ghg.error ?? yearEnd.error ?? '') ? ' Each is read as an export, and exports are limited to 60 an hour for each person.' : ''}
        </Callout>
      )}

      {checks.data && (
        <BooksSection title={`Ledger checks · ${year}`}>
          {checks.data.checks.findings.length === 0 ? (
            <Callout tone="info" lead="Nothing raised.">
              {Object.entries(checks.data.checks.checked)
                .map(([k, n]) => `${n} ${k.replace(/_/g, ' ')}`)
                .join(', ')}{' '}
              checked.
            </Callout>
          ) : (
            <BooksTable empty="" head={['Finding', 'Why it matters', 'What to do']} rows={checks.data.checks.findings.map((f) => [f.what, f.why, f.fix])} />
          )}
          {/* G3-4: what passed, so a person sees what was checked as well as what was raised. */}
          {checks.data.checks.passed?.length ? (
            <div data-testid="checks-passed" style={{ fontSize: 13, color: 'var(--ds-text-2)', marginTop: 8 }}>
              <strong>Passed:</strong>
              <ul style={{ margin: '2px 0 0 16px', padding: 0 }}>{checks.data.checks.passed.map((p) => <li key={p}>{p}</li>)}</ul>
            </div>
          ) : null}
        </BooksSection>
      )}

      {b && (
        <BooksSection
          title={`Beside the peers · ${b.facility_name}${b.naics_code ? ` · NAICS ${b.naics_code}` : ''}`}
          end={
            (facilities.data?.facilities ?? []).length > 1 && (
              <Field label="Facility">
                {(id) => (
                  <select id={id} className="ds-input" value={fid} onChange={(e) => setFacility(e.target.value)}>
                    {(facilities.data?.facilities ?? []).map((f) => (
                      <option key={f.facility_id} value={f.facility_id}>
                        {f.facility_name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )
          }
        >
          <BooksTable
            empty="No metrics."
            head={['Measure', 'This plant', 'Peers', 'Plants', 'Middle half', 'Median', 'Where this plant sits']}
            numeric={[1, 3, 4, 5]}
            rows={b.metrics.flatMap((m) =>
              m.beside.map((p, i) => [
                i === 0 ? metric(m.metric).label : '',
                i === 0 ? (m.value === null ? 'not on the books' : metric(m.metric).show(m.value)) : '',
                p.group,
                p.plants.toLocaleString('en-US'),
                `${metric(m.metric).show(p.p25)} to ${metric(m.metric).show(p.p75)}`,
                metric(m.metric).show(p.median),
                p.where ?? '–',
              ]),
            )}
          />
          <p style={{ fontSize: 13, color: 'var(--ds-text-2)', margin: '8px 0 0' }}>
            Peers: {b.peers.source}, fiscal years {b.peers.from_fiscal_year} on.
            {!b.readiness.ready && b.readiness.gaps.length > 0 && ` Not ready: ${b.readiness.gaps.map((g) => `${g.what} ${g.fix}`).join(' ')}`}
          </p>
        </BooksSection>
      )}

      {ghg.data && year && (
        <BooksSection
          title={`GHG Protocol inventory · ${year}`}
          end={
            <Button size="small" busy={busy === 'ghg'} onClick={() => download('ghg', `/api/books/exports/facility-inventory?${range}`, `ghg-inventory-${year}.json`)}>
              Download JSON
            </Button>
          }
        >
          <Card>
            <KeyValue
              rows={[
                ['Scope 1', `${booksNumber(ghg.data.scope_1.t_co2e, 3)} t CO2e`],
                ['Scope 2, location-based', `${booksNumber(ghg.data.scope_2.location_based.t_co2e, 3)} t CO2e`],
                ['Scope 2, market-based', ghg.data.scope_2.market_based === null ? ghg.data.scope_2.market_based_note : 'in the file'],
                ['Factors', ghg.data.methodologies.emission_factor_sources.join('; ')],
                // TR-9: never "Left out: nothing". Scope 1 and 2 lines not counted, then scope 3 category by category.
                ['Scope 1 and 2 lines left out', ghg.data.exclusions.length ? ghg.data.exclusions.map((x) => `${withFacilityNames(x.what, facilities.data?.facilities)}: ${x.reason}`).join('; ') : 'none: every bill line of the period is counted'],
                ['Scope 3', ghg.data.scope_3.summary],
              ]}
            />
            <BooksTable
              empty="No categories."
              head={['Scope 3 category', 't CO2e', 'What it came from, or why it is left out']}
              numeric={[1]}
              rows={ghg.data.scope_3.categories.map((c) => [`${c.category}. ${c.name}`, c.t_co2e ?? 'left out', c.said])}
            />
          </Card>
        </BooksSection>
      )}

      {c && year && (
        <BooksSection
          title={`Year-end set for the accountant · fiscal year ${year}`}
          end={
            <Button variant="primary" busy={busy === 'zip'} onClick={() => download('zip', `/api/books/year-end?fiscal_year=${year}`, `year-end-${year}.zip`)}>
              Download the year-end ZIP
            </Button>
          }
        >
          {(c.nonbalancing_entries.length > 0 || c.roll_forward_differences.length > 0) && (
            <Callout lead="The set does not hold together.">
              {c.nonbalancing_entries.length} entries do not balance and {c.roll_forward_differences.length} accounts do not roll forward. The books are broken: tell us.
            </Callout>
          )}
          <Card>
            <KeyValue
              rows={[
                ['Journal lines', c.lines.toLocaleString('en-US')],
                ...c.by_currency.flatMap((k): Array<[string, string]> => {
                  const of = c.by_currency.length > 1 ? ` in ${k.currency}` : ''
                  return [
                    [`Debits${of}`, booksMoney(k.debits, k.currency)],
                    [`Credits${of}`, booksMoney(k.credits, k.currency)],
                    [`Trial balance${of}`, `${k.trial_balance_accounts} accounts, ending total ${booksMoney(k.trial_balance_ending_total, k.currency)}`],
                  ]
                }),
                ['Files', yearEnd.data!.files.join(', ')],
              ]}
            />
          </Card>
        </BooksSection>
      )}
      <PcfExport />
    </BooksFrame>
  )
}

/** A job's product footprint in PACT's format (Technical Specifications 3.0.3), saved as JSON (V2 Phase 10a, interim). */
function PcfExport() {
  const jobs = useOptions<{ job_id: number; job_number: string; quantity: string | null; unit: string | null }>('/api/books/jobs', 'jobs', (j) => ({
    value: String(j.job_id),
    label: `${j.job_number}${j.quantity ? ` (${Number(j.quantity).toLocaleString('en-US', { maximumFractionDigits: 3 })} ${j.unit ?? ''})` : ''}`,
  }))
  return (
    <BooksSection title="Product footprint (PACT)">
      <ActionForm
        note="A job's carbon per declared unit, in the format customers exchange footprints in. The books give the carbon, the quantity, the period and the factors' sources; the product's mass and fossil carbon content are asked for with their sources, never filled in."
        url="/api/books/exports/pcf"
        submitLabel="Make the footprint"
        fields={[
          { name: 'job_id', label: 'Job', kind: 'id', options: jobs.options, required: true },
          { name: 'created_on', label: 'Dated', kind: 'date', required: true },
          { name: 'reference_period.from', label: 'Period from', kind: 'date', required: true },
          { name: 'reference_period.to', label: 'Period to', kind: 'date', required: true },
          { name: 'company.name', label: 'Company', required: true },
          { name: 'company.ids', label: 'Company ids (URNs, comma between)', kind: 'list', required: true, width: 280, placeholder: 'urn:...' },
          { name: 'product.name', label: 'Product', required: true },
          { name: 'product.description', label: 'Description', required: true, width: 280 },
          { name: 'product.ids', label: 'Product ids (URNs)', kind: 'list', required: true, width: 280 },
          {
            name: 'declared.unit',
            label: 'Declared unit',
            kind: 'select',
            required: true,
            options: ['piece', 'kilogram', 'liter', 'cubic meter', 'kilowatt hour', 'megajoule', 'ton kilometer', 'square meter', 'hour', 'megabit second'].map((u) => ({ value: u, label: u })),
          },
          { name: 'declared.per_job_unit', label: 'Declared units per job unit', required: true, width: 120, initial: '1' },
          { name: 'declared.mass_kg', label: 'Mass per declared unit (kg)', required: true, width: 120 },
          { name: 'declared.mass_source', label: 'Where the mass comes from', required: true, width: 260 },
          { name: 'declared.fossil_carbon_kg', label: 'Fossil carbon content (kg)', required: true, width: 120 },
          { name: 'declared.fossil_carbon_source', label: 'Where that comes from', required: true, width: 260 },
          { name: 'exempted.percent', label: 'Exempted (%)', required: true, width: 100, initial: '0' },
          { name: 'exempted.description', label: 'What is exempted, and why', required: true, width: 300 },
        ]}
        onDone={(answer) => {
          saveText(`pcf-${answer.id ?? 'footprint'}.json`, JSON.stringify(answer, null, 2))
          return 'Footprint made and saved as JSON.'
        }}
      />
    </BooksSection>
  )
}
