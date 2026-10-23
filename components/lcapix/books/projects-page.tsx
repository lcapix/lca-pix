'use client'

// Projects (V2 Phase 5): improvement initiatives with their cost, the savings
// planned and verified, and payback from the record; purchase orders against
// them; the plant's obligations (permits, fees) over their terms.

import { BigValue, Card, SectionLabel } from '@/components/lcapix/ds'
import { booksDate, booksMoney, booksNumber, sumText } from '@/lib/books/format'
import { BooksFrame } from './books-frame'
import { BooksSection, words } from './books-shared'
import { BooksTable } from './books-table'
import { useBooksApi } from './use-books-api'

type Initiative = {
  initiative_id: number
  initiative_name: string
  kind: string
  status: string
  currency: string
  source: string | null
  itac_ref: string | null
  latest_revision: { revision: number; approved_on: string | null; total: string } | null
  committed: string
  actual: { total: string }
  savings: { planned_per_year: string; verified_per_year: string }
  payback_years: string | null
  payback_basis: string | null
}
type PurchaseOrder = {
  po_id: number
  po_number: string
  po_date: string
  initiative_id: number | null
  currency: string
  status: string
  ordered: string
  billed: string
  committed: string
}
type Obligation = {
  obligation_id: number
  obligation_name: string
  kind: string
  authority: string | null
  amount: string
  currency: string
  every_months: number | null
  starts_on: string
  ends_on: string | null
  end_basis: string | null
  source: string | null
}

export function ProjectsPage() {
  const list = useBooksApi<{ initiatives: Initiative[] }>('/api/books/initiatives')
  const pos = useBooksApi<{ purchase_orders: PurchaseOrder[] }>('/api/books/purchase-orders')
  const obligations = useBooksApi<{ obligations: Obligation[] }>('/api/books/obligations')
  const all = list.data?.initiatives ?? []
  const usd = all.filter((i) => i.currency === 'USD')

  return (
    <BooksFrame title="Projects" refused={list.refused} error={list.error} onRetry={list.reload} loading={list.loading && !list.data}>
      {all.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 16 }}>
          <Card>
            <SectionLabel>Initiatives</SectionLabel>
            <BigValue value={all.length} unit={`${all.filter((i) => i.status === 'candidate').length} candidates`} />
          </Card>
          <Card>
            <SectionLabel>Their cost</SectionLabel>
            <BigValue value={booksMoney(sumText(usd.map((i) => i.latest_revision?.total)))} />
          </Card>
          <Card>
            <SectionLabel>Savings planned a year</SectionLabel>
            <BigValue value={booksMoney(sumText(usd.map((i) => i.savings.planned_per_year)))} />
          </Card>
        </div>
      )}

      <BooksSection title="Initiatives">
        <BooksTable
          empty="No initiatives yet. An energy assessment's recommendations, or the plant's own ideas, come in as candidates."
          head={['Initiative', 'Status', 'Cost', 'Spent', 'Planned a year', 'Verified a year', 'Payback', 'Source']}
          numeric={[2, 3, 4, 5, 6]}
          rows={all.map((i) => [
            i.initiative_name,
            words(i.status),
            i.latest_revision ? (
              <div key="c">
                {booksMoney(i.latest_revision.total, i.currency)}
                {!i.latest_revision.approved_on && <div style={{ color: 'var(--ds-text-2)', fontSize: 12, fontFamily: 'var(--ds-font)' }}>not approved</div>}
              </div>
            ) : (
              '–'
            ),
            booksMoney(i.actual.total, i.currency),
            booksMoney(i.savings.planned_per_year, i.currency),
            booksMoney(i.savings.verified_per_year, i.currency),
            i.payback_years === null ? '–' : `${booksNumber(i.payback_years, 2)} years`,
            i.source ?? '–',
          ])}
        />
      </BooksSection>

      <BooksSection title="Purchase orders">
        <BooksTable
          empty="No purchase orders yet. An order against an initiative commits its budget."
          head={['Order', 'Date', 'Initiative', 'Status', 'Ordered', 'Billed', 'Still committed']}
          numeric={[4, 5, 6]}
          rows={(pos.data?.purchase_orders ?? []).map((p) => [
            p.po_number,
            booksDate(p.po_date),
            all.find((i) => i.initiative_id === p.initiative_id)?.initiative_name ?? '–',
            words(p.status),
            booksMoney(p.ordered, p.currency),
            booksMoney(p.billed, p.currency),
            booksMoney(p.committed, p.currency),
          ])}
        />
      </BooksSection>

      <BooksSection title="Obligations">
        <BooksTable
          empty="No obligations yet: permits, licence fees and other payments the plant owes over a term."
          head={['Obligation', 'Authority', 'Amount', 'Every', 'Term', 'Why it ends then', 'Source']}
          numeric={[2]}
          rows={(obligations.data?.obligations ?? []).map((o) => [
            `${o.obligation_name} (${words(o.kind)})`,
            o.authority ?? '–',
            booksMoney(o.amount, o.currency),
            o.every_months ? `${o.every_months} months` : 'once',
            `${booksDate(o.starts_on)} to ${o.ends_on ? booksDate(o.ends_on) : 'open'}`,
            o.end_basis ?? '–',
            o.source ?? '–',
          ])}
        />
      </BooksSection>
    </BooksFrame>
  )
}
