'use client'

// A product (stage D): "What does one X cost and emit, and why?" The answer first, then the model: As made (the
// existing canvas, positions kept, an editor beside it), Drivers (every quantity), Results, Recipe (pieces and
// purchases), History (every saved version). Edits collect in a draft shown before and after; nothing saves until
// Save; Enter never saves.

import { useParams } from 'next/navigation'
import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { Button, Segmented, Tabs } from '@/components/lcapix/ds'
import { AsMadeDrawing } from '@/components/lcapix/workspace/as-made-drawing'
import { Field, Num, Pad, Panel, Problem, Question, Table, useWs, ws } from '@/components/lcapix/workspace/ws'
import { oneUnit, stepName } from '@/lib/ui/format'
import { CARBON_METHOD, IMPACTS } from '@/lib/model/impacts'

type Tab = 'made' | 'drivers' | 'results' | 'recipe' | 'history'

export default function ProductPage() {
  const { id } = useParams<{ id: string }>()
  const { data, setData, error, setError, reload } = useWs<any>(`/products/${id}`)
  const [tab, setTab] = useState<Tab>('made')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  // Every change says which revision it was made from; one made from an older revision is refused (another tab saved first).
  const act = async (path: string, body: Record<string, unknown>) => {
    setBusy(true)
    try { setData(await ws.post(`/products/${id}${path}`, { ...body, rev: data?.product?.revision })); setError(null) } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  const edit = (action: string, args: Record<string, unknown>) => act('/edit', { action, args })
  // The browser tab names the product (UI-2).
  useEffect(() => { if (data?.product?.name) document.title = `${data.product.name} · LCAPIX` }, [data?.product?.name])
  if (!data) return <Pad><Problem error={error} /></Pad>
  const { saved, draft } = data.answer
  const shown = draft ?? saved
  // MOD-2: what one of the product is (per L, per kg, per piece).
  const per = oneUnit(saved.unit ?? 'piece')
  // CHK-1: a figure the verdict holds back shows no number, with its reason: both when the mass check fails, one when
  // nothing is counted for it (G3-3).
  const held = (figure: 'cost' | 'carbon') => (data.check?.findings ?? []).find((f: any) => f.verdict === 'fails' && f.withholds?.includes(figure)) ?? null
  const heldCost = held('cost'), heldCarbon = held('carbon')
  const bothHeld = heldCost && heldCarbon && heldCost === heldCarbon
  // One version a day (Shreya, 2026-11-18): a save on the day of the latest version replaces it.
  const last = data.versions[data.versions.length - 1]
  const replacesToday = last && String(last.savedAt).slice(0, 10) === new Date().toISOString().slice(0, 10)
  return (
    <>
      <Question q={data.question} title={data.product.name} actions={<Link className="ds-link" href="/w/reports">Reports</Link>}>
        <div className="ds-stats">
          {/* MOD-7: a product whose mass check fails shows no number until its rows are fixed. */}
          {bothHeld
            ? <span className="ds-stat" data-testid="no-number"><span className="ds-big-word">No number</span> <span className="ds-stat-label">for cost or carbon: its mass check fails (below)</span></span>
            : heldCost
              ? <span className="ds-stat" data-testid="no-number-cost"><span className="ds-big-word">No number</span> <span className="ds-stat-label">for cost: {heldCost.said}</span></span>
              : <span className="ds-stat"><Num v={saved.cost} unit="$" dp={cents(saved.cost)} big /> <span className="ds-stat-label">per {per}{data.check?.covers?.cost ? `; ${data.check.covers.cost}` : ''}</span></span>}
          {/* Never a silent zero (TR-2): no carbon counted with inputs left out reads "not counted", not 0.000. */}
          {bothHeld ? null : heldCarbon
            ? <span className="ds-stat" data-testid="no-number-carbon"><span className="ds-big-word">No number</span> <span className="ds-stat-label">for carbon: {heldCarbon.said}</span></span>
            : data.notCounted.length && Number(saved.kg) === 0
            ? <span className="ds-stat"><span className="ds-big-word">Not counted</span> <span className="ds-stat-label">kg CO2e: {data.notCounted.length} input{data.notCounted.length === 1 ? '' : 's'} with no factor</span></span>
            : <span className="ds-stat"><Num v={saved.kg} unit="kg CO2e" dp={3} big /><span className="ds-stat-label"> per {per}{data.check?.covers?.carbon ? `; ${data.check.covers.carbon}` : data.notCounted.length ? ', counted so far' : ''}</span></span>}
          <span className="ds-stat ds-stat-side">{data.notCounted.length ? `${data.notCounted.length} input${data.notCounted.length === 1 ? '' : 's'} not counted (Results says why)` : coverageWords(shown)}{shown.questions.length ? `; ${new Set(shown.questions).size} question${new Set(shown.questions).size === 1 ? '' : 's'} for you (Results)` : ''}; {data.product.code ? `${data.product.code}, ` : ''}v{data.versions.length}{(data.product.notes ?? []).some((n: string) => / is flagged: /.test(n)) ? '; its SAP BOM is flagged (Recipe says why)' : ''}</span>
        </div>
        {data.check && <Gate check={data.check} draftCheck={data.draftCheck} />}
        <p className="ds-howsure" data-testid="how-sure">
          <strong>How sure: </strong>
          {data.howSure.sharesSaid}
          {data.howSure.notCounted.count ? `; ${data.howSure.notCounted.count} input${data.howSure.notCounted.count === 1 ? '' : 's'} not counted${Number(data.howSure.notCounted.massKg) > 0 ? ` (${data.howSure.notCounted.massKg} kg)` : ''}` : ''}.
          {data.howSure.improveFirst && <> <strong>Improve first:</strong> {data.howSure.improveFirst.input}{data.howSure.improveFirst.under ? ` (in ${data.howSure.improveFirst.under})` : ''}: {data.howSure.improveFirst.why}.</>}
        </p>
      </Question>
      <Pad>
        <Problem error={error} onClose={() => setError(null)} />
        {draft && (
          <div className="ds-callout ds-callout--info" style={{ marginBottom: 12, alignItems: 'center' }} data-testid="draft-bar">
            <span style={{ flex: 1 }}>
              <strong>Draft, not saved: </strong>{data.product.draft.length} change(s). Before <Num v={saved.cost} unit="$" dp={cents(saved.cost)} /> and <Num v={saved.kg} unit="kg" dp={3} />; after <Num v={draft.cost} unit="$" dp={cents(draft.cost)} /> and <Num v={draft.kg} unit="kg" dp={3} />.
              <span style={{ display: 'block', fontSize: 12, color: 'var(--ds-text-2)' }}>{data.product.draft.join('; ')}</span>
              {/* S6: a part made for several products is one recipe: saving changes it for each of them, named here first. */}
              {data.alsoChanges && (
                <span style={{ display: 'block', fontSize: 13, marginTop: 4 }} data-testid="also-changes">
                  <strong>Saving also changes {data.alsoChanges.products.join(', ')}</strong>: {data.alsoChanges.products.length === 1 ? 'it makes' : 'they make'} {data.alsoChanges.parts.join(', ')} too, and {data.alsoChanges.products.length === 1 ? 'it is' : 'each is'} saved with the new recipe.
                  {data.alsoChanges.open ? ` ${data.alsoChanges.open} has an open draft: save or discard it there first.` : ''}
                </span>
              )}
            </span>
            <Field value={note} onChange={setNote} placeholder="What changed (optional)" width={220} />
            <Button variant="primary" busy={busy} onClick={() => { act('/save', { note }); setNote('') }}>{replacesToday ? `Save (replaces today's v${last.version})` : `Save version ${(last?.version ?? 0) + 1}`}</Button>
            <Button busy={busy} onClick={() => act('/discard', {})}>Discard</Button>
          </div>
        )}
        <Tabs<Tab> label="Product views" selected={tab} onSelect={setTab} tabs={[
          { id: 'made', label: 'As made' }, { id: 'drivers', label: 'Drivers' }, { id: 'results', label: 'Results' }, { id: 'recipe', label: 'Recipe' }, { id: 'history', label: 'History', badge: data.versions.length },
        ]} />
        <div style={{ marginTop: 16 }}>
          {tab === 'made' && <AsMade data={data} shown={shown} busy={busy} edit={edit} act={act} onMoved={(nodeId, pos) => ws.post(`/products/${id}/positions`, { nodeId, ...pos }).catch((e) => setError(e.message))} />}
          {tab === 'drivers' && <Drivers shown={shown} per={per} busy={busy} edit={edit} />}
          {tab === 'results' && <><Questions data={data} shown={shown} busy={busy} edit={edit} reload={reload} setError={setError} /><Hotspots h={data.hotspots} /><Results r={shown} notCounted={data.notCounted} /></>}
          {tab === 'recipe' && <Recipe ex={data.explosion} name={data.product.name} notes={data.product.notes ?? []} />}
          {tab === 'history' && <Panel><Table head={['Version', 'Saved', `Cost per ${per}`, `kg CO2e per ${per}`, 'What changed']} rows={[...data.versions].reverse().map((v: any) => [
            `v${v.version}`, when(v.savedAt),
            // A figure the version cannot show (saved again later that day, or held back by its checks) is "no number", never 0.
            v.cost == null ? <span key="c" data-testid="version-no-cost">no number</span> : <Num key="c" v={v.cost} unit="$" dp={4} />,
            v.kg == null ? <span key="k" data-testid="version-no-carbon">no number</span> : <Num key="k" v={v.kg} dp={3} />,
            v.said ? <span key="n">{v.note}<br /><span style={{ color: 'var(--ds-text-2)' }}>{v.said}</span></span> : v.note,
          ])} /></Panel>}
        </div>
      </Pad>
    </>
  )
}

/** All operations of the model being edited (the product's own recipe first, then made components'). */
function operationsOf(model: any, recipeId: string) {
  const own = model.recipes[recipeId]?.operations ?? []
  const rest = Object.values(model.recipes).filter((r: any) => r.id !== recipeId).flatMap((r: any) => r.operations)
  return [...own, ...rest] as any[]
}

function AsMade({ data, shown, busy, edit, act, onMoved }: { data: any; shown: any; busy: boolean; edit: (a: string, x: Record<string, unknown>) => void; act: (path: string, body: Record<string, unknown>) => void; onMoved: (id: string, pos: { x: number; y: number }) => void }) {
  const [selected, setSelected] = useState<string | null>(null)
  const [newOp, setNewOp] = useState({ name: '', seq: '', group: '' })
  const [grouping, setGrouping] = useState<{ ids: string[]; name: string }>({ ids: [], name: '' })
  const ops = operationsOf(data.model, data.recipeId)
  const opId = selected?.split('/').pop() ?? null
  const op = ops.find((o) => o.id === opId) ?? null
  // Fault 11: the share card opens what the share is and where its bills are checked.
  const shareOp = opId === 'site-share' ? shown.operations.find((o: any) => o.operationId === 'site-share') ?? null : null
  const [madeAt, setMadeAt] = useState<string>(data.madeAt?.id ?? '')
  const nextSeq = (Math.max(0, ...ops.map((o) => o.seq)) + 10).toString()
  const canvasKey = useMemo(() => JSON.stringify(data.canvas.flat.map((n: any) => n.id)), [data.canvas])
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 380px', gap: 16 }}>
      <div className="ds-canvas-frame" style={{ position: 'relative', height: 560 }}>
        {/* F9: bottom up, as made (the first step at the bottom, the product at the top, the site's share beside it). */}
        <AsMadeDrawing key={canvasKey} name={data.product.name} result={shown} items={data.model.items} selected={selected} onSelect={setSelected} />
      </div>
      <aside className="ds-card ds-card-pad" style={{ alignSelf: 'start' }}>
        {shareOp ? (
          <SharePanel op={shareOp} onClose={() => setSelected(null)} />
        ) : op ? (
          <OperationEditor key={op.id} op={op} ops={ops} places={data.places ?? []} library={data.library} result={findOperation(shown, op.id)} productName={madeBy(data.model, op.id) ?? data.product.name} busy={busy} edit={edit} />
        ) : (
          <>
            <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>Add an operation</h3>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <Field label="Step" value={newOp.seq} onChange={(v) => setNewOp({ ...newOp, seq: v })} width={60} placeholder={nextSeq} />
              <Field label="Name" value={newOp.name} onChange={(v) => setNewOp({ ...newOp, name: v })} width={150} />
              {(data.places ?? []).length
                ? <label className="ds-field"><span className="ds-field-label">At (a place on the map)</span>
                    <select className="ds-input" style={{ width: 170 }} value={newOp.group} onChange={(e) => setNewOp({ ...newOp, group: e.target.value })}>
                      <option value="">no place yet</option>
                      {data.places.map((x: any) => <option key={x.id} value={x.name}>{placeWords(x)}</option>)}
                    </select></label>
                : <Field label="Line (optional)" value={newOp.group} onChange={(v) => setNewOp({ ...newOp, group: v })} width={120} />}
              <Button size="small" busy={busy} disabled={!newOp.name.trim()} onClick={() => { edit('addOperation', { name: newOp.name, seq: Number(newOp.seq || nextSeq), ...((data.places ?? []).length ? { workCentre: newOp.group || undefined } : { group: newOp.group }) }); setNewOp({ name: '', seq: '', group: '' }) }}>Add</Button>
            </div>
            {(data.places ?? []).length > 0 && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', marginTop: 12 }} data-testid="made-at">
                <label className="ds-field"><span className="ds-field-label">Made at (where it is finished)</span>
                  <select className="ds-input" style={{ width: 200 }} value={madeAt} onChange={(e) => setMadeAt(e.target.value)}>
                    <option value="">not said</option>
                    {data.places.map((x: any) => <option key={x.id} value={x.id}>{placeWords(x)}</option>)}
                  </select></label>
                {/* Saved at once as a new version (no draft may be open): the map draws the product at that place. */}
                <Button size="small" busy={busy} disabled={madeAt === (data.madeAt?.id ?? '') || data.product.draft.length > 0} onClick={() => act('/made-at', { placeId: madeAt || null })}>Save where it is made</Button>
              </div>
            )}
            <p style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>Click an operation on the canvas to change it and add what it uses from the Library. Drag cards to arrange them; their places are kept.</p>
            {ops.length > 1 && (
              <>
                <h3 style={{ margin: '16px 0 8px', fontSize: 15 }}>Group operations into a made part</h3>
                {ops.map((o) => (
                  <label key={o.id} style={{ display: 'block', fontSize: 13 }}>
                    <input type="checkbox" checked={grouping.ids.includes(o.id)} onChange={(e) => setGrouping({ ...grouping, ids: e.target.checked ? [...grouping.ids, o.id] : grouping.ids.filter((x) => x !== o.id) })} /> {o.seq} {o.name}
                  </label>
                ))}
                <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', marginTop: 6 }}>
                  <Field label="Part name" value={grouping.name} onChange={(v) => setGrouping({ ...grouping, name: v })} width={180} />
                  <Button size="small" busy={busy} disabled={!grouping.ids.length || !grouping.name.trim()} onClick={() => { edit('groupIntoSubItem', { operationIds: grouping.ids, name: grouping.name }); setGrouping({ ids: [], name: '' }) }}>Group (saves a version)</Button>
                </div>
              </>
            )}
          </>
        )}
      </aside>
    </div>
  )
}

/**
 * What an operation's recipe makes, as its quantities are per (MOD-2): one of the product or of a made part inside it
 * ("Bike R10"), or one of its declared unit ("L of Paint Purple").
 */
function madeBy(model: any, opId: string): string | null {
  const r: any = Object.values(model.recipes).find((x: any) => x.operations.some((o: any) => o.id === opId))
  if (!r) return null
  const name = model.items[r.itemId]?.name ?? null
  return name && r.unit && !['piece', 'pieces', 'pc', 'pcs', 'ea', 'each', 'unit', 'units'].includes(String(r.unit).toLowerCase()) ? `${r.unit} of ${name}` : name
}

/** An operation's result anywhere in the product, a made part's included. */
function findOperation(res: any, id: string): any {
  for (const o of res.operations) {
    if (o.operationId === id) return o
    for (const i of o.inputs) if (i.made) { const f = findOperation(i.made, id); if (f) return f }
  }
  return null
}

/** A place by its path on the map, the site left out: "Filter line › Machining". */
const placeWords = (x: { name: string; path: string[] }) => [...x.path].reverse().slice(1).concat(x.name).join(' › ')

/** Fault 11: the share card says what the share is, how it was worked, and where the bills are checked against the steps. */
function SharePanel({ op, onClose }: { op: any; onClose: () => void }) {
  const i = op.inputs[0]
  return (
    <div data-testid="share-panel">
      <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>{op.name}</h3>
      <p style={{ fontSize: 13, margin: '0 0 8px' }}><Num v={op.cost} unit="$" dp={4} /> and <Num v={op.kg} unit="kg CO2e" dp={3} /> per one.</p>
      <p style={{ fontSize: 13, margin: '0 0 8px' }}>{i?.label}</p>
      <p style={{ fontSize: 12, color: 'var(--ds-text-2)', margin: '0 0 8px' }}>{i?.trace}</p>
      {i?.notCounted?.length ? <p style={{ fontSize: 12, color: 'var(--ds-rust, #a0522d)' }}>{i.notCounted.join('; ')}</p> : null}
      <p style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>It is the part of the site&apos;s bills that no step&apos;s drivers carry, with any overhead spend placed at the site&apos;s rest, shared by the keys set on the map (its working is above). To carry more of it on the steps, give their places drivers or pools on the map.</p>
      <div style={{ display: 'flex', gap: 8 }}>
        <Link className="ds-link" href="/w/site/plant">The bills check on the plant map</Link>
        <Button size="small" onClick={onClose}>Close</Button>
      </div>
    </div>
  )
}

/** Money in cents; four places only for an amount under a dollar a piece (LANG-4). */
const cents = (v: unknown) => (v != null && Math.abs(Number(v)) < 1 ? 4 : 2)
/** Inputs with nothing counted anywhere inside a result, its made parts' included (TR-2). */
const uncountedIn = (res: any): number => res.notCounted.length + res.operations.reduce((n: number, o: any) => n + o.inputs.reduce((m: number, i: any) => m + (i.made ? uncountedIn(i.made) : 0), 0), 0)

/** One date format on every screen (LANG-4): 1 Dec 2026, 17:04. */
const when = (iso: string) => { const d = new Date(iso); return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` }

/** A source in words, its record behind the link when it has one (LANG-1). */
function SourceLink({ s }: { s: any }) {
  if (!s) return null
  return s.url ? <a className="ds-link" href={s.url} title="Open the record this was read from">{s.label}</a> : <>{s.label}</>
}

function OperationEditor({ op, ops, places, library, result, productName, busy, edit }: { op: any; ops: any[]; places: any[]; library: any[]; result: any; productName: string; busy: boolean; edit: (a: string, x: Record<string, unknown>) => void }) {
  const [name, setName] = useState(op.name)
  const [seq, setSeq] = useState(String(op.seq))
  const [add, setAdd] = useState({ itemId: '', quantity: '', unit: '' })
  // R5a: a transport leg: a tonne-km dataset carrying one of the recipe's parts a distance.
  const [leg, setLeg] = useState({ itemId: '', carries: '', km: '' })
  const trucks = library.filter((l: any) => /^(t\*?-?km|tkm|tonne[-*]?km)$/i.test(String(l.unit ?? '')))
  const parts = [...new Map(ops.flatMap((o: any) => o.inputs).filter((i: any) => i.kind === 'component' && !i.leg).map((i: any) => [i.itemId, i])).values()] as any[]
  const [qty, setQty] = useState<Record<string, string>>({})
  const byInput = new Map((result?.inputs ?? []).map((i: any) => [i.inputId, i]))
  // R2: the step's time at its place (one per step), per one made; and what the place gives it along that time.
  const timeIn = op.inputs.find((i: any) => i.kind === 'time')
  const timeNow: any = timeIn ? byInput.get(timeIn.id) : null
  const [time, setTime] = useState({ quantity: timeNow?.quantity ?? '', unit: timeIn?.unit ?? 'min' })
  const fromPlace = (result?.inputs ?? []).filter((i: any) => i.fromPlace || i.kind === 'rate' || String(i.inputId).endsWith('@time'))
  return (
    <div data-testid="operation-editor">
      <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>{op.seq} {op.name}</h3>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <Field label="Step" value={seq} onChange={setSeq} width={60} />
        <Field label="Name" value={name} onChange={setName} width={170} />
        <Button size="small" busy={busy} disabled={name === op.name && seq === String(op.seq)} onClick={() => edit('updateOperation', { operationId: op.id, patch: { name, seq: Number(seq) } })}>Change</Button>
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap', marginTop: 10 }} data-testid="step-place">
        <label className="ds-field"><span className="ds-field-label">At (a place on the map)</span>
          <select className="ds-input" style={{ width: 200 }} value={op.workCentre ?? ''} onChange={(e) => edit('updateOperation', { operationId: op.id, patch: { workCentre: e.target.value } })}>
            <option value="">no place on the map</option>
            {op.workCentre && !places.some((x) => x.name === op.workCentre) ? <option value={op.workCentre}>{op.workCentre}</option> : null}
            {places.map((x) => <option key={x.id} value={x.name}>{placeWords(x)}</option>)}
          </select></label>
      </div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end', flexWrap: 'wrap', marginTop: 8 }} data-testid="step-time">
        <Field label="Time at this step" value={time.quantity} onChange={(v) => setTime({ ...time, quantity: v })} width={80} placeholder="not known" />
        <select className="ds-input" style={{ width: 70 }} value={time.unit} onChange={(e) => setTime({ ...time, unit: e.target.value })} aria-label="Unit of time">
          {['min', 'h', 's'].map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
        <span style={{ fontSize: 12, alignSelf: 'center' }}>per {productName}</span>
        <Button size="small" busy={busy} disabled={time.quantity === (timeNow?.quantity ?? '') && time.unit === (timeIn?.unit ?? 'min')} onClick={() => edit('setStepTime', { operationId: op.id, quantity: time.quantity, unit: time.unit, perOne: true })}>Set</Button>
      </div>
      {fromPlace.length > 0 && (
        <div style={{ marginTop: 8 }} data-testid="from-place">
          <p style={{ fontSize: 12, color: 'var(--ds-text-2)', margin: '0 0 2px' }}>What {result?.place?.name ?? 'its place'} gives it (set on the plant map)</p>
          {fromPlace.map((i: any) => (
            <div key={i.inputId} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13, borderTop: '1px solid var(--ds-border-subtle)', padding: '4px 0' }}>
              <span>{i.label}{i.quantity != null ? ` (${Number(i.quantity).toLocaleString('en-US', { maximumFractionDigits: 6 })} ${i.unit})` : ''}{i.notCounted?.length ? <span style={{ display: 'block', fontSize: 12, color: 'var(--ds-rust, #a0522d)' }}>{i.notCounted.join('; ')}</span> : null}</span>
              <span><Num v={i.cost} unit="$" dp={4} trace={i.trace} />{i.kind === 'rate' ? '' : <>, <Num v={i.kg} dp={3} trace={i.trace} /> kg</>}</span>
            </div>
          ))}
        </div>
      )}
      <p style={{ fontSize: 12, color: 'var(--ds-text-2)', margin: '10px 0 4px' }}>Uses ({result ? <><Num v={result.cost} unit="$" dp={4} />, <Num v={result.kg} unit="kg CO2e" dp={3} /></> : 'not evaluated'})</p>
      {op.inputs.filter((i: any) => i.kind !== 'time').map((i: any) => {
        const r: any = byInput.get(i.id)
        return (
          <div key={i.id} style={{ borderTop: '1px solid var(--ds-border-subtle)', padding: '6px 0', fontSize: 13 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <span>{i.label}</span>
              <span><Num v={r?.kg} dp={3} trace={r?.trace} /> kg</span>
            </div>
            {/* LANG-6: each quantity per one product, in its own unit; the record's per-batch figure is in its source. */}
            <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end', flexWrap: 'wrap', marginTop: 4 }}>
              {i.leg ? (
                <span style={{ fontSize: 12, alignSelf: 'center' }} data-testid="leg-line">
                  {r?.quantity != null ? `${Number(r.quantity).toLocaleString('en-US', { maximumFractionDigits: 8 })} t*km per ${productName}` : 'tonne-km not worked out yet'}: carries {parts.find((x: any) => x.itemId === i.leg.carries)?.label ?? i.leg.carries} {Number(i.leg.distanceKm).toLocaleString('en-US')} km
                </span>
              ) : (
                <>
                  <Field value={qty[i.id] ?? (r?.quantity ?? '')} onChange={(v) => setQty({ ...qty, [i.id]: v })} width={80} placeholder="not known" />
                  <span style={{ fontSize: 12, alignSelf: 'center' }}>{i.unit} per {productName}</span>
                  <Button size="small" busy={busy} disabled={qty[i.id] == null || qty[i.id] === (r?.quantity ?? '')} onClick={() => edit('setQuantity', { inputId: i.id, quantity: qty[i.id], perOne: true })}>Set</Button>
                </>
              )}
              <select className="ds-input" style={{ width: 110 }} value="" onChange={(e) => e.target.value && edit('moveInput', { inputId: i.id, operationId: e.target.value })}>
                <option value="">Move to...</option>
                {ops.filter((o) => o.id !== op.id).map((o) => <option key={o.id} value={o.id}>{o.seq} {o.name}</option>)}
              </select>
              <Button size="small" variant="danger-quiet" busy={busy} onClick={() => edit('removeInput', { inputId: i.id })}>Remove</Button>
            </div>
            {r?.notCounted?.length ? <p style={{ fontSize: 12, color: 'var(--ds-rust, #a0522d)', margin: '2px 0 0' }}>{r.notCounted.join('; ')}</p> : null}
          </div>
        )
      })}
      <h4 style={{ margin: '12px 0 6px', fontSize: 13 }}>Add from the Library</h4>
      <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <select className="ds-input" aria-label="Library item" style={{ width: 170 }} value={add.itemId} onChange={(e) => { const it = library.find((l) => l.id === e.target.value); setAdd({ ...add, itemId: e.target.value, unit: it?.unit ?? add.unit }) }}>
          <option value="">Choose an item</option>
          {library.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <Field label="How much" value={add.quantity} onChange={(v) => setAdd({ ...add, quantity: v })} width={70} placeholder="qty" />
        <Field label="Unit" value={add.unit} onChange={(v) => setAdd({ ...add, unit: v })} width={60} placeholder="unit" />
        <Button size="small" busy={busy} disabled={!add.itemId || !add.unit} onClick={() => { edit('addFromLibrary', { itemId: add.itemId, operationId: op.id, quantity: add.quantity, unit: add.unit }); setAdd({ itemId: '', quantity: '', unit: '' }) }}>Add</Button>
      </div>
      <h4 style={{ margin: '12px 0 6px', fontSize: 13 }}>Add a transport leg</h4>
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
          onClick={() => { edit('addLeg', { itemId: leg.itemId, operationId: op.id, carries: leg.carries, distanceKm: leg.km.trim() }); setLeg({ itemId: '', carries: '', km: '' }) }}>Add leg</Button>
      </div>
      <p style={{ fontSize: 12, color: 'var(--ds-text-2)', margin: '4px 0 0' }}>Its tonne-km are worked from the part's kg per {productName} times the km, never typed.</p>
      <div style={{ marginTop: 16 }}>
        <Button size="small" variant="danger-quiet" busy={busy} onClick={() => edit('removeOperation', { operationId: op.id })}>Remove this operation</Button>
      </div>
    </div>
  )
}

function Drivers({ shown, per, busy, edit }: { shown: any; per: string; busy: boolean; edit: (a: string, x: Record<string, unknown>) => void }) {
  const [qty, setQty] = useState<Record<string, string>>({})
  const rows = shown.operations.flatMap((o: any) => o.inputs.map((i: any) => ({ op: stepName(o), ...i })))
  return (
    <Panel>
    <Table
      head={['Operation', 'Input', `Quantity per ${per}`, '', 'Cost', 'kg CO2e', 'Price from', 'Factor from']}
      rows={rows.map((i: any) => [
        i.op, i.label,
        <span key="q" style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}><Field value={qty[i.inputId] ?? (i.quantity ?? '')} onChange={(v) => setQty({ ...qty, [i.inputId]: v })} width={80} placeholder="not known" /> {i.unit}</span>,
        <Button key="s" size="small" busy={busy} disabled={qty[i.inputId] == null || qty[i.inputId] === (i.quantity ?? '')} onClick={() => edit('setQuantity', { inputId: i.inputId, quantity: qty[i.inputId], perOne: true })}>Set</Button>,
        <Num key="c" v={i.cost} unit="$" dp={cents(i.cost)} trace={i.trace} />,
        // A made part whose own inputs are not counted shows that, never a 0 (TR-2).
        i.made && uncountedIn(i.made) && Number(i.kg ?? 0) === 0 ? <span key="k" style={{ color: 'var(--ds-text-2)' }}>not counted ({uncountedIn(i.made)} input{uncountedIn(i.made) === 1 ? '' : 's'})</span> : <Num key="k" v={i.kg} dp={4} trace={i.trace} />,
        i.price?.source ? <SourceLink key="p" s={i.price.source} /> : <span key="p" style={{ color: 'var(--ds-text-3)' }}>{i.notCounted?.join('; ') || 'none'}</span>, i.factor ? <span key="f"><SourceLink s={i.factor.source} /> ({i.factor.rule})</span> : <span key="f" style={{ color: 'var(--ds-text-3)' }}>none</span>,
      ])}
      empty="No inputs yet: add operations and what they use on As made."
    />
    </Panel>
  )
}

function Hotspots({ h }: { h: any }) {
  const [by, setBy] = useState<'bySteps' | 'byItems' | 'byCentres'>('byItems')
  return (
    <div className="ds-card ds-sec" style={{ marginBottom: 18 }} data-testid="hotspots">
      <div className="ds-sec-head" style={{ flexWrap: 'wrap' }}>
        <strong className="ds-sec-title">{h.question}</strong>
        <Segmented<'bySteps' | 'byItems' | 'byCentres'> label="Hotspots by" value={by} onChange={setBy} options={[{ value: 'byItems', label: 'Items' }, { value: 'bySteps', label: 'Steps' }, { value: 'byCentres', label: 'Lines' }]} />
      </div>
      <div className="ds-sec-body ds-sec-body--flush">
      <Table head={['', 'kg CO2e', '% of carbon', 'Cost $', '% of cost']} rows={h[by].slice(0, 15).map((r: any) => [r.name, <Num key="k" v={r.kg} dp={4} />, r.kgShare ?? '', <Num key="c" v={r.cost} dp={4} />, r.costShare ?? ''])} />
      {h[by].length > 15 && <p style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>{h[by].length - 15} more, each smaller.</p>}
      <p style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>{h.note}</p>
      </div>
    </div>
  )
}

function Results({ r, notCounted }: { r: any; notCounted: any[] }) {
  return (
    <div style={{ display: 'grid', gap: 20 }}>
      <Panel><Table head={['Operation', 'Cost $', 'kg CO2e']} rows={r.operations.map((o: any) => [stepName(o), <Num key="c" v={o.cost} dp={4} />, <Num key="k" v={o.kg} dp={4} />])} /></Panel>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
        <Panel><Table head={['Factor rule', 'kg CO2e']} rows={[...(r.kgFromSiteRecords ? [["the site's own records (its energy bills)", r.kgFromSiteRecords]] : []), ...Object.entries(r.kgByRule).map(([k, v]) => [RULE_WORDS[k] ?? k, v])].map(([k, v]) => [k, <Num key="k" v={v as string} dp={4} />])} /></Panel>
        <Panel><Table head={['Cost category', '$']} rows={Object.entries(r.costByCategory).map(([k, v]) => [CATEGORY_WORDS[k] ?? k, <Num key="c" v={v as string} dp={4} />])} /></Panel>
      </div>
      <Impacts r={r} />
      <Panel><Table head={['Not counted', 'In', 'Mass kg', 'Why']} rows={notCounted.map((i: any) => [i.label, i.under ?? 'the product', i.massKg ?? '', i.why])} empty="Everything in the recipe is counted." /></Panel>

    </div>
  )
}

/** A cost category in words (R2: 'rate' is money a place charges along a step's time: a machine or labour rate). */
const CATEGORY_WORDS: Record<string, string> = {
  material: 'materials', part: 'bought parts', consumable: 'consumables', packaging: 'packaging', energy: 'energy', labour: 'labour',
  charge: 'charges', rate: 'rates at the steps\' places (machine, labour)', made: 'made parts',
  overhead: 'overhead spend shared to it (Plant map, Pools)',
}

/**
 * Fault 10 (doc 14, R2): what the figures hold, said plainly, never "everything counted" for a product that holds only its
 * share of the site's energy. Read off the answer: the cost categories it carries and whether the share is in it.
 */
function coverageWords(r: any): string {
  const steps = r.operations.filter((o: any) => o.operationId !== 'site-share')
  const shareOp = r.operations.find((o: any) => o.operationId === 'site-share')
  const share = !!shareOp
  // The share is counted as energy: energy is named only for what the steps themselves take.
  // R5a: the share's overhead spend is its own category, and only the share brings it.
  const own = (k: string, v: unknown) => (k === 'overhead' ? 0 : k === 'energy' && shareOp ? Number(v) - (Number(shareOp.cost) - Number(r.costByCategory?.overhead ?? 0)) : Number(v))
  const words = Object.entries(r.costByCategory ?? {}).filter(([k, v]) => Math.abs(own(k, v)) > 1e-9).map(([k]) => CATEGORY_WORDS[k] ?? k)
  if (!steps.length && share) return 'holds only its share of the site\'s bills: no steps or parts in it yet'
  if (!steps.length) return 'nothing in it yet: add its steps and parts on As made'
  return `holds ${[...words, ...(share ? ['its share of the site\'s bills'] : [])].join(', ') || 'no priced input yet'}; no input left out`
}

/** Fault 15 and EXP-4 in words: a proxy is a stand-in material, never spend (D2). */
const RULE_WORDS: Record<string, string> = { supplier: 'primary (supplier)', industry: 'industry average', global: 'global average', proxy: 'stand-in' }

/**
 * R1: every impact category per one of the product, beside carbon: a screening LCA (USLCI, TRACI 2.1), not a verified
 * one. An input whose factor gives carbon alone is named, and the other totals leave it out; so is the site's share of
 * its bills (carbon at the grid and fuel factors) until the plant model carries it (R2).
 */
function Impacts({ r }: { r: any }) {
  if (!r.impacts) return null
  const carbonOnly: string[] = [...(r.carbonOnly ?? []), ...(r.kgFromSiteRecords ? ["the site's share of its own bills"] : [])]
  return (
    <Panel>
      <strong style={{ fontSize: 13 }}>Every impact category</strong>
      <p style={{ fontSize: 12, color: 'var(--ds-text-2)', margin: '4px 0 8px' }}>A screening LCA, not a verified one: sound for comparing products and finding hot spots, not for an EPD. Carbon at {CARBON_METHOD}; the others TRACI 2.1, from USLCI and suppliers&apos; EPDs. The three toxicity categories are indicative.</p>
      <Table
        head={['Category', 'Per one', 'Unit']}
        rows={[
          ['Climate change', <Num key="k" v={r.kg} dp={4} />, 'kg CO2e'],
          ...IMPACTS.map((i) => [`${i.label}${i.indicative ? ' (indicative)' : ''}`, <span key={i.code}>{sci(r.impacts[i.code])}</span>, i.unit]),
        ]}
      />
      {carbonOnly.length ? <p style={{ fontSize: 12, margin: '8px 0 0' }}>Counted for carbon only, left out of the other categories: {carbonOnly.join('; ')}.</p> : null}
    </Panel>
  )
}
/** A category total to four significant digits (a toxicity total can be 1e-9). */
const sci = (v: string | undefined) => { const n = Number(v ?? 0); return n === 0 ? '0' : Math.abs(n) >= 0.001 && Math.abs(n) < 1e6 ? String(Number(n.toPrecision(4))) : n.toExponential(3) }

/** LANG-7: what one product is made of (components only; time and energy are on Drivers) and the BOM it comes from. */
function Recipe({ ex, name, notes }: { ex: any; name: string; notes: string[] }) {
  if (!ex) return <p>The recipe cannot be exploded for this date.</p>
  // MOD-1: what the build did with SAP's records, flagged BOMs first (every line counted: check them in SAP).
  const flagged = notes.filter((n) => / is flagged: /.test(n)), rest = notes.filter((n) => !/ is flagged: /.test(n))
  const b = ex.bom
  const facts: Array<[string, string]> = b ? [
    ['BOM', b.version], ...(b.validFrom ? [['Valid from', new Date(`${b.validFrom}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })] as [string, string]] : []),
    ['Base quantity', `${Number(b.baseQuantity).toLocaleString('en-US')} ${b.unit && b.unit !== 'piece' ? b.unit : ''} (the BOM's quantities are for this ${b.unit && b.unit !== 'piece' ? 'much' : 'many'})`.replace('  ', ' ')], ...(b.plant ? [['Plant', b.plant] as [string, string]] : []),
    ['Levels', `${b.levels} (${b.levels === 1 ? 'no made parts inside' : `${b.levels - 1} level${b.levels === 2 ? '' : 's'} of made parts inside`})`],
  ] : []
  return (
    <>
      {facts.length > 0 && <Table head={['', '']} rows={facts.map(([k, v]) => [k, v])} />}
      <p style={{ fontSize: 14 }}>One {b?.unit && b.unit !== 'piece' ? `${b.unit} of ` : ''}{name}: <strong>{Number(ex.pieces).toLocaleString('en-US', { maximumFractionDigits: 3 })}</strong> pieces in <strong>{Number(ex.purchases).toLocaleString('en-US', { maximumFractionDigits: 3 })}</strong> purchases{ex.byQuantity ? `, and ${ex.byQuantity} component${ex.byQuantity === 1 ? '' : 's'} by weight, length or volume` : ''}.</p>
      <Table head={['Component', 'Code', 'Quantity', 'Unit', 'Pieces per purchase']} rows={ex.rows.map((r: any) => [r.name, r.code ?? '', Number(r.quantity).toLocaleString('en-US', { maximumFractionDigits: 6 }), r.unit, r.byQuantity ? '' : r.piecesPerPurchase ?? 'not known'])} />
      {notes.length > 0 && (
        <div style={{ marginTop: 16 }} data-testid="sap-notes">
          <strong style={{ fontSize: 14 }}>What the SAP records said</strong>
          <ul style={{ fontSize: 13, margin: '6px 0 0' }}>{[...flagged, ...rest].map((n) => <li key={n} style={/ is flagged: /.test(n) ? { color: 'var(--ds-rust, #a0522d)' } : undefined}>{n}</li>)}</ul>
        </div>
      )}
    </>
  )
}

/**
 * The product's open questions as questions with an answer (LANG-2), never ids: which operation uses an input the
 * record placed nowhere (moving it there answers it; keeping it where it is too), and how much of an input goes in.
 */
function Questions({ data, shown, busy, edit, reload, setError }: { data: any; shown: any; busy: boolean; edit: (a: string, x: Record<string, unknown>) => void; reload: () => void; setError: (e: string | null) => void }) {
  const [pick, setPick] = useState<Record<string, string>>({})
  const inputs = new Map<string, { i: any; recipeId: string; op: any }>()
  const walk = (res: any) => { for (const o of res.operations) for (const i of o.inputs) { inputs.set(i.inputId, { i, recipeId: res.recipeId, op: o }); if (i.made) walk(i.made) } }
  walk(shown)
  const asked = [...new Set<string>(shown.questions)]
  if (!asked.length) return null
  const rows = asked.map((q) => {
    const at = q.indexOf(':'), kind = q.slice(0, at), ref = q.slice(at + 1)
    const x = inputs.get(ref)
    const item = data.model.items[ref]
    if (kind === 'allocate' && x) {
      const ops = data.model.recipes[x.recipeId]?.operations ?? []
      return [
        `Which operation uses ${x.i.label}? The record names none, so it is counted at ${x.op.seq} ${x.op.name} for now.`,
        <span key="a" style={{ display: 'inline-flex', gap: 6 }}>
          <select className="ds-input" aria-label={`Operation for ${x.i.label}`} value={pick[ref] ?? x.op.operationId} onChange={(e) => setPick({ ...pick, [ref]: e.target.value })}>
            {ops.map((o: any) => <option key={o.id} value={o.id}>{o.seq} {o.name}</option>)}
          </select>
          <Button size="small" busy={busy} onClick={() => edit('moveInput', { inputId: ref, operationId: pick[ref] ?? x.op.operationId })}>Answer</Button>
        </span>,
      ]
    }
    if (kind === 'quantity' && x) return [`How much ${x.i.label} goes into one ${data.product.name}?`, <QuantityAnswer key="q" unit={x.i.unit} busy={busy} onSet={(v) => edit('setQuantity', { inputId: ref, quantity: v, perOne: true })} />]
    if (kind === 'pack' && item) return [`How many pieces come in one pack of ${item.name}?`, 'answer it on Records, on the parts list that names the pack']
    if (kind === 'weight' && item) return [`What does one ${item.name} weigh?`, 'add its weight in the Library, or drop its spec sheet on Records']
    if (kind === 'density' && item) return [`What does one litre of ${item.name} weigh? Without it, its litres and kilograms cannot be converted.`, <DensityAnswer key="d" itemId={ref} name={item.name} onDone={reload} setError={setError} />]
    return [`A question about ${x?.i.label ?? item?.name ?? 'an input'}`, '']
  })
  return (
    <div style={{ marginBottom: 24 }} data-testid="questions">
      <strong style={{ fontSize: 14 }}>{asked.length} question{asked.length === 1 ? '' : 's'} for you</strong>
      <Table head={['Question', 'Answer']} rows={rows} />
      <p style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>An answer goes in the draft, shown before and after; Save keeps it.</p>
    </div>
  )
}

/** A density with where it comes from (MOD-2), saved at once through the Library: one value, never a range. */
function DensityAnswer({ itemId, name, onDone, setError }: { itemId: string; name: string; onDone: () => void; setError: (e: string | null) => void }) {
  const [v, setV] = useState({ value: '', unit: 'kg/L', source: '' })
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try { await ws.post('/library/density', { itemId, ...v }); setError(null); onDone() } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
      <Field value={v.value} onChange={(x) => setV({ ...v, value: x })} width={70} placeholder="1.28" />
      <select className="ds-input" aria-label={`Density unit for ${name}`} value={v.unit} onChange={(e) => setV({ ...v, unit: e.target.value })}><option value="kg/L">kg/L</option><option value="lb/gal">lb/gal</option></select>
      <Field value={v.source} onChange={(x) => setV({ ...v, source: x })} width={200} placeholder="from (SDS, datasheet, formula sheet)" />
      <Button size="small" busy={busy} disabled={!v.value.trim() || !v.source.trim()} onClick={save}>Save the density</Button>
    </span>
  )
}

function QuantityAnswer({ unit, busy, onSet }: { unit: string; busy: boolean; onSet: (v: string) => void }) {
  const [v, setV] = useState('')
  return <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><Field value={v} onChange={setV} width={80} placeholder="quantity" /> {unit} <Button size="small" busy={busy} disabled={!v.trim()} onClick={() => onSet(v.trim())}>Answer</Button></span>
}

/**
 * CHK-1 in the header: the product's verdict. Each figure's verdict in a word (G3-3), the mass check in plain words (red
 * when it fails and no number is shown), every warning in full (units that do not convert, what the cost and carbon
 * cover, no steps recorded, the tie to the company's own cost), what an open draft would make of the mass check, and
 * the checks that pass (G3-4).
 */
function Gate({ check, draftCheck }: { check: any; draftCheck: any }) {
  const massFails = check.mass.status === 'fails'
  const others: string[] = check.warnings.filter((w: string) => w !== check.mass.said)
  const passed: string[] = check.findings.filter((f: any) => f.verdict === 'passes' && f.check !== 'mass').map((f: any) => f.said)
  return (
    <div style={{ margin: '8px 0 0', fontSize: 13 }} data-testid="mass-check">
      {check.figures && <p data-testid="figure-verdicts" style={{ margin: '0 0 4px' }}>Cost {check.figures.cost.verdict}; carbon {check.figures.carbon.verdict}.</p>}
      <p role={massFails ? 'alert' : undefined} style={{ margin: 0, color: massFails ? 'var(--ds-danger, #b42318)' : undefined }}>{check.mass.said}</p>
      {others.map((w) => <p key={w} style={{ margin: '4px 0 0', color: 'var(--ds-text-2)' }}>{w}</p>)}
      {draftCheck && draftCheck.mass.said !== check.mass.said && <p style={{ margin: '4px 0 0', color: 'var(--ds-text-2)' }}>With the draft: {draftCheck.mass.said}</p>}
      {passed.length ? <p data-testid="checks-passed" style={{ margin: '4px 0 0', color: 'var(--ds-text-2)' }}>Passes: {passed.join(' ')}</p> : null}
    </div>
  )
}

