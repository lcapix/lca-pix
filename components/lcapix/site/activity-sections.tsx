'use client'

// Site, Carbon (sprint V2, T4, C1): refrigerant put into equipment, off its service invoice (scope 1), and travel,
// commuting and freight (scope 3, categories 6, 7, 4 and 9). Each row shows its carbon and the sum behind it.

import { useState } from 'react'
import { Button, ConfirmDialog } from '@/components/lcapix/ds'
import { Num, Why } from '@/components/lcapix/workspace/ws'
import { AR6_SOURCE, BLEND_SOURCE, GASES } from '@/lib/carbon/refrigerants'
import { FREIGHT_MODES, HUB, MODE_WORDS, TRIP_MODES } from '@/lib/carbon/transport'
import { booksDate, booksNumber } from '@/lib/books/format'
import { ActionForm, type Opt } from '@/components/lcapix/books/action-form'
import { BooksSection } from '@/components/lcapix/books/books-shared'
import { BooksTable } from '@/components/lcapix/books/books-table'
import { useBooksAction } from '@/components/lcapix/books/use-books-action'
import { useBooksApi } from '@/components/lcapix/books/use-books-api'

const link = (s: { name: string; url: string }) => <a className="ds-link" href={s.url} target="_blank" rel="noreferrer">{s.name}</a>
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const opts = (xs: readonly string[], words?: Record<string, string>): Opt[] => xs.map((x) => ({ value: x, label: words?.[x] ?? x }))

/** Take a row back: asked once, and the row is kept in the history. */
export function TakeBack({ url, what, onDone }: { url: string; what: string; onDone: () => void }) {
  const [asked, setAsked] = useState(false)
  const action = useBooksAction()
  return (
    <>
      <Button size="small" onClick={() => setAsked(true)} aria-label={`Take back ${what}`}>Take back</Button>
      <ConfirmDialog open={asked} title={`Take back ${what}?`} consequence={action.error ?? 'It stops counting. The row is kept in the history.'} confirmLabel="Take it back" busy={action.busy}
        onCancel={() => setAsked(false)} onConfirm={async () => { if ((await action.run(url, 'DELETE')).ok) { setAsked(false); onDone() } }} />
    </>
  )
}

interface P { year: string | null; site: { id: number; name: string } | null; sites: Array<{ facility_id: number; facility_name: string }>; onChange: () => void }
const urlOf = (what: string, p: P) => (p.year ? `/api/books/${what}?from=${p.year}-01-01&to=${p.year}-12-31${p.site ? `&facility_id=${p.site.id}` : ''}` : null)
const siteField = (p: P) => ({ name: 'facility_id', label: 'Site', kind: 'id' as const, required: true, initial: p.site ? String(p.site.id) : p.sites.length === 1 ? String(p.sites[0].facility_id) : undefined, options: p.sites.map((f) => ({ value: String(f.facility_id), label: f.facility_name })) })
const siteName = (p: P, id: number) => (p.sites.length > 1 && !p.site ? `, ${p.sites.find((s) => s.facility_id === id)?.facility_name ?? ''}` : '')

export function RefrigerantSection(p: P) {
  const { data, reload } = useBooksApi<{ rows: any[] }>(urlOf('refrigerants', p))
  const rows = data?.rows ?? [], left = rows.filter((r) => r.kg === null), outside = rows.filter((r) => Number(r.outsideKg) > 0)
  const total = rows.reduce((a, r) => a + Number(r.kg ?? 0), 0), again = () => { void reload(); p.onChange() }
  return (
    <BooksSection title="Refrigerant">
      <p style={{ fontSize: 13, margin: 0 }} data-testid="refrigerant-head">
        {rows.length
          ? `${plural(rows.length, 'service visit')} in ${p.year}: ${booksNumber(String(total), 1)} kg CO2e in scope 1${left.length ? `; ${left.length} not counted` : ''}${outside.length ? `; ${booksNumber(String(outside.reduce((a, r) => a + Number(r.outsideKg), 0)), 1)} kg CO2e reported apart` : ''}.`
          : `No refrigerant for ${p.year ?? 'the year'} in the records. A service invoice for your air conditioning, chillers or freezers would fill this.`}
      </p>
      {rows.length ? <BooksTable label="Refrigerant put in" empty="" head={['Date', 'Equipment', 'Gas', 'Put in', 'kg CO2e', '']} numeric={[4]} rows={rows.map((r) => [
        booksDate(r.day), `${r.equipment}${siteName(p, r.facilityId)}`, r.gasRead ?? r.gas,
        `${booksNumber(r.added, 2)} ${r.unit}${r.recovered ? `, ${booksNumber(r.recovered, 2)} ${r.unit} taken out` : ''}${r.firstFill ? ', first fill' : ''}`,
        r.kg === null ? 'not counted' : <Num key="k" v={r.kg} dp={1} trace={r.said} />,
        <TakeBack key="t" url={`/api/books/refrigerants/${r.id}`} what={`${r.gasRead ?? r.gas} of ${booksDate(r.day)}`} onDone={again} />,
      ])} /> : null}
      {rows.length ? <Why id="refrigerant-why">
        {rows.map((r) => <p key={r.id} style={{ margin: '0 0 4px' }}>{booksDate(r.day)}: {r.why ?? r.said}. From: {r.source}{r.invoice ? `, invoice ${r.invoice}` : ''}{r.simulated ? ' (made-up data)' : ''}.</p>)}
        <p style={{ margin: '6px 0 0' }}>What is put in replaces what leaked, so it counts as scope 1. A first fill leaks nothing. It counts for the site; no product carries it yet. R-22 and gases like it are reported apart from the scopes. Values: {link(AR6_SOURCE)}; blends: {link(BLEND_SOURCE)}.</p>
      </Why> : null}
      <Why id="refrigerant-add" label="Add a service visit">
        <ActionForm url="/api/books/refrigerants" submitLabel="Save the visit" fields={[
          ...(p.sites.length > 1 || !p.sites.length ? [siteField(p)] : []),
          { name: 'serviced_on', label: 'Date', kind: 'date', required: true },
          { name: 'equipment', label: 'Equipment', required: true, width: 200, placeholder: 'Rooftop unit 2' },
          { name: 'gas', label: 'Gas', kind: 'select', required: true, options: opts(GASES) },
          { name: 'quantity_added', label: 'Put in', kind: 'money', required: true, width: 100 },
          { name: 'quantity_recovered', label: 'Taken out', kind: 'money', width: 100 },
          { name: 'unit', label: 'Unit', kind: 'select', required: true, options: opts(['lb', 'kg', 'oz']) },
          { name: 'is_first_fill', label: 'First fill of new equipment', kind: 'checkbox' },
          { name: 'invoice_number', label: 'Invoice number', width: 130 },
          { name: 'source', label: 'Where it is from', required: true, width: 240, placeholder: 'The service invoice' },
        ]} shape={(b) => ({ facility_id: p.sites[0]?.facility_id, ...b })} onDone={() => { again(); return 'Saved.' }} />
      </Why>
    </BooksSection>
  )
}

export function TransportSection(p: P) {
  const { data, reload } = useBooksApi<{ rows: any[] }>(urlOf('activity-records', p))
  const rows = data?.rows ?? [], total = rows.reduce((a, r) => a + Number(r.kg), 0), again = () => { void reload(); p.onChange() }
  const KIND: Record<string, string> = { travel: 'Business travel', commuting: 'Commuting', freight_in: 'Freight in', freight_out: 'Freight out' }
  const missing = Object.keys(KIND).filter((k) => !rows.some((r) => r.kind === k)).map((k) => KIND[k].toLowerCase())
  const common = [...(p.sites.length > 1 || !p.sites.length ? [siteField(p)] : []), { name: 'happened_on', label: 'Date', kind: 'date' as const, required: true, hint: 'For a year of commuting, its last day' }]
  const far = [{ name: 'distance', label: 'Distance', kind: 'money' as const, required: true, width: 100 }, { name: 'distance_unit', label: 'Unit', kind: 'select' as const, required: true, options: [{ value: 'mile', label: 'miles' }, { value: 'km', label: 'km' }] }]
  const end = [{ name: 'description', label: 'What', width: 200 }, { name: 'source', label: 'Where it is from', required: true, width: 220 }]
  const shape = (b: Record<string, unknown>) => ({ facility_id: p.sites[0]?.facility_id, ...b })
  return (
    <BooksSection title="Travel, commuting and freight">
      <p style={{ fontSize: 13, margin: 0 }} data-testid="transport-head">
        {rows.length ? `${plural(rows.length, 'row')} in ${p.year}: ${booksNumber(String(total), 1)} kg CO2e in scope 3.${missing.length ? ` Not in the records: ${missing.join(', ')}.` : ''}` : `No travel, commuting or freight for ${p.year ?? 'the year'} in the records. Add the trips and loads below.`}
      </p>
      {rows.length ? <BooksTable label="Travel, commuting and freight" empty="" head={['Date', 'Kind', 'How', 'Distance', 'Load or times', 'kg CO2e', '']} numeric={[5]} rows={rows.map((r) => [
        booksDate(r.day), `${KIND[r.kind]}${siteName(p, r.facilityId)}`, r.modeSaid, `${booksNumber(r.distance, 0)} ${r.distanceUnit === 'mile' ? 'miles' : 'km'}`,
        r.weight ? `${booksNumber(r.weight, 0)} ${r.weightUnit}` : `${booksNumber(String(r.times), 0)} times`, <Num key="k" v={r.kg} dp={1} trace={r.said} />,
        <TakeBack key="t" url={`/api/books/activity-records/${r.id}`} what={`${KIND[r.kind].toLowerCase()} of ${booksDate(r.day)}`} onDone={again} />,
      ])} /> : null}
      {rows.length ? <Why id="transport-why">
        {rows.map((r) => <p key={r.id} style={{ margin: '0 0 4px' }}>{booksDate(r.day)}, {KIND[r.kind].toLowerCase()} (category {r.category}): {r.said}. From: {r.source}{r.simulated ? ' (made-up data)' : ''}.</p>)}
        <p style={{ margin: '6px 0 0' }}>Rates: {link(HUB)}, tables 8 and 10.</p>
      </Why> : null}
      <Why id="trip-add" label="Add travel or commuting">
        <ActionForm url="/api/books/activity-records" submitLabel="Save the trip" shape={shape} onDone={() => { again(); return 'Saved.' }} fields={[
          { name: 'kind', label: 'Kind', kind: 'select', required: true, options: [{ value: 'travel', label: 'Business travel' }, { value: 'commuting', label: 'Commuting' }] }, ...common,
          { name: 'mode', label: 'How', kind: 'select', required: true, options: opts(TRIP_MODES, MODE_WORDS) }, ...far,
          { name: 'times', label: 'Times', kind: 'number', required: true, width: 90, hint: 'Trips, or people times days' }, ...end]} />
      </Why>
      <Why id="freight-add" label="Add freight">
        <ActionForm url="/api/books/activity-records" submitLabel="Save the freight" shape={shape} onDone={() => { again(); return 'Saved.' }} fields={[
          { name: 'kind', label: 'Kind', kind: 'select', required: true, options: [{ value: 'freight_in', label: 'Freight in' }, { value: 'freight_out', label: 'Freight out' }] }, ...common,
          { name: 'mode', label: 'How', kind: 'select', required: true, options: opts(FREIGHT_MODES, MODE_WORDS) }, ...far,
          { name: 'quantity', label: 'Load', kind: 'money', required: true, width: 100 }, { name: 'quantity_unit', label: 'Load unit', kind: 'select', required: true, options: opts(['lb', 'kg', 'short ton', 'tonne']) }, ...end]} />
      </Why>
    </BooksSection>
  )
}
