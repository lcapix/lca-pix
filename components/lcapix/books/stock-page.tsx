'use client'

// Stock (V2 Phase 3d): what is on hand at its moving average cost, each
// inventory account set beside the stock on it (they agree, or the page says
// by how much), every move with what it left, and the items. Carbon received
// without a figure stays uncounted, never zero.

import { useMemo } from 'react'
import { Callout } from '@/components/lcapix/ds'
import { booksDate, booksMoney, booksNumber, booksRate, isZeroText } from '@/lib/books/format'
import { BooksFrame } from './books-frame'
import { BooksSection, useBooksNames, words } from './books-shared'
import { BooksTable } from './books-table'
import { useBooksApi } from './use-books-api'

type OnHand = {
  item_id: number
  item_name: string
  unit: string
  customer_owned: boolean
  location_id: number
  quantity: string
  value: string
  kg_co2e: string
  uncounted_quantity: string
  average_cost: string
  below_zero: boolean
  last_move: string | null
}
type Recon = { account_id: number; stock_value: string; ledger_balance: string; difference: string }
type Move = {
  move_id: number
  item_id: number
  location_id: number
  move_date: string
  kind: string
  quantity: string
  value: string
  job_id: number | null
  negative_stock: boolean
  after: { quantity: string; value: string; average_cost: string }
}
type Item = { item_id: number; item_name: string; sku: string | null; stock_unit: string; owner: string; kg_co2e_per_unit: string | null; carbon_source: string | null; is_active: boolean }
type Location = { location_id: number; location_name: string }
type Job = { job_id: number; job_number: string }

export function StockPage() {
  const hand = useBooksApi<{ stock: OnHand[]; reconciliation: Recon[] }>('/api/books/stock-on-hand')
  const moves = useBooksApi<{ moves: Move[] }>('/api/books/stock-moves')
  const items = useBooksApi<{ items: Item[] }>('/api/books/stock-items')
  const locations = useBooksApi<{ locations: Location[] }>('/api/books/stock-locations')
  const jobs = useBooksApi<{ jobs: Job[] }>('/api/books/jobs')
  const names = useBooksNames()
  const itemName = useMemo(() => new Map((items.data?.items ?? []).map((i) => [i.item_id, i])), [items.data])
  const place = useMemo(() => new Map((locations.data?.locations ?? []).map((l) => [l.location_id, l.location_name])), [locations.data])
  const job = useMemo(() => new Map((jobs.data?.jobs ?? []).map((j) => [j.job_id, j.job_number])), [jobs.data])
  const off = (hand.data?.reconciliation ?? []).filter((r) => !isZeroText(r.difference))

  return (
    <BooksFrame title="Stock" refused={hand.refused} error={hand.error} onRetry={hand.reload} loading={hand.loading && !hand.data}>
      {(hand.data?.reconciliation ?? []).length > 0 &&
        (off.length ? (
          <Callout lead="Stock and the ledger disagree.">
            {off.map((r) => `${names.account(r.account_id)}: stock ${booksMoney(r.stock_value)}, ledger ${booksMoney(r.ledger_balance)}`).join('; ')}.
          </Callout>
        ) : (
          <Callout tone="info" lead="Stock agrees with the ledger.">
            {(hand.data?.reconciliation ?? []).map((r) => `${names.account(r.account_id)} holds ${booksMoney(r.ledger_balance)}, the stock on it`).join('; ')}.
          </Callout>
        ))}

      <BooksSection title="On hand">
        <BooksTable
          empty="Nothing on hand. Stock comes in on a receipt against a bill or a purchase order."
          head={['Item', 'Location', 'Quantity', 'Value', 'Average cost', 'Carbon', 'Last move']}
          numeric={[2, 3, 4]}
          rows={(hand.data?.stock ?? []).map((s) => [
            `${s.item_name}${s.customer_owned ? ' (the customer’s)' : ''}`,
            place.get(s.location_id) ?? `location ${s.location_id}`,
            `${booksNumber(s.quantity, 2)} ${s.unit}${s.below_zero ? ' (below zero)' : ''}`,
            booksMoney(s.value),
            booksRate(s.average_cost),
            isZeroText(s.uncounted_quantity) ? `${booksNumber(s.kg_co2e, 1)} kg CO2e` : `uncounted for ${booksNumber(s.uncounted_quantity, 2)} ${s.unit}`,
            booksDate(s.last_move),
          ])}
        />
      </BooksSection>

      <BooksSection title="Moves">
        <BooksTable
          empty="No stock moves yet."
          head={['Date', 'Item', 'Move', 'Quantity', 'Value', 'On hand after', 'Value after', 'Average after']}
          numeric={[3, 4, 5, 6, 7]}
          rows={(moves.data?.moves ?? []).map((m) => [
            booksDate(m.move_date),
            itemName.get(m.item_id)?.item_name ?? `item ${m.item_id}`,
            `${words(m.kind)}${m.job_id ? ` to ${job.get(m.job_id) ?? `job ${m.job_id}`}` : ''}${m.negative_stock ? ' (below zero)' : ''}`,
            booksNumber(m.quantity, 2),
            booksMoney(m.value),
            booksNumber(m.after.quantity, 2),
            booksMoney(m.after.value),
            booksRate(m.after.average_cost),
          ])}
        />
      </BooksSection>

      <BooksSection title="Items">
        <BooksTable
          empty="No stock items yet."
          head={['Item', 'Unit', 'Owner', 'Carbon per unit']}
          rows={(items.data?.items ?? []).map((i) => [
            `${i.item_name}${i.sku ? ` (${i.sku})` : ''}${i.is_active ? '' : ' (retired)'}`,
            i.stock_unit,
            i.owner === 'plant' ? 'the plant' : 'a customer',
            i.kg_co2e_per_unit === null ? 'not given: received stock stays uncounted' : `${booksNumber(i.kg_co2e_per_unit, 4)} kg CO2e (${i.carbon_source ?? 'no source'})`,
          ])}
        />
      </BooksSection>
    </BooksFrame>
  )
}
