'use client'

// The retailer and CDP pack on Reports (Stage 6, finish-line answer 3): the year's scope 1 and 2, each line with its
// bills and rows; projects as tonnes avoided a year; the figures a CDP supply-chain request asks for; scope 3 by
// category. Every figure comes from GET /api/w/reports/pack (lib/reports/pack.ts); nothing is worked out here.

import { useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { Num, Problem, Table, Why, useWs, usd, ws } from '@/components/lcapix/workspace/ws'
import { tidyNumbers } from '@/lib/text/clip'

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)
const muted = { fontSize: 12, color: 'var(--ds-text-2)' } as const

function Lines({ lines }: { lines: any[] }) {
  if (!lines.length) return null
  return (
    <Table
      head={['What', 'Quantity', 'kg per unit', 'Tonnes', 'Factor', 'From']}
      rows={lines.map((l) => [
        l.what,
        <span key="q"><Num v={l.quantity} dp={3} /> {l.unit}</span>,
        l.kgPerUnit == null ? '' : <Num key="f" v={Number(l.kgPerUnit).toPrecision(6)} />,
        <Num key="t" v={l.t} dp={3} unit={`t ${l.gas}`} />,
        // A published rate is cited exactly in the export; the screen rounds it ("NYCW 865.7 lb CO2/MWh").
        <span key="s" style={muted}>{tidyNumbers(String(l.source ?? ''))}</span>,
        <span key="r" style={muted}>{l.from}</span>,
      ])}
    />
  )
}

export function CarbonPack() {
  const { data, error } = useWs<any>('/reports/pack')
  const [open, setOpen] = useState<string | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  if (!data) return <Problem error={error} />
  if (data.empty) {
    return (
      <div className="ds-card ds-card-pad ds-headed" data-testid="carbon-pack">
        <h2 className="ds-sec-title ds-headed-title">The retailer and CDP pack</h2>
        <p style={{ fontSize: 13, margin: 0 }}>{data.empty}</p>
      </div>
    )
  }
  const get = (f: 'pdf' | 'html' | 'csv') => ws.download(`/reports/pack?format=${f}`, `carbon-pack-${data.year}.${f}`).catch((e) => setFileError(e.message))
  const r = data.retailer
  return (
    <div className="ds-card ds-card-pad ds-headed" data-testid="carbon-pack">
      <div className="ds-headed-title" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <h2 className="ds-sec-title" style={{ flex: 1 }}>The retailer and CDP pack, {data.year}</h2>
        <Button size="small" disabled={!data.ready} onClick={() => get('pdf')}>PDF</Button>
        <Button size="small" disabled={!data.ready} onClick={() => get('html')}>HTML</Button>
        <Button size="small" disabled={!data.ready} onClick={() => get('csv')}>CSV</Button>
      </div>
      <p style={{ ...muted, margin: '4px 0 0' }}>{data.site}, {data.year}.</p>
      <Why id="pack-about-why"><span>{data.question} {data.site}; {data.period.said}. Every figure names the bills and file rows it came from.</span></Why>
      <Problem error={fileError} onClose={() => setFileError(null)} />
      {data.checks.length > 0 && (
        <ul style={{ fontSize: 13, margin: '8px 0 0', paddingLeft: 18 }}>
          {data.checks.map((c: any) => <li key={c.said} style={{ color: c.verdict === 'fails' ? 'var(--ds-danger, #a33)' : undefined }}>{c.verdict === 'fails' ? 'Not ready: ' : 'Note: '}{c.said}</li>)}
        </ul>
      )}

      <h3 className="ds-sub-title">For a retailer's supplier programme</h3>
      <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
        <div><div style={muted}>Scope 1 and 2</div>{r.scope1And2.t == null ? <span style={{ color: 'var(--ds-text-2)' }}>not counted</span> : <Num v={r.scope1And2.t} unit="t CO2e" dp={3} big />}<div style={muted}>{cap(r.scope1And2.said)}</div></div>
        <div><div style={muted}>Projects, avoided a year</div>{r.avoidedTPerYear == null ? <span style={{ color: 'var(--ds-text-2)' }}>none yet</span> : <Num v={r.avoidedTPerYear} unit="t CO2e" dp={3} big />}<div style={muted}>{cap(r.avoidedSaid)}</div></div>
      </div>
      {r.projects.length > 0 && (
        <Table head={['Cut', 'Status', 't CO2e avoided a year', 'How', 'Cost']} rows={r.projects.map((p: any) => [
          <span key="n">{p.number != null ? `${p.number}. ` : ''}{p.nameSource ? <a className="ds-link" href={p.nameSource} target="_blank" rel="noreferrer">{p.name}</a> : p.name}</span>,
          p.status, <Num key="t" v={p.tPerYear} unit="t CO2e" dp={3} />, <span key="h" style={muted}>{p.how}; {p.source}</span>, p.cost == null ? <span key="c" style={muted}>not given</span> : usd(p.cost),
        ])} />
      )}

      <h3 className="ds-sub-title">For a CDP supply-chain request</h3>
      <Why id="pack-cdp-why" label="The CDP figures">
      <p style={{ margin: '0 0 6px' }}>{r.about}</p>
      <p style={{ margin: '0 0 6px' }}>{data.cdp.about}</p>
      <Table head={['Figure', 'Value']} rows={data.cdp.figures.map((f: any) => [f.name, <span key="v">{tidyNumbers(String(f.value ?? ''))}{f.why ? <span style={muted}> ({tidyNumbers(String(f.why))})</span> : null}</span>])} />
      </Why>
      <p style={{ fontSize: 13, margin: '8px 0 0' }}>
        <b>Customer allocations: </b>
        {data.cdp.allocations.rows.length ? null : `not yet. Needs ${data.cdp.allocations.needs.join('; and ')}.`}
      </p>
      {(data.cdp.allocations.basis ?? []).length > 0 && <Why id="pack-allocations-why">{(data.cdp.allocations.basis ?? []).map((b: string) => <p key={b} style={{ margin: '2px 0 0' }}>{cap(b)}.</p>)}</Why>}
      {data.cdp.allocations.rows.length > 0 && <Table head={['Customer', 't CO2e', 'How']} rows={data.cdp.allocations.rows.map((a: any) => [a.customer, <Num key="t" v={a.t} dp={3} />, <span key="h" style={muted}>{a.how}</span>])} />}

      <h3 className="ds-sub-title">Energy, water and waste</h3>
      <Table head={['Carrier', 'Quantity', 'Unit', 'MWh']} rows={[...data.energy.rows.map((e: any) => [e.carrier, <Num key="q" v={e.quantity} dp={e.unit === 'kWh' ? 0 : 3} />, e.unit, <Num key="m" v={e.mwh} dp={1} />]), ['Total', '', '', <Num key="t" v={data.energy.totalMWh} dp={1} />]]} />
      <p style={{ ...muted, margin: '6px 0 0' }}>Intensity: {data.intensity.kgPerUnit ? <><Num v={data.intensity.kgPerUnit} dp={3} /> kg CO2e per {data.intensity.unit === 'units' ? 'unit' : data.intensity.unit} made</> : 'not worked out'}.</p>
      <Why id="pack-intensity-why"><span>{data.intensity.said}. Water: {data.water}. Waste: {data.waste}.</span></Why>

      <h3 className="ds-sub-title">Scope 1 and 2, line by line</h3>
      {data.scopes.map((s: any) => (
        <div key={s.id} style={{ marginTop: 8 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'baseline' }}>
            <span style={{ fontWeight: 600, fontSize: 13, flex: 1 }}>{s.label}</span>
            {s.t == null ? <span style={{ color: 'var(--ds-text-2)' }}>not counted</span> : <Num v={s.t} unit={`t ${s.gas}`} dp={3} />}
            {s.lines.length > 0 && <button type="button" className="ds-link" onClick={() => setOpen(open === s.id ? null : s.id)}>{open === s.id ? 'Hide the lines' : 'Show the lines'}</button>}
          </div>
          {s.note && <div style={muted}>{cap(s.note)}</div>}
          {open === s.id && <Lines lines={s.lines} />}
        </div>
      ))}

      <h3 className="ds-sub-title">Scope 3, category by category</h3>
      <p style={{ ...muted, margin: '0 0 6px' }}>{cap(data.scope3Summary.said)}.</p>
      <Why id="pack-scope3-why" label="The 15 categories">
      <Table head={['Category', 't CO2e', 'What it came from, or why it is left out']} rows={data.scope3.map((c: any) => [`${c.n}. ${c.name}`, c.t == null ? <span key="t" style={{ color: 'var(--ds-text-2)' }}>left out</span> : <Num key="t" v={c.t} dp={3} />, <span key="s" style={muted}>{cap(c.said)}</span>])} />
      </Why>
    </div>
  )
}
