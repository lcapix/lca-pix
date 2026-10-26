'use client'

// Carbon (V2 Phase 4): the facility's inventory for a year by scope, from the
// bills' energy lines at published factors; what was left uncounted and why;
// the emission runs that posted it; the factors for the facility's grid
// subregion and fuels. A run for a period posts each line once. Phase 10a
// (interim, redesigned under D7): a factor added with its source (gas by gas,
// or one CO2e figure).

import { useMemo, useState } from 'react'
import { BigValue, Button, Callout, Card, ErrorCard, SavedLine, SectionLabel } from '@/components/lcapix/ds'
import { booksDate, booksNumber, booksTonnes } from '@/lib/books/format'
import { ActionForm } from './action-form'
import { BooksFrame } from './books-frame'
import { BooksSection, Field, FormRow, useBooksYears, withFacilityNames, YearSelect } from './books-shared'
import { BooksTable } from './books-table'
import { useBooksAction } from './use-books-action'
import { useBooksApi } from './use-books-api'

type Inventory = {
  method: { gwp: string; scope2: string }
  scope_1: { kg_co2e: string }
  scope_2_location_based: { kg_co2e: string }
  scope_3: { category_1_purchased_goods: { kg_co2e: string; from: string } }
  by_activity: Array<{ facility_id: number; scope: number; activity: string; quantity: string; unit: string; kg_co2e: string }>
  uncounted: Array<{ what: string; quantity: string | null; unit: string | null; reason: string }>
}
type Run = { run_id: number; period_from: string; period_to: string; posted: Array<{ kg_co2e: string }>; by_scope: Record<string, string>; uncounted: unknown[] }
type Factor = { factor_id: number; activity: string; scope: number; region_code: string | null; unit: string; valid_from: string; source: string; kg_co2e_per_unit: string }
type Facility = { facility_id: number; facility_name: string; naics_code: string | null; region_code: string | null }

const ACTIVITY: Record<string, string> = {
  electricity: 'Electricity',
  naturalGas: 'Natural gas',
  fuelOil2: 'Fuel oil No. 2',
  heat: 'Heat',
  lpg: 'LPG',
  propane: 'Propane',
  steam: 'Steam',
}
const activity = (a: string) => {
  const s = a.replace(/([a-z])([A-Z0-9])/g, '$1 $2').toLowerCase()
  return ACTIVITY[a] ?? s.charAt(0).toUpperCase() + s.slice(1)
}

export function CarbonPage() {
  const runs = useBooksApi<{ runs: Run[] }>('/api/books/emission-runs')
  const runYears = useMemo(() => (runs.data?.runs ?? []).map((r) => r.period_to.slice(0, 4)), [runs.data])
  const { years, year, setYear } = useBooksYears(runYears)
  const inv = useBooksApi<{ inventory: Inventory }>(year ? `/api/books/facility-inventory?from=${year}-01-01&to=${year}-12-31` : null)
  const factors = useBooksApi<{ factors: Factor[] }>('/api/books/ghg-factors')
  const facilities = useBooksApi<{ facilities: Facility[] }>('/api/books/facilities')
  const regions = new Set((facilities.data?.facilities ?? []).map((f) => f.region_code).filter(Boolean))
  const used = (factors.data?.factors ?? []).filter((f) => f.region_code === null || regions.has(f.region_code))
  const subregions = [...new Set((factors.data?.factors ?? []).filter((f) => f.activity === 'electricity' && f.region_code).map((f) => f.region_code!))].sort()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const action = useBooksAction<{ run: Run }>()
  const [done, setDone] = useState<string | null>(null)
  const i = inv.data?.inventory

  const run = async () => {
    setDone(null)
    const r = await action.run('/api/books/emission-runs', 'POST', { period_from: from, period_to: to })
    if (r.ok) {
      const n = r.body.run.posted.length
      setDone(n ? `Posted ${n} line${n === 1 ? '' : 's'} of carbon for ${booksDate(from)} to ${booksDate(to)}.` : 'Nothing new to post: every line in the period is posted already.')
      await Promise.all([runs.reload(), inv.reload()])
    }
  }

  return (
    <BooksFrame
      title="Carbon"
      meta={(facilities.data?.facilities ?? []).map((f) => `${f.facility_name}${f.region_code ? ` · eGRID ${f.region_code}` : ' · no grid subregion'}`).join(', ') || undefined}
      refused={runs.refused}
      error={runs.error}
      onRetry={runs.reload}
      loading={runs.loading && !runs.data}
      actions={<YearSelect years={years} year={year} onChange={setYear} />}
    >
      {i && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 16 }}>
            <Card>
              <SectionLabel>Scope 1</SectionLabel>
              <BigValue value={booksTonnes(i.scope_1.kg_co2e)} unit="t CO2e" />
            </Card>
            <Card>
              <SectionLabel>Scope 2, location-based</SectionLabel>
              <BigValue value={booksTonnes(i.scope_2_location_based.kg_co2e)} unit="t CO2e" />
            </Card>
            <Card>
              <SectionLabel>Scope 3, purchased goods</SectionLabel>
              <BigValue value={booksTonnes(i.scope_3.category_1_purchased_goods.kg_co2e)} unit="t CO2e" />
            </Card>
          </div>
          {i.uncounted.length > 0 && (
            <Callout lead="Left uncounted.">
              {i.uncounted
                .map((u) => {
                  const what = withFacilityNames(u.what, facilities.data?.facilities)
                  return `${u.quantity === null ? '' : `${booksNumber(u.quantity, 2)} ${u.unit ?? ''} of `}${what}: ${u.reason}`
                })
                .join('; ')}
              .
            </Callout>
          )}
          <BooksSection title={`By activity · ${year}`}>
            <BooksTable
              empty="Nothing counted in this year. Run the emissions for it below."
              head={['Scope', 'Activity', 'Quantity', 'kg CO2e']}
              numeric={[2, 3]}
              rows={i.by_activity.map((a) => [a.scope, activity(a.activity), `${booksNumber(a.quantity, 0)} ${a.unit}`, booksNumber(a.kg_co2e, 3)])}
            />
            <p style={{ fontSize: 13, color: 'var(--ds-text-2)', margin: '8px 0 0' }}>
              {i.method.gwp}. Scope 2: {i.method.scope2}.
            </p>
          </BooksSection>
        </>
      )}

      <BooksSection title="Run the emissions">
        <FormRow>
          <Field label="From">{(id) => <input id={id} type="date" className="ds-input" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
          <Field label="To">{(id) => <input id={id} type="date" className="ds-input" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
          <Button variant="primary" onClick={run} busy={action.busy} disabled={!from || !to} disabledReason={!from || !to ? 'Pick the period first' : undefined}>
            Run the emissions
          </Button>
        </FormRow>
        {action.error && <ErrorCard title="The emissions did not run" cause={action.error} />}
        {done && <SavedLine>{done}</SavedLine>}
      </BooksSection>

      <BooksSection title="Emission runs">
        <BooksTable
          empty="No emission runs yet."
          head={['Period', 'Lines posted', 'Scope 1 kg', 'Scope 2 kg']}
          numeric={[1, 2, 3]}
          rows={(runs.data?.runs ?? []).map((r) => [
            `${booksDate(r.period_from)} to ${booksDate(r.period_to)}`,
            r.posted.length,
            booksNumber(r.by_scope['1'] ?? '0', 3),
            booksNumber(r.by_scope['2'] ?? '0', 3),
          ])}
        />
      </BooksSection>

      <BooksSection title="Each facility's industry and grid">
        {(facilities.data?.facilities ?? []).map((f) => (
          <FacilityForm key={f.facility_id} facility={f} subregions={subregions} onSaved={() => Promise.all([facilities.reload(), inv.reload()])} />
        ))}
      </BooksSection>

      <BooksSection title="Factors used here">
        <BooksTable
          empty="No factor for this facility's grid subregion. Set the facility's subregion so its electricity is counted."
          head={['Activity', 'Region', 'Per', 'kg CO2e', 'Source']}
          numeric={[3]}
          rows={used.map((f) => [activity(f.activity), f.region_code ?? 'all', f.unit, booksNumber(f.kg_co2e_per_unit, 6), f.source])}
        />
        <ActionForm
          title="Add a factor"
          note="Gas by gas (kg CO2, CH4 and N2O per unit; CO2e then follows from the AR6 potentials) or one kg CO2e figure, never both; always with where it is published. A new factor applies from its date and does not overlap another for the same activity, region and unit."
          url="/api/books/ghg-factors"
          submitLabel="Add the factor"
          fields={[
            { name: 'activity', label: 'Activity', required: true, width: 140, placeholder: 'naturalGas' },
            {
              name: 'scope',
              label: 'Scope',
              kind: 'id',
              required: true,
              options: [
                { value: '1', label: 'scope 1' },
                { value: '2', label: 'scope 2' },
                { value: '3', label: 'scope 3' },
              ],
              width: 110,
            },
            { name: 'scope3_category', label: 'Scope 3 category', kind: 'number', width: 120 },
            { name: 'region_code', label: 'Region', width: 100 },
            { name: 'unit', label: 'Per', required: true, width: 90, placeholder: 'MMBtu' },
            { name: 'co2_kg', label: 'kg CO2', width: 120 },
            { name: 'ch4_kg', label: 'kg CH4', width: 120 },
            { name: 'n2o_kg', label: 'kg N2O', width: 120 },
            { name: 'co2e_kg', label: 'Or kg CO2e', width: 120 },
            { name: 'valid_from', label: 'Valid from', kind: 'date', required: true },
            { name: 'valid_to', label: 'Valid to', kind: 'date' },
            { name: 'source', label: 'Source', required: true, width: 300 },
            { name: 'source_url', label: 'Its address', width: 260 },
          ]}
          onDone={() => 'Factor added.'}
        />
      </BooksSection>
    </BooksFrame>
  )
}

function FacilityForm({ facility, subregions, onSaved }: { facility: Facility; subregions: string[]; onSaved: () => Promise<unknown> }) {
  const [naics, setNaics] = useState(facility.naics_code ?? '')
  const [region, setRegion] = useState(facility.region_code ?? '')
  const action = useBooksAction()
  const [done, setDone] = useState<string | null>(null)
  const changed = naics !== (facility.naics_code ?? '') || region !== (facility.region_code ?? '')
  const badNaics = naics !== '' && !/^[0-9]{6}$/.test(naics)

  const save = async () => {
    setDone(null)
    const r = await action.run(`/api/books/facilities/${facility.facility_id}`, 'PUT', { naics_code: naics || null, region_code: region || null })
    if (r.ok) {
      setDone(`${facility.facility_name} saved.`)
      await onSaved()
    }
  }

  return (
    <div className="ds-card ds-card-pad" style={{ marginTop: 8 }}>
      <div style={{ fontWeight: 600, marginBottom: 8 }}>{facility.facility_name}</div>
      <FormRow>
        <Field label="NAICS code (six digits)">
          {(id) => <input id={id} className="ds-input" inputMode="numeric" maxLength={6} value={naics} onChange={(e) => setNaics(e.target.value.trim())} />}
        </Field>
        <Field label="eGRID subregion">
          {(id) => (
            <select id={id} className="ds-input" value={region} onChange={(e) => setRegion(e.target.value)}>
              <option value="">Not set</option>
              {[...new Set([...subregions, ...(facility.region_code ? [facility.region_code] : [])])].sort().map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Button onClick={save} busy={action.busy} disabled={!changed || badNaics} disabledReason={badNaics ? 'A NAICS code is six digits' : !changed ? 'Nothing changed' : undefined}>
          Save
        </Button>
      </FormRow>
      {action.error && <ErrorCard title="The facility was not saved" cause={action.error} />}
      {done && <SavedLine>{done}</SavedLine>}
    </div>
  )
}
