'use client'

// A product's weight: how much of it the carbon counts, every part as a box by weight with the gaps first, and what fills
// them (her yes of 2026-12-30). What one weighs is typed once; parts are weighed from 3D files or typed, one Save; a
// factor is confirmed once for all the parts it fits. Every write is a new version of the product; Enter never saves.

import dynamic from 'next/dynamic'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button, Segmented } from '@/components/lcapix/ds'
import type { Fill, FillGroup, WeightPart, WeightPicture, WholeOffer } from '@/lib/workspace/weights'
import { squarify, type Box } from '@/lib/workspace/treemap'
import { noEnter, SideCard, TextBox, useHold } from './side-form'
import { Problem, Section, useWs, Why, ws } from './ws'

const WeighFrom3D = dynamic(() => import('./weigh-from-3d').then((m) => m.WeighFrom3D), { ssr: false })

type Gaps = WeightPicture & { itemId: string; rev: number; draft: boolean; studies: Fill[]; datasets: Fill[] }
type State = WeightPart['state'] | 'rest'
const STATE: Record<State, string> = { missing: 'Not counted', estimate: 'Counted, an estimate', counted: 'Counted', rest: 'No part says it' }
/** The most boxes one state draws; the rest are one box. */
const MOST = 45
const REST = ' rest', SMALL = ' small'

const quiet = { fontSize: 13, color: 'var(--ds-text-2)', margin: 0 } as const
const stack = (gap: number) => ({ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap }) as const
export const weightWords = (kg: number) => (kg >= 1 ? `${kg.toLocaleString('en-US', { maximumFractionDigits: 2 })} kg` : kg >= 0.001 || kg === 0 ? `${(kg * 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })} g` : `${(kg * 1000).toPrecision(2)} g`)
const share = (x: number) => { const p = x * 100; return p > 0 && p < 0.1 ? 'under 0.1%' : `${(Math.floor(p * 10) / 10).toLocaleString('en-US')}%` }
const many = (n: number, one: string) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`
const count = (p: WeightPart) => (p.quantity == null ? '' : `${Number(p.quantity).toLocaleString('en-US', { maximumFractionDigits: 3 })} ${p.unit}${p.unit === 'piece' && Number(p.quantity) !== 1 ? 's' : ''}`)
const byPiece = (p: WeightPart) => /^(piece|pc|pcs|ea|each|unit|stk?)s?$/i.test(p.unit)
const rate = (f: Fill) => (f.low ? `${f.carbon} (${f.low} to ${f.high})` : `${Number(Number(f.carbon).toPrecision(4))}`)
const UNITS = ['g', 'kg', 'lb'] as const

/** A weight typed: its value and unit. */
function WeightInput({ label, value, unit, onChange }: { label: string; value: string; unit: string; onChange: (value: string, unit: string) => void }) {
  return (
    <span style={{ display: 'inline-flex', gap: 6 }}>
      <input className="ds-input" aria-label={label} inputMode="decimal" style={{ width: 84 }} value={value} onKeyDown={noEnter} onChange={(e) => onChange(e.target.value, unit)} />
      <select className="ds-input" aria-label={`${label}, unit`} value={unit} onKeyDown={noEnter} onChange={(e) => onChange(value, e.target.value)}>{UNITS.map((u) => <option key={u}>{u}</option>)}</select>
    </span>
  )
}

interface Drawn { id: string; name: string; state: State; kg: number; box: Box }

function Picture({ g, open, onOpen }: { g: Gaps; open: string | null; onOpen: (id: string) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  const [over, setOver] = useState<Drawn | null>(null)
  useEffect(() => {
    if (!ref.current) return
    const o = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)))
    o.observe(ref.current)
    return () => o.disconnect()
  }, [])
  const tall = w && w < 520 ? 460 : 400
  // Until one part has a weight there is only what no part says: one grey box, which says nothing.
  const weighed = g.parts.some((p) => Number(p.kg ?? 0) > 0)
  const total = weighed ? g.parts.reduce((n, p) => n + Number(p.kg ?? 0), 0) + Number(g.restKg ?? 0) : 0
  const drawn = useMemo((): Drawn[] => {
    if (!w || !(total > 0)) return []
    // Gaps first, then the weight no part says, then what is counted: each state a block, so its share is seen at once.
    const blocks = (['missing', 'rest', 'estimate', 'counted'] as State[]).map((state) => {
      const list = state === 'rest' ? (Number(g.restKg ?? 0) > 0 ? [{ id: REST, name: 'Weight no part says', kg: Number(g.restKg) }] : [])
        : g.parts.filter((p) => p.state === state && Number(p.kg ?? 0) > 0).map((p) => ({ id: p.itemId, name: p.name, kg: Number(p.kg) }))
      const tail = list.slice(MOST)
      const shown = tail.length > 1 ? [...list.slice(0, MOST), { id: `${SMALL}${state}`, name: `${tail.length} smaller parts`, kg: tail.reduce((n, x) => n + x.kg, 0) }] : list
      return { state, shown, kg: shown.reduce((n, x) => n + x.kg, 0) }
    }).filter((b) => b.kg > 0)
    let at = 0
    const across = w >= 520
    return blocks.flatMap((b) => {
      const long = (b.kg / total) * (across ? w : tall)
      const room: Box = across ? { x: at, y: 0, w: long, h: tall } : { x: 0, y: at, w, h: long }
      at += long
      return squarify(b.shown.map((x) => x.kg), room).map((box, i): Drawn => ({ ...b.shown[i], state: b.state, box }))
    })
  }, [g, w, tall, total])
  const none = g.parts.filter((p) => p.kg == null).length
  const said = over ?? drawn.find((d) => d.id === open) ?? null
  return (
    <div style={stack(10)}>
      {total > 0 && <div className="wm-legend">
        {(['missing', 'estimate', 'counted'] as const).map((s) => <span key={s}><i className="wm-key" data-state={s} aria-hidden />{STATE[s]}</span>)}
        {Number(g.restKg ?? 0) > 0 && <span><i className="wm-key" data-state="rest" aria-hidden />{STATE.rest}</span>}
      </div>}
      <div ref={ref} className="wm" style={{ height: total > 0 ? tall : 0 }} data-testid="weight-map" role="group" aria-label="Parts by weight, the ones not counted first" onMouseLeave={() => setOver(null)}>
        {drawn.filter((d) => d.box.w >= 1.5 && d.box.h >= 1.5).map((d) => {
          const { x, y, w: bw, h } = d.box, label = `${d.name}, ${weightWords(d.kg)}, ${share(d.kg / total)} of the weight. ${STATE[d.state]}.`
          // Whole lines only, and one for the weight when there are two or more: a name cut across its middle says nothing.
          const fits = Math.floor((h - 12) / 15), longest = Math.max(...d.name.split(/\s+/).map((x) => x.length))
          const lines = bw < 58 ? 0 : Math.min(longest * 7 > bw - 14 ? 1 : 3, h >= 44 ? fits - 1 : fits)
          return (
            <button key={d.id} type="button" className="wm-box" data-state={d.state} data-open={open === d.id || undefined} style={{ left: x, top: y, width: Math.max(bw - 2, 1), height: Math.max(h - 2, 1), ...(lines > 0 ? {} : { padding: 0 }) }}
              title={label} aria-label={label} onMouseEnter={() => setOver(d)} onFocus={() => setOver(d)} onBlur={() => setOver(null)} onClick={() => onOpen(d.id)}>
              {lines > 0 && <span className="wm-name" style={lines === 1 ? { display: 'block', whiteSpace: 'nowrap' } : { WebkitLineClamp: lines }}>{d.name}</span>}
              {lines > 0 && h >= 44 && <span className="wm-kg">{weightWords(d.kg)}{bw >= 96 ? `, ${share(d.kg / total)}` : ''}</span>}
            </button>
          )
        })}
      </div>
      <p style={{ ...quiet, minHeight: 20 }} data-testid="weight-map-said">{said ? <><strong style={{ color: 'var(--ds-text)' }}>{said.name}</strong>: {weightWords(said.kg)}, {share(said.kg / total)} of the weight. {STATE[said.state]}.</>
        : total > 0 ? <>Each box is a part, as large as its weight. Press one to fill it.{none ? ` ${many(none, 'part')} with no weight ${none === 1 ? 'is' : 'are'} not drawn.` : ''}</> : 'No part has a weight yet. Weigh the parts below and each is drawn here, as large as its weight.'}</p>
    </div>
  )
}

/** The same parts as rows. */
function List({ g, onOpen }: { g: Gaps; onOpen: (id: string) => void }) {
  const [all, setAll] = useState(false)
  const rows = all ? g.parts : g.parts.slice(0, 40)
  const total = Math.max(Number(g.ownKg ?? 0), Number(g.knownKg))
  return (
    <div style={stack(8)}>
      <div className="ds-table-wrap" style={{ maxHeight: 460, overflow: 'auto' }}>
        <table className="ds-table" data-testid="weight-list">
          <thead><tr><th>Part</th><th>In one</th><th>Weight</th><th>Share</th><th>State</th></tr></thead>
          <tbody>{rows.map((p) => (
            <tr key={p.itemId}>
              <td><button type="button" className="ds-link" style={{ textAlign: 'left' }} onClick={() => onOpen(p.itemId)}>{p.name}</button></td>
              <td>{count(p)}</td><td>{p.kg == null ? 'no weight' : weightWords(Number(p.kg))}</td><td>{p.kg == null || !(total > 0) ? '' : share(Number(p.kg) / total)}</td>
              <td style={{ whiteSpace: 'nowrap' }}><i className="wm-key" data-state={p.state} aria-hidden />{STATE[p.state]}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {g.parts.length > 40 && <button type="button" className="ds-opener" style={{ justifySelf: 'start' }} aria-expanded={all} onClick={() => setAll((x) => !x)}>{all ? 'Show fewer' : `Show all ${g.parts.length}`}</button>}
    </div>
  )
}

const FillWords = ({ f }: { f: Fill }) => <>{f.name}: {rate(f)} kg CO2e per {f.unit}{f.kind === 'study' ? ', an estimate' : ''}. {f.cite && <a className="ds-link" href={f.url} target="_blank" rel="noreferrer">{f.cite}</a>}</>

type Go = (key: string, path: string, body: Record<string, unknown>, said: string) => Promise<boolean>

/** One part: what it weighs, what fills it, or that it is not part of the product. */
function PartPanel({ p, g, busy, go, onClose }: { p: WeightPart; g: Gaps; busy: string | null; go: Go; onClose: () => void }) {
  const [weight, setWeight] = useState({ value: '', unit: 'g', source: '' })
  const [other, setOther] = useState('')
  const [off, setOff] = useState(false)
  useHold(!!weight.value)
  const n = Number(p.quantity ?? 0), one = p.kg != null && n > 0 && byPiece(p) ? Number(p.kg) / n : null
  const chosen = [...g.studies, ...g.datasets].find((s) => s.id === other)
  const use = (f: Fill) => go(`use-${f.id}`, '/library/fill', { items: [{ itemId: p.itemId, ...(f.kind === 'study' ? { study: f.id } : { datasetId: f.id }) }] }, `Saved. ${p.name} counts at ${f.name}.`)
  return (
    <SideCard title={p.name} onClose={onClose}>
      <div style={stack(4)} data-testid="weight-part">
        <p style={{ margin: 0 }}><i className="wm-key" data-state={p.state} aria-hidden /><strong>{STATE[p.state]}</strong></p>
        <p style={quiet}>{[count(p) && `${count(p)} in one ${g.unit === 'piece' ? 'product' : g.unit}`, p.kg == null ? `no weight${p.why ? ` (${p.why})` : ''}` : `${weightWords(Number(p.kg))} in all${one != null && n !== 1 ? `, ${weightWords(one)} a piece` : ''}`, p.material && `made of ${p.material}`, p.code && `number ${p.code}`].filter(Boolean).join('; ')}.</p>
        {p.factor && <p style={quiet}>{p.factor}</p>}
        {p.state === 'estimate' && !p.whole && <p style={quiet}>Your supplier&apos;s own figure takes its place once it is on the Library.</p>}
        {p.state === 'missing' && p.hasFactor && <p style={quiet}>{p.noStep ? 'It has a factor, but stands on no step. Put it on one in As made.' : 'It has a factor. Only its weight is missing.'}</p>}
      </div>
      {p.state === 'missing' && !p.hasFactor && (
        <div style={stack(10)}>
          <strong style={{ fontSize: 13 }}>What it is counted at</strong>
          {p.fills.map((f, i) => (
            <div key={f.id} style={{ ...stack(6), fontSize: 13 }}>
              <span><FillWords f={f} /> <span style={{ color: 'var(--ds-text-2)' }}>Offered because: {f.why}.</span></span>
              <div><Button size="small" variant={i ? 'secondary' : 'primary'} busy={busy === `use-${f.id}`} disabled={!!busy || g.draft} onClick={() => use(f)}>Use this</Button></div>
            </div>
          ))}
          {!p.fills.length && <p style={quiet}>Neither its name nor its material says what it is.</p>}
          <label style={{ ...stack(4), fontSize: 13, color: 'var(--ds-text-2)' }}>{p.fills.length ? 'Or something else' : 'What it is most like'}
            <select className="ds-input" style={{ width: '100%', minWidth: 0 }} value={other} onChange={(e) => setOther(e.target.value)}><option value="">Choose</option>
              <optgroup label="US data (USLCI)">{g.datasets.map((s) => <option key={s.id} value={s.id}>{s.name}, {rate(s)}</option>)}</optgroup>
              <optgroup label="Published estimates, with their range">{g.studies.map((s) => <option key={s.id} value={s.id}>{s.name}, {rate(s)}</option>)}</optgroup>
            </select>
          </label>
          {chosen && <div style={{ ...stack(6), fontSize: 13 }}><span><FillWords f={chosen} /></span><div><Button size="small" busy={busy === `use-${chosen.id}`} disabled={!!busy || g.draft} onClick={() => use(chosen)}>Use this</Button></div></div>}
        </div>
      )}
      {byPiece(p) && (
        <Why id="weight-part-weigh" label={p.kg == null ? 'What one piece weighs' : 'Change what one piece weighs'} open={p.kg == null}>
          <div style={stack(8)}>
            <WeightInput label={`What one ${p.name} weighs`} value={weight.value} unit={weight.unit} onChange={(value, unit) => setWeight({ ...weight, value, unit })} />
            <TextBox label="Where it comes from" placeholder="Scale, datasheet, drawing" max={150} value={weight.source} onChange={(source) => setWeight({ ...weight, source })} />
            <div><Button size="small" busy={busy === 'weigh'} disabled={!!busy || g.draft || !weight.value.trim() || !weight.source.trim()} onClick={async () => { if (await go('weigh', '/library/weights', { rows: [{ itemId: p.itemId, value: weight.value, unit: weight.unit }], source: weight.source }, `Saved. One ${p.name} weighs ${weight.value} ${weight.unit}.`)) setWeight({ value: '', unit: 'g', source: '' }) }}>Save the weight</Button></div>
          </div>
        </Why>
      )}
      {p.whole ? (
        <div style={{ ...stack(8), fontSize: 13 }}>
          <span>One figure stands for the whole of it. Its parts keep their cost.</span>
          <div><Button size="small" busy={busy === `whole-${p.itemId}`} disabled={!!busy || g.draft} onClick={async () => { if (await go(`whole-${p.itemId}`, 'whole', { itemId: p.itemId, whole: false }, `Saved. ${p.name} is counted by its parts again.`)) onClose() }}>Count its parts instead</Button></div>
        </div>
      ) : <div>
        {off ? (
          <div style={{ ...stack(8), fontSize: 13 }}>
            <span>It leaves the parts list in a new version, and its cost leaves with it.</span>
            <span style={{ display: 'flex', gap: 8 }}><Button size="small" variant="danger" busy={busy === 'off'} disabled={!!busy || g.draft} onClick={async () => { if (await go('off', 'not-part', { inputIds: p.lines }, `Saved. ${p.name} is not part of it.`)) onClose() }}>Take it off</Button><Button size="small" onClick={() => setOff(false)}>Keep it</Button></span>
          </div>
        ) : <button type="button" className="ds-link" onClick={() => setOff(true)}>Not part of this product</button>}
      </div>}
    </SideCard>
  )
}

/** An assembly one figure can count whole, or does: what it would stand for, before it is used, and the way back. */
function Whole({ x, g, busy, go }: { x: WholeOffer; g: Gaps; busy: string | null; go: Go }) {
  const key = `whole-${x.itemId}`
  return (
    <article className="wm-group" data-testid="weight-whole">
      <div style={{ ...stack(4), flex: '1 1 320px' }}>
        <strong>{x.name}, {weightWords(Number(x.kg))}</strong>
        {x.fill ? (<>
          <span style={{ fontSize: 13 }}><FillWords f={x.fill} /></span>
          <span style={quiet}>{many(x.parts, 'part')} {x.parts === 1 ? 'is' : 'are'} listed in it, and {weightWords(Number(x.leftKg))} of that is not counted. This figure takes the place of theirs. Their cost stays.</span>
        </>) : <span style={quiet}>Counted whole. {x.factor}. Its {many(x.parts, 'part')} keep their cost.</span>}
      </div>
      {x.fill
        ? <Button size="small" variant="primary" busy={busy === key} disabled={!!busy || g.draft} onClick={() => go(key, 'whole', { itemId: x.itemId, whole: true }, `Saved. ${x.name} is counted whole, at ${x.fill!.name}.`)}>Count it whole</Button>
        : <Button size="small" busy={busy === key} disabled={!!busy || g.draft} onClick={() => go(key, 'whole', { itemId: x.itemId, whole: false }, `Saved. ${x.name} is counted by its parts again.`)}>Count its parts instead</Button>}
    </article>
  )
}

/** The gaps one factor fits, confirmed once. */
function Group({ x, g, busy, go, onOpen }: { x: FillGroup; g: Gaps; busy: string | null; go: Go; onOpen: (id: string) => void }) {
  const [not, setNot] = useState<Set<string>>(new Set())
  const parts = x.itemIds.map((id) => g.parts.find((p) => p.itemId === id)!).filter(Boolean), used = parts.filter((p) => !not.has(p.itemId))
  const { fill } = x, key = `group-${fill.kind}-${fill.id}`
  return (
    <article className="wm-group" data-testid={key}>
      <div style={{ ...stack(4), flex: '1 1 320px' }}>
        <strong>{parts.length === 1 ? parts[0].name : many(parts.length, 'part')}, {Number(x.kg) > 0 ? `${weightWords(Number(x.kg))}${x.noWeight ? `, ${x.noWeight} with no weight yet` : ''}` : 'no weight yet'}</strong>
        <span style={{ fontSize: 13 }}><FillWords f={fill} /></span>
        <Why label={parts.length === 1 ? 'Why this one' : `Which ${parts.length}, and why`}>
          <div style={stack(6)}>{parts.map((p) => (
            <label key={p.itemId} style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
              <input type="checkbox" checked={!not.has(p.itemId)} onChange={() => setNot((s) => { const n = new Set(s); if (!n.delete(p.itemId)) n.add(p.itemId); return n })} />
              <span>{p.name}{p.kg ? `, ${weightWords(Number(p.kg))}` : ''}: {p.fills[0].why} <button type="button" className="ds-link" onClick={(e) => { e.preventDefault(); onOpen(p.itemId) }}>Other choices</button></span>
            </label>
          ))}</div>
        </Why>
      </div>
      <Button size="small" variant="primary" busy={busy === key} disabled={!!busy || g.draft || !used.length} onClick={async () => { if (await go(key, '/library/fill', { items: used.map((p) => ({ itemId: p.itemId, ...(fill.kind === 'study' ? { study: fill.id } : { datasetId: fill.id }) })) }, `Saved. ${many(used.length, 'part')} counted at ${fill.name}.`)) setNot(new Set()) }}>{used.length === 1 ? 'Use it' : `Use it for ${used.length === parts.length ? 'all ' : ''}${used.length}`}</Button>
    </article>
  )
}

/** Parts with no weight: typed, all in one Save. */
function NoWeight({ parts, g, busy, go }: { parts: WeightPart[]; g: Gaps; busy: string | null; go: Go }) {
  const [typed, setTyped] = useState<Record<string, { value: string; unit: string }>>({})
  const [source, setSource] = useState('')
  const [all, setAll] = useState(false)
  const [not, setNot] = useState<Set<string>>(new Set())
  const rows = parts, off = rows.filter((p) => not.has(p.itemId)), said = rows.filter((p) => !not.has(p.itemId) && typed[p.itemId]?.value.trim())
  useHold(said.length + off.length > 0)
  return (
    <div style={stack(10)}>
      <div className="ds-table-wrap" style={{ maxHeight: 420, overflow: 'auto' }}>
        <table className="ds-table" data-testid="no-weight">
          <thead><tr><th>Part</th><th>In one</th><th>One piece weighs</th><th>Not part of it</th></tr></thead>
          <tbody>{(all ? rows : rows.slice(0, 15)).map((p) => { const t = typed[p.itemId] ?? { value: '', unit: 'g' }; return <tr key={p.itemId}><td>{p.name}</td><td>{count(p)}</td><td>{not.has(p.itemId) ? null : !byPiece(p) ? <span style={quiet}>counted by the {p.unit}</span> : <WeightInput label={`What one ${p.name} weighs`} value={t.value} unit={t.unit} onChange={(value, unit) => setTyped((s) => ({ ...s, [p.itemId]: { value, unit } }))} />}</td><td><input type="checkbox" aria-label={`${p.name} is not part of it`} checked={not.has(p.itemId)} onChange={() => setNot((x) => { const n = new Set(x); if (!n.delete(p.itemId)) n.add(p.itemId); return n })} /></td></tr> })}</tbody>
        </table>
      </div>
      {rows.length > 15 && <button type="button" className="ds-opener" style={{ justifySelf: 'start' }} aria-expanded={all} onClick={() => setAll((x) => !x)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button>}
      <div style={{ display: 'flex', gap: 10, alignItems: 'end', flexWrap: 'wrap' }}>
        <div style={{ flex: '0 1 320px' }}><TextBox label="Where these weights come from" placeholder="Scale, datasheets, drawings" max={150} value={source} onChange={setSource} /></div>
        <Button variant="primary" busy={busy === 'weights'} disabled={!!busy || g.draft || !said.length || !source.trim()} disabledReason={!said.length ? 'Type a weight first' : !source.trim() ? 'Say where they come from' : undefined}
          onClick={async () => { if (await go('weights', '/library/weights', { source, rows: said.map((p) => ({ itemId: p.itemId, ...typed[p.itemId] })) }, `Saved. ${many(said.length, 'part')} weighed.`)) setTyped({}) }}>{said.length ? `Save ${many(said.length, 'weight')}` : 'Save the weights'}</Button>
      </div>
      {off.length > 0 && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <Button variant="danger" busy={busy === 'off'} disabled={!!busy || g.draft} onClick={async () => { if (await go('off', 'not-part', { inputIds: off.flatMap((p) => p.lines) }, `Saved. ${many(off.length, 'part')} taken off the list.`)) setNot(new Set()) }}>Take {many(off.length, 'part')} off the list</Button>
          <span style={quiet}>For a tool, a spare or one of two choices. {off.length === 1 ? 'It leaves' : 'They leave'} in a new version, and the cost leaves too.</span>
        </div>
      )}
    </div>
  )
}

function OneWeighs({ g, name, busy, go }: { g: Gaps; name: string; busy: string | null; go: Go }) {
  const [form, setForm] = useState({ value: '', unit: 'kg', source: '' })
  const [open, setOpen] = useState(false)
  useHold(!!form.value)
  const shown = g.ownKg == null || open
  return (
    <div style={stack(8)} data-testid="one-weighs">
      {g.ownKg != null && <p style={{ margin: 0 }}><strong>One {name} weighs {weightWords(Number(g.ownKg))}</strong> <span style={quiet}>({(g.ownFrom ?? 'source not stated').replace(/: [\d.,]+ (?:kg|g|lb) a piece$/, '')})</span> {!open && <button type="button" className="ds-link" onClick={() => setOpen(true)}>Change</button>}</p>}
      {shown && (<>
        {g.ownKg == null && <p style={{ margin: 0 }}><strong>What does one {name} weigh?</strong> <span style={quiet}>The parts are measured against it. Its datasheet, its manual or a scale says.</span></p>}
        <div style={{ display: 'flex', gap: 10, alignItems: 'end', flexWrap: 'wrap' }}>
          <WeightInput label={`What one ${name} weighs`} value={form.value} unit={form.unit} onChange={(value, unit) => setForm({ ...form, value, unit })} />
          <div style={{ flex: '0 1 320px' }}><TextBox label="Where it comes from" placeholder="Scale, datasheet, manual" max={150} value={form.source} onChange={(source) => setForm({ ...form, source })} /></div>
          <Button variant="primary" busy={busy === 'own'} disabled={!!busy || g.draft || !form.value.trim() || !form.source.trim()} onClick={async () => { if (await go('own', '/library/weights', { rows: [{ itemId: g.itemId, value: form.value, unit: form.unit }], source: form.source }, `Saved. One ${name} weighs ${form.value} ${form.unit}.`)) { setForm({ value: '', unit: 'kg', source: '' }); setOpen(false) } }}>Save</Button>
          {open && <Button onClick={() => { setOpen(false); setForm({ value: '', unit: 'kg', source: '' }) }}>Cancel</Button>}
        </div>
      </>)}
    </div>
  )
}

/** "33% of the weight counted", with a bar and its 95% mark. */
function Progress({ g }: { g: Gaps }) {
  const r = g.ready, s = r?.share != null ? Number(r.share) : r ? null : 1
  const done = !r || r.ready
  return (
    <div style={stack(8)} data-testid="weight-ready">
      <p style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>{done ? (r ? `Ready: ${share(s!)} of the weight counted` : 'Ready: every part is counted') : r!.why === 'over' ? 'Not ready: the weights do not add up' : s == null ? 'Not ready: what one weighs is not known' : `Not ready: ${share(s)} of the weight counted`}</p>
      {s != null && <div className="wm-meter" role="img" aria-label={`${share(s)} of the weight counted; a total shows at 95%`}><i style={{ width: `${Math.min(s, 1) * 100}%` }} data-state={done ? 'counted' : 'missing'} /><b style={{ left: '95%' }} /></div>}
      <p style={quiet}>{done ? r?.said ?? '' : r!.why === 'emissions' || r!.why === 'over' ? r!.said.replace(/^Not ready: /, '').replace(/^./, (c) => c.toUpperCase()) : 'No carbon total shows until 95% of the weight is counted, and what is left is under 3% of the carbon.'}</p>
      {g.ownKg != null && Number(g.knownKg) > Number(g.ownKg) * 1.02 && r?.why !== 'over' && <p style={quiet} data-testid="weight-over">The parts add up to {weightWords(Number(g.knownKg))}, {Math.round((Number(g.knownKg) / Number(g.ownKg) - 1) * 100)}% more than one weighs, so a weight is wrong: a part&apos;s, or the total. The share is taken of the larger. A part weighed as solid from a 3D file is often lighter.</p>}
      {g.estimates && <p style={quiet} data-testid="weight-estimates">{share(Number(g.estimates.share))} of the carbon rests on published estimates ({many(g.estimates.parts, 'line')}){done ? `. With each at its low and its high, the total is ${Number(Number(g.estimates.low).toPrecision(3)).toLocaleString('en-US')} to ${Number(Number(g.estimates.high).toPrecision(3)).toLocaleString('en-US')} kg CO2e` : ''}.</p>}
    </div>
  )
}

export function WeightAndGaps({ id, name, revision, onSaved }: { id: string; name: string; revision: number; onSaved: () => void }) {
  const { data: g, error, setError, reload } = useWs<Gaps>(`/products/${id}/gaps`)
  const [view, setView] = useState<'picture' | 'list'>('picture')
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [groupsAll, setGroupsAll] = useState(false)
  // Another change to the product (a draft opened or saved) is another picture.
  const shows = useRef<number | null>(null)
  shows.current = g?.rev ?? null
  useEffect(() => { if (shows.current != null && shows.current !== revision) void reload() }, [revision, reload])
  if (!g) return error ? <Problem error={error} /> : <p style={quiet}>Weighing the parts.</p>
  const go: Go = async (key, path, body, words) => {
    setBusy(key); setSaid(null)
    try {
      const own = path === 'not-part' || path === 'whole'
      await ws.post(own ? `/products/${id}/${path}` : path, own ? { ...body, rev: g.rev } : body)
      // Busy until the new list is on the page: the old one's button, live again, would be pressed twice.
      setError(null); await reload(); setSaid(words); onSaved()
      return true
    } catch (e: any) { setError(e.message); return false } finally { setBusy(null) }
  }
  const part = g.parts.find((p) => p.itemId === open) ?? null
  const none = g.parts.filter((p) => p.kg == null)
  const pick = (to: string) => {
    if (to === REST) { document.getElementById('wm-no-weight')?.scrollIntoView({ block: 'start', behavior: 'smooth' }); return }
    if (to.startsWith(SMALL)) { setView('list'); return }
    setOpen(to)
  }
  const groups = groupsAll ? g.groups : g.groups.slice(0, 6)
  return (
    <div style={stack(16)} data-testid="weight-and-gaps">
      <Problem error={error} onClose={() => setError(null)} />
      {said && <div role="status" className="ds-callout ds-callout--success" data-testid="weight-saved">{said}</div>}
      {g.draft && <div className="ds-callout" role="status"><span>This product has a draft. Save or discard it first; then weights and factors can be saved here.</span></div>}
      <Section title="How much is counted">
        <div style={stack(16)}><Progress g={g} /><OneWeighs g={g} name={name} busy={busy} go={go} /></div>
      </Section>
      <div className="wm-cols">
        <Section title="Parts by weight" aside={<Segmented label="Show the parts as" value={view} onChange={setView} options={[{ value: 'picture', label: 'Picture' }, { value: 'list', label: 'List' }]} />}>
          {view === 'picture' ? <Picture g={g} open={open} onOpen={pick} /> : <List g={g} onOpen={setOpen} />}
        </Section>
        {part && <PartPanel key={part.itemId} p={part} g={g} busy={busy} go={go} onClose={() => setOpen(null)} />}
      </div>
      {none.length > 0 && (
        <div id="wm-no-weight" style={{ scrollMarginTop: 120 }}>
          <Section title="Parts with no weight" aside={many(none.length, 'part')}>
            <div style={stack(16)}>
              <WeighFrom3D parts={g.parts.filter(byPiece).map((p) => ({ itemId: p.itemId, name: p.name, code: p.code, quantity: p.quantity, material: p.material, weighed: p.kg != null }))} blocked={g.draft} onSaved={() => { setSaid(null); void reload().then(onSaved) }} />
              <Why id="type-weights" label="Or type them" open={none.length <= 15}><NoWeight parts={none} g={g} busy={busy} go={go} /></Why>
            </div>
          </Section>
        </div>
      )}
      {g.wholes.length > 0 && (
        <Section title="Counted as one">
          <div style={stack(0)}>{g.wholes.map((x) => <Whole key={x.itemId} x={x} g={g} busy={busy} go={go} />)}</div>
        </Section>
      )}
      {g.groups.length > 0 && (
        <Section title="Fill the gaps" aside={`${many(g.groups.reduce((n, x) => n + x.itemIds.length, 0), 'part')} in ${many(g.groups.length, 'group')}`}>
          <div style={stack(0)}>
            <p style={{ ...quiet, marginBottom: 8 }}>One factor for every part it fits, read from its material or its name. Look at which parts, then use it once.</p>
            {groups.map((x) => <Group key={`${x.fill.kind}-${x.fill.id}`} x={x} g={g} busy={busy} go={go} onOpen={(to) => { setOpen(to); document.querySelector('[data-testid="weight-map"]')?.scrollIntoView({ block: 'center' }) }} />)}
            {g.groups.length > 6 && <button type="button" className="ds-opener" style={{ justifySelf: 'start', marginTop: 8 }} aria-expanded={groupsAll} onClick={() => setGroupsAll((x) => !x)}>{groupsAll ? 'Show fewer' : `Show all ${g.groups.length} groups`}</button>}
          </div>
        </Section>
      )}
    </div>
  )
}

/** Beside the product's carbon: how much rests on estimates, and the range. */
export function EstimateWords({ e }: { e: WeightPicture['estimates'] | undefined }): ReactNode {
  if (!e) return null
  const n = (v: string) => Number(Number(v).toPrecision(3)).toLocaleString('en-US')
  return <span className="ds-stat-label" style={{ display: 'block' }} data-testid="estimate-range">{share(Number(e.share))} of it rests on published estimates: {n(e.low)} to {n(e.high)}</span>
}
