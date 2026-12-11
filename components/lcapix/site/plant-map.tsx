'use client'

// The plant map as V1's editable map (look port step 3, LOOK-PORT.md): tier bands across a dotted canvas, one node per
// name the files print, a fold handle under a node that has places under it, a picked node lighting its branch and
// fading the rest, a side panel with V2's facts and the decision, a step menu with V2's actions, zoom, Fit, a minimap,
// the Tiers legend and the keyboard. Auto layout only. On a phone, an outline with fold toggles, read only.
//
// Wired to V2's own functions only: the decisions are the page's (accept, reject with a reason, and for a question its
// tier and what it sits under), kept only on Save. The figures are the engine's (lib/agent/drawing.ts): the site's
// year, each stream's cost and kg, each product's share. Lines, stages, operations and tasks carry no figure.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { Button, Segmented } from '@/components/lcapix/ds'
import { usd } from '@/components/lcapix/workspace/ws'
import type { Drawing, Look } from '@/lib/agent/drawing'
import type { ProposalRow } from '@/lib/agent/store'
import type { PlantModel } from '@/lib/plant/map'
import Link from 'next/link'
import { placeTotal } from './plant-model'

type Band = 'energy' | 'site' | 'line' | 'stage' | 'operation' | 'task' | 'product' | 'question'
const BANDS: Band[] = ['energy', 'site', 'line', 'stage', 'operation', 'task', 'product', 'question']
const PLACES: Band[] = ['line', 'stage', 'operation', 'task']
/** The bands, in the old drawing's own words: its three headings, and its legend for the tiers. */
const BAND_WORDS: Record<Band, string> = {
  energy: "Energy into the site (the year's bills)", site: 'The site, its lines and what runs on them', line: 'line', stage: 'stage', operation: 'operation',
  task: 'task', product: 'Products made here', question: 'a question is open',
}
/** The legend's words for one node of the band (the site's own node carries only its name and figure). */
const NODE_WORDS: Record<Band, string> = {
  energy: 'energy stream', site: '', line: 'line', stage: 'stage', operation: 'operation', task: 'task', product: 'product', question: 'a question is open',
}
/** V2's tier colours (the drawing's): line rust, stage amber, operation blue, task purple, product green, energy warn. */
const COLOUR: Record<Band, string> = {
  energy: 'var(--ds-warn)', site: 'var(--ds-text-3)', line: 'var(--ds-tier-machine)', stage: 'var(--ds-tier-subprocess)',
  operation: 'var(--ds-tier-operation)', task: 'var(--ds-tier-task)', product: 'var(--ds-tier-product)', question: 'var(--ds-text-3)',
}
const QUESTION_RULE = 'Change a proposal by rejecting it; only a question takes an answer.'
/** What kind of name the files print (the proposals table's words). */
export const KIND_WORDS: Record<string, string> = { work_centre: 'work centre', line: 'line', step: 'step', operation: 'operation', product: 'product', energy: 'energy stream' }
/** Where a name is printed, short: "operations row 4" (the full file name on hover). */
export const printedAt = (c: ProposalRow['cites'][number]) => `${c.file.split(' › ').pop()!.replace(/\.csv$/i, '').replace(/_/g, ' ')} ${c.row.replace(/^.*?(row\s+\d+|[A-Z]+!?[A-Z]*\d+)$/i, '$1')}`

export type Mode = 'carbon' | 'cost'
interface MapNode {
  key: string
  /** The proposal behind it; null for the site and for a stream known only from the bills. */
  id: number | null
  name: string
  band: Band
  look: Look | 'open'
  carbon: string | null
  cost: string | null
  /** A place whose steps carry no energy or other load: its carbon is said in words, never drawn as 0.0 kg. */
  noEnergy?: boolean
  /** F6: a product's own figure per one and for the year, and its share of the site's rest (what the card used to show). */
  whole?: { perOneKg: string | null; perOneCost: string | null; unit: string | null; units: string | null; yearKg: string | null; yearCost: string | null } | null
  share?: { cost: string; kg: string; overhead?: string } | null
  /** The place (or the site) it hangs under on the map; null for the site, the streams, the products and the questions. */
  parent: string | null
  children: string[]
  /** A product: the places that serve it. */
  through: string[]
  /** Where the files print it, short ("operations row 2"): a place shows it where a figure would go. */
  printed: string | null
  /** R2: the place on the plant's own map behind a place node, and the product behind a product node, when known. */
  placeId?: string
  productId?: string
}

// V1's node: about 158 by 70 px on screen at the 90% the map opens at.
const NODE_W = 176, NODE_H = 78, GAP_X = 18, BAND_H = 118, LEFT = 32, TOP_PAD = 8, RIGHT_PAD = 40
const OPEN_AT = 0.9
/** The room above the map for the toolbar (look.css .pm-stage margin-top). */
const STAGE_TOP = 64

const kgWords = (kg: string) => `${Number(kg).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kg`
const figureOf = (n: MapNode, mode: Mode) => (mode === 'carbon' ? (n.noEnergy ? 'no energy measured' : n.carbon != null ? kgWords(n.carbon) : null) : n.cost != null ? usd(n.cost) : null)
/** With no figure to show, the old drawing's words for why: a stream with no bill, a product with no share yet. */
const noFigure = (n: MapNode, d: Drawing) => {
  if (n.band === 'energy' && n.cost == null) return 'no bill in the year'
  if (n.band !== 'product') return null
  const p = d.products.find((x) => `p:${x.id}` === n.key)
  return p && p.share.cost == null ? (p.share.said.startsWith('its share') ? 'energy share: not worked out yet' : 'no share this year') : null
}

/** The nodes, from the drawing and the proposals: the tree of places under the site, the streams, products, questions. */
function nodesOf(d: Drawing, proposals: ProposalRow[], plant?: PlantModel | null): Map<string, MapNode> {
  const out = new Map<string, MapNode>()
  const add = (n: Omit<MapNode, 'children' | 'through' | 'printed'> & { through?: string[]; cites?: ProposalRow['cites'] }) =>
    out.set(n.key, { children: [], through: [], ...n, printed: PLACES.includes(n.band) && n.cites?.length ? printedAt(n.cites[0]) : null })
  add({ key: 'site', id: null, name: d.site.name, band: 'site', look: 'accepted', carbon: d.site.totalKg, cost: d.site.cost, parent: null })
  d.streams.forEach((s, i) => add({ key: `s:${i}`, id: s.id, name: s.name, band: 'energy', look: s.look, carbon: s.kg, cost: s.cost, parent: null }))
  for (const lane of d.lanes) {
    const top = `p:${lane.line.id}`
    add({ key: top, id: lane.line.id, name: lane.line.name, band: lane.line.tier as Band, look: lane.line.look, carbon: null, cost: null, parent: 'site', cites: lane.line.cites })
    out.get('site')!.children.push(top)
    // The lane lists its places in the files' order with their depth: each one hangs under the last place one level up.
    const stack: string[] = [top]
    for (const p of lane.inside) {
      const key = `p:${p.id}`
      stack.length = p.depth
      const parent = stack[p.depth - 1] ?? top
      add({ key, id: p.id, name: p.name, band: (BANDS.includes(p.tier as Band) ? p.tier : 'task') as Band, look: p.look, carbon: null, cost: null, parent, cites: p.cites })
      out.get(parent)!.children.push(key)
      stack.push(key)
    }
  }
  for (const p of d.products) {
    add({ key: `p:${p.id}`, id: p.id, name: p.name, band: 'product', look: p.look, carbon: p.share.kg, cost: p.share.cost, parent: null, through: p.through.map((t) => `p:${t}`) })
  }
  for (const q of proposals.filter((x) => x.question && x.status === 'draft')) {
    add({ key: `q:${q.id}`, id: q.id, name: q.name, band: 'question', look: 'open', carbon: null, cost: null, parent: null })
  }
  if (plant) withPlantModel(out, plant)
  return out
}

/**
 * R2 (fault 18): the plant's own map on the drawing. A place the files name is the same place by name; one a person
 * added is drawn under its own parent. Each place carries what its steps carry in the year (and its standing load), and
 * every product built in the app is drawn through the places its steps are done at.
 */
function withPlantModel(out: Map<string, MapNode>, plant: PlantModel) {
  const same = (x: string) => x.trim().toLowerCase()
  const byName = new Map<string, string>()
  for (const n of out.values()) if (PLACES.includes(n.band)) byName.set(same(n.name), n.key)
  const nodeOf = new Map<string, string>()
  for (const p of plant.places) if (p.kind === 'site') nodeOf.set(p.id, 'site')
  for (const p of plant.places.filter((x) => x.kind !== 'site' && !x.retired).sort((a, b) => a.depth - b.depth)) {
    let key = byName.get(same(p.name))
    if (!key) {
      key = `c:${p.id}`
      const parent = (p.parentId && nodeOf.get(p.parentId)) || 'site'
      out.set(key, { key, id: null, name: p.name, band: p.kind as Band, look: 'accepted', carbon: null, cost: null, parent, children: [], through: [], printed: null })
      out.get(parent)!.children.push(key)
    }
    nodeOf.set(p.id, key)
    const n = out.get(key)!
    const t = placeTotal(p)
    const loads = p.figures.filter((f) => !f.rate && f.kg != null && Number(f.kg) > 0)
    Object.assign(n, { placeId: p.id, cost: t.cost, carbon: t.kg, noEnergy: (p.steps.length > 0 || p.capacity != null) && loads.length === 0 })
  }
  for (const p of plant.products) {
    const through = [...p.places, ...(p.madeAt ? [p.madeAt] : [])].map((id) => nodeOf.get(id)).filter((k): k is string => !!k && k !== 'site')
    const drawn = [...out.values()].find((n) => n.band === 'product' && same(n.name) === same(p.product))
    if (drawn) {
      drawn.productId = p.productId
      if (p.whole?.yearKg != null || p.whole?.yearCost != null) Object.assign(drawn, { carbon: p.whole.yearKg ?? drawn.carbon, cost: p.whole.yearCost ?? drawn.cost, whole: p.whole, share: p.share })
      for (const k of through) if (!drawn.through.includes(k)) drawn.through.push(k)
      continue
    }
    const key = `w:${p.productId}`
    // F6: the product's own year (Products' per one x units made), with its share of the site's rest named under it.
    out.set(key, { key, id: null, name: p.product, band: 'product', look: 'accepted', carbon: p.whole?.yearKg ?? p.share?.kg ?? null, cost: p.whole?.yearCost ?? p.share?.cost ?? null, parent: null, children: [], through: [...new Set(through)], printed: null, productId: p.productId, whole: p.whole ?? null, share: p.share })
  }
}

interface Laid { x: number; y: number }

/** Auto layout: each band a row; the places as a tidy tree under the site; the streams centred over it; products under. */
function layout(nodes: Map<string, MapNode>, hidden: Set<string>, folded: Set<string>) {
  const bands = BANDS.filter((b) => [...nodes.values()].some((n) => n.band === b && !hidden.has(n.key)))
  const rowOf = new Map(bands.map((b, i) => [b, i]))
  const slot = new Map<string, number>()
  let next = 0
  const place = (key: string): number => {
    const n = nodes.get(key)!
    const kids = folded.has(key) ? [] : n.children.filter((k) => !hidden.has(k))
    if (!kids.length) { slot.set(key, next); return next++ }
    const xs = kids.map(place)
    const x = (xs[0] + xs[xs.length - 1]) / 2
    slot.set(key, x)
    return x
  }
  const site = nodes.get('site')!
  const tops = folded.has('site') ? [] : site.children.filter((k) => !hidden.has(k))
  if (tops.length) { const xs = tops.map(place); slot.set('site', (xs[0] + xs[xs.length - 1]) / 2) } else { slot.set('site', 0); next = 1 }
  const siteX = slot.get('site')!
  const streams = [...nodes.values()].filter((n) => n.band === 'energy')
  streams.forEach((s, i) => slot.set(s.key, siteX + i - (streams.length - 1) / 2))
  // Products under the places that serve them (the nearest one shown), in order, never on top of each other.
  const shownAbove = (key: string): string => { let k: string | null = key; while (k && hidden.has(k)) k = nodes.get(k)?.parent ?? null; return k ?? 'site' }
  const products = [...nodes.values()].filter((n) => n.band === 'product').map((p) => {
    const from = [...new Set(p.through.map(shownAbove))].filter((k) => slot.has(k))
    const want = from.length ? from.reduce((a, k) => a + slot.get(k)!, 0) / from.length : siteX
    return { p, want }
  }).sort((a, b) => a.want - b.want)
  let last = -Infinity
  for (const { p, want } of products) { const x = Math.max(want, last + 1); slot.set(p.key, x); last = x }
  const questions = [...nodes.values()].filter((n) => n.band === 'question')
  questions.forEach((q, i) => slot.set(q.key, i))
  const min = Math.min(0, ...[...slot.values()])
  const at = new Map<string, Laid>()
  for (const [key, s] of slot) {
    const n = nodes.get(key)!
    if (hidden.has(key) || !rowOf.has(n.band)) continue
    at.set(key, { x: LEFT + (s - min) * (NODE_W + GAP_X), y: TOP_PAD + rowOf.get(n.band)! * BAND_H + (BAND_H - NODE_H) / 2 })
  }
  const width = Math.max(...[...at.values()].map((p) => p.x + NODE_W), LEFT + NODE_W) + RIGHT_PAD
  const height = TOP_PAD + bands.length * BAND_H + 8
  return { at, bands, width, height, shownAbove }
}

/** Every place under a node in the tree (not the products). */
function under(nodes: Map<string, MapNode>, key: string): string[] {
  const out: string[] = []
  const walk = (k: string) => { for (const c of nodes.get(k)?.children ?? []) { out.push(c); walk(c) } }
  walk(key)
  return out
}

export interface PlantMapProps {
  drawing: Drawing
  proposals: ProposalRow[]
  /** The person's choice for a draft, not yet saved: accepted, rejected, or none. */
  chosen: (id: number) => boolean | null
  /** The decision controls for a proposal, the same the table gives (Accept, Reject and its reason; a question's answer). */
  decision: (p: ProposalRow) => ReactNode
  /** What the agent proposed for it, in words ("A line, under the site. Serves ..."). */
  proposed: (p: ProposalRow) => ReactNode
  accept: (id: number) => void
  reject: (id: number) => void
  onPick?: (id: number | null) => void
  /** R2: the plant's own map (its places, their figures, every product), drawn with the files' names. */
  plant?: PlantModel | null
  /** R2: open a place in the editor under the drawing. */
  onPlace?: (placeId: string) => void
  /** Cost or carbon, when the page holds one switch for the site overview and this map; else the map keeps its own. */
  mode?: Mode
  onMode?: (m: Mode) => void
}

export function PlantMap({ drawing, proposals, chosen, decision, proposed, accept, reject, onPick, plant, onPlace, mode: given, onMode }: PlantMapProps) {
  const byId = useMemo(() => new Map(proposals.map((p) => [p.id, p])), [proposals])
  const nodes = useMemo(() => nodesOf(drawing, proposals, plant), [drawing, proposals, plant])
  const [own, setOwn] = useState<Mode>('carbon')
  const mode = given ?? own
  const setMode = (m: Mode) => (onMode ? onMode(m) : setOwn(m))
  const [folded, setFolded] = useState<Set<string>>(new Set())
  const [picked, setPicked] = useState<string | null>(null)
  const [active, setActive] = useState<string>('site')
  const [menu, setMenu] = useState<string | null>(null)
  const [legend, setLegend] = useState(false)
  const [scale, setScale] = useState(OPEN_AT)
  const [tall, setTall] = useState<number | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const centred = useRef(false)
  const [view, setView] = useState({ left: 0, top: 0, w: 0, h: 0 })
  const viewport = useRef<HTMLDivElement>(null)
  const refs = useRef(new Map<string, HTMLButtonElement | null>())
  const panel = useRef<HTMLDivElement>(null)

  const hidden = useMemo(() => {
    const h = new Set<string>()
    for (const k of folded) for (const c of under(nodes, k)) h.add(c)
    return h
  }, [folded, nodes])
  const { at, bands, width, height, shownAbove } = useMemo(() => layout(nodes, hidden, folded), [nodes, hidden, folded])

  // The branch a picked node lights: the places above it up to the site, the places under it, and the products they serve.
  const branch = useMemo(() => {
    if (!picked) return null
    const n = nodes.get(picked)
    if (!n) return null
    const lit = new Set<string>([picked])
    if (n.band === 'site') return null
    if (n.band === 'energy') { lit.add('site'); return lit }
    if (n.band === 'question') return lit
    const up = (k: string | null) => { while (k) { lit.add(k); k = nodes.get(k)?.parent ?? null } }
    if (n.band === 'product') { for (const t of n.through) up(t); lit.add('site'); return lit }
    up(n.parent)
    const below = under(nodes, picked)
    below.forEach((k) => lit.add(k))
    for (const p of nodes.values()) if (p.band === 'product' && p.through.some((t) => t === picked || below.includes(t))) lit.add(p.key)
    return lit
  }, [picked, nodes])

  const fit = useCallback(() => {
    const v = viewport.current
    if (!v) return
    // The stage leaves room above for the toolbar and below for the corners (look.css .pm-stage).
    const s = Math.min(1, (v.clientWidth - 24) / width, (v.clientHeight - 140) / height)
    setScale(Math.max(0.3, Math.round(s * 100) / 100))
  }, [width, height])
  // The map fills the work area: from where it starts down to the bottom of the window (V1's canvas under the tabs).
  useLayoutEffect(() => {
    const size = () => {
      const el = root.current
      if (!el) return
      const main = el.closest('.ds-main')
      const top = el.getBoundingClientRect().top + (main?.scrollTop ?? 0) - (main?.getBoundingClientRect().top ?? 0)
      setTall(Math.max(460, Math.round((main?.clientHeight ?? window.innerHeight) - top)))
    }
    size()
    window.addEventListener('resize', size)
    // Whatever sits above the map (the notes, an opened "See what is sent") moves its top, so measure again when it changes.
    const above: Element[] = []
    for (let n = root.current?.parentElement?.previousElementSibling; n; n = n.previousElementSibling) above.push(n)
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => size())
    above.forEach((n) => ro?.observe(n))
    return () => { window.removeEventListener('resize', size); ro?.disconnect() }
  }, [])
  const track = () => { const v = viewport.current; if (v) setView({ left: v.scrollLeft, top: v.scrollTop, w: v.clientWidth, h: v.clientHeight }) }
  useEffect(() => { track() }, [scale, width, height])
  // A window that changes size changes how wide the bands run and where the tree sits.
  useEffect(() => {
    const v = viewport.current
    if (!v || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => track())
    ro.observe(v)
    return () => ro.disconnect()
  }, [])

  const pick = (key: string | null) => {
    setPicked(key); setMenu(null)
    if (key) setActive(key)
    onPick?.(key ? nodes.get(key)?.id ?? null : null)
  }
  const toggleFold = (key: string) => setFolded((f) => { const n = new Set(f); if (n.has(key)) n.delete(key); else n.add(key); return n })
  const focusNode = (key: string) => { setActive(key); requestAnimationFrame(() => refs.current.get(key)?.focus()) }

  /** The node in the next band up or down nearest by x, or the next one left or right in its band. */
  const neighbour = (key: string, dir: 'left' | 'right' | 'up' | 'down'): string | null => {
    const me = nodes.get(key)!, p = at.get(key)!
    if (dir === 'left' || dir === 'right') {
      const row = [...at.entries()].filter(([k]) => nodes.get(k)!.band === me.band).sort((a, b) => a[1].x - b[1].x).map(([k]) => k)
      const i = row.indexOf(key)
      return row[i + (dir === 'right' ? 1 : -1)] ?? null
    }
    const bi = bands.indexOf(me.band) + (dir === 'down' ? 1 : -1)
    const band = bands[bi]
    if (!band) return null
    const row = [...at.entries()].filter(([k]) => nodes.get(k)!.band === band)
    row.sort((a, b) => Math.abs(a[1].x - p.x) - Math.abs(b[1].x - p.x))
    return row[0]?.[0] ?? null
  }
  const onNodeKey = (e: KeyboardEvent, key: string) => {
    const dirs: Record<string, 'left' | 'right' | 'up' | 'down'> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }
    if (dirs[e.key]) { e.preventDefault(); const k = neighbour(key, dirs[e.key]); if (k) focusNode(k); return }
    // Enter opens the step (never saves); M opens its menu; minus and plus fold and unfold what is under it.
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(key); return }
    if (e.key === 'm' || e.key === 'M') { e.preventDefault(); if (menuFor(key)) { setActive(key); setMenu(key) } return }
    if (e.key === '-' && nodes.get(key)!.children.length && !folded.has(key)) { e.preventDefault(); toggleFold(key); return }
    if ((e.key === '+' || e.key === '=') && folded.has(key)) { e.preventDefault(); toggleFold(key); return }
    if (e.key === 'Escape') { e.preventDefault(); if (menu) setMenu(null); else pick(null) }
  }
  /** A draft proposal has a menu; the site, a stream from the bills alone and a decided proposal do not. */
  const menuFor = (key: string) => { const n = nodes.get(key); const p = n?.id != null ? byId.get(n.id) : undefined; return p && p.status === 'draft' ? p : null }

  const edges: Array<{ d: string; draft: boolean; lit: boolean }> = []
  const elbow = (a: Laid, b: Laid) => {
    const x1 = a.x + NODE_W / 2, y1 = a.y + NODE_H, x2 = b.x + NODE_W / 2, y2 = b.y
    const mid = y2 - 16
    return `M ${x1} ${y1} V ${mid} H ${x2} V ${y2}`
  }
  const litEdge = (a: string, b: string) => !branch || (branch.has(a) && branch.has(b))
  for (const n of nodes.values()) {
    const me = at.get(n.key)
    if (!me) continue
    if (n.band === 'energy') { const s = at.get('site')!; edges.push({ d: elbow(me, s), draft: n.look === 'draft', lit: litEdge(n.key, 'site') }) }
    if (n.parent && at.get(n.parent)) edges.push({ d: elbow(at.get(n.parent)!, me), draft: n.look === 'draft', lit: litEdge(n.parent, n.key) })
    if (n.band === 'product') {
      const from = [...new Set(n.through.map(shownAbove))]
      for (const k of from.length ? from : ['site']) {
        const a = at.get(k)
        if (a) edges.push({ d: elbow(a, me), draft: n.look === 'draft' || nodes.get(k)?.look === 'draft', lit: litEdge(k, n.key) })
      }
    }
  }

  // The bands span the whole canvas; the tree sits in its middle when it is narrower than the view.
  const fullW = Math.max(width, view.w / scale)
  const dx = Math.max(0, (fullW - width) / 2)
  // The one name Tab lands on: the last one moved to, or the site when that one is folded away.
  const tabStop = at.has(active) ? active : 'site'
  // It opens at V1's size with the site in the middle of the view; Fit shows the whole map.
  useLayoutEffect(() => {
    const v = viewport.current, s = at.get('site')
    if (centred.current || !v || !s || !view.w) return
    centred.current = true
    v.scrollLeft = Math.max(0, (dx + s.x + NODE_W / 2) * scale - v.clientWidth / 2)
  })
  const pickedNode = picked ? nodes.get(picked) ?? null : null
  const pickedProposal = pickedNode?.id != null ? byId.get(pickedNode.id) ?? null : null
  const zoom = (by: number) => setScale((s) => Math.min(1.5, Math.max(0.3, Math.round((s + by) * 10) / 10)))
  const MINI_W = 180, MINI_H = 112
  const mini = Math.min(MINI_W / width, MINI_H / height)

  return (
    <>
      <div className="pm" data-testid="plant-map" ref={root} style={tall ? { height: tall } : undefined}>
        <div className="pm-toolbar">
          <h1 id="plant-map-title" className="pm-title">Plant map</h1>
          <Segmented<Mode> label="Show" value={mode} onChange={setMode} options={[{ value: 'carbon', label: 'Carbon' }, { value: 'cost', label: 'Cost' }]} />
          <div className="pm-zoom" role="group" aria-label="Zoom">
            <button type="button" className="pm-tool" aria-label="Zoom out" onClick={() => zoom(-0.1)}>−</button>
            <span className="pm-zoom-at" aria-live="polite">{Math.round(scale * 100)}%</span>
            <button type="button" className="pm-tool" aria-label="Zoom in" onClick={() => zoom(0.1)}>+</button>
            <button type="button" className="pm-tool pm-tool--word" onClick={fit}>Fit</button>
          </div>
        </div>

        <div className="pm-viewport" ref={viewport} onScroll={track} role="group" aria-label="The plant drawn from its own files" data-testid="plant-drawing"
          onClick={(e) => { const t = e.target as HTMLElement; if (!t.closest('.pm-slot')) pick(null) }}>
          <div className="pm-stage" style={{ width: fullW * scale, height: height * scale }}>
            <div className="pm-content" style={{ width: fullW, height, transform: `scale(${scale})` }}>
              {bands.map((b, i) => (
                <div key={b} className="pm-band" style={{ top: TOP_PAD + i * BAND_H, height: BAND_H }} data-alt={i % 2 ? 'true' : undefined} />
              ))}
              <div className="pm-tree" style={{ left: dx, width, height }}>
              <svg className="pm-edges" width={width} height={height} aria-hidden focusable="false">
                {edges.map((e, i) => <path key={i} d={e.d} fill="none" stroke={branch && e.lit ? 'var(--ds-green-ink)' : 'var(--ds-line-strong)'} strokeWidth={branch && e.lit ? 2 : 1.4} strokeDasharray={e.draft ? '5 4' : undefined} opacity={e.lit ? 1 : 0.35} />)}
              </svg>
              {![...nodes.values()].some((n) => PLACES.includes(n.band)) && at.get('site') && (
                <p className="pm-empty" style={{ left: at.get('site')!.x + NODE_W + 20, top: at.get('site')!.y + 24 }}>
                  {[...nodes.values()].some((n) => n.band === 'product') ? 'No places yet: products are made at the site as a whole.' : 'Nothing on the map yet. Add places, or ask the agent.'}
                </p>
              )}
              {[...at.entries()].map(([key, p]) => {
                const n = nodes.get(key)!
                const fig = figureOf(n, mode)
                const choice = n.id != null && byId.get(n.id)?.status === 'draft' ? chosen(n.id) : null
                const count = n.children.length ? under(nodes, key).length : 0
                return (
                  <div key={key} className="pm-slot" style={{ left: p.x, top: p.y, width: NODE_W, height: NODE_H }}>
                    <button
                      type="button"
                      ref={(el) => { refs.current.set(key, el) }}
                      className="pm-node"
                      data-band={n.band}
                      data-look={n.look}
                      data-picked={picked === key ? 'true' : undefined}
                      data-dim={branch && !branch.has(key) ? 'true' : undefined}
                      data-choice={choice === true ? 'accept' : choice === false ? 'reject' : undefined}
                      data-testid={n.band === 'energy' ? 'plant-stream' : n.band === 'product' ? 'plant-product' : n.band === 'line' ? 'plant-line' : n.band === 'site' ? 'plant-site' : 'plant-place'}
                      style={{ '--c': COLOUR[n.band] } as CSSProperties}
                      tabIndex={tabStop === key ? 0 : -1}
                      aria-label={[n.name, NODE_WORDS[n.band], n.look === 'draft' ? 'draft' : ''].filter(Boolean).join(', ')}
                      aria-pressed={picked === key}
                      onClick={() => pick(picked === key ? null : key)}
                      onFocus={() => setActive(key)}
                      onKeyDown={(e) => onNodeKey(e, key)}
                      onContextMenu={(e) => { if (menuFor(key)) { e.preventDefault(); setActive(key); setMenu(key) } }}
                    >
                      <span className="pm-node-head"><i className="pm-dot" style={{ background: COLOUR[n.band] }} /><span className="pm-node-name">{n.name}</span></span>
                      <span className="pm-node-foot"><span>{n.look === 'draft' ? `${NODE_WORDS[n.band]}, draft` : fig || !noFigure(n, drawing) ? NODE_WORDS[n.band] : noFigure(n, drawing)}</span>{fig ? <span className="pm-fig">{fig}</span> : n.printed ? <span className="pm-printed" title={n.printed}>{n.printed}</span> : null}</span>
                    </button>
                    {count > 0 && (
                      <button type="button" tabIndex={-1} className="pm-fold" aria-label={folded.has(key) ? `Unfold ${n.name}` : `Fold ${n.name}`} aria-expanded={!folded.has(key)} onClick={() => toggleFold(key)}>
                        {folded.has(key) ? `+${count}` : '−'}
                      </button>
                    )}
                    {menu === key && <StepMenu p={menuFor(key)!} onClose={() => { setMenu(null); focusNode(key) }} accept={() => { accept(menuFor(key)!.id); setMenu(null); focusNode(key) }}
                      reject={() => { reject(menuFor(key)!.id); setMenu(null); pick(key); requestAnimationFrame(() => panel.current?.querySelector<HTMLInputElement>('input')?.focus()) }}
                      answer={(what) => { setMenu(null); pick(key); requestAnimationFrame(() => { const sel = panel.current?.querySelectorAll<HTMLSelectElement>('select'); (sel?.[what === 'tier' ? 0 : 1] ?? sel?.[0])?.focus() }) }} />}
                  </div>
                )
              })}
              </div>
            </div>
          </div>
        </div>

        {/* The band labels stay at the left edge as the map scrolls sideways (V1), following it up and down and the zoom. */}
        <div className="pm-bandlabels">
          {bands.map((b, i) => (
            <span key={b} className="pm-band-label" style={{ top: STAGE_TOP + (TOP_PAD + i * BAND_H) * scale + 4 - view.top }}>
              <i className="pm-dot" style={{ background: COLOUR[b] }} />{BAND_WORDS[b]}
            </span>
          ))}
        </div>
        <div className="pm-corner pm-corner--left">
          <button type="button" className="pm-tiers" aria-expanded={legend} aria-controls="pm-legend" onClick={() => setLegend((x) => !x)}>
            <span aria-hidden className="pm-tiers-dots">{bands.filter((b) => b !== 'site').map((b) => <i key={b} style={{ background: COLOUR[b] }} />)}</span>Tiers
          </button>
          {legend && (
            <div id="pm-legend" className="pm-legend">
              {bands.filter((b) => b !== 'site').map((b) => <span key={b}><i className="pm-swatch" style={{ borderColor: COLOUR[b] }} />{NODE_WORDS[b]}</span>)}
              <span><i className="pm-swatch pm-swatch--draft" />dashed: a draft, not yet accepted</span>
            </div>
          )}
        </div>
        <div className="pm-corner pm-corner--right">
          <div className="pm-keys" aria-hidden>
            <span><kbd>Tab</kbd> into the map</span><span><kbd>Arrows</kbd> move between names</span>
            <span><kbd>Enter</kbd> opens one</span><span><kbd>M</kbd> opens its menu</span>
          </div>
          {/* The minimap: the whole map small, the part in view outlined; a click moves the view there. */}
          <div className="pm-mini" aria-hidden style={{ width: width * mini + 8, height: height * mini + 8 }}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect(), v = viewport.current
              if (!v) return
              v.scrollTo({ left: ((e.clientX - r.left - 4) / mini + dx) * scale - v.clientWidth / 2, top: ((e.clientY - r.top - 4) / mini) * scale - v.clientHeight / 2, behavior: 'smooth' })
            }}>
            {[...at.entries()].map(([k, p]) => <i key={k} style={{ left: 4 + p.x * mini, top: 4 + p.y * mini, width: Math.max(2, NODE_W * mini), height: Math.max(2, NODE_H * mini), background: COLOUR[nodes.get(k)!.band], opacity: branch && !branch.has(k) ? 0.35 : 1 }} />)}
            <b style={{ left: 4 + Math.max(0, view.left / scale - dx) * mini, top: 4 + (view.top / scale) * mini, width: Math.min(width, view.w / scale) * mini, height: Math.min(height, view.h / scale) * mini }} />
          </div>
        </div>

        {pickedNode && (
          <div className="pm-panel" ref={panel} role="region" aria-label={pickedNode.name}>
            <div className="pm-panel-head">
              <i className="pm-dot pm-dot--big" style={{ background: COLOUR[pickedNode.band] }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="pm-eyebrow">{pickedProposal ? KIND_WORDS[pickedProposal.kind] ?? pickedProposal.kind : NODE_WORDS[pickedNode.band]}{pickedNode.parent ? `, under ${nodes.get(pickedNode.parent)?.name}` : ''}</div>
                <h2 className="pm-panel-title">{pickedNode.name}</h2>
              </div>
              {menuFor(pickedNode.key) && <button type="button" className="pm-icon" aria-label={`Menu for ${pickedNode.name}`} aria-haspopup="menu" onClick={() => setMenu(pickedNode.key)}>⋯</button>}
              <button type="button" className="pm-icon" aria-label="Close" onClick={() => { const k = pickedNode.key; pick(null); focusNode(k) }}>×</button>
            </div>
            <Facts n={pickedNode} p={pickedProposal} proposed={proposed} />
            {(pickedNode.placeId || (pickedNode.band === 'site' && plant)) && onPlace && (
              <div className="pm-panel-sec">
                <Button size="small" onClick={() => onPlace(pickedNode.placeId ?? plant!.places.find((x) => x.kind === 'site')?.id ?? '')}>Change what it carries</Button>
              </div>
            )}
            {pickedNode.productId && (
              <div className="pm-panel-sec"><Link className="ds-link" href={`/w/products/${pickedNode.productId}`}>Open {pickedNode.name}</Link></div>
            )}
            {pickedProposal && (
              <div className="pm-panel-sec">
                <div className="pm-panel-label">Your decision</div>
                {decision(pickedProposal)}
              </div>
            )}
          </div>
        )}
      </div>

      <Outline nodes={nodes} mode={mode} />
    </>
  )
}

/** The panel's facts: the figure the engine gives, what the agent proposed and why, where the files print it. */
function Facts({ n, p, proposed }: { n: MapNode; p: ProposalRow | null; proposed: (p: ProposalRow) => ReactNode }) {
  // The old drawing's words: a stream's "$ this year", a product's "$ and kg CO2e" "of the site's energy", the bills' "$ on the bills".
  const said = n.band === 'product'
    ? (n.whole?.yearKg != null
      ? `${n.whole.perOneKg != null ? `${kgWords(n.whole.perOneKg)} CO2e` : ''}${n.whole.perOneCost != null ? ` and ${usd(n.whole.perOneCost)}` : ''} a ${n.whole.unit ?? 'unit'}, as Products gives it, times ${Number(n.whole.units).toLocaleString('en-US')} made: ${kgWords(n.whole.yearKg)} CO2e${n.whole.yearCost != null ? ` and ${usd(n.whole.yearCost)}` : ''} in the year.`
        + (n.share ? ` Of that, its share of the site's bills no step carries${Number(n.share.overhead ?? 0) > 0 ? ' and the overhead spend' : ''} is ${kgWords(n.share.kg)} CO2e and ${usd(n.share.cost)}; the rest is its steps, its parts and their transport.` : '')
      : n.cost != null && n.carbon != null ? `${usd(n.cost)} and ${kgWords(n.carbon)} CO2e of the site's energy.` : null)
    : PLACES.includes(n.band) && n.placeId
      ? (n.cost != null || n.carbon != null ? `Carries ${[n.cost != null ? usd(n.cost) : null, n.carbon != null ? `${kgWords(n.carbon)} CO2e` : null].filter(Boolean).join(' and ')} in the year.` : 'Carries nothing yet.')
    : [n.cost != null ? (n.band === 'site' ? `${usd(n.cost)} on the bills` : `${usd(n.cost)} this year`) : null, n.carbon != null ? `${kgWords(n.carbon)} CO2e` : null].filter(Boolean).join('; ')
  return (
    <>
      {said ? <div className="pm-panel-summary">{said}{said.endsWith('.') ? '' : '.'}</div> : null}
      {p && (
        <dl className="pm-facts">
          <dt>Proposed</dt><dd>{proposed(p)}</dd>
          {p.why ? <><dt>Why</dt><dd>{p.why}</dd></> : null}
          <dt>Printed at</dt><dd>{p.cites.map((c, i) => <span key={i} title={`${c.file} ${c.row}`} style={{ display: 'block' }}>{printedAt(c)}</span>)}</dd>
        </dl>
      )}
    </>
  )
}

/** The step menu: V2's actions on a draft. Move under and Change tier answer a question; a placement is changed by rejecting it. */
function StepMenu({ p, onClose, accept, reject, answer }: { p: ProposalRow; onClose: () => void; accept: () => void; reject: () => void; answer: (what: 'tier' | 'parent') => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { ref.current?.querySelector<HTMLButtonElement>('[role=menuitem]:not([aria-disabled=true])')?.focus() }, [])
  const items: Array<{ label: string; run: () => void; off?: string }> = [
    { label: 'Accept', run: accept, off: p.question ? 'A question is accepted by saying where it goes' : undefined },
    { label: 'Reject (with reason)', run: reject },
    { label: 'Move under...', run: () => answer('parent'), off: p.question ? undefined : QUESTION_RULE },
    { label: 'Change tier...', run: () => answer('tier'), off: p.question ? undefined : QUESTION_RULE },
  ]
  const move = (e: KeyboardEvent) => {
    const all = [...(ref.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]') ?? [])]
    const i = all.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus() }
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); onClose() }
  }
  return (
    <div className="pm-menu" role="menu" aria-label={`Menu for ${p.name}`} ref={ref} onKeyDown={move}>
      {items.map((it) => (
        <button key={it.label} type="button" role="menuitem" className="pm-menu-item" aria-disabled={it.off ? true : undefined} title={it.off}
          onClick={() => { if (!it.off) it.run() }}>{it.label}</button>
      ))}
    </div>
  )
}

/** On a phone: the map as an outline, each place with a fold toggle, read only. */
function Outline({ nodes, mode }: { nodes: Map<string, MapNode>; mode: Mode }) {
  const [shut, setShut] = useState<Set<string>>(new Set())
  const row = (n: MapNode, depth: number): ReactNode => {
    const kids = n.children
    const fig = figureOf(n, mode)
    return (
      <li key={n.key}>
        <div className="pm-out-row" style={{ paddingLeft: 14 + depth * 16 }} data-look={n.look}>
          <i className="pm-dot" style={{ background: COLOUR[n.band] }} />
          <span className="pm-out-name">{n.name}</span>
          {fig ? <span className="pm-fig">{fig}</span> : null}
          {kids.length > 0 && <button type="button" className="pm-out-fold" aria-label={shut.has(n.key) ? `Unfold ${n.name}` : `Fold ${n.name}`} aria-expanded={!shut.has(n.key)}
            onClick={() => setShut((s) => { const x = new Set(s); if (x.has(n.key)) x.delete(n.key); else x.add(n.key); return x })}>{shut.has(n.key) ? '+' : '−'}</button>}
        </div>
        {kids.length > 0 && !shut.has(n.key) && <ul>{kids.map((k) => row(nodes.get(k)!, depth + 1))}</ul>}
      </li>
    )
  }
  const all = [...nodes.values()]
  return (
    <div className="pm-outline">
      {/* The canvas (and its heading) is hidden on a phone: the outline carries the same heading. */}
      <h1 className="pm-out-title">Plant map</h1>
      <ul className="pm-out">
        {all.filter((n) => n.band === 'energy').map((n) => row(n, 0))}
        {row(nodes.get('site')!, 0)}
        {all.filter((n) => n.band === 'product' || n.band === 'question').map((n) => row(n, 0))}
      </ul>
      <p className="pm-out-note">The full map opens on a computer.</p>
    </div>
  )
}
