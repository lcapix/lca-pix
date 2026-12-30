'use client'

// The step panel, ported from the education V1 (Shreya, 2026-12-10): a step box on the canvas stays small; click it and
// this panel shows everything the step uses, as V1 attached it to the process: each input as amount x factor = carbon
// and amount x price = cost with its source, the step's own costs (its time at its place times the place's rates), and
// where it runs. Every amount can be changed here. A change goes into the product's draft and nothing is saved until
// Save on the draft bar (Enter never saves).

import { useEffect, useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { Field } from '@/components/lcapix/workspace/ws'
import { AddPartsFromList } from '@/components/lcapix/workspace/part-lists'
import { CoProducts, FormulaLine, type Modelling } from '@/components/lcapix/workspace/product-modelling'
import { stepName } from '@/lib/ui/format'
import { TIER_COLOURS, TIER_LABEL } from '@/lib/workspace/tier-layout'
import { placeOf, RULE_WORDS, type StepEntry } from '@/lib/workspace/step-tree'
import { NOT_HELD, type Held } from '@/lib/workspace/held'
import { known } from '@/lib/workspace/known'
import type { InputResult, OperationResult } from '@/lib/model/types'

type Edit = (action: string, args: Record<string, unknown>) => void
/** The product page's own post, for a part's parts added from a list (a version of its own, never the draft). */
type Lists = { productId: string; act: (path: string, body: Record<string, unknown>) => Promise<any> }

const usd = (v: string | null | undefined) => (v == null ? null : `$${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(Number(v)) < 1 ? 4 : 2 })}`)
const kgs = (v: string | null | undefined) => (v == null ? null : `${Number(v).toLocaleString('en-US', { maximumFractionDigits: 3 })} kg CO2e`)
const amount = (i: InputResult) => (i.quantity == null ? 'not known' : `${Number(i.quantity).toLocaleString('en-US', { maximumFractionDigits: 6 })} ${i.unit === 'tkm' ? 't*km' : i.unit}`)
const noEnter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') e.preventDefault() }

/** "Carbon: 0.3 kg x 4.6466 kg/kg = 1.394 kg CO2e", the engine's own working; or why none is counted. */
export function carbonLine(i: InputResult): string {
  if (i.inWhole) return `Carbon: in the figure for the whole ${i.inWhole}`
  if (i.math?.kg) return `Carbon: ${i.math.kg} CO2e`
  if (i.kind === 'rate') return 'Carbon: none, a rate carries no carbon'
  if (i.kg != null && Number(i.kg) === 0 && !i.notCounted.some((w) => /factor|carbon/.test(w))) return 'Carbon: none for this kind of input'
  return 'Carbon: not counted'
}

/** "Cost: 0.3 kg x $2.1/kg = $0.63", the engine's own working; or why none is counted. */
export function costLine(i: InputResult): string {
  if (i.whole) return "Cost: its parts' own, below"
  if (i.math?.cost) return `Cost: ${i.math.cost}`
  return 'Cost: not counted'
}

function Sources({ i }: { i: InputResult }) {
  const link = (s: { label: string; url?: string | null }) => (s.url ? <a className="ds-link" href={s.url} title="Open the record this was read from">{s.label}</a> : <>{s.label}</>)
  return (
    <div className="ws-source">
      {i.factor ? <span>Factor: {link(i.factor.source)} <span className={`ds-tag ${i.factor.rule === 'supplier' ? 'ds-tag--supplier' : i.factor.rule === 'global' ? 'ds-tag--global' : i.factor.rule === 'proxy' ? 'ds-tag--reference' : 'ds-tag--regional'}`}>{RULE_WORDS[i.factor.rule] ?? i.factor.rule}</span></span> : null}
      {i.price ? <span>Price: {link(i.price.source)}</span> : null}
      {i.quantitySource ? <span>Amount: {link(i.quantitySource)}</span> : null}
    </div>
  )
}

/** One input of the step: its amount (editable when it is a recipe line), its carbon and cost workings, its sources. */
function FlowRow({ f, line, stepOps, opId, per, busy, edit, modelling, draft, lists }: { lists?: Lists; modelling?: Modelling; draft?: boolean; f: InputResult; line: any | null; stepOps: any[]; opId: string; per: string; busy: boolean; edit: Edit }) {
  const was = f.quantity ?? ''
  const [value, setValue] = useState(was)
  const [moving, setMoving] = useState(false)
  const [listing, setListing] = useState(false)
  const editable = line && !line.leg && !f.made
  const dirty = editable && value !== was
  // A typed amount not yet put in the draft is lost when the page closes: the browser asks first (doc 17 P4).
  useEffect(() => {
    if (!dirty) return
    const hold = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', hold)
    return () => window.removeEventListener('beforeunload', hold)
  }, [dirty])
  return (
    <div className="ws-flow" data-dirty={dirty || undefined} data-testid="step-flow">
      <div className="ws-flow-top">
        <span className="ws-flow-name">{f.label}</span>
        {editable ? (
          <>
            <input className="ds-input ws-amount" inputMode="decimal" aria-label={`${f.label}, amount in ${line.unit} per ${per}`} value={value} placeholder="not known" onChange={(e) => setValue(e.target.value)} onKeyDown={noEnter} />
            <span className="ds-mono" style={{ fontSize: 12, minWidth: 28 }}>{line.unit}</span>
          </>
        ) : (
          <span className="ds-mono" style={{ fontSize: 13 }}>{amount(f)}</span>
        )}
      </div>
      {dirty && (
        <div className="ws-flow-links">
          <Button size="small" busy={busy} onClick={() => edit('setQuantity', { inputId: f.inputId, quantity: value, perOne: true })}>Put in the draft</Button>
          <button type="button" className="ds-link" onClick={() => setValue(was)}>Cancel</button>
        </div>
      )}
      {modelling?.data?.lines.some((l: any) => l.id === f.inputId) && editable && !dirty && <FormulaLine m={modelling} inputId={f.inputId} label={f.label} unit={line.unit} formula={line.formula ?? null} draft={!!draft} />}
      {line?.leg && <div className="ws-source">Carries {line.leg.carriesLabel ?? 'a part'} {Number(line.leg.distanceKm).toLocaleString('en-US')} km: its tonne-km are the part&apos;s kg per {per} times the km.</div>}
      {f.math?.place && <div className="ws-source">From its place: {f.math.place} (set on the plant map)</div>}
      <div className="ws-sum">{carbonLine(f)}</div>
      <div className="ws-sum">{costLine(f)}</div>
      <Sources i={f} />
      {f.notCounted.length ? <div className="ws-noimpact">{f.notCounted.join('; ')}</div> : null}
      {line && (
        <div className="ws-flow-links">
          <button type="button" className="ds-link" aria-expanded={moving} onClick={() => setMoving((v) => !v)}>Move to another step</button>
          <button type="button" className="ds-link" onClick={() => edit('removeInput', { inputId: f.inputId })}>Remove</button>
          {lists && line.kind === 'component' && !line.leg && /^(pieces?|pcs?|ea|each|packs?|units?)$/i.test(line.unit) && <button type="button" className="ds-link" aria-expanded={listing} onClick={() => setListing((v) => !v)}>Add its parts from a list</button>}
        </div>
      )}
      {listing && lists && line && <AddPartsFromList {...lists} itemId={line.itemId} name={f.label} draft={!!draft} busy={busy} onClose={() => setListing(false)} />}
      {moving && (
        <select className="ds-input" aria-label={`Move ${f.label} to`} value="" onChange={(e) => { if (e.target.value) { edit('moveInput', { inputId: f.inputId, operationId: e.target.value }); setMoving(false) } }}>
          <option value="">Move to...</option>
          {stepOps.filter((o) => o.id !== opId).map((o) => <option key={o.id} value={o.id}>{o.seq} {o.name}</option>)}
        </select>
      )}
    </div>
  )
}

/** A part made here: what it comes to, and a way to add the rest of its parts when they are on a list of their own. */
function MadeRow({ m, line, busy, draft, lists, children }: { m: InputResult; line: any | null; busy: boolean; draft: boolean; lists?: Lists; children: React.ReactNode }) {
  const [listing, setListing] = useState(false)
  return (
    <div className="ws-flow" data-testid="step-made">
      {children}
      {lists && line && <div className="ws-flow-links"><button type="button" className="ds-link" aria-expanded={listing} onClick={() => setListing((v) => !v)}>Add its parts from a list</button></div>}
      {listing && lists && line && <AddPartsFromList {...lists} itemId={line.itemId} name={m.label} draft={draft} busy={busy} onClose={() => setListing(false)} />}
    </div>
  )
}

export function ProductStepPanel({ entry, op, ops, places, library, per, busy, edit, onClose, modelling, draft, lists, held }: {
  /** Where a part's own list is added from; absent on a view that only shows. */
  lists?: Lists
  /** R9: formulas and what else the step makes; absent where the product's modelling is not loaded. */
  modelling?: Modelling
  draft?: boolean
  entry: StepEntry | null
  /** The step as the model holds it (its recipe lines, by id, for editing). */
  op: any
  ops: any[]
  places: Array<{ id: string; name: string; path: string[] }>
  library: any[]
  /** What one of its quantities is per ("Aerospace filtration, product 1", "L of Paint Purple"). */
  per: string
  busy: boolean
  edit: Edit
  onClose: () => void
  /** Whether the step's figure is the product's own total, held back by its checks. */
  held?: (o: OperationResult) => Held
}) {
  const r = entry?.op ?? null, back = (r && held?.(r)) || NOT_HELD
  const lines = new Map<string, any>((op.inputs ?? []).map((i: any) => [i.id, i]))
  const parts = [...new Map(ops.flatMap((o: any) => o.inputs).filter((i: any) => i.kind === 'component' && !i.leg).map((i: any) => [i.itemId, i])).values()] as any[]
  const withCarries = (l: any) => (l?.leg ? { ...l, leg: { ...l.leg, carriesLabel: parts.find((p) => p.itemId === l.leg.carries)?.label } } : l)
  const timeLine = (op.inputs ?? []).find((i: any) => i.kind === 'time')
  const timeNow = entry?.time?.quantity ?? ''
  const [time, setTime] = useState({ quantity: timeNow, unit: timeLine?.unit ?? 'min' })
  const [name, setName] = useState(op.name)
  const [seq, setSeq] = useState(String(op.seq))
  const [adding, setAdding] = useState<'none' | 'library' | 'leg'>('none')
  const [add, setAdd] = useState({ itemId: '', quantity: '', unit: '' })
  const [leg, setLeg] = useState({ itemId: '', carries: '', km: '' })
  const trucks = library.filter((l: any) => /^(t\*?-?km|tkm|tonne[-*]?km)$/i.test(String(l.unit ?? '')))
  const where = r ? placeOf(r) : null
  const c = TIER_COLOURS.operation
  // Recipe lines the engine has not worked yet (a fresh draft) still show, with no workings.
  const unworked = (op.inputs ?? []).filter((i: any) => i.kind !== 'time' && !(entry?.flows ?? []).some((f) => f.inputId === i.id) && !(entry?.made ?? []).some((m) => m.inputId === i.id))
  return (
    <div data-testid="operation-editor" className="ws-step-panel">
      <div className="ws-panel-section ws-step-head">
        <span className="ds-tile" style={{ width: 36, height: 36, borderRadius: 10, background: '#F2F4F2' }} aria-hidden>
          <span style={{ width: 18, height: 18, borderRadius: 5, background: c.fill, border: `1.5px solid ${c.border}` }} />
        </span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ fontSize: 12, color: 'var(--ds-text-3)' }}>{TIER_LABEL.operation}{entry?.part ? ` in ${entry.part}` : ''}{where ? <> · at <a className="ds-link" data-testid="step-place-link" href={`/w/site/plant?place=${encodeURIComponent(r!.place!.id)}`}>{where}</a></> : ''}</span>
          <strong style={{ display: 'block', fontSize: 15 }}>{stepName(op)}</strong>
          {r && <span style={{ display: 'block', fontSize: 13 }} data-testid="step-figures">{!known('cost', r) ? 'cost not known' : back.cost ? 'cost not ready' : usd(r.cost)} and {!known('kg', r) ? 'carbon not known' : back.kg ? 'carbon not ready' : kgs(r.kg)} per {per}</span>}
        </span>
        <Button size="small" onClick={onClose}>Close</Button>
      </div>

      <div className="ws-panel-section" style={{ paddingBottom: 4 }}><span className="ds-section-label">What it uses</span></div>
      {(entry?.flows ?? []).map((f) => <FlowRow key={f.inputId} f={f} line={withCarries(lines.get(f.inputId) ?? null)} stepOps={ops} opId={op.id} per={per} busy={busy} edit={edit} modelling={modelling} draft={draft} lists={lists} />)}
      {(entry?.made ?? []).map((m) => (
        <MadeRow key={m.inputId} m={m} line={lines.get(m.inputId) ?? null} busy={busy} draft={!!draft} lists={lists}>
          <div className="ws-flow-top"><span className="ws-flow-name">{m.label}</span><span className="ds-mono" style={{ fontSize: 13 }}>{amount(m)}</span></div>
          <div className="ws-source">{TIER_LABEL.subprocess}: made here, its own steps are drawn beside this one.</div>
          <div className="ws-sum">{known('cost', m) ? usd(m.cost) : 'cost not known'} and {known('kg', m) ? kgs(m.kg) : 'carbon not known'} for {amount(m)}</div>
        </MadeRow>
      ))}
      {unworked.map((i: any) => (
        <div key={i.id} className="ws-flow"><div className="ws-flow-top"><span className="ws-flow-name">{i.label}</span><span className="ds-mono" style={{ fontSize: 13 }}>{i.quantity ?? 'not known'} {i.unit}</span></div><div className="ws-source">Not worked out yet.</div></div>
      ))}
      {!(entry?.flows.length || entry?.made.length || unworked.length) && <div className="ws-panel-section" style={{ fontSize: 13, color: 'var(--ds-text-3)' }}>Nothing yet. Add what it uses below.</div>}

      <div className="ws-panel-section" data-testid="step-own-costs">
        <span className="ds-section-label">Its own costs</span>
        <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end', flexWrap: 'wrap', marginTop: 6 }} data-testid="step-time">
          <Field label={`Time at this step, per ${per}`} value={time.quantity} onChange={(v) => setTime({ ...time, quantity: v })} width={90} placeholder="not known" />
          <select className="ds-input" style={{ width: 70 }} value={time.unit} onChange={(e) => setTime({ ...time, unit: e.target.value })} aria-label="Unit of time">
            {['min', 'h', 's'].map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
          {(time.quantity !== timeNow || time.unit !== (timeLine?.unit ?? 'min')) && (
            <Button size="small" busy={busy} onClick={() => edit('setStepTime', { operationId: op.id, quantity: time.quantity, unit: time.unit, perOne: true })}>Put in the draft</Button>
          )}
        </div>
        {(entry?.rates ?? []).map((i) => (
          <div key={i.inputId} style={{ marginTop: 8 }} data-testid="step-rate">
            <div style={{ fontSize: 13, fontWeight: 600 }}>{i.label}</div>
            <div className="ws-sum">{costLine(i)}</div>
            {i.coProduct && <div className="ws-sum">{carbonLine(i)}</div>}
            {i.math?.place && <div className="ws-source">{i.math.place} (set on the plant map)</div>}
            <Sources i={i} />
            {i.notCounted.length ? <div className="ws-noimpact">{i.notCounted.join('; ')}</div> : null}
          </div>
        ))}
        {entry && !entry.rates.some((i) => !i.coProduct) && <p style={{ fontSize: 12, color: 'var(--ds-text-2)', margin: '6px 0 0' }}>{r?.place ? `${r.place.name} has no rate yet: give it a pool or an hourly rate on the plant map.` : 'Give it a place on the map (Step details) and its place\'s rates apply here.'}</p>}
        {entry?.time?.notCounted.length ? <div className="ws-noimpact">{entry.time.notCounted.join('; ')}</div> : null}
      </div>

      <div className="ws-panel-section">
        {adding === 'none' && (
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            <button type="button" className="ds-link" onClick={() => setAdding('library')}>+ Add an input from the Library</button>
            <button type="button" className="ds-link" onClick={() => setAdding('leg')}>+ Add a transport leg</button>
          </div>
        )}
        {adding === 'library' && (
          <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <select className="ds-input" aria-label="Library item" style={{ width: 170 }} value={add.itemId} onChange={(e) => { const it = library.find((l: any) => l.id === e.target.value); setAdd({ ...add, itemId: e.target.value, unit: it?.unit ?? add.unit }) }}>
              <option value="">Choose an item</option>
              {library.map((l: any) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
            <Field label="How much" value={add.quantity} onChange={(v) => setAdd({ ...add, quantity: v })} width={70} placeholder="qty" />
            <Field label="Unit" value={add.unit} onChange={(v) => setAdd({ ...add, unit: v })} width={60} placeholder="unit" />
            <Button size="small" busy={busy} disabled={!add.itemId || !add.unit} onClick={() => { edit('addFromLibrary', { itemId: add.itemId, operationId: op.id, quantity: add.quantity, unit: add.unit }); setAdd({ itemId: '', quantity: '', unit: '' }); setAdding('none') }}>Add</Button>
            <button type="button" className="ds-link" onClick={() => setAdding('none')}>Cancel</button>
          </div>
        )}
        {adding === 'leg' && (
          <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end', flexWrap: 'wrap' }} data-testid="add-leg">
            <select className="ds-input" aria-label="Transport dataset" style={{ width: 200 }} value={leg.itemId} onChange={(e) => setLeg({ ...leg, itemId: e.target.value })}>
              <option value="">{trucks.length ? 'Choose a transport (per t*km)' : 'No transport in the Library yet'}</option>
              {trucks.map((l: any) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
            <select className="ds-input" aria-label="The part it carries" style={{ width: 170 }} value={leg.carries} onChange={(e) => setLeg({ ...leg, carries: e.target.value })}>
              <option value="">The part it carries</option>
              {parts.map((i: any) => <option key={i.itemId} value={i.itemId}>{i.label}</option>)}
            </select>
            <Field label="km" value={leg.km} onChange={(v) => setLeg({ ...leg, km: v })} width={70} placeholder="800" />
            <Button size="small" busy={busy} disabled={!leg.itemId || !leg.carries || !leg.km.trim()} disabledReason={!trucks.length ? 'Add a transport dataset (per t*km) to the Library first, from the catalogue' : undefined}
              onClick={() => { edit('addLeg', { itemId: leg.itemId, operationId: op.id, carries: leg.carries, distanceKm: leg.km.trim() }); setLeg({ itemId: '', carries: '', km: '' }); setAdding('none') }}>Add leg</Button>
            <button type="button" className="ds-link" onClick={() => setAdding('none')}>Cancel</button>
          </div>
        )}
      </div>

      {modelling && <CoProducts m={modelling} operationId={op.id} stepName={op.name} per={per} draft={!!draft} />}

      <details className="ws-panel-section" data-testid="step-details">
        <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>Step details</summary>
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap', marginTop: 8 }}>
          <Field label="Step" value={seq} onChange={setSeq} width={60} />
          <Field label="Name" value={name} onChange={setName} width={170} />
          {(name !== op.name || seq !== String(op.seq)) && <Button size="small" busy={busy} onClick={() => edit('updateOperation', { operationId: op.id, patch: { name, seq: Number(seq) } })}>Put in the draft</Button>}
        </div>
        <div style={{ marginTop: 10 }} data-testid="step-place">
          <label className="ds-field"><span className="ds-field-label">Where it runs (a place on the map)</span>
            <select className="ds-input" style={{ width: 220 }} value={op.workCentre ?? ''} onChange={(e) => edit('updateOperation', { operationId: op.id, patch: { workCentre: e.target.value } })}>
              <option value="">no place on the map</option>
              {op.workCentre && !places.some((x) => x.name === op.workCentre) ? <option value={op.workCentre}>{op.workCentre}</option> : null}
              {places.map((x) => <option key={x.id} value={x.name}>{[...x.path].reverse().slice(1).concat(x.name).join(' › ')}</option>)}
            </select></label>
        </div>
        <div style={{ marginTop: 12 }}>
          <Button size="small" variant="danger-quiet" busy={busy} onClick={() => edit('removeOperation', { operationId: op.id })}>Remove this step</Button>
        </div>
      </details>
    </div>
  )
}
