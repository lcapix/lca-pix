'use client'

// Forecast (stage G): "What will the coming years cost and emit?" The record after the changes done, year by year,
// with the range from the price outlook's cases (flat until the outlook is loaded, and it says so), and a second
// line with the plan items chosen here from the next year.

import { useState } from 'react'
import { Num, Pad, Problem, Question, Table, useWs } from '@/components/lcapix/workspace/ws'

export default function ForecastPage() {
  const plan = useWs<any>('/plan')
  const [chosen, setChosen] = useState<string[]>([])
  const { data, error } = useWs<any>(`/forecast?chosen=${chosen.join(',')}`)
  if (!data) return <Pad><Problem error={error} /></Pad>
  if (data.empty) return <Question q={data.question}><span>{data.empty}</span></Question>
  const open = (plan.data?.options ?? []).filter((o: any) => o.status !== 'completed' && o.status !== 'cancelled')
  const y1 = data.rows[0]
  return (
    <>
      <Question q={data.question}>
        <div style={{ display: 'flex', gap: 32, alignItems: 'baseline', flexWrap: 'wrap' }}>
          <span><Num v={y1.cost.reference} unit="$" dp={0} big /> <span style={{ color: 'var(--ds-text-2)' }}>energy in {y1.year}; by {data.rows[data.rows.length - 1].year} between <Num v={Math.min(Number(data.rows[data.rows.length - 1].cost.low), Number(data.rows[data.rows.length - 1].cost.high))} unit="$" dp={0} /> and <Num v={Math.max(Number(data.rows[data.rows.length - 1].cost.low), Number(data.rows[data.rows.length - 1].cost.high))} unit="$" dp={0} /> (2025 dollars)</span></span>
          <span><Num v={y1.carbonT} unit="t CO2e" dp={2} big /></span>
        </div>
      </Question>
      <Pad>
        <p style={{ fontSize: 13, margin: '0 0 4px' }}>Basis: {data.basis}.</p>
        <p style={{ fontSize: 13, margin: '0 0 4px' }}>Prices: {data.prices}.</p>
        <p style={{ fontSize: 13, margin: '0 0 12px' }}>Grid: {data.grid}. Backtest: {data.backtest}. Committed in the plan: <Num v={data.committed} unit="$" dp={0} />.</p>
        {open.length > 0 && (
          <div className="ds-card ds-card-pad" style={{ marginBottom: 16 }}>
            <strong style={{ fontSize: 13 }}>Add plan items from the next year:</strong>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 6 }}>
              {open.map((o: any) => (
                <label key={o.id} style={{ fontSize: 13 }}>
                  <input type="checkbox" checked={chosen.includes(o.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, o.id] : chosen.filter((x) => x !== o.id))} /> #{o.number} {o.name}
                </label>
              ))}
            </div>
          </div>
        )}
        <Table
          head={['Year', 'kWh', 'MMBtu', 'Cost $ (reference)', 'High oil and gas supply', 'Low oil and gas supply', 't CO2e', 'With the chosen items: $', 't CO2e']}
          rows={data.rows.map((r: any) => [r.year, <Num key="k" v={r.kwh} dp={0} />, <Num key="m" v={r.mmbtu} dp={0} />, <Num key="c" v={r.cost.reference} dp={0} />, <Num key="l" v={r.cost.low} dp={0} />, <Num key="h" v={r.cost.high} dp={0} />, <Num key="t" v={r.carbonT} dp={2} />, r.withPlan ? <Num key="wc" v={r.withPlan.cost} dp={0} /> : '', r.withPlan ? <Num key="wt" v={r.withPlan.carbonT} dp={2} /> : ''])}
        />
      </Pad>
    </>
  )
}
