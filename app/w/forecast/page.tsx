'use client'

// Forecast (Stage 5, answer 5): "What will the coming years cost and emit?" From the bills, starting this calendar
// year: each month is last year's same month, its daily average times its days; a month no bill covers is shown missing.
// T1: the first answer is the twelve months after the last bill, with the range the bill should land in when there are two
// years of bills, and how past forecasts did. The cuts done and the cuts accepted on Plan come off from their in-service dates; cuts can be tried
// here without keeping them. Later years move the dollars by EIA's outlook cases.
//
// R3 (doc 14): when the plant's steps carry its energy (drivers on the map), the forecast is from production: each
// product's units by year (planned here, else held at the reporting year's units made) times what one takes from its
// places, plus the base load the drivers do not explain, held fixed. The screen names every input.

import { useEffect, useState } from 'react'
import { Field, Num, Pad, Problem, Question, Section, Table, Why, useWs, ws } from '@/components/lcapix/workspace/ws'

const t = (kg: string | null | undefined) => (kg == null ? null : (Number(kg) / 1000).toFixed(3))
const n = (x: string | number) => Number(x).toLocaleString('en-US', { maximumFractionDigits: 6 })

/** The units planned of each product by year: one explicit Save, with where the figures come from and their kind. */
function Planner({ data, onSaved }: { data: any; onSaved: () => void }) {
  const p = data.production
  const years: number[] = data.rows.map((r: any) => r.year)
  const current = (id: string, y: number) => p.products.find((x: any) => x.id === id)?.plans.find((x: any) => x.year === y)?.units
  const shown = (id: string, y: number) => { const u = current(id, y); return u == null ? '' : n(u) }
  const initial = () => Object.fromEntries(p.products.flatMap((pr: any) => years.map((y) => [`${pr.id}|${y}`, shown(pr.id, y)])))
  const [vals, setVals] = useState<Record<string, string>>(initial)
  const [kind, setKind] = useState('typed')
  const [source, setSource] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setVals(initial()), [data])
  const clean = (v: string) => v.replace(/,/g, '').trim()
  const edits = Object.entries(vals).filter(([k, v]) => { const [id, y] = k.split('|'); return clean(v) !== clean(current(id, Number(y)) ?? '') })
  const save = () => {
    setBusy(true); setError(null); setSaid(null)
    ws.post('/forecast/plans', { plans: edits.map(([k, v]) => { const [id, y] = k.split('|'); return { product: id, year: Number(y), units: clean(v) || null } }), kind, source })
      .then((d: any) => { setSaid(`Saved: ${d.changed} change${d.changed === 1 ? '' : 's'} to the plan.`); onSaved() })
      .catch((e) => setError(e.message))
      .finally(() => setBusy(false))
  }
  return (
    <Section title="Units by year" flush>
      <p style={{ fontSize: 13 }}>
        Empty years hold {p.reportingYear ?? 'the reporting year'}&apos;s units{p.reportingYear ? '' : ' (none are in the records: plan the units)'}.
      </p>
      <Table
        head={['Product', ...years.map((y) => String(y))]}
        rows={p.products.map((pr: any) => [
          <span key="n">{pr.name}<br /><span style={{ fontSize: 12, color: 'var(--ds-text-3)' }}>in {pr.unit}s{pr.made != null ? `; ${p.reportingYear}: ${n(pr.made)} made` : ''}</span></span>,
          ...years.map((y) => {
            const plan = pr.plans.find((x: any) => x.year === y)
            return (
              <span key={y} style={{ display: 'inline-flex', flexDirection: 'column', gap: 2 }}>
                <input className="ds-input" style={{ width: 84 }} aria-label={`Units of ${pr.name} in ${y}`} value={vals[`${pr.id}|${y}`] ?? ''}
                  placeholder={pr.made != null ? n(pr.made) : 'none'}
                  onChange={(e) => setVals({ ...vals, [`${pr.id}|${y}`]: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} />
                {/* The cell says only what kind the figure is; the source and who gave it are named under What it reads. */}
                <span style={{ fontSize: 11, color: 'var(--ds-text-3)' }} title={plan ? `${plan.kind}: ${plan.source}${plan.by ? `, by ${plan.by}` : ''}` : undefined}>
                  {plan ? plan.kind : pr.made != null ? 'held' : 'not planned'}
                </span>
              </span>
            )
          }),
        ])}
      />
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap', marginTop: 10 }}>
        <label style={{ display: 'inline-flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--ds-text-2)' }}>
          The figures are
          <select className="ds-input" aria-label="The figures are" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="typed">a plan someone gave (typed)</option>
            <option value="simulated">made up to try (simulated)</option>
          </select>
        </label>
        <Field label="Where they come from" value={source} onChange={setSource} width={260} placeholder="the 2027 sales plan" />
        <button type="button" className="ds-btn ds-btn--small" disabled={busy || !edits.length} onClick={save}>Save the plan{edits.length ? ` (${edits.length} change${edits.length === 1 ? '' : 's'})` : ''}</button>
      </div>
      {said && <p style={{ fontSize: 13 }} data-testid="plan-saved">{said}</p>}
      <Problem error={error} onClose={() => setError(null)} />
    </Section>
  )
}

function Production({ data, wp, reload }: { data: any; wp: any; reload: () => void }) {
  const p = data.production
  return (
    <>
      {p.held && (
        <div data-testid="forecast-held" style={{ fontSize: 13 }}>
          Of {data.year}&apos;s energy, <Num v={p.held.cost} unit="$" dp={2} /> ({p.held.percent}% of <Num v={p.held.of} unit="$" dp={2} />) is the base load.
          <Why id="forecast-held-why"><span>The base load is what {p.reportingYear}&apos;s bills held beyond what the steps carried. It does not move with the units; only what the drivers explain does.</span></Why>
        </div>
      )}
      <Planner data={data} onSaved={reload} />
      <Section title="The coming years" flush>
        <Table
          head={['Year', 'Units', 'kWh', 'MMBtu', '$ (reference)', 'EIA\'s low price', 'EIA\'s high price', 't CO2e', ...(wp ? ['With the cuts: $', 't CO2e'] : [])]}
          rows={data.rows.map((r: any) => [r.year, <Num key="u" v={r.units} dp={0} />, <Num key="k" v={r.kwh} dp={0} />, <Num key="m" v={r.mmbtu} dp={0} />, <Num key="c" v={r.cost.reference} dp={0} />, <Num key="l" v={r.cost.low} dp={0} />, <Num key="h" v={r.cost.high} dp={0} />, <Num key="t" v={r.carbonT} dp={3} />,
            ...(wp ? [<Num key="wc" v={r.withPlan?.cost} dp={0} />, <Num key="wt" v={t(r.withPlan?.kg)} dp={3} />] : [])])}
        />
        <Why id="forecast-prices-why"><span>{data.prices}.</span></Why>
      </Section>
      <Section title="Each product, a piece" flush>
        {p.years[0] && <p style={{ fontSize: 13 }} data-testid="forecast-piece-head">{p.years[0].year}: {p.years[0].products.map((x: any) => <span key={x.name}>{x.name} <Num v={x.cost} unit="$" dp={2} />, <Num v={x.kg} dp={3} /> kg CO2e. </span>)}</p>}
        <Why id="forecast-piece-why" label="Every year">
        <p style={{ margin: '0 0 6px' }}>Its own routing and parts, plus the base load{p.overhead ? ' and the overhead' : ''} over the year&apos;s units (before the plan&apos;s cuts, which come off the site). {p.reportingYear}&apos;s figure is the one Products shows.{p.overhead ? ` Overhead: ${p.overhead.said}.` : ''}</p>
        <Table
          head={['Year', 'Product', 'Units', 'From', '$ a piece', 'kg CO2e a piece']}
          rows={p.years.flatMap((y: any) => y.products.map((x: any) => [y.year, x.name, <Num key="u" v={x.units} dp={0} />, x.from, <Num key="c" v={x.cost} unit="$" dp={6} />, <Num key="k" v={x.kg} dp={6} />]))}
          empty="No product has units in these years: plan them above."
        />
        </Why>
      </Section>
      <Section title="What the products come to" flush>
        <Table
          tight
          head={['Year', 'All of it', 'Energy', 'Base load', 'Rates', ...(p.overhead ? ['Overhead'] : []), 'Parts, other', 't CO2e, with the parts']}
          rows={p.years.map((y: any) => [y.year, <Num key="a" v={y.all.cost} unit="$" dp={2} />, <Num key="e" v={y.all.energy} unit="$" dp={2} />, <Num key="b" v={y.all.base} unit="$" dp={2} />, <Num key="r" v={y.all.rates} unit="$" dp={2} />, ...(p.overhead ? [<Num key="o" v={y.all.overhead} unit="$" dp={2} />] : []), <Num key="p" v={y.all.rest} unit="$" dp={2} />, <Num key="k" v={Number(y.all.kg) / 1000} dp={3} />])}
        />
        <Why id="forecast-products-why">
        <p style={{ margin: 0 }}>Units x each a piece: the energy (as in the coming years, before cuts; the base load is part of it), the rates (people&apos;s time) and the rest (parts and other inputs).</p>
        {(() => {
          // The cross-screen fix (2026-12-10): this column is the products' whole footprints (Products' kg a piece x units), so
          // it is the site's own scope 1 and 2 (the coming years above) plus what the parts and their transport carry.
          const first = p.years[0]
          const site = data.rows.find((r: any) => r.year === first?.year)
          if (!first || !site) return null
          const parts = Number(first.all.kg) / 1000 - Number(site.carbonT)
          return <p style={{ margin: '6px 0 0' }} data-testid="forecast-carbon-words">The carbon here is each product&apos;s whole footprint, as Products gives it: in {first.year}, the site&apos;s own <Num v={site.carbonT} unit="t" dp={3} /> (scope 1 and 2, as in the coming years above) and <Num v={parts.toFixed(3)} unit="t" dp={3} /> that the products&apos; parts and their transport carry (scope 3, upstream).</p>
        })()}
        {p.products.some((x: any) => x.costCovers) && (
          <p style={{ margin: '6px 0 0' }} data-testid="forecast-unpriced">
            Parts, other counts only the inputs with a price: {p.products.filter((x: any) => x.costCovers).map((x: any) => x.name).join(' and ')} {p.products.filter((x: any) => x.costCovers).length === 1 ? 'has' : 'have'} inputs with none (named under What it reads). Price them on the Library to count them.
          </p>
        )}
        </Why>
      </Section>
      {p.machines && (
        <Section title="The machines, by their plan" flush>
          <p style={{ fontSize: 13 }} data-testid="forecast-machines">{p.machines.said}</p>
          <Why id="forecast-machines-why" label="By year">
          <Table
            tight
            head={['Year', 'Where', 'Depreciation', 'Maintenance', 'Capacity rate, an hour']}
            rows={[
              ...p.machines.places.map((m: any) => [`${p.reportingYear}, actual`, m.place, <Num key="d" v={m.actual.depreciation} unit="$" dp={2} />, <Num key="m" v={m.actual.repairs} unit="$" dp={2} />, m.rate ? <Num key="r" v={m.rate} unit="$" dp={4} /> : 'the overhead']),
              ...p.years.flatMap((y: any) => p.machines.places.map((m: any) => {
                const x = m.years.find((v: any) => v.year === y.year)
                return [y.year, m.place, <Num key="d" v={x?.depreciation} unit="$" dp={2} />, <Num key="m" v={x?.maintenance} unit="$" dp={2} />, x?.rate ? <Num key="r" v={x.rate} unit="$" dp={4} /> : x?.overhead ? <span key="o">overhead <Num v={x.overhead} unit="$" dp={2} /></span> : 'held']
              })),
            ]}
          />
          {p.machines.places.some((m: any) => m.years.some((y: any) => y.held.length)) && (
            <p style={{ margin: '6px 0 0' }}>{[...new Set(p.machines.places.flatMap((m: any) => m.years.flatMap((y: any) => y.held)))].join('. ')}.</p>
          )}
          </Why>
        </Section>
      )}
    </>
  )
}

/** R3: every input the forecast from production reads, named. */
function Inputs({ data }: { data: any }) {
  const p = data.production
  return (
    <div className="ds-card ds-card-pad" style={{ fontSize: 13 }} data-testid="forecast-inputs">
      <strong>What it reads</strong>
      <Why id="forecast-inputs-why">
      {p.products.map((pr: any) => (
        <div key={pr.id} style={{ marginTop: 8 }}>
          <div><strong>{pr.name}</strong>{pr.own ? <> : <Num v={pr.own.cost} unit="$" dp={6} /> and <Num v={pr.own.kg} dp={6} /> kg CO2e a {pr.unit} by its own routing and parts, today</> : `: not worked out (${pr.why})`}.</div>
          <div>Units: {pr.made != null ? `${n(pr.made)} made in ${p.reportingYear} (the production records)` : `none made in the records${p.reportingYear ? ` for ${p.reportingYear}` : ''}`}{pr.plans.length ? `; planned ${pr.plans.map((x: any) => `${x.year} ${n(x.units)} (${x.kind}: ${x.source}${x.by ? `, by ${x.by}` : ''})`).join(', ')}` : ''}.</div>
          {pr.madeIn && <div>{pr.madeIn}.</div>}
          {pr.spread && <div data-testid="forecast-spread">Its {data.year} by month: {pr.spread}.</div>}
          {pr.costCovers && <div>{pr.costCovers}.</div>}
          {pr.drivers.map((d: string) => <div key={d}>{d}.</div>)}
          {pr.rates.map((r: string) => <div key={r}>{r}.</div>)}
        </div>
      ))}
      {p.base.map((b: any) => (
        <div key={b.what} style={{ marginTop: 8 }} data-testid="forecast-base">
          The base load, {b.what}: {b.quantity != null ? <><Num v={b.quantity} dp={2} unit={b.unit} />, </> : null}<Num v={b.cost} unit="$" dp={2} /> and <Num v={b.kg} dp={3} /> kg CO2e a year. {p.reportingYear}&apos;s bills {b.metered.quantity != null ? <><Num v={b.metered.quantity} dp={2} unit={b.unit} />, </> : null}<Num v={b.metered.cost} unit="$" dp={2} />, less what the steps carried {b.carried.quantity != null ? <><Num v={b.carried.quantity} dp={2} unit={b.unit} />, </> : null}<Num v={b.carried.cost} unit="$" dp={2} />{b.standing.labels.length ? <>; of it the standing load ({b.standing.labels.join(', ')}) <Num v={b.standing.quantity} dp={2} unit={b.unit} /> and what no driver explains {b.gap != null ? <Num v={b.gap} dp={2} unit={b.unit} /> : 'not known'}</> : null}. Carbon at {b.factor}.
        </div>
      ))}
      {p.shared && <div style={{ marginTop: 8 }}>{p.shared}</div>}
      {p.others.map((o: string) => <div key={o}>{o}.</div>)}
      <div style={{ marginTop: 8 }}>Prices: {p.prices.join('; ')}. {data.prices}.</div>
      {p.notCounted.length > 0 && <div style={{ marginTop: 8 }}>Not counted: {p.notCounted.join('; ')}.</div>}
      </Why>
    </div>
  )
}

/** T1: the twelve months after the last bill, and the range the bill should land in, or why there is none. */
function Next({ n: x }: { n: any }) {
  if (x.why) return <span data-testid="forecast-next">No forecast by month: {x.why}</span>
  return (
    <div data-testid="forecast-next">
      <span style={{ fontSize: 18, fontWeight: 600 }}>The next 12 months, {x.from} to {x.to}: about <Num v={x.cost} unit="$" dp={2} /> and <Num v={x.carbonT} unit="t CO2e" dp={3} />.</span>
      <div data-testid="forecast-range">{x.low != null ? <>We expect the bills to land between <Num v={x.low} unit="$" dp={2} /> and <Num v={x.high} unit="$" dp={2} />, nine times in ten.</> : x.noRange}</div>
      <div style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>Made on {x.made} from {x.monthsBilled} months of bills.</div>
      <Why id="forecast-next-why">
        <p style={{ margin: 0 }}>{x.working}</p>
        {x.tested && <p style={{ margin: '6px 0 0' }}>{x.tested}</p>}
        {x.missing.length > 0 && <p style={{ margin: '6px 0 0' }}>Left out, with no bill to carry forward: {x.missing.join('; ')}.</p>}
      </Why>
    </div>
  )
}

/** T1: each bill beside its forecast. */
function Past({ rows }: { rows: any[] }) {
  const off = rows.filter((r) => Number(r.forecast) > 0).map((r) => Math.abs(Number(r.gap)) / Number(r.actual)).sort((a, b) => a - b)
  return (
    <Section title="How past forecasts did" flush id="forecast-past">
      {off.length > 0 && <p style={{ fontSize: 13 }}>Half of the last {rows.length} bills landed within {(100 * off[Math.floor((off.length - 1) / 2)]).toFixed(1)}% of their forecast.</p>}
      <Table tight head={['Bill', 'Service', 'Forecast', 'Real bill', 'Difference', 'Forecast made']}
        rows={rows.map((r) => [r.span, r.what, <Num key="f" v={r.forecast} unit="$" dp={2} />, <Num key="a" v={r.actual} unit="$" dp={2} />, <Num key="g" v={r.gap} unit="$" dp={2} />, r.basis])} />
      <Why id="forecast-past-why"><span>A forecast is kept each time bills are put in the books, and never changed. &quot;Worked out again&quot; means none was kept before that bill, so it is what the bills of a year before give now.</span></Why>
    </Section>
  )
}

export default function ForecastPage() {
  const plan = useWs<any>('/plan')
  const [chosen, setChosen] = useState<string[]>([])
  const { data, error, reload } = useWs<any>(`/forecast?chosen=${chosen.join(',')}`)
  if (!data) return <Pad><Problem error={error} /></Pad>
  if (data.empty) return <Question q={data.question}><span>{data.empty}</span></Question>
  const open = (plan.data?.options ?? []).filter((o: any) => o.status === 'candidate')
  const last = data.rows[data.rows.length - 1]
  const lo = Math.min(Number(last.cost.low), Number(last.cost.high)), hi = Math.max(Number(last.cost.low), Number(last.cost.high))
  const wp = data.total.withPlan
  const production = data.mode === 'production'
  return (
    <>
      <Question q={data.question}>{data.next && <Next n={data.next} />}</Question>
      <div className="v2-body">
      <div className="v2-col">
        <div className="stat-row">
          <div className="stat"><span className="stat-label">energy in {data.year}</span><Num v={data.total.cost} unit="$" dp={2} big /><span className="stat-note">in {last.year}, <Num v={lo} unit="$" dp={0} /> at EIA&apos;s low price and <Num v={hi} unit="$" dp={0} /> at its high price (2025 dollars)</span></div>
          <div className="stat"><Num v={data.total.carbonT} unit="t CO2e" dp={3} big />{wp && <span className="stat-note">with the accepted cuts: <Num v={wp.cost} unit="$" dp={2} /> and <Num v={wp.carbonT} unit="t CO2e" dp={3} /></span>}</div>
        </div>
        {data.notFromProduction && <p style={{ fontSize: 13 }} data-testid="forecast-not-production">From the bills, not from production: {data.notFromProduction}.</p>}
        {open.length > 0 && (
          <div className="ds-card ds-sec">
            <div className="ds-sec-head"><strong className="ds-sec-title">Try proposed cuts (not kept until accepted on Plan)</strong></div>
            <div className="ds-sec-body fc-try">
              {open.map((o: any) => (
                <label key={o.id}>
                  <input type="checkbox" checked={chosen.includes(o.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, o.id] : chosen.filter((x) => x !== o.id))} /> {o.number != null ? `#${o.number} ` : ''}{o.name}
                </label>
              ))}
            </div>
          </div>
        )}
        {data.tested && <p style={{ fontSize: 13 }} data-testid="forecast-tested">{data.tested}</p>}
        {production && <Production data={data} wp={wp} reload={reload} />}
        {production && !data.months && data.noMonths && <p style={{ fontSize: 13 }} data-testid="forecast-no-months">{data.year} by the year, with no months: {data.noMonths}.</p>}
        {data.months && (
          <Section title={`${data.year}, month by month`} flush>
            <p style={{ fontSize: 13 }}>12 months: <Num v={data.total.cost} unit="$" dp={2} /> and <Num v={data.total.kg} dp={3} /> kg CO2e.</p>
            <Why id="forecast-months-why" label="The months">
            {production && data.monthsRule && <p style={{ margin: '0 0 6px' }} data-testid="forecast-months-rule">{data.monthsRule}</p>}
            <Table
              head={['Month', 'From', 'kWh', 'MMBtu', '$', 'kg CO2e', ...(wp ? ['With the cuts: $', 'kg CO2e'] : [])]}
              rows={[
                ...data.months.map((m: any) => [m.month, m.missing ?? m.from, <Num key="k" v={m.kwh} dp={2} />, <Num key="m" v={m.mmbtu} dp={3} />, <Num key="c" v={m.cost} dp={2} />, <Num key="g" v={m.kg} dp={3} />,
                  ...(wp ? [<Num key="wc" v={m.withPlan?.cost} dp={2} />, <Num key="wg" v={m.withPlan?.kg} dp={3} />] : [])]),
                [<strong key="y">12 months</strong>, '', <Num key="k" v={data.total.kwh} dp={2} />, <Num key="m" v={data.total.mmbtu} dp={3} />, <Num key="c" v={data.total.cost} dp={2} />, <Num key="g" v={data.total.kg} dp={3} />,
                  ...(wp ? [<Num key="wc" v={wp.cost} dp={2} />, <Num key="wg" v={wp.kg} dp={3} />] : [])],
              ]}
            />
            </Why>
          </Section>
        )}
        {!production && (
        <Section title="The coming years" flush>
        <Table
          head={['Year', 'kWh', 'MMBtu', '$ (reference)', 'EIA\'s low price', 'EIA\'s high price', 't CO2e', ...(wp ? ['With the cuts: $', 't CO2e'] : [])]}
          rows={data.rows.map((r: any) => [r.year, <Num key="k" v={r.kwh} dp={0} />, <Num key="m" v={r.mmbtu} dp={0} />, <Num key="c" v={r.cost.reference} dp={0} />, <Num key="l" v={r.cost.low} dp={0} />, <Num key="h" v={r.cost.high} dp={0} />, <Num key="t" v={r.carbonT} dp={3} />,
            ...(wp ? [<Num key="wc" v={r.withPlan?.cost} dp={0} />, <Num key="wt" v={t(r.withPlan?.kg)} dp={3} />] : [])])}
        />
        <Why id="forecast-prices-why"><span>{data.prices}.</span></Why>
        </Section>
        )}
        {data.past?.length > 0 && <Past rows={data.past} />}
      </div>
      <div className="v2-col">
        <div className="ds-summary ds-notes">
          <strong>How it is worked out</strong>
          <Why id="forecast-notes-why">
          <p data-testid="forecast-rests">{data.rests}</p>
          <p>{data.rule}</p>
          <p>Carbon: {data.streams.map((s: any) => `${s.what}, ${s.factor}`).join('; ')}.</p>
          {data.missing.length > 0 && <p>Missing: {data.missing.join(', ')} (no bill covers {data.missing.length === 1 ? 'it' : 'them'}); the year leaves {data.missing.length === 1 ? 'it' : 'them'} out.</p>}
          </Why>
        </div>
        {production && <Inputs data={data} />}
        {(data.cuts.done.length > 0 || data.cuts.accepted.length > 0 || data.cuts.inBills.length > 0) && (
          <div className="ds-card ds-card-pad" style={{ fontSize: 13 }} data-testid="forecast-cuts">
            {data.cuts.done.length > 0 && <div>Done, taken off: {data.cuts.done.map((c: any) => `${c.name} from ${c.from} (${Number(c.kg).toLocaleString('en-US', { minimumFractionDigits: 3 })} kg in ${data.year})`).join('; ')}.</div>}
            {data.cuts.inBills.length > 0 && <div>Done before the bills end, so already in them: {data.cuts.inBills.map((c: any) => `${c.name} (${c.from})`).join('; ')}.</div>}
            {data.cuts.accepted.length > 0 && <div>Accepted on Plan or tried here (the second line): {data.cuts.accepted.map((c: any) => `${c.name} from ${c.from} (${Number(c.kg).toLocaleString('en-US', { minimumFractionDigits: 3 })} kg, $${Number(c.saves).toLocaleString('en-US', { minimumFractionDigits: 2 })} in ${data.year})`).join('; ')}.</div>}
          </div>
        )}
      </div>
      </div>
    </>
  )
}
