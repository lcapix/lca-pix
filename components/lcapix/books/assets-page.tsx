'use client'

// Fixed assets (V2 Phase 3e): the register, set beside the ledger's cost and
// accumulated depreciation accounts; the depreciation posted month by month;
// one asset's management schedule by year and, with a MACRS class, its tax
// book. Depreciation runs through a date with one button.

import { useMemo, useState } from 'react'
import { Button, Callout, ErrorCard, SavedLine } from '@/components/lcapix/ds'
import { booksDate, booksMoney, isZeroText, sumText } from '@/lib/books/format'
import { BooksFrame } from './books-frame'
import { BooksSection, Field, FormRow, useBooksNames, words } from './books-shared'
import { BooksTable } from './books-table'
import { useBooksAction } from './use-books-action'
import { useBooksApi } from './use-books-api'

type Asset = {
  asset_id: number
  asset_name: string
  tag: string | null
  acquired_on: string
  cost: string
  method: string
  life_months: number | null
  total_units: number | null
  units_name: string | null
  macrs_class: string | null
  status: string
  accumulated: string
  net_book_value: string
  depreciated_through: string | null
}
type Recon = { account_id: number; what: string; register: string; ledger: string; difference: string }
type Posted = { period_end: string; entry_id: number; assets: number; total: string }
type Detail = {
  asset: Asset
  management: Array<{ period_start: string; period_end: string; amount: string; cumulative: string; posted: boolean }>
  tax: null | {
    macrs_class: string
    convention: string
    source: string
    mid_quarter_applies: boolean
    schedule: Array<{ tax_year: number; percent: string; amount: string }> | null
    note: string | null
  }
}

const life = (a: Asset) =>
  a.method === 'straight_line' ? `straight line, ${a.life_months} months` : `by usage, ${a.total_units ?? '–'} ${a.units_name ?? 'units'}`

export function AssetsPage() {
  const list = useBooksApi<{ assets: Asset[]; reconciliation: Recon[] }>('/api/books/assets')
  const posted = useBooksApi<{ depreciation: Posted[] }>('/api/books/depreciation-runs')
  const names = useBooksNames()
  const [picked, setPicked] = useState<number | null>(null)
  const detail = useBooksApi<Detail>(picked ? `/api/books/assets/${picked}` : null)
  const [through, setThrough] = useState('')
  const action = useBooksAction<{ run: { entries: Array<{ total: string }> } }>()
  const [done, setDone] = useState<string | null>(null)
  const off = (list.data?.reconciliation ?? []).filter((r) => !isZeroText(r.difference))

  const run = async () => {
    setDone(null)
    const r = await action.run('/api/books/depreciation-runs', 'POST', { through })
    if (r.ok) {
      const n = r.body.run.entries.length
      setDone(n ? `Posted ${n} month${n === 1 ? '' : 's'} of depreciation, ${booksMoney(sumText(r.body.run.entries.map((e) => e.total)))}.` : `Nothing was due through ${booksDate(through)}.`)
      await Promise.all([list.reload(), posted.reload()])
    }
  }

  const byYear = useMemo(() => {
    const years = new Map<string, { amounts: string[]; posted: number; months: number }>()
    for (const m of detail.data?.management ?? []) {
      const y = m.period_end.slice(0, 4)
      const cur = years.get(y) ?? { amounts: [], posted: 0, months: 0 }
      cur.amounts.push(m.amount)
      cur.months += 1
      if (m.posted) cur.posted += 1
      years.set(y, cur)
    }
    return [...years.entries()]
  }, [detail.data])

  return (
    <BooksFrame title="Fixed assets" refused={list.refused} error={list.error} onRetry={list.reload} loading={list.loading && !list.data}>
      {(list.data?.reconciliation ?? []).length > 0 &&
        (off.length ? (
          <Callout lead="The register and the ledger disagree.">
            {off.map((r) => `${names.account(r.account_id)} (${r.what}): register ${booksMoney(r.register)}, ledger ${booksMoney(r.ledger)}`).join('; ')}.
          </Callout>
        ) : (
          <Callout tone="info" lead="The register agrees with the ledger.">
            {(list.data?.reconciliation ?? []).map((r) => `${names.account(r.account_id)} holds ${booksMoney(r.ledger)}, the ${words(r.what)} on the register`).join('; ')}.
          </Callout>
        ))}

      <BooksSection title="Run depreciation">
        <FormRow>
          <Field label="Through">{(id) => <input id={id} type="date" className="ds-input" value={through} onChange={(e) => setThrough(e.target.value)} />}</Field>
          <Button variant="primary" onClick={run} busy={action.busy} disabled={!through} disabledReason={!through ? 'Pick the last day to depreciate to' : undefined}>
            Run depreciation
          </Button>
        </FormRow>
        {action.error && <ErrorCard title="Depreciation did not run" cause={action.error} />}
        {done && <SavedLine>{done}</SavedLine>}
      </BooksSection>

      <BooksSection title="Register">
        <BooksTable
          empty="No fixed assets yet. An asset above the capitalisation threshold comes in from its bill, or as an opening balance."
          head={['Asset', 'Acquired', 'Cost', 'Method', 'Accumulated', 'Net book value', 'Depreciated through', 'Status', '']}
          numeric={[2, 4, 5]}
          rows={(list.data?.assets ?? []).map((a) => [
            `${a.asset_name}${a.tag ? ` (${a.tag})` : ''}`,
            booksDate(a.acquired_on),
            booksMoney(a.cost),
            `${life(a)}${a.macrs_class ? `; MACRS ${a.macrs_class}` : ''}`,
            booksMoney(a.accumulated),
            booksMoney(a.net_book_value),
            booksDate(a.depreciated_through),
            words(a.status),
            <Button key="s" size="small" onClick={() => setPicked(a.asset_id)} aria-pressed={picked === a.asset_id}>
              Schedule
            </Button>,
          ])}
        />
      </BooksSection>

      {picked && detail.data && (
        <BooksSection title={`Schedule · ${detail.data.asset.asset_name}`}>
          <BooksTable
            label="Management book by year"
            empty="No schedule."
            head={['Year', 'Months', 'Depreciation', 'Posted']}
            numeric={[1, 2]}
            rows={byYear.map(([y, v]) => [y, v.months, booksMoney(sumText(v.amounts)), v.posted === v.months ? 'all' : v.posted ? `${v.posted} of ${v.months} months` : 'not yet'])}
          />
          {detail.data.tax &&
            (detail.data.tax.schedule ? (
              <BooksTable
                label={`Tax book, MACRS ${detail.data.tax.macrs_class}, ${detail.data.tax.convention} (${detail.data.tax.source})`}
                empty="No tax schedule."
                head={['Tax year', 'Rate', 'Deduction']}
                numeric={[1, 2]}
                rows={detail.data.tax.schedule.map((r) => [r.tax_year, `${r.percent}%`, booksMoney(r.amount)])}
              />
            ) : (
              <Callout lead="The tax book is the accountant's.">{detail.data.tax.note}</Callout>
            ))}
        </BooksSection>
      )}

      <BooksSection title="Depreciation posted">
        <BooksTable
          empty="No depreciation posted yet."
          head={['Month ending', 'Assets', 'Amount']}
          numeric={[1, 2]}
          rows={(posted.data?.depreciation ?? []).map((d) => [booksDate(d.period_end), d.assets, booksMoney(d.total)])}
        />
      </BooksSection>
    </BooksFrame>
  )
}
