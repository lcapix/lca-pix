'use client'

// Many parts weighed at once from 3D (STEP) files: one file of a whole assembly, or a file for each part (her yes of
// 2026-12-30). The files are read here, in the browser, and never sent; only names and volumes are. Which body is which part
// is suggested and looked at by the person, who says once what each group is made of. Nothing is picked for them.

import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { Material, NOTHING, pickOf, type Said } from '@/components/lcapix/records/part-shape'
import { matchShapes, type FileIn, type PartIn } from '@/lib/shapes/match'
import type { ReadAsk, ReadSaid } from '@/lib/shapes/read-worker'
import { cm3, kilograms, picked, saidCm3, saidGrams, weigh } from '@/lib/shapes/weigh'
import { useHold } from './side-form'
import { Problem, Why, ws } from './ws'

/** weighed: it has a weight already. Its shape is still known by it, so it does not come back as one nobody knows. */
export interface Unweighed extends PartIn { material: string | null; weighed?: boolean }
type Read = Extract<ReadSaid, { ok: true }>
type Unit = NonNullable<ReadAsk['unit']>
interface Dropped { key: string; file: File; state: 'waiting' | 'reading' | 'unit' | 'no' | 'read'; why?: string; read?: Read; unit?: Unit }
interface Row { key: string; part: Unweighed; file: number; bodies: number[]; pieces: number; volumeMm3: string; why: string; sure: boolean; group: string }

const UNITS: Array<[Unit, string]> = [['mm', 'Millimeters'], ['cm', 'Centimeters'], ['m', 'Meters'], ['inch', 'Inches']]
const quiet = { fontSize: 13, color: 'var(--ds-text-2)', margin: 0 } as const
const stack = (gap: number) => ({ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap }) as const
const many = (n: number, one: string) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`
/** A material said in a part's name, when its own line says none. */
const IN_NAME = /\b(alu(?:mini?um)?|stainless(?: steel)?|steels?|brass|bronze|copper|titanium|carbon fib(?:er|re)|nylon|abs|pla|petg|tpu|asa|pom|acetal|delrin|hdpe|rubber|silicone|mdf|plywood)\b/i
const saysMade = (p: Unweighed): string => (p.material?.trim() || IN_NAME.exec(p.name)?.[1] || '').replace(/^alu$/i, 'aluminum').replace(/^aluminium/i, 'aluminum').replace(/^steels$/i, 'steel').toLowerCase()
const sizeWords = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(0)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

function ask(worker: Worker, file: File, unit: Unit | undefined, id: number): Promise<ReadSaid> {
  return new Promise((done) => {
    worker.onmessage = (e: MessageEvent<ReadSaid>) => { if (e.data.id === id) done(e.data) }
    worker.onerror = (e) => { e.preventDefault(); done({ id, ok: false, needsUnit: false, why: 'It could not be read in this browser.' }) }
    worker.postMessage({ id, file, unit } satisfies ReadAsk)
  })
}

export function WeighFrom3D({ parts, blocked, onSaved }: { parts: Unweighed[]; blocked: boolean; onSaved: (words: string) => void }) {
  const [files, setFiles] = useState<Dropped[]>([])
  const [off, setOff] = useState<Set<string>>(new Set())
  const [said, setSaid] = useState<Record<string, string>>({})
  const [apart, setApart] = useState<Set<string>>(new Set())
  const [made, setMade] = useState<Record<string, Said>>({})
  const [all, setAll] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const worker = useRef<Worker | null>(null), running = useRef(false), next = useRef(0)
  useEffect(() => () => worker.current?.terminate(), [])

  // One file at a time, in a worker, so the page stays alive.
  useEffect(() => {
    const f = files.find((x) => x.state === 'waiting')
    if (!f || running.current) return
    running.current = true
    worker.current ??= new Worker(new URL('../../../lib/shapes/read-worker.ts', import.meta.url))
    setFiles((l) => l.map((x) => (x.key === f.key ? { ...x, state: 'reading' } : x)))
    ask(worker.current, f.file, f.unit, ++next.current).then((r) => {
      running.current = false
      setFiles((l) => l.map((x): Dropped => (x.key !== f.key ? x : r.ok ? { ...x, state: 'read', read: r } : { ...x, state: r.needsUnit ? 'unit' : 'no', why: r.why })))
    })
  }, [files])
  const drop = (list: FileList | null) => {
    if (!list?.length) return
    setDone(null); setError(null)
    setFiles((l) => [...l, ...[...list].filter((f) => !l.some((x) => x.key === `${f.name}:${f.size}`)).map((f): Dropped => (/\.(step|stp|p21)$/i.test(f.name) ? { key: `${f.name}:${f.size}`, file: f, state: 'waiting' } : { key: `${f.name}:${f.size}`, file: f, state: 'no', why: 'It is not a STEP file (.step or .stp).' }))])
  }

  const read = useMemo(() => files.filter((f) => f.state === 'read'), [files])
  const waiting = files.filter((f) => f.state === 'waiting' || f.state === 'reading'), now = files.find((f) => f.state === 'reading')
  const found = useMemo(() => matchShapes(parts, read.map((f): FileIn => ({ name: f.file.name, bodies: f.read!.bodies, unread: f.read!.unread }))), [parts, read])
  const byId = useMemo(() => new Map(parts.map((p) => [p.itemId, p])), [parts])
  const looseKey = (l: { file: number; bodies: number[] }) => `${read[l.file].key}#${l.bodies[0]}`
  const rows = useMemo((): Row[] => {
    const at = (itemId: string) => (apart.has(itemId) ? `part ${itemId}` : `made ${saysMade(byId.get(itemId)!)}`)
    const taken = new Set(found.matches.map((m) => m.itemId))
    return [
      ...found.matches.filter((m) => !byId.get(m.itemId)!.weighed).map((m): Row => ({ key: `m ${m.itemId}`, part: byId.get(m.itemId)!, file: m.file, bodies: m.bodies, pieces: m.pieces, volumeMm3: m.volumeMm3, why: m.why, sure: m.sure, group: at(m.itemId) })),
      ...found.loose.flatMap((l): Row[] => { const id = said[looseKey(l)]; if (!id || !byId.has(id) || byId.get(id)!.weighed || taken.has(id)) return []; taken.add(id); return [{ key: `l ${looseKey(l)}`, part: byId.get(id)!, file: l.file, bodies: l.bodies, pieces: l.pieces, volumeMm3: l.volumeMm3, why: 'you said so', sure: true, group: at(id) }] }),
    ]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [found, said, apart, byId])
  const had = found.matches.filter((m) => byId.get(m.itemId)!.weighed).length
  const usedIds = new Set([...rows.map((r) => r.part.itemId), ...parts.filter((p) => p.weighed).map((p) => p.itemId)])
  const loose = found.loose.filter((l) => !said[looseKey(l)] || !usedIds.has(said[looseKey(l)]))
  const near = loose.filter((l) => l.named).slice(0, 8), shownLoose = all ? loose : near
  const groups = [...rows.reduce((by, r) => by.set(r.group, [...(by.get(r.group) ?? []), r]), new Map<string, Row[]>()).entries()].sort((a, b) => b[1].length - a[1].length)
  const materialOfGroup = (g: string) => { const p = pickOf(made[g] ?? NOTHING), m = p ? picked(p) : null; return m && typeof m !== 'string' ? { pick: p!, m } : null }
  const ready = rows.filter((r) => !off.has(r.key) && materialOfGroup(r.group))
  const unticked = rows.filter((r) => !off.has(r.key)).length - ready.length
  // A shape named by hand is work too, before its material is said.
  useHold(ready.length > 0 || rows.some((r) => r.key.startsWith('l ')))
  const oneWeighs = (r: Row, density: string) => { const b = { name: null, copies: 1, volumeMm3: r.volumeMm3 }; return weigh([b], [{ name: '', density, source: '', url: null }]).grams }

  const save = async () => {
    setBusy(true); setDone(null)
    try {
      const used = [...new Set(ready.map((r) => r.file))]
      const out = await ws.post('/library/shapes', {
        files: used.map((i) => { const f = read[i].read!; return { name: read[i].file.name, sha256: f.sha256, unit: f.unit, unitSaidBy: f.unitSaidBy, simulated: f.simulated, bodies: f.bodies } }),
        rows: ready.map((r) => ({ itemId: r.part.itemId, file: used.indexOf(r.file), bodies: r.bodies, pieces: r.pieces, material: materialOfGroup(r.group)!.pick, was: null })),
      })
      setError(null); setDone(out.said); setMade({}); onSaved(out.said)
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }

  return (
    <div style={stack(14)} data-testid="weigh-from-3d">
      <div className="wm-drop" data-over={over || undefined} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); drop(e.dataTransfer.files) }}>
        <label className="ds-btn ds-btn--secondary" style={{ cursor: 'pointer' }}>
          Choose 3D files
          <input type="file" multiple accept=".step,.stp,.p21" className="ds-sr-only" onChange={(e) => { drop(e.target.files); e.target.value = '' }} />
        </label>
        <span style={quiet}><strong style={{ color: 'var(--ds-text)' }}>Weigh them from 3D files.</strong> One STEP file of the whole assembly, or one for each part. They are read in your browser and not uploaded; only the parts&apos; names and volumes are kept.</span>
      </div>
      {waiting.length > 0 && <p role="status" style={quiet} data-testid="reading-3d">Reading {now?.file.name ?? waiting[0].file.name}{now ? ` (${sizeWords(now.file.size)})` : ''}{waiting.length > 1 ? `; ${waiting.length - 1} more after it` : ''}. A large assembly can take a minute.</p>}
      {files.filter((f) => f.state === 'unit').map((f) => (
        <div key={f.key} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
          <span><strong>{f.file.name}</strong> does not say what unit it is drawn in.</span>
          <select className="ds-input" aria-label={`Unit of ${f.file.name}`} value="" onChange={(e) => { const unit = e.target.value as Unit; setFiles((l) => l.map((x) => (x.key === f.key ? { ...x, state: 'waiting', unit } : x))) }}><option value="">Choose the unit</option>{UNITS.map(([u, w]) => <option key={u} value={u}>{w}</option>)}</select>
        </div>
      ))}
      {files.some((f) => f.state === 'no') && <Why label={`${many(files.filter((f) => f.state === 'no').length, 'file')} could not be read`} open={!read.length && !waiting.length}>{files.filter((f) => f.state === 'no').map((f) => <p key={f.key} style={{ margin: '0 0 6px' }}><strong>{f.file.name}</strong>: {f.why}</p>)}</Why>}
      {done && <div role="status" className="ds-callout ds-callout--success">{done}</div>}
      <Problem error={error} onClose={() => setError(null)} />

      {read.length > 0 && !waiting.length && (<>
        <p style={{ margin: 0 }} data-testid="found-3d"><strong>{rows.length ? `${many(rows.length, 'part')} found in ${read.length === 1 ? read[0].file.name : many(read.length, 'file')}.` : had ? `${many(had, 'part')} in ${read.length === 1 ? 'this file' : 'these files'} ${had === 1 ? 'has its weight' : 'have their weights'}.` : 'No part of the list was recognized.'}</strong>{rows.length ? <span style={quiet}> Look at each, say what each group is made of, and save. The weight takes a part as solid: one printed with a hollow fill weighs less.</span> : null}</p>
        {groups.map(([g, list]) => {
          const m = materialOfGroup(g), words = g.startsWith('made ') ? g.slice(5) : saysMade(list[0].part)
          const total = m ? list.filter((r) => !off.has(r.key)).reduce((n, r) => n + Number(kilograms(oneWeighs(r, m.m.density))) * Number(r.part.quantity ?? r.pieces), 0) : null
          return (
            <section key={g} className="wm-made" data-testid="made-group" aria-label={words || 'Material not stated'}>
              <div style={{ display: 'flex', gap: '8px 20px', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between' }}>
                <div style={stack(2)}><strong>{g.startsWith('part ') ? list[0].part.name : words ? `Your list says: ${words}` : 'Your list does not say what these are made of'}</strong><span style={quiet}>{many(list.length, 'part')}{total != null ? `, ${total.toLocaleString('en-US', { maximumFractionDigits: 2 })} kg in one product` : ''}</span></div>
                <div style={{ flex: '0 1 340px', minWidth: 0 }}><Material label={list.length === 1 ? 'What it is made of' : `What these ${list.length} are made of`} said={made[g] ?? NOTHING} onChange={(s) => setMade((x) => ({ ...x, [g]: s }))} /></div>
              </div>
              <div className="ds-table-wrap">
                <table className="ds-table">
                  <thead><tr><th>Weigh it</th><th>In the file</th><th>Volume of one</th><th>One weighs</th><th /></tr></thead>
                  <tbody>{list.map((r) => { const list_ = r.part.quantity == null ? null : Number(r.part.quantity); return (
                    <tr key={r.key}>
                      <td><label style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}><input type="checkbox" checked={!off.has(r.key)} onChange={() => setOff((s) => { const n = new Set(s); if (!n.delete(r.key)) n.add(r.key); return n })} /><span>{r.part.name}</span></label></td>
                      <td>{[...new Set(r.bodies.map((i) => read[r.file].read!.bodies[i].name ?? `Body ${i + 1}`))].slice(0, 2).join(', ')}{r.pieces > 1 ? `, ${r.pieces} of them` : ''}<span style={{ display: 'block', fontSize: 12, color: 'var(--ds-text-2)' }}>{r.sure ? '' : 'Check it: '}{r.why}{r.pieces > 1 && list_ != null && list_ !== r.pieces ? `; your list says ${list_}` : ''}</span></td>
                      <td style={{ whiteSpace: 'nowrap' }}>{saidCm3(cm3(r.volumeMm3))} cm³</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{m ? `${saidGrams(oneWeighs(r, m.m.density))} g` : ''}</td>
                      <td>
                        {list.length > 1 && <button type="button" className="ds-link" style={{ display: 'block' }} aria-label={`${r.part.name} is made of something else`} onClick={() => setApart((s) => new Set(s).add(r.part.itemId))}>Made of something else</button>}
                        {r.key.startsWith('l ') && <button type="button" className="ds-link" style={{ display: 'block' }} onClick={() => setSaid((s) => { const n = { ...s }; delete n[r.key.slice(2)]; return n })}>Not this part</button>}
                      </td>
                    </tr>
                  ) })}</tbody>
                </table>
              </div>
            </section>
          )
        })}
        {rows.length > 0 && (
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <Button variant="primary" busy={busy} disabled={busy || blocked || !ready.length} disabledReason={blocked ? 'Save or discard the draft first' : !ready.length ? 'Say what a group is made of first' : undefined} onClick={save}>{ready.length ? `Save ${many(ready.length, 'weight')}` : 'Save the weights'}</Button>
            {ready.length > 0 && unticked > 0 && <span style={quiet}>{many(unticked, 'part')} still {unticked === 1 ? 'needs' : 'need'} a material.</span>}
          </div>
        )}
        {loose.length > 0 && (
          <Why id="loose-3d" label={`${many(loose.length, 'shape')} in the file ${loose.length === 1 ? 'is' : 'are'} no part we recognized`} open={near.length > 0}>
            <div style={stack(8)}>
              <p style={quiet}>Say which part one is, and it joins the list above. Leave the rest.</p>
              <div className="ds-table-wrap">
                <table className="ds-table" data-testid="loose-shapes">
                  <thead><tr><th>In the file</th><th>How many</th><th>Volume of one</th><th>It is</th></tr></thead>
                  <tbody>{shownLoose.map((l) => { const k = looseKey(l), maybe = l.maybe && !usedIds.has(l.maybe) ? byId.get(l.maybe) : null; return (
                    <tr key={k}>
                      <td>{l.name}{read.length > 1 ? <span style={{ display: 'block', fontSize: 12, color: 'var(--ds-text-2)' }}>{read[l.file].file.name}</span> : null}</td>
                      <td>{l.pieces.toLocaleString('en-US')}</td><td style={{ whiteSpace: 'nowrap' }}>{saidCm3(cm3(l.volumeMm3))} cm³</td>
                      <td><select className="ds-input" style={{ maxWidth: 300 }} aria-label={`Which part ${l.name} is`} value="" onChange={(e) => setSaid((s) => ({ ...s, [k]: e.target.value }))}>
                        <option value="">Not said</option>
                        {maybe && <optgroup label="The nearest name"><option value={maybe.itemId}>{maybe.name}{maybe.quantity ? ` (${Number(maybe.quantity)})` : ''}</option></optgroup>}
                        <optgroup label="Parts with no weight">{parts.filter((p) => !usedIds.has(p.itemId) && p !== maybe).map((p) => <option key={p.itemId} value={p.itemId}>{p.name}{p.quantity ? ` (${Number(p.quantity)})` : ''}</option>)}</optgroup>
                      </select></td>
                    </tr>
                  ) })}</tbody>
                </table>
              </div>
              {loose.length > near.length && <button type="button" className="ds-opener" style={{ justifySelf: 'start' }} aria-expanded={all} onClick={() => setAll((x) => !x)}>{all ? 'Show fewer' : `Show all ${loose.length}`}</button>}
            </div>
          </Why>
        )}
        {(found.notes.length > 0 || read.some((f) => f.read!.unread.length > 0)) && (
          <Why id="notes-3d" label="What could not be weighed">
            {found.notes.map((n) => <p key={n} style={{ margin: '0 0 6px' }}>{n}</p>)}
            {read.filter((f) => f.read!.unread.length > 0).map((f) => { const names = [...new Set(f.read!.unread.map((u) => u.name ?? 'a body with no name'))]; return <p key={f.key} style={{ margin: '0 0 6px' }}>{f.file.name}: {many(f.read!.unread.length, 'shape')} could not be measured, because {f.read!.unread.length === 1 ? 'its surface does' : 'their surfaces do'} not close. {names.slice(0, 12).join('; ')}{names.length > 12 ? ` and ${names.length - 12} more` : ''}. Type what those parts weigh.</p> })}
          </Why>
        )}
      </>)}
    </div>
  )
}
