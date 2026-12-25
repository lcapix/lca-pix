'use client'

// Home's "This month's bill" (T1, S3): what the bill was expected to be and what it was, the gap as three plain bars (units
// made, price, the rest), and one question when the rest is more than this meter's own history explains.

import { useState } from 'react'
import { Field, Num, Problem, Why, ws } from './ws'

const ANSWERS: Array<[string, string]> = [
  ['made_more', 'We made more'], ['made_less', 'We made less'], ['new_machine', 'A machine was added or changed'], ['weather', 'The weather'],
  ['bill_wrong', 'The bill looks wrong'], ['not_known', 'Not known yet'], ['other', 'Something else'],
]
const said = (a: string) => ANSWERS.find(([k]) => k === a)?.[1] ?? a

function Bar({ label, v, most }: { label: string; v: string | null; most: number }) {
  const size = v == null || !most ? 0 : (50 * Math.abs(Number(v))) / most
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '84px minmax(60px, 1fr) 110px', gap: 10, alignItems: 'center', fontSize: 13 }}>
      <span>{label}</span>
      <span aria-hidden style={{ position: 'relative', height: 12, borderLeft: '1px solid var(--ds-line)', borderRight: '1px solid var(--ds-line)' }}>
        <span style={{ position: 'absolute', left: '50%', top: -2, bottom: -2, borderLeft: '1px solid var(--ds-line)' }} />
        <span style={{ position: 'absolute', top: 0, bottom: 0, width: `${size}%`, left: Number(v) < 0 ? `${50 - size}%` : '50%', background: 'var(--ds-chart-1)' }} />
      </span>
      <span style={{ textAlign: 'right' }}><Num v={v} unit="$" dp={2} /></span>
    </div>
  )
}

export function Bill({ b, onSaved }: { b: any; onSaved: () => void }) {
  const [answer, setAnswer] = useState<string>(b.answer?.answer ?? '')
  const [note, setNote] = useState<string>(b.answer?.note ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = () => { setBusy(true); setError(null); ws.post('/home/bill', { bill: b.bill, answer, note }).then(onSaved).catch((e) => setError(e.message)).finally(() => setBusy(false)) }
  const changed = answer !== (b.answer?.answer ?? '') || note !== (b.answer?.note ?? '')
  const most = Math.max(...[b.units, b.price, b.rest].map((x) => Math.abs(Number(x ?? 0))))
  return (
    <div style={{ display: 'grid', gap: 8, marginBottom: 12 }} data-testid="bill-check">
      <div style={{ fontSize: 14 }}>
        <strong>{b.what[0].toUpperCase() + b.what.slice(1)}, {b.span}</strong>: <Num v={b.actual} unit="$" dp={2} />
        {b.expected != null ? <>, expected <Num v={b.expected} unit="$" dp={2} />. That is <Num v={Math.abs(Number(b.gap)).toFixed(2)} unit="$" dp={2} /> {Number(b.gap) < 0 ? 'less' : 'more'}.</> : <>. {b.why}</>}
      </div>
      {b.expected != null && (
        <>
          <Bar label="Units made" v={b.units} most={most} />
          <Bar label="Price" v={b.price} most={most} />
          <Bar label="The rest" v={b.rest} most={most} />
          <div style={{ fontSize: 13 }} data-testid="bill-said">{b.said}</div>
          {(b.ask || b.answer) && (
            <div style={{ display: 'grid', gap: 8 }} data-testid="bill-question">
              <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                <label style={{ display: 'inline-flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--ds-text-2)' }}>
                  Do you know what changed?
                  <select className="ds-input" value={answer} onChange={(e) => setAnswer(e.target.value)}>
                    <option value="">Pick an answer</option>
                    {ANSWERS.map(([k, w]) => <option key={k} value={k}>{w}</option>)}
                  </select>
                </label>
                <Field label="In your words" value={note} onChange={setNote} width={260} />
                <button type="button" className="ds-btn ds-btn--small" disabled={busy || !answer || !changed} onClick={save}>Save</button>
              </div>
              {b.answer && !changed && <span style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>Saved: {said(b.answer.answer).toLowerCase()}{b.answer.by ? `, by ${b.answer.by}` : ''}, {b.answer.on}.</span>}
              <Problem error={error} onClose={() => setError(null)} />
            </div>
          )}
          <Why id="bill-why">{[b.basis, b.noUnits, b.noPrice, b.usual].filter(Boolean).map((x: string, i: number) => <p key={i} style={{ margin: i ? '6px 0 0' : 0 }}>{x}</p>)}</Why>
        </>
      )}
    </div>
  )
}
