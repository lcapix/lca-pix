'use client'

// A product (stage D): "What does one X cost and emit, and why?" The answer first, then the model: As made (the steps
// bottom up; click one and its panel shows what it uses, each with its working, all changeable), Inventory (every input
// by step, as the education V1 had it), Results, Recipe (pieces and purchases), History (every saved version). Edits
// collect in a draft shown before and after; nothing saves until Save; Enter never saves.

import { useParams } from 'next/navigation'
import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { Button, Segmented, Tabs } from '@/components/lcapix/ds'
import { AsMadeDrawing } from '@/components/lcapix/workspace/as-made-drawing'
import { AddList } from '@/components/lcapix/workspace/part-lists'
import { ProductStepPanel } from '@/components/lcapix/workspace/product-step-panel'
import { ProductInventory } from '@/components/lcapix/workspace/product-inventory'
import { ProductQuality } from '@/components/lcapix/workspace/product-quality'
import { AfterUse, Parameters, Scenarios, useModelling, type Modelling } from '@/components/lcapix/workspace/product-modelling'
import { stepEntries } from '@/lib/workspace/step-tree'
import { heldOf, isHeldTotal, type Held } from '@/lib/workspace/held'
import { known, moreRows, withoutAFigure } from '@/lib/workspace/known'
import { Field, Num, Pad, Panel, Problem, Question, Table, Why, useWs, ws } from '@/components/lcapix/workspace/ws'
import { EstimateWords, WeightAndGaps } from '@/components/lcapix/workspace/weight-map'
import { MethodResults } from '@/components/lcapix/workspace/method-results'
import { oneUnit, stepName } from '@/lib/ui/format'
import { CARBON_METHOD, IMPACTS } from '@/lib/model/impacts'

type Tab = 'made' | 'weight' | 'inventory' | 'results' | 'recipe' | 'scenarios' | 'history'

export default function ProductPage() {
  const { id } = useParams<{ id: string }>()
  const { data, setData, error, setError, reload } = useWs<any>(`/products/${id}`)
  const modelling = useModelling(id, data?.product?.revision ?? (data ? 0 : undefined), reload)
  const [tab, setTab] = useState<Tab>('made')
  const { clear } = modelling
  useEffect(clear, [tab, clear])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  // The open step, shared by As made and Inventory (a step name in Inventory opens its panel on As made).
  const [selected, setSelected] = useState<string | null>(null)
  // Every change says which revision it was made from; one made from an older revision is refused (another tab saved first).
  // What the last Save or Discard did, said in a status line (doc 17 P4: Save answers "Saved"); any other change clears it.
  const [said, setSaid] = useState<string | null>(null)
  const act = async (path: string, body: Record<string, unknown>): Promise<any> => {
    setBusy(true); setSaid(null)
    try { const out = await ws.post(`/products/${id}${path}`, { ...body, rev: data?.product?.revision }); setData(out); setError(null); return out } catch (e: any) { setError(e.message); return null } finally { setBusy(false) }
  }
  const edit = (action: string, args: Record<string, unknown>) => act('/edit', { action, args })
  // A part's own list joined to it: a version of its own, and of every other product that makes the part.
  const join = async (path: string, body: Record<string, unknown>) => {
    const out = await act(path, body), v = out?.versions?.[out.versions.length - 1]
    if (out) setSaid(`Saved${v ? ` as version ${v.version}` : ''}${out.alsoSaved?.length ? `, with a new version of ${out.alsoSaved.join(', ')}` : ''}.`)
    return out
  }
  // The browser tab names the product (UI-2).
  useEffect(() => { if (data?.product?.name) document.title = `${data.product.name} · LCAPIX` }, [data?.product?.name])
  // ?step=<operation id> opens that step's panel (the plant map's "Steps done here" links to it).
  const ready = !!data
  useEffect(() => {
    if (!ready) return
    const at = new URLSearchParams(window.location.search), want = at.get('step')
    if (at.get('tab') === 'weight') setTab('weight')
    const hit = want ? stepEntries(data.answer.draft ?? data.answer.saved).find((e) => e.op.operationId === want) : null
    if (hit) { setTab('made'); setSelected(hit.key) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready])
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
  // Under 95% of the weight counted there is no carbon total (her yes of 2026-12-30): the share stands where it would.
  const heldHere = heldOf(draft ? data.draftCheck : data.check)
  const notReady = heldCarbon && data.check?.ready && !data.check.ready.ready ? data.check.ready : null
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
              : <span className="ds-stat"><Num v={saved.cost} unit="$" dp={cents(saved.cost)} big /> <span className="ds-stat-label" title={data.check?.covers?.cost ?? undefined}>per {per}{data.check?.covers?.cost ? `; ${data.check.covers.cost.split(',')[0]}` : ''}</span></span>}
          {/* Never a silent zero (TR-2): no carbon counted with inputs left out reads "not counted", not 0.000. */}
          {bothHeld ? null : notReady
            ? <span className="ds-stat" data-testid="no-number-carbon"><span className="ds-big-word">Not ready</span> <span className="ds-stat-label">for carbon: {notReady.short.replace(/^not ready: /, '')}</span> <button type="button" className="ds-link" onClick={() => setTab('weight')}>Fill the gaps</button></span>
            : heldCarbon
            ? <span className="ds-stat" data-testid="no-number-carbon"><span className="ds-big-word">No number</span> <span className="ds-stat-label">for carbon: {heldCarbon.said}</span> {/factor/.test(heldCarbon.said) && <Link className="ds-link" href="/w/library">Match its parts on the Library</Link>}</span>
            : data.notCounted.length && Number(saved.kg) === 0
            ? <span className="ds-stat"><span className="ds-big-word">Not counted</span> <span className="ds-stat-label">kg CO2e: {data.notCounted.length} input{data.notCounted.length === 1 ? '' : 's'} with no factor</span></span>
            : <span className="ds-stat"><Num v={saved.kg} unit="kg CO2e" dp={3} big /><span className="ds-stat-label"> per {per}{data.check?.covers?.carbon ? `; ${data.check.covers.carbon}` : data.notCounted.length ? ', counted so far' : ''}</span><EstimateWords e={data.estimates} /></span>}
          <span className="ds-stat ds-stat-side">{data.notCounted.length ? `${withoutAFigure(data.notCounted.length)} (Results says why)` : coverageWords(shown)}{shown.questions.length ? `; ${new Set(shown.questions).size} question${new Set(shown.questions).size === 1 ? '' : 's'} for you (Results)` : ''}; {data.product.code ? `${data.product.code}, ` : ''}v{data.versions.length}{(data.product.notes ?? []).some((n: string) => / is flagged: /.test(n)) ? '; its SAP BOM is flagged (Recipe says why)' : ''}</span>
        </div>
        {data.check && <Gate check={data.check} draftCheck={data.draftCheck} />}
        <Why id="how-sure-why" label="How sure?"><p className="ds-howsure" data-testid="how-sure" style={{ margin: 0 }}>
          <strong>How sure: </strong>
          {data.howSure.sharesSaid}
          {data.howSure.notCounted.count ? `; ${data.howSure.notCounted.count} input${data.howSure.notCounted.count === 1 ? '' : 's'} not counted${Number(data.howSure.notCounted.massKg) > 0 ? ` (${data.howSure.notCounted.massKg} kg)` : ''}` : ''}.
          {data.howSure.improveFirst && <> <strong>Improve first:</strong> {data.howSure.improveFirst.input}{data.howSure.improveFirst.under ? ` (in ${data.howSure.improveFirst.under})` : ''}: {data.howSure.improveFirst.why}.</>}
        </p><ProductQuality q={data.quality} busy={busy} act={act} /></Why>
      </Question>
      <Pad>
        <Problem error={error} onClose={() => setError(null)} />
        {said && !draft && <div role="status" className="ds-callout ds-callout--success" style={{ marginBottom: 12 }} data-testid="saved-note">{said}</div>}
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
            <Button variant="primary" busy={busy} onClick={async () => { const out = await act('/save', { note }); if (out) { setNote(''); const v = out.versions?.[out.versions.length - 1]; setSaid(`Saved${v ? ` as version ${v.version}` : ''}.`) } }}>{replacesToday ? `Save (replaces today's v${last.version})` : `Save version ${(last?.version ?? 0) + 1}`}</Button>
            <Button busy={busy} onClick={async () => { if (await act('/discard', {})) setSaid('Draft discarded; the saved version stands.') }}>Discard</Button>
          </div>
        )}
        <Tabs<Tab> label="Product views" selected={tab} onSelect={setTab} tabs={[
          { id: 'made', label: 'As made' }, { id: 'weight', label: 'Weight' }, { id: 'inventory', label: 'Inventory' }, { id: 'results', label: 'Results' }, { id: 'recipe', label: 'Recipe' }, { id: 'scenarios', label: 'Scenarios' }, { id: 'history', label: 'History', badge: data.versions.length },
        ]} />
        <div style={{ marginTop: 16 }}>
          {tab === 'made' && <AsMade data={data} shown={shown} busy={busy} edit={edit} act={act} join={join} selected={selected} setSelected={setSelected} modelling={modelling} />}
          {tab === 'weight' && <WeightAndGaps id={id} name={data.product.name} revision={data.product.revision ?? 0} onSaved={reload} />}
          {tab === 'inventory' && <><ProductInventory result={shown} lines={new Map(operationsOf(data.model, data.recipeId).flatMap((o) => o.inputs).map((i: any) => [i.id, i]))} per={data.product.name} busy={busy} edit={edit} held={heldHere} onOpenStep={(key) => { setSelected(key); setTab('made') }} /><Parameters m={modelling} draft={!!draft} /></>}
          {tab === 'results' && <><Questions data={data} shown={shown} busy={busy} edit={edit} reload={reload} setError={setError} /><Hotspots h={data.hotspots} held={heldHere} /><Results r={shown} held={heldHere} notCounted={data.notCounted} id={id} unsaved={!!draft} /><AfterUse m={modelling} per={data.product.name} /></>}
          {tab === 'scenarios' && <Scenarios m={modelling} library={data.library ?? []} per={data.product.name} draft={!!draft} />}
          {tab === 'recipe' && <Recipe ex={data.explosion} name={data.product.name} notes={data.product.notes ?? []} />}
          {tab === 'history' && <Panel><Table head={['Version', 'Saved', `Cost per ${per}`, `kg CO2e per ${per}`, 'What changed']} rows={[...data.versions].reverse().map((v: any, i: number) => {
            // The version in force shows today's figure, as the header does (the plant's places, pools and bills as they
            // stand now); the figure kept when it was saved shows under it when the two differ (doc 17 P1).
            const now = i === 0 ? { cost: known('cost', saved) && !heldCost ? saved.cost : null, kg: known('kg', saved) && !heldCarbon ? saved.kg : null } : null
            const fig = (k: 'cost' | 'kg', unit?: string, dp?: number) => {
              const v0 = now ? now[k] : v[k]
              if (v0 == null) return <span key={k} data-testid={k === 'cost' ? 'version-no-cost' : 'version-no-carbon'}>no number</span>
              const then = now && v[k] != null && Number(v[k]).toFixed(dp ?? 3) !== Number(now[k]).toFixed(dp ?? 3) ? v[k] : null
              return <span key={k}><Num v={v0} unit={unit} dp={dp ?? 3} />{then != null ? <span style={{ display: 'block', fontSize: 11, color: 'var(--ds-text-2)' }}>at save <Num v={then} unit={unit} dp={dp ?? 3} /></span> : null}</span>
            }
            return [
            `v${v.version}`, when(v.savedAt),
            // A figure the version cannot show (saved again later that day, or held back by its checks) is "no number", never 0.
            fig('cost', '$', 4),
            fig('kg'),
            v.said ? <span key="n">{v.note}<br /><span style={{ color: 'var(--ds-text-2)' }}>{v.said}</span></span> : v.note,
          ]})} /></Panel>}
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

function AsMade({ data, shown, busy, edit, act, join, selected, setSelected, modelling }: { modelling: Modelling; data: any; shown: any; busy: boolean; edit: (a: string, x: Record<string, unknown>) => void; act: (path: string, body: Record<string, unknown>) => void; join: (path: string, body: Record<string, unknown>) => Promise<any>; selected: string | null; setSelected: (id: string | null) => void }) {
  const [newOp, setNewOp] = useState({ name: '', seq: '', group: '' })
  const [grouping, setGrouping] = useState<{ ids: string[]; name: string }>({ ids: [], name: '' })
  const ops = operationsOf(data.model, data.recipeId)
  const opId = selected?.split('/').pop() ?? null
  const op = ops.find((o) => o.id === opId) ?? null
  // Fault 11: the share card opens what the share is and where its bills are checked.
  const shareOp = opId === 'site-share' ? shown.operations.find((o: any) => o.operationId === 'site-share') ?? null : null
  const [madeAt, setMadeAt] = useState<string>(data.madeAt?.id ?? '')
  const nextSeq = (Math.max(0, ...ops.map((o) => o.seq)) + 10).toString()
  const held = heldOf(data.answer.draft ? data.draftCheck : data.check)
  const canvasKey = useMemo(() => JSON.stringify(data.canvas.flat.map((n: any) => n.id)), [data.canvas])
  return (
    <div className="as-made-cols">
      <div className="ds-canvas-frame" style={{ position: 'relative', height: 560 }}>
        {/* F9: bottom up, as made (the first step at the bottom, the product at the top, the site's share beside it). */}
        <AsMadeDrawing key={canvasKey} name={data.product.name} result={shown} items={data.model.items} selected={selected} onSelect={setSelected} held={held} />
      </div>
      <aside className={op && !shareOp ? 'ds-card' : 'ds-card ds-card-pad'} style={{ alignSelf: 'start', overflow: 'hidden' }}>
        {shareOp ? (
          <SharePanel op={shareOp} onClose={() => setSelected(null)} />
        ) : op ? (
          <ProductStepPanel key={`${op.id}:${data.product.revision ?? 0}`} entry={stepEntries(shown).find((e) => e.key === selected) ?? null} op={op} ops={ops} places={data.places ?? []} library={data.library} per={madeBy(data.model, op.id) ?? data.product.name} busy={busy} edit={edit} onClose={() => setSelected(null)} modelling={modelling} draft={data.product.draft.length > 0} lists={{ productId: data.product.id, act: join }} held={(o) => ({ cost: isHeldTotal(held, shown, o, 'cost'), kg: isHeldTotal(held, shown, o, 'kg') })} />
        ) : (
          <>
            <Why id="add-operation" label="Add an operation" open={!ops.length}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }} data-testid="add-operation-form">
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
            </Why>
            {ops.length > 0 && <Why id="add-list-why" label="Add another parts list"><AddList key={data.product.revision ?? 0} productId={data.product.id} draft={data.product.draft.length > 0} busy={busy} act={join} /></Why>}
            {(data.places ?? []).length > 0 && (
              <Why id="made-at-why" label="Where it is made">
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', marginTop: 4 }} data-testid="made-at">
                <label className="ds-field"><span className="ds-field-label">Made at (where it is finished)</span>
                  <select className="ds-input" style={{ width: 200 }} value={madeAt} onChange={(e) => setMadeAt(e.target.value)}>
                    <option value="">not said</option>
                    {data.places.map((x: any) => <option key={x.id} value={x.id}>{placeWords(x)}</option>)}
                  </select></label>
                {/* Saved at once as a new version (no draft may be open): the map draws the product at that place. */}
                <Button size="small" busy={busy} disabled={madeAt === (data.madeAt?.id ?? '') || data.product.draft.length > 0} onClick={() => act('/made-at', { placeId: madeAt || null })}>Save where it is made</Button>
              </div>
              </Why>
            )}
            {ops.length > 1 && (
              <Why id="group-ops" label="Group operations into a made part">
                {ops.map((o) => (
                  <label key={o.id} style={{ display: 'block', fontSize: 13 }}>
                    <input type="checkbox" checked={grouping.ids.includes(o.id)} onChange={(e) => setGrouping({ ...grouping, ids: e.target.checked ? [...grouping.ids, o.id] : grouping.ids.filter((x) => x !== o.id) })} /> {o.seq} {o.name}
                  </label>
                ))}
                <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', marginTop: 6 }}>
                  <Field label="Part name" value={grouping.name} onChange={(v) => setGrouping({ ...grouping, name: v })} width={180} />
                  <Button size="small" busy={busy} disabled={!grouping.ids.length || !grouping.name.trim()} onClick={() => { edit('groupIntoSubItem', { operationIds: grouping.ids, name: grouping.name }); setGrouping({ ids: [], name: '' }) }}>Group (saves a version)</Button>
                </div>
              </Why>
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

/** One date format on every screen (LANG-4): 1 Dec 2026, 17:04. */
const when = (iso: string) => { const d = new Date(iso); return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` }


function Hotspots({ h, held }: { h: any; held: Held }) {
  const [by, setBy] = useState<'bySteps' | 'byItems' | 'byCentres'>('byItems')
  // One step, or one line, that is all of the product: its figure is the total the checks hold back.
  const all = by !== 'byItems' && h[by].length === 1
  return (
    <div className="ds-card ds-sec" style={{ marginBottom: 18 }} data-testid="hotspots">
      <div className="ds-sec-head" style={{ flexWrap: 'wrap' }}>
        <strong className="ds-sec-title">{h.question}</strong>
        <Segmented<'bySteps' | 'byItems' | 'byCentres'> label="Hotspots by" value={by} onChange={setBy} options={[{ value: 'byItems', label: 'Items' }, { value: 'bySteps', label: 'Steps' }, { value: 'byCentres', label: 'Lines' }]} />
      </div>
      <div className="ds-sec-body ds-sec-body--flush">
      <Table head={['', 'kg CO2e', '% of carbon', 'Cost $', '% of cost']} rows={h[by].slice(0, 15).map((r: any) => [r.name, all && held.kg && r.kgKnown !== false ? 'not ready' : <Num key="k" v={r.kgKnown === false ? null : r.kg} dp={4} />, r.kgKnown === false ? '' : r.kgShare ?? '', all && held.cost && r.costKnown !== false ? 'not ready' : <Num key="c" v={r.costKnown === false ? null : r.cost} dp={4} />, r.costKnown === false ? '' : r.costShare ?? ''])} />
      {h[by].length > 15 && <p style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>{moreRows(h[by].slice(15))}</p>}
      <Why id="hotspots-why"><p style={{ margin: 0 }}>{h.note}</p></Why>
      </div>
    </div>
  )
}

function Results({ r, held, notCounted, id, unsaved }: { r: any; held: Held; notCounted: any[]; id: string; unsaved: boolean }) {
  return (
    <div style={{ display: 'grid', gap: 20 }}>
      <Panel><Table head={['Operation', 'Cost $', 'kg CO2e']} rows={r.operations.map((o: any) => [stepName(o), isHeldTotal(held, r, o, 'cost') ? 'not ready' : <Num key="c" v={known('cost', o) ? o.cost : null} dp={4} />, isHeldTotal(held, r, o, 'kg') ? 'not ready' : <Num key="k" v={known('kg', o) ? o.kg : null} dp={4} />])} /></Panel>
      <Why id="results-rules-why" label="By factor rule and cost category">
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
        <Panel><Table head={['Factor rule', 'kg CO2e']} rows={[...(r.kgFromSiteRecords ? [["the site's own records (its energy bills)", r.kgFromSiteRecords]] : []), ...Object.entries(r.kgByRule).map(([k, v]) => [RULE_WORDS[k] ?? k, v])].map(([k, v]) => [k, <Num key="k" v={v as string} dp={4} />])} /></Panel>
        <Panel><Table head={['Cost category', '$']} rows={Object.entries(r.costByCategory).map(([k, v]) => [CATEGORY_WORDS[k] ?? k, <Num key="c" v={v as string} dp={4} />])} /></Panel>
      </div>
      </Why>
      {r.impacts ? <MethodResults id={id} unsaved={unsaved} usual={<Impacts r={r} held={held.kg} />} /> : null}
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
function Impacts({ r, held }: { r: any; held: boolean }) {
  if (!r.impacts) return null
  const carbonOnly: string[] = [...(r.carbonOnly ?? []), ...(r.kgFromSiteRecords ? ["the site's share of its own bills"] : [])]
  return (
    <Panel>
      <strong style={{ fontSize: 13 }}>Every impact category</strong>
      <Why id="impacts-why"><p style={{ margin: 0 }}>A screening LCA, not a verified one: sound for comparing products and finding hot spots, not for an EPD. Carbon at {CARBON_METHOD}; the others TRACI 2.1, from USLCI and suppliers&apos; EPDs. The three toxicity categories are indicative.</p>{carbonOnly.length ? <p style={{ margin: '6px 0 0' }}>Counted for carbon only, left out of the other categories: {carbonOnly.join('; ')}.</p> : null}</Why>
      <Table
        head={['Category', 'Per one', 'Unit']}
        rows={[
          ['Climate change', <Num key="k" v={known('kg', r) ? r.kg : null} dp={4} />, 'kg CO2e'].map((x, n) => (n === 1 && held && known('kg', r) ? 'not ready' : x)),
          ...IMPACTS.map((i) => [`${i.label}${i.indicative ? ' (indicative)' : ''}`, <span key={i.code}>{!known('kg', r) ? 'not known' : held ? 'not ready' : sci(r.impacts[i.code])}</span>, i.unit]),
        ]}
      />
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
      <p style={{ fontSize: 14 }}>One {b?.unit && b.unit !== 'piece' ? `${b.unit} of ` : ''}{name}: <strong>{Number(ex.pieces).toLocaleString('en-US', { maximumFractionDigits: 3 })}</strong> pieces{Number(ex.purchases) === Number(ex.pieces) ? '' : <> in <strong>{Number(ex.purchases).toLocaleString('en-US', { maximumFractionDigits: 3 })}</strong> purchases</>}{ex.byQuantity ? `, and ${ex.byQuantity} component${ex.byQuantity === 1 ? '' : 's'} by weight, length or volume` : ''}.</p>
      <Table head={['Component', 'Code', 'Quantity', 'Unit', 'Pieces per purchase']} rows={ex.rows.map((r: any) => [r.name, r.code ?? '', r.quantity == null ? 'not known' : `${Number(r.quantity).toLocaleString('en-US', { maximumFractionDigits: 6 })}${r.moreNotKnown ? ', and more not known' : ''}`, r.unit, r.byQuantity || r.quantity == null ? '' : r.piecesPerPurchase ?? 'not known'])} />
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
      {massFails && <p role="alert" style={{ margin: 0, color: 'var(--ds-danger, #b42318)' }}>{check.mass.said}</p>}
      <Why id="checks-why">
      {!massFails && <p style={{ margin: 0 }}>{check.mass.said}</p>}
      {others.map((w) => <p key={w} style={{ margin: '4px 0 0' }}>{w}</p>)}
      {draftCheck && draftCheck.mass.said !== check.mass.said && <p style={{ margin: '4px 0 0' }}>With the draft: {draftCheck.mass.said}</p>}
      {passed.length ? <p data-testid="checks-passed" style={{ margin: '4px 0 0' }}>Passes: {passed.join(' ')}</p> : null}
      </Why>
    </div>
  )
}

