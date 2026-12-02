/**
 * The plausibility gate (MOD-7, D-4 decided 2026-12-02): before a product shows a number, three checks in plain words.
 *
 *   mass     what its parts weigh for one of its declared unit, against what one weighs by its own record (a density,
 *            a weight, a kg being a kg). Within 5% it passes (fill loss, evaporation: tuned later on real formulas);
 *            from half to double it shows the number with a warning naming the heaviest rows; past that no number is
 *            shown until the rows are fixed. Packaging is left out (a product's own mass is net, as PACT's is). Parts
 *            with no mass leave it "not checked", named; parts already known to weigh over double fail it anyway, since
 *            the unknown ones only add.
 *   routing  a product with no time counted at any step (no routing) is warned about: only what goes in is counted.
 *   tie      where the records hold the company's own cost for the product (SAP's standard price at its plant), a model
 *            more than 5% away from it is warned about; the gap is for Ties to explain. The records hold that cost only
 *            in the files' lines, which the product screens do not load (SAP's item master is ~40 MB), so the product
 *            screens leave the tie to Ties; a stored standard price per product would bring it here (a storage change).
 */
import Decimal from 'decimal.js'
import type { InputResult, Model, ProductResult } from '@/lib/model/types'
import { latestModel } from './products'
import { recordedCosts, recordedFor } from './records'
import type { Product, Workspace } from './types'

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
export interface Plausibility {
  mass: MassCheck
  /** Plain-words warnings: the mass (a warning), no routing, the tie to the company's own cost. */
  warnings: string[]
  /** False when the mass check fails: the list, the header and the reports show no number. */
  showNumber: boolean
}

const D = (x: Decimal.Value) => new Decimal(x)
const kgSaid = (d: Decimal) => (d.abs().gte(100) ? d.toDecimalPlaces(1) : d.abs().gte(1) ? d.toDecimalPlaces(3) : d.toSignificantDigits(3)).toFixed()
const unitSaid = (res: ProductResult, name: string) => (res.unit === 'piece' ? `one ${name}` : `1 ${res.unit} of ${name}`)

/** The component rows of one level, with what each weighs for one of the product (a made part by its own record first). */
function rowsOf(res: ProductResult, model: Model): Array<{ input: InputResult; kg: Decimal | null; why?: string }> {
  const out: Array<{ input: InputResult; kg: Decimal | null; why?: string }> = []
  for (const i of [...res.operations.flatMap((o) => o.inputs), ...res.unallocated]) {
    if (i.kind !== 'component' || model.items[i.itemId]?.category === 'packaging') continue
    if (i.made) {
      if (i.madeQuantity == null) { out.push({ input: i, kg: null, why: i.notCounted.join('; ') || 'not in its own unit' }); continue }
      const own = i.made.ownMassKg != null ? D(i.made.ownMassKg) : null
      if (own) { out.push({ input: i, kg: D(i.madeQuantity).times(own) }); continue }
      // No record of what the made part weighs: its own parts, when all of them are known.
      const inner = rowsOf(i.made, model)
      const missing = inner.filter((r) => r.kg == null)
      out.push(missing.length
        ? { input: i, kg: null, why: `what it weighs is not known: no density or weight for ${i.label}, and its parts ${missing.map((r) => r.input.label).join(', ')} have no mass` }
        : { input: i, kg: inner.reduce((a, r) => a.plus(r.kg!), D(0)).times(i.madeQuantity) })
      continue
    }
    out.push(i.massKg != null ? { input: i, kg: D(i.massKg) } : { input: i, kg: null, why: i.quantity == null ? 'no quantity stated' : 'no density or weight for it' })
  }
  return out
}

export function massCheck(res: ProductResult, model: Model, name: string): MassCheck {
  const rows = rowsOf(res, model)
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

/** No time counted at any step of the product's own recipe: no routing. */
function hasRouting(res: ProductResult): boolean {
  return res.operations.some((o) => o.inputs.some((i) => i.kind === 'driver'))
}

export function plausibility(res: ProductResult, model: Model, name: string, recorded: { cost: number; ref: string } | null): Plausibility {
  const mass = massCheck(res, model, name)
  const warnings: string[] = []
  if (mass.status === 'warning') warnings.push(mass.said)
  if (!hasRouting(res)) warnings.push(`No routing: no machine or labour time is counted for ${name}, only what goes into it.`)
  if (recorded && recorded.cost > 0) {
    const model$ = D(res.cost), rec = D(recorded.cost)
    const off = model$.minus(rec).div(rec)
    if (off.abs().gt(MASS_TOLERANCE)) {
      warnings.push(`The company's own cost is ${rec.toDecimalPlaces(4).toFixed()} per ${res.unit} (${recorded.ref}); the model counts ${model$.toDecimalPlaces(4).toFixed()}, ${off.abs().times(100).toDecimalPlaces(0).toFixed()}% ${off.isNeg() ? 'under' : 'over'}. The gap is not explained yet (see Ties).`)
    }
  }
  return { mass, warnings, showNumber: mass.status !== 'fails' }
}

/**
 * The gate for one of the workspace's products, on its saved answer. `recorded` is the workspace's recorded costs
 * (recordedCosts), passed in when many products are checked at once.
 */
export function productPlausibility(ws: Workspace, p: Product, res: ProductResult, recorded = recordedCosts(ws)): Plausibility {
  return plausibility(res, latestModel(p), p.name, recordedFor(recorded, p))
}
