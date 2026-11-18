'use client'

// Site (stage E): "What does this site cost and emit, and what are we missing?" Scope 1 and 2 (location and market
// side by side), energy, cost and its share of sales, the three costs per unit and why they differ, coverage with
// what each gap blocks, peers, and the records reconciled against what the products carry.

import Link from 'next/link'
import { KeyValue } from '@/components/lcapix/ds'
import { Num, Pad, Problem, Question, Table, useWs } from '@/components/lcapix/workspace/ws'

export default function SitePage() {
  const { data, error } = useWs<any>('/site')
  if (!data) return <Pad><Problem error={error} /></Pad>
  if (data.empty) return <><Question q={data.question}><span>{data.empty}</span></Question><Pad><Link className="ds-link" href="/w/records">Go to Records</Link></Pad></>
  const e = data.emissions, u = data.perUnit
  return (
    <>
      <Question q={data.question}>
        <div style={{ display: 'flex', gap: 32, alignItems: 'baseline', flexWrap: 'wrap' }}>
          <span><Num v={e.totalLocationT} unit="t CO2e" dp={1} big /> <span style={{ color: 'var(--ds-text-2)' }}>scope 1 and 2 (location)</span></span>
          <span><Num v={data.cost.energy} unit="$" dp={0} big /> <span style={{ color: 'var(--ds-text-2)' }}>energy, {data.cost.shareOfSales}% of sales</span></span>
          <span style={{ color: 'var(--ds-text-2)' }}>Plant {data.plant.id}, FY{data.plant.fiscalYear.value}, {String(data.plant.products.value ?? '')}</span>
        </div>
      </Question>
      <Pad>
        <h2 className="ds-section-label">Emissions</h2>
        <Table head={['Scope', 'kg CO2e', 'How']} rows={[
          ['Scope 1 (natural gas)', <Num key="1" v={e.scope1Kg} dp={1} trace={e.trace.scope1} />, e.trace.scope1],
          ['Scope 2, location', <Num key="2" v={e.scope2LocationKg} dp={1} trace={e.trace.scope2Location} />, e.trace.scope2Location],
          ['Scope 2, market', <Num key="3" v={e.scope2MarketKg} dp={1} trace={e.trace.scope2Market} />, e.trace.scope2Market],
          ['Scope 3', '', e.scope3],
        ]} />
        <h2 className="ds-section-label" style={{ marginTop: 20 }}>Energy and cost</h2>
        <KeyValue rows={[['Electricity', <Num key="e" v={data.energy.electricityMWh} unit="MWh" />], ['Natural gas', <Num key="g" v={data.energy.gasMWh} unit="MWh" />], ['Total', <Num key="t" v={data.energy.totalMWh} unit="MWh" />], ['Renewable', data.energy.renewable]]} />
        <Table head={['Charge', 'Cost $', 'Usage', 'Cell']} rows={data.cost.byKind.map((k: any) => [k.label ?? k.code, <Num key="c" v={k.cost} dp={2} />, k.usage != null ? `${k.usage} ${k.unit ?? ''}` : '', k.cell])} />
        {u && (
          <>
            <h2 className="ds-section-label" style={{ marginTop: 20 }}>Energy cost per unit: three answers, and why</h2>
            <Table head={['', '$ per unit', 'Why']} rows={[
              ['Paid', <Num key="p" v={u.paid.value} dp={4} />, u.paid.why],
              ['Should cost', <Num key="s" v={u.shouldCost.value} dp={4} />, u.shouldCost.why],
              ['Charged to the job', <Num key="c" v={u.charged.value} dp={4} />, u.charged.why],
            ]} />
          </>
        )}
        <h2 className="ds-section-label" style={{ marginTop: 20 }}>What we have, and what is missing</h2>
        <Table head={['Records', 'Have', 'Missing blocks']} rows={data.coverage.map((c: any) => [c.what, c.status, c.blocks ?? c.from ?? ''])} />
        {data.peers && <p style={{ fontSize: 13 }}>Peers: {data.peers.plants} plants with NAICS {String(data.peers.naics)} in the ITAC database spend a median {data.peers.energyShareOfSalesMedian}% of sales on energy (this plant {data.cost.shareOfSales}%). {data.peers.source}.</p>}
        <h2 className="ds-section-label" style={{ marginTop: 20 }}>Records against the products</h2>
        <Table head={['', '$']} rows={[
          ['Energy in the records', <Num key="r" v={data.reconciliation.records} dp={2} />],
          ...data.reconciliation.lines.map((l: any) => [`${l.product}: ${l.perUnit} x ${l.units} units`, <Num key={l.product} v={l.total} dp={2} />]),
          ['Not allocated to any product', <Num key="n" v={data.reconciliation.notAllocated} dp={2} />],
        ]} />
      </Pad>
    </>
  )
}
