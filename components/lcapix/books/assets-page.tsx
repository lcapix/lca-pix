'use client'

// Fixed assets (V2 Phase 3e): the register, set beside the ledger's cost and
// accumulated depreciation accounts; the depreciation posted month by month;
// one asset's management schedule by year and, with a MACRS class, its tax
// book. Depreciation runs through a date with one button. Phase 10a
// (interim, redesigned under D7): an asset added from its bill; disposed of
// (its part month, the cost and depreciation off, proceeds in, a gain or a
// loss); its maintenance logged; its usage recorded when it is depreciated by it.

import { useMemo, useState } from 'react'
import { Button, Callout, ErrorCard, SavedLine } from '@/components/lcapix/ds'
import { booksDate, booksMoney, isZeroText, sumText } from '@/lib/books/format'
import { ActionForm, useOptions } from './action-form'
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
  a.method === 'straight_line'
    ? `straight line, ${a.life_months} months`
    : a.method === 'macrs'
      ? 'tax book only, from its asset list'
      : `by usage, ${a.total_units ?? '–'} ${a.units_name ?? 'units'}`

export function AssetsPage() {
  const list = useBooksApi<{ assets: Asset[]; reconciliation: Recon[] }>('/api/books/assets')
  const posted = useBooksApi<{ depreciation: Posted[] }>('/api/books/depreciation-runs')
  const names = useBooksNames()
  const [picked, setPicked] = useState<number | null>(null)
  const [acting, setActing] = useState<{ kind: 'dispose' | 'maintenance' | 'usage'; asset: Asset } | null>(null)
  const accountOpts = useOptions<{ account_id: number; account_number: string; account_name: string }>('/api/books/accounts', 'accounts', (a) => ({
    value: String(a.account_id),
    label: `${a.account_number} ${a.account_name}`,
  }))
  const centreOpts = useOptions<{ cost_center_id: number; code: string; center_name: string }>('/api/books/cost-centers', 'cost_centers', (c) => ({
    value: String(c.cost_center_id),
    label: `${c.code} ${c.center_name}`,
  }))
  const billOpts = useOptions<{ bill_id: number; number: string; vendor_name: string }>('/api/books/bills', 'bills', (b) => ({ value: String(b.bill_id), label: `${b.number}, ${b.vendor_name}` }))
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
            <div key="s" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <Button size="small" onClick={() => setPicked(a.asset_id)} aria-pressed={picked === a.asset_id}>
                Schedule
              </Button>
              {a.status !== 'disposed' && (
                <>
                  <Button size="small" onClick={() => setActing({ kind: 'maintenance', asset: a })} aria-label={`Log maintenance on ${a.asset_name}`}>
                    Maintenance
                  </Button>
                  {a.method === 'units' && (
                    <Button size="small" onClick={() => setActing({ kind: 'usage', asset: a })} aria-label={`Record usage of ${a.asset_name}`}>
                      Usage
                    </Button>
                  )}
                  <Button size="small" onClick={() => setActing({ kind: 'dispose', asset: a })} aria-label={`Dispose of ${a.asset_name}`}>
                    Dispose
                  </Button>
                </>
              )}
            </div>,
          ])}
        />
        {acting?.kind === 'dispose' && (
          <ActionForm
            title={`Dispose of ${acting.asset.asset_name}`}
            note="Depreciation to the day is posted first; the cost and its depreciation come off, the proceeds go to the account you name, and the rest is a gain or a loss."
            url={`/api/books/assets/${acting.asset.asset_id}/dispose`}
            submitLabel="Dispose of it"
            fields={[
              { name: 'disposed_on', label: 'Disposed on', kind: 'date', required: true },
              { name: 'proceeds', label: 'Proceeds', kind: 'money', required: true, initial: '0.00' },
              { name: 'proceeds_account_id', label: 'Proceeds went to', kind: 'id', options: accountOpts.options, width: 240 },
              { name: 'gain_loss_account_id', label: 'Gain or loss account', kind: 'id', options: accountOpts.options, width: 240 },
              { name: 'override_reason', label: 'Reason, for a closed month' },
            ]}
            onCancel={() => setActing(null)}
            onDone={async () => {
              setActing(null)
              await Promise.all([list.reload(), posted.reload()])
              return `${acting.asset.asset_name} disposed of.`
            }}
          />
        )}
        {acting?.kind === 'maintenance' && (
          <ActionForm
            title={`Log maintenance on ${acting.asset.asset_name}`}
            url={`/api/books/assets/${acting.asset.asset_id}/maintenance`}
            submitLabel="Log it"
            fields={[
              { name: 'performed_on', label: 'Done on', kind: 'date', required: true },
              {
                name: 'kind',
                label: 'Kind',
                kind: 'select',
                required: true,
                options: [
                  { value: 'preventive', label: 'preventive' },
                  { value: 'corrective', label: 'corrective' },
                  { value: 'inspection', label: 'inspection' },
                ],
              },
              { name: 'description', label: 'What was done', required: true, width: 300 },
              { name: 'downtime_hours', label: 'Downtime (h)', kind: 'number' },
              { name: 'bill_id', label: 'Its bill', kind: 'id', options: billOpts.options, width: 240 },
            ]}
            onCancel={() => setActing(null)}
            onDone={() => {
              setActing(null)
              return 'Maintenance logged.'
            }}
          />
        )}
        {acting?.kind === 'usage' && (
          <ActionForm
            title={`Record ${acting.asset.units_name ?? 'usage'} for ${acting.asset.asset_name}`}
            note="Its depreciation for the span is posted by the next depreciation run."
            url={`/api/books/assets/${acting.asset.asset_id}/usage`}
            submitLabel="Record it"
            fields={[
              { name: 'period_start', label: 'From', kind: 'date', required: true },
              { name: 'period_end', label: 'To', kind: 'date', required: true },
              { name: 'units', label: acting.asset.units_name ?? 'Units', kind: 'number', required: true },
              { name: 'source', label: 'Source', required: true, width: 280 },
            ]}
            onCancel={() => setActing(null)}
            onDone={async () => {
              setActing(null)
              await list.reload()
              return 'Usage recorded.'
            }}
          />
        )}
        <ActionForm
          title="Add an asset"
          note="At or above the capitalisation threshold (the books' settings). Its purchase posts through its bill, with a line coded to the asset's cost account. Straight line takes a life in months; by usage, the expected units and their name."
          url="/api/books/assets"
          submitLabel="Add the asset"
          fields={[
            { name: 'asset_name', label: 'Name', required: true, width: 240 },
            { name: 'tag', label: 'Tag', width: 110 },
            { name: 'bill_id', label: 'Its bill', kind: 'id', options: billOpts.options, width: 240 },
            { name: 'acquired_on', label: 'Acquired', kind: 'date', required: true },
            { name: 'placed_in_service', label: 'In service', kind: 'date' },
            { name: 'cost', label: 'Cost', kind: 'money', required: true },
            { name: 'salvage', label: 'Salvage', kind: 'money' },
            {
              name: 'method',
              label: 'Method',
              kind: 'select',
              required: true,
              options: [
                { value: 'straight_line', label: 'straight line' },
                { value: 'units', label: 'by usage' },
              ],
            },
            { name: 'life_months', label: 'Life (months)', kind: 'number' },
            { name: 'total_units', label: 'Expected units', kind: 'number' },
            { name: 'units_name', label: 'Units are', width: 100, placeholder: 'h' },
            {
              name: 'macrs_class',
              label: 'MACRS class',
              kind: 'select',
              options: [
                { value: '5-year', label: '5-year' },
                { value: '7-year', label: '7-year' },
              ],
            },
            { name: 'practical_hours_per_year', label: 'Practical hours a year', kind: 'number' },
            { name: 'cost_center_id', label: 'Cost centre', kind: 'id', options: centreOpts.options },
          ]}
          onDone={async () => {
            await list.reload()
            return 'Asset added.'
          }}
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
