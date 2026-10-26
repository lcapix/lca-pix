'use client'

// Utility bills, waste and payroll (V2 Phase 10a; interim, redesigned under
// D7): the plant's meters; a utility bill typed in charge by charge (energy,
// demand, fixed, fees, tax) with its service period, or read from the
// utility's Green Button file; hazardous-waste manifests as EPA Form 8700-22
// gives them; and the payroll journal the provider exports, read through a
// column map. Each posts as its route does: a bill to its accounts by the
// meter's kind, a journal as one entry, the same file twice changing nothing.

import { useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { booksDate } from '@/lib/books/format'
import { ActionForm, UploadForm, useOptions, type Opt } from './action-form'
import { BooksFrame } from './books-frame'
import { BooksSection } from './books-shared'
import { BooksTable } from './books-table'
import { useBooksApi } from './use-books-api'

type Meter = { meter_id: number; facility_id: number; cost_center_id: number | null; service_kind: string; utility_name: string | null; account_number: string | null; meter_number: string | null; unit: string; is_active: boolean }
type Manifest = {
  manifest_id: number
  tracking_number: string
  shipped_on: string
  transporter: string | null
  generator_epa_id: string | null
  lines: Array<{ line_no: number; description: string; quantity: number; unit: string; waste_codes: string[] }>
}

const SERVICE_KINDS = ['electricity', 'naturalGas', 'propane', 'water', 'sewerage', 'refuse', 'steam', 'heat', 'air', 'other']
const CHARGE_TYPES = ['energy', 'demand', 'fixed', 'fee', 'tax', 'credit', 'other']
// 40 CFR 262 Appendix, Form 8700-22 instructions: Table I container types, Table II units.
const CONTAINER_TYPES: Opt[] = [
  ['BA', 'BA burlap, cloth, paper or plastic bags'],
  ['CF', 'CF fiber or plastic boxes, cartons, cases'],
  ['CM', 'CM metal boxes, cartons, cases'],
  ['CW', 'CW wooden boxes, cartons, cases'],
  ['CY', 'CY cylinders'],
  ['DF', 'DF fiberboard or plastic drums, barrels, kegs'],
  ['DM', 'DM metal drums, barrels, kegs'],
  ['DT', 'DT dump truck'],
  ['DW', 'DW wooden drums, barrels, kegs'],
  ['HG', 'HG hopper or gondola cars'],
  ['TC', 'TC tank cars'],
  ['TP', 'TP portable tanks'],
  ['TT', 'TT cargo tanks (tank trucks)'],
].map(([value, label]) => ({ value, label }))
const UNITS: Opt[] = [
  ['G', 'G gallons'],
  ['K', 'K kilograms'],
  ['L', 'L liters'],
  ['M', 'M metric tons'],
  ['N', 'N cubic meters'],
  ['P', 'P pounds'],
  ['T', 'T tons'],
  ['Y', 'Y cubic yards'],
].map(([value, label]) => ({ value, label }))

export function IntakePage() {
  const meters = useBooksApi<{ meters: Meter[] }>('/api/books/meters')
  const manifests = useBooksApi<{ manifests: Manifest[] }>('/api/books/manifests')
  const facilities = useOptions<{ facility_id: number; facility_name: string }>('/api/books/facilities', 'facilities', (f) => ({ value: String(f.facility_id), label: f.facility_name }))
  const centres = useOptions<{ cost_center_id: number; code: string; center_name: string }>('/api/books/cost-centers', 'cost_centers', (c) => ({
    value: String(c.cost_center_id),
    label: `${c.code} ${c.center_name}`,
  }))
  const vendors = useOptions<{ id: number; name: string }>('/api/books/vendors', 'vendors', (v) => ({ value: String(v.id), label: v.name }))
  const bills = useOptions<{ bill_id: number; number: string; vendor_name: string }>('/api/books/bills', 'bills', (b) => ({ value: String(b.bill_id), label: `${b.number}, ${b.vendor_name}` }))
  const payroll = useBooksApi<{ payroll_runs: Array<{ payroll_run_id: number; pay_date: string; provider: string | null; hours: number | null; hours_complete: boolean }> }>('/api/books/payroll-runs')
  const [editing, setEditing] = useState<Meter | null>(null)

  const meterOpts: Opt[] = (meters.data?.meters ?? []).filter((m) => m.is_active).map((m) => ({ value: String(m.meter_id), label: `${m.service_kind}${m.meter_number ? ` ${m.meter_number}` : ''}${m.utility_name ? ` · ${m.utility_name}` : ''}` }))
  const facilityName = (id: number) => facilities.options.find((f) => f.value === String(id))?.label ?? `facility ${id}`

  return (
    <BooksFrame title="Utility bills, waste and payroll" refused={meters.refused} error={meters.error} onRetry={meters.reload} loading={meters.loading && !meters.data}>
      <BooksSection title="Meters">
        <BooksTable
          empty="No meters yet. A meter is what a utility bills: one per service and account."
          head={['Service', 'Facility', 'Utility', 'Account', 'Meter', 'Unit', 'Active', '']}
          rows={(meters.data?.meters ?? []).map((m) => [
            m.service_kind,
            facilityName(m.facility_id),
            m.utility_name ?? '–',
            m.account_number ?? '–',
            m.meter_number ?? '–',
            m.unit,
            m.is_active ? 'yes' : 'no',
            <Button key="e" size="small" onClick={() => setEditing(m)}>
              Edit
            </Button>,
          ])}
        />
        {editing && (
          <ActionForm
            title={`Edit the ${editing.service_kind} meter${editing.meter_number ? ` ${editing.meter_number}` : ''}`}
            url={`/api/books/meters/${editing.meter_id}`}
            method="PUT"
            submitLabel="Save the meter"
            fields={[
              { name: 'utility_name', label: 'Utility', initial: editing.utility_name ?? '' },
              { name: 'account_number', label: 'Account number', initial: editing.account_number ?? '' },
              { name: 'meter_number', label: 'Meter number', initial: editing.meter_number ?? '' },
              { name: 'unit', label: 'Unit the bill reads in', initial: editing.unit, required: true, width: 110 },
              { name: 'cost_center_id', label: 'Cost centre it serves alone', kind: 'id', options: centres.options, initial: editing.cost_center_id ? String(editing.cost_center_id) : '' },
              { name: 'is_active', label: 'Active', kind: 'checkbox', initial: editing.is_active ? 'true' : 'false' },
            ]}
            onCancel={() => setEditing(null)}
            onDone={async () => {
              setEditing(null)
              await meters.reload()
              return 'Meter saved.'
            }}
          />
        )}
        <ActionForm
          title="Add a meter"
          url="/api/books/meters"
          submitLabel="Add the meter"
          fields={[
            { name: 'facility_id', label: 'Facility', kind: 'id', options: facilities.options, required: true },
            { name: 'service_kind', label: 'Service', kind: 'select', options: SERVICE_KINDS.map((k) => ({ value: k, label: k })), required: true },
            { name: 'unit', label: 'Unit the bill reads in', required: true, width: 110, placeholder: 'kWh' },
            { name: 'utility_name', label: 'Utility' },
            { name: 'account_number', label: 'Account number' },
            { name: 'meter_number', label: 'Meter number' },
            { name: 'cost_center_id', label: 'Cost centre it serves alone', kind: 'id', options: centres.options },
          ]}
          onDone={async () => {
            await meters.reload()
            return 'Meter added.'
          }}
        />
      </BooksSection>

      <BooksSection title="Utility bills">
        <ActionForm
          title="Enter a utility bill"
          note="Charge by charge, as the bill prints them, with its service period. Each charge goes to the account for the meter's kind unless you name one."
          url="/api/books/utility-bills"
          submitLabel="Post the bill"
          fields={[
            { name: 'vendor_id', label: 'Utility (vendor)', kind: 'id', options: vendors.options, required: true },
            { name: 'meter_id', label: 'Meter', kind: 'id', options: meterOpts, required: true, width: 260 },
            { name: 'bill_number', label: 'Bill number', required: true },
            { name: 'bill_date', label: 'Bill date', kind: 'date', required: true },
            { name: 'due_date', label: 'Due', kind: 'date' },
            { name: 'service_start', label: 'Service from', kind: 'date' },
            { name: 'service_end', label: 'Service to', kind: 'date' },
            { name: 'estimated_read', label: 'Estimated read', kind: 'checkbox' },
          ]}
          lines={{
            name: 'lines',
            label: 'Charges',
            fields: [
              { name: 'charge_type', label: 'Charge', kind: 'select', options: CHARGE_TYPES.map((k) => ({ value: k, label: k })), required: true, width: 120 },
              { name: 'amount', label: 'Amount', kind: 'money', required: true },
              { name: 'quantity', label: 'Quantity', kind: 'number' },
              { name: 'unit', label: 'Unit', width: 100 },
              { name: 'description', label: 'As printed', width: 240 },
            ],
          }}
          onDone={() => 'Utility bill posted.'}
        />
        <UploadForm
          title="Read a Green Button file"
          note="The utility's Green Button download (ESPI XML): its usage summary gives the service period, the charges and the consumption."
          url="/api/books/utility-bills/green-button"
          accept=".xml,application/xml,text/xml"
          fields={[
            { name: 'vendor_id', label: 'Utility (vendor)', kind: 'id', options: vendors.options, required: true },
            { name: 'meter_id', label: 'Meter', kind: 'id', options: meterOpts, required: true, width: 260 },
            { name: 'bill_number', label: 'Bill number', required: true },
            { name: 'bill_date', label: 'Bill date', kind: 'date', required: true },
          ]}
          submitLabel="Read and post"
          onDone={() => 'Green Button bill posted.'}
        />
      </BooksSection>

      <BooksSection title="Hazardous-waste manifests">
        <BooksTable
          empty="No manifests yet. Each shipment of hazardous waste travels on a uniform manifest (EPA Form 8700-22)."
          head={['Shipped', 'Tracking number', 'Transporter', 'Waste']}
          rows={(manifests.data?.manifests ?? []).map((m) => [
            booksDate(m.shipped_on),
            m.tracking_number,
            m.transporter ?? '–',
            m.lines.map((l) => `${l.description}: ${l.quantity} ${l.unit} (${l.waste_codes.join(', ')})`).join('; '),
          ])}
        />
        <ActionForm
          title="Record a manifest"
          note="As the form gives it: the tracking number (nine digits and three letters), and up to four lines with their EPA waste codes, quantity and unit."
          url="/api/books/manifests"
          submitLabel="Record the manifest"
          fields={[
            { name: 'facility_id', label: 'Facility', kind: 'id', options: facilities.options, required: true },
            { name: 'tracking_number', label: 'Tracking number', required: true, placeholder: '123456789JJK', width: 150 },
            { name: 'generator_epa_id', label: 'Generator EPA id', width: 150 },
            { name: 'shipped_on', label: 'Shipped on', kind: 'date', required: true },
            { name: 'transporter', label: 'Transporter' },
            { name: 'bill_id', label: "Hauler's bill", kind: 'id', options: bills.options, width: 260 },
          ]}
          lines={{
            name: 'lines',
            label: 'Waste lines',
            fields: [
              { name: 'description', label: 'Description', required: true, width: 260 },
              { name: 'containers', label: 'Containers', kind: 'number', width: 100 },
              { name: 'container_type', label: 'Container type', kind: 'select', options: CONTAINER_TYPES, width: 240 },
              { name: 'quantity', label: 'Quantity', kind: 'number', required: true, width: 100 },
              { name: 'unit', label: 'Unit', kind: 'select', options: UNITS, required: true, width: 150 },
              { name: 'waste_codes', label: 'Waste codes (comma between)', kind: 'list', required: true, width: 200, placeholder: 'F006' },
            ],
          }}
          onDone={async () => {
            await manifests.reload()
            return 'Manifest recorded.'
          }}
        />
      </BooksSection>

      <BooksSection title="Payroll journals">
        <BooksTable
          empty="No payroll journals yet."
          head={['Pay date', 'Provider', 'Hours', 'Hours split']}
          numeric={[2]}
          rows={(payroll.data?.payroll_runs ?? []).map((p) => [
            booksDate(p.pay_date),
            p.provider ?? '–',
            p.hours === null ? '–' : p.hours.toLocaleString('en-US'),
            p.hours_complete ? 'complete' : 'missing on production labour',
          ])}
        />
        <UploadForm
          title="Bring in a payroll journal"
          note="The journal your payroll provider exports, as CSV. Name its columns once: the account number, debit and credit, and where given, hours, cost centre code and memo. Kept line by line or as totals, as the owner chose on People."
          url="/api/books/payroll-runs"
          accept=".csv,text/csv"
          fields={[
            { name: 'pay_date', label: 'Pay date', kind: 'date', required: true },
            { name: 'period_start', label: 'Period from', kind: 'date' },
            { name: 'period_end', label: 'Period to', kind: 'date' },
            { name: 'provider', label: 'Provider' },
            { name: 'map_account', label: 'Account column', required: true },
            { name: 'map_debit', label: 'Debit column', required: true },
            { name: 'map_credit', label: 'Credit column', required: true },
            { name: 'map_hours', label: 'Hours column' },
            { name: 'map_cost_center', label: 'Cost centre column' },
            { name: 'map_memo', label: 'Memo column' },
          ]}
          parts={(v) => {
            const map = Object.fromEntries(
              ['account', 'debit', 'credit', 'hours', 'cost_center', 'memo'].filter((k) => (v[`map_${k}`] ?? '').trim()).map((k) => [k, v[`map_${k}`].trim()]),
            )
            const out: Record<string, string> = { map: JSON.stringify(map) }
            for (const k of ['pay_date', 'period_start', 'period_end', 'provider']) if ((v[k] ?? '').trim()) out[k] = v[k].trim()
            return out
          }}
          submitLabel="Bring it in"
          onDone={async (a) => {
            await payroll.reload()
            if (a.already_imported) return 'That journal is in already: nothing changed.'
            return a.hours_complete ? 'Payroll journal posted.' : `Payroll journal posted; rows ${a.missing_hours?.join(', ')} are production labour without hours.`
          }}
        />
      </BooksSection>
    </BooksFrame>
  )
}
