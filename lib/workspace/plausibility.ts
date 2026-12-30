/**
 * The mass check (MOD-7, D-4 decided 2026-12-02) and what a figure covers (CHK-1): the measures the one check service,
 * lib/checks/verdict.ts, judges a product by. Before a product shows a number, three checks in plain words.
 *
 *   mass     what its parts weigh for one of its declared unit, against what one weighs by its own record (a density,
 *            a weight, a kg being a kg). Within 5% it passes (fill loss, evaporation: tuned later on real formulas);
 *            from half to double it shows the number with a warning naming the heaviest rows; past that no number is
 *            shown until the rows are fixed. Packaging is left out (a product's own mass is net, as PACT's is). Parts
 *            with no mass leave it "not checked", named; parts already known to weigh over double fail it anyway, since
 *            the unknown ones only add. The parts are weighed by one walk (FB-9), the same one coverage reads: every
 *            made part taken apart down to the bought ones, never by the made part's own recorded weight (SAP's FG126:
 *            its semi-finished parts' master weights disagree with their own BOMs; its bought parts weigh 4.95 kg
 *            against its own 5.000 kg, by a hand count of the raw SAP readings).
 *   routing  a product with no time counted at any step (no routing) is warned about: only what goes in is counted.
 *   tie      where the records hold the company's own cost for the product (SAP's standard price at its plant), a model
 *            more than 5% away from it is warned about; the gap is for Ties to explain. The records hold that cost only
 *            in the files' lines, which the product screens do not load (SAP's item master is ~40 MB), so the product
 *            screens leave the tie to Ties; a stored standard price per product would bring it here (a storage change).
 */
import Decimal from 'decimal.js'
import { unitFamily } from '@/lib/units'
import type { InputResult, Model, ProductResult } from '@/lib/model/types'
import { isStepTimeBasis, itemOf, NO_CARBON } from '@/lib/model/engine'
import { pricedWhole } from '@/lib/model/whole'
import { oneUnit } from '@/lib/ui/format'

/** D-4: ordinary losses up to 5% pass; inputs and output within a factor of two still show their number. */
export const MASS_TOLERANCE = new Decimal('0.05')
export const SHOW_WITHIN = new Decimal(2)

export interface MassRow { label: string; kg: string | null; why?: string }
export interface MassCheck {
  status: 'passes' | 'warning' | 'fails' | 'not checked'
  /** What the parts weigh for one of the product's unit (the known ones when some are not known). */
  partsKg: string | null
  /** What one of the product's unit weighs by its own record. */
  productKg: string | null
  /** Every part's mass is known, so partsKg is the whole of it. */
  partsComplete: boolean
  said: string
  /** The heaviest rows (a warning, a failure), or the rows with no mass (not checked). */
  rows: MassRow[]
}

const D = (x: Decimal.Value) => new Decimal(x)
const kgSaid = (d: Decimal) => (d.abs().gte(100) ? d.toDecimalPlaces(1) : d.abs().gte(1) ? d.toDecimalPlaces(3) : d.toSignificantDigits(3)).toFixed()
// Fault 7 (doc 14, R0): one of a unit the records give in the plural ("pieces", "tons") reads in the singular.
const unitSaid = (res: ProductResult, name: string) => {
  const one = oneUnit(res.unit)
  return one === 'piece' ? `one ${name}` : `1 ${one} of ${name}`
}

/**
 * FB-9: the one walk the mass check and coverage both read. Every input of the product down to the bought ones, for one
 * of the product: a made part that is counted in its own unit is taken apart (its inputs scaled by how many of it go in),
 * one that is not (not in its own unit, or not counted) stays one line. A component's kg is its mass for one of the
 * product, or null with why it is not known; packaging is marked, since a product's own mass is net (as PACT's is). R5a:
 * a delivery (a transport leg, counted in t*km) is marked too: it carries a part, it is not one, so it has no mass.
 */
export interface WalkedInput { input: InputResult; scale: Decimal; kg: Decimal | null; why?: string; packaging: boolean; delivery: boolean; /** Inside a part bought at one price for all of it: its price is in that one. */ priced?: boolean }
export function walkInputs(res: ProductResult, model: Model): WalkedInput[] {
  const out: WalkedInput[] = []
  const walk = (r: ProductResult, scale: Decimal, inPrice = false) => {
    const priced = inPrice || pricedWhole(r)
    // R9e: a step that also makes something else: the kilograms up to it stay in the product only by its share of the masses.
    let kept = D(1)
    const keptAt = new Map<string, Decimal>()
    for (const o of [...r.operations].sort((a, b) => b.seq - a.seq)) { if (o.coProducts?.massKept) kept = kept.times(o.coProducts.massKept); keptAt.set(o.operationId, kept) }
    for (const i of [...r.operations.flatMap((o) => o.inputs), ...r.unallocated]) {
      if (i.coProduct) continue
      const stays = keptAt.get(i.operationId) ?? D(1)
      if (i.made && i.madeQuantity != null && !i.notCounted.length) { walk(i.made, scale.times(i.madeQuantity), priced); continue }
      const packaging = itemOf(model, i.itemId)?.category === 'packaging'
      const why = i.massKg != null ? undefined
        : i.made ? (i.notCounted.join('; ') || 'not in its own unit')
        : i.quantity == null ? 'no quantity stated' : 'no density or weight for it'
      const delivery = unitFamily(i.unit) === 'transport'
      out.push({ input: i, scale, kg: i.massKg != null ? D(i.massKg).times(scale).times(stays) : null, ...(why ? { why } : {}), packaging, delivery, ...(priced ? { priced } : {}) })
    }
  }
  walk(res, D(1))
  return out
}
/** The parts the mass is weighed by: the walk's components, packaging and deliveries left out. */
const partsOf = (res: ProductResult, model: Model) => walkInputs(res, model).filter((w) => w.input.kind === 'component' && !w.packaging && !w.delivery && !w.input.inWhole)

/**
 * CHK-1: how much of a product a cost or a carbon figure covers. Every input down to the bought ones (a made part counted
 * whole is taken apart, as notCountedAll does), counted by number and, for the parts, by mass for one of the product
 * (packaging left out, as the mass check leaves it out). A part with no mass counts in the numbers, not in the grams.
 */
export interface Coverage {
  inputs: number
  costed: number
  carboned: number
  /** What the parts with a known mass weigh for one of the product, in kg; null when none has one. */
  partsKg: string | null
  costKg: string | null
  carbonKg: string | null
  /** Parts whose mass is not known. */
  unknownMass: number
  /** Shares of partsKg, one decimal; null when no part's mass is known. */
  costShare: string | null
  carbonShare: string | null
  /** The inputs with no price (no factor), by name; a name on several lines says how many. */
  notCosted: string[]
  notCarboned: string[]
  /** The time and energy (drivers) with a price (a factor), and all of them: they weigh nothing, so a share of the mass cannot say them (G3-5). */
  costedDrivers: number
  carbonedDrivers: number
  drivers: number
  /** Inputs counted at zero carbon by definition (labour, fees: lib/model/engine.ts NO_CARBON): never "carbon counted" (G3-3). */
  carbonFree: number
  /**
   * The inputs' own reasons for no price (no factor), when every input not counted gives one other than a missing price
   * (factor): the share of the site that is not divided because the records give no unit, say. Null otherwise.
   */
  notCostedSaid?: string[] | null
  notCarbonedSaid?: string[] | null
}

export function coverage(res: ProductResult, model: Model): Coverage {
  let inputs = 0, costed = 0, carboned = 0, unknownMass = 0
  let costedDrivers = 0, carbonedDrivers = 0, drivers = 0, carbonFree = 0
  let parts = D(0), costKg = D(0), carbonKg = D(0), anyMass = false
  const notCosted: string[] = [], notCarboned: string[] = []
  // Each input not counted, its own reasons beside a plain missing price (factor), and none about the other figure.
  const costWhy: string[][] = [], carbonWhy: string[][] = []
  const own = (i: { notCounted?: string[] }, skip: RegExp) => (i.notCounted ?? []).filter((r) => !skip.test(r))
  for (const { input: i, kg, packaging, delivery, priced } of walkInputs(res, model)) {
    const paid = i.cost != null || !!priced
    // R4: a step's known time is the basis its place's rates act on, not an input to price or count carbon for; a time
    // not known yet stays an input not counted (nothing along it can be counted).
    if (isStepTimeBasis(i)) continue
    inputs++
    if (paid) costed++; else { notCosted.push(i.label); costWhy.push(own(i, /^(no price for |no factor for |carbon: )/)) }
    if (i.kg != null) carboned++; else { notCarboned.push(i.label); carbonWhy.push(own(i, /^(no factor for |no price for |cost: )/)) }
    if (i.kind === 'driver') { drivers++; if (paid) costedDrivers++; if (i.kg != null) carbonedDrivers++ }
    if (i.kg != null && NO_CARBON.has(itemOf(model, i.itemId)?.category ?? '')) carbonFree++
    if (i.kind !== 'component' || packaging || delivery) continue
    if (kg == null) { unknownMass++; continue }
    anyMass = true
    parts = parts.plus(kg)
    if (paid) costKg = costKg.plus(kg)
    if (i.kg != null) carbonKg = carbonKg.plus(kg)
  }
  // A name on more than one line says how many ("Water, 2 lines"), so the names add up to the inputs not counted.
  const lines = (xs: string[]) => [...new Set(xs)].map((x) => { const n = xs.filter((y) => y === x).length; return n > 1 ? `${x}, ${n} lines` : x })
  const share = (x: Decimal) => (anyMass && parts.gt(0) ? x.div(parts).times(100).toDecimalPlaces(1).toFixed(1) : null)
  const said = (xs: string[][]) => (xs.length && xs.every((x) => x.length) ? [...new Set(xs.flat())] : null)
  return {
    inputs, costed, carboned, unknownMass, notCosted: lines(notCosted), notCarboned: lines(notCarboned),
    notCostedSaid: said(costWhy), notCarbonedSaid: said(carbonWhy),
    costedDrivers, carbonedDrivers, drivers, carbonFree,
    partsKg: anyMass ? parts.toFixed() : null, costKg: anyMass ? costKg.toFixed() : null, carbonKg: anyMass ? carbonKg.toFixed() : null,
    costShare: share(costKg), carbonShare: share(carbonKg),
  }
}

/** No time counted at any step of the product's own recipe: no routing. */
export function hasRouting(res: ProductResult): boolean {
  return res.operations.some((o) => o.inputs.some((i) => i.kind === 'driver'))
}

/** The steps a record names for the product's own recipe: not the stand-in an export with no routing gets (lib/intake/map.ts, SAP). */
export function namedSteps(res: ProductResult): number {
  return res.operations.filter((o) => !/-no-routing$/.test(o.operationId)).length
}

export function massCheck(res: ProductResult, model: Model, name: string): MassCheck {
  const rows = partsOf(res, model)
  const known = rows.filter((r) => r.kg != null), missing = rows.filter((r) => r.kg == null)
  const parts = known.reduce((a, r) => a.plus(r.kg!), D(0))
  const product = res.ownMassKg != null ? D(res.ownMassKg) : null
  const heaviest = known.sort((a, b) => b.kg!.comparedTo(a.kg!)).slice(0, 3).map((r) => ({ label: r.input.label, kg: kgSaid(r.kg!) }))
  const heavyWords = heaviest.map((r) => `${r.label} ${r.kg} kg`).join(', ')
  const base = { partsKg: known.length ? parts.toFixed() : null, productKg: product?.toFixed() ?? null, partsComplete: known.length > 0 && !missing.length }
  if (!product) {
    const how = res.unit === 'piece' ? 'a weight' : 'a density'
    return { status: 'not checked', ...base, rows: missing.map((r) => ({ label: r.input.label, kg: null, why: r.why })), said: `Mass check not done: no record says what ${unitSaid(res, name)} weighs (state ${how} for it on the Library).` }
  }
  const ownFrom = res.ownMassFrom ?? 'record'
  const ratio = parts.div(product)
  const amount = ratio.gte(SHOW_WITHIN) ? `${ratio.toDecimalPlaces(1).toFixed()} times what it weighs`
    : ratio.gte(1) ? `${ratio.minus(1).times(100).toDecimalPlaces(0).toFixed()}% more than it weighs`
    : `${D(1).minus(ratio).times(100).toDecimalPlaces(0).toFixed()}% less than it weighs`
  const claim = `the parts weigh ${kgSaid(parts)} kg for ${unitSaid(res, name)} at ${kgSaid(product)} kg`
  // The parts already known weigh over double: the unknown ones only add, so it fails whatever they weigh.
  if (ratio.gt(SHOW_WITHIN)) {
    return { status: 'fails', ...base, rows: heaviest, said: `Mass check fails: ${claim}, ${amount}${missing.length ? ` (before ${missing.length} part${missing.length > 1 ? 's' : ''} with no mass)` : ''}. Heaviest: ${heavyWords}. What one weighs comes from its ${ownFrom}. No number is shown until these rows or that weight are fixed (often a unit: grams entered as kilograms, a pack as a piece).` }
  }
  if (missing.length) {
    // A part with no quantity (a formulation's "adjust") is told apart from one with no density or weight: each fix differs.
    const list = (rs: typeof missing) => `${rs.length} part${rs.length > 1 ? 's have' : ' has'}`
    const names = (rs: typeof missing) => `${rs.slice(0, 4).map((r) => r.input.label).join(', ')}${rs.length > 4 ? ', ...' : ''}`
    const noQty = missing.filter((r) => r.why === 'no quantity stated'), noMass = missing.filter((r) => r.why !== 'no quantity stated')
    const why = [
      noQty.length ? `${list(noQty)} no quantity stated (${names(noQty)}): record how much goes in` : '',
      noMass.length ? `${list(noMass)} no mass (${names(noMass)}): state a density or a weight for ${noMass.length > 1 ? 'them' : 'it'}` : '',
    ].filter(Boolean).join('; ')
    return { status: 'not checked', ...base, rows: missing.map((r) => ({ label: r.input.label, kg: null, why: r.why })), said: `Mass check not done: ${why}.` }
  }
  if (!known.length) return { status: 'not checked', ...base, rows: [], said: `Mass check not done: no parts are listed for ${name}.` }
  if (ratio.lt(D(1).div(SHOW_WITHIN))) {
    return { status: 'fails', ...base, rows: heaviest, said: `Mass check fails: ${claim}, ${amount}. Heaviest: ${heavyWords}. What one weighs comes from its ${ownFrom}. No number is shown until these rows or that weight are fixed (a part missing, or a unit entered too small).` }
  }
  if (ratio.minus(1).abs().lte(MASS_TOLERANCE)) return { status: 'passes', ...base, rows: [], said: `Mass check passes: ${claim} (within 5%).` }
  return { status: 'warning', ...base, rows: heaviest, said: `Mass check warning: ${claim}, ${amount}. Heaviest: ${heavyWords}. What one weighs comes from its ${ownFrom}. The number is shown; check these rows.` }
}
