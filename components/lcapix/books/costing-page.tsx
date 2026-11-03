'use client'

// Rates and allocation (V2 Phase 3a to 3c): the latest allocation run, which
// must leave nothing out of the ledger, with each production centre's
// activity rate; the rules and capacities it ran on; the rate cards. A run
// for a period is one button. Phase 10a (interim, redesigned under D7): rules,
// capacities, rate cards and their new versions added here.

import { useState } from 'react'
import { Button, Callout, ErrorCard, SavedLine } from '@/components/lcapix/ds'
import { booksDate, booksMoney, booksNumber, booksRate, booksShare, isZeroText } from '@/lib/books/format'
import { ActionForm, useOptions, type FieldDef } from './action-form'
import { BooksFrame } from './books-frame'
import { BooksSection, Field, FormRow, useBooksNames, words } from './books-shared'
import { BooksTable } from './books-table'
import { useBooksAction } from './use-books-action'
import { useBooksApi } from './use-books-api'

type Part = { part_kind: string; band: string | null; price: string; per_unit: string; note: string | null }
type RateCard = {
  rate_card_id: number
  card_kind: string
  card_name: string
  occupation_code: string | null
  versions: Array<{ version_id: number; valid_from: string; valid_to: string | null; currency: string; source: string; parts: Part[] }>
}
type Capacity = { capacity_id: number; cost_center_id: number; driver: string; valid_from: string; valid_to: string | null; practical_capacity: number; per_months: number; source: string }
type Rule = {
  rule_id: number
  basis: string
  run_order: number
  rule_name: string
  from_center_id: number
  account_ids: number[] | null
  key_kind: string
  key_source: string
  is_active: boolean
  shares: Array<{ to_center_id: number; key_quantity: number }>
}
type Rate = { pool: string; rate: string | null; used: number; driver: string; currency: string; used_cost: string; unused_cost: string; cost_center_id: number; practical_capacity: number }
type Recon = { ledger: string; currency: string; allocated: string; difference: string }
type Run = {
  run_id: number
  basis: string
  period_from: string
  period_to: string
  reconciled: boolean
  run_at: string
  result: {
    lines: Array<{ amount: string; currency: string; account_id: number; cost_center_id: number }>
    activity_rates: Rate[]
    reconciliation: Recon[]
  }
}

const VERSION_FIELDS: FieldDef[] = [
  { name: 'valid_from', label: 'Valid from', kind: 'date', required: true },
  { name: 'valid_to', label: 'Valid to', kind: 'date' },
  { name: 'currency', label: 'Currency', width: 80, placeholder: 'the books\' own' },
  { name: 'source', label: 'Where the prices are published', required: true, width: 300 },
  { name: 'source_url', label: 'Its address', width: 260 },
]
const PART_FIELDS: FieldDef[] = [
  {
    name: 'part_kind',
    label: 'Part',
    kind: 'select',
    required: true,
    options: ['energy', 'demand', 'fixed', 'fee', 'tax', 'wage', 'burden', 'other'].map((k) => ({ value: k, label: k })),
    width: 120,
  },
  { name: 'band', label: 'Time-of-use band', width: 140 },
  { name: 'price', label: 'Price', kind: 'money', required: true },
  { name: 'per_unit', label: 'Per', required: true, width: 100, placeholder: 'kWh' },
  { name: 'note', label: 'Note', width: 200 },
]

const partText = (p: Part, currency: string) =>
  p.per_unit === 'fraction' ? `${words(p.part_kind)} ${booksShare(p.price, 1)}` : `${words(p.part_kind)} ${booksMoney(p.price, currency)} per ${p.per_unit}`

export function CostingPage() {
  const runs = useBooksApi<{ runs: Run[] }>('/api/books/allocation-runs')
  const rules = useBooksApi<{ rules: Rule[] }>('/api/books/allocation-rules')
  const capacity = useBooksApi<{ capacity: Capacity[] }>('/api/books/capacity')
  const cards = useBooksApi<{ rate_cards: RateCard[] }>('/api/books/rate-cards')
  const names = useBooksNames()
  const centreOpts = useOptions<{ cost_center_id: number; code: string; center_name: string }>('/api/books/cost-centers', 'cost_centers', (c) => ({
    value: String(c.cost_center_id),
    label: `${c.code} ${c.center_name}`,
  }))
  const accountOpts = names.accounts.map((a) => ({ value: String(a.account_id), label: `${a.account_number} ${a.account_name}` }))
  const meterOpts = useOptions<{ meter_id: number; service_kind: string; meter_number: string | null }>('/api/books/meters', 'meters', (m) => ({
    value: String(m.meter_id),
    label: `${m.service_kind}${m.meter_number ? ` ${m.meter_number}` : ''}`,
  }))
  const [versioning, setVersioning] = useState<RateCard | null>(null)
  const latest = runs.data?.runs[0]
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [basis, setBasis] = useState<'cost' | 'carbon'>('cost')
  const action = useBooksAction<{ run: { run_id: number; reconciled: boolean } }>()
  const [done, setDone] = useState<string | null>(null)

  const runAllocation = async () => {
    setDone(null)
    const r = await action.run('/api/books/allocation-runs', 'POST', { basis, period_from: from, period_to: to })
    if (r.ok) {
      setDone(`Allocated ${booksDate(from)} to ${booksDate(to)}${r.body.run.reconciled ? ', nothing left out' : ''}.`)
      await runs.reload()
    }
  }

  return (
    <BooksFrame title="Rates and allocation" refused={runs.refused} error={runs.error} onRetry={runs.reload} loading={runs.loading && !runs.data}>
      <BooksSection title="Run the allocation">
        <FormRow>
          <Field label="From">{(id) => <input id={id} type="date" className="ds-input" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
          <Field label="To">{(id) => <input id={id} type="date" className="ds-input" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
          <Field label="Basis">
            {(id) => (
              <select id={id} className="ds-input" value={basis} onChange={(e) => setBasis(e.target.value as 'cost' | 'carbon')}>
                <option value="cost">Cost</option>
                <option value="carbon">Carbon</option>
              </select>
            )}
          </Field>
          <Button variant="primary" onClick={runAllocation} busy={action.busy} disabled={!from || !to} disabledReason={!from || !to ? 'Pick the period first' : undefined}>
            Run the allocation
          </Button>
        </FormRow>
        {action.error && <ErrorCard title="The allocation did not run" cause={action.error} />}
        {done && <SavedLine>{done}</SavedLine>}
      </BooksSection>

      <BooksSection title={latest ? `Latest run · ${booksDate(latest.period_from)} to ${booksDate(latest.period_to)} · ${latest.basis}` : 'Latest run'}>
        {!latest ? (
          <div className="ds-card ds-card-pad" style={{ marginTop: 8 }}>
            No allocation has run yet. Add the rules below, then run a period.
          </div>
        ) : (
          <>
            {latest.result.reconciliation.map((r) =>
              isZeroText(r.difference) ? (
                <Callout key={r.currency} tone="info" lead="Nothing left out.">
                  The ledger&apos;s {booksMoney(r.ledger, r.currency)} for the period is all allocated, {booksMoney(r.difference, r.currency)} apart.
                </Callout>
              ) : (
                <Callout key={r.currency} lead="The allocation does not reach the ledger.">
                  {booksMoney(r.difference, r.currency)} of the ledger&apos;s {booksMoney(r.ledger, r.currency)} is not allocated. Run the period again.
                </Callout>
              ),
            )}
            <BooksTable
              label="Activity rates"
              empty="No production centre has a capacity in this period, so no activity rate."
              head={['Centre', 'Pool', 'Practical capacity', 'Rate', 'Used, by the ledger', 'Unused capacity']}
              numeric={[1, 2, 3, 4, 5]}
              rows={latest.result.activity_rates.map((a) => [
                names.centre(a.cost_center_id),
                booksMoney(a.pool, a.currency),
                `${booksNumber(a.practical_capacity, 0)} ${a.driver}`,
                a.rate === null ? '–' : `${booksRate(a.rate, a.currency)} per ${a.driver}`,
                booksMoney(a.used_cost, a.currency),
                booksMoney(a.unused_cost, a.currency),
              ])}
            />
            {latest.result.activity_rates.length > 0 && (
              <p style={{ fontSize: 12, color: 'var(--ds-text-2)', margin: '6px 0 0' }}>
                Used counts the hours posted to the ledger on the centre in the period when the run was made, such as payroll hours. Hours charged to jobs are on
                Jobs.
              </p>
            )}
            <BooksTable
              label="Where the costs went"
              empty="The run moved nothing."
              head={['Centre', 'Account', 'Amount']}
              numeric={[2]}
              rows={latest.result.lines.map((l) => [names.centre(l.cost_center_id), names.account(l.account_id), booksMoney(l.amount, l.currency)])}
            />
          </>
        )}
      </BooksSection>

      <BooksSection title="Allocation rules">
        <BooksTable
          empty="No allocation rules yet. A rule moves an account's cost from one centre to others by a key (kWh, hours, floor area)."
          head={['Order', 'Rule', 'From', 'Accounts', 'Key', 'Shares', 'Where the key comes from']}
          numeric={[0]}
          rows={(rules.data?.rules ?? []).map((r) => [
            r.run_order,
            `${r.rule_name}${r.basis === 'carbon' ? ' (carbon)' : ''}${r.is_active ? '' : ' (off)'}`,
            names.centre(r.from_center_id),
            (r.account_ids ?? []).map((a) => names.account(a)).join(', ') || 'all',
            words(r.key_kind),
            r.shares.map((s) => `${names.centre(s.to_center_id)} ${booksNumber(s.key_quantity, 0)}`).join(' · '),
            r.key_source,
          ])}
        />
        <ActionForm
          title="Add an allocation rule"
          note="Moves a centre's cost (or carbon) to others in proportion to a key, with where the key's quantities come from. Name an account to move only it; none moves the centre's whole pool."
          url="/api/books/allocation-rules"
          submitLabel="Add the rule"
          fields={[
            { name: 'basis', label: 'Moves', kind: 'select', options: [{ value: 'cost', label: 'cost' }, { value: 'carbon', label: 'carbon' }], required: true, initial: 'cost' },
            { name: 'run_order', label: 'Order', kind: 'number', required: true, width: 90 },
            { name: 'rule_name', label: 'Name', required: true },
            { name: 'from_center_id', label: 'From centre', kind: 'id', options: centreOpts.options, required: true },
            { name: 'account', label: 'Only this account', kind: 'id', options: accountOpts, width: 240 },
            {
              name: 'key_kind',
              label: 'Key',
              kind: 'select',
              required: true,
              options: ['area', 'headcount', 'kWh', 'peak_share', 'labor_h', 'machine_h', 'fixed_share', 'other'].map((k) => ({ value: k, label: words(k) })),
            },
            { name: 'key_source', label: "Where the key's quantities come from", required: true, width: 300 },
          ]}
          lines={{
            name: 'shares',
            label: 'Shares',
            fields: [
              { name: 'to_center_id', label: 'To centre', kind: 'id', options: centreOpts.options, required: true },
              { name: 'key_quantity', label: 'Key quantity', kind: 'number', required: true },
            ],
          }}
          shape={({ account, ...b }) => ({ ...b, account_ids: account === undefined ? null : [account] })}
          onDone={async () => {
            await rules.reload()
            return 'Rule added.'
          }}
        />
      </BooksSection>

      <BooksSection title="Practical capacity">
        <BooksTable
          empty="No capacity yet. A production centre's practical capacity turns its pool into a rate."
          head={['Centre', 'Valid', 'Capacity', 'Source']}
          numeric={[2]}
          rows={(capacity.data?.capacity ?? []).map((c) => [
            names.centre(c.cost_center_id),
            `${booksDate(c.valid_from)} to ${c.valid_to ? booksDate(c.valid_to) : 'open'}`,
            `${booksNumber(c.practical_capacity, 0)} ${c.driver} per ${c.per_months} months`,
            c.source,
          ])}
        />
        <ActionForm
          title="Add a centre's practical capacity"
          note="What the centre can do in normal running (hours, machine hours, kWh) over a span of months, and where that figure comes from."
          url="/api/books/capacity"
          submitLabel="Add the capacity"
          fields={[
            { name: 'cost_center_id', label: 'Centre', kind: 'id', options: centreOpts.options, required: true },
            { name: 'driver', label: 'Driver', required: true, width: 100, placeholder: 'h' },
            { name: 'practical_capacity', label: 'Practical capacity', kind: 'number', required: true },
            { name: 'per_months', label: 'Over months', kind: 'number', width: 100, initial: '12' },
            { name: 'valid_from', label: 'Valid from', kind: 'date', required: true },
            { name: 'valid_to', label: 'Valid to', kind: 'date' },
            { name: 'source', label: 'Source', required: true, width: 280 },
          ]}
          onDone={async () => {
            await capacity.reload()
            return 'Capacity added.'
          }}
        />
      </BooksSection>

      <BooksSection title="Rate cards">
        <BooksTable
          empty="No rate cards yet. A card holds a labour wage and burden, or a utility's tariff, by the dates it holds for."
          head={['Card', 'Valid', 'Parts', 'Source']}
          rows={(cards.data?.rate_cards ?? []).flatMap((c) =>
            c.versions.map((v) => [
              `${c.card_name}${c.occupation_code ? ` (SOC ${c.occupation_code})` : ''}`,
              `${booksDate(v.valid_from)} to ${v.valid_to ? booksDate(v.valid_to) : 'open'}`,
              v.parts.map((p) => partText(p, v.currency)).join(' · '),
              v.source,
            ]),
          )}
        />
        {(cards.data?.rate_cards ?? []).length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
            {(cards.data?.rate_cards ?? []).map((c) => (
              <Button key={c.rate_card_id} size="small" onClick={() => setVersioning(c)}>
                New version of {c.card_name}
              </Button>
            ))}
          </div>
        )}
        {versioning && (
          <ActionForm
            title={`A new version of ${versioning.card_name}`}
            note="From the date the new prices hold; the books refuse a version that overlaps another."
            url={`/api/books/rate-cards/${versioning.rate_card_id}/versions`}
            submitLabel="Add the version"
            fields={VERSION_FIELDS}
            lines={{ name: 'parts', label: 'Parts', fields: PART_FIELDS }}
            onCancel={() => setVersioning(null)}
            onDone={async () => {
              setVersioning(null)
              await cards.reload()
              return 'Version added.'
            }}
          />
        )}
        <ActionForm
          title="Add a rate card"
          note="A labour card (its wage and burden, for an occupation's SOC code) or a utility tariff (its parts, for a meter), with where the prices are published."
          url="/api/books/rate-cards"
          submitLabel="Add the card"
          fields={[
            {
              name: 'card_kind',
              label: 'Kind',
              kind: 'select',
              required: true,
              options: ['electricity', 'naturalGas', 'water', 'sewerage', 'refuse', 'labor', 'machine', 'other'].map((k) => ({ value: k, label: k })),
            },
            { name: 'card_name', label: 'Name', required: true },
            { name: 'meter_id', label: 'Meter', kind: 'id', options: meterOpts.options },
            { name: 'occupation_code', label: 'SOC code', width: 110, placeholder: '51-4121' },
            ...VERSION_FIELDS.map((f) => ({ ...f, name: `version.${f.name}` })),
          ]}
          lines={{ name: 'parts', label: 'Parts', fields: PART_FIELDS }}
          shape={({ parts, ...b }) => ({ ...b, version: { ...((b.version as object) ?? {}), parts } })}
          onDone={async () => {
            await cards.reload()
            return 'Rate card added.'
          }}
        />
      </BooksSection>
    </BooksFrame>
  )
}
