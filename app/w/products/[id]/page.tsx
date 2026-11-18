'use client'

// A product (stage D): "What does one X cost and emit, and why?" The answer first, then the model: As made (the
// existing canvas, positions kept, an editor beside it), Drivers (every quantity), Results, Recipe (pieces and
// purchases), History (every saved version). Edits collect in a draft shown before and after; nothing saves until
// Save; Enter never saves.

import { useParams } from 'next/navigation'
import Link from 'next/link'
import { useMemo, useState } from 'react'
import { Button, Segmented, Tabs } from '@/components/lcapix/ds'
import { TreeCanvas } from '@/components/lcapix/case/tree-canvas'
import { Field, Num, Pad, Problem, Question, Table, ws, useWs } from '@/components/lcapix/workspace/ws'

type Tab = 'made' | 'drivers' | 'results' | 'recipe' | 'history'

export default function ProductPage() {
  const { id } = useParams<{ id: string }>()
  const { data, setData, error, setError } = useWs<any>(`/products/${id}`)
  const [tab, setTab] = useState<Tab>('made')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  // Every change says which revision it was made from; one made from an older revision is refused (another tab saved first).
  const act = async (path: string, body: Record<string, unknown>) => {
    setBusy(true)
    try { setData(await ws.post(`/products/${id}${path}`, { ...body, rev: data?.product?.revision })); setError(null) } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  const edit = (action: string, args: Record<string, unknown>) => act('/edit', { action, args })
  if (!data) return <Pad><Problem error={error} /></Pad>
  const { saved, draft } = data.answer
  const shown = draft ?? saved
  // One version a day (Shreya, 2026-11-18): a save on the day of the latest version replaces it.
  const last = data.versions[data.versions.length - 1]
  const replacesToday = last && String(last.savedAt).slice(0, 10) === new Date().toISOString().slice(0, 10)
  return (
    <>
      <Question q={data.question} actions={<Link className="ds-link" href="/w/reports">Reports</Link>}>
        <div style={{ display: 'flex', gap: 32, alignItems: 'baseline', flexWrap: 'wrap' }}>
          <span><Num v={saved.cost} unit="$" dp={4} big /> <span style={{ color: 'var(--ds-text-2)' }}>per piece</span></span>
          <span><Num v={saved.kg} unit="kg CO2e" dp={3} big /></span>
          <span style={{ color: 'var(--ds-text-2)' }}>mass <Num v={saved.massKg} unit="kg" dp={3} />; {data.notCounted.length ? `${data.notCounted.length} input(s) not counted (Results says why)` : 'everything counted'}; {data.product.name}, v{data.versions.length}</span>
        </div>
        <p style={{ margin: '8px 0 0', fontSize: 13 }} data-testid="how-sure">
          <strong>How sure: </strong>
          {data.howSure.shares.filter((s: any) => Number(s.share) > 0).map((s: any) => `${s.share}% on ${s.rule} figures`).join(', ') || 'no carbon counted yet'}
          {data.howSure.notCounted.count ? `; ${data.howSure.notCounted.count} input(s) not counted (${data.howSure.notCounted.massKg} kg)` : ''}.
          {data.howSure.improveFirst && <> <strong>Improve first:</strong> {data.howSure.improveFirst.input}{data.howSure.improveFirst.under ? ` (in ${data.howSure.improveFirst.under})` : ''}: {data.howSure.improveFirst.why}.</>}
        </p>
      </Question>
      <Pad>
        <Problem error={error} onClose={() => setError(null)} />
        {draft && (
          <div className="ds-callout ds-callout--info" style={{ marginBottom: 12, alignItems: 'center' }} data-testid="draft-bar">
            <span style={{ flex: 1 }}>
              <strong>Draft, not saved: </strong>{data.product.draft.length} change(s). Before <Num v={saved.cost} unit="$" dp={4} /> and <Num v={saved.kg} unit="kg" dp={3} />; after <Num v={draft.cost} unit="$" dp={4} /> and <Num v={draft.kg} unit="kg" dp={3} />.
              <span style={{ display: 'block', fontSize: 12, color: 'var(--ds-text-2)' }}>{data.product.draft.join('; ')}</span>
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
          {tab === 'made' && <AsMade data={data} shown={shown} busy={busy} edit={edit} onMoved={(nodeId, pos) => ws.post(`/products/${id}/positions`, { nodeId, ...pos }).catch((e) => setError(e.message))} />}
          {tab === 'drivers' && <Drivers shown={shown} busy={busy} edit={edit} />}
          {tab === 'results' && <><Hotspots h={data.hotspots} /><Results r={shown} notCounted={data.notCounted} /></>}
          {tab === 'recipe' && <Recipe ex={data.explosion} />}
          {tab === 'history' && <Table head={['Version', 'Saved', 'Cost per piece', 'kg CO2e', 'What changed']} rows={[...data.versions].reverse().map((v: any) => [`v${v.version}`, new Date(v.savedAt).toLocaleString(), <Num key="c" v={v.cost} unit="$" dp={4} />, <Num key="k" v={v.kg} dp={3} />, v.note])} />}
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

function AsMade({ data, shown, busy, edit, onMoved }: { data: any; shown: any; busy: boolean; edit: (a: string, x: Record<string, unknown>) => void; onMoved: (id: string, pos: { x: number; y: number }) => void }) {
  const [selected, setSelected] = useState<string | null>(null)
  const [newOp, setNewOp] = useState({ name: '', seq: '', group: '' })
  const [grouping, setGrouping] = useState<{ ids: string[]; name: string }>({ ids: [], name: '' })
  const ops = operationsOf(data.model, data.recipeId)
  const opId = selected?.split('/').pop() ?? null
  const op = ops.find((o) => o.id === opId) ?? null
  const nextSeq = (Math.max(0, ...ops.map((o) => o.seq)) + 10).toString()
  const canvasKey = useMemo(() => JSON.stringify(data.canvas.flat.map((n: any) => n.id)), [data.canvas])
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 380px', gap: 16 }}>
      <div style={{ position: 'relative', height: 560, border: '1px solid var(--ds-border-subtle)', borderRadius: 10, overflow: 'hidden' }}>
        <TreeCanvas key={canvasKey} root={data.canvas.root} flat={data.canvas.flat} selected={selected} onSelect={setSelected} saved={data.product.positions} onMoved={onMoved} legend={false} />
      </div>
      <aside className="ds-card ds-card-pad" style={{ alignSelf: 'start' }}>
        {op ? (
          <OperationEditor key={op.id} op={op} ops={ops} library={data.library} result={shown.operations.find((o: any) => o.operationId === op.id)} busy={busy} edit={edit} />
        ) : (
          <>
            <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>Add an operation</h3>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <Field label="Step" value={newOp.seq} onChange={(v) => setNewOp({ ...newOp, seq: v })} width={60} placeholder={nextSeq} />
              <Field label="Name" value={newOp.name} onChange={(v) => setNewOp({ ...newOp, name: v })} width={150} />
              <Field label="Line (optional)" value={newOp.group} onChange={(v) => setNewOp({ ...newOp, group: v })} width={120} />
              <Button size="small" busy={busy} disabled={!newOp.name.trim()} onClick={() => { edit('addOperation', { name: newOp.name, seq: Number(newOp.seq || nextSeq), group: newOp.group }); setNewOp({ name: '', seq: '', group: '' }) }}>Add</Button>
            </div>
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

function OperationEditor({ op, ops, library, result, busy, edit }: { op: any; ops: any[]; library: any[]; result: any; busy: boolean; edit: (a: string, x: Record<string, unknown>) => void }) {
  const [name, setName] = useState(op.name)
  const [seq, setSeq] = useState(String(op.seq))
  const [add, setAdd] = useState({ itemId: '', quantity: '', unit: '' })
  const [qty, setQty] = useState<Record<string, string>>({})
  const byInput = new Map((result?.inputs ?? []).map((i: any) => [i.inputId, i]))
  return (
    <div data-testid="operation-editor">
      <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>{op.seq} {op.name}</h3>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <Field label="Step" value={seq} onChange={setSeq} width={60} />
        <Field label="Name" value={name} onChange={setName} width={170} />
        <Button size="small" busy={busy} disabled={name === op.name && seq === String(op.seq)} onClick={() => edit('updateOperation', { operationId: op.id, patch: { name, seq: Number(seq) } })}>Change</Button>
      </div>
      <p style={{ fontSize: 12, color: 'var(--ds-text-2)', margin: '10px 0 4px' }}>Uses ({result ? <><Num v={result.cost} unit="$" dp={4} />, <Num v={result.kg} unit="kg CO2e" dp={3} /></> : 'not evaluated'})</p>
      {op.inputs.map((i: any) => {
        const r: any = byInput.get(i.id)
        return (
          <div key={i.id} style={{ borderTop: '1px solid var(--ds-border-subtle)', padding: '6px 0', fontSize: 13 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <span>{i.label}</span>
              <span><Num v={r?.kg} dp={3} trace={r?.trace} /> kg</span>
            </div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end', flexWrap: 'wrap', marginTop: 4 }}>
              <Field value={qty[i.id] ?? (i.quantity ?? '')} onChange={(v) => setQty({ ...qty, [i.id]: v })} width={80} placeholder="not known" />
              <span style={{ fontSize: 12, alignSelf: 'center' }}>{i.unit}</span>
              <Button size="small" busy={busy} disabled={qty[i.id] == null || qty[i.id] === (i.quantity ?? '')} onClick={() => edit('setQuantity', { inputId: i.id, quantity: qty[i.id] })}>Set</Button>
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
        <select className="ds-input" style={{ width: 170 }} value={add.itemId} onChange={(e) => { const it = library.find((l) => l.id === e.target.value); setAdd({ ...add, itemId: e.target.value, unit: it?.unit ?? add.unit }) }}>
          <option value="">Choose an item</option>
          {library.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <Field value={add.quantity} onChange={(v) => setAdd({ ...add, quantity: v })} width={70} placeholder="qty" />
        <Field value={add.unit} onChange={(v) => setAdd({ ...add, unit: v })} width={60} placeholder="unit" />
        <Button size="small" busy={busy} disabled={!add.itemId || !add.unit} onClick={() => { edit('addFromLibrary', { itemId: add.itemId, operationId: op.id, quantity: add.quantity, unit: add.unit }); setAdd({ itemId: '', quantity: '', unit: '' }) }}>Add</Button>
      </div>
      <div style={{ marginTop: 16 }}>
        <Button size="small" variant="danger-quiet" busy={busy} onClick={() => edit('removeOperation', { operationId: op.id })}>Remove this operation</Button>
      </div>
    </div>
  )
}

function Drivers({ shown, busy, edit }: { shown: any; busy: boolean; edit: (a: string, x: Record<string, unknown>) => void }) {
  const [qty, setQty] = useState<Record<string, string>>({})
  const rows = shown.operations.flatMap((o: any) => o.inputs.map((i: any) => ({ op: `${o.seq} ${o.name}`, ...i })))
  return (
    <Table
      head={['Operation', 'Input', 'Quantity', '', 'Cost $', 'kg CO2e', 'Price from', 'Factor from']}
      rows={rows.map((i: any) => [
        i.op, i.label,
        <span key="q" style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}><Field value={qty[i.inputId] ?? (i.quantity ?? '')} onChange={(v) => setQty({ ...qty, [i.inputId]: v })} width={80} placeholder="not known" /> {i.unit}</span>,
        <Button key="s" size="small" busy={busy} disabled={qty[i.inputId] == null || qty[i.inputId] === (i.quantity ?? '')} onClick={() => edit('setQuantity', { inputId: i.inputId, quantity: qty[i.inputId] })}>Set</Button>,
        <Num key="c" v={i.cost} dp={4} trace={i.trace} />, <Num key="k" v={i.kg} dp={4} trace={i.trace} />,
        i.price?.source?.label ?? <span style={{ color: 'var(--ds-text-3)' }}>{i.notCounted?.join('; ') || 'none'}</span>, i.factor ? `${i.factor.source.label} (${i.factor.rule})` : <span style={{ color: 'var(--ds-text-3)' }}>none</span>,
      ])}
      empty="No inputs yet: add operations and what they use on As made."
    />
  )
}

function Hotspots({ h }: { h: any }) {
  const [by, setBy] = useState<'bySteps' | 'byItems' | 'byCentres'>('byItems')
  return (
    <div style={{ marginBottom: 24 }} data-testid="hotspots">
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 14 }}>{h.question}</strong>
        <Segmented<'bySteps' | 'byItems' | 'byCentres'> label="Hotspots by" value={by} onChange={setBy} options={[{ value: 'byItems', label: 'Items' }, { value: 'bySteps', label: 'Steps' }, { value: 'byCentres', label: 'Lines' }]} />
      </div>
      <Table head={['', 'kg CO2e', '% of carbon', 'Cost $', '% of cost']} rows={h[by].slice(0, 15).map((r: any) => [r.name, <Num key="k" v={r.kg} dp={4} />, r.kgShare ?? '', <Num key="c" v={r.cost} dp={4} />, r.costShare ?? ''])} />
      {h[by].length > 15 && <p style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>{h[by].length - 15} more, each smaller.</p>}
      <p style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>{h.note}</p>
    </div>
  )
}

function Results({ r, notCounted }: { r: any; notCounted: any[] }) {
  return (
    <div style={{ display: 'grid', gap: 20 }}>
      <Table head={['Operation', 'Cost $', 'kg CO2e']} rows={r.operations.map((o: any) => [`${o.seq} ${o.name}`, <Num key="c" v={o.cost} dp={4} />, <Num key="k" v={o.kg} dp={4} />])} />
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
        <Table head={['Factor rule', 'kg CO2e']} rows={Object.entries(r.kgByRule).map(([k, v]) => [k, <Num key="k" v={v as string} dp={4} />])} />
        <Table head={['Cost category', '$']} rows={Object.entries(r.costByCategory).map(([k, v]) => [k, <Num key="c" v={v as string} dp={4} />])} />
      </div>
      <Table head={['Not counted', 'In', 'Mass kg', 'Why']} rows={notCounted.map((i: any) => [i.label, i.under ?? 'the product', i.massKg ?? '', i.why])} empty="Everything in the recipe is counted." />
      {r.questions.length > 0 && <Table head={['Open question']} rows={r.questions.map((q: string) => [q])} />}
    </div>
  )
}

function Recipe({ ex }: { ex: any }) {
  if (!ex) return <p>The recipe cannot be exploded for this date.</p>
  return (
    <>
      <p style={{ fontSize: 14 }}><strong>{ex.pieces}</strong> pieces in <strong>{ex.purchases}</strong> purchases.</p>
      <Table head={['Item', 'Quantity', 'Unit', 'Pieces per purchase']} rows={ex.rows.map((r: any) => [r.name, r.quantity, r.unit, r.piecesPerPurchase ?? 'not known'])} />
    </>
  )
}
