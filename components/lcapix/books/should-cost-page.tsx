'use client'

// Should-cost (V2 Phase 3g): what a unit should cost line by line at the
// prices named on each line, beside what the job it is tied to was charged
// per unit; each sheet downloads as CSV (RFC 4180).

import { useState } from 'react'
import { Button, Callout, Card, ErrorCard, KeyValue } from '@/components/lcapix/ds'
import { booksDate, booksMoney, booksNumber, booksRate, isZeroText } from '@/lib/books/format'
import { BooksFrame } from './books-frame'
import { BooksSection, words } from './books-shared'
import { BooksTable } from './books-table'
import { downloadFromBooks } from './use-books-action'
import { useBooksApi } from './use-books-api'

type Line = { name: string; unit: string; price: string; amount: string; source: string; section: string; quantity: string; kg_co2e: string | null }
type Sheet = {
  sheet_id: number
  name: string
  unit: string
  as_of: string
  job_id: number | null
  cost: string
  lines: Line[]
  actual: Array<{ currency: string; job_cost: string; per_unit: string; quantity: string; margin_final: boolean; against_should_cost: string }>
  kg_co2e: { counted: string; uncounted_lines: string[] }
  warnings: string[]
  by_section: Record<string, string>
}

export function ShouldCostPage() {
  const sheets = useBooksApi<{ sheets: Sheet[] }>('/api/books/should-cost')
  const [failed, setFailed] = useState<string | null>(null)
  const csv = async (s: Sheet) => {
    setFailed(null)
    try {
      await downloadFromBooks(`/api/books/should-cost/${s.sheet_id}/csv`, `should-cost-${s.sheet_id}.csv`)
    } catch (e: any) {
      setFailed(String(e?.message ?? e))
    }
  }

  return (
    <BooksFrame title="Should-cost" refused={sheets.refused} error={sheets.error} onRetry={sheets.reload} loading={sheets.loading && !sheets.data}>
      {failed && <ErrorCard title="The CSV did not download" cause={failed} />}
      {(sheets.data?.sheets ?? []).length === 0 && (
        <div className="ds-card ds-card-pad">No should-cost sheets yet. A sheet prices a unit line by line, from the plant&apos;s own rates or published market prices.</div>
      )}
      {(sheets.data?.sheets ?? []).map((s) => (
        <BooksSection key={s.sheet_id} title={`${s.name} · per ${s.unit} · prices as of ${booksDate(s.as_of)}`} end={<Button size="small" onClick={() => csv(s)}>Download CSV</Button>}>
          {s.warnings.map((w) => (
            <Callout key={w}>{w}</Callout>
          ))}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16, marginTop: 8 }}>
            <Card>
              <KeyValue
                rows={[
                  ['Should cost', booksRate(s.cost)],
                  ...s.actual.map((a): [string, string] => [
                    `Charged to the job${a.margin_final ? '' : ', so far'}`,
                    `${booksRate(a.per_unit, a.currency)} (${booksMoney(a.job_cost, a.currency)} over ${booksNumber(a.quantity, 0)})`,
                  ]),
                  ...s.actual.map((a): [string, string] => ['Against the should-cost', booksRate(a.against_should_cost, a.currency)]),
                ]}
              />
            </Card>
            <Card>
              <KeyValue
                rows={Object.entries(s.by_section)
                  .filter(([, v]) => !isZeroText(v))
                  .map(([k, v]): [string, string] => [words(k), booksRate(v)])}
              />
            </Card>
          </div>
          <BooksTable
            label={`${s.name}, its lines`}
            empty="No lines."
            head={['Section', 'Line', 'Quantity', 'Price', 'Amount', 'Price source']}
            numeric={[2, 3, 4]}
            rows={s.lines.map((l) => [words(l.section), l.name, `${booksNumber(l.quantity, 4)} ${l.unit}`, booksRate(l.price), booksRate(l.amount), l.source])}
          />
          {s.kg_co2e.uncounted_lines.length > 0 && (
            <p style={{ fontSize: 13, color: 'var(--ds-text-2)', margin: '8px 0 0' }}>
              Carbon: {booksNumber(s.kg_co2e.counted, 3)} kg CO2e counted; uncounted on {s.kg_co2e.uncounted_lines.join(', ')} (no factor on the line).
            </p>
          )}
        </BooksSection>
      ))}
    </BooksFrame>
  )
}
