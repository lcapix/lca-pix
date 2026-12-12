'use client'

// Site: Plant map. The plant drawn from its own files: the agent proposes where each name the files print goes (a
// line, an area, a work centre, a station, a product made here, an energy stream), only the names go to it, and a person
// accepts or rejects each proposal once, then saves. Nothing is kept until Save; Enter never saves.

import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { ResponsiveContainer, Sankey, Tooltip } from 'recharts'
import { Button } from '@/components/lcapix/ds'
import { Field, Pad, Problem, Question, Table, Why, usd, useWs, ws } from '@/components/lcapix/workspace/ws'
import type { Drawing } from '@/lib/agent/drawing'
import type { Tier } from '@/lib/agent/payload'
import type { ProposalRow, RunRow } from '@/lib/agent/store'
import type { PlantModel } from '@/lib/plant/map'
import type { WasteStream } from '@/lib/plant/waste'
import { KIND_WORDS, PlantMap, printedAt } from './plant-map'
import { PlantModelPanel } from './plant-model'
import { tierMap, type TierMap } from '@/lib/plant/tier-map'
import { movedLine, whatMoved, type Moved } from '@/lib/plant/moved'
import type { Ledger } from '@/lib/workspace/ledger'

interface MapState {
  question: string
  configured: boolean
  namesReady: number
  namesByKind: Record<string, number>
  failed: { at: string; why: string | null } | null
  canAsk: boolean
  run: (RunRow & { costUsd: string | null }) | null
  proposals: ProposalRow[]
  drawing: Drawing
  dropped?: Array<{ name: string; why: string; invented: boolean }>
  /** Right after asking: the names its first answer left out, asked about once more, and what still is not answered. */
  asked?: { again: string[]; stillLeftOut: string[]; retryFailed: string | null }
  saved?: { accepted: number; rejected: number; places: number }
  /** R2: the plant's own model: its places with their drivers and figures, the bills check, the products not placed. */
  plant?: PlantModel
  /** R6.8: whether this person may shape the map (the owner or an admin); the accountant keeps its cost accounting. */
  may_shape?: boolean
}
const OWNER_SHAPES = "The company's owner or an admin maps the plant"
interface Choice { accept: boolean | null; reason: string; tier: Tier | ''; parent: number | null }

const PLACE: Tier[] = ['line', 'stage', 'operation', 'task']
const RANK: Partial<Record<Tier, number>> = { line: 1, stage: 2, operation: 3, task: 4 }
const TIER_WORDS: Record<Tier, string> = {
  line: 'a line', stage: 'an area of a line', operation: 'a work centre', task: 'a station in a work centre',
  product: 'a product made here', energy: 'energy into the site', not_drawn: 'not on the map',
}
const KIND_PLURAL: Record<string, [string, string]> = {
  work_centre: ['work centre', 'work centres'], line: ['line', 'lines'], step: ['step', 'steps'], operation: ['operation', 'operations'],
  product: ['product', 'products'], energy: ['energy stream', 'energy streams'],
}
/** "3 work centres, 5 operations and 6 products". */
function namedWords(by: Record<string, number>): string {
  const parts = Object.keys(KIND_PLURAL).filter((k) => by[k]).map((k) => `${by[k]} ${KIND_PLURAL[k][by[k] === 1 ? 0 : 1]}`)
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] ?? 'nothing'
}
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-US', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')

export function PlantMapPage() {
  const { data, setData, error, setError, reload } = useWs<MapState>('/plant-map')
  // The tier map's figures read the Site ledger (every dollar's line) beside the map's own model; it reloads when the map changes.
  const site = useWs<{ ledger?: Ledger | null }>('/site')
  const tier = useMemo(() => tierMap(site.data?.ledger ?? null, data?.plant ?? null, data?.drawing ?? null), [site.data, data])
  const reloadSite = site.reload
  useEffect(() => { reloadSite() }, [data?.plant, reloadSite])
  // What an edit moved (2026-12-11): the map as it was just before the edit is kept until the Site ledger has reloaded
  // after it, then the two are compared box by box, and the list shows where the edit was made.
  const tierNow = useRef<TierMap | null>(tier)
  tierNow.current = tier
  const pending = useRef<{ from: MovedFrom; before: TierMap | null } | null>(null)
  const [moved, setMoved] = useState<{ from: MovedFrom; list: Moved[] } | null>(null)
  const edited = (from: MovedFrom, out: MapState) => { pending.current = { from, before: tierNow.current }; setMoved(null); setData(out); setError(null) }
  useEffect(() => {
    const p = pending.current
    if (!p || !site.data) return
    pending.current = null
    setMoved({ from: p.from, list: whatMoved(p.before, tierNow.current) })
  }, [site.data])
  const movedNote = (from: MovedFrom): ReactNode => moved?.from === from ? <WhatMoved list={moved.list} onClose={() => setMoved(null)} /> : null
  const [busy, setBusy] = useState<'ask' | 'save' | null>(null)
  const [choices, setChoices] = useState<Record<number, Choice>>({})
  const [picked, setPicked] = useState<number | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [place, setPlace] = useState<string | null>(null)
  // One Cost/Carbon switch: the map opens on cost when the books are in, else on carbon.
  const [chosenMode, setMode] = useState<'cost' | 'carbon' | null>(null)
  const mode = chosenMode ?? (tier?.has.cost ? 'cost' : 'carbon')
  // ?place=<id> (from a step's panel on a product): open that place once the map is read.
  useEffect(() => { const want = new URLSearchParams(window.location.search).get('place'); if (want) setPlace(want) }, [])

  const proposals = data?.proposals ?? []
  const byId = useMemo(() => new Map(proposals.map((p) => [p.id, p])), [proposals])
  const drafts = proposals.filter((p) => p.status === 'draft')
  const chosen = Object.entries(choices).filter(([, c]) => c.accept !== null)
  const choice = (id: number): Choice => choices[id] ?? { accept: null, reason: '', tier: '', parent: null }
  const choose = (id: number, c: Partial<Choice>) => setChoices((all) => ({ ...all, [id]: { ...choice(id), ...c } }))

  const ask = async () => {
    setBusy('ask'); setNote(null)
    try {
      const out: MapState = await ws.post('/plant-map/propose')
      setData(out); setChoices({}); setError(null)
      const again = out.asked?.again ?? []
      const retried = !again.length ? '' : out.asked!.retryFailed
        ? ` Its first answer left ${again.length === 1 ? '1 name' : `${again.length} names`} out; asking once more about ${again.length === 1 ? 'it' : 'them'} did not finish (${out.asked!.retryFailed}), so ${again.length === 1 ? 'it is' : 'they are'} asked below.`
        : ` Its first answer left ${again.length === 1 ? '1 name' : `${again.length} names`} out, so it was asked once more about ${again.length === 1 ? 'that name' : 'those'}${out.asked!.stillLeftOut.length ? `; ${out.asked!.stillLeftOut.length} still ${out.asked!.stillLeftOut.length === 1 ? 'is' : 'are'} not placed and asked below` : ''}.`
      setNote(((out.dropped?.length ? '' : '') + retried).trim() || null)
    } catch (e: any) { setError(e.message); reload() } finally { setBusy(null) }
  }
  const save = async () => {
    if (!data?.run) return
    const decisions = chosen.map(([id, c]) => {
      const p = byId.get(Number(id))!
      return { proposal: Number(id), accept: !!c.accept, ...(c.reason.trim() ? { reason: c.reason.trim() } : {}), ...(p.question && c.accept && c.tier ? { tier: c.tier, parent: c.parent } : {}) }
    })
    setBusy('save'); setNote(null)
    try {
      const out: MapState = await ws.post('/plant-map/save', { run: data.run.id, decisions })
      edited('map', out); setChoices({})
      const s = out.saved!
      const placed = s.places ? `${s.places} ${s.places === 1 ? 'place is' : 'places are'} now on the site's map.` : 'No places added.'
      setNote(`Saved: ${s.accepted} accepted, ${s.rejected} rejected. ${placed}`)
    } catch (e: any) { setError(e.message) } finally { setBusy(null) }
  }

  if (!data) return <Pad><Problem error={error} />{!error && <p style={{ color: 'var(--ds-text-2)' }}>Loading the plant map…</p>}</Pad>
  const d = data.drawing
  const run = data.run
  const parentName = (p: ProposalRow) => (p.parentId == null ? 'the site' : byId.get(p.parentId)?.name ?? 'a name not on this map')
  const servesNames = (p: ProposalRow) => p.serves.map((s) => byId.get(s)?.name).filter(Boolean).join(', ')
  /** Places a question's answer can sit under: the site, or a place that is accepted or being accepted, at a higher tier. */
  const parentsFor = (tier: Tier | '') => {
    if (!tier || !PLACE.includes(tier)) return []
    return proposals.filter((x) => {
      const c = choices[x.id]
      const t = (x.answeredTier ?? x.tier ?? (c?.accept ? c.tier : '')) as Tier | ''
      const on = x.status === 'accepted' || (x.status === 'draft' && c?.accept === true)
      return on && t && PLACE.includes(t) && (RANK[t] ?? 0) < (RANK[tier] ?? 0)
    })
  }

  const proposed = (p: ProposalRow) => {
    if (p.question) return <span>{p.question}</span>
    const t = p.tier!
    const under = PLACE.includes(t) ? `, under ${parentName(p)}` : ''
    const serves = servesNames(p)
    return <span><strong>{TIER_WORDS[t][0].toUpperCase() + TIER_WORDS[t].slice(1)}</strong>{under}{serves ? `. Serves ${serves}` : ''}</span>
  }
  const decided = (p: ProposalRow) => {
    const what = p.status === 'accepted' ? (p.question ? `Put as ${TIER_WORDS[p.answeredTier!]}${p.answeredTier && PLACE.includes(p.answeredTier) ? `, under ${p.answeredParentId == null ? 'the site' : byId.get(p.answeredParentId)?.name}` : ''}` : 'Accepted') : 'Rejected'
    return <span style={{ color: 'var(--ds-text-2)', fontSize: 12 }}>{what}{p.decidedBy ? ` by ${p.decidedBy}` : ''}, {when(p.decidedAt)}{p.reason ? `: "${p.reason}"` : ''}</span>
  }
  const decide = (p: ProposalRow) => {
    if (p.status !== 'draft') return decided(p)
    if (data?.may_shape === false) return <span style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>Open: the owner or an admin decides</span>
    const c = choice(p.id)
    return (
      <div style={{ display: 'grid', gap: 6 }}>
        {p.question && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <select className="ds-input" style={{ width: 170 }} aria-label={`Where ${p.name} goes`} value={c.tier} onChange={(e) => choose(p.id, { tier: e.target.value as Tier | '', parent: null, accept: e.target.value ? true : null })}>
              <option value="">Where does it go?</option>
              {(['line', 'stage', 'operation', 'task', 'product', 'energy', 'not_drawn'] as Tier[]).map((t) => <option key={t} value={t}>{TIER_WORDS[t]}</option>)}
            </select>
            {c.tier && PLACE.includes(c.tier) && (
              <select className="ds-input" style={{ width: 170 }} aria-label={`What ${p.name} sits under`} value={c.parent ?? ''} onChange={(e) => choose(p.id, { parent: e.target.value ? Number(e.target.value) : null })}>
                <option value="">under the site</option>
                {parentsFor(c.tier).map((x) => <option key={x.id} value={x.id}>under {x.name}</option>)}
              </select>
            )}
          </div>
        )}
        <div style={{ display: 'flex', gap: 6 }}>
          {!p.question && <Button size="small" variant={c.accept === true ? 'primary' : 'secondary'} aria-pressed={c.accept === true} onClick={() => choose(p.id, { accept: c.accept === true ? null : true })}>Accept</Button>}
          <Button size="small" variant={c.accept === false ? 'danger' : 'secondary'} aria-pressed={c.accept === false} onClick={() => choose(p.id, { accept: c.accept === false ? null : false, tier: '' })}>{p.question ? 'Leave it off' : 'Reject'}</Button>
        </div>
        {c.accept === false && <Field value={c.reason} onChange={(v) => choose(p.id, { reason: v })} placeholder="Why (optional)" width={200} />}
      </div>
    )
  }
  const order = (p: ProposalRow) => (p.status === 'draft' ? (p.question ? 0 : 1) : 2)
  const listed = [...proposals].sort((a, b) => order(a) - order(b))
  const placementDrafts = drafts.filter((p) => !p.question)

  return (
    <>
      <Question q={data.question} sub={data.namesReady
        ? `The map is drawn from your files and the places you add below. The files name ${namedWords(data.namesByKind)}; the agent is optional and can propose where each belongs, for you to accept or reject, then save.`
        : 'No file names a place yet. Add files on Records first.'}
      actions={
        <Button variant="primary" busy={busy === 'ask'} onClick={ask} disabled={data.may_shape === false || !data.configured || !data.namesReady || !data.canAsk || busy !== null}
          disabledReason={data.may_shape === false ? OWNER_SHAPES : !data.configured ? 'The agent is not set up on this server' : !data.namesReady ? 'No names in the files yet' : !data.canAsk ? 'This map has decisions saved' : undefined}>
          {run ? 'Ask the agent again' : 'Ask the agent to map the names'}
        </Button>
      } />
      <div className="pm-notes">
        <Boundary />
        <Problem error={error} onClose={() => setError(null)} />
        {data.failed && busy !== 'ask' && (
          <div className="ds-callout" role="alert">
            <span>The agent's last run, {when(data.failed.at)}, did not finish: {data.failed.why ?? 'no reason was given'}. {run ? 'The map below is from the run before it.' : 'Nothing was kept from it.'}</span>
          </div>
        )}
        {busy === 'ask' && <p className="pm-note">The agent is reading {data.namesReady} names. This can take a minute or two.</p>}
        {note && <p role="status" className="pm-note" style={{ color: 'var(--ds-green-ink)' }}>{note}</p>}
        {data.dropped && data.dropped.length > 0 && (
          <div className="ds-callout" role="status">
            <span>The check set aside {data.dropped.length} of the agent's answers: {data.dropped.map((x) => `${x.name} (${x.why})`).join('; ')}. Those names are asked below instead.</span>
          </div>
        )}
        {movedNote('map')}
        {tier && tier.off.length > 0 && (
          <div className="ds-callout" role="status">
            <span>The map does not add up yet: {tier.off.join('; ')}.</span>
          </div>
        )}
      </div>
      <section className="pm-work" aria-labelledby="plant-map-title">
        <PlantMap drawing={d} proposals={proposals} chosen={(id) => choices[id]?.accept ?? null} decision={decide} proposed={proposed}
          accept={(id) => choose(id, { accept: true })} reject={(id) => choose(id, { accept: false, tier: '' })} onPick={setPicked}
          plant={data.plant ?? null} onPlace={setPlace} mode={mode} onMode={setMode} tier={tier} />
      </section>
      <Pad>
        {data.plant && <PlantModelPanel plant={data.plant} picked={place} onPick={setPlace} mayShape={data.may_shape !== false} onState={(out: MapState) => edited('places', out)} moved={movedNote('places')} />}
        {!tier && <EnergyFlow drawing={d} plant={data.plant ?? null} />}
        <WasteStreams mayShape={data.may_shape !== false} onState={(out) => edited('waste', out)} moved={movedNote('waste')} />

        {run && (
          <div className="ds-card ds-card-pad" style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', marginBottom: 8 }}>
              <h2 style={{ fontSize: 15, margin: 0 }}>What the agent proposed</h2>
              <span style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>
                {run.status === 'failed' ? `The last run did not finish: ${run.failure}` : `${when(run.startedAt)}: ${run.namesSent} names sent, ${run.kept ?? 0} answered, ${run.dropped ?? 0} set aside by the check.`}
                {run.tokensIn != null ? ` ${run.tokensIn.toLocaleString('en-US')} tokens in, ${(run.tokensOut ?? 0).toLocaleString('en-US')} out${run.costUsd ? ` (about ${usd(run.costUsd)})` : ''}.` : ''}
                {run.servedBy ? ` Answered by ${run.servedBy}.` : ''}
              </span>
            </div>
            <Table head={['Name in the files', 'Proposed', 'Why', 'Printed at', 'Your decision']} rows={listed.map((p) => [
              <span key="n" style={{ fontWeight: picked === p.id ? 700 : 500 }}>{p.name}<br /><span style={{ fontSize: 11, color: 'var(--ds-text-3)' }}>{KIND_WORDS[p.kind] ?? p.kind}</span></span>,
              proposed(p),
              <span key="w" style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>{p.why ?? ''}</span>,
              <span key="r" style={{ fontSize: 12 }}>{p.cites.map((c, i) => <span key={i} title={`${c.file} ${c.row}`} style={{ display: 'block' }}>{printedAt(c)}</span>)}</span>,
              <div key="d">{decide(p)}</div>,
            ])} />
            {drafts.length > 0 && data.may_shape !== false && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 }}>
                {placementDrafts.length > 0 && <Button size="small" onClick={() => setChoices((all) => { const next = { ...all }; for (const p of placementDrafts) if (next[p.id]?.accept == null) next[p.id] = { accept: true, reason: '', tier: '', parent: null }; return next })}>Accept every proposal not yet chosen</Button>}
                {chosen.length > 0 && <Button size="small" onClick={() => setChoices({})}>Clear my choices</Button>}
                <Button variant="primary" busy={busy === 'save'} disabled={!chosen.length || busy !== null} disabledReason={!chosen.length ? 'Choose for at least one name first' : undefined} onClick={save}>
                  Save {chosen.length} {chosen.length === 1 ? 'decision' : 'decisions'}
                </Button>
                <span style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>Each proposal is decided once. {drafts.length - chosen.length} still open.</span>
              </div>
            )}
          </div>
        )}

        {d.leftOff.length > 0 && (
          <div className="ds-card ds-card-pad">
            <h2 style={{ fontSize: 15, margin: '0 0 8px' }}>Not on the drawing</h2>
            <Table head={['Name', 'Why not']} rows={d.leftOff.map((x) => [x.name, x.why])} />
          </div>
        )}
      </Pad>
    </>
  )
}

/** What goes to the agent, as one line; the rest of the same words behind "See what is sent" (Site's checks pattern). */
/**
 * The year's waste streams (R6.14 item 3), each placed at a step or proposed. Home sends a person here to place the kg no
 * step carries (P4, 2026-12-11: before, only the route could place one). A placed waste is carbon only on its step's row.
 */
function WasteStreams({ mayShape, onState, moved }: { mayShape: boolean; onState: (out: MapState) => void; moved?: ReactNode }) {
  const { data, error, setError, reload } = useWs<{ year: number | null; waste: { streams: WasteStream[] } | null }>('/plant-map/waste')
  const [busy, setBusy] = useState<string | null>(null)
  const [other, setOther] = useState<Record<string, { placeId: string; basis: 'hour' | 'piece' }>>({})
  const streams = data?.waste?.streams ?? []
  if (!streams.length) return null
  const kg = (v: string) => `${Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 })} kg`
  const place = async (key: string, placeId: string, basis: string) => {
    setBusy(key)
    try { onState(await ws.post(`/plant-map/waste/${encodeURIComponent(key)}/place`, { placeId, basis })); reload(); setError(null) } catch (e: any) { setError(e.message) } finally { setBusy(null) }
  }
  return (
    <div className="ds-card ds-card-pad" style={{ marginBottom: 16 }} data-testid="plant-waste">
      <h2 style={{ fontSize: 15, margin: '0 0 8px' }}>Waste, {data?.year}</h2>
      <Problem error={error} onClose={() => setError(null)} />
      {moved}
      <Table head={['Waste', 'Shipped', 'Where it is made', '']} rows={streams.map((s) => {
        const o = other[s.key] ?? { placeId: s.proposal?.placeId ?? s.choices[0]?.placeId ?? '', basis: s.proposal?.basis ?? 'hour' }
        const set = (c: Partial<typeof o>) => setOther((all) => ({ ...all, [s.key]: { ...o, ...c } }))
        return [
          <span key="n" title={s.description}>{s.label}</span>,
          s.kg ? kg(s.kg) : s.shipped,
          s.placed.length
            ? s.placed.map((p) => `${p.place}, by the ${p.basis}`).join('; ')
            : s.proposal ? <span key="p" title={`${s.proposal.why} ${s.proposal.basisWhy}`}>Proposed: {s.proposal.place}, by the {s.proposal.basis}</span> : 'Not placed',
          mayShape ? (
            <div key="a" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              {!s.placed.length && s.proposal && <Button size="small" variant="primary" busy={busy === s.key} onClick={() => place(s.key, s.proposal!.placeId, s.proposal!.basis)}>Place {s.key} at {s.proposal.place}</Button>}
              {s.choices.length > 0 && (
                <>
                  <select className="ds-input" aria-label={`Where ${s.key} is made`} value={o.placeId} onChange={(e) => set({ placeId: e.target.value })}>
                    {s.choices.map((c) => <option key={c.placeId} value={c.placeId}>{c.place}</option>)}
                  </select>
                  <select className="ds-input" aria-label={`What ${s.key} goes by`} value={o.basis} onChange={(e) => set({ basis: e.target.value as 'hour' | 'piece' })}>
                    <option value="hour">by the hour</option>
                    <option value="piece">by the piece</option>
                  </select>
                  <Button size="small" busy={busy === s.key} disabled={!o.placeId} onClick={() => place(s.key, o.placeId, o.basis)}>{s.placed.length ? 'Move it' : 'Place it there'}</Button>
                </>
              )}
            </div>
          ) : null,
        ]
      })} />
    </div>
  )
}

function Boundary() {
  const [shown, setShown] = useState(false)
  return (
    <div className="pm-boundary" data-testid="plant-boundary">
      <div className="ds-summary-line">
        <span>The agent sees only names and their file rows.</span>
        <button type="button" className="ds-opener" aria-expanded={shown} aria-controls="plant-boundary-rest" onClick={() => setShown((x) => !x)}>See what is sent</button>
      </div>
      <p id="plant-boundary-rest" hidden={!shown}>No amounts, prices, dates or people. Every figure is worked out here.</p>
    </div>
  )
}

/** The year's energy cost flowing into the site, and on to the products once the share run has worked it out. */
function EnergyFlow({ drawing: d, plant }: { drawing: Drawing; plant: PlantModel | null }) {
  const streams = d.streams.filter((s) => s.cost != null && Number(s.cost) > 0)
  if (!streams.length) {
    return <div className="ds-card ds-card-pad" style={{ marginBottom: 16, fontSize: 13, color: 'var(--ds-text-2)' }}>No energy bills yet: add them on Records.</div>
  }
  // The agent's products and those built in the app (R2), each once by name.
  const drawnNames = new Set(d.products.map((p) => p.name.trim().toLowerCase()))
  // F5: only energy flows here. The overhead spend placed at the site's rest is shared to the products in the same key,
  // so each product's share less its overhead part is its energy.
  const drawnNamesEarly = new Set(d.products.map((p) => p.name.trim().toLowerCase()))
  const energyOf = (s: { cost: string | null; overhead?: string | null }) => ({ cost: (Number(s.cost ?? 0) - Number(s.overhead ?? 0)).toFixed(2) })
  // The overhead named is the spend the accounts placed at the site's rest, as Pools gives it (each line's part of it is
  // rounded to the cent, so their sum can be a cent off).
  const placedSpend = (plant?.bills ?? []).reduce((a, b) => a + Number(b.spendCost ?? 0), 0)
  const overhead = placedSpend > 0 ? placedSpend : d.products.reduce((a, p) => a + Number(p.share.overhead ?? 0), 0) + Number(d.remainder?.overhead ?? 0)
    + (plant?.products ?? []).filter((p) => !drawnNamesEarly.has(p.product.trim().toLowerCase())).reduce((a, p) => a + Number(p.share?.overhead ?? 0), 0)
  const shared = [
    ...d.products.filter((p) => p.share.cost != null && Number(energyOf(p.share).cost) > 0).map((p) => ({ name: p.name, share: energyOf(p.share) })),
    ...(plant?.products ?? []).filter((p) => !drawnNames.has(p.product.trim().toLowerCase()) && p.share && Number(energyOf(p.share).cost) > 0).map((p) => ({ name: p.product, share: energyOf(p.share!) })),
  ]
  // What the share run could not give to a product stays named, so the flow out of the site adds up to the bills.
  const rest = d.remainder && Number(energyOf(d.remainder).cost) > 0.004 ? { ...d.remainder, cost: energyOf(d.remainder).cost } : null
  // What the steps carry of the bills (R2's drivers) flows to them, so the flow out of the site adds up to the bills.
  const carried = (plant?.bills ?? []).reduce((a, b) => a + Number(b.carriedCost ?? 0), 0)
  const steps = carried > 0.004 ? [{ name: "Carried by the steps' drivers", share: { cost: carried.toFixed(2) } }] : []
  // Each product's energy is its share less its overhead part, each to the cent; the cent those roundings leave goes to the
  // largest, so the flow out of the site adds to the bills to the cent (largest remainder).
  const gap = Math.round((Number(d.site.cost) - carried - (rest ? Number(rest.cost) : 0) - shared.reduce((a, p) => a + Number(p.share.cost), 0)) * 100) / 100
  if (shared.length && gap !== 0 && Math.abs(gap) <= 0.01 * shared.length) {
    const big = shared.reduce((m, p) => (Number(p.share.cost) > Number(m.share.cost) ? p : m))
    big.share = { cost: (Number(big.share.cost) + gap).toFixed(2) }
  }
  const outs = [...steps, ...shared]
  const nodes = [...streams.map((s) => ({ name: s.name })), { name: d.site.name }, ...outs.map((p) => ({ name: p.name })), ...(rest ? [{ name: 'Not shared to a product' }] : [])]
  const site = streams.length
  const links = [
    ...streams.map((s, i) => ({ source: i, target: site, value: Number(s.cost) })),
    ...outs.map((p, i) => ({ source: site, target: site + 1 + i, value: Number(p.share.cost) })),
    ...(rest ? [{ source: site, target: site + 1 + outs.length, value: Number(rest.cost) }] : []),
  ]
  const unshared = d.products.some((p) => p.share.cost == null && p.share.said.startsWith('its share')) || (!!plant?.products.length && plant.products.every((p) => !p.share))
  return (
    <div className="ds-card ds-card-pad" style={{ marginBottom: 16 }} data-testid="plant-energy-flow">
      <h2 style={{ fontSize: 15, margin: '0 0 4px' }}>Where the year's energy cost goes</h2>
      <p style={{ fontSize: 12, color: 'var(--ds-text-2)', margin: '0 0 8px' }}>
        {usd(d.site.cost)} on the bills.{unshared ? " Each product's share of it is not worked out yet." : ''}
        {rest ? ` ${usd(rest.cost)} is not shared to a product: ${rest.reasons.join('; ')}.` : ''}
      </p>
        {overhead > 0.004 ? <Why id="energy-flow-why"><span>The overhead spend placed at the site's rest ({usd(String(overhead.toFixed(2)))}) is shared to the products too, by the same key; it is not energy, so it is not drawn here (Home shows the year's whole cost).</span></Why> : null}
      <div style={{ width: '100%', height: Math.max(160, streams.length * 44) }}>
        <ResponsiveContainer>
          <Sankey data={{ nodes, links }} nodePadding={18} nodeWidth={10} margin={{ top: 8, right: 160, bottom: 8, left: 8 }} link={{ stroke: 'var(--ds-warn)', strokeOpacity: 0.35 }}
            node={(props: any) => (
              <g>
                <rect x={props.x} y={props.y} width={props.width} height={props.height} fill={props.index === site ? 'var(--ds-tier-machine)' : props.index < site ? 'var(--ds-warn)' : 'var(--ds-tier-product)'} />
                <text x={props.x + props.width + 6} y={props.y + props.height / 2} fontSize={12} dominantBaseline="middle" fill="var(--ds-ink)">{`${props.payload.name} ${usd(props.payload.value)}`}</text>
              </g>
            )}>
            <Tooltip formatter={(v: any) => usd(v)} />
          </Sankey>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

/** Where an edit on this page was made: the places editor, the waste streams, or the agent's proposals saved. */
type MovedFrom = 'places' | 'waste' | 'map'

/** What the last edit moved on the map, shown where the edit was made (2026-12-11). */
function WhatMoved({ list, onClose }: { list: Moved[]; onClose: () => void }) {
  return (
    <div className="ds-callout ds-callout--info" role="status" data-testid="what-moved" style={{ margin: '0 0 12px' }}>
      <span style={{ flex: 1 }}>
        <strong>{list.length ? 'What this edit moved on the map' : 'Nothing on the map moved.'}</strong>
        {list.length > 0 && <ul className="pm-moved">{list.map((m) => <li key={m.key}>{movedLine(m)}</li>)}</ul>}
      </span>
      <button type="button" className="ds-link" onClick={onClose}>Close</button>
    </div>
  )
}
