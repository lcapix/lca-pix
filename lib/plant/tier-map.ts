/**
 * The tier map's figures (2026-12-11, her redesign): one map for cost and carbon. The same boxes in both views; only
 * the figures and the lines' thickness change.
 *   - Comes in: each bill's service (electricity, natural gas, water when its bill is in) and the materials bought.
 *   - The plant, in the middle: the site, its lines and work centres (each with its people, machines and energy, the
 *     hours it used and what it left unused), and the site's rest of overheads beside them. Unused capacity stays here.
 *   - Goes out: the products, and each waste stream once it is recorded (its carbon and its hauler's dollars are
 *     already in the products; the box says so and adds nothing).
 * A box with nothing in a view says so in words, never a drawn zero.
 *
 * Pure: every figure is one the Plant map's overview already works out and ties (lib/plant/flow.ts), or a bill's,
 * a product's or a line of the books as the screens hold them. Nothing new is worked out here.
 */
import Decimal from 'decimal.js'
import type { Drawing } from '@/lib/agent/drawing'
import type { Ledger } from '@/lib/workspace/ledger'
import { carbonFlow, costFlow, type FlowLine, type FlowView } from './flow'
import type { MapPlace, PlantModel } from './map'
import { WASTE_LINE } from './waste-overhead'

const D = (x: Decimal.Value | null | undefined) => new Decimal(x == null || x === '' ? 0 : x)
const sum = (xs: Decimal[]) => xs.reduce((a, x) => a.plus(x), D(0))
const key = (s: string) => s.trim().toLowerCase()
const money = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)
const grams = (d: Decimal) => d.toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toFixed(3)
const whole = (s: Decimal.Value | null | undefined) => (s == null ? '' : Number(s).toLocaleString('en-US', { maximumFractionDigits: 2 }))
const dollars = (d: Decimal) => `$${Number(d.toFixed(2)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export type TierMode = 'cost' | 'carbon'
export interface TierFig {
  /** Exact: dollars to the cent (cost) or kg CO2e to the gram (carbon); null when this view has no figure for it. */
  value: string | null
  /** Said in place of a figure: why there is none. */
  words: string | null
  /** One short line on the box under its figure. */
  sub: string | null
  /** What makes it up, or where it goes, largest first. */
  lines: FlowLine[]
  /** Plain facts for its panel. */
  facts: string[]
}
export type TierKind = 'input' | 'site' | 'place' | 'rest' | 'product' | 'waste'
export interface TierBox {
  key: string
  kind: TierKind
  name: string
  /** A place on the plant's own map (the site, a line, a work centre). */
  placeId?: string
  /** A product, by its name as Products has it. */
  product?: string
  /** An input: the boxes its lines reach inside the plant (places by id, or 'rest'). */
  reaches?: string[]
  /** A waste stream: the place whose steps send it out. */
  from?: string
  cost: TierFig
  carbon: TierFig
}
/** A line between two boxes, with its figure in each view (null: drawn thin, it has no figure in that view). */
export interface TierLine { from: string; to: string; cost: string | null; carbon: string | null; dotted?: boolean }
export interface TierMap {
  year: number | null
  boxes: TierBox[]
  lines: TierLine[]
  /** Which views have figures: cost needs the books (a profit and loss), carbon the bills. */
  has: Record<TierMode, boolean>
  tied: Record<TierMode, boolean>
  /** When a view does not add up: by how much, in words. */
  off: string[]
}

const fig = (p: Partial<TierFig> = {}): TierFig => ({ value: null, words: null, sub: null, lines: [], facts: [], ...p })
const nodeOf = (v: FlowView | null, id: string) => v?.nodes.find((n) => n.id === id) ?? null
const byValue = (a: FlowLine, b: FlowLine) => D(b.value).cmp(a.value)
/** Lines of the same name as one (a group's several book lines into a place), largest first. */
const merged = (ls: FlowLine[], places: number): FlowLine[] => {
  const out = new Map<string, Decimal>()
  for (const l of ls) out.set(l.name, (out.get(l.name) ?? D(0)).plus(l.value || 0))
  return [...out].map(([name, v]) => ({ name, value: v.toFixed(places) })).sort(byValue)
}
const energyWords = (plant: PlantModel) => new Set(plant.bills.flatMap((b) => b.rows.map((r) => key(r.word))))
const isLoad = (f: MapPlace['figures'][number]) => !f.rate && f.kg != null && D(f.kg).gt(0)

/** The places drawn in the middle: every place but the site, its tree by parent. */
function treeOf(plant: PlantModel) {
  const site = plant.places.find((p) => p.kind === 'site') ?? null
  const live = plant.places.filter((p) => !p.retired && p.kind !== 'site')
  const kids = new Map<string, MapPlace[]>()
  for (const p of live) {
    const parent = p.parentId && live.some((x) => x.id === p.parentId) ? p.parentId : 'site'
    kids.set(parent, [...(kids.get(parent) ?? []), p])
  }
  return { site, live, kids }
}

export function tierMap(ledger: Ledger | null, plant: PlantModel | null, drawing: Drawing | null): TierMap | null {
  if (!plant) return null
  const cv = costFlow(ledger, plant)
  const kv = carbonFlow(plant, drawing)
  if (!cv && !kv) return null
  const boxes: TierBox[] = []
  const lines: TierLine[] = []
  const off: string[] = [...(cv?.off ?? []).map((o) => `cost: ${o}`), ...(kv?.off ?? []).map((o) => `carbon: ${o}`)]
  const energy = energyWords(plant)
  const { site, live, kids } = treeOf(plant)
  const centreOf = (id: string) => `centre:${id}`

  // 1. Comes in: each bill's service (what the bills metered), then the materials bought.
  const streams = new Map<string, { word: string; unit: string | null; cost: Decimal; kg: Decimal; quantity: Decimal | null; gapCost: Decimal; gapKg: Decimal }>()
  for (const b of plant.bills) for (const r of b.rows) {
    const s = streams.get(key(r.word)) ?? { word: r.word, unit: r.unit, cost: D(0), kg: D(0), quantity: D(0), gapCost: D(0), gapKg: D(0) }
    s.cost = s.cost.plus(r.metered.cost); s.kg = s.kg.plus(r.metered.kg)
    s.quantity = s.quantity && r.metered.quantity != null ? s.quantity.plus(r.metered.quantity) : null
    s.gapCost = s.gapCost.plus(r.gap.cost); s.gapKg = s.gapKg.plus(r.gap.kg)
    streams.set(key(r.word), s)
  }
  for (const [k, s] of streams) {
    const goes = { cost: [] as FlowLine[], carbon: [] as FlowLine[] }
    const reaches = new Set<string>()
    for (const p of plant.places) for (const f of p.figures) {
      if (f.rate || key(f.item) !== k) continue
      const at = p.kind === 'site' || f.standing ? `${f.label}${p.kind === 'site' ? '' : ` (${p.name})`}, in Overheads` : `${p.name} (${f.label.toLowerCase()})`
      reaches.add(p.kind === 'site' || f.standing ? 'rest' : p.id)
      if (f.cost != null && D(f.cost).gt(0)) goes.cost.push({ name: at, value: money(D(f.cost)) })
      if (f.kg != null && D(f.kg).gt(0)) goes.carbon.push({ name: at, value: grams(D(f.kg)) })
    }
    if (s.gapCost.gt(0) || s.gapKg.gt(0)) reaches.add('rest')
    if (s.gapCost.gt(0)) goes.cost.push({ name: 'At no work centre, in Overheads', value: money(s.gapCost), gap: true })
    if (s.gapKg.gt(0)) goes.carbon.push({ name: 'At no work centre, in Overheads', value: grams(s.gapKg), gap: true })
    const onBills = s.quantity ? [`${whole(s.quantity.toFixed())} ${s.unit ?? ''} on the bills`.trim()] : []
    boxes.push({
      key: `in:${k}`, kind: 'input', name: s.word, reaches: [...reaches],
      cost: cv ? fig({ value: money(s.cost), lines: goes.cost.sort(byValue), facts: onBills }) : fig({ words: 'no books in yet' }),
      carbon: fig({ value: grams(s.kg), lines: goes.carbon.sort(byValue), facts: onBills }),
    })
    lines.push({ from: `in:${k}`, to: 'site', cost: cv ? money(s.cost) : null, carbon: grams(s.kg) })
  }
  const mat = nodeOf(cv, 'in:materials')
  if (mat || (cv && plant.products.length)) {
    const left = nodeOf(cv, 'out:materialsLeft')
    const parts = sum(ledger?.products.rows.map((r) => D(r.parts)) ?? [])
    // A product's figure on Products, past what this site gives it, is its parts and their transport (its recipe).
    const recipe = plant.products.map((p) => {
      const here = nodeOf(kv, `out:product:${key(p.product)}`)
      const rest = p.whole?.yearKg != null && here ? D(p.whole.yearKg).minus(here.value) : null
      return rest && rest.gt(0) ? { name: `${p.product}: its parts and their transport`, value: grams(rest) } : null
    }).filter((x): x is FlowLine => !!x)
    boxes.push({
      key: 'in:materials', kind: 'input', name: 'Materials bought',
      cost: mat ? fig({
        value: mat.value, lines: mat.lines,
        sub: left && D(left.value).gt(0) ? (parts.isZero() ? 'none priced into a product yet' : `${dollars(D(left.value))} not in a product yet`) : null,
        facts: left && D(left.value).gt(0) ? [parts.isZero() ? 'No part is priced from purchases yet, so none of it is in a product.' : `${dollars(parts)} of it is in the products.`] : [],
      }) : fig({ words: 'none in the books' }),
      carbon: fig({ words: "in each product's recipe", lines: recipe, facts: ["A bought part's carbon is in each product's figure, from its recipe; it is not this site's, so no line carries it here."] }),
    })
    lines.push({ from: 'in:materials', to: 'site', cost: mat?.value ?? null, carbon: null, dotted: !mat })
  }

  // 2. The plant: each place, the site's rest, the site.
  const unusedOf = (p: MapPlace) => ledger?.unused.places.find((u) => key(u.place) === key(p.name)) ?? null
  const accountsAt = (p: MapPlace): FlowLine[] => (ledger?.lines ?? [])
    .filter((l) => l.placed === 'place' && l.placeId === p.id && l.group !== 'sales')
    .map((l) => ({ name: l.ref && l.ref !== l.name ? `${l.ref} ${l.name}` : `${l.name}, ${l.file}`, value: D(l.amount).toFixed(2) }))
    .sort(byValue)
  const value = new Map<string, { cost: Decimal | null; carbon: Decimal | null }>()
  const place = (p: MapPlace): { cost: Decimal | null; carbon: Decimal | null } => {
    const under = (kids.get(p.id) ?? []).map(place)
    const c = nodeOf(cv, centreOf(p.id)), k = nodeOf(kv, centreOf(p.id))
    const addUp = (own: string | null | undefined, part: 'cost' | 'carbon') => {
      const xs = [own != null ? D(own) : null, ...under.map((u) => u[part])].filter((x): x is Decimal => x != null)
      return xs.length ? sum(xs) : null
    }
    const v = { cost: cv ? addUp(c?.value, 'cost') : null, carbon: kv ? addUp(k?.value, 'carbon') : null }
    value.set(p.id, v)
    const u = unusedOf(p)
    const used = c?.facts.find((f) => / h used/.test(f)) ?? k?.facts.find((f) => / h used/.test(f)) ?? null
    const usedShare = u?.usedShare ?? used?.match(/\(([\d.]+)%\)/)?.[1] ?? null
    const sub = usedShare != null ? `${usedShare}% of its hours used` : null
    const hours = used ? [`${used.charAt(0).toUpperCase()}${used.slice(1)}.`] : []
    const unused = u && D(u.amount).gt(0) ? [`Unused: ${whole(u.hours != null && u.usedHours != null ? D(u.hours).minus(u.usedHours) : null)} h, ${dollars(D(u.amount))}; it stays here, no product carries it.`] : []
    const isLine = (kids.get(p.id) ?? []).length > 0 && !c && !k
    const sumWords = isLine ? `the places under it` : null
    const noLoad = k?.noEnergy && D(k.value).isZero() && !under.some((x) => x.carbon?.gt(0))
    boxes.push({
      key: `place:${p.id}`, kind: 'place', name: p.name, placeId: p.id,
      cost: !cv ? fig({ words: 'no books in yet' }) : v.cost == null ? fig({ words: 'no spend placed here' }) : fig({
        value: money(v.cost), sub,
        lines: c ? merged(c.lines.map((l) => ({ name: l.name === 'Energy' ? 'Energy its steps carry' : l.name, value: l.value })), 2) : [],
        facts: [...hours, ...unused, ...(sumWords ? [`Adds up ${sumWords}.`] : [])],
      }),
      carbon: !kv ? fig({ words: 'no bills in yet' }) : noLoad || v.carbon == null ? fig({ words: 'no energy measured', sub, facts: [...hours, 'Its steps carry no energy or other load: nothing is measured here.'] }) : fig({
        value: grams(v.carbon), sub, lines: k ? k.lines.slice().sort(byValue) : [], facts: [...hours, ...(sumWords ? [`Adds up ${sumWords}.`] : [])],
      }),
    })
    const accounts = accountsAt(p)
    if (accounts.length) boxes[boxes.length - 1].cost.facts.push(...accounts.map((a) => `${a.name}: ${dollars(D(a.value))}`))
    return v
  }
  const tops = (kids.get('site') ?? []).map(place)
  const rc = nodeOf(cv, 'rest'), rk = nodeOf(kv, 'rest')
  boxes.push({
    key: 'rest', kind: 'rest', name: "Overheads (the site's rest)",
    cost: rc ? fig({ value: rc.value, lines: rc.lines, facts: rc.facts.map((f) => f.charAt(0).toUpperCase() + f.slice(1) + '.') }) : fig({ words: 'no books in yet' }),
    carbon: rk ? fig({ value: rk.value, lines: rk.lines, facts: ["The standing loads (lighting, heating) and what no work centre measures; shared to the products."] }) : fig({ words: 'no bills in yet' }),
  })
  const siteName = site?.name ?? plant.site.name
  const materialsLeft = D(nodeOf(cv, 'out:materialsLeft')?.value ?? 0)
  const notPlacedCost = D(nodeOf(cv, 'out:notPlaced')?.value ?? 0)
  const groups = (cv?.nodes ?? []).filter((n) => n.column === 'in').map((n) => ({ name: n.label, value: n.value }))
  boxes.push({
    key: 'site', kind: 'site', name: siteName, placeId: site?.id,
    cost: cv ? fig({
      value: cv.total, lines: groups.sort(byValue),
      facts: [
        `What making cost in ${cv.year ?? 'the year'}: the people, machines and buildings here, the energy and the materials bought.`,
        ...(materialsLeft.gt(0) ? [`${dollars(materialsLeft)} of it is materials not in a product yet.`] : []),
        ...(cv.aside.length ? [`Outside making, not drawn: ${cv.aside.map((a) => `${a.name} ${dollars(D(a.value))}`).join(', ')}.`] : []),
      ],
    }) : fig({ words: 'no books in yet' }),
    carbon: kv ? fig({ value: kv.total, lines: (kv.nodes.filter((n) => n.column === 'in').map((n) => ({ name: n.label, value: n.value }))).sort(byValue), facts: [`This site's own carbon in ${kv.year ?? 'the year'}: its energy and the waste its steps send out.`] }) : fig({ words: 'no bills in yet' }),
  })
  // The tree's lines carry what each place holds.
  const tree = (parent: string, ps: MapPlace[]) => {
    for (const p of ps) {
      const v = value.get(p.id)!
      lines.push({ from: parent, to: `place:${p.id}`, cost: v.cost?.gt(0) ? money(v.cost) : null, carbon: v.carbon?.gt(0) ? grams(v.carbon) : null })
      tree(`place:${p.id}`, kids.get(p.id) ?? [])
    }
  }
  tree('site', kids.get('site') ?? [])
  lines.push({ from: 'site', to: 'rest', cost: rc && D(rc.value).gt(0) ? rc.value : null, carbon: rk && D(rk.value).gt(0) ? rk.value : null })

  // 3. Goes out: the products (their year on Products, a piece's figure under it), then each waste stream.
  const toProduct = new Map<string, { cost: Decimal; carbon: Decimal }>()
  const into = (from: string, to: string, part: 'cost' | 'carbon', v: string) => {
    const k = `${from}|${to}`
    const x = toProduct.get(k) ?? { cost: D(0), carbon: D(0) }
    x[part] = x[part].plus(v)
    toProduct.set(k, x)
  }
  const boxOfFlow = (id: string) => (id === 'rest' ? 'rest' : id.startsWith('centre:') ? `place:${id.slice('centre:'.length)}` : null)
  for (const [view, part] of [[cv, 'cost'], [kv, 'carbon']] as const) {
    for (const l of view?.links ?? []) {
      if (!l.to.startsWith('out:product:')) continue
      const from = boxOfFlow(l.from)
      if (from) into(from, `product:${l.to.slice('out:product:'.length)}`, part, l.value)
    }
  }
  for (const p of plant.products) {
    const k = `product:${key(p.product)}`
    const c = nodeOf(cv, `out:${k}`), g = nodeOf(kv, `out:${k}`)
    const w = p.whole
    const unit = w?.unit ?? 'unit'
    const made = w?.units ? `${whole(w.units)} made` : null
    const fromHere = (part: 'cost' | 'carbon', f: (d: Decimal) => string) => [...toProduct.entries()].filter(([x]) => x.endsWith(`|${k}`) && !toProduct.get(x)![part].isZero())
      .map(([x, v]) => ({ name: boxes.find((b) => b.key === x.split('|')[0])?.name ?? x.split('|')[0], value: f(v[part]) })).sort(byValue)
    const yearCost = w?.yearCost ?? c?.value ?? null
    const yearKg = w?.yearKg ?? g?.value ?? null
    const recipe = yearKg != null && g ? D(yearKg).minus(g.value) : null
    boxes.push({
      key: k, kind: 'product', name: p.product, product: p.product,
      cost: yearCost == null ? fig({ words: 'no cost yet' }) : fig({
        value: money(D(yearCost)), sub: [w?.perOneCost ? `${dollars(D(w.perOneCost))} a ${unit}` : null, made].filter(Boolean).join(', ') || null,
        lines: fromHere('cost', money), facts: c?.facts ?? [],
      }),
      carbon: yearKg == null ? fig({ words: 'no carbon yet' }) : fig({
        value: grams(D(yearKg)), sub: [w?.perOneKg ? `${D(w.perOneKg).toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toFixed(3)} kg a ${unit}` : null, made].filter(Boolean).join(', ') || null,
        lines: [...fromHere('carbon', grams), ...(recipe && recipe.gt(0) ? [{ name: 'Its parts and their transport, from its recipe', value: grams(recipe) }] : [])].sort(byValue),
        facts: g ? [`${whole(D(g.value).toFixed(1))} kg of it is this site's: its steps and its share of Overheads.`] : [],
      }),
    })
  }
  for (const [k, v] of toProduct) {
    const [from, to] = k.split('|')
    lines.push({ from, to, cost: v.cost.gt(0) ? money(v.cost) : null, carbon: v.carbon.gt(0) ? grams(v.carbon) : null })
  }
  // A waste stream: where its steps send it from; its carbon is in the products, its hauler's dollars in the books' line.
  const hauler = (ledger?.lines ?? []).filter((l) => l.inMaking && WASTE_LINE.test(l.name) && l.group !== 'materials')
  const haulerSum = sum(hauler.map((l) => D(l.amount)))
  const haulerWhere = hauler.some((l) => l.placed === 'rest') ? 'in Overheads' : hauler.some((l) => l.placed === 'place') ? 'at the place it is placed' : 'in the books'
  const wastes = new Map<string, { label: string; unit: string; kg: Decimal; quantity: Decimal; from: string }>()
  for (const p of plant.places) for (const f of p.figures) {
    if (!isLoad(f) || energy.has(key(f.item))) continue
    const w = wastes.get(key(f.item)) ?? { label: f.label, unit: f.unit, kg: D(0), quantity: D(0), from: p.kind === 'site' ? 'site' : `place:${p.id}` }
    w.kg = w.kg.plus(f.kg!); w.quantity = w.quantity.plus(f.quantity)
    wastes.set(key(f.item), w)
  }
  for (const [k, w] of wastes) {
    boxes.push({
      key: `waste:${k}`, kind: 'waste', name: w.label, from: w.from,
      cost: hauler.length ? fig({ value: money(haulerSum), sub: haulerWhere, lines: hauler.map((l) => ({ name: `${l.ref} ${l.name}`, value: D(l.amount).toFixed(2) })), facts: [`The hauler's dollars sit ${haulerWhere}${haulerWhere === 'in Overheads' ? ', which is shared to the products' : ''}; this box adds nothing to them.`] })
        : fig({ words: "no hauler's cost in the books", facts: ["No line of the books holds the hauler's dollars."] }),
      carbon: fig({ value: grams(w.kg), sub: 'counted in the products', facts: [`${whole(w.quantity.toFixed(2))} ${w.unit} sent out in the year.`, "Its treatment's carbon is carried by the steps that make it, so it is already in the products' figures; this box adds nothing to them."] }),
    })
    lines.push({ from: w.from, to: `waste:${k}`, cost: null, carbon: null, dotted: true })
  }

  // 4. Does it add up? Each place is what it holds and what is under it; the site is its places, its rest and what
  // has not reached a product (materials not in one yet, spend not placed); its out is the products and unused capacity.
  const tied = { cost: !!cv && cv.tied, carbon: !!kv && kv.tied }
  const topSum = (part: 'cost' | 'carbon') => sum(tops.map((t) => t[part] ?? D(0)))
  if (cv) {
    const want = D(cv.total), got = topSum('cost').plus(rc?.value ?? 0).plus(materialsLeft).plus(notPlacedCost)
    if (want.minus(got).abs().gt('0.005')) { tied.cost = false; off.push(`cost: the site holds ${money(want)} and its boxes ${money(got)}`) }
  }
  if (kv) {
    const notShared = D(nodeOf(kv, 'out:notPlaced')?.value ?? 0)
    const want = D(kv.total), got = topSum('carbon').plus(rk?.value ?? 0)
    if (want.minus(got).abs().gt('0.0005')) { tied.carbon = false; off.push(`carbon: the site holds ${grams(want)} and its boxes ${grams(got)}`) }
    const outKg = sum(plant.products.map((p) => D(nodeOf(kv, `out:product:${key(p.product)}`)?.value ?? 0))).plus(notShared)
    if (want.minus(outKg).abs().gt('0.0005')) { tied.carbon = false; off.push(`carbon: the site holds ${grams(want)} and ${grams(outKg)} goes out`) }
  }
  return { year: cv?.year ?? kv?.year ?? null, boxes, lines, has: { cost: !!cv, carbon: !!kv }, tied, off }
}
