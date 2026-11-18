'use client'

// Plan (stage F): "What should we change, and what will it cost and save?" Every option with its status, cost,
// saving, carbon, payback and NPV; statuses set by people; the budget chooser (best set and next best, by money,
// carbon or NPV, searched in full).

import { useState } from 'react'
import { Segmented } from '@/components/lcapix/ds'
import { Field, Num, Pad, Problem, Question, Table, ws, useWs } from '@/components/lcapix/workspace/ws'

const STATUSES = ['candidate', 'approved', 'in_progress', 'completed', 'cancelled']

export default function PlanPage() {
  const [budget, setBudget] = useState('20000')
  const [asked, setAsked] = useState('20000')
  const [by, setBy] = useState<'money' | 'carbon' | 'npv'>('money')
  const { data, setData, error, setError } = useWs<any>(`/plan?budget=${encodeURIComponent(asked)}`)
  if (!data) return <Pad><Problem error={error} /></Pad>
  if (data.empty) return <Question q={data.question}><span>{data.empty}</span></Question>
  const choice = by === 'money' ? data.byMoney : by === 'carbon' ? data.byCarbon : data.byNpv
  const status = (id: string, s: string) => ws.post(`/plan/status?budget=${encodeURIComponent(asked)}`, { id, status: s }).then(setData).catch((e) => setError(e.message))
  const name = (id: string) => data.options.find((o: any) => o.id === id)
  return (
    <>
      <Question q={data.question}>
        <span style={{ fontSize: 18, fontWeight: 600 }}><Num v={data.open.avoidsTPerYear} unit="t CO2e" dp={2} /> a year still open in {data.open.count} options; {data.done.count} done save <Num v={data.done.savesPerYear} unit="$" dp={0} /> and avoid <Num v={data.done.avoidsTPerYear} unit="t" dp={2} /> a year</span>
      </Question>
      <Pad>
        <Problem error={error} onClose={() => setError(null)} />
        <div className="ds-card ds-card-pad" style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <Field label="Budget $" value={budget} onChange={setBudget} width={110} />
            <button type="button" className="ds-btn ds-btn--small" onClick={() => setAsked(budget)}>Choose within it</button>
            <Segmented<'money' | 'carbon' | 'npv'> value={by} onChange={setBy} options={[{ value: 'money', label: 'Most saved' }, { value: 'carbon', label: 'Most carbon' }, { value: 'npv', label: 'Best NPV' }]} label="Rank by" />
          </div>
          {choice.best ? (
            <p style={{ margin: '12px 0 0' }} data-testid="plan-choice">
              Within <Num v={data.budget} unit="$" dp={0} />: {choice.best.ids.map((i: string) => `#${name(i)?.number}`).join(' + ')}, costing <Num v={choice.best.cost} unit="$" dp={0} />, saving <Num v={choice.best.savesPerYear} unit="$" dp={0} /> and avoiding <Num v={choice.best.avoidsTPerYear} unit="t" dp={2} /> a year.
              {choice.next && <span style={{ color: 'var(--ds-text-2)' }}> Next best: {choice.next.ids.map((i: string) => `#${name(i)?.number}`).join(' + ')} (<Num v={choice.next.savesPerYear} unit="$" dp={0} />, <Num v={choice.next.avoidsTPerYear} unit="t" dp={2} />). {choice.considered} sets considered.</span>}
            </p>
          ) : <p>No open option fits the budget.</p>}
          <p style={{ fontSize: 12, color: 'var(--ds-text-2)', margin: '6px 0 0' }}>{data.npvAssumption}. {data.money.note}.</p>
        </div>
        <Table
          head={['#', 'Change', 'Status', 'Cost $', 'Saves $/yr', 't CO2e/yr', 'Payback yr', 'NPV $', 'From']}
          rows={data.options.map((o: any) => [
            o.number, o.name,
            <select key="s" className="ds-input" value={o.status} onChange={(e) => status(o.id, e.target.value)}>{STATUSES.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</select>,
            <Num key="c" v={o.cost} dp={0} />, <Num key="s2" v={o.savesPerYear} dp={0} />, <Num key="t" v={o.avoidsTPerYear} dp={2} trace={`${o.saved.kwh} kWh x 0.415467 + ${o.saved.mmbtu} MMBtu x 53.1143, over 1000`} />,
            o.payback ?? '', <Num key="n" v={o.npv} dp={0} />, o.source,
          ])}
        />
      </Pad>
    </>
  )
}
