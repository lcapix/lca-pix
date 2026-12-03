'use client'

// Forecast (Stage 5, answer 5): "What will the coming years cost and emit?" From the bills, starting this calendar
// year: each month the daily average of every bill day in that calendar month, times its days; a month no bill covers
// is shown missing. The cuts done and the cuts accepted on Plan come off from their in-service dates; cuts can be tried
// here without keeping them. Later years move the dollars by EIA's outlook cases.

import { useState } from 'react'
import { Num, Pad, Problem, Question, Table, useWs } from '@/components/lcapix/workspace/ws'

const t = (kg: string | null | undefined) => (kg == null ? null : (Number(kg) / 1000).toFixed(3))

export default function ForecastPage() {
  const plan = useWs<any>('/plan')
  const [chosen, setChosen] = useState<string[]>([])
  const { data, error } = useWs<any>(`/forecast?chosen=${chosen.join(',')}`)
  if (!data) return <Pad><Problem error={error} /></Pad>
  if (data.empty) return <Question q={data.question}><span>{data.empty}</span></Question>
  const open = (plan.data?.options ?? []).filter((o: any) => o.status === 'candidate')
  const last = data.rows[data.rows.length - 1]
  const lo = Math.min(Number(last.cost.low), Number(last.cost.high)), hi = Math.max(Number(last.cost.low), Number(last.cost.high))
  const wp = data.total.withPlan
  return (
    <>
      <Question q={data.question}>
        <div style={{ display: 'flex', gap: 32, alignItems: 'baseline', flexWrap: 'wrap' }}>
          <span><Num v={data.total.cost} unit="$" dp={2} big /> <span style={{ color: 'var(--ds-text-2)' }}>energy in {data.year}</span></span>
          <span><Num v={data.total.carbonT} unit="t CO2e" dp={3} big /></span>
          {wp && <span style={{ color: 'var(--ds-text-2)' }}>with the accepted cuts: <Num v={wp.cost} unit="$" dp={2} /> and <Num v={wp.carbonT} unit="t CO2e" dp={3} /></span>}
          <span style={{ color: 'var(--ds-text-2)' }}>by {last.year} between <Num v={lo} unit="$" dp={0} /> and <Num v={hi} unit="$" dp={0} /> (2025 dollars)</span>
        </div>
      </Question>
      <Pad>
        <p style={{ fontSize: 13, margin: '0 0 4px' }} data-testid="forecast-rests">{data.rests}</p>
        <p style={{ fontSize: 13, margin: '0 0 4px' }}>{data.rule}</p>
        <p style={{ fontSize: 13, margin: '0 0 12px' }}>Carbon: {data.streams.map((s: any) => `${s.what}, ${s.factor}`).join('; ')}.</p>
        {data.missing.length > 0 && <p style={{ fontSize: 13, margin: '0 0 12px' }}>Missing: {data.missing.join(', ')} (no bill covers {data.missing.length === 1 ? 'it' : 'them'}); the year leaves {data.missing.length === 1 ? 'it' : 'them'} out.</p>}
        {(data.cuts.done.length > 0 || data.cuts.accepted.length > 0 || data.cuts.inBills.length > 0) && (
          <div className="ds-card ds-card-pad" style={{ marginBottom: 16, fontSize: 13 }} data-testid="forecast-cuts">
            {data.cuts.done.length > 0 && <div>Done, taken off: {data.cuts.done.map((c: any) => `${c.name} from ${c.from} (${Number(c.kg).toLocaleString('en-US', { minimumFractionDigits: 3 })} kg in ${data.year})`).join('; ')}.</div>}
            {data.cuts.inBills.length > 0 && <div>Done before the bills end, so already in them: {data.cuts.inBills.map((c: any) => `${c.name} (${c.from})`).join('; ')}.</div>}
            {data.cuts.accepted.length > 0 && <div>Accepted on Plan or tried here (the second line): {data.cuts.accepted.map((c: any) => `${c.name} from ${c.from} (${Number(c.kg).toLocaleString('en-US', { minimumFractionDigits: 3 })} kg, $${Number(c.saves).toLocaleString('en-US', { minimumFractionDigits: 2 })} in ${data.year})`).join('; ')}.</div>}
          </div>
        )}
        {open.length > 0 && (
          <div className="ds-card ds-card-pad" style={{ marginBottom: 16 }}>
            <strong style={{ fontSize: 13 }}>Try proposed cuts here (not kept; accept them on Plan to keep them):</strong>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 6 }}>
              {open.map((o: any) => (
                <label key={o.id} style={{ fontSize: 13 }}>
                  <input type="checkbox" checked={chosen.includes(o.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, o.id] : chosen.filter((x) => x !== o.id))} /> {o.number != null ? `#${o.number} ` : ''}{o.name}
                </label>
              ))}
            </div>
          </div>
        )}
        {data.months && (
          <>
            <h3 style={{ fontSize: 15, margin: '8px 0' }}>{data.year}, month by month</h3>
            <Table
              head={['Month', 'From', 'kWh', 'MMBtu', '$', 'kg CO2e', ...(wp ? ['With the cuts: $', 'kg CO2e'] : [])]}
              rows={[
                ...data.months.map((m: any) => [m.month, m.missing ?? m.from, <Num key="k" v={m.kwh} dp={2} />, <Num key="m" v={m.mmbtu} dp={3} />, <Num key="c" v={m.cost} dp={2} />, <Num key="g" v={m.kg} dp={3} />,
                  ...(wp ? [<Num key="wc" v={m.withPlan?.cost} dp={2} />, <Num key="wg" v={m.withPlan?.kg} dp={3} />] : [])]),
                [<strong key="y">12 months</strong>, '', <Num key="k" v={data.total.kwh} dp={2} />, <Num key="m" v={data.total.mmbtu} dp={3} />, <Num key="c" v={data.total.cost} dp={2} />, <Num key="g" v={data.total.kg} dp={3} />,
                  ...(wp ? [<Num key="wc" v={wp.cost} dp={2} />, <Num key="wg" v={wp.kg} dp={3} />] : [])],
              ]}
            />
          </>
        )}
        <h3 style={{ fontSize: 15, margin: '16px 0 8px' }}>The coming years</h3>
        <p style={{ fontSize: 13, margin: '0 0 8px' }}>{data.prices}.</p>
        <Table
          head={['Year', 'kWh', 'MMBtu', '$ (reference)', 'High oil and gas supply', 'Low oil and gas supply', 't CO2e', ...(wp ? ['With the cuts: $', 't CO2e'] : [])]}
          rows={data.rows.map((r: any) => [r.year, <Num key="k" v={r.kwh} dp={0} />, <Num key="m" v={r.mmbtu} dp={0} />, <Num key="c" v={r.cost.reference} dp={0} />, <Num key="l" v={r.cost.low} dp={0} />, <Num key="h" v={r.cost.high} dp={0} />, <Num key="t" v={r.carbonT} dp={3} />,
            ...(wp ? [<Num key="wc" v={r.withPlan?.cost} dp={0} />, <Num key="wt" v={t(r.withPlan?.kg)} dp={3} />] : [])])}
        />
      </Pad>
    </>
  )
}
