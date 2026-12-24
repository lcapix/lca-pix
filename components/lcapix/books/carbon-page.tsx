'use client'

// Carbon (V2 Phase 4): the facility's inventory for a year by scope, from the
// bills' energy lines at published factors; what was left uncounted and why;
// the emission runs that posted it; the factors for the facility's grid
// subregion and fuels. A run for a period posts each line once. Phase 10a
// (interim, redesigned under D7): a factor added with its source (gas by gas,
// or one CO2e figure).

import { regionWords } from '@/lib/carbon/grid-regions'
import { tidyNumbers } from '@/lib/text/clip'
import { useMemo, useState } from 'react'
import Decimal from 'decimal.js'
import { BigValue, Button, Callout, ErrorCard, SavedLine } from '@/components/lcapix/ds'
import { changed, Why } from '@/components/lcapix/workspace/ws'
import { booksDate, booksMoney, booksNumber, booksTonnes } from '@/lib/books/format'
import { RefrigerantSection, TransportSection } from '@/components/lcapix/site/activity-sections'
import { useSitePick } from '@/components/lcapix/workspace/site-pick'
import { ActionForm } from './action-form'
import { BooksFrame } from './books-frame'
import { BooksSection, Field, FormRow, useBooksYears, withFacilityNames, YearSelect } from './books-shared'
import { BooksTable } from './books-table'
import { useBooksAction } from './use-books-action'
import { useBooksApi } from './use-books-api'

type MarketFacility = {
  facility_id: number
  region: string | null
  kwh: string
  instruments: Array<{ instrument_id: number; kind: string; certificate_id: string | null; kwh_used: string; kg_co2e: string; problems: string[] }>
  rest: { kwh: string; basis: string; rate_kg_per_kwh: string; source: string; kg_co2e: string } | null
  flags: string[]
  kg_co2e: string
}
type Inventory = {
  method: { gwp: string; scope2: string; scope3_category1?: string }
  scope_1: { kg_co2e: string }
  scope_2_location_based: { kg_co2e: string }
  scope_2_market_based: { kg_co2e: string; by_facility: MarketFacility[] }
  scope_3: {
    category_1_purchased_goods: { kg_co2e: string; from: string; spend_based: string; share_from_supplier_data: string | null }
    category_5_waste: { kg_co2e: string }
    activity?: Array<{ kg_co2e: string }>
  }
  by_activity: Array<{ facility_id: number; scope: number; activity: string; quantity: string; unit: string; kg_co2e: string }>
  uncounted: Array<{ what: string; quantity: string | null; unit: string | null; reason: string }>
  /** Years counted at the nearest factor edition loaded, none being in force then (her rule, 2026-12-11). */
  nearest_edition?: string[]
}
type Run = { run_id: number; period_from: string; period_to: string; posted: Array<{ kg_co2e: string }>; by_scope: Record<string, string>; uncounted: unknown[] }
type Factor = { factor_id: number; activity: string; item_name?: string; scope: number; region_code: string | null; unit: string; valid_from: string; valid_to: string | null; source: string; basis: 'location' | 'market'; gwp_set: string; kg_co2e_per_unit: string }
type Instrument = { instrument_id: number; facility_id: number; kind: string; registry: string | null; certificate_id: string | null; mwh: string | null; co2e_kg_per_mwh: string; generation_year: number | null; period_from: string; period_to: string; source: string }
type SpendAccount = {
  account_id: number
  account_number: string
  account_name: string
  naics_code: string | null
  naics_title: string | null
  kg_co2e_per_usd_2022: string | null
  default_naics: string | null
  default_title: string | null
  is_default: boolean
  bill_spend: string
}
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
  const { site } = useSitePick()
  const inv = useBooksApi<{ inventory: Inventory }>(year ? `/api/books/facility-inventory?from=${year}-01-01&to=${year}-12-31${site ? `&facility_id=${site.id}` : ''}` : null)
  const factors = useBooksApi<{ factors: Factor[] }>('/api/books/ghg-factors')
  const instruments = useBooksApi<{ instruments: Instrument[] }>('/api/books/scope2-instruments')
  const spend = useBooksApi<{ accounts: SpendAccount[]; source: string }>(year ? `/api/books/spend-map?from=${year}-01-01&to=${year}-12-31` : null)
  const [mapping, setMapping] = useState<SpendAccount | null>(null)
  const [ending, setEnding] = useState<Factor | null>(null)
  const facilities = useBooksApi<{ facilities: Facility[] }>('/api/books/facilities')
  const regions = new Set((facilities.data?.facilities ?? []).map((f) => f.region_code).filter(Boolean))
  const used = (factors.data?.factors ?? []).filter((f) => (f.region_code === null || regions.has(f.region_code)) && !f.activity.startsWith('spend:'))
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
      meta={(facilities.data?.facilities ?? []).map((f) => `${f.facility_name}${f.region_code ? ` · ${regionWords(f.region_code)}` : ' · no grid region'}`).join(', ') || undefined}
      refused={runs.refused}
      error={runs.error}
      onRetry={runs.reload}
      loading={runs.loading && !runs.data}
      actions={<YearSelect years={years} year={year} onChange={setYear} />}
    >
      {i && (
        <>
          <div className="ds-card ds-tiles">
            {/* The year in all, as Site states it: scope 1 and location-based scope 2 (T4, 2026-12-11). */}
            <div className="ds-tile">
              <div className="ds-tile-label">Scopes 1 and 2, location-based</div>
              <BigValue value={booksTonnes(new Decimal(i.scope_1.kg_co2e).plus(i.scope_2_location_based.kg_co2e).toString())} unit="t CO2e" />
            </div>
            <div className="ds-tile">
              <div className="ds-tile-label">Scope 1</div>
              <BigValue value={booksTonnes(i.scope_1.kg_co2e)} unit="t CO2e" />
            </div>
            <div className="ds-tile">
              <div className="ds-tile-label">Scope 2, location-based</div>
              <BigValue value={booksTonnes(i.scope_2_location_based.kg_co2e)} unit="t CO2e" />
            </div>
            <div className="ds-tile">
              <div className="ds-tile-label">Scope 2, market-based</div>
              <BigValue value={booksTonnes(i.scope_2_market_based.kg_co2e)} unit="t CO2e" />
            </div>
            <div className="ds-tile">
              <div className="ds-tile-label">Scope 3, purchased goods</div>
              <BigValue value={booksTonnes(i.scope_3.category_1_purchased_goods.kg_co2e)} unit="t CO2e" />
            </div>
            <div className="ds-tile">
              <div className="ds-tile-label">Scope 3, waste</div>
              <BigValue value={booksTonnes(i.scope_3.category_5_waste.kg_co2e)} unit="t CO2e" />
            </div>
            {i.scope_3.activity?.length ? <div className="ds-tile">
              <div className="ds-tile-label">Scope 3, travel and freight</div>
              <BigValue value={booksTonnes(i.scope_3.activity.reduce((a, x) => a.plus(x.kg_co2e), new Decimal(0)).toString())} unit="t CO2e" />
            </div> : null}
          </div>
          {(i.nearest_edition?.length ?? 0) > 0 && <p className="stat-note" data-testid="carbon-nearest-edition">{i.nearest_edition!.join('; ')}.</p>}
          {i.scope_2_market_based.by_facility.length > 0 && <Why id="carbon-market-why" label="How market-based is counted">
          {i.scope_2_market_based.by_facility.map((f) => (
            <p key={f.facility_id} style={{ margin: '0 0 4px' }}>
              Market-based, {withFacilityNames(`facility ${f.facility_id}`, facilities.data?.facilities)}: {booksNumber(f.kwh, 0)} kWh
              {f.instruments.filter((x) => !x.problems.length).length ? `, ${f.instruments.filter((x) => !x.problems.length).length} instrument(s) counted` : ''}
              {f.rest ? `; ${booksNumber(f.rest.kwh, 0)} kWh at the ${f.rest.basis} (${tidyNumbers(f.rest.source)})` : ''}
              {f.instruments.filter((x) => x.problems.length).map((x) => `; ${x.kind} ${x.certificate_id ?? x.instrument_id} not counted: ${x.problems.join(', ')}`).join('')}
              {f.flags.length ? `; ${f.flags.join('; ')}` : ''}.
            </p>
          ))}
          </Why>}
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
            <Why id="carbon-method-why"><p style={{ margin: 0 }}>{i.method.gwp}. Scope 2: {i.method.scope2}.</p></Why>
          </BooksSection>
        </>
      )}

      <RefrigerantSection year={year} site={site} sites={facilities.data?.facilities ?? []} onChange={() => void inv.reload()} />
      <TransportSection year={year} site={site} sites={facilities.data?.facilities ?? []} onChange={() => void inv.reload()} />

      <BooksSection title="Purchases counted from spend">
        {(() => {
          const xs = (spend.data?.accounts ?? []).filter((a) => a.naics_code || Number(a.bill_spend) !== 0)
          const counted = xs.filter((a) => a.naics_code && Number(a.bill_spend) !== 0)
          return <p style={{ fontSize: 13, margin: 0 }}>{counted.length ? `${counted.length} of ${xs.length} accounts have bills counted in scope 3 in ${year ?? 'the year'}.` : `No account has bills in ${year ?? 'the year'} yet; ${xs.length} are ready to count.`}</p>
        })()}
        <Why id="carbon-spend-why" label="The accounts">
        <p style={{ margin: '0 0 8px', maxWidth: 760 }}>
          Each expense account is counted at what it buys (a 2017 NAICS industry): its bill lines in US dollars go into scope 3, category 1, as secondary data, in 2022
          dollars by the CPI-U, at {spend.data?.source ?? "EPA's supply chain factors"}, as soon as a bill is confirmed. An account whose name is one industry starts
          at that industry (marked default); change it to what its bills buy. Energy bills are scope 1 and 2 and never counted twice; an account with no industry is
          left out, never guessed.
        </p>
        <BooksTable
          empty="No expense accounts yet."
          head={['Account', `Bills ${year ?? ''}`, 'Buys (NAICS)', 'kg CO2e per 2022 USD', '']}
          numeric={[1, 3]}
          rows={(spend.data?.accounts ?? [])
            .filter((a) => a.naics_code || Number(a.bill_spend) !== 0)
            .map((a) => [
              `${a.account_number} ${a.account_name}`,
              booksMoney(a.bill_spend),
              a.naics_code ? `${a.naics_code} ${a.naics_title}${a.is_default ? ' (default for this account)' : ''}` : 'no industry: not counted',
              a.kg_co2e_per_usd_2022 ? booksNumber(a.kg_co2e_per_usd_2022, 3) : '–',
              <Button key="m" size="small" onClick={() => setMapping(a)} aria-label={`Map ${a.account_number} ${a.account_name}`}>
                {a.naics_code ? 'Change' : 'Map'}
              </Button>,
            ])}
        />
        </Why>
        {mapping && (
          <SpendMapForm
            key={mapping.account_id}
            account={mapping}
            onCancel={() => setMapping(null)}
            onSaved={async () => {
              setMapping(null)
              await spend.reload()
            }}
          />
        )}
      </BooksSection>

      <BooksSection title="Certificates, contracts and the utility's rate (market-based scope 2)">
        <Why id="carbon-certs-rule-why"><p style={{ margin: 0, maxWidth: 760 }}>
          Counted in the Scope 2 Guidance's order: certificates and contracts retired for the plant, generated in the reporting year in the US or Canada; then the
          utility's own delivered rate; then the Green-e residual mix for the facility's subregion. A certificate is claimed once.
        </p></Why>
        <BooksTable
          empty="None recorded: market-based scope 2 uses the residual mix."
          head={['Kind', 'Certificate', 'MWh', 'kg CO2e per MWh', 'Generated', 'Claims', 'Source']}
          numeric={[2, 3]}
          rows={(instruments.data?.instruments ?? []).map((x) => [
            x.kind.replace('_', ' '),
            x.certificate_id ? `${x.registry} ${x.certificate_id}` : '–',
            x.mwh === null ? '–' : booksNumber(x.mwh, 3),
            booksNumber(x.co2e_kg_per_mwh, 3),
            x.generation_year ?? '–',
            `${booksDate(x.period_from)} to ${booksDate(x.period_to)}`,
            x.source,
          ])}
        />
        <Why id="carbon-record-cert" label="Record a certificate, contract or rate">
        <ActionForm
          title="Record a certificate, contract or rate"
          note="A certificate names its registry and id, its MWh, the year and country it was generated in, and when it was retired for the plant. The utility's rate has no MWh: it covers what the instruments do not."
          url="/api/books/scope2-instruments"
          submitLabel="Record it"
          fields={[
            { name: 'facility_id', label: 'Facility', kind: 'id', required: true, options: (facilities.data?.facilities ?? []).map((f) => ({ value: String(f.facility_id), label: f.facility_name })) },
            { name: 'kind', label: 'Kind', kind: 'select', required: true, options: [{ value: 'certificate', label: 'Certificate' }, { value: 'contract', label: 'Contract' }, { value: 'utility_rate', label: "Utility's own rate" }] },
            { name: 'registry', label: 'Registry', width: 120, placeholder: 'PJM-GATS' },
            { name: 'certificate_id', label: 'Certificate id', width: 160 },
            { name: 'mwh', label: 'MWh', kind: 'money', width: 110 },
            { name: 'co2e_kg_per_mwh', label: 'kg CO2e per MWh', kind: 'money', required: true, width: 130 },
            { name: 'generation_year', label: 'Generated in (year)', kind: 'number', width: 130 },
            { name: 'generation_country', label: 'Country', width: 80, placeholder: 'US' },
            { name: 'retired_on', label: 'Retired on', kind: 'date' },
            { name: 'retired_for_plant', label: 'Retired for this plant', kind: 'checkbox' },
            { name: 'period_from', label: 'Claims from', kind: 'date', required: true },
            { name: 'period_to', label: 'Claims to', kind: 'date', required: true },
            { name: 'source', label: 'Source (the document)', required: true, width: 280 },
          ]}
          onDone={async () => {
            await Promise.all([instruments.reload(), inv.reload()])
            return 'Recorded.'
          }}
        />
        </Why>
      </BooksSection>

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
          <div key={f.facility_id}>
            <p style={{ fontSize: 13, margin: 0 }}>{f.facility_name}: NAICS {f.naics_code ?? 'not set'}; grid {f.region_code ? regionWords(f.region_code) : 'not set'}.</p>
            <Why id="carbon-facility-why" label="Change" open={!f.region_code}>
              <FacilityForm facility={f} subregions={subregions} onSaved={() => Promise.all([facilities.reload(), inv.reload()])} />
            </Why>
          </div>
        ))}
        <Why id="carbon-add-site" label="Add a site">
        <ActionForm
          title="Add a site"
          note="Once there are two, Site shows each one alone and all of them together, and each file on Records asks which site it is for."
          url="/api/books/facilities"
          submitLabel="Add the site"
          fields={[
            { name: 'facility_name', label: 'Site name', required: true, width: 260 },
            { name: 'region_code', label: 'Grid', kind: 'select', required: true, options: subregions.map((r) => ({ value: r, label: regionWords(r) ?? r })) },
            { name: 'naics_code', label: 'NAICS code (optional)', width: 140 },
          ]}
          onDone={async () => { await Promise.all([facilities.reload(), factors.reload()]); changed(null); return 'Site added.' }}
        />
        </Why>
      </BooksSection>

      <BooksSection title="Factors used here">
        <BooksTable
          empty="No factor for this facility's grid subregion. Set the facility's subregion so its electricity is counted."
          head={['Activity', 'Basis', 'Region', 'Per', 'kg CO2e', 'In force', 'Source', '']}
          numeric={[4]}
          rows={used.map((f) => [
            f.item_name ?? activity(f.activity),
            f.basis,
            f.region_code ?? 'all',
            f.unit,
            // LANG-4: no trailing zeros (1.92, not 1.920000); LANG-5: a factor with no start date is "always", never 1 Jan 1900.
            Number(f.kg_co2e_per_unit).toLocaleString('en-US', { maximumFractionDigits: 6 }),
            f.valid_from <= '1900-01-01' ? (f.valid_to ? `until ${booksDate(f.valid_to)}` : 'always') : `${booksDate(f.valid_from)}${f.valid_to ? ` to ${booksDate(f.valid_to)}` : ' on'}`,
            `${tidyNumbers(f.source)} (${f.gwp_set})`,
            f.valid_to ? '' : (
              <Button key="e" size="small" onClick={() => setEnding(f)} aria-label={`End ${activity(f.activity)} ${f.region_code ?? ''} ${f.basis}`}>
                End
              </Button>
            ),
          ])}
        />
        {ending && (
          <ActionForm
            title={`End the ${ending.basis} ${activity(ending.activity)} factor${ending.region_code ? ` for ${ending.region_code}` : ''}`}
            note="Only its end date changes, so a newer factor can start the next day. The books' history keeps the reason."
            url={`/api/books/ghg-factors/${ending.factor_id}`}
            method="PUT"
            submitLabel="End the factor"
            fields={[
              { name: 'valid_to', label: 'Last day in force', kind: 'date', required: true },
              { name: 'reason', label: 'Why', required: true, width: 300 },
            ]}
            onCancel={() => setEnding(null)}
            onDone={async () => {
              setEnding(null)
              await factors.reload()
              return 'Factor ended.'
            }}
          />
        )}
        <Why id="carbon-add-factor" label="Add a factor">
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
        </Why>
      </BooksSection>
    </BooksFrame>
  )
}

function SpendMapForm({ account, onCancel, onSaved }: { account: SpendAccount; onCancel: () => void; onSaved: () => Promise<unknown> }) {
  const [q, setQ] = useState(account.naics_title ?? '')
  const [asked, setAsked] = useState<string | null>(null)
  const found = useBooksApi<{ matches: Array<{ naics_code: string; naics_title: string; kg_co2e_per_usd_2022: string }> }>(asked ? `/api/books/spend-map?q=${encodeURIComponent(asked)}` : null)
  // The default is the empty choice: saving it takes off what a person set (G3-2).
  const [code, setCode] = useState(account.is_default ? '' : (account.naics_code ?? ''))
  const save = useBooksAction()
  return (
    <div className="ds-card ds-card-pad" style={{ marginTop: 8 }} role="group" aria-label={`What ${account.account_number} buys`}>
      <h3 style={{ margin: '0 0 4px', fontSize: 15 }}>
        What {account.account_number} {account.account_name} buys
      </h3>
      <FormRow>
        <Field label="Search NAICS (words or digits)">
          {(id) => <input id={id} className="ds-input" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} />}
        </Field>
        <Button onClick={() => setAsked(q.trim())} disabled={q.trim().length < 2}>
          Search
        </Button>
        <Field label="NAICS code">
          {(id) => (
            <select id={id} className="ds-input" value={code} onChange={(e) => setCode(e.target.value)}>
              <option value="">{account.default_naics ? `The default: ${account.default_naics} ${account.default_title}` : 'None: not counted'}</option>
              {account.naics_code && !account.is_default && !found.data?.matches.some((m) => m.naics_code === account.naics_code) && (
                <option value={account.naics_code}>
                  {account.naics_code} {account.naics_title}
                </option>
              )}
              {(found.data?.matches ?? []).map((m) => (
                <option key={m.naics_code} value={m.naics_code}>
                  {m.naics_code} {m.naics_title} ({booksNumber(m.kg_co2e_per_usd_2022, 3)} kg/USD)
                </option>
              ))}
            </select>
          )}
        </Field>
        <Button
          variant="primary"
          busy={save.busy}
          onClick={async () => {
            const r = await save.run('/api/books/spend-map', 'PUT', { account_id: account.account_id, naics_code: code || null })
            if (r.ok) await onSaved()
          }}
        >
          Save
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </FormRow>
      {save.error && <p role="alert" style={{ color: 'var(--ds-error)' }}>{save.error}</p>}
    </div>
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
      // FB-1: a new region re-posts the site's bill lines at its factor; say how many.
      const n = Number((r.body as any)?.reposted ?? 0)
      setDone(`${facility.facility_name} saved.${n ? ` ${n} bill ${n === 1 ? 'line' : 'lines'} posted at the old region's factor ${n === 1 ? 'was' : 'were'} posted again at ${regionWords(region)}'s.` : ''}`)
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
        <Field label="Grid region (eGRID subregion)">
          {(id) => (
            <select id={id} className="ds-input" value={region} onChange={(e) => setRegion(e.target.value)}>
              <option value="">Not set</option>
              {/* UI-8: each region in words, "New York City and Westchester (NYCW)", not the bare code. */}
              {[...new Set([...subregions, ...(facility.region_code ? [facility.region_code] : [])])].sort((a, b) => String(regionWords(a)).localeCompare(String(regionWords(b)))).map((s) => (
                <option key={s} value={s}>
                  {regionWords(s)}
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
