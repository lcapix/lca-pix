'use client'

// The plant map as V1's editable map (look port step 3, LOOK-PORT.md): tier bands across a dotted canvas, one node per
// name the files print, a fold handle under a node that has places under it, a picked node lighting its branch and
// fading the rest, a side panel with V2's facts and the decision, a step menu with V2's actions, zoom, Fit, a minimap,
// the Tiers legend and the keyboard. Auto layout only. On a phone, an outline with fold toggles, read only.
//
// Wired to V2's own functions only: the decisions are the page's (accept, reject with a reason, and for a question its
// tier and what it sits under), kept only on Save. The figures are the engine's (lib/agent/drawing.ts): the site's
// year, each stream's cost and kg, each product's share. Lines, stages, operations and tasks carry no figure.
//
// 2026-12-11 (her redesign): with the tier map's figures (lib/plant/tier-map.ts) it is one map for cost and carbon.
// What comes in on top (the bills' services, the materials bought), the plant in the middle (the site, its lines and
// work centres, its overheads beside them), what goes out underneath (the products, their waste). The same boxes in
// both views; only the figures and the lines' thickness change, and a box with no figure in a view says why in words.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { Button, Segmented } from '@/components/lcapix/ds'
import { usd } from '@/components/lcapix/workspace/ws'
import type { Drawing, Look } from '@/lib/agent/drawing'
import type { ProposalRow } from '@/lib/agent/store'
import type { PlantModel } from '@/lib/plant/map'
import type { TierFig, TierMap } from '@/lib/plant/tier-map'
import Link from 'next/link'
import { placeTotal } from './plant-model'

type Band = 'energy' | 'site' | 'line' | 'stage' | 'operation' | 'task' | 'product' | 'question' | 'rest' | 'waste'
/** The rows, top to bottom. Overheads sit in the row of the site's first places; a waste stream beside the products. */
const BANDS: Band[] = ['energy', 'site', 'line', 'stage', 'operation', 'task', 'product', 'question']
/** The kinds of box, in the legend's order. */
const KINDS: Band[] = ['energy', 'line', 'stage', 'operation', 'task', 'rest', 'product', 'waste', 'question']
const PLACES: Band[] = ['line', 'stage', 'operation', 'task']
/** The map's sections, left to right: what comes in, the plant, what goes out, and any open question. */
const SECTION_WORDS = (tiered: boolean) => ({
  in: tiered ? 'Comes in' : 'Energy into the site', plant: 'The plant', out: tiered ? 'Goes out' : 'Products made here', question: 'Open questions',
})
/** The legend's words for one node of the band (the site's own node carries only its name and figure). */
const NODE_WORDS: Record<Band, string> = {
  energy: 'comes in', site: '', line: 'line', stage: 'area', operation: 'work centre', task: 'station', product: 'product', question: 'a question is open',
  rest: 'overheads', waste: 'waste',
}
/** V2's tier colours (the drawing's): line rust, stage amber, operation blue, task purple, product green, energy warn. */
const COLOUR: Record<Band, string> = {
  energy: 'var(--ds-warn)', site: 'var(--ds-text-3)', line: 'var(--ds-tier-machine)', stage: 'var(--ds-tier-subprocess)',
  operation: 'var(--ds-tier-operation)', task: 'var(--ds-tier-task)', product: 'var(--ds-tier-product)', question: 'var(--ds-text-3)',
  rest: 'var(--ds-text-2)', waste: '#a0522d',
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
  /** The tier map's box behind it (lib/plant/tier-map.ts): its key, and its figure, words and line in each view. */
  tierKey?: string
  fig?: Record<Mode, TierFig>
  /** An input: the boxes its lines reach in the plant (lit when it is picked). */
  reaches?: string[]
}

// V1's node: about 158 by 70 px on screen at the 90% the map opens at; a line taller for the tier map's line under it.
// 2026-12-11 (her words): left to right, so the plant never reads like a product's bottom-up drawing. Each kind a
// column; the sections' headings above them.
const NODE_W = 176, NODE_H = 92, COL_GAP = 76, OUT_GAP = 128, ROW_GAP = 18, LEFT = 28, HEAD_H = 44, RIGHT_PAD = 40, BOTTOM_PAD = 20
const OPEN_AT = 0.9

const kgWords = (kg: string) => `${Number(kg).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kg`
const figureOf = (n: MapNode, mode: Mode) => {
  if (n.fig) { const v = n.fig[mode].value; return v == null ? null : mode === 'carbon' ? kgWords(v) : usd(v) }
  return mode === 'carbon' ? (n.noEnergy ? 'no energy measured' : n.carbon != null ? kgWords(n.carbon) : null) : n.cost != null ? usd(n.cost) : null
}
/** With no figure to show, the words for why: the tier map's, or the old drawing's (a stream with no bill, a product with no share yet). */
const noFigure = (n: MapNode, d: Drawing, mode: Mode) => {
  if (n.fig) return n.fig[mode].words
  if (n.band === 'energy' && n.cost == null) return 'no bill in the year'
  if (n.band !== 'product') return null
  const p = d.products.find((x) => `p:${x.id}` === n.key)
  return p && p.share.cost == null ? (p.share.said.startsWith('its share') ? 'energy share: not worked out yet' : 'no share this year') : null
}

/** The nodes, from the drawing and the proposals: the tree of places under the site, the streams, products, questions. */
function nodesOf(d: Drawing, proposals: ProposalRow[], plant?: PlantModel | null, tier?: TierMap | null): Map<string, MapNode> {
  const out = new Map<string, MapNode>()
  const add = (n: Omit<MapNode, 'children' | 'through' | 'printed'> & { through?: string[]; cites?: ProposalRow['cites'] }) =>
    out.set(n.key, { children: [], through: [], ...n, printed: PLACES.includes(n.band) && n.cites?.length ? printedAt(n.cites[0]) : null })
  add({ key: 'site', id: null, name: d.site.name, band: 'site', look: 'accepted', carbon: d.site.totalKg, cost: d.site.cost, parent: null })
  // What comes in: the tier map's inputs (a stream the agent proposed keeps its proposal); else the drawing's streams.
  const same = (x: string) => x.trim().toLowerCase()
  const taken = new Set<number>()
  for (const b of tier?.boxes.filter((x) => x.kind === 'input') ?? []) {
    const i = d.streams.findIndex((s) => same(s.name) === same(b.name))
    if (i >= 0) taken.add(i)
    add({ key: b.key, id: i >= 0 ? d.streams[i].id : null, name: b.name, band: 'energy', look: i >= 0 ? d.streams[i].look : 'accepted', carbon: null, cost: null, parent: null })
  }
  d.streams.forEach((s, i) => { if (!taken.has(i)) add({ key: `s:${i}`, id: s.id, name: s.name, band: 'energy', look: s.look, carbon: s.kg, cost: s.cost, parent: null }) })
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
  if (tier) withTier(out, tier)
  return out
}

/** The tier map's figures on the nodes: each box by its place, its product's name, or its own key; Overheads under the site, each waste stream out beside the products. */
function withTier(out: Map<string, MapNode>, tier: TierMap) {
  const same = (x: string) => x.trim().toLowerCase()
  const byPlace = new Map<string, MapNode>()
  for (const n of out.values()) if (n.placeId && n.band !== 'site') byPlace.set(n.placeId, n)
  const fig = (b: TierMap['boxes'][number]) => ({ cost: b.cost, carbon: b.carbon })
  const keyOfPlace = (k: string | undefined) => (!k || k === 'site' ? 'site' : k === 'rest' ? 'rest' : byPlace.get(k.replace(/^place:/, ''))?.key ?? 'site')
  for (const b of tier.boxes) {
    if (b.kind === 'input') {
      const n = out.get(b.key)
      if (n) Object.assign(n, { tierKey: b.key, fig: fig(b), reaches: (b.reaches ?? []).map(keyOfPlace) })
    } else if (b.kind === 'site') {
      Object.assign(out.get('site')!, { tierKey: b.key, fig: fig(b), placeId: b.placeId })
    } else if (b.kind === 'place') {
      const n = byPlace.get(b.placeId!)
      if (n) Object.assign(n, { tierKey: b.key, fig: fig(b) })
    } else if (b.kind === 'product') {
      const n = [...out.values()].find((x) => x.band === 'product' && same(x.name) === same(b.name))
      if (n) Object.assign(n, { tierKey: b.key, fig: fig(b) })
    } else if (b.kind === 'rest') {
      out.set('rest', { key: 'rest', id: null, name: b.name, band: 'rest', look: 'accepted', carbon: null, cost: null, parent: 'site', children: [], through: [], printed: null, tierKey: b.key, fig: fig(b) })
      out.get('site')!.children.push('rest')
    } else if (b.kind === 'waste') {
      out.set(b.key, { key: b.key, id: null, name: b.name, band: 'waste', look: 'accepted', carbon: null, cost: null, parent: null, children: [], through: [keyOfPlace(b.from)], printed: null, tierKey: b.key, fig: fig(b) })
    }
  }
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

/** Auto layout, left to right: each kind a column; the places as a tidy tree out of the site; what comes in beside the
 *  site; the products beside the places that serve them; Overheads in the column of the site's last places. */
function layout(nodes: Map<string, MapNode>, hidden: Set<string>, folded: Set<string>) {
  const deepest = PLACES.filter((b) => [...nodes.values()].some((n) => n.band === b && !hidden.has(n.key))).pop()
  const restCol: Band = deepest ?? 'line'
  const colBand = (n: MapNode): Band => (n.band === 'waste' ? 'product' : n.band === 'rest' ? restCol : n.band)
  const bands = BANDS.filter((b) => [...nodes.values()].some((n) => colBand(n) === b && !hidden.has(n.key)))
  const colOf = new Map(bands.map((b, i) => [b, i]))
  // Each column's left edge; the gap before what goes out is wider, for the lines that fan out to the products.
  const lefts = new Map<Band, number>()
  bands.reduce((x, b, i) => { const at = i === 0 ? x : x + (b === 'product' ? OUT_GAP : COL_GAP); lefts.set(b, at); return at + NODE_W }, LEFT)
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
  // Products beside the places that serve them (the nearest one shown), in order, never on top of each other.
  const shownAbove = (key: string): string => { let k: string | null = key; while (k && hidden.has(k)) k = nodes.get(k)?.parent ?? null; return k ?? 'site' }
  const products = [...nodes.values()].filter((n) => n.band === 'product' || n.band === 'waste').map((p) => {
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
    if (hidden.has(key) || !colOf.has(colBand(n))) continue
    at.set(key, { x: lefts.get(colBand(n))!, y: HEAD_H + (s - min) * (NODE_H + ROW_GAP) })
  }
  const width = Math.max(LEFT, ...[...lefts.values()]) + NODE_W + RIGHT_PAD
  const height = Math.max(...[...at.values()].map((p) => p.y + NODE_H), HEAD_H + NODE_H) + BOTTOM_PAD
  // The sections over the columns: what comes in, the plant (the site and its places), what goes out, open questions.
  const colX = (b: Band) => lefts.get(b)!
  const plantCols = bands.filter((b) => b === 'site' || PLACES.includes(b))
  const sections: Array<{ kind: 'in' | 'plant' | 'out' | 'question'; left: number; width: number }> = []
  if (colOf.has('energy')) sections.push({ kind: 'in', left: colX('energy'), width: NODE_W })
  if (plantCols.length) sections.push({ kind: 'plant', left: colX(plantCols[0]), width: colX(plantCols[plantCols.length - 1]) + NODE_W - colX(plantCols[0]) })
  if (colOf.has('product')) sections.push({ kind: 'out', left: colX('product'), width: NODE_W })
  if (colOf.has('question')) sections.push({ kind: 'question', left: colX('question'), width: NODE_W })
  const colIndex = (k: string) => colOf.get(colBand(nodes.get(k)!)) ?? 0
  return { at, bands, width, height, shownAbove, colBand, colIndex, sections }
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
  /** Cost or carbon, when the page holds the switch; else the map keeps its own. */
  mode?: Mode
  onMode?: (m: Mode) => void
  /** The tier map's figures (lib/plant/tier-map.ts): one map for both views, what comes in, the plant, what goes out. */
  tier?: TierMap | null
}

export function PlantMap({ drawing, proposals, chosen, decision, proposed, accept, reject, onPick, plant, onPlace, mode: given, onMode, tier }: PlantMapProps) {
  const byId = useMemo(() => new Map(proposals.map((p) => [p.id, p])), [proposals])
  const nodes = useMemo(() => nodesOf(drawing, proposals, plant, tier), [drawing, proposals, plant, tier])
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
  const { at, bands, width, height, shownAbove, colBand, colIndex, sections } = useMemo(() => layout(nodes, hidden, folded), [nodes, hidden, folded])

  // The branch a picked node lights: the places above it up to the site, the places under it, and the products they serve.
  const branch = useMemo(() => {
    if (!picked) return null
    const n = nodes.get(picked)
    if (!n) return null
    const lit = new Set<string>([picked])
    if (n.band === 'site') return null
    const up = (k: string | null) => { while (k) { lit.add(k); k = nodes.get(k)?.parent ?? null } }
    // An input lights the boxes its lines reach in the plant; Overheads, the products it is shared to; a waste, where it comes from.
    if (n.band === 'energy') { lit.add('site'); for (const r of n.reaches ?? []) up(r); return lit }
    if (n.band === 'question') return lit
    if (n.band === 'rest') { up('rest'); for (const p of nodes.values()) if (p.band === 'product') lit.add(p.key); return lit }
    if (n.band === 'waste') { for (const t of n.through) up(t); lit.add('site'); return lit }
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

  /** The node in the next column left or right nearest by height, or the next one up or down in its column. */
  const neighbour = (key: string, dir: 'left' | 'right' | 'up' | 'down'): string | null => {
    const me = nodes.get(key)!, p = at.get(key)!
    if (dir === 'up' || dir === 'down') {
      const col = [...at.entries()].filter(([k]) => colBand(nodes.get(k)!) === colBand(me)).sort((a, b) => a[1].y - b[1].y).map(([k]) => k)
      const i = col.indexOf(key)
      return col[i + (dir === 'down' ? 1 : -1)] ?? null
    }
    const band = bands[bands.indexOf(colBand(me)) + (dir === 'right' ? 1 : -1)]
    if (!band) return null
    const col = [...at.entries()].filter(([k]) => colBand(nodes.get(k)!) === band)
    col.sort((a, b) => Math.abs(a[1].y - p.y) - Math.abs(b[1].y - p.y))
    return col[0]?.[0] ?? null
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

  // The lines: collected first, then drawn so that lines into one box enter it at their own points along its top (and
  // leave a box at their own points along its bottom), in the order of their other ends, each crossing the gap above
  // its row at its own height. Lines into one box never lie on top of each other.
  const pending: Array<{ from: string; to: string; draft: boolean; width?: number; dotted?: boolean }> = []
  const litEdge = (a: string, b: string) => !branch || (branch.has(a) && branch.has(b))
  // With the tier map's figures: its lines, each as thick as what it carries in this view (a folded place's into the box it folds into).
  const drawn = new Set<string>()
  if (tier) {
    const byTier = new Map([...nodes.values()].filter((n) => n.tierKey).map((n) => [n.tierKey!, n.key]))
    const agg = new Map<string, { from: string; to: string; v: number | null; dotted: boolean }>()
    for (const l of tier.lines) {
      const a0 = byTier.get(l.from), b = byTier.get(l.to)
      if (!a0 || !b || !at.get(b)) continue
      const a = shownAbove(a0)
      if (!at.get(a) || a === b) continue
      const k = `${a}|${b}`
      const x = agg.get(k) ?? { from: a, to: b, v: null, dotted: !!l.dotted }
      if (l[mode] != null) x.v = (x.v ?? 0) + Number(l[mode])
      agg.set(k, x)
    }
    const max = Math.max(1, ...[...agg.values()].map((x) => x.v ?? 0))
    for (const [k, x] of agg) {
      drawn.add(k)
      // An input with no figure in this view (materials in carbon) still goes in: dotted, as a waste stream is.
      const dotted = x.dotted || (x.v == null && nodes.get(x.from)?.band === 'energy')
      pending.push({ from: x.from, to: x.to, draft: nodes.get(x.to)?.look === 'draft', dotted, width: dotted ? 1.6 : x.v == null ? 1.2 : 1.4 + 8 * Math.sqrt(x.v / max) })
    }
  }
  for (const n of nodes.values()) {
    if (!at.get(n.key)) continue
    if (n.band === 'energy' && !drawn.has(`${n.key}|site`) && at.get('site')) pending.push({ from: n.key, to: 'site', draft: n.look === 'draft' })
    if (n.parent && at.get(n.parent) && !drawn.has(`${n.parent}|${n.key}`)) pending.push({ from: n.parent, to: n.key, draft: n.look === 'draft' })
    if (n.band === 'product' && ![...drawn].some((k) => k.endsWith(`|${n.key}`))) {
      const from = [...new Set(n.through.map(shownAbove))]
      for (const k of from.length ? from : ['site']) if (at.get(k)) pending.push({ from: k, to: n.key, draft: n.look === 'draft' || nodes.get(k)?.look === 'draft' })
    }
  }
  // Left to right: a line leaves its box's right side and enters the next box's left side, each at its own height in
  // the order of its other end; it turns in the gap before the box it enters, each source at its own distance, or, when
  // it skips a column (the site to Overheads), just after the box it leaves, so it never crosses a box.
  const cy = (k: string) => at.get(k)!.y + NODE_H / 2
  const spread = (list: string[], self: string, mine: string) => {
    const i = list.indexOf(mine), n = list.length
    if (n < 2) return cy(self)
    const step = Math.min(14, (NODE_H - 36) / (n - 1))
    return cy(self) + (i - (n - 1) / 2) * step
  }
  const outsOf = new Map<string, string[]>(), insOf = new Map<string, string[]>()
  for (const e of pending) {
    outsOf.set(e.from, [...(outsOf.get(e.from) ?? []), e.to])
    insOf.set(e.to, [...(insOf.get(e.to) ?? []), e.from])
  }
  for (const l of outsOf.values()) l.sort((a, b) => cy(a) - cy(b))
  for (const l of insOf.values()) l.sort((a, b) => cy(a) - cy(b))
  const feeders = new Map<number, string[]>()
  for (const e of pending) { const x = at.get(e.to)!.x; const l = feeders.get(x) ?? []; if (!l.includes(e.from)) l.push(e.from); feeders.set(x, l) }
  for (const l of feeders.values()) l.sort((a, b) => cy(a) - cy(b))
  const edges = pending.map((e) => {
    const a = at.get(e.from)!, b = at.get(e.to)!
    const x1 = a.x + NODE_W, y1 = spread(outsOf.get(e.from)!, e.from, e.to)
    const x2 = b.x, y2 = spread(insOf.get(e.to)!, e.to, e.from)
    const skips = colIndex(e.to) - colIndex(e.from) > 1
    const r = Math.min(6, skips ? outsOf.get(e.from)!.indexOf(e.to) : feeders.get(x2)!.indexOf(e.from))
    const mid = skips ? x1 + 14 + r * 8 : Math.max(x1 + 8, x2 - 16 - r * (x2 - x1 > COL_GAP + 1 ? 14 : 8))
    return { d: `M ${x1} ${y1} H ${mid} V ${y2} H ${x2}`, draft: e.draft, lit: litEdge(e.from, e.to), width: e.width, dotted: e.dotted }
  })

  // The map sits in the middle of the canvas when it is narrower than the view.
  const fullW = Math.max(width, view.w / scale)
  const dx = Math.max(0, (fullW - width) / 2)
  // The one name Tab lands on: the last one moved to, or the site when that one is folded away.
  const tabStop = at.has(active) ? active : 'site'
  // It opens at V1's size, or smaller so the whole width shows (what comes in to what goes out), from the left.
  useLayoutEffect(() => {
    const v = viewport.current
    if (centred.current || !v || !view.w) return
    centred.current = true
    const s = Math.min(OPEN_AT, (v.clientWidth - 24) / width)
    if (s < scale) setScale(Math.max(0.6, Math.floor(s * 100) / 100))
    v.scrollLeft = 0
  })
  const kinds = KINDS.filter((b) => [...nodes.values()].some((n) => n.band === b))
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
              <div className="pm-tree" style={{ left: dx, width, height }}>
              {sections.map((sec) => (
                <div key={sec.kind} className="pm-section" data-kind={sec.kind} style={{ left: sec.left - 14, width: sec.width + 28, top: 6, height: height - 6 }}>
                  <span className="pm-section-head">{SECTION_WORDS(!!tier)[sec.kind]}</span>
                </div>
              ))}
              <svg className="pm-edges" width={width} height={height} aria-hidden focusable="false">
                {edges.map((e, i) => <path key={i} d={e.d} fill="none" stroke={branch && e.lit ? 'var(--ds-green-ink)' : e.dotted ? 'var(--ds-text-3)' : e.width ? 'color-mix(in srgb, var(--ds-green-ink) 55%, var(--ds-line-strong))' : 'var(--ds-line-strong)'}
                  strokeWidth={e.width ?? (branch && e.lit ? 2 : 1.4)} strokeLinejoin="round" strokeDasharray={e.dotted ? '2 4' : e.draft ? '5 4' : undefined} strokeLinecap={e.dotted ? 'round' : undefined} opacity={e.lit ? (e.width ? 0.75 : 1) : 0.25} />)}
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
                      data-testid={n.band === 'energy' ? 'plant-stream' : n.band === 'product' ? 'plant-product' : n.band === 'line' ? 'plant-line' : n.band === 'site' ? 'plant-site' : n.band === 'rest' ? 'plant-rest' : n.band === 'waste' ? 'plant-waste' : 'plant-place'}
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
                      <span className="pm-node-foot"><span>{n.look === 'draft' ? `${NODE_WORDS[n.band]}, draft` : fig || !noFigure(n, drawing, mode) ? NODE_WORDS[n.band] : noFigure(n, drawing, mode)}</span>{fig ? <span className="pm-fig">{fig}</span> : n.printed ? <span className="pm-printed" title={n.printed}>{n.printed}</span> : null}</span>
                      {n.fig?.[mode].sub ? <span className="pm-node-sub" title={n.fig[mode].sub!}>{n.fig[mode].sub}</span> : null}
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

        <div className="pm-corner pm-corner--left">
          <button type="button" className="pm-tiers" aria-expanded={legend} aria-controls="pm-legend" onClick={() => setLegend((x) => !x)}>
            <span aria-hidden className="pm-tiers-dots">{kinds.map((b) => <i key={b} style={{ background: COLOUR[b] }} />)}</span>Key
          </button>
          {legend && (
            <div id="pm-legend" className="pm-legend">
              {kinds.map((b) => <span key={b}><i className="pm-swatch" style={{ borderColor: COLOUR[b] }} />{NODE_WORDS[b]}</span>)}
              <span><i className="pm-swatch pm-swatch--draft" />dashed: a draft, not yet accepted</span>
              {tier && <span>A line is as thick as what it carries in this view; dotted: it goes there, with no figure of its own.</span>}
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
            <Facts n={pickedNode} p={pickedProposal} proposed={proposed} mode={mode} />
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
function Facts({ n, p, proposed, mode }: { n: MapNode; p: ProposalRow | null; proposed: (p: ProposalRow) => ReactNode; mode: Mode }) {
  const proposal = p && (
    <dl className="pm-facts">
      <dt>Proposed</dt><dd>{proposed(p)}</dd>
      {p.why ? <><dt>Why</dt><dd>{p.why}</dd></> : null}
      <dt>Printed at</dt><dd>{p.cites.map((c, i) => <span key={i} title={`${c.file} ${c.row}`} style={{ display: 'block' }}>{printedAt(c)}</span>)}</dd>
    </dl>
  )
  if (n.fig) {
    // The tier map's box: its figure in this view (or why there is none), what makes it up or where it goes, its facts.
    const f = n.fig[mode]
    const fmt = (v: string) => (v === '' ? '' : mode === 'carbon' ? `${kgWords(v)} CO2e` : usd(v))
    return (
      <>
        <div className="pm-panel-summary">{f.value != null ? fmt(f.value) : f.words}{f.sub ? `, ${f.sub}` : ''}.</div>
        {f.lines.length > 0 && (
          <div className="pm-panel-sec">
            <div className="pm-panel-label">{n.band === 'energy' ? 'Where it goes' : n.band === 'product' || n.band === 'waste' ? 'Where it comes from' : 'What makes it up'}</div>
            <table className="pm-lines"><tbody>{f.lines.map((l, i) => <tr key={i}><td>{l.name}</td><td>{fmt(l.value)}</td></tr>)}</tbody></table>
          </div>
        )}
        {f.facts.length > 0 && <div className="pm-panel-sec">{f.facts.map((x, i) => <p key={i} className="pm-panel-fact">{x}</p>)}</div>}
        {proposal}
      </>
    )
  }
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
      {proposal}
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
        {all.filter((n) => n.band === 'product' || n.band === 'waste' || n.band === 'question').map((n) => row(n, 0))}
      </ul>
      <p className="pm-out-note">The full map opens on a computer.</p>
    </div>
  )
}
