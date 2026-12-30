'use client'

// V2 sprint, T8: what a part weighs, from its 3D (STEP) file. The file gives the volume; the person says which item it is and
// what it is made of, sees the sum, and saves. Nothing is picked for them. The same panel on Records and on the Library.

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Button, Segmented } from '@/components/lcapix/ds'
import { Problem, Table, useWs, Why, ws } from '@/components/lcapix/workspace/ws'
import { ChooseBox, noEnter, TextBox, useHold } from '@/components/lcapix/workspace/side-form'
import { MATERIAL_GROUPS, MATERIALS } from '@/lib/shapes/densities'
import { planDrop, type Room } from '@/lib/uploads/limits'
import { against, cm3, kilograms, picked, saidCm3, saidGrams, weigh, type Pick, type Picked, type Weighed } from '@/lib/shapes/weigh'

const OWN = 'own'
const UNITS = [['mm', 'Millimeters'], ['cm', 'Centimeters'], ['m', 'Meters'], ['inch', 'Inches']] as const
export interface Said { key: string; name: string; density: string; source: string }
export const NOTHING: Said = { key: '', name: '', density: '', source: '' }
export const pickOf = (s: Said): Pick | null => (!s.key ? null : s.key === OWN ? { name: s.name, density: s.density, source: s.source } : { material: s.key })
/** One column that a wide table inside cannot push past the screen's edge. */
const stack = (gap: number) => ({ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap }) as const
const small = { fontSize: 13, margin: 0 } as const
const quiet = { fontSize: 12, color: 'var(--ds-text-2)', margin: 0 } as const
const aluminum = MATERIALS.filter((m) => m.group === 'Aluminum').map((m) => Number(m.density))

export function Material({ label, said, onChange }: { label: string; said: Said; onChange: (s: Said) => void }) {
  const own = said.key === OWN, p = pickOf(said), m = p && !('name' in p && !(p.name && p.density && p.source)) ? picked(p) : null
  return (
    <div style={stack(8)}>
      <label style={{ ...stack(4), fontSize: 13, color: 'var(--ds-text-2)' }}>
        {label}
        <select className="ds-input" style={{ width: '100%', minWidth: 0 }} value={said.key} onChange={(e) => onChange({ ...said, key: e.target.value })}>
          <option value="">Choose the material</option>
          {MATERIAL_GROUPS.map((g) => <optgroup key={g} label={g}>{MATERIALS.filter((x) => x.group === g).map((x) => <option key={x.key} value={x.key}>{x.name}, {x.density} g/cm³</option>)}</optgroup>)}
          <option value={OWN}>Another material: type its density</option>
        </select>
      </label>
      {own && (
        <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>
          <TextBox label="Its name" value={said.name} max={120} onChange={(v) => onChange({ ...said, name: v })} />
          <TextBox label="Density, in g/cm³" value={said.density} max={12} onChange={(v) => onChange({ ...said, density: v })} />
          <TextBox label="Where the density comes from" placeholder="Datasheet, supplier" value={said.source} max={200} onChange={(v) => onChange({ ...said, source: v })} />
        </div>
      )}
      {typeof m === 'string' ? <p style={small} role="alert">{m}</p> : m && !own ? <p style={quiet}>{m.density} g/cm³, from <a className="ds-link" href={m.url!} target="_blank" rel="noreferrer">{m.source}</a></p> : null}
    </div>
  )
}

/** `item`: the item already said, on the Library. `headed`: what the file's reading says is on the screen above (Records). */
export function PartShape({ id, item = '', headed, onSaved }: { id: string; item?: string; headed?: boolean; onSaved: () => void }) {
  const { data, error, setError, reload } = useWs<any>(`/library/shape/${id}`)
  const [unit, setUnit] = useState('')
  const [itemId, setItemId] = useState(item)
  useEffect(() => { if (item) setItemId(item) }, [item])
  // A file of several bodies may hold a screw of another metal: whether it is all one material is asked, never taken.
  const [one, setOne] = useState<'' | 'one' | 'each'>('')
  const [all, setAll] = useState<Said>(NOTHING)
  const [each, setEach] = useState<Record<number, Said>>({})
  const [replace, setReplace] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const touched = !done && !!(all.key || Object.values(each).some((s) => s.key))
  useHold(touched)
  if (!data) return <Problem error={error} />

  const saveUnit = async () => {
    setBusy(true)
    try { await ws.post(`/files/${id}/answers`, { answers: { length_unit: unit } }); setError(null); reload(); onSaved() } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  if (data.needsUnit) return (
    <div data-testid="part-shape" style={stack(12)}>
      <p style={small}>{headed ? '' : 'The file does not say what unit it is drawn in. '}Its volume depends on the unit, and so does the weight.</p>
      <ChooseBox label="What unit is this part drawn in?" value={unit} onChange={setUnit} options={UNITS} none="Choose the unit" />
      <Problem error={error} onClose={() => setError(null)} />
      <div><Button variant="primary" busy={busy} disabled={!unit} disabledReason={unit ? undefined : 'Choose the unit first'} onClick={saveUnit}>Read it in this unit</Button></div>
    </div>
  )
  const bodies: Weighed[] = data.bodies
  if (!bodies.length) return headed ? null : <p style={small} data-testid="part-shape">{data.message}</p>

  const how = bodies.length === 1 ? 'one' : one
  const said = bodies.map((_, i) => (how === 'one' ? all : how === 'each' ? each[i] ?? NOTHING : NOTHING))
  const bodyWords = (b: Weighed, i: number) => `Body ${i + 1}${b.name ? `, ${b.name}` : ''}: ${saidCm3(cm3(b.volumeMm3))} cm³${b.copies > 1 ? `, ${b.copies} of them` : ''}`
  const made = said.map((s) => picked(pickOf(s)))
  const known = made.every((m): m is Picked => typeof m !== 'string')
  const sum = known ? weigh(bodies, made as Picked[]) : null
  const kg = sum ? kilograms(sum.grams) : null
  const it = data.items.find((x: any) => x.id === itemId)
  const pieces = bodies.reduce((n, b) => n + b.copies, 0)
  const missing = !it ? 'Say which item this is' : !how ? 'Say whether it is all one material' : !known ? (how === 'one' ? 'Say what it is made of' : 'Say what each body is made of') : it.weightKg != null && !replace ? 'Say that it replaces the weight there' : null
  const save = async () => {
    setBusy(true)
    try {
      const r = await ws.post('/library/shape', { fileId: id, itemId, materials: said.map(pickOf), was: it.weightKg ?? null, replace })
      setDone(r.said); setError(null); setAll(NOTHING); setEach({}); setOne(''); setReplace(false); reload(); onSaved()
    } catch (e: any) { setError(e.message); reload() } finally { setBusy(false) }
  }
  // One line for each material: its volume, its density, its weight.
  const lines = known ? [...bodies.reduce((by, b, i) => {
    const m = made[i] as Picked, k = `${m.name}|${m.density}|${m.source}`, was = by.get(k)
    const v = cm3(b.volumeMm3).times(b.copies)
    return by.set(k, { m, v: was ? was.v.plus(v) : v })
  }, new Map<string, { m: Picked; v: ReturnType<typeof cm3> }>()).values()] : []
  const groups = ['Library', 'Bought items in products', 'Products and made parts'].map((g) => [g, data.items.filter((x: any) => x.group === g)] as const).filter(([, list]) => list.length)

  return (
    <div data-testid="part-shape" style={{ ...stack(14), maxWidth: 720 }}>
      {data.simulated && <p className="sg-note" style={small}>This file says it is simulated, not a real part. A weight from it is kept as simulated.</p>}
      {done && <p role="status" style={{ ...small, fontWeight: 600 }}>{done} <Link className="ds-link" href="/w/library">See it on the Library</Link></p>}
      <label style={{ ...stack(4), fontSize: 13, color: 'var(--ds-text-2)' }}>
        Which item is this?
        <select className="ds-input" style={{ width: '100%', minWidth: 0 }} value={itemId} onChange={(e) => { setItemId(e.target.value); setReplace(false); setDone(null) }}>
          <option value="">Choose the item</option>
          {groups.map(([g, list]) => <optgroup key={g} label={g}>{list.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>)}
        </select>
      </label>
      {!data.items.length && <p style={small}>There is no item to weigh yet. <Link className="ds-link" href="/w/library">Add it on the Library</Link></p>}

      {bodies.length > 1 && (
        <div data-testid="part-shape-bodies" style={stack(8)}>
          <p style={small}>This file holds {pieces.toLocaleString('en-US')} bodies. Is all of it one material? A screw or an insert is often another metal.</p>
          {how !== 'each' && <ul style={{ ...quiet, paddingLeft: 18 }}>{bodies.slice(0, 8).map((b, i) => <li key={i}>{bodyWords(b, i)}</li>)}{bodies.length > 8 ? <li>and {(bodies.length - 8).toLocaleString('en-US')} more</li> : null}</ul>}
          <Segmented label="What the bodies are made of" options={[{ value: 'one', label: 'All one material' }, { value: 'each', label: 'Not all the same' }]} value={one} onChange={(v) => { setOne(v); setDone(null) }} />
        </div>
      )}
      {!how ? null : how === 'one'
        ? <Material label="What is it made of?" said={all} onChange={(s) => { setAll(s); setDone(null) }} />
        : bodies.map((b, i) => <Material key={i} label={bodyWords(b, i)} said={each[i] ?? NOTHING} onChange={(s) => { setEach({ ...each, [i]: s }); setDone(null) }} />)}
      <Why id="part-shape-alloy" label="My record only says aluminum or steel">
        <p style={small}>Then it does not name the alloy, and the weight moves with it: the aluminum alloys here run from {Math.min(...aluminum).toFixed(2)} to {Math.max(...aluminum).toFixed(2)} g/cm³. Ask the supplier which one it is, or weigh one.</p>
      </Why>

      {sum && (
        <div data-testid="part-shape-sum" style={{ ...stack(6), borderTop: '1px solid var(--ds-border-subtle)', paddingTop: 12 }}>
          {lines.map(({ m, v }, i) => <p key={i} style={small}>{saidCm3(v)} cm³ x {m.density} g/cm³ ({m.name}) = <span className="ds-num">{saidGrams(v.times(m.density))} g</span></p>)}
          <p style={{ margin: 0, fontWeight: 600 }}>One piece weighs <span className="ds-num" data-testid="part-shape-grams">{saidGrams(sum.grams)} g</span></p>
        </div>
      )}
      {it?.weightKg != null && !done && (
        <div data-testid="part-shape-was" className="ds-callout" style={stack(8)}>
          <span>{it.name} already weighs <span className="ds-num">{it.weightKg} kg</span> ({it.weightSource ?? 'source not stated'}).{kg ? ` This file makes it ${kg} kg, ${against(kg, it.weightKg)}.` : ''}</span>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}><input type="checkbox" checked={replace} onKeyDown={noEnter} onChange={(e) => setReplace(e.target.checked)} /> Replace the weight there with this one</label>
        </div>
      )}
      <Problem error={error} onClose={() => setError(null)} />
      <div><Button variant="primary" busy={busy} disabled={!!missing} disabledReason={missing ?? undefined} onClick={save}>Save this weight</Button></div>

      <Why id="part-shape-how" label="How the volume was worked out">
        <div style={stack(8)}>
          <p style={small}>From the shape itself, face by face, drawn in {data.unit}. {pieces > 1 ? `${pieces.toLocaleString('en-US')} bodies are placed, and each is counted.` : ''} What the drawing leaves out is not in it: a coating, a thread drawn as a plain hole, a hollow inside a bought part.</p>
          <Table tight head={['Body', 'How many', 'Volume of one', 'Weight of all']} rows={bodies.map((b, i) => [b.name || `Body ${i + 1}`, b.copies.toLocaleString('en-US'), `${saidCm3(cm3(b.volumeMm3))} cm³`, sum ? `${saidGrams(sum.rows[i])} g` : 'say what it is made of'])} />
        </div>
      </Why>
      {data.before.length > 0 && (
        <Why id="part-shape-before" label="Weights saved from this file">
          <Table tight head={['Item', 'Weight', 'Made of', 'Saved']} rows={data.before.map((b: any) => [b.item, `${b.kg} kg`, b.materials, `${b.day}${b.by ? ` by ${b.by}` : ''}${b.now ? '' : ', replaced since'}`])} />
        </Why>
      )}
    </div>
  )
}

/** On the Library: a STEP file dropped here (or one kept before), then the same panel. */
export function ShapeCard({ files, room, item, onSaved }: { files: any[]; room?: Room | null; item: string; onSaved: () => void }) {
  const [open, setOpen] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const kept = files.filter((f) => f.kind === 'part_3d')
  const drop = async (list: FileList | null) => {
    const f = list?.[0]
    if (!f) return
    setBusy(true); setError(null)
    try {
      // Looked at here first, so nothing that is no STEP file is sent: such a file says what it is in its first line.
      if (!(await f.slice(0, 2000).text()).includes('ISO-10303-21')) throw new Error(`${f.name} is not a STEP file, so it was not kept. ${/\.zip$/i.test(f.name) ? 'Unzip it and drop the .step or .stp file inside.' : 'Save the part as STEP (.step or .stp) and drop that.'}`)
      const no = room ? planDrop([f], room).refused[0] : null
      if (no) throw new Error(no.why)
      // The very same file kept before is used again, not kept twice.
      const before = kept.filter((k) => k.bytes === f.size && k.name === f.name)
      const r = await ws.upload(f).catch((e: any) => { if (before.length === 1 && /kept before/.test(String(e.message))) return { file: before[0] }; throw e })
      setOpen(r.file.id); onSaved()
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <section id="weight-from-3d" className="ds-card ds-card-pad ds-formcard" style={{ ...stack(12), scrollMarginTop: 160 }} data-testid="shape-card">
      <strong style={{ fontSize: 13 }}>Weight from a 3D file</strong>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label className="ds-drop" style={{ flex: '1 1 260px', minWidth: 0 }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); drop(e.dataTransfer.files) }}>
          <input type="file" hidden accept=".step,.stp,.p21" data-testid="shape-input" onChange={(e) => { drop(e.target.files); e.target.value = '' }} />
          {busy ? 'Reading...' : 'Drop a STEP file here, or click.'}
        </label>
        {kept.length > 0 && (
          <label style={{ flex: '1 1 260px', minWidth: 0, ...stack(4), fontSize: 12, color: 'var(--ds-text-2)' }}>
            Or one kept before
            <select className="ds-input" style={{ width: '100%', minWidth: 0 }} value={open} onChange={(e) => setOpen(e.target.value)}><option value="">Choose the file</option>{kept.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
          </label>
        )}
      </div>
      <Problem error={error} onClose={() => setError(null)} />
      {open && <><p style={small}><strong>{kept.find((f) => f.id === open)?.name}</strong></p><PartShape key={open} id={open} item={item} onSaved={onSaved} /></>}
    </section>
  )
}
