'use client'

// Site (stage E): "What does this site cost and emit, and what are we missing?" First where the money goes (the
// ledger: every dollar of the year's cost of making, in the products, unused capacity, materials or not placed yet),
// then scope 1 and 2 (location and market side by side), energy, cost and its share of sales, the three costs per unit
// and why they differ, coverage with what each gap blocks, peers, and the records reconciled against what the products
// carry.

import Link from 'next/link'
import { useState } from 'react'
import { Button, KeyValue } from '@/components/lcapix/ds'
import { Field, Num, Pad, Problem, Question, Section, Table, Why, useWs, ws } from '@/components/lcapix/workspace/ws'
import { useSitePick } from '@/components/lcapix/workspace/site-pick'
import { SiteLedger } from '@/components/lcapix/site/site-ledger'
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)

/** L3: a tariff, the volume or the electricity supplier changed, the site before and after (nothing is saved). */
function WhatIf() {
  const [c, setC] = useState({ electricityPerKwh: '', demandPerKwMonth: '', gasPerMMBtu: '', unitsPerYear: '', factor: '', factorSource: '' })
  const [out, setOut] = useState<any>(null)
  const [error, setError] = useState<string | null>(null)
  const run = async () => {
    const body: Record<string, unknown> = { electricityPerKwh: c.electricityPerKwh, demandPerKwMonth: c.demandPerKwMonth, gasPerMMBtu: c.gasPerMMBtu, unitsPerYear: c.unitsPerYear }
    if (c.factor.trim()) body.electricityFactor = { value: c.factor, source: c.factorSource }
    try { setOut(await ws.post('/site/what-if', body)); setError(null) } catch (e: any) { setError(e.message) }
  }
  const row = (label: string, k: string, unit?: string, dp = 0) => [label, <Num key="b" v={out.before[k]} unit={unit} dp={dp} />, <Num key="a" v={out.after[k]} unit={unit} dp={dp} />, <Num key="d" v={out.after[k] == null || out.before[k] == null ? null : (Number(out.after[k]) - Number(out.before[k])).toFixed(dp)} unit={unit} dp={dp} />]
  return (
    <Section id="site-what-if" title="What if prices or volume change?">
      <div className="wi-fields">
        <Field row label="Electricity $/kWh" value={c.electricityPerKwh} onChange={(v) => setC({ ...c, electricityPerKwh: v })} />
        <Field row label="Demand $/kW-month" value={c.demandPerKwMonth} onChange={(v) => setC({ ...c, demandPerKwMonth: v })} />
        <Field row label="Gas $/MMBtu" value={c.gasPerMMBtu} onChange={(v) => setC({ ...c, gasPerMMBtu: v })} />
        <Field row label="Units a year" value={c.unitsPerYear} onChange={(v) => setC({ ...c, unitsPerYear: v })} />
        <Field row label="Supplier kg CO2e/kWh" value={c.factor} onChange={(v) => setC({ ...c, factor: v })} />
        <Field row label="Its source (contract, certificate)" value={c.factorSource} onChange={(v) => setC({ ...c, factorSource: v })} />
      </div>
      <div className="wi-go">
        <Button variant="primary" onClick={run}>Show the change</Button>
        <p>Empty fields keep the record's. Nothing is saved.</p>
      </div>
      <Problem error={error} />
      {out && (
        <>
          <ul style={{ fontSize: 13 }}>{out.changes.length ? out.changes.map((x: string) => <li key={x}>{x}</li>) : <li>nothing changed</li>}</ul>
          <Table head={['', 'Before', 'After', 'Change']} rows={[
            row('Units a year', 'units'), row('Electricity kWh', 'kwh'), row('Natural gas MMBtu', 'mmbtu'), row('Energy cost', 'cost', '$', 0), row('Energy cost per unit', 'perUnit', '$', 4),
            row('Scope 1 t CO2e', 'scope1T', undefined, 2), row('Scope 2 location t', 'scope2LocationT', undefined, 2), row('Scope 2 market t', 'scope2MarketT', undefined, 2),
          ]} />
        </>
      )}
    </Section>
  )
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthName = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1] ?? ym} ${ym.slice(0, 4)}`
// A per-unit figure on screen: rounded once, to 6 places, thousands grouped. The tie is worked on the unrounded figure.
const six = (x: string | number) => Number(x).toLocaleString('en-US', { minimumFractionDigits: 6, maximumFractionDigits: 6 })
const METRIC: Record<string, { label: string; short: string; unit?: string; pct?: boolean; dp: number }> = {
  energy_cost_per_sales: { label: 'Energy cost as a share of sales', short: 'energy share of sales', pct: true, dp: 2 },
  non_kwh_share: { label: 'Demand and fees as a share of the electricity bill', short: 'demand and fees', pct: true, dp: 1 },
  kwh_per_production_hour: { label: 'kWh per production hour', short: 'kWh an hour', dp: 1 },
  electricity_cost_per_kwh: { label: 'Electricity cost per kWh', short: 'electricity $/kWh', unit: '$', dp: 4 },
  gas_cost_per_mmbtu: { label: 'Natural gas cost per MMBtu', short: 'gas $/MMBtu', unit: '$', dp: 2 },
}

/** A scope's figure, or "not counted" and why: never a silent 0.0 (TR-2). */
function Scope({ kg, status, trace }: { kg: string | null; status: { counted: boolean; note: string | null }; trace?: string }) {
  if (!status.counted || kg == null) return <span style={{ color: 'var(--ds-text-2)' }}>not counted</span>
  return <Num v={kg} dp={1} trace={trace} />
}

/** Peers from the benchmark: each figure the site has beside plants of its industry; a figure with no value is left out (SITE-9). */
function Peers({ peers, share }: { peers: any; share: string | null }) {
  if (!peers) return null
  if (Array.isArray(peers.metrics)) {
    const rows = peers.metrics.filter((m: any) => m.value != null && METRIC[m.metric]).flatMap((m: any) => {
      const g = m.beside.find((b: any) => b.plants > 0 && b.median != null)
      if (!g) return []
      const fmt = (v: any, trace?: string) => (METRIC[m.metric].pct ? <Num v={(Number(v) * 100).toFixed(METRIC[m.metric].dp)} unit="%" dp={METRIC[m.metric].dp} trace={trace} /> : <Num v={v} unit={METRIC[m.metric].unit} dp={METRIC[m.metric].dp} trace={trace} />)
      return [[METRIC[m.metric].label, fmt(m.value, m.from), fmt(g.median), `${g.plants.toLocaleString('en-US')} plants, ${g.group}`, g.where ?? '']]
    })
    if (!rows.length) return null
    // The figures that sit outside the middle half of the peers, as one line each (doc 14 item 4: ranked findings).
    const outliers = peers.metrics.filter((m: any) => m.value != null && METRIC[m.metric]).flatMap((m: any) => {
      const g = m.beside.find((b: any) => b.plants > 0 && b.median != null)
      return g && /above the 75th|below the 25th/.test(g.where ?? '') ? [`${cap(METRIC[m.metric].short)} ${/above/.test(g.where) ? 'above' : 'below'} most peers`] : []
    })
    return (
      <Section title="Beside plants of the same industry">
        {outliers.length ? <p style={{ fontSize: 13, margin: 0 }} data-testid="site-peers-head">{outliers.join('. ')}.</p> : <p style={{ fontSize: 13, margin: 0 }}>In line with plants of its industry.</p>}
        <Why id="site-peers-why">
          <Table head={['', 'This site', 'Peers (median)', 'Peers', 'Where this site sits']} rows={rows} />
          <p style={{ margin: '6px 0 0' }}>{peers.peers?.source}</p>
        </Why>
      </Section>
    )
  }
  if (!peers.plants || peers.energyShareOfSalesMedian == null) return null
  return <p style={{ fontSize: 13 }}>Peers: {peers.plants} plants{peers.naics ? ` with NAICS ${peers.naics}` : ''} spend a median {peers.energyShareOfSalesMedian}% of sales on energy{share ? ` (this plant ${share}%)` : ''}. {peers.source}.</p>
}

/**
 * CHK-1: the site's verdict, as every screen shows it: each finding that does not pass, in plain words, with the rows
 * causing it (the bills that overlap or repeat, the days no bill covers). A failing one is red. When every check passes,
 * V1's short summary line: the verdict's own words. What passed (G3-4) sits behind "See the checks", in the same words,
 * so a person can still see what was checked.
 */
function SiteChecks({ check }: { check: any }) {
  const [shown, setShown] = useState(false)
  const open = (check?.findings ?? []).filter((f: any) => f.verdict !== 'passes')
  const passed = (check?.findings ?? []).filter((f: any) => f.verdict === 'passes')
  if (!open.length && !passed.length) return null
  return (
    <div className={open.length ? 'ds-callout' : 'ds-summary'} role="status" data-testid="site-checks" style={{ display: 'block' }}>
      {open.map((f: any) => (
        <div key={`${f.check}:${f.said}`} style={{ margin: '2px 0' }}>
          <p role={f.verdict === 'fails' ? 'alert' : undefined} style={{ margin: 0, color: f.verdict === 'fails' ? 'var(--ds-danger, #b42318)' : undefined }}>{f.said}</p>
          {f.verdict === 'fails' && f.rows?.length > 2 ? <ul style={{ margin: '2px 0 0 16px', padding: 0 }}>{f.rows.map((r: string) => <li key={r}>{r}</li>)}</ul> : null}
        </div>
      ))}
      {passed.length ? (<>
        <div className="ds-summary-line">
          {open.length ? null : <p style={{ margin: 0 }}>{check.said}</p>}
          <button type="button" className="ds-opener" aria-expanded={shown} aria-controls="site-checks-passed" onClick={() => setShown((x) => !x)}>See the checks</button>
        </div>
        <p id="site-checks-passed" data-testid="site-checks-passed" hidden={!shown} style={{ margin: '6px 0 0', color: 'var(--ds-text-2)' }}>
          Passes: {passed.map((f: any) => f.said).join(' ')}
        </p>
      </>) : null}
    </div>
  )
}

/**
 * V1's "what builds this number": the year's scope 1 and 2 (location) total, stream by stream (electricity and each fuel
 * the bills have), each stream's kg and its share as a bar. The figures are the emission run's own; a stream it could not
 * count says so and has no bar.
 */
function Builds({ b }: { b: any }) {
  if (!b?.streams?.length) return null
  return (
    <Section id="site-builds" title="What builds this number" aside="scope 1 and 2 (location), kg CO2e">
      <ul className="ds-builds">
        {b.streams.map((x: any) => (
          <li key={x.name} className="ds-build">
            <div className="ds-build-head">
              <span className="ds-build-name">{x.name}</span>
              <span className="ds-build-fig">{x.kg == null ? 'not counted' : <><Num v={x.kg} unit="kg" dp={1} /> · {x.share}%</>}</span>
            </div>
            <div className="ds-build-track" aria-hidden="true"><div className="ds-build-bar" style={{ width: `${x.share ?? 0}%` }} /></div>
          </li>
        ))}
      </ul>
      <div className="ds-build-total"><span>Scope 1 and 2 (location)</span><Num v={b.totalKg} unit="kg CO2e" dp={1} /></div>
    </Section>
  )
}

export default function SitePage() {
  // T4, C3: one site when the top bar picks one, else the whole company.
  const { site: picked, sites } = useSitePick()
  const { data, error } = useWs<any>(picked ? `/site?site=${picked.id}` : '/site')
  if (!data) return <Pad><Problem error={error} /></Pad>
  // No bills: with the year's profit and loss, the ledger leads and the bills wait below it; with neither, the empty state.
  if (data.empty && (data.ledger || data.costOpen)) return (
    <>
      <Question q={data.question} />
      <div className="v2-body v2-body--one">
        <div className="v2-col">
          <SiteLedger l={data.ledger} costOpen={data.costOpen} />
          <p className="stat-note" data-testid="site-waits-for-bills">Energy and carbon wait for the site&apos;s bills. {data.empty} <Link className="ds-link" href="/w/records">Go to Records</Link></p>
        </div>
      </div>
    </>
  )
  if (data.empty) return <><Question q={data.question}><span>{data.empty}</span></Question><Pad><Link className="ds-link" href="/w/records">Go to Records</Link></Pad></>
  const e = data.emissions, u = data.perUnit, st = e.status, d = data.demand
  // The header drops any part with no value (SITE-9): no "% of sales" with no sales, no empty products clause.
  const plant = [sites.length > 1 && !picked ? `All ${sites.length} sites` : data.plant.id, data.plant.fiscalYear.value ? String(data.plant.fiscalYear.value) : null, data.plant.products.value ? String(data.plant.products.value) : null].filter(Boolean).join(', ')
  const leftOut = [!st.scope1.counted ? 'scope 1' : null, !st.scope2Location.counted ? 'scope 2' : null].filter(Boolean)
  const held = data.check?.findings.find((f: any) => f.verdict === 'fails' && f.withholds?.includes('energy')) ?? null
  return (
    <>
      <Question q={data.question} />
      <div className={held ? 'v2-body v2-body--one' : 'v2-body v2-body--wide'}>
      <div className="v2-col">
        {/* The screen leads with where the money goes (the ledger); a failing verdict holds it back with the rest. */}
        {held ? null : <SiteLedger l={data.ledger} costOpen={data.costOpen} />}
        <div className="stat-row">
          {/* CHK-1: a failing site verdict (the same bill twice) holds the year's numbers back until it is fixed. */}
          {held ? <div className="stat"><span className="stat-label">for energy, cost or carbon: {held.short} (below)</span><span className="ds-big-word">No number</span>{plant ? <span className="stat-note">{plant}</span> : null}</div>
          : leftOut.length === 2
            ? <div className="stat"><span className="stat-label">scope 1 and 2: see Emissions for why</span><span className="ds-big-word">Not counted</span></div>
            : <div className="stat"><span className="stat-label">scope 1 and 2 (location){leftOut.length ? `, ${leftOut[0]} not counted` : ''}</span><Num v={e.totalLocationT} unit="t CO2e" dp={1} big />{plant ? <span className="stat-note">{plant}</span> : null}</div>}
          {held ? null : <div className="stat"><span className="stat-label">energy{data.cost.shareOfSales != null ? `, ${data.cost.shareOfSales}% of sales` : ''}</span><Num v={data.cost.energy} unit="$" dp={0} big />{plant && leftOut.length === 2 ? <span className="stat-note">{plant}</span> : null}</div>}
        </div>
        <SiteChecks check={data.check} />
        {held ? null : (<>
        <Builds b={data.builds} />
        <Section title="Emissions">
        {(() => {
          const how: Array<[string, any, any]> = [
            [data.builds?.streams?.some((x: any) => x.name === 'Refrigerant') ? 'Scope 1 (fuels burned on site, refrigerant)' : 'Scope 1 (fuels burned on site)', <Scope key="1" kg={e.scope1Kg} status={st.scope1} trace={e.trace.scope1} />, st.scope1.counted ? [e.trace.scope1, st.scope1.note].filter(Boolean).join('. ') : st.scope1.note],
            ['Scope 2, location', <Scope key="2" kg={e.scope2LocationKg} status={st.scope2Location} trace={e.trace.scope2Location} />, st.scope2Location.counted ? [e.trace.scope2Location, st.scope2Location.note].filter(Boolean).join('. ') : st.scope2Location.note],
            ['Scope 2, market', <Scope key="3" kg={e.scope2MarketKg} status={st.scope2Market} trace={e.trace.scope2Market} />, st.scope2Market.counted ? [e.trace.scope2Market, st.scope2Market.note].filter(Boolean).join('. ') : st.scope2Market.note],
            ['Scope 3', <Scope key="4" kg={e.scope3Kg} status={st.scope3} />, e.scope3],
          ]
          return <>
            <Table head={['Scope', 'kg CO2e']} rows={how.map(([w, k]) => [w, k])} />
            <Why id="site-emissions-why">{how.map(([w, , h]) => <p key={w} style={{ margin: '0 0 4px' }}>{w}: {h}</p>)}</Why>
          </>
        })()}
        </Section>
        <Section title="Energy and cost">
        <KeyValue rows={[['Electricity', <Num key="e" v={data.energy.electricityMWh} unit="MWh" dp={1} />], ['Natural gas', data.energy.gasMWh == null ? 'no gas bills in the records' : <Num key="g" v={data.energy.gasMWh} unit="MWh" dp={1} />], ...(data.energy.fuels ?? []).map((x: any) => [x.name.charAt(0).toUpperCase() + x.name.slice(1), <Num key={x.name} v={x.mwh} unit="MWh" dp={1} />]), ['Total', <Num key="t" v={data.energy.totalMWh} unit="MWh" dp={1} />], ['Renewable', data.energy.renewable]]} />
        <Table head={['Charge', 'Cost', 'Usage']} rows={data.cost.byKind.map((k: any) => [k.label ?? k.code, <Num key="c" v={k.cost} unit="$" dp={2} />, k.usage != null ? <Num key="u" v={k.usage} unit={k.unit ?? undefined} dp={Number(k.usage) % 1 ? 1 : 0} /> : ''])} />
        <Why id="site-charges-why">{data.cost.byKind.map((k: any) => <p key={k.label ?? k.code} style={{ margin: '0 0 4px' }}>{k.label ?? k.code}: {k.cell}</p>)}</Why>
        {d && d.unit === 'kW-months' && <p style={{ fontSize: 13 }}>Electricity demand: <Num v={d.kwMonths} unit="kW-months" dp={0} /> for the year, as the record states it (it gives no monthly peaks).</p>}
        </Section>
        {d && d.unit === 'kW' && d.months.length > 0 && (
          <Section title="Electricity demand: peak kW by month">
            <p style={{ fontSize: 13, margin: '0 0 6px' }}>Highest in the year: <Num v={d.peakKw} unit="kW" dp={1} /> ({monthName(d.peakMonth)}). Each bill states its month's peak; peaks are never added up.</p>
            <Table head={d.months.map((m: any) => monthName(m.month))} rows={[d.months.map((m: any) => <Num key={m.month} v={m.kw} unit="kW" dp={1} />)]} />
          </Section>
        )}
        {u && (
          <Section title="Energy cost per unit: three answers, and why" flush>
            <Table head={['', '$ per unit', 'Why']} rows={[
              ['Paid', <Num key="p" v={u.paid.value} dp={4} />, u.paid.why],
              ['Should cost', <Num key="s" v={u.shouldCost.value} dp={4} />, u.shouldCost.why],
              ['Charged to the job', <Num key="c" v={u.charged.value} dp={4} />, u.charged.why],
            ]} />
          </Section>
        )}
        </>)}
        {data.coverage ? <Section title="What we have, and what is missing">
        {(() => {
          const gaps = data.coverage.filter((c: any) => c.status !== 'yes')
          return <p style={{ fontSize: 13, margin: 0 }} data-testid="site-coverage-head">{data.coverage.length - gaps.length} of {data.coverage.length} in{gaps.length ? `; ${gaps.map((c: any) => `${c.what} ${c.status === 'partial' ? 'in part' : 'missing'}`).join(', ')}` : ''}.</p>
        })()}
        <Why id="site-coverage-why">
        <Table head={['Records', 'Have']} rows={data.coverage.map((c: any) => [c.what, c.status === 'yes' ? 'yes' : c.status === 'partial' ? 'in part' : 'missing'])} />{data.coverage.map((c: any) => <p key={c.what} style={{ margin: '0 0 4px' }}>{c.what}: {[c.from, c.blocks ? `missing: ${c.blocks}` : null].filter(Boolean).join('; ') || (c.status === 'yes' ? 'in' : 'missing')}</p>)}</Why>
        </Section> : null}
        {held ? null : (<>
        <Peers peers={data.peers} share={data.cost.shareOfSales} />
        {data.reconciliation ? <Section title="Records against the products">
        {data.reconciliation.by === 'units made' ? (<>
          <p style={{ fontSize: 13, margin: 0 }}>
            The site&apos;s bills for {data.reconciliation.year} {data.reconciliation.tied ? 'reach the products to the cent and the gram.' : 'do not tie to the products: see why.'}
          </p>
          <Why id="site-tie-why" open={!data.reconciliation.tied}>
          <p style={{ margin: '0 0 6px' }}>
            What the steps carry on the Plant map{data.reconciliation.carried ? ', then' : ''} each product&apos;s part of the bills per unit times the units made, plus what is left, add up to the bills.
          </p>
          <Table head={['', '$', 'kg CO2e']} rows={[
            [`The site's bills, ${data.reconciliation.year}`, <Num key="r" v={data.reconciliation.records} unit="$" dp={2} />, <Num key="rk" v={data.reconciliation.kg.records} unit="kg" dp={3} />],
            ...(data.reconciliation.carried ? [["Carried by the steps' drivers (each step's energy at its place on the Plant map)", <Num key="c" v={data.reconciliation.carried.cost} unit="$" dp={2} />, <Num key="ck" v={data.reconciliation.carried.kg} unit="kg" dp={3} />]] : []),
            ...data.reconciliation.lines.map((l: any) => [
              l.perUnit != null
                // Each per-unit figure rounded once, to 6 places (round once, at display); the tie is worked on the
                // unrounded figures, and the sentence says so.
                ? `${l.product}: $${six(l.perUnit)} and ${six(l.perUnitKg)} kg of the bills per unit x ${Number(l.units).toLocaleString('en-US')} made (unit: ${l.unitWords ?? l.unit}); worked on the unrounded figures, this gives its share to the cent and the gram`
                : `${l.product}: ${Number(l.units).toLocaleString('en-US')} made, its share whole (${l.why})`,
              <Num key={l.product} v={l.total} unit="$" dp={2} />, <Num key={`${l.product}-kg`} v={l.kg} unit="kg" dp={3} />,
            ]),
            ...data.reconciliation.remainder.map((r: any, i: number) => [`Not shared to a product: ${r.reason}`, <Num key={`n${i}`} v={r.cost} unit="$" dp={2} />, <Num key={`nk${i}`} v={r.kg} unit="kg" dp={3} />]),
          ]} />
          {data.reconciliation.overhead && (
            <p style={{ margin: '6px 0 0' }} data-testid="site-overhead-apart">
              Not in this tie: <Num v={data.reconciliation.overhead} unit="$" dp={2} /> of overhead spend from the accounts, placed at the site&apos;s rest on the Plant map and shared to the products by the same key. It is not on the bills; each product&apos;s cost on Products carries its part, and Home shows the year&apos;s whole cost.
            </p>
          )}
          </Why>
        </>) : (
        <Table head={['', '$']} rows={[
          ['Energy in the records', <Num key="r" v={data.reconciliation.records} unit="$" dp={2} />],
          ...data.reconciliation.lines.map((l: any) => [`${l.product}: $${six(l.perUnit)} x ${Number(l.units).toLocaleString('en-US')} units; worked on the unrounded figure, this gives its share to the cent`, <Num key={l.product} v={l.total} unit="$" dp={2} />]),
          ['Not allocated to any product', <Num key="n" v={data.reconciliation.notAllocated} unit="$" dp={2} />],
        ]} />
        )}
        </Section> : <p className="stat-note">The products and the ledger are the whole company's: pick All sites to see them.</p>}
        </>)}
      </div>
      {held || data.site ? null : <div className="v2-col"><WhatIf /></div>}
      </div>
    </>
  )
}
