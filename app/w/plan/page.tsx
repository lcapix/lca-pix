'use client'

// Plan (Stage 5, answer 2): "What should we change, and what will it cost and save?" Every cut with its status, cost,
// what it saves a year (as its source gives it), its carbon (each saved kWh or MMBtu at the site's own factor, traced),
// its in-service date, and what it moves: the site's year and the forecast's year, by the same kg. A confirmed
// recommendations file is put in the plan from here; a cut can be typed in plain units. The budget chooser picks the
// best set by money, carbon or NPV.

import { useState } from 'react'
import { Segmented } from '@/components/lcapix/ds'
import { Field, Num, Pad, Panel, Problem, Question, Table, Why, useWs, ws } from '@/components/lcapix/workspace/ws'
import { Suggestions } from '@/components/lcapix/workspace/suggestions'
import { TargetCard } from '@/components/lcapix/workspace/target-card'
import { oneUnit } from '@/lib/ui/format'

/** A figure as the screen shows it: grouped with commas, to a fixed number of places (traces read like the cells). */
const grouped = (v: string | number, dp: number) => Number(v).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })
const STATUSES: Array<[string, string]> = [['candidate', 'Proposed'], ['approved', 'Accepted'], ['in_progress', 'In progress'], ['completed', 'Done'], ['cancelled', 'Dropped']]
const RESOURCES: Array<[string, string, string[]]> = [['electricity', 'Electricity used', ['kWh', 'MWh']], ['demand', 'Electricity demand', ['kW-month']], ['naturalGas', 'Natural gas', ['MMBtu', 'therm']], ['lpg', 'LPG', ['MMBtu']]]
const t = (kg: string | null | undefined) => (kg == null ? null : (Number(kg) / 1000).toFixed(3))

function AddCut({ onDone, onError }: { onDone: (d: any) => void; onError: (e: string) => void }) {
  const [f, setF] = useState({ name: '', source: '', cost: '', resource: 'electricity', quantity: '', unit: 'kWh', saved: '', inService: '' })
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v })
  const units = RESOURCES.find((r) => r[0] === f.resource)![2]
  const add = () => ws.post('/plan/cuts', {
    name: f.name, source: f.source, cost: f.cost, inService: f.inService || null,
    saves: [{ resource: f.resource, quantity: f.quantity, unit: f.unit, saved: f.saved || null }],
  }).then((d) => { setF({ ...f, name: '', quantity: '', saved: '' }); onDone(d) }).catch((e) => onError(e.message))
  return (
    <div className="ds-card ds-sec" data-testid="plan-add-cut">
      <div className="ds-sec-body">
      <Why id="plan-add-cut-why" label="Add a cut">
      <div style={{ display: 'flex', flexDirection: 'row', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <Field label="What it changes" value={f.name} onChange={set('name')} width={200} />
        <Field label="Where its figures come from" value={f.source} onChange={set('source')} width={220} placeholder="a quote, an audit" />
        <Field label="Cost $" value={f.cost} onChange={set('cost')} width={90} />
        <label style={{ fontSize: 12 }}>It saves<br />
          <select className="ds-input" value={f.resource} onChange={(e) => { const r = RESOURCES.find((x) => x[0] === e.target.value)!; setF({ ...f, resource: r[0], unit: r[2][0] }) }}>
            {RESOURCES.map(([v, w]) => <option key={v} value={v}>{w}</option>)}
          </select>
        </label>
        <Field label="How much a year" value={f.quantity} onChange={set('quantity')} width={110} />
        <label style={{ fontSize: 12 }}>Unit<br />
          <select className="ds-input" value={f.unit} onChange={(e) => set('unit')(e.target.value)}>{units.map((u) => <option key={u}>{u}</option>)}</select>
        </label>
        <Field label="$ it saves a year (blank: at your paid rate)" value={f.saved} onChange={set('saved')} width={120} />
        <Field label="In service from" value={f.inService} onChange={set('inService')} width={120} placeholder="YYYY-MM-DD" />
        <button type="button" className="ds-btn ds-btn--small" onClick={add}>Add the cut</button>
      </div>
      </Why>
      </div>
    </div>
  )
}

function InService({ o, onSet }: { o: any; onSet: (id: string, d: string) => void }) {
  const [d, setD] = useState(o.inService ?? '')
  return (
    <span style={{ display: 'inline-flex', gap: 4 }}>
      <input className="ds-input" style={{ width: 110 }} value={d} placeholder="not given" onChange={(e) => setD(e.target.value)} aria-label="In service from" />
      {d !== (o.inService ?? '') && <button type="button" className="ds-btn ds-btn--small" onClick={() => onSet(o.id, d)}>Set</button>}
    </span>
  )
}

/**
 * A cut's status, saved only by its Save button (her rule: an explicit Save; a pick alone saves nothing). The button shows
 * once the pick differs from what is kept, as the in-service date's Set does beside it.
 */
function StatusPick({ o, onSave }: { o: any; onSave: (id: string, s: string) => Promise<void> }) {
  const [s, setS] = useState<string>(o.status)
  const [busy, setBusy] = useState(false)
  const name = `${o.number != null ? `#${o.number} ` : ''}${o.name}`
  return (
    <span style={{ display: 'inline-flex', gap: 4 }}>
      <select className="ds-input" value={s} onChange={(e) => setS(e.target.value)} aria-label={`Status of ${name}`}>{STATUSES.map(([v, w]) => <option key={v} value={v}>{w}</option>)}</select>
      {s !== o.status && <button type="button" className="ds-btn ds-btn--small" disabled={busy} aria-label={`Save the status of ${name}`} onClick={() => { setBusy(true); onSave(o.id, s).finally(() => setBusy(false)) }}>Save</button>}
    </span>
  )
}

export default function PlanPage() {
  const [budget, setBudget] = useState('20000')
  const [asked, setAsked] = useState('20000')
  const [by, setBy] = useState<'money' | 'carbon' | 'npv'>('money')
  const [put, setPut] = useState<string | null>(null)
  // What the last press of "Choose within it" said, when the choice shown could not change: the same budget again, or
  // a budget that is not a number. A new budget answers by itself (the sentence under it changes).
  const [said, setSaid] = useState<string | null>(null)
  const { data, setData, error, setError, reload } = useWs<any>(`/plan?budget=${encodeURIComponent(asked)}`)
  if (!data) return <Pad><Problem error={error} /></Pad>
  const waiting = (data.waiting ?? []).length > 0 && (
    <div className="ds-card ds-card-pad" style={{ marginBottom: 16 }} data-testid="plan-waiting">
      {data.waiting.map((w: any) => (
        <div key={w.id} style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <span>{w.name}: {w.cuts} recommended cuts, read and confirmed.</span>
          <button type="button" className="ds-btn ds-btn--small" onClick={() => ws.post(`/files/${w.id}/post`, {}).then((d: any) => { setPut(`${d.posted.posted} cuts from ${w.name} are in the plan${d.posted.already?.length ? `; ${d.posted.already.length} were in it already` : ''}.`); reload?.() }).catch((e) => setError(e.message))}>Put them in the plan</button>
        </div>
      ))}
    </div>
  )
  if (data.empty) return (
    <>
      <Question q={data.question}><span>{data.empty}</span></Question>
      <Pad><Problem error={error} onClose={() => setError(null)} /><TargetCard />{put && <p>{put}</p>}<Suggestions onSaved={reload} /><AddCut onDone={setData} onError={setError} /></Pad>
    </>
  )
  const choice = by === 'money' ? data.byMoney : by === 'carbon' ? data.byCarbon : data.byNpv
  const status = (id: string, s: string): Promise<void> => ws.post(`/plan/status?budget=${encodeURIComponent(asked)}`, { id, status: s }).then(setData).catch((e) => setError(e.message))
  const inService = (id: string, d: string) => ws.post(`/plan/in-service?budget=${encodeURIComponent(asked)}`, { id, date: d || null }).then(setData).catch((e) => setError(e.message))
  const label = (id: string) => { const o = data.options.find((x: any) => x.id === id); return o?.number != null ? `#${o.number}` : o?.name }
  const choose = () => {
    const n = Number(budget.replace(/[$,\s]/g, ''))
    if (!budget.trim() || !Number.isFinite(n) || n < 0) { setSaid('Not chosen: type the budget in dollars, for example 20,000.'); return }
    const b = String(n)
    setSaid(b === asked ? `The choice below is already the best within $${n.toLocaleString('en-US')}. Type another budget to choose again.` : null)
    setAsked(b)
  }
  return (
    <>
      <Question q={data.question}>
        <span style={{ fontSize: 18, fontWeight: 600 }}><Num v={data.open.avoidsTPerYear} unit="t CO2e" dp={3} /> a year in {data.open.count} open cuts{data.done.count ? <>; {data.done.count} done save <Num v={data.done.savesPerYear} unit="$" dp={0} /> and avoid <Num v={data.done.avoidsTPerYear} unit="t" dp={3} /> a year</> : null}</span>
      </Question>
      <Pad>
        <Problem error={error} onClose={() => setError(null)} />
        <TargetCard />
        {put && <p data-testid="plan-put">{put}</p>}
        {waiting}
        <div className="ds-card ds-card-pad" style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <Field label="Budget $" value={budget} onChange={(v) => { setBudget(v); setSaid(null) }} width={110} />
            <button type="button" className="ds-btn ds-btn--small" onClick={choose}>Choose within it</button>
            <Segmented<'money' | 'carbon' | 'npv'> value={by} onChange={setBy} options={[{ value: 'money', label: 'Most saved' }, { value: 'carbon', label: 'Most carbon' }, { value: 'npv', label: 'Best NPV' }]} label="Rank by" />
          </div>
          {said && <p role="status" style={{ margin: '12px 0 0' }} data-testid="plan-choose-said">{said}</p>}
          {choice.best ? (
            <p style={{ margin: '12px 0 0' }} data-testid="plan-choice">
              Within <Num v={data.budget} unit="$" dp={0} />: {choice.best.ids.map(label).join(' + ')}, costing <Num v={choice.best.cost} unit="$" dp={0} />, saving <Num v={choice.best.savesPerYear} unit="$" dp={0} /> and avoiding <Num v={choice.best.avoidsTPerYear} unit="t" dp={3} /> a year.
            </p>
          ) : data.options.some((o: any) => !['completed', 'cancelled'].includes(o.status)) ? <p>No open cut fits the budget.</p> : null}
          <Why id="plan-budget-why">{choice.best && choice.next && <p style={{ margin: '0 0 6px' }}>Next best: {choice.next.ids.map(label).join(' + ')} (<Num v={choice.next.savesPerYear} unit="$" dp={0} />, <Num v={choice.next.avoidsTPerYear} unit="t" dp={3} />). {choice.considered} sets considered.</p>}<p style={{ margin: 0 }}>{data.alone} {data.npvAssumption}. {data.money.note}.</p>
            {data.carbonNote && <p style={{ margin: '6px 0 0' }}>{data.carbonNote}.</p>}
            {data.unpricedNote && <p style={{ margin: '6px 0 0' }} data-testid="plan-unpriced">{data.unpricedNote}.</p>}
          </Why>
        </div>
        <Suggestions onSaved={reload} />
        <Panel id="plan-cuts">
        {(() => {
        // 2026-12-11 writing cut: the columns a person acts on stay; each cut's effect and source sit behind "Why?".
        const full = data.options.map((o: any) => [
            o.number ?? '', o.nameSource ? <span key="n"><a href={o.nameSource} target="_blank" rel="noreferrer">{o.name}</a></span> : o.name,
            <span key={`s${o.id}${o.status}`}><StatusPick o={o} onSave={status} />{o.seen && <span style={{ display: 'block', fontSize: 12, color: 'var(--ds-text-2)' }} title={o.seen.why} data-testid={`plan-seen-${o.id}`}>{o.seen.verdict}</span>}</span>,
            <InService key={`d${o.id}${o.inService}`} o={o} onSet={inService} />,
            o.cost == null ? <span key="c" style={{ color: 'var(--ds-text-2)' }} title="Its source gives no implementation cost: left out of the budget choice and NPV; its carbon is counted">not given</span> : <Num key="c" v={o.cost} dp={0} />,
            <span key="s2"><Num v={o.savesPerYear} dp={2} trace={o.lines.map((l: any) => `${l.words}: ${l.quantity != null ? `${Number(l.quantity).toLocaleString('en-US')} ${l.unit}, ` : ''}$${Number(l.saved).toLocaleString('en-US')} ${l.code === 'R6' ? 'once' : 'a year'} (${l.method})`).join('; ')} />{o.oneTime != null && <span style={{ display: 'block', fontSize: 12, color: 'var(--ds-text-2)' }}>plus <Num v={o.oneTime} unit="$" dp={0} /> once (one-time revenue or avoided cost)</span>}</span>,
            // A cut whose carbon is not known says so and why; it is never a zero.
            o.carbonWhy && Number(o.avoidsKgPerYear) === 0 ? <span key="t" style={{ color: 'var(--ds-text-2)' }} title={o.carbonWhy} data-testid={`plan-carbon-why-${o.id}`}>not known</span> : <Num key="t" v={t(o.avoidsKgPerYear)} dp={3} trace={o.lines.map((l: any) => l.trace).join('; ')} />,
            // F4 (2026-12-10 walkthrough): the money columns the plan already works out (payback = cost / yearly saving;
            // NPV at the rate and life under the table; cost per tonne = cost / tonnes avoided in a year).
            o.payback == null ? <span key="pb" style={{ color: 'var(--ds-text-2)' }}>{o.cost == null ? 'no cost' : 'no saving'}</span> : <Num key="pb" v={o.payback} dp={2} trace={`$${Number(o.cost).toLocaleString('en-US')} / $${Number(o.savesPerYear).toLocaleString('en-US')} a year`} />,
            o.npv == null ? <span key="npv" style={{ color: 'var(--ds-text-2)' }}>no cost</span> : <Num key="npv" v={o.npv} dp={2} trace={data.npvAssumption ?? undefined} />,
            o.costPerTonne == null ? <span key="cpt" style={{ color: 'var(--ds-text-2)' }}>{o.cost == null ? 'no cost' : 'no carbon'}</span> : <Num key="cpt" v={o.costPerTonne} dp={2} trace={`$${Number(o.cost).toLocaleString('en-US')} / ${t(o.avoidsKgPerYear)} t a year`} />,
            o.effect.site ? <span key="es"><Num v={t(o.effect.site.before)} dp={3} /> to <Num v={t(o.effect.site.after)} dp={3} trace={`${o.effect.site.year}: ${grouped(o.effect.site.before, 3)} kg less this cut, a whole year at the site's factor: ${grouped(o.effect.site.after, 3)} kg`} /></span> : 'no site year',
            o.effect.forecast ? <span key="ef"><Num v={t(o.effect.forecast.before)} dp={3} /> to <Num v={t(o.effect.forecast.after)} dp={3} trace={`${o.effect.forecast.year}: ${grouped(o.effect.forecast.before, 3)} kg less this cut from ${o.inService ?? '1 January (no date given)'}: ${grouped(o.effect.forecast.after, 3)} kg`} /></span> : 'no forecast',
            o.effect.product.length ? <span key="ep">{o.effect.product.map((p: any) => p.perUnit
              ? <span key={p.product} style={{ display: 'block' }}>{p.product}: <Num v={p.perUnit.before} dp={6} /> to <Num v={p.perUnit.after} dp={6} trace={`${p.year}: ${p.product} as Products gives it, less ${Number(p.kg).toLocaleString('en-US', { maximumFractionDigits: 3 })} kg of this cut, over ${Number(p.units).toLocaleString('en-US')} ${p.unitWords}: ${grouped(p.perUnit.drop, 6)} kg less a ${oneUnit(p.unit)}`} /> kg per {oneUnit(p.unit)} (<Num v={p.perUnit.drop} dp={6} /> less)</span>
              : <span key={p.product} style={{ display: 'block' }}>{p.product}, its share whole (kg): <Num v={p.whole.before} dp={3} /> to <Num v={p.whole.after} dp={3} trace={p.why} /></span>)}</span> : (data.productNote ? 'none' : 'no product yet'),
            o.row ?? o.source,
          ])
        const nameOf = (o: any) => `${o.number != null ? `#${o.number} ` : ''}${o.name}`
        return <>
          <Table head={['#', 'Cut', 'Status', 'In service from', 'Cost $', 'Saves $ a year', 't CO2e a year', 'Payback (years)']} rows={full.map((r: any[]) => r.slice(0, 8))} />
          <Why id="plan-effects-why" label="What each cut moves">
            <Table head={['Cut', 'NPV $', '$ per t CO2e', 'Site, its year (t)', 'Forecast, its year (t)', 'Product (kg per unit made)', 'Read from']} rows={full.map((r: any[], i: number) => [nameOf(data.options[i]), ...r.slice(8)])} />
            {data.options.filter((o: any) => o.seen).map((o: any) => <p key={o.id} style={{ margin: '6px 0 0' }}>{nameOf(o)}: {o.seen.verdict.toLowerCase()}. {o.seen.why}</p>)}
            {data.productNote && <p style={{ margin: '6px 0 0' }}>On products: {data.productNote}.</p>}
            {data.notCounted && <p style={{ margin: '6px 0 0' }}>Not counted as carbon: {data.notCounted.join('; ')}.</p>}
          </Why>
        </>
        })()}
        </Panel>
        <AddCut onDone={setData} onError={setError} />
      </Pad>
    </>
  )
}
