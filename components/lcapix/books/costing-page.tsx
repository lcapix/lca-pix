'use client'

// Rates and allocation (V2 Phase 3a to 3c): the latest allocation run, which
// must leave nothing out of the ledger, with each production centre's
// activity rate; the rules and capacities it ran on; the rate cards. A run
// for a period is one button.

import { useState } from 'react'
import { Button, Callout, ErrorCard, SavedLine } from '@/components/lcapix/ds'
import { booksDate, booksMoney, booksNumber, booksRate, booksShare, isZeroText } from '@/lib/books/format'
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

const partText = (p: Part, currency: string) =>
  p.per_unit === 'fraction' ? `${words(p.part_kind)} ${booksShare(p.price, 1)}` : `${words(p.part_kind)} ${booksMoney(p.price, currency)} per ${p.per_unit}`

export function CostingPage() {
  const runs = useBooksApi<{ runs: Run[] }>('/api/books/allocation-runs')
  const rules = useBooksApi<{ rules: Rule[] }>('/api/books/allocation-rules')
  const capacity = useBooksApi<{ capacity: Capacity[] }>('/api/books/capacity')
  const cards = useBooksApi<{ rate_cards: RateCard[] }>('/api/books/rate-cards')
  const names = useBooksNames()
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
      </BooksSection>
    </BooksFrame>
  )
}
