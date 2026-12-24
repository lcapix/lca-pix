'use client'

// Stock (V2 Phase 3d): what is on hand at its moving average cost, each
// inventory account set beside the stock on it (they agree, or the page says
// by how much), every move with what it left, and the items. Carbon received
// without a figure stays uncounted, never zero. Phase 10a (interim,
// redesigned under D7): items and locations added; stock received with its
// value and carbon (freight spread over the lines); stock issued to a job or a
// cost centre, scrapped, counted, returned, or a customer's material in and out.

import { useMemo } from 'react'
import { Callout } from '@/components/lcapix/ds'
import { booksDate, booksMoney, booksNumber, booksRate, isZeroText } from '@/lib/books/format'
import { ActionForm, useOptions } from './action-form'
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
type Dated = { value: string; per_unit: string; source: string } | null
// LNK-6: price and factor are the item's own dated histories (the ones the Library and the products read), in force today.
type Item = { item_id: number; item_name: string; sku: string | null; stock_unit: string; owner: string; kg_co2e_per_unit: string | null; carbon_source: string | null; is_active: boolean; price?: Dated; factor?: Dated }
type Location = { location_id: number; location_name: string }
type Job = { job_id: number; job_number: string }

export function StockPage() {
  const hand = useBooksApi<{ stock: OnHand[]; reconciliation: Recon[] }>('/api/books/stock-on-hand')
  const moves = useBooksApi<{ moves: Move[] }>('/api/books/stock-moves')
  const items = useBooksApi<{ items: Item[] }>('/api/books/stock-items')
  // The items table lists what the plant keeps in stock (UI-1); the receipt picker still offers every item.
  const stocked = useBooksApi<{ items: Item[] }>('/api/books/stock-items?stocked=1')
  const locations = useBooksApi<{ locations: Location[] }>('/api/books/stock-locations')
  const jobs = useBooksApi<{ jobs: Job[] }>('/api/books/jobs')
  const names = useBooksNames()
  const itemName = useMemo(() => new Map((items.data?.items ?? []).map((i) => [i.item_id, i])), [items.data])
  const place = useMemo(() => new Map((locations.data?.locations ?? []).map((l) => [l.location_id, l.location_name])), [locations.data])
  const job = useMemo(() => new Map((jobs.data?.jobs ?? []).map((j) => [j.job_id, j.job_number])), [jobs.data])
  const off = (hand.data?.reconciliation ?? []).filter((r) => !isZeroText(r.difference))
  const itemOpts = (items.data?.items ?? []).filter((i) => i.is_active).map((i) => ({ value: String(i.item_id), label: `${i.item_name} (${i.stock_unit})` }))
  const placeOpts = (locations.data?.locations ?? []).map((l) => ({ value: String(l.location_id), label: l.location_name }))
  const jobOpts = (jobs.data?.jobs ?? []).map((j) => ({ value: String(j.job_id), label: j.job_number }))
  const centreOpts = useOptions<{ cost_center_id: number; code: string; center_name: string }>('/api/books/cost-centers', 'cost_centers', (c) => ({
    value: String(c.cost_center_id),
    label: `${c.code} ${c.center_name}`,
  }))
  const vendorOpts = useOptions<{ id: number; name: string }>('/api/books/vendors', 'vendors', (v) => ({ value: String(v.id), label: v.name }))
  const customerOpts = useOptions<{ id: number; name: string }>('/api/books/customers', 'customers', (c) => ({ value: String(c.id), label: c.name }))
  const reloadStock = () => Promise.all([hand.reload(), moves.reload(), stocked.reload()])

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
            place.get(s.location_id) ?? 'not known',
            `${booksNumber(s.quantity, 2)} ${s.unit}${s.below_zero ? ' (below zero)' : ''}`,
            booksMoney(s.value),
            `${booksRate(s.average_cost)} per ${s.unit}`,
            isZeroText(s.uncounted_quantity) ? `${booksNumber(s.kg_co2e, 1)} kg CO2e` : `uncounted for ${booksNumber(s.uncounted_quantity, 2)} ${s.unit}`,
            booksDate(s.last_move),
          ])}
        />
      </BooksSection>

      <BooksSection title="Receive stock">
        <ActionForm
          note="Each line's value as billed, in the item's stock unit or the unit it is bought in; its carbon from the supplier's own figure, else the item's factor, else left uncounted. Freight-in is spread over the lines."
          url="/api/books/stock-receipts"
          submitLabel="Receive it"
          fields={[
            { name: 'move_date', label: 'Received on', kind: 'date', required: true },
            { name: 'location_id', label: 'Location', kind: 'id', options: placeOpts, required: true },
            { name: 'vendor_id', label: 'Vendor', kind: 'id', options: vendorOpts.options },
            { name: 'receipt_ref', label: 'Receipt or packing slip' },
            { name: 'freight.amount', label: 'Freight-in', kind: 'money' },
            {
              name: 'freight.basis',
              label: 'Spread freight by',
              kind: 'select',
              options: [
                { value: 'value', label: 'value' },
                { value: 'quantity', label: 'quantity' },
              ],
            },
          ]}
          lines={{
            name: 'lines',
            label: 'Lines',
            fields: [
              { name: 'item_id', label: 'Item', kind: 'id', options: itemOpts, required: true, width: 240 },
              { name: 'quantity', label: 'Quantity', kind: 'number', required: true },
              { name: 'unit', label: 'Unit', width: 90 },
              { name: 'amount', label: 'Value', kind: 'money', required: true },
              { name: 'kg_co2e', label: 'kg CO2e', kind: 'number' },
              { name: 'carbon_source', label: 'Carbon source', width: 220 },
            ],
          }}
          onDone={async () => {
            await reloadStock()
            return 'Stock received.'
          }}
        />
      </BooksSection>

      <BooksSection title="Move stock">
        <ActionForm
          note="An issue goes to a job (work in process) or a cost centre; a count gives what is on the shelf. A customer's material only comes in from its customer and goes back."
          url="/api/books/stock-moves"
          submitLabel="Record the move"
          fields={[
            {
              name: 'kind',
              label: 'Move',
              kind: 'select',
              required: true,
              options: [
                { value: 'issue', label: 'issue' },
                { value: 'scrap', label: 'scrap' },
                { value: 'count', label: 'count (on the shelf)' },
                { value: 'return', label: 'return to vendor' },
                { value: 'customer_in', label: "customer's material in" },
                { value: 'customer_out', label: "customer's material out" },
              ],
            },
            { name: 'move_date', label: 'Date', kind: 'date', required: true },
            { name: 'item_id', label: 'Item', kind: 'id', options: itemOpts, required: true, width: 240 },
            { name: 'location_id', label: 'Location', kind: 'id', options: placeOpts, required: true },
            { name: 'quantity', label: 'Quantity', kind: 'number', required: true },
            { name: 'unit', label: 'Unit', width: 90 },
            { name: 'job_id', label: 'Job', kind: 'id', options: jobOpts },
            { name: 'cost_center_id', label: 'Cost centre', kind: 'id', options: centreOpts.options },
            { name: 'vendor_id', label: 'Vendor (a return)', kind: 'id', options: vendorOpts.options },
            { name: 'memo', label: 'Memo', width: 220 },
            { name: 'override_reason', label: 'Reason, for a closed month' },
          ]}
          onDone={async () => {
            await reloadStock()
            return 'Move recorded.'
          }}
        />
      </BooksSection>

      <BooksSection title="Moves">
        <BooksTable
          empty="No stock moves yet."
          head={['Date', 'Item', 'Move', 'Quantity', 'Value', 'On hand after', 'Value after', 'Average after']}
          numeric={[3, 4, 5, 6, 7]}
          rows={(moves.data?.moves ?? []).map((m) => [
            booksDate(m.move_date),
            itemName.get(m.item_id)?.item_name ?? 'an item not listed',
            `${words(m.kind)}${m.job_id ? ` to ${job.get(m.job_id) ?? 'a job not listed'}` : ''}${m.negative_stock ? ' (below zero)' : ''}`,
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
          head={['Item', 'Unit', 'Owner', 'Price', 'Carbon per unit']}
          rows={(stocked.data?.items ?? []).map((i) => [
            `${i.item_name}${i.sku ? ` (${i.sku})` : ''}${i.is_active ? '' : ' (retired)'}`,
            i.stock_unit,
            i.owner === 'plant' ? 'the plant' : 'a customer',
            i.price ? `${booksRate(i.price.value)} per ${i.price.per_unit} (${i.price.source})` : 'not given',
            i.factor
              ? `${booksNumber(i.factor.value, 4)} kg CO2e per ${i.factor.per_unit} (${i.factor.source})`
              : i.kg_co2e_per_unit === null ? 'not given: received stock stays uncounted' : `${booksNumber(i.kg_co2e_per_unit, 4)} kg CO2e (${i.carbon_source ?? 'no source'})`,
          ])}
        />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 12 }}>
          <ActionForm
            title="Add an item"
            note="A carbon figure per unit comes with its source (an EPD, a dataset, the supplier); a customer's material names its customer and is never valued."
            url="/api/books/stock-items"
            submitLabel="Add the item"
            fields={[
              { name: 'item_name', label: 'Name', required: true },
              { name: 'sku', label: 'SKU', width: 120 },
              { name: 'stock_unit', label: 'Stock unit', required: true, width: 100, placeholder: 'kg' },
              { name: 'purchase_unit', label: 'Bought in', width: 100 },
              { name: 'stock_per_purchase', label: 'Stock units per purchase unit', kind: 'number' },
              {
                name: 'owner',
                label: 'Owner',
                kind: 'select',
                options: [
                  { value: 'plant', label: 'the plant' },
                  { value: 'customer', label: 'a customer' },
                ],
              },
              { name: 'customer_id', label: 'Customer', kind: 'id', options: customerOpts.options },
              { name: 'kg_co2e_per_unit', label: 'kg CO2e per unit', kind: 'number' },
              { name: 'carbon_source', label: 'Carbon source', width: 220 },
            ]}
            onDone={async () => {
              await Promise.all([items.reload(), stocked.reload()])
              return 'Item added.'
            }}
          />
          <ActionForm
            title="Add a location"
            url="/api/books/stock-locations"
            submitLabel="Add the location"
            fields={[
              { name: 'location_name', label: 'Name', required: true },
              { name: 'cost_center_id', label: 'Cost centre', kind: 'id', options: centreOpts.options },
            ]}
            onDone={async () => {
              await locations.reload()
              return 'Location added.'
            }}
          />
        </div>
      </BooksSection>
    </BooksFrame>
  )
}
