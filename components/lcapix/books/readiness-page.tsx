'use client'

// Readiness (V2 Phase 8, D17): for a year of the plant's records, what each
// capability can stand on (a forecast model, benchmarks, scope 2, labour
// allocation, a product footprint, cash), each gap with why it matters and
// what fixes it, and every field the report checked.

import { Callout } from '@/components/lcapix/ds'
import { booksShare } from '@/lib/books/format'
import { BooksFrame } from './books-frame'
import { BooksSection, plain, useBooksYears, words, YearSelect } from './books-shared'
import { BooksTable } from './books-table'
import { useBooksApi } from './use-books-api'

type Readiness = {
  ready: boolean
  fields: Array<{ field: string; verdict: string; records: number; usable: number; share: string | null }>
  capabilities: Array<{ capability: string; ready: boolean; waits_on: string[]; kept?: string | null }>
  gaps: Array<{ field: string; what: string; why: string; fix: string; waits: string[] }>
  checks?: Array<{ check: string; verdict: string; said: string }>
}

const CAPABILITY: Record<string, string> = {
  forecast_model: 'A forecast model',
  benchmarks: 'Benchmarks beside the peers',
  scope_2: 'Scope 2 carbon',
  labour_allocation: 'Labour allocated by hours',
  product_footprint: 'A product’s footprint',
  cash: 'Cash from the bank',
}
const capability = (c: string) => CAPABILITY[c] ?? words(c)

const FIELD: Record<string, string> = {
  'bill.service_period': 'Bills’ service periods',
  'bill.energy_quantity': 'Bills’ energy quantities',
  'facility.naics_code': 'Each facility’s NAICS code',
  'facility.region_code': 'Each facility’s grid subregion',
  'income.by_facility': 'Sales by facility and month',
  'payroll.hours': 'Hours on the payroll journal',
  'receipt.kg_co2e': 'Carbon on stock receipts',
  'bank.ledger_balance': 'Bank balance against the ledger',
}
const field = (f: string) => FIELD[f] ?? words(f)

export function ReadinessPage() {
  const { years, year, setYear, entries } = useBooksYears()
  const r = useBooksApi<{ readiness: Readiness }>(year ? `/api/books/readiness?from=${year}-01-01&to=${year}-12-31` : null)
  const d = r.data?.readiness
  return (
    <BooksFrame
      title="Readiness"
      refused={entries.refused}
      error={entries.error ?? r.error}
      onRetry={entries.reload}
      loading={entries.loading && !entries.data}
      actions={<YearSelect years={years} year={year} onChange={setYear} />}
    >
      {years.length === 0 && <div className="ds-card ds-card-pad">Nothing posted yet: readiness reads the records the books hold.</div>}
      {d && (
        <>
          {d.ready ? (
            <Callout tone="info" lead="Ready.">
              The {year} records support every capability{d.capabilities.some((c) => c.kept) ? ' read here' : ''}.
            </Callout>
          ) : (
            <Callout lead={`${d.capabilities.filter((c) => c.ready).length} of ${d.capabilities.filter((c) => !c.kept).length} ready.`}>
              The {year} records leave {d.gaps.length} gap{d.gaps.length === 1 ? '' : 's'}; each says what fixes it.
            </Callout>
          )}
          {/* CHK-1: the days the bills cover, overlaps and the same bill twice, as Site and Reports give them. */}
          {d.checks?.length ? (
            <BooksSection title="The bills, day by day">
              <BooksTable
                empty="No bills."
                head={['Verdict', 'What the check found']}
                rows={d.checks.map((c) => [c.verdict, c.said])}
              />
            </BooksSection>
          ) : null}
          <BooksSection title="What the records support">
            <BooksTable
              empty="Nothing checked."
              head={['Capability', 'Ready', 'Waits on']}
              rows={d.capabilities.map((c) => (c.kept ? [capability(c.capability), 'done elsewhere', c.kept] : [capability(c.capability), c.ready ? 'yes' : 'not yet', c.waits_on.map(field).join(', ') || '–']))}
            />
          </BooksSection>
          <BooksSection title="Gaps">
            <BooksTable
              empty="No gaps."
              head={['Gap', 'Why it matters', 'What fixes it', 'Holds back']}
              rows={d.gaps.map((g) => [plain(g.what), plain(g.why), plain(g.fix), g.waits.map(capability).join(', ')])}
            />
          </BooksSection>
          <BooksSection title="Fields checked">
            <BooksTable
              empty="No fields."
              head={['Field', 'Verdict', 'Records', 'Usable', 'Share']}
              numeric={[2, 3, 4]}
              rows={d.fields.map((f) => [field(f.field), words(f.verdict), f.records, f.usable, f.share === null ? '–' : booksShare(f.share)])}
            />
          </BooksSection>
        </>
      )}
    </BooksFrame>
  )
}
