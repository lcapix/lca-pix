'use client'

// Records' coverage and ties, shown on Records > Checks and readiness (the V2 designs, 2026-12-03: the list and its
// reading on Records, the checks of what the records cover and tie to on their own tab). Moved from app/w/records/page.tsx
// unchanged: the same questions, tables and words.

import { Num, Table, useWs, useWsChanged } from '@/components/lcapix/workspace/ws'

/** S6: which records cover each centre and month, and each gap with what it blocks and what fills it. */
export function Coverage() {
  const { data, reload } = useWs<any>('/coverage')
  useWsChanged(reload)
  if (!data) return null
  return (
    <section className="ds-card ds-sec ds-bsec" data-testid="coverage">
      <div className="ds-sec-head"><h2 className="ds-sec-title">{data.question}</h2></div>
      <div className="ds-sec-body">
      {data.months.length ? (
        <Table head={['Centre', ...data.months]} rows={data.rows.map((r: any) => [r.centre, ...data.months.map((m: string) => r.cells[m].length ? <span key={m} style={{ fontSize: 12 }}>{r.cells[m].join('; ')}</span> : <span key={m} style={{ color: 'var(--ds-rust, #a0522d)', fontSize: 12 }}>nothing</span>)])} />
      ) : <p style={{ fontSize: 13 }}>No dated records yet.</p>}
      <Table head={['Missing', 'Where', 'Blocks', 'What fills it']} rows={data.gaps.map((g: any) => [g.what, `${g.centre}${g.month ? `, ${g.month}` : ''}`, g.blocks, g.fix])} empty="Nothing missing for the records dropped." />
      </div>
    </section>
  )
}

/** R2: the model against what was paid and metered, by item, by centre and for the plant, with what is not explained. */
export function Ties() {
  const { data } = useWs<any>('/ties')
  if (!data) return null
  return (
    <section className="ds-card ds-sec ds-bsec" data-testid="ties">
      <div className="ds-sec-head"><h2 className="ds-sec-title">{data.question}</h2></div>
      <div className="ds-sec-body">
      <h3 className="ds-sub-title">Whole plant</h3>
      <Table head={['', 'Records $', 'Model $', 'Not explained $', 'How']} rows={data.plant.map((p: any) => [p.what, <Num key="r" v={p.records} dp={2} />, <Num key="m" v={p.model} dp={2} />, <Num key="n" v={p.notExplained} dp={2} />, p.basis])} empty="No plant-wide records to tie yet." />
      <h3 className="ds-sub-title">By centre</h3>
      <Table head={['Centre', '$/h', 'Model min', 'Logged min', 'Lost min', 'Model $', 'Logged $', 'Not explained']} rows={data.centres.map((c: any) => [c.centre, c.ratePerHour ?? 'no rate', <Num key="mm" v={c.modelMinutes} />, c.loggedMinutes == null ? 'no log' : <Num key="lm" v={c.loggedMinutes} />, <Num key="xm" v={c.lostMinutes} />, <Num key="m" v={c.model} dp={2} />, <Num key="l" v={c.logged} dp={2} />, c.notExplained == null ? 'no log' : <span key="n"><Num v={c.notExplained} unit="$" dp={2} /> (<Num v={c.notExplainedMinutes} /> min)</span>])} empty="No centre time to tie: drop the work centres, the done manufacturing orders and the centres' time logs." />
      <h3 className="ds-sub-title">By item</h3>
      <Table head={['Item', 'Model $ each', 'Recorded $ each', 'Not explained $', 'How']} rows={data.items.map((i: any) => [i.item, <Num key="m" v={i.model} dp={4} />, i.recorded == null ? 'no record' : <Num key="r" v={i.recorded} dp={4} />, i.notExplained == null ? '' : <Num key="n" v={i.notExplained} dp={4} />, i.basis])} empty="No products yet." />
      {data.notes.map((n: string) => <p key={n} style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>{n}</p>)}
      </div>
    </section>
  )
}
