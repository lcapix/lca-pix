'use client'

// Should-cost (V2 Phase 3g): what a unit should cost line by line at the
// prices named on each line, beside what the job it is tied to was charged
// per unit; each sheet downloads as CSV (RFC 4180). Phase 10a (interim,
// redesigned under D7): a sheet made line by line, each line's price from
// one source: entered with its source, a rate card, an occupation's BLS
// wage, an allocation run's activity rate, an asset's machine-hour rate,
// stock's average cost, or a market price.

import { useState } from 'react'
import { Button, Callout, Card, ErrorCard, KeyValue } from '@/components/lcapix/ds'
import { booksDate, booksMoney, booksNumber, booksRate, isZeroText } from '@/lib/books/format'
import { ActionForm, useOptions } from './action-form'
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
  const cards = useOptions<{ rate_card_id: number; card_name: string }>('/api/books/rate-cards', 'rate_cards', (c) => ({ value: String(c.rate_card_id), label: c.card_name }))
  const runs = useOptions<{ run_id: number; basis: string; period_from: string; period_to: string }>('/api/books/allocation-runs', 'runs', (r) => ({
    value: String(r.run_id),
    label: `run ${r.run_id} (${r.basis}, ${r.period_from} to ${r.period_to})`,
  }))
  const centres = useOptions<{ cost_center_id: number; code: string; center_name: string }>('/api/books/cost-centers', 'cost_centers', (c) => ({
    value: String(c.cost_center_id),
    label: `${c.code} ${c.center_name}`,
  }))
  const assets = useOptions<{ asset_id: number; asset_name: string }>('/api/books/assets', 'assets', (a) => ({ value: String(a.asset_id), label: a.asset_name }))
  const items = useOptions<{ item_id: number; item_name: string }>('/api/books/stock-items', 'items', (i) => ({ value: String(i.item_id), label: i.item_name }))
  const jobs = useOptions<{ job_id: number; job_number: string }>('/api/books/jobs', 'jobs', (j) => ({ value: String(j.job_id), label: j.job_number }))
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
      <BooksSection title="Make a sheet">
        <ActionForm
          note="What one unit should cost, line by line. Each line takes its price from one source; choose the kind and fill that source (a price you enter needs where it comes from)."
          url="/api/books/should-cost"
          submitLabel="Make the sheet"
          fields={[
            { name: 'name', label: 'Name', required: true, width: 260 },
            { name: 'unit', label: 'Per', required: true, width: 120, placeholder: '1 part' },
            { name: 'as_of', label: 'Prices as of', kind: 'date', required: true },
            { name: 'quantity', label: 'Quantity', width: 100 },
            { name: 'job_id', label: 'Beside job', kind: 'id', options: jobs.options },
            { name: 'overhead.fraction', label: 'Overhead (fraction)', width: 120 },
            {
              name: 'overhead.base',
              label: 'Overhead on',
              kind: 'select',
              options: [
                { value: 'conversion', label: 'conversion' },
                { value: 'cost', label: 'all cost' },
              ],
            },
            { name: 'overhead.source', label: "Overhead's source", width: 220 },
            { name: 'margin.fraction', label: 'Margin (fraction)', width: 120 },
            { name: 'margin.source', label: "Margin's source", width: 220 },
          ]}
          lines={{
            name: 'lines',
            label: 'Lines',
            fields: [
              {
                name: 'section',
                label: 'Section',
                kind: 'select',
                required: true,
                options: ['materials', 'labour', 'machine', 'energy', 'logistics'].map((k) => ({ value: k, label: k })),
              },
              { name: 'name', label: 'Line', required: true, width: 200 },
              { name: 'quantity', label: 'Quantity', required: true, width: 110 },
              { name: 'unit', label: 'Unit', required: true, width: 80 },
              {
                name: 'price_kind',
                label: 'Price from',
                kind: 'select',
                required: true,
                options: [
                  { value: 'entered', label: 'entered' },
                  { value: 'rate_card', label: 'a rate card' },
                  { value: 'occupation', label: "an occupation's wage" },
                  { value: 'activity', label: 'an activity rate' },
                  { value: 'asset', label: "an asset's machine-hour rate" },
                  { value: 'stock', label: "stock's average cost" },
                  { value: 'market', label: 'a market price' },
                ],
              },
              { name: 'price', label: 'Entered price', width: 110 },
              { name: 'source', label: "Entered price's source", width: 200 },
              { name: 'rate_card_id', label: 'Rate card', kind: 'id', options: cards.options },
              { name: 'occupation_code', label: 'SOC code', width: 100 },
              { name: 'run_id', label: 'Allocation run', kind: 'id', options: runs.options },
              { name: 'cost_center_id', label: 'Centre', kind: 'id', options: centres.options },
              { name: 'asset_id', label: 'Asset', kind: 'id', options: assets.options },
              { name: 'item_id', label: 'Stock item', kind: 'id', options: items.options },
              {
                name: 'what',
                label: 'Market',
                kind: 'select',
                options: [
                  { value: 'electricity', label: 'electricity' },
                  { value: 'natural_gas', label: 'natural gas' },
                  { value: 'material', label: 'a material' },
                ],
              },
              { name: 'substance', label: 'Material', width: 140 },
              { name: 'kg_co2e_per_unit', label: 'kg CO2e per unit', width: 110 },
              { name: 'carbon_source', label: 'Carbon source', width: 180 },
            ],
          }}
          shape={(b) => {
            const pick = (l: Record<string, unknown>) => {
              const { price_kind, price, source, rate_card_id, occupation_code, run_id, cost_center_id, asset_id, item_id, what, substance, ...rest } = l
              const price_from =
                price_kind === 'entered' ? { kind: 'entered', price, source }
                : price_kind === 'rate_card' ? { kind: 'rate_card', rate_card_id }
                : price_kind === 'occupation' ? { kind: 'occupation', occupation_code }
                : price_kind === 'activity' ? { kind: 'activity', run_id, cost_center_id }
                : price_kind === 'asset' ? { kind: 'asset', asset_id }
                : price_kind === 'stock' ? { kind: 'stock', item_id }
                : { kind: 'market', what, ...(substance ? { substance } : {}) }
              return { ...rest, price_from }
            }
            return { ...b, lines: ((b.lines as Array<Record<string, unknown>>) ?? []).map(pick) }
          }}
          onDone={async () => {
            await sheets.reload()
            return 'Sheet made.'
          }}
        />
      </BooksSection>
    </BooksFrame>
  )
}
