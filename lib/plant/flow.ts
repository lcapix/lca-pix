/**
 * The Plant map's overview of the site (2026-12-11, her redesign): what comes into the plant, where it goes inside it
 * (its work centres, the site's rest of overheads, and materials), and what goes out (the products, unused capacity,
 * what is not placed yet). Two views of the same year: its dollars and its carbon.
 *
 * Pure: it reads only what the screens already hold (the Site ledger, the Plant map's model, its drawing) and works
 * nothing out the engine has not. Every link is a line of the books or a figure of the map:
 *   - cost: each profit and loss line goes where a person placed it on Pools; a line split by another file (payroll,
 *     asset list) goes where that file's lines were placed; the bills go to the work centres whose steps carry them
 *     (each product's carried energy split over the centres by the steps' own weights) and the rest to the site's rest;
 *     out of a work centre go the products' hours at its pool rate, its unused capacity and what has no rate yet.
 *   - carbon: each bill's kg, and each other load's (a placed waste stream), goes to the work centre whose steps carry
 *     it, or to the site's rest when no step does (the standing loads, and the part no work centre measures); out go
 *     each product's kg as the steps' weights and the share run give it.
 * Both views add up: what comes in equals what goes out, and each box's in equals its out, to the cent (cost) or the
 * gram (carbon). When they do not, the view says so and by how much, never hides it.
 */
import Decimal from 'decimal.js'
import type { Drawing } from '@/lib/agent/drawing'
import type { Ledger } from '@/lib/workspace/ledger'
import type { MapFigure, MapPlace, PlantModel } from './map'

const D = (x: Decimal.Value | null | undefined) => new Decimal(x == null || x === '' ? 0 : x)
const sum = (xs: Decimal[]) => xs.reduce((a, x) => a.plus(x), D(0))
const key = (s: string) => s.trim().toLowerCase()

export type FlowMode = 'cost' | 'carbon'
export type FlowColumn = 'in' | 'site' | 'out'
export type FlowKind = 'group' | 'stream' | 'load' | 'centre' | 'rest' | 'materials' | 'product' | 'unused' | 'materialsLeft' | 'notPlaced'
export interface FlowLine { name: string; value: string; gap?: boolean }
export interface FlowNode {
  id: string
  column: FlowColumn
  kind: FlowKind
  label: string
  /** Exact: dollars to the cent, or kg CO2e to the gram. */
  value: string
  /** Its share of what came in, in percent to one place. */
  share: string | null
  /** What makes it up, largest first. */
  lines: FlowLine[]
  /** Plain facts shown under it (hours used, a piece's figures, where a stream is measured). */
  facts: string[]
  /** A work centre: the place to open, and the line it stands in. */
  placeId?: string
  within?: string | null
  /** A work centre whose steps carry no energy: said in words, never drawn as zero. */
  noEnergy?: boolean
}
export interface FlowLink { from: string; to: string; value: string; group: string }
export interface FlowView {
  mode: FlowMode
  year: number | null
  site: string
  /** What came in (the left column's total). */
  total: string
  nodes: FlowNode[]
  links: FlowLink[]
  /** Lines the books keep outside making (cost) or loads the view cannot draw (carbon): named, not linked. */
  aside: FlowLine[]
  aside_said: string | null
  tied: boolean
  /** When it does not add up: by how much, in words. */
  off: string[]
}

/** Largest remainder to `places` decimals: the parts add up to the whole exactly. */
export function split(whole: Decimal, weights: Decimal[], places: number): Decimal[] {
  const total = sum(weights)
  if (!weights.length) return []
  if (total.lte(0)) return weights.map((_, i) => (i === 0 ? whole : D(0)))
  const unit = D(10).pow(-places)
  const raw = weights.map((w) => whole.times(w).div(total))
  const floor = raw.map((x) => x.toDecimalPlaces(places, Decimal.ROUND_DOWN))
  let left = whole.minus(sum(floor)).div(unit).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()
  const order = raw.map((x, i) => [x.minus(floor[i]), i] as const).sort((a, b) => b[0].cmp(a[0]) || a[1] - b[1])
  const out = [...floor]
  for (let k = 0; left > 0 && k < order.length; k++, left--) out[order[k][1]] = out[order[k][1]].plus(unit)
  return out
}

const GROUP_WORDS: Record<string, string> = {
  materials: 'Materials and bought-in work',
  people: 'People',
  overhead: 'Machines, buildings and overhead',
  energy: 'Energy',
  notPlaced: 'Not placed yet',
}
const GROUP_ORDER = ['people', 'overhead', 'energy', 'materials', 'notPlaced']
const pct = (part: Decimal, whole: Decimal) => (whole.gt(0) ? part.div(whole).times(100).toDecimalPlaces(1, Decimal.ROUND_HALF_UP).toFixed(1) : null)
const money = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)
const grams = (d: Decimal) => d.toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toFixed(3)
const whole = (s: string | null | undefined) => (s == null ? '' : Number(s).toLocaleString('en-US', { maximumFractionDigits: 2 }))
const dollars = (d: Decimal) => `$${Number(d.toFixed(2)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** The places that do the work: any place but the site that has steps, a pool, or a load of its own. */
function centresOf(plant: PlantModel): MapPlace[] {
  return plant.places.filter((p) => !p.retired && p.kind !== 'site' && (p.steps.length > 0 || p.capacity != null || p.figures.some((f) => !f.rate && !f.standing)))
}
const lineOf = (plant: PlantModel, p: MapPlace): string | null => {
  const parent = plant.places.find((x) => x.id === p.parentId)
  return parent && parent.kind !== 'site' ? parent.name : null
}
/** A figure is energy when its item is one of the bills' services, by the bills' own word. */
const energyWords = (plant: PlantModel) => new Set(plant.bills.flatMap((b) => b.rows.map((r) => key(r.word))))
const isLoad = (f: MapFigure) => !f.rate && f.kg != null && D(f.kg).gt(0)

/** A step figure's part for each product: the steps' own weights (a piece's quantity times pieces made). */
function byProduct(f: MapFigure, total: Decimal, places: number): Map<string, Decimal> {
  const w = f.by.map((b) => D(b.perOne).times(D(b.units)))
  const parts = split(total, w, places)
  const out = new Map<string, Decimal>()
  f.by.forEach((b, i) => out.set(key(b.product), (out.get(key(b.product)) ?? D(0)).plus(parts[i])))
  return out
}

function centreFacts(p: MapPlace, ledger: Ledger | null, energy: Set<string>): { facts: string[]; noEnergy: boolean } {
  const facts: string[] = []
  const used = ledger?.unused.places.find((u) => key(u.place) === key(p.name))
  const cap = p.capacity
  const hours = used?.hours ?? cap?.hours ?? null
  const usedHours = used?.usedHours ?? cap?.usedHours ?? null
  const share = used?.usedShare ?? (hours && usedHours != null && D(hours).gt(0) ? D(usedHours).div(hours).times(100).toDecimalPlaces(1, Decimal.ROUND_HALF_UP).toFixed(1) : null)
  if (hours && usedHours != null) facts.push(`${whole(usedHours)} of ${whole(hours)} h used${share ? ` (${share}%)` : ''}`)
  const loads = p.figures.filter((f) => !f.rate && energy.has(key(f.item)))
  for (const f of loads) facts.push(`${f.label}: ${whole(f.quantity)} ${f.unit}`)
  return { facts, noEnergy: loads.length === 0 }
}

function done(view: Omit<FlowView, 'tied' | 'off'>, places: number): FlowView {
  // Each box's in equals its out; the left column's total equals the right column's.
  const off: string[] = []
  const tol = D(10).pow(-places).times(0.5)
  const inOf = (id: string) => sum(view.links.filter((l) => l.to === id).map((l) => D(l.value)))
  const outOf = (id: string) => sum(view.links.filter((l) => l.from === id).map((l) => D(l.value)))
  for (const n of view.nodes) {
    const v = D(n.value)
    if (n.column === 'in' && outOf(n.id).minus(v).abs().gt(tol)) off.push(`${n.label}: ${v.toFixed(places)} came in and ${outOf(n.id).toFixed(places)} is drawn going on`)
    if (n.column === 'site' && (inOf(n.id).minus(v).abs().gt(tol) || outOf(n.id).minus(v).abs().gt(tol))) off.push(`${n.label}: ${inOf(n.id).toFixed(places)} in, ${outOf(n.id).toFixed(places)} out, ${v.toFixed(places)} held`)
    if (n.column === 'out' && inOf(n.id).minus(v).abs().gt(tol)) off.push(`${n.label}: ${v.toFixed(places)} out and ${inOf(n.id).toFixed(places)} drawn into it`)
  }
  const ins = sum(view.nodes.filter((n) => n.column === 'in').map((n) => D(n.value)))
  const outs = sum(view.nodes.filter((n) => n.column === 'out').map((n) => D(n.value)))
  if (ins.minus(outs).abs().gt(tol)) off.push(`${ins.toFixed(places)} came in and ${outs.toFixed(places)} went out`)
  for (const l of view.links) if (D(l.value).lt(0)) off.push(`a link from ${l.from} to ${l.to} is negative (${l.value})`)
  return { ...view, links: view.links.filter((l) => D(l.value).gt(0)), tied: off.length === 0, off }
}

/** The year's dollars: the books' lines in, the site's boxes, the ledger's landings out. */
export function costFlow(ledger: Ledger | null, plant: PlantModel | null): FlowView | null {
  // The overview reads the accounts; a site with its bills alone keeps the energy flow it had.
  if (!ledger || !plant || ledger.base.from !== 'accounts') return null
  const making = D(ledger.base.amount)
  const nodes: FlowNode[] = []
  const links: FlowLink[] = []
  const link = (from: string, to: string, value: Decimal, group: string) => { if (!value.isZero()) links.push({ from, to, value: money(value), group }) }
  const energy = energyWords(plant)
  const centres = centresOf(plant)
  const centreId = (placeId: string | null | undefined) => (placeId && centres.some((c) => c.id === placeId) ? `centre:${placeId}` : null)

  // 1. In: the profit and loss's lines in making, by the books' groups.
  const plMaking = ledger.lines.filter((l) => l.inMaking)
  const groups = new Map<string, typeof plMaking>()
  for (const l of plMaking) {
    const g = l.placed == null || l.group === 'notPlaced' ? 'notPlaced' : l.group ?? 'notPlaced'
    groups.set(g, [...(groups.get(g) ?? []), l])
  }
  for (const g of GROUP_ORDER) {
    const ls = groups.get(g)
    if (!ls?.length) continue
    const v = sum(ls.map((l) => D(l.amount)))
    nodes.push({ id: `in:${g}`, column: 'in', kind: 'group', label: GROUP_WORDS[g] ?? g, value: money(v), share: pct(v, making), lines: ls.map((l) => ({ name: l.ref && l.ref !== l.name ? `${l.ref} ${l.name}` : l.name, value: D(l.amount).toFixed(2) })).sort((a, b) => D(b.value).cmp(a.value)), facts: [] })
  }

  // 2. The site: its work centres, the site's rest, materials.
  const restLines: FlowLine[] = []
  const centreIn = new Map<string, Decimal>()
  const add = (id: string, v: Decimal) => centreIn.set(id, (centreIn.get(id) ?? D(0)).plus(v))
  let restIn = D(0), materialsIn = D(0), notPlacedDirect = D(0)
  // With a profit and loss, another file's lines (payroll, asset list) are not in making themselves: they split its lines.
  const others = ledger.lines.filter((l) => !l.inMaking && (l.group === 'people' || l.group === 'overhead') && l.placed !== 'outside')
  const fileLines = plMaking.filter((l) => l.placed === 'file')
  const route = (from: string, l: { name: string; amount: string; placed?: string | null; placeId?: string | null }) => {
    const v = D(l.amount)
    if (l.placed === 'place') {
      const c = centreId(l.placeId)
      if (c) { add(c, v); link(from, c, v, from); return }
      notPlacedDirect = notPlacedDirect.plus(v); link(from, 'out:notPlaced', v, from); return
    }
    if (l.placed === 'rest') { restIn = restIn.plus(v); restLines.push({ name: l.name, value: v.toFixed(2) }); link(from, 'rest', v, from); return }
    if (l.placed === 'parts') { materialsIn = materialsIn.plus(v); link(from, 'materials', v, from); return }
    notPlacedDirect = notPlacedDirect.plus(v); link(from, 'out:notPlaced', v, from)
  }
  for (const [g, ls] of groups) {
    for (const l of ls) {
      if (l.placed === 'bills' || l.placed === 'file') continue
      route(`in:${g}`, l)
    }
  }
  // Lines split by another file (payroll, asset list): that file's lines, each where it was placed, from the group of
  // the lines that point to it; whatever of them the file does not hold is not placed yet.
  if (fileLines.length) {
    const g = fileLines[0].group === 'notPlaced' || fileLines[0].placed == null ? 'notPlaced' : fileLines[0].group ?? 'people'
    const want = sum(fileLines.map((l) => D(l.amount)))
    const got = sum(others.map((l) => D(l.amount)))
    for (const l of others) route(`in:${g}`, l)
    const gap = want.minus(got)
    if (gap.gt(0)) { notPlacedDirect = notPlacedDirect.plus(gap); link(`in:${g}`, 'out:notPlaced', gap, `in:${g}`) }
  }
  // The bills: each product's carried energy over the centres by its steps' weights there; the rest to the site's rest.
  const E = sum((groups.get('energy') ?? []).filter((l) => l.placed === 'bills').map((l) => D(l.amount)))
  const carriedAt = new Map<string, Map<string, Decimal>>() // centre id -> product -> $
  for (const row of ledger.products.rows) {
    const weights: Array<[string, Decimal]> = []
    for (const c of centres) {
      const w = sum(c.figures.filter((f) => !f.rate && !f.standing && energy.has(key(f.item)) && f.cost != null).map((f) => byProduct(f, D(f.cost!), 2).get(key(row.product)) ?? D(0)))
      if (w.gt(0)) weights.push([`centre:${c.id}`, w])
    }
    const parts = split(D(row.carried), weights.map(([, w]) => w), 2)
    weights.forEach(([id], i) => { const m = carriedAt.get(id) ?? new Map(); m.set(key(row.product), parts[i]); carriedAt.set(id, m) })
    if (!weights.length && D(row.carried).gt(0)) { const m = carriedAt.get('rest') ?? new Map(); m.set(key(row.product), D(row.carried)); carriedAt.set('rest', m) }
  }
  let carried = D(0)
  for (const [id, m] of carriedAt) {
    const v = sum([...m.values()])
    if (id === 'rest') continue
    carried = carried.plus(v); add(id, v); link('in:energy', id, v, 'in:energy')
  }
  const restCarried = sum([...(carriedAt.get('rest')?.values() ?? [])])
  const billsRest = E.minus(carried)
  if (E.gt(0) || billsRest.lt(0)) {
    restIn = restIn.plus(billsRest)
    link('in:energy', 'rest', billsRest, 'in:energy')
    const standing = plant.places.flatMap((p) => p.figures.filter((f) => f.standing && energy.has(key(f.item)) && f.cost != null).map((f) => ({ name: f.label, value: D(f.cost!).toFixed(2) })))
    const gapCost = billsRest.minus(sum(standing.map((s) => D(s.value)))).minus(restCarried)
    restLines.push(...standing)
    if (gapCost.gt(0)) restLines.push({ name: 'Energy at no work centre', value: gapCost.toFixed(2), gap: true })
    if (restCarried.gt(0)) restLines.push({ name: 'Energy carried by steps at the site itself', value: restCarried.toFixed(2) })
  }

  for (const c of centres) {
    const id = `centre:${c.id}`
    const v = centreIn.get(id) ?? D(0)
    const { facts, noEnergy } = centreFacts(c, ledger, energy)
    const lines: FlowLine[] = links.filter((l) => l.to === id).map((l) => ({ name: nodes.find((n) => n.id === l.from)?.label ?? l.from, value: l.value }))
    nodes.push({ id, column: 'site', kind: 'centre', label: c.name, value: money(v), share: pct(v, making), lines, facts, placeId: c.id, within: lineOf(plant, c), noEnergy })
  }
  nodes.push({ id: 'rest', column: 'site', kind: 'rest', label: "Overheads (the site's rest)", value: money(restIn), share: pct(restIn, making), lines: restLines.sort((a, b) => D(b.value).cmp(a.value)), facts: [] })
  if (materialsIn.gt(0)) nodes.push({ id: 'materials', column: 'site', kind: 'materials', label: 'Materials', value: money(materialsIn), share: pct(materialsIn, making), lines: ledger.materials.lines.map((l) => ({ name: l.name, value: l.amount })), facts: [] })

  // 3. Out: the products, unused capacity, materials not in a product, not placed yet.
  const restKey = ledger.pots.find((p) => p.pot === "The site's rest")?.how.match(/shared by (.+)$/)?.[1] ?? null
  if (restKey) nodes.find((n) => n.id === 'rest')!.facts.push(`shared to the products by ${restKey}`)
  let outNotPlaced = notPlacedDirect
  for (const row of ledger.products.rows) {
    const id = `out:product:${key(row.product)}`
    const whole_ = plant.products.find((p) => key(p.product) === key(row.product))?.whole
    const facts: string[] = []
    if (row.units) facts.push(`${whole(row.units)} ${row.unit ?? 'made'}`)
    if (row.perUnit) facts.push(`${dollars(D(row.perUnit))} a ${row.unit === 'pieces' ? 'piece' : 'unit'}`)
    if (whole_?.perOneKg) facts.push(`${D(whole_.perOneKg).toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toFixed(3)} kg CO2e a ${whole_.unit ?? 'unit'}`)
    nodes.push({ id, column: 'out', kind: 'product', label: row.part ? `${row.product} (a part)` : row.product, value: row.total, share: pct(D(row.total), making), lines: [], facts })
    for (const pl_ of row.places) {
      const c = centres.find((x) => key(x.name) === key(pl_.place))
      link(c ? `centre:${c.id}` : 'rest', id, D(pl_.amount), c ? `centre:${c.id}` : 'rest')
    }
    for (const [cid, m] of carriedAt) link(cid, id, m.get(key(row.product)) ?? D(0), cid)
    link('rest', id, D(row.share), 'rest')
    link('materials', id, D(row.parts), 'materials')
  }
  // Out of each centre: its unused capacity, and what of it reaches no product (no rate, or another year's lines).
  for (const c of centres) {
    const id = `centre:${c.id}`
    const u = ledger.unused.places.find((x) => key(x.place) === key(c.name))
    link(id, 'out:unused', D(u?.amount ?? 0), id)
    const out = sum(links.filter((l) => l.from === id).map((l) => D(l.value)))
    const left = D(nodes.find((n) => n.id === id)!.value).minus(out)
    if (left.gt(0)) { outNotPlaced = outNotPlaced.plus(left); link(id, 'out:notPlaced', left, id) }
  }
  const restOut = sum(links.filter((l) => l.from === 'rest').map((l) => D(l.value)))
  const restLeft = restIn.minus(restOut)
  if (restLeft.gt(0)) { outNotPlaced = outNotPlaced.plus(restLeft); link('rest', 'out:notPlaced', restLeft, 'rest') }
  const unused = D(ledger.unused.amount)
  if (unused.gt(0)) nodes.push({ id: 'out:unused', column: 'out', kind: 'unused', label: 'Unused capacity', value: money(unused), share: pct(unused, making), lines: ledger.unused.places.map((p) => ({ name: p.place, value: p.amount })), facts: ['hours paid for that no product used'] })
  if (materialsIn.gt(0)) {
    const inProducts = sum(ledger.products.rows.map((r) => D(r.parts)))
    const stays = materialsIn.minus(inProducts)
    link('materials', 'out:materialsLeft', stays, 'materials')
    if (stays.gt(0)) nodes.push({ id: 'out:materialsLeft', column: 'out', kind: 'materialsLeft', label: 'Materials not in a product yet', value: money(stays), share: pct(stays, making), lines: ledger.materials.left.map((l) => ({ name: l.what, value: l.amount })), facts: [D(ledger.materials.inProducts).isZero() ? 'no part is priced from purchases yet' : `${dollars(D(ledger.materials.inProducts))} is in the products`] })
  }
  if (outNotPlaced.gt(0)) nodes.push({ id: 'out:notPlaced', column: 'out', kind: 'notPlaced', label: 'Not placed yet', value: money(outNotPlaced), share: pct(outNotPlaced, making), lines: ledger.notPlaced.lines.map((l) => ({ name: l.what, value: l.amount })), facts: [] })

  const outside = ledger.lines.filter((l) => l.placed === 'outside' && l.group !== 'sales')
  return done({
    mode: 'cost', year: ledger.year, site: plant.site.name, total: money(making), nodes, links,
    aside: outside.map((l) => ({ name: l.name, value: l.amount })),
    aside_said: outside.length ? 'Outside making (not drawn)' : null,
  }, 2)
}

/** The year's carbon: the bills' kg and the other loads in, the site's boxes, the products' kg out. */
export function carbonFlow(plant: PlantModel | null, drawing: Drawing | null): FlowView | null {
  if (!plant || !plant.bills.length) return null
  const nodes: FlowNode[] = []
  const links: FlowLink[] = []
  const link = (from: string, to: string, value: Decimal, group: string) => { if (!value.isZero()) links.push({ from, to, value: grams(value), group }) }
  const energy = energyWords(plant)
  const centres = centresOf(plant)
  const centreIds = new Set(centres.map((c) => c.id))

  // 1. In: each bill's service (every bill check of the site), then every other load the steps carry (a waste stream).
  const streams = new Map<string, { word: string; unit: string | null; kg: Decimal; quantity: Decimal | null; gap: Decimal; gapQty: Decimal | null }>()
  for (const b of plant.bills) for (const r of b.rows) {
    const s = streams.get(key(r.word)) ?? { word: r.word, unit: r.unit, kg: D(0), quantity: D(0), gap: D(0), gapQty: D(0) }
    s.kg = s.kg.plus(r.metered.kg)
    s.quantity = s.quantity && r.metered.quantity != null ? s.quantity.plus(r.metered.quantity) : null
    s.gap = s.gap.plus(r.gap.kg)
    s.gapQty = s.gapQty && r.gap.quantity != null ? s.gapQty.plus(r.gap.quantity) : null
    streams.set(key(r.word), s)
  }
  const loads = new Map<string, { label: string; unit: string; kg: Decimal; quantity: Decimal }>()
  for (const p of plant.places) for (const f of p.figures) {
    if (!isLoad(f) || energy.has(key(f.item))) continue
    const l = loads.get(key(f.item)) ?? { label: f.label, unit: f.unit, kg: D(0), quantity: D(0) }
    l.kg = l.kg.plus(f.kg!); l.quantity = l.quantity.plus(f.quantity)
    loads.set(key(f.item), l)
  }
  const total = sum([...streams.values()].map((s) => s.kg)).plus(sum([...loads.values()].map((l) => l.kg)))
  for (const [k, s] of streams) nodes.push({ id: `in:stream:${k}`, column: 'in', kind: 'stream', label: s.word, value: grams(s.kg), share: pct(s.kg, total), lines: [], facts: s.quantity ? [`${whole(s.quantity.toFixed())} ${s.unit ?? ''} on the bills`.trim()] : [] })
  for (const [k, l] of loads) nodes.push({ id: `in:load:${k}`, column: 'in', kind: 'load', label: l.label, value: grams(l.kg), share: pct(l.kg, total), lines: [], facts: [`${whole(l.quantity.toFixed(2))} ${l.unit}`] })
  const inId = (f: MapFigure) => (energy.has(key(f.item)) ? `in:stream:${key(f.item)}` : `in:load:${key(f.item)}`)

  // 2. The site: each centre's steps' loads; the site's rest: the standing loads and what no work centre measures.
  const atCentre = new Map<string, Map<string, Decimal>>() // centre -> product -> kg
  const restLines: FlowLine[] = []
  let restIn = D(0)
  for (const c of centres) {
    const id = `centre:${c.id}`
    let v = D(0)
    for (const f of c.figures.filter((x) => isLoad(x) && !x.standing)) {
      const kg = D(f.kg!)
      v = v.plus(kg); link(inId(f), id, kg, inId(f))
      for (const [p, part] of byProduct(f, kg, 3)) { const m = atCentre.get(id) ?? new Map(); m.set(p, (m.get(p) ?? D(0)).plus(part)); atCentre.set(id, m) }
    }
    const { facts, noEnergy } = centreFacts(c, null, energy)
    nodes.push({ id, column: 'site', kind: 'centre', label: c.name, value: grams(v), share: pct(v, total), lines: c.figures.filter((x) => isLoad(x) && !x.standing).map((f) => ({ name: f.label, value: grams(D(f.kg!)) })), facts, placeId: c.id, within: lineOf(plant, c), noEnergy })
  }
  for (const p of plant.places) for (const f of p.figures) {
    if (!isLoad(f)) continue
    if (f.standing || !centreIds.has(p.id)) {
      const kg = D(f.kg!)
      restIn = restIn.plus(kg); link(inId(f), 'rest', kg, inId(f))
      restLines.push({ name: p.kind === 'site' ? f.label : `${f.label} (${p.name})`, value: grams(kg) })
    }
  }
  for (const [k, s] of streams) {
    if (s.gap.isZero()) continue
    restIn = restIn.plus(s.gap); link(`in:stream:${k}`, 'rest', s.gap, `in:stream:${k}`)
    restLines.push({ name: `${s.word} at no work centre${s.gapQty ? ` (${whole(s.gapQty.toFixed())} ${s.unit ?? ''})` : ''}`.replace(/ \)/, ')'), value: grams(s.gap), gap: true })
  }
  nodes.push({ id: 'rest', column: 'site', kind: 'rest', label: "Overheads (the site's rest)", value: grams(restIn), share: pct(restIn, total), lines: restLines.sort((a, b) => D(b.value).cmp(a.value)), facts: [] })

  // 3. Out: each product's kg from this site (its steps' loads and its share of the rest), and what is not shared.
  let shared = D(0)
  for (const p of plant.products) {
    const id = `out:product:${key(p.product)}`
    let v = D(0)
    for (const [cid, m] of atCentre) { const kg = m.get(key(p.product)) ?? D(0); v = v.plus(kg); link(cid, id, kg, cid) }
    const share = D(p.share?.kg ?? 0)
    v = v.plus(share); shared = shared.plus(share); link('rest', id, share, 'rest')
    const facts: string[] = []
    if (p.whole?.units) facts.push(`${whole(p.whole.units)} ${p.whole.unit === 'piece' ? 'pieces' : `${p.whole.unit ?? ''}s`.trim()}`)
    if (p.whole?.perOneKg) facts.push(`${D(p.whole.perOneKg).toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toFixed(3)} kg CO2e a ${p.whole.unit ?? 'unit'} with its parts`)
    nodes.push({ id, column: 'out', kind: 'product', label: p.product, value: grams(v), share: pct(v, total), lines: [], facts })
  }
  const notShared = restIn.minus(shared)
  if (notShared.gt(D('0.0005'))) {
    link('rest', 'out:notPlaced', notShared, 'rest')
    nodes.push({ id: 'out:notPlaced', column: 'out', kind: 'notPlaced', label: 'Not shared to a product', value: grams(notShared), share: pct(notShared, total), lines: (drawing?.remainder?.reasons ?? []).map((r) => ({ name: r, value: '' })), facts: [] })
  }
  // Each centre's kg that no product's steps carry (a step with no product named) stays named.
  for (const c of centres) {
    const id = `centre:${c.id}`
    const left = D(nodes.find((n) => n.id === id)!.value).minus(sum(links.filter((l) => l.from === id).map((l) => D(l.value))))
    if (left.gt(D('0.0005'))) {
      link(id, 'out:notPlaced', left, id)
      const np = nodes.find((n) => n.id === 'out:notPlaced')
      if (np) np.value = grams(D(np.value).plus(left))
      else nodes.push({ id: 'out:notPlaced', column: 'out', kind: 'notPlaced', label: 'Not shared to a product', value: grams(left), share: pct(left, total), lines: [], facts: [] })
    }
  }
  return done({
    mode: 'carbon', year: plant.year, site: plant.site.name, total: grams(total), nodes, links,
    aside: [], aside_said: "Bought-in parts' carbon is in each product's figure from its recipe; it is not this site's, so it is not drawn here.",
  }, 3)
}

export function siteFlow(ledger: Ledger | null, plant: PlantModel | null, drawing: Drawing | null): { cost: FlowView | null; carbon: FlowView | null } {
  return { cost: costFlow(ledger, plant), carbon: carbonFlow(plant, drawing) }
}
