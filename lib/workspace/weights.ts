/**
 * A product's weight, and how much of it the carbon counts (her yes of 2026-12-30, after a drone that counted 8% of its
 * weight showed a carbon number). Three things read it:
 *
 *   carbonReady    whether the carbon may be shown at all. The parts counted must be at least 95% of what one weighs, and
 *                  what is left out must not look like more than 3% of the carbon, the most PACT v3 (3.3.1.2) lets a
 *                  footprint leave out. Weight alone would pass a product whose circuit boards are missing: they are light.
 *   weightPicture  every part as a box by weight, counted or not, with what could fill each gap (the product page's map).
 *   estimatesIn    how much of the carbon rests on published studies' figures, and the range they give the total.
 *
 * What one weighs is the product's own weight when it is stated; else its parts' weights added up, which needs all of them.
 * Packaging and deliveries are left out, as the mass check leaves them out. Pure: nothing is read or written here.
 */
import Decimal from 'decimal.js'
import { offersFor, wholeStudy } from '@/lib/factors/offers'
import { rangeOf, STUDIES, type Study, type StudyKey } from '@/lib/factors/studies'
import { PICKED, type PickKey } from '@/lib/factors/uslci-picked'
import { inForce, itemOf } from '@/lib/model/engine'
import { partsWeigh } from '@/lib/model/whole'
import type { Item, Model, ProductResult } from '@/lib/model/types'
import { walkInputs, type WalkedInput } from './plausibility'

const D = (x: Decimal.Value) => new Decimal(x)
/** The share of the weight a carbon total must count, and the share of the carbon it may leave out. */
export const READY = D('0.95')
export const MAY_LEAVE_OUT = D('0.03')

const partsIn = (res: ProductResult, model: Model) => walkInputs(res, model).filter((w) => w.input.kind === 'component' && !w.packaging && !w.delivery && !w.input.inWhole)
/** In the total: it has carbon, and stands on a step. A part on no step yet has its own carbon worked out but is in no total. */
const isIn = (p: WalkedInput) => p.input.kg != null && p.input.operationId !== ''
const add = (xs: Array<Decimal | null>) => xs.reduce<Decimal>((a, x) => (x ? a.plus(x) : a), D(0))
/** A share said so that it never reads as ready when it is not (94.97% is "94.9%"), and as the Weight tab says it. */
export const pct = (x: Decimal) => { const p = x.times(100); return p.gt(0) && p.lt('0.1') ? 'under 0.1%' : `${p.toDecimalPlaces(1, Decimal.ROUND_DOWN).toFixed()}%` }
/** The most a share could be, so rounded up: 3.04% is "3.1%", never "3%". */
const upTo = (x: Decimal) => `${x.times(100).toDecimalPlaces(1, Decimal.ROUND_UP).toFixed()}%`
const kgWords = (kg: Decimal) => (kg.lt(1) ? `${kg.times(1000).toDecimalPlaces(1).toFixed()} g` : `${kg.toDecimalPlaces(2).toFixed()} kg`)
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const some = (xs: string[], n = 3) => { const u = [...new Set(xs)]; return `${u.slice(0, n).join('; ')}${u.length > n ? ` and ${u.length - n} more` : ''}` }

/** What a kilogram of a part left out would carry: its own factor (it may only lack a weight), else the first thing offered for it. */
function likelyPerKg(item: Item | undefined, asOf: string): Decimal | null {
  if (!item) return null
  const has = inForce(item.factors, asOf).find((f) => f.perUnit === 'kg')
  if (has) return D(has.value)
  const o = offersFor(item)
  const d = o.offers.map((x) => PICKED[x.pick]).find((x) => x.unit === 'kg')
  return d ? D(d.carbon) : o.study ? D(STUDIES[o.study.study].value) : null
}

export interface CarbonReady {
  ready: boolean
  /** weight: too little of it counted. unmeasured: parts left out, and nothing to measure them by. listed: the parts listed
   *  weigh less than one does. over: the parts weighed come to more than one weighs while others have no weight, so a
   *  weight is wrong and the rest cannot be told. emissions: enough of the weight, but what is left could be too much of the carbon. */
  why: 'ready' | 'weight' | 'unmeasured' | 'listed' | 'over' | 'emissions'
  /** What one weighs, and where from; null when it is not known. */
  wholeKg: string | null
  from: 'stated' | 'parts' | null
  countedKg: string
  /** The share of the weight counted, 0 to 1; null when what one weighs is not known. */
  share: string | null
  short: string
  said: string
  rows: string[]
}

/** Whether a product's carbon may be shown. Null: nothing to measure (no parts, or every part counted and none missing). */
export function carbonReady(res: ProductResult, model: Model): CarbonReady | null {
  const parts = partsIn(res, model)
  if (!parts.length) return null
  const left = parts.filter((p) => !isIn(p)), counted = parts.filter(isIn)
  const known = add(parts.map((p) => p.kg)), countedKg = add(counted.map((p) => p.kg))
  const allKnown = parts.every((p) => p.kg != null)
  const own = res.ownMassKg != null && D(res.ownMassKg).gt(0) ? D(res.ownMassKg) : null
  if (!left.length && (!own || !allKnown || countedKg.gte(own.times(READY)))) return null
  const whole = own ?? (allKnown ? known : null)
  // Parts that weigh more than one does are off by the mass check; the larger of the two never flatters the share.
  const byParts = !own || known.gt(own), of100 = whole && Decimal.max(whole, known)
  const base = { wholeKg: of100?.toFixed() ?? null, from: !whole ? null : byParts ? 'parts' as const : 'stated' as const, countedKg: countedKg.toFixed() }
  if (!whole || whole.lte(0)) {
    const none = parts.filter((p) => p.kg == null)
    return {
      ...base, ready: false, why: 'unmeasured', share: null, short: `not ready: ${count(left.length, 'part')} not counted`, rows: left.map((p) => p.input.label),
      said: `Not ready: ${count(left.length, 'part')} of ${parts.length} ${left.length === 1 ? 'is' : 'are'} not counted, and how much of the weight that is cannot be said (${count(none.length, 'part')} ${none.length === 1 ? 'has' : 'have'} no weight). Say what one weighs.`,
    }
  }
  const share = countedKg.div(of100!)
  const of = `${kgWords(countedKg)} of the ${kgWords(of100!)} ${byParts ? 'its parts weigh' : 'one weighs'}`
  if (share.lt(READY)) {
    const heavy = [...left].sort((a, b) => (b.kg ?? D(0)).comparedTo(a.kg ?? D(0)))
    if (!left.length) return {
      ...base, ready: false, why: 'listed', share: share.toFixed(), short: `not ready: ${pct(share)} of the weight counted`, rows: [],
      said: `Not ready: ${pct(share)} of the weight counted (${of}). Every part listed is counted, so parts are missing from the list, or a weight is wrong. A total shows at 95%.`,
    }
    return {
      ...base, ready: false, why: 'weight', share: share.toFixed(), short: `not ready: ${pct(share)} of the weight counted`, rows: heavy.map((p) => (p.kg ? `${p.input.label} ${kgWords(p.kg)}` : p.input.label)),
      said: `Not ready: ${pct(share)} of the weight counted (${of}). ${count(left.length, 'part')} of ${parts.length} ${left.length === 1 ? 'is' : 'are'} not counted: ${some(heavy.map((p) => p.input.label))}. A total shows at 95%.`,
    }
  }
  const none = left.filter((p) => p.kg == null)
  if (none.length && known.gte(whole)) return {
    ...base, ready: false, why: 'over', share: null, short: 'not ready: the weights do not add up', rows: none.map((p) => p.input.label),
    said: `Not ready: the parts with a weight come to ${kgWords(known)} and one weighs ${kgWords(whole)}, yet ${count(none.length, 'part')} ${none.length === 1 ? 'has' : 'have'} no weight, so how much is left out cannot be told. Weigh ${none.length === 1 ? 'it' : 'them'}, or correct the weight that is wrong, a part's or the total. A part weighed as solid from a 3D file is often lighter.`,
  }
  // Enough of the weight. What is left out, at what its kind usually carries; with nothing to go by, at this product's own average.
  const carbon = D(res.kg)
  const average = countedKg.gt(0) ? add(counted.map((p) => (p.kg ? D(p.input.kg!).times(p.scale) : null))).div(countedKg) : D(0)
  const rate = (p: WalkedInput) => (p.input.kg != null && p.kg?.gt(0) ? D(p.input.kg).times(p.scale).div(p.kg) : null) ?? likelyPerKg(itemOf(model, p.input.itemId), res.asOf) ?? average
  const pool = Decimal.max(whole.minus(known), 0)
  const worst = none.length ? Decimal.max(...none.map(rate)) : average
  const out = add(left.map((p) => (p.kg ? p.kg.times(rate(p)) : null))).plus(pool.times(worst))
  const could = carbon.plus(out).gt(0) ? out.div(carbon.plus(out)) : D(0)
  if (could.gt(MAY_LEAVE_OUT)) {
    const at = (p: WalkedInput) => (p.kg ?? pool).times(rate(p))
    const rows = [...left].sort((a, b) => at(b).comparedTo(at(a)))
    return {
      ...base, ready: false, why: 'emissions', share: share.toFixed(), short: `not ready: what is left could be ${pct(could)} of the carbon`, rows: rows.map((p) => p.input.label),
      said: `Not ready: ${pct(share)} of the weight is counted, but what is left out could be up to ${upTo(could)} of the carbon, and a footprint may leave out 3% (PACT v3). Weigh these first, or give them factors: ${some(rows.map((p) => p.input.label))}.`,
    }
  }
  return { ...base, ready: true, why: 'ready', share: share.toFixed(), short: `${pct(share)} of the weight counted`, rows: left.map((p) => p.input.label), said: `${pct(share)} of the weight counted (${of}); what is left out is under 3% of the carbon.` }
}

export interface Estimates {
  /** Parts whose carbon rests on a published study's figure. */
  parts: number
  /** Their share of the carbon, 0 to 1. */
  share: string
  /** The total with every one of them at its low, and at its high. */
  low: string
  high: string
}
/** How much of the carbon rests on studies' figures, and the range that gives the total. Null when none does. */
export function estimatesIn(res: ProductResult, model: Model): Estimates | null {
  let parts = 0, kg = D(0), low = D(0), high = D(0)
  for (const w of walkInputs(res, model)) {
    const r = isIn(w) ? rangeOf(w.input.factor) : null
    if (!r) continue
    const at = D(w.input.kg!).times(w.scale)
    parts++; kg = kg.plus(at); low = low.plus(at.times(r.low).div(r.value)); high = high.plus(at.times(r.high).div(r.value))
  }
  const total = D(res.kg)
  if (!parts || total.lte(0)) return null
  return { parts, share: kg.div(total).toFixed(), low: total.minus(kg).plus(low).toFixed(), high: total.minus(kg).plus(high).toFixed() }
}

export type GapState = 'counted' | 'estimate' | 'missing'
/** What could fill a part's missing factor. */
export interface Fill {
  id: string
  kind: 'dataset' | 'study'
  name: string
  perKg: string | null
  carbon: string
  unit: string
  low?: string
  high?: string
  cite?: string
  url: string
  why: string
  /** Its material is stated; otherwise the name only says what sort of part it is. */
  stated: boolean
}
export interface WeightPart {
  itemId: string
  name: string
  state: GapState
  /** All of it in one product, in kg; null when nothing says what it weighs. */
  kg: string | null
  /** How many go in, as the recipe says it; null when a part stands on lines of different units. */
  quantity: string | null
  unit: string
  /** Why it has no weight. */
  why: string | null
  material: string | null
  /** An assembly counted by one figure for the whole of it: its own line stands for its parts'. */
  whole?: true
  lines: string[]
  carbon: string | null
  factor: string | null
  /** It stands on no step yet, so it is in no total even with a factor. */
  noStep: boolean
  /** It has a factor already: if it is not counted, only its weight (or a step) is missing. */
  hasFactor: boolean
  /** Its number on the company's own list. */
  code: string | null
  fills: Fill[]
}
/** An assembly whose name says what it is (a battery pack), and one figure that could count, or counts, the whole of it. */
export interface WholeOffer {
  itemId: string
  name: string
  /** What all of it in one product weighs. */
  kg: string
  /** How many parts the list gives inside it, and what those not counted weigh. */
  parts: number
  leftKg: string
  /** Null once it is used: then `factor` says what it is counted at. */
  fill: Fill | null
  factor: string | null
}
export interface FillGroup { fill: Fill; itemIds: string[]; kg: string; noWeight: number }
export interface WeightPicture {
  unit: string
  /** What one weighs, stated; null when it is not. */
  ownKg: string | null
  ownFrom: string | null
  knownKg: string
  countedKg: string
  /** What one weighs, less every part with a weight: the parts not weighed, or not listed. */
  restKg: string | null
  parts: WeightPart[]
  /** The gaps by what would fill them first, the heaviest first: one confirm for each. */
  groups: FillGroup[]
  ready: CarbonReady | null
  estimates: Estimates | null
  wholes: WholeOffer[]
}

export const studyFill = (key: StudyKey, why: string, stated: boolean): Fill => {
  const s: Study = STUDIES[key]
  return { id: key, kind: 'study', name: s.name, perKg: s.value, carbon: s.value, unit: 'kg', low: s.low, high: s.high, cite: `${s.cite}${/\b(19|20)\d\d\b/.test(s.cite) ? '' : `, ${s.year}`}`, url: s.url, why, stated }
}
const datasetFill = (d: (typeof PICKED)[keyof typeof PICKED], why: string, stated: boolean): Fill => ({ id: d.id, kind: 'dataset', name: d.name, perKg: d.unit === 'kg' ? d.carbon : null, carbon: d.carbon, unit: d.unit, cite: `USLCI${d.year ? `, ${d.year}` : ''}`, url: d.url, why, stated })
/** Every USLCI dataset a part can be counted at by its weight, for a person to choose from when nothing says what it is. */
export const allDatasets = (): Fill[] => Object.values(PICKED).filter((d) => d.unit === 'kg').map((d) => datasetFill(d, '', false)).sort((a, b) => a.name.localeCompare(b.name))
/** The dataset of that id among them; null when it is not one. */
export const pickOf = (id: string): PickKey | null => (Object.keys(PICKED) as PickKey[]).find((k) => PICKED[k].id === id && PICKED[k].unit === 'kg') ?? null
export function fillsFor(item: Item): Fill[] {
  const o = offersFor(item)
  return [
    ...o.offers.map((x) => datasetFill(PICKED[x.pick], x.why, x.basis === 'material')),
    ...(o.study ? [studyFill(o.study.study, o.study.why, o.study.on === 'spec_sheet' || /USLCI has none/.test(o.study.why))] : []),
  ]
}

function groupsOf(parts: WeightPart[]): FillGroup[] {
  const by = new Map<string, WeightPart[]>()
  for (const p of parts) if (p.fills.length) { const k = `${p.fills[0].kind} ${p.fills[0].id}`; by.set(k, [...(by.get(k) ?? []), p]) }
  return [...by.values()].map((ps) => ({ fill: { ...ps[0].fills[0], stated: ps.every((p) => p.fills[0].stated) }, itemIds: ps.map((p) => p.itemId), kg: add(ps.map((p) => (p.kg ? D(p.kg) : null))).toFixed(), noWeight: ps.filter((p) => !p.kg).length }))
    .sort((a, b) => D(b.kg).comparedTo(a.kg) || b.itemIds.length - a.itemIds.length)
}

/** Every line of a result, those on no step included. */
const linesIn = (r: ProductResult) => [...r.operations.flatMap((o) => o.inputs), ...r.unallocated]
/** A part of several materials, as a parts list gives it ("Make ..."): its materials say what it is, better than its name. */
const isMix = (made: ProductResult) => made.operations.length > 0 && made.operations.every((o) => /^Make /.test(o.name))
/** How many parts a list gives inside an assembly; a part of several materials is one. */
const listedIn = (made: ProductResult): number => linesIn(made).reduce((n, i) => n + (i.whole ? 0 : i.made && !isMix(i.made) ? listedIn(i.made) : 1), 0)
/** Bought and put together: nothing in it but parts and money. A step of the company's own draws energy or takes time, which one figure would hide. */
const boughtWhole = (made: ProductResult, model: Model): boolean =>
  made.operations.length > 0 && !isMix(made) && walkInputs(made, model).every((w) => w.input.kind === 'component' || itemOf(model, w.input.itemId)?.category === 'charge')

/** The figure that could count one assembly whole, and what it would be counted by; null when its name says no kind a study covers, or its weight is not known. */
function wholeOf(made: ProductResult, itemId: string, model: Model): { study: StudyKey; why: string; name: string; kg: Decimal } | null {
  const item = itemOf(model, itemId), study = item && wholeStudy(item.name)
  if (!study || !boughtWhole(made, model)) return null
  const own = made.ownMassKg != null && D(made.ownMassKg).gt(0) ? D(made.ownMassKg) : partsWeigh(made)
  return own && { ...study, name: item.name, kg: own }
}
/**
 * The assemblies one figure could count whole, and those it does: the name says what it is, and what is not counted inside it
 * is 1% of the product or more. The outermost only: a battery's modules are in the battery. But where nearly all of it is one
 * more of the same (a battery pack in its module, with a few brackets), that one: the figure is for the pack.
 */
function wholesIn(res: ProductResult, model: Model, of: Decimal): WholeOffer[] {
  const out = new Map<string, WholeOffer>()
  const put = (w: WholeOffer) => { const had = out.get(w.itemId); out.set(w.itemId, had ? { ...had, kg: D(had.kg).plus(w.kg).toFixed(), leftKg: D(had.leftKg).plus(w.leftKg).toFixed() } : w) }
  const walk = (r: ProductResult, scale: Decimal) => {
    for (const i of linesIn(r)) {
      const made = i.made
      if (!made || i.madeQuantity == null || i.notCounted.length) continue
      const times = scale.times(i.madeQuantity), one = made.operations[0]?.inputs.find((x) => x.whole)
      if (one) {
        put({ itemId: i.itemId, name: itemOf(model, i.itemId)?.name ?? i.label, kg: D(one.massKg!).times(times).toFixed(), parts: listedIn(made), leftKg: '0', fill: null, factor: one.factor!.source.label })
        continue
      }
      const w = wholeOf(made, i.itemId, model)
      const another = w && linesIn(made).some((x) => { const inner = x.made && wholeOf(x.made, x.itemId, model); return !!inner && inner.study === w.study && inner.kg.times(x.madeQuantity ?? 0).gte(w.kg.times('0.9')) })
      const left = w && !another ? add(partsIn(made, model).filter((p) => !isIn(p)).map((p) => p.kg)).times(times) : D(0)
      if (w && left.gt(0) && left.gte(of.times('0.01'))) put({ itemId: i.itemId, name: w.name, kg: w.kg.times(times).toFixed(), parts: listedIn(made), leftKg: left.toFixed(), fill: studyFill(w.study, w.why, false), factor: null })
      else walk(made, times)
    }
  }
  walk(res, D(1))
  return [...out.values()].sort((a, b) => D(b.kg).comparedTo(a.kg))
}

/** Every part of one product by weight, biggest gap first, then what is counted, heaviest first. */
export function weightPicture(res: ProductResult, model: Model): WeightPicture {
  const parts = partsIn(res, model)
  const by = new Map<string, WalkedInput[]>()
  for (const p of parts) by.set(p.input.itemId, [...(by.get(p.input.itemId) ?? []), p])
  const rows = [...by.entries()].map(([itemId, ws]): WeightPart => {
    const item = itemOf(model, itemId), i = ws[0].input
    const missing = ws.some((w) => !isIn(w))
    const kg = ws.every((w) => w.kg != null) ? add(ws.map((w) => w.kg)) : null
    const sameUnit = ws.every((w) => w.input.unit === i.unit && w.input.quantity != null)
    return {
      itemId, name: item?.name ?? i.label, state: missing ? 'missing' : ws.some((w) => rangeOf(w.input.factor)) ? 'estimate' : 'counted',
      kg: kg?.toFixed() ?? null, quantity: sameUnit ? add(ws.map((w) => D(w.input.quantity!).times(w.scale))).toFixed() : null, unit: i.unit,
      why: kg ? null : ws.find((w) => w.kg == null)?.why ?? null, material: item?.material ?? null, lines: ws.map((w) => w.input.inputId),
      carbon: missing ? null : add(ws.map((w) => D(w.input.kg!).times(w.scale))).toFixed(), factor: missing ? null : i.factor?.source.label ?? null,
      noStep: ws.some((w) => w.input.operationId === ''),
      ...(i.whole ? { whole: true as const } : {}), hasFactor: !!item && inForce(item.factors, res.asOf).length > 0, code: item?.code ?? null,
      fills: missing && item && !inForce(item.factors, res.asOf).length ? fillsFor(item) : [],
    }
  })
  const size = (r: WeightPart) => D(r.kg ?? 0)
  rows.sort((a, b) => Number(b.state === 'missing') - Number(a.state === 'missing') || size(b).comparedTo(size(a)) || a.name.localeCompare(b.name))
  const known = add(parts.map((p) => p.kg)), own = res.ownMassKg != null ? D(res.ownMassKg) : null
  return {
    unit: res.unit, ownKg: own?.toFixed() ?? null, ownFrom: itemOf(model, res.itemId)?.weightSource?.label ?? res.ownMassFrom ?? null, knownKg: known.toFixed(),
    countedKg: add(parts.filter(isIn).map((p) => p.kg)).toFixed(), restKg: own ? Decimal.max(own.minus(known), 0).toFixed() : null,
    parts: rows, groups: groupsOf(rows), wholes: wholesIn(res, model, own ?? known), ready: carbonReady(res, model), estimates: estimatesIn(res, model),
  }
}
