'use client'

// A part's own list (lib/intake/join.ts): a board, a harness or a kit whose parts are on another list. The app puts
// forward what it matched; the person ticks each one that is right, on a new product, or adds one to a product already
// made, as a new version. What is not ticked stays one part. Nothing is joined on its own.

import { useEffect, useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { ws } from '@/components/lcapix/workspace/ws'

interface Choice { fileId: string; part?: string; file: string; name: string; number?: string; lines: number; pieces: number; aside?: string }
interface Preview { lines: number; pieces: number; said: string[]; not?: string }
interface Part { itemId: string; name: string; code: string | null; takes: string | null; inside: number; by: Array<Preview & { choice: Choice; on: 'number' | 'name' }>; board: boolean; keep: boolean }
interface Offers { parts: Part[]; lists: Choice[]; others: Array<{ itemId: string; name: string; code: string | null; takes: string | null }>; waiting: Array<{ file: string; why: string }> }
export interface Join { itemId: string; fileId: string; part?: string; keep?: boolean }

const n = (v: number | string) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 3 })
const many = (v: number, word: string) => `${n(v)} ${word}${v === 1 ? '' : 's'}`
const keyOf = (c: { fileId: string; part?: string }) => `${c.fileId}|${c.part ?? ''}`
const small = { fontSize: 12, color: 'var(--ds-text-2)' } as const
/** "board.xlsx › MOUNT"; one of many on a sheet goes by its own name and number first, as a narrow list shows only the start. */
const titleOf = (c: Choice) => { const file = c.file.replace(/\.csv$/i, ''); return c.part && c.name ? `${c.name}${c.number ? ` (${c.number})` : ''}, on ${file}` : file }
const query = (to: Record<string, string>, j: Join) => new URLSearchParams({ ...to, item: j.itemId, file: j.fileId, ...(j.part ? { part: j.part } : {}), ...(j.keep ? { keep: '1' } : {}) }).toString()

/** The lists to choose from, the part's own matches first; one that is seldom a part's list says why beside it. */
function ListPick({ part, lists, value, label, onPick }: { part: Pick<Part, 'by'> | null; lists: Choice[]; value: string; label: string; onPick: (key: string) => void }) {
  const mine = new Set((part?.by ?? []).map((b) => keyOf(b.choice))), rest = lists.filter((c) => !mine.has(keyOf(c)))
  const option = (c: Choice, on?: string) => <option key={keyOf(c)} value={keyOf(c)}>{`${titleOf(c)} (${many(c.lines, 'line')}${on ? `, same ${on}` : ''}${c.aside ? `, ${c.aside}` : ''})`}</option>
  return (
    <select className="ds-input" style={{ width: '100%' }} aria-label={label} value={value} onChange={(e) => onPick(e.target.value)}>
      <option value="">Choose its list</option>
      {part?.by.length ? <optgroup label="Matched">{part.by.map((b) => option(b.choice, b.on))}</optgroup> : null}
      <optgroup label="Other lists">{rest.map((c) => option(c))}</optgroup>
    </select>
  )
}

/** What joining the chosen list would do, with the list named in full: this is what the person says yes to. */
function What({ p, from }: { p: Preview | null | undefined; from?: Choice }) {
  if (!p) return null
  if (p.not) return <span style={small}>Cannot be joined: {p.not}.</span>
  return <span style={{ fontSize: 13, overflowWrap: 'anywhere' }}>{from && <span style={{ display: 'block', ...small }}>{titleOf(from)}</span>}{many(p.lines, 'line')}, {many(p.pieces, 'piece')} for one{p.said.map((s) => <span key={s} style={{ display: 'block', ...small }}>{s[0].toUpperCase() + s.slice(1)}.</span>)}</span>
}

type Row = { part: Part; pick: string; keep: boolean; ticked: boolean; what?: Preview | null }

/** On a new product from a parts list: each part that may have its own list, with a tick the person sets. */
export function PartLists({ listFileId, name, onChange }: { listFileId: string; name: string; onChange: (joins: Join[]) => void }) {
  const [offers, setOffers] = useState<Offers | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [error, setError] = useState<string | null>(null)
  const to = { list: listFileId, name: name || 'New product' }
  useEffect(() => {
    let live = true
    setOffers(null); setRows([]); setError(null); onChange([])
    ws.get(`/joins?${new URLSearchParams({ list: listFileId })}`).then((o: Offers) => {
      if (!live) return
      setOffers(o)
      // One list matched by number is filled in; two lists with the number, or a name alone, are left for the person to choose.
      setRows(o.parts.filter((p) => !(p.by.length && p.by.every((b) => b.not))).map((part) => {
        const by = part.by.filter((b) => b.on === 'number' && !b.not), one = by.length === 1 ? by[0] : null
        return { part, pick: one ? keyOf(one.choice) : '', keep: part.keep, ticked: false, what: one }
      }))
    }).catch((e) => { if (live) setError(e.message) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listFileId])
  const joinOf = (r: Row): Join => { const [fileId, part] = [r.pick.slice(0, r.pick.indexOf('|')), r.pick.slice(r.pick.indexOf('|') + 1)]; return { itemId: r.part.itemId, fileId, ...(part ? { part } : {}), ...(r.keep ? { keep: true } : {}) } }
  const put = (next: Row[]) => { setRows(next); onChange(next.filter((r) => r.ticked && r.pick && r.what && !r.what.not).map(joinOf)) }
  const change = (i: number, patch: Partial<Row>) => {
    const row = { ...rows[i], ...patch }
    // Another list, or the bare board kept or not, is another match: it is confirmed again.
    if (patch.pick !== undefined || patch.keep !== undefined) { row.ticked = false; row.what = null }
    const next = rows.map((r, k) => (k === i ? row : r))
    put(next)
    if ((patch.pick !== undefined || patch.keep !== undefined) && row.pick) {
      ws.get(`/joins?${query(to, joinOf(row))}`).then((what: Preview) => setRows((now) => now.map((r, k) => (k === i && r.pick === row.pick && r.keep === row.keep ? { ...r, what } : r)))).catch((e) => setError(e.message))
    }
  }
  if (error) return <p role="alert" style={{ ...small, width: '100%', margin: 0 }}>{error}</p>
  if (!offers) return <p style={{ ...small, width: '100%', margin: 0 }}>Looking for parts with a list of their own.</p>
  const already = offers.parts.filter((p) => p.by.length && p.by.every((b) => b.not)), usable = offers.lists.some((c) => !c.aside)
  if (!already.length && !offers.waiting.length && !usable) return null
  const ticked = rows.filter((r) => r.ticked).length
  return (
    <div style={{ width: '100%' }} data-testid="part-lists">
      <h3 style={{ fontSize: 14, margin: '4px 0 2px' }}>Parts with a list of their own</h3>
      {usable && <p style={{ ...small, margin: '0 0 8px' }}>{rows.length ? 'Tick each match that is right, and its parts go inside it. A part you do not tick stays one part.' : 'No part here matches another list. If one has its own, choose it below.'}</p>}
      {rows.length > 0 && (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {rows.map((r, i) => (
            <li key={r.part.itemId} data-testid="part-list-row" data-item={r.part.itemId} style={{ padding: '10px 0', borderTop: '1px solid var(--ds-border-subtle)', display: 'grid', gridTemplateColumns: '20px minmax(0, 1fr)', columnGap: 8, rowGap: 6 }}>
              <input id={`join-${i}`} type="checkbox" style={{ marginTop: 3 }} checked={r.ticked} disabled={!r.pick || !r.what || !!r.what.not} onChange={(e) => change(i, { ticked: e.target.checked })} />
              <label htmlFor={`join-${i}`} style={{ fontSize: 13 }}><strong>{r.part.name}</strong><span style={{ display: 'block', ...small }}>{[r.part.code, r.part.takes ? `${n(r.part.takes)} in the product` : null, r.part.inside ? `${many(r.part.inside, 'part')} inside now` : null].filter(Boolean).join(' · ')}</span></label>
              <div style={{ gridColumn: 2, display: 'grid', gap: 4 }}>
                <ListPick part={r.part} lists={offers.lists} value={r.pick} label={`The list of ${r.part.name}`} onPick={(pick) => change(i, { pick })} />
                {r.part.board && r.pick && <label style={{ display: 'flex', gap: 6, alignItems: 'baseline', ...small }}><input type="checkbox" checked={r.keep} onChange={(e) => change(i, { keep: e.target.checked })} />This line is the bare board: keep it as one of the parts</label>}
                {r.pick && r.what === null ? <span style={small}>Working it out.</span> : <What p={r.what} from={offers.lists.find((c) => keyOf(c) === r.pick)} />}
              </div>
            </li>
          ))}
        </ul>
      )}
      {usable && offers.others.length > 0 && (
        <select className="ds-input" style={{ width: '100%', marginTop: 8 }} aria-label="Another part with a list of its own" value="" onChange={(e) => {
          const o = offers.others.find((x) => x.itemId === e.target.value)
          if (o && !rows.some((r) => r.part.itemId === o.itemId)) put([...rows, { part: { ...o, inside: 0, by: [], board: /\b(pcb|board)\b/i.test(o.name), keep: false }, pick: '', keep: false, ticked: false }])
        }}>
          <option value="">Another part has its own list</option>
          {offers.others.filter((o) => !rows.some((r) => r.part.itemId === o.itemId)).map((o) => <option key={o.itemId} value={o.itemId}>{o.name}{o.code ? ` (${o.code})` : ''}</option>)}
        </select>
      )}
      {ticked > 0 && <p role="status" style={{ fontSize: 13, margin: '8px 0 0' }} data-testid="part-lists-said">{many(ticked, 'list')} to join when the product is made.</p>}
      {already.length > 0 && <p style={{ ...small, margin: '8px 0 0' }} data-testid="part-lists-already">Shown with {already.length === 1 ? 'its' : 'their'} parts already, so nothing to join: {already.map((p) => p.name).join(', ')}.</p>}
      <Waiting list={offers.waiting} />
    </div>
  )
}

function Waiting({ list }: { list: Offers['waiting'] }) {
  if (!list.length) return null
  return <details style={{ ...small, marginTop: 8 }}><summary style={{ cursor: 'pointer' }}>{many(list.length, 'parts list')} not offered yet: open {list.length === 1 ? 'it' : 'each'} on Records first</summary><ul style={{ margin: '4px 0 0 16px' }}>{list.map((w) => <li key={w.file}>{w.file}: {w.why}</li>)}</ul></details>
}

/** On a product already made: one part's own list, added as a new version when the person saves it. */
export function AddPartsFromList({ productId, itemId, name, draft, busy, act, onClose }: { productId: string; itemId: string; name: string; draft: boolean; busy: boolean; act: (path: string, body: Record<string, unknown>) => Promise<any>; onClose: () => void }) {
  const [offers, setOffers] = useState<Offers | null>(null)
  const [pick, setPick] = useState('')
  const [keep, setKeep] = useState(false)
  const [what, setWhat] = useState<Preview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const part = offers?.parts.find((p) => p.itemId === itemId) ?? null
  const join: Join = { itemId, fileId: pick.slice(0, pick.indexOf('|')), ...(pick.slice(pick.indexOf('|') + 1) ? { part: pick.slice(pick.indexOf('|') + 1) } : {}), ...(keep ? { keep: true } : {}) }
  useEffect(() => {
    let live = true
    ws.get(`/joins?${new URLSearchParams({ product: productId })}`).then((o: Offers) => {
      if (!live) return
      setOffers(o)
      const p = o.parts.find((x) => x.itemId === itemId), by = p?.by.filter((b) => b.on === 'number' && !b.not) ?? []
      setKeep(!!p?.keep)
      if (by.length === 1) setPick(keyOf(by[0].choice))
    }).catch((e) => { if (live) setError(e.message) })
    return () => { live = false }
  }, [productId, itemId])
  useEffect(() => {
    let live = true
    setWhat(null)
    if (pick) ws.get(`/joins?${query({ product: productId }, join)}`).then((w) => { if (live) setWhat(w) }).catch((e) => { if (live) setError(e.message) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick, keep, productId, itemId])
  return (
    <div style={{ marginTop: 6, display: 'grid', gap: 6 }} data-testid="add-parts-from-list">
      {error && <p role="alert" style={{ ...small, margin: 0 }}>{error}</p>}
      {!offers && !error && <span style={small}>Looking through the parts lists.</span>}
      {offers && !offers.lists.length && <span style={small}>No other parts list is confirmed yet: drop it on Records first.</span>}
      {offers && offers.lists.length > 0 && <ListPick part={part} lists={offers.lists} value={pick} label={`The list of ${name}`} onPick={setPick} />}
      {part?.board && pick && <label style={{ display: 'flex', gap: 6, alignItems: 'baseline', ...small }}><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />This line is the bare board: keep it as one of the parts</label>}
      {pick && !what && !error && <span style={small}>Working it out.</span>}
      <What p={what} from={offers?.lists.find((c) => keyOf(c) === pick)} />
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <Button size="small" variant="primary" busy={busy} disabled={draft || !pick || !what || !!what.not} disabledReason={draft ? 'Save or discard the open draft first' : undefined} onClick={async () => { if (await act('/join', { ...join })) onClose() }}>Save as a new version</Button>
        <button type="button" className="ds-link" onClick={onClose}>Cancel</button>
      </div>
      {offers && <Waiting list={offers.waiting} />}
    </div>
  )
}
