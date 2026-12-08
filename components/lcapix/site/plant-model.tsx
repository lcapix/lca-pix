'use client'

// R2 (doc 14, faults 16, 17 and 18): the plant map as the plant's own model, edited by a person. Every place with what it
// carries (drivers: a resource or a rate, per hour of a step there, per piece through it, or per year standing), the
// steps and products there, and what those steps carry in the year; the bills check (metered against carried, the
// standing load, the gap); and the products the map does not place yet. Each change is kept only on its own Save button
// (Enter never saves), and the products' shares run again with it, in one transaction: a refusal keeps nothing.

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/lcapix/ds'
import { Field, Num, Problem, Table, usd, ws } from '@/components/lcapix/workspace/ws'
import type { BillCheck, BillRow, MapDriver, MapPlace, PlantModel } from '@/lib/plant/map'

const KINDS = ['line', 'stage', 'operation', 'task'] as const
const RANK: Record<string, number> = { site: 0, line: 1, stage: 2, operation: 3, task: 4 }
const KIND_WORDS: Record<string, string> = { site: 'the site', line: 'line', stage: 'stage', operation: 'operation', task: 'task' }
const BASIS_WORDS: Record<string, string> = { hour: 'per hour of a step here', piece: 'per piece through it', year: 'per year, standing (no step)' }
const SOURCE_KINDS: Array<[string, string]> = [
  ['typed', 'typed by a person'], ['record', "the plant's own record"], ['published', 'published (cite it)'], ['proxy', 'a proxy'], ['simulated', 'simulated (no record carries it)'],
]
const SOURCE_WORDS = Object.fromEntries(SOURCE_KINDS)

/** A place's figures in the year, added up: what its steps carry and its standing load. */
export function placeTotal(p: MapPlace): { cost: string | null; kg: string | null } {
  if (!p.figures.length) return { cost: null, kg: null }
  const add = (k: 'cost' | 'kg', dp: number) => (p.figures.some((f) => f[k] != null) ? p.figures.reduce((a, f) => a + Number(f[k] ?? 0), 0).toFixed(dp) : null)
  return { cost: add('cost', 2), kg: add('kg', 3) }
}
const driverWords = (d: MapDriver) => d.item
  ? `${Number(d.quantity).toLocaleString('en-US', { maximumFractionDigits: 6 })} ${d.unit} of ${d.item.name}`
  : `${d.currency === 'USD' ? usd(d.amount) : `${d.amount} ${d.currency}`}`
const sourceWords = (s: MapDriver['source']) => `${SOURCE_WORDS[s.kind] ?? s.kind}: ${s.label}${s.year ? `, ${s.year}` : ''}`

export function PlantModelPanel({ plant, picked, onPick, onState }: {
  plant: PlantModel
  picked: string | null
  onPick: (id: string | null) => void
  /** The map's state after an edit (the server sends it whole). */
  onState: (state: any) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [retired, setRetired] = useState(false)
  const site = plant.places.find((p) => p.kind === 'site') ?? null
  const byId = useMemo(() => new Map(plant.places.map((p) => [p.id, p])), [plant.places])
  const place = picked ? byId.get(picked) ?? null : null
  const root = useRef<HTMLDivElement>(null)
  // A place picked on the drawing above opens here, in view.
  useEffect(() => { if (picked) root.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [picked])

  /** One edit: posted, the map's state taken back whole, a sentence of what changed. */
  const act = async (path: string, body: Record<string, unknown>, said: string) => {
    setBusy(true); setError(null); setNote(null)
    try {
      const out = await ws.post(`/plant-map${path}`, body)
      onState(out)
      setNote(said)
      return out
    } catch (e: any) { setError(e.message); return null } finally { setBusy(false) }
  }

  // The tree: the site's places in path order, each under the one above it; retired ones only when asked.
  const tree = plant.places.filter((p) => p.kind !== 'site' && (retired || !p.retired)).sort((a, b) => [...a.path].reverse().concat(a.name).join('\u0000').localeCompare([...b.path].reverse().concat(b.name).join('\u0000')))
  const retiredCount = plant.places.filter((p) => p.retired).length
  const grid = plant.site.grid

  return (
    <div ref={root} style={{ display: 'grid', gap: 16, marginBottom: 16 }}>
      <div className="ds-card ds-card-pad" data-testid="plant-places">
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', marginBottom: 4 }}>
          <h2 style={{ fontSize: 15, margin: 0 }}>The plant's places, what they carry, and their figures</h2>
          {retiredCount > 0 && <button type="button" className="ds-link" onClick={() => setRetired((x) => !x)}>{retired ? 'Hide' : 'Show'} the {retiredCount} retired</button>}
        </div>
        <p style={{ fontSize: 12, color: 'var(--ds-text-2)', margin: '0 0 12px' }} data-testid="plant-grid">
          {grid
            ? `Electricity at every place takes the site's grid, ${grid.region}: ${Number(grid.kgPerKwh).toLocaleString('en-US', { maximumFractionDigits: 6 })} kg CO2e per kWh (${grid.source}).`
            : "The site has no grid region yet, so electricity at its places takes the Library's own factor: set the region on Site."}
          {plant.year ? ` Figures are for ${plant.year}.` : ''}
        </p>
        <Problem error={error} onClose={() => setError(null)} />
        {note && <p role="status" style={{ fontSize: 13, color: 'var(--ds-green-ink)', margin: '0 0 8px' }}>{note}</p>}
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(240px, 1fr) minmax(320px, 2fr)', gap: 20, alignItems: 'start' }}>
          <div>
            <ul style={{ listStyle: 'none', padding: 0, margin: 0 }} aria-label="Places on the map">
              {site && (
                <li><button type="button" className="pm-out-row" aria-pressed={picked === site.id} onClick={() => onPick(picked === site.id ? null : site.id)}
                  style={{ width: '100%', textAlign: 'left', fontWeight: picked === site.id ? 700 : 500, background: 'none', border: 0, padding: '4px 0', cursor: 'pointer' }}>
                  {site.name} <span style={{ fontSize: 11, color: 'var(--ds-text-3)' }}>the site</span>
                </button></li>
              )}
              {tree.map((p) => {
                const t = placeTotal(p)
                return (
                  <li key={p.id}>
                    <button type="button" aria-pressed={picked === p.id} onClick={() => onPick(picked === p.id ? null : p.id)} data-testid="plant-place-row"
                      style={{ width: '100%', textAlign: 'left', background: 'none', border: 0, borderTop: '1px solid var(--ds-border-subtle)', padding: `5px 0 5px ${(p.depth - 1) * 16}px`, cursor: 'pointer', opacity: p.retired ? 0.55 : 1 }}>
                      <span style={{ fontWeight: picked === p.id ? 700 : 500 }}>{p.name}</span>{' '}
                      <span style={{ fontSize: 11, color: 'var(--ds-text-3)' }}>{KIND_WORDS[p.kind]}{p.retired ? ', retired' : ''}</span>
                      <span style={{ display: 'block', fontSize: 11, color: 'var(--ds-text-2)' }}>
                        {[p.drivers.length ? `${p.drivers.length} ${p.drivers.length === 1 ? 'driver' : 'drivers'}` : 'no drivers', p.steps.length ? `${p.steps.length} ${p.steps.length === 1 ? 'step' : 'steps'}` : null, p.made.length ? `${p.made.length} made here` : null,
                          t.cost != null ? `${usd(t.cost)}, ${Number(t.kg ?? 0).toLocaleString('en-US', { maximumFractionDigits: 1 })} kg in the year` : null].filter(Boolean).join(' · ')}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
            {!tree.length && <p style={{ fontSize: 13, color: 'var(--ds-text-2)' }}>No line, stage or step on the map yet. Add the first one below.</p>}
            <AddPlace plant={plant} busy={busy} onAdd={async (body, name) => { const out = await act('/places', body, `${name} is on the map.`); if (out?.made) onPick(String(out.made)) }} />
          </div>
          <div data-testid="place-editor">
            {place
              ? <PlaceEditor key={place.id} place={place} plant={plant} busy={busy} act={act} onClose={() => onPick(null)} />
              : <p style={{ fontSize: 13, color: 'var(--ds-text-2)', margin: 0 }}>Pick a place to see and change what it carries: the power its machines draw and the people's rates per hour of a step there, what each piece through it uses, and what it draws all year with no step (lighting, heating). The steps done there and what they carry in the year show with it.</p>}
          </div>
        </div>
      </div>

      <BillsCheck bills={plant.bills} year={plant.year} />
      <Unplaced plant={plant} />
    </div>
  )
}

/** Add a place: its name, its kind, and the place it sits under (the site, or a place of a higher kind). */
function AddPlace({ plant, busy, onAdd }: { plant: PlantModel; busy: boolean; onAdd: (body: Record<string, unknown>, name: string) => void }) {
  const [name, setName] = useState('')
  const [kind, setKind] = useState<string>('line')
  const [under, setUnder] = useState('')
  const parents = plant.places.filter((p) => p.kind !== 'site' && !p.retired && (RANK[p.kind] ?? 9) < (RANK[kind] ?? 0))
  useEffect(() => { if (under && !parents.some((p) => p.id === under)) setUnder('') }, [kind]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--ds-border-subtle)' }} data-testid="add-place">
      <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Add a place</div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <Field label="Name" value={name} onChange={setName} width={150} placeholder="Machining" />
        <label className="ds-field"><span className="ds-field-label">It is a</span>
          <select className="ds-input" style={{ width: 110 }} value={kind} onChange={(e) => setKind(e.target.value)}>
            {KINDS.map((k) => <option key={k} value={k}>{KIND_WORDS[k]}</option>)}
          </select></label>
        <label className="ds-field"><span className="ds-field-label">Under</span>
          <select className="ds-input" style={{ width: 150 }} value={under} onChange={(e) => setUnder(e.target.value)}>
            <option value="">the site</option>
            {parents.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>
        <Button size="small" busy={busy} disabled={!name.trim()} onClick={() => { onAdd({ name: name.trim(), kind, parentId: under ? Number(under) : null }, name.trim()); setName('') }}>Save place</Button>
      </div>
    </div>
  )
}

function PlaceEditor({ place, plant, busy, act, onClose }: {
  place: MapPlace; plant: PlantModel; busy: boolean
  act: (path: string, body: Record<string, unknown>, said: string) => Promise<any>
  onClose: () => void
}) {
  const isSite = place.kind === 'site'
  const [name, setName] = useState(place.name)
  const [kind, setKind] = useState(place.kind)
  const [under, setUnder] = useState(place.parentId && plant.places.find((p) => p.id === place.parentId)?.kind !== 'site' ? place.parentId : '')
  const [history, setHistory] = useState<any | null>(null)
  const [historyError, setHistoryError] = useState<string | null>(null)
  // A place cannot sit under itself or anything inside it; it sits under the site or a place of a higher kind.
  const inside = useMemo(() => {
    const out = new Set<string>([place.id])
    let grew = true
    while (grew) { grew = false; for (const p of plant.places) if (p.parentId && out.has(p.parentId) && !out.has(p.id)) { out.add(p.id); grew = true } }
    return out
  }, [place.id, plant.places])
  const parents = plant.places.filter((p) => p.kind !== 'site' && !p.retired && !inside.has(p.id) && (RANK[p.kind] ?? 9) < (RANK[kind] ?? 0))
  const changed = name.trim() !== place.name || kind !== place.kind || (under || null) !== (place.parentId && plant.places.find((p) => p.id === place.parentId)?.kind !== 'site' ? place.parentId : null)
  const t = placeTotal(place)
  const rated = place.figures.filter((f) => f.rate && f.cost != null)
  const rateCost = rated.length ? rated.reduce((a, f) => a + Number(f.cost), 0).toFixed(2) : null
  const showHistory = async () => {
    setHistoryError(null)
    try { setHistory(await ws.get(`/plant-map/places/${place.id}/history`)) } catch (e: any) { setHistoryError(e.message) }
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 8 }}>
        <h3 style={{ fontSize: 15, margin: 0, flex: 1 }}>{place.name} <span style={{ fontSize: 12, fontWeight: 400, color: 'var(--ds-text-2)' }}>{isSite ? 'the site' : `${KIND_WORDS[place.kind]}${place.path.length > 1 ? `, in ${[...place.path].reverse().slice(1).join(' › ') || place.path[0]}` : ''}`}{place.retired ? ', retired' : ''}</span></h3>
        <Button size="small" onClick={onClose}>Close</Button>
      </div>
      {t.cost != null && <p style={{ fontSize: 13, margin: '0 0 8px' }}>In {plant.year}: <Num v={t.cost} unit="$" dp={2} /> and <Num v={t.kg} dp={3} /> kg CO2e carried here{rateCost != null ? <>, <Num v={rateCost} unit="$" dp={2} /> of it in rates (people's time, which no bill meters)</> : null}.</p>}

      {!isSite && !place.retired && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }} data-testid="place-edit">
          <Field label="Name" value={name} onChange={setName} width={150} />
          <label className="ds-field"><span className="ds-field-label">It is a</span>
            <select className="ds-input" style={{ width: 110 }} value={kind} onChange={(e) => setKind(e.target.value as MapPlace['kind'])}>
              {KINDS.map((k) => <option key={k} value={k}>{KIND_WORDS[k]}</option>)}
            </select></label>
          <label className="ds-field"><span className="ds-field-label">Under</span>
            <select className="ds-input" style={{ width: 150 }} value={under ?? ''} onChange={(e) => setUnder(e.target.value)}>
              <option value="">the site</option>
              {parents.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></label>
          <Button size="small" busy={busy} disabled={!changed || !name.trim()} onClick={() => act(`/places/${place.id}`, { name: name.trim(), kind, parentId: under ? Number(under) : null }, `${name.trim()} is changed.`)}>Save changes</Button>
          <Button size="small" variant="danger" busy={busy} onClick={() => act(`/places/${place.id}/retire`, {}, `${place.name} is retired from the map; its history is kept.`)}>Retire</Button>
        </div>
      )}
      {place.retired && <div style={{ marginBottom: 12 }}><Button size="small" busy={busy} onClick={() => act(`/places/${place.id}/restore`, {}, `${place.name} is back on the map.`)}>Restore it</Button></div>}

      <div style={{ fontSize: 12, fontWeight: 600, margin: '4px 0' }}>What it carries</div>
      <Table head={['Driver', 'Basis', 'How much', 'Where it comes from', '']} empty="No drivers: the steps here carry nothing yet, so this place's bills are shared by units made." rows={place.drivers.map((d) => [
        d.label, BASIS_WORDS[d.basis] ?? d.basis, driverWords(d),
        <span key="s" style={{ fontSize: 12 }}>{d.source.url ? <a className="ds-link" href={d.source.url} target="_blank" rel="noreferrer">{sourceWords(d.source)}</a> : sourceWords(d.source)}</span>,
        place.retired ? '' : <Button key="e" size="small" busy={busy} onClick={() => act(`/drivers/${d.id.replace(/^d/, '')}/end`, {}, `${d.label} is ended at ${place.name}; it stays in the history.`)}>End</Button>,
      ])} />
      {!place.retired && <SetDriver place={place} plant={plant} busy={busy} act={act} />}

      {place.steps.length > 0 && (
        <>
          <div style={{ fontSize: 12, fontWeight: 600, margin: '14px 0 4px' }}>Steps done here</div>
          <Table head={['Product', 'Step', 'Time per one made']} rows={place.steps.map((s) => [
            <Link key="p" className="ds-link" href={`/w/products/${s.productId}`}>{s.product}</Link>, `${s.seq} ${s.name}`,
            s.time == null ? <span key="t" style={{ color: 'var(--ds-rust, #a0522d)' }}>not given: the step carries nothing until it has a time</span> : `${Number(s.time).toLocaleString('en-US', { maximumFractionDigits: 6 })} ${s.timeUnit}`,
          ])} />
        </>
      )}
      {place.made.length > 0 && <p style={{ fontSize: 13, margin: '10px 0 0' }}>Made here: {place.made.map((m, i) => <span key={m.productId}>{i ? ', ' : ''}<Link className="ds-link" href={`/w/products/${m.productId}`}>{m.product}</Link></span>)}.</p>}

      {place.figures.length > 0 && (
        <>
          <div style={{ fontSize: 12, fontWeight: 600, margin: '14px 0 4px' }}>What it carries in {plant.year}</div>
          <Table head={['Driver', 'Quantity', 'Cost', 'kg CO2e', 'From']} rows={place.figures.map((f) => [
            <span key="l">{f.label}{f.standing ? <span style={{ fontSize: 11, color: 'var(--ds-text-2)' }}> (standing, no step)</span> : null}{f.rate ? <span style={{ fontSize: 11, color: 'var(--ds-text-2)' }}> (a rate: money, no impact, not on a bill)</span> : null}{f.notCounted.length ? <span style={{ display: 'block', fontSize: 11, color: 'var(--ds-rust, #a0522d)' }}>{f.notCounted.join('; ')}</span> : null}</span>,
            <Num key="q" v={f.quantity} unit={f.unit} />, <Num key="c" v={f.cost} unit="$" dp={2} />, <Num key="k" v={f.kg} dp={3} />,
            <span key="b" style={{ fontSize: 12 }}>{f.standing ? 'the year' : f.by.map((b) => `${b.product}: ${Number(b.units).toLocaleString('en-US')} made × ${Number(b.perOne).toLocaleString('en-US', { maximumFractionDigits: 6 })} ${f.unit}`).join('; ')}</span>,
          ])} />
        </>
      )}

      <div style={{ marginTop: 12 }}>
        {history ? <History h={history} /> : <Button size="small" onClick={showHistory}>Show its history</Button>}
        {historyError && <Problem error={historyError} onClose={() => setHistoryError(null)} />}
      </div>
    </div>
  )
}

/** Set a driver: a resource from the Library (how much, in a unit) or a rate (money), per hour, per piece or per year. */
function SetDriver({ place, plant, busy, act }: { place: MapPlace; plant: PlantModel; busy: boolean; act: (path: string, body: Record<string, unknown>, said: string) => Promise<any> }) {
  const blank = { basis: 'hour', label: '', is: 'resource', itemId: '', quantity: '', unit: '', amount: '', currency: 'USD', source: '', sourceKind: 'typed', sourceYear: '', sourceUrl: '' }
  const [d, setD] = useState(blank)
  const set = (x: Partial<typeof blank>) => setD((v) => ({ ...v, ...x }))
  const items = plant.library.filter((i) => ['energy', 'labour', 'charge', 'consumable', 'material'].includes(i.category))
  const ready = d.label.trim() && d.source.trim() && (d.is === 'resource' ? d.itemId && d.quantity.trim() && d.unit.trim() : d.amount.trim() && d.basis !== 'year')
  const save = async () => {
    const body: Record<string, unknown> = { basis: d.basis, label: d.label.trim(), source: d.source.trim(), sourceKind: d.sourceKind, ...(d.sourceYear ? { sourceYear: d.sourceYear } : {}), ...(d.sourceUrl ? { sourceUrl: d.sourceUrl } : {}) }
    if (d.is === 'resource') Object.assign(body, { itemId: d.itemId, quantity: d.quantity.trim(), unit: d.unit.trim() })
    else Object.assign(body, { amount: d.amount.trim(), currency: d.currency })
    const out = await act(`/places/${place.id}/drivers`, body, `${d.label.trim()} is set at ${place.name}.`)
    if (out) setD(blank)
  }
  return (
    <div style={{ marginTop: 8, padding: 10, border: '1px solid var(--ds-border-subtle)', borderRadius: 6 }} data-testid="set-driver">
      <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Set a driver <span style={{ fontWeight: 400, color: 'var(--ds-text-2)' }}>(the same name and basis replaces the current one; the old one stays in the history)</span></div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <Field label="Name" value={d.label} onChange={(v) => set({ label: v })} width={140} placeholder="Machine power" />
        <label className="ds-field"><span className="ds-field-label">Basis</span>
          <select className="ds-input" style={{ width: 190 }} value={d.basis} onChange={(e) => set({ basis: e.target.value })}>
            {Object.entries(BASIS_WORDS).map(([k, w]) => <option key={k} value={k}>{w}</option>)}
          </select></label>
        <label className="ds-field"><span className="ds-field-label">It is</span>
          <select className="ds-input" style={{ width: 170 }} value={d.is} onChange={(e) => set({ is: e.target.value })}>
            <option value="resource">a resource from the Library</option>
            <option value="rate" disabled={d.basis === 'year'}>a rate in money</option>
          </select></label>
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 6 }}>
        {d.is === 'resource' ? (
          <>
            <label className="ds-field"><span className="ds-field-label">Item</span>
              <select className="ds-input" style={{ width: 180 }} value={d.itemId} onChange={(e) => { const it = items.find((i) => i.id === e.target.value); set({ itemId: e.target.value, unit: d.unit || it?.unit || '' }) }}>
                <option value="">pick an item</option>
                {items.map((i) => <option key={i.id} value={i.id}>{i.name}{i.unit ? ` (per ${i.unit})` : ''}</option>)}
              </select></label>
            <Field label="How much" value={d.quantity} onChange={(v) => set({ quantity: v })} width={90} />
            <Field label="Unit" value={d.unit} onChange={(v) => set({ unit: v })} width={70} placeholder="kWh" />
          </>
        ) : (
          <>
            <Field label="Rate" value={d.amount} onChange={(v) => set({ amount: v })} width={90} placeholder="26.38" />
            <Field label="Currency" value={d.currency} onChange={(v) => set({ currency: v.toUpperCase() })} width={60} />
          </>
        )}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 6 }}>
        <Field label="Where it comes from" value={d.source} onChange={(v) => set({ source: v })} width={200} placeholder="nameplate, meter, time study, BLS" />
        <label className="ds-field"><span className="ds-field-label">Kind</span>
          <select className="ds-input" style={{ width: 190 }} value={d.sourceKind} onChange={(e) => set({ sourceKind: e.target.value })}>
            {SOURCE_KINDS.map(([k, w]) => <option key={k} value={k}>{w}</option>)}
          </select></label>
        <Field label="Year" value={d.sourceYear} onChange={(v) => set({ sourceYear: v })} width={60} />
        <Field label="Link (optional)" value={d.sourceUrl} onChange={(v) => set({ sourceUrl: v })} width={160} />
        <Button size="small" variant="primary" busy={busy} disabled={!ready} disabledReason={d.basis === 'year' && d.is === 'rate' ? 'A rate per year reaches no product: set it per hour or per piece' : !ready ? 'Give its name, how much and where it comes from' : undefined} onClick={save}>Save driver</Button>
      </div>
    </div>
  )
}

function History({ h }: { h: { events: any[]; drivers: any[] } }) {
  const at = (iso: string) => new Date(iso).toLocaleString('en-US', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
  return (
    <div data-testid="place-history">
      <div style={{ fontSize: 12, fontWeight: 600, margin: '4px 0' }}>Its history</div>
      <Table head={['When', 'What', 'Who']} rows={h.events.map((e) => [at(e.at), `${e.action}${e.before ? `: ${e.before}` : ''}${e.after ? ` → ${e.after}` : ''}${e.note ? ` ("${e.note}")` : ''}`, e.by ?? ''])} empty="No change recorded." />
      <Table head={['Driver', 'How much', 'Set', 'Ended']} rows={h.drivers.map((d) => [
        `${d.label}, ${BASIS_WORDS[d.basis] ?? d.basis}`,
        d.item ? `${d.quantity} ${d.unit} of ${d.item}` : `${d.amount} ${d.currency}`,
        `${at(d.addedAt)}${d.addedBy ? ` by ${d.addedBy}` : ''}`,
        d.endedAt ? `${at(d.endedAt)}${d.endedBy ? ` by ${d.endedBy}` : ''}` : 'current',
      ])} empty="No driver has been set here." />
    </div>
  )
}

/** One figure of the bills check: the quantity in the bills' unit, the dollars, the kg CO2e. */
function Cell({ x, unit }: { x: BillRow['metered']; unit: string | null }) {
  return (
    <span style={{ display: 'grid', fontSize: 12, lineHeight: 1.5 }}>
      {x.quantity != null ? <span><Num v={x.quantity} unit={unit ?? undefined} /></span> : <span style={{ color: 'var(--ds-text-3)' }}>–</span>}
      <span><Num v={x.cost} unit="$" dp={2} /></span>
      <span><Num v={x.kg} dp={3} /> kg</span>
    </span>
  )
}

/** The bills check (doc 14 R2): per place whose bills meter it, per carrier, metered against what is carried. */
function BillsCheck({ bills, year }: { bills: BillCheck[]; year: number | null }) {
  return (
    <div className="ds-card ds-card-pad" data-testid="bills-check" id="bills-check">
      <h2 style={{ fontSize: 15, margin: '0 0 4px' }}>The bills check</h2>
      <p style={{ fontSize: 12, color: 'var(--ds-text-2)', margin: '0 0 8px' }}>
        What the bills meter, set against what the steps carry (units made in the year × each step's time × its place's drivers) and the standing load
        (each place's per-year drivers). The gap is what neither explains; it is shown, never scaled into the drivers.
        The standing load and the gap together are shared over the products by units made.
      </p>
      {!bills.length && <p style={{ fontSize: 13, color: 'var(--ds-text-2)', margin: 0 }}>{year == null ? 'No bill is in the records yet.' : `No bill is in ${year} yet, or no place carries anything to set against it.`}</p>}
      {bills.map((b) => (
        <div key={`${b.placeId}-${b.year}`} style={{ marginTop: 10 }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>{b.place}, {b.year}</div>
          <Table head={['Carrier', 'Metered (the bills)', 'Carried by the steps', 'Standing load', 'Gap']} rows={b.rows.map((r) => [
            <span key="w">{r.word}{r.notes.length ? <span style={{ display: 'block', fontSize: 11, color: 'var(--ds-text-2)', maxWidth: 260 }}>{r.notes.join('; ')}</span> : null}</span>,
            <Cell key="m" x={r.metered} unit={r.unit} />, <Cell key="c" x={r.carried} unit={r.unit} />, <Cell key="s" x={r.standing} unit={r.unit} />, <Cell key="g" x={r.gap} unit={r.unit} />,
          ])} />
          <p style={{ fontSize: 12, margin: '4px 0 0' }}>
            The steps carry <Num v={b.carriedCost} unit="$" dp={2} /> and <Num v={b.carriedKg} dp={3} /> kg; the rest, <Num v={b.sharedCost} unit="$" dp={2} /> and <Num v={b.sharedKg} dp={3} /> kg, is shared by units made.
            {b.notes.length ? ` ${b.notes.join(' ')}` : ''}
          </p>
        </div>
      ))}
    </div>
  )
}

/** Fault 16: the products the map does not place, with what the records say was made of them. */
function Unplaced({ plant }: { plant: PlantModel }) {
  if (!plant.unplaced.length) {
    return plant.products.length ? <p style={{ fontSize: 13, color: 'var(--ds-text-2)', margin: 0 }} data-testid="unplaced-products">Every product is on the map: its steps are at places, or it says where it is made.</p> : null
  }
  return (
    <div className="ds-card ds-card-pad" data-testid="unplaced-products">
      <h2 style={{ fontSize: 15, margin: '0 0 4px' }}>Products not on the map</h2>
      <p style={{ fontSize: 12, color: 'var(--ds-text-2)', margin: '0 0 8px' }}>No step of these is at a place and none says where it is made, so they take only their share of the bills by units made. On a product's page, put its steps at places or say where it is made.</p>
      <Table head={['Product', 'Made in the year', 'Why']} rows={plant.unplaced.map((u) => [
        <Link key="p" className="ds-link" href={`/w/products/${u.productId}`}>{u.product}</Link>,
        u.units != null ? `${Number(u.units).toLocaleString('en-US')} ${u.unit ?? '(no unit given)'}` : 'not in the records',
        u.why,
      ])} />
    </div>
  )
}
