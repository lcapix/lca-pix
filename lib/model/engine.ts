/**
 * The engine of the redesigned model: cost and carbon rolled bottom-up from
 * operations (stage B1). Each input is one stored quantity multiplied twice:
 * by its dated price for cost and by its dated factor for carbon. A made
 * component brings its own recipe's result. Nothing is counted without a
 * source, and what is not counted says why. Pure: no database, no clock.
 */
import Decimal from 'decimal.js'
import { convertQuantity, unitFamily } from '@/lib/units'
import { fractions, massKept, sharesShown, splitProblem } from './coproducts'
import { IMPACT_CODES, type ImpactCode } from './impacts'
import { countedWhole, countsWhole, partsWeigh } from './whole'
import type {
  Change,
  DatedValue,
  FactorRule,
  FactorValue,
  Input,
  InputResult,
  Item,
  Model,
  Operation,
  OperationResult,
  Place,
  PlaceDriver,
  ProductResult,
  Recipe,
} from './types'

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP, toExpNeg: -30, toExpPos: 30 })
type Dec = InstanceType<typeof D>
const ZERO = new D(0)
const RULE_ORDER: FactorRule[] = ['supplier', 'industry', 'global', 'proxy']
/** Categories with no carbon by definition (an hour of labour, a demand charge, a fee). */
export const NO_CARBON: ReadonlySet<string> = new Set(['labour', 'charge'])

export class ModelError extends Error {}

/** The values in force on a date (validFrom <= asOf <= validTo, open ends allowed), the latest start first. */
export function inForce<T extends DatedValue>(values: T[], asOf: string): T[] {
  return values
    .filter((v) => (!v.validFrom || v.validFrom <= asOf) && (!v.validTo || asOf <= v.validTo))
    .sort((a, b) => String(b.validFrom ?? '').localeCompare(String(a.validFrom ?? '')))
}

function priceOf(item: Item, asOf: string): DatedValue | null {
  return inForce(item.prices, asOf)[0] ?? null
}

/** An item as a list shows it: the price and the factor in force first (what the engine counts), then the rest. A value replaced is kept with its last day, so the first one stored may have ended. */
export function currentFirst(item: Item, asOf: string): Item {
  const first = <T,>(one: T | null, all: T[]) => (one ? [one, ...all.filter((v) => v !== one)] : all)
  return { ...item, prices: first(priceOf(item, asOf), item.prices), factors: first(factorOf(item, asOf), item.factors) }
}

/** The factor in force, the most specific rule first (supplier, industry, global, proxy). */
export function factorOf(item: Item, asOf: string): FactorValue | null {
  const live = inForce(item.factors, asOf)
  for (const rule of RULE_ORDER) {
    const f = live.find((x) => x.rule === rule)
    if (f) return f
  }
  return null
}

/**
 * R1, the EPD override per category: the factor in force gives carbon and the categories its source reports; one it does
 * not give (a supplier's EPD with no particulate or toxicity figure) is taken from the next factor in force on the item
 * that has it, by rule and per the same unit (the catalogue's USLCI dataset), its source saying so.
 */
export function withCategories(item: Item, factor: FactorValue, asOf: string): FactorValue {
  if (IMPACT_CODES.every((k) => factor.impacts?.[k] != null)) return factor
  const others = inForce(item.factors, asOf)
    .filter((x) => x !== factor && x.perUnit === factor.perUnit && x.impacts)
    .sort((a, b) => RULE_ORDER.indexOf(a.rule) - RULE_ORDER.indexOf(b.rule))
  if (!others.length) return factor
  const impacts = { ...factor.impacts }, impactSources = { ...factor.impactSources }
  for (const k of IMPACT_CODES) {
    if (impacts[k] != null) continue
    const o = others.find((x) => x.impacts![k] != null)
    if (o) { impacts[k] = o.impacts![k]; impactSources[k] = `${o.source.label} (the ${factor.rule} factor does not give it)` }
  }
  return { ...factor, impacts, ...(Object.keys(impactSources).length ? { impactSources } : {}) }
}

const PIECE_UNITS = new Set(['piece', 'pieces', 'pc', 'pcs', 'ea', 'each', 'unit', 'units'])
export const isPiece = (u: string) => PIECE_UNITS.has(u.trim().toLowerCase())
export const isPack = (u: string) => u.trim().toLowerCase() === 'pack'

type Converted = { value: Dec } | { problem: string; question?: string }

/** Each family's base in lib/units, and the units whose size there is a true fraction (kept as numerator / denominator). */
const FAMILY_BASE: Record<string, string> = { mass: 'kg', energy: 'kWh', volume: 'm3', time: 'h' }
const FRACTION: Record<string, [number, number]> = { MJ: [10, 36], GJ: [10000, 36], kJ: [1, 3600], min: [1, 60], s: [1, 3600] }

/** A unit's size in its family's base, as an exact ratio. Null when the unit table cannot say. */
function toBase(unit: string): { n: Dec; d: Dec } | null {
  const family = unitFamily(unit)
  const base = family ? FAMILY_BASE[family] : undefined
  if (!base) return null
  const c = convertQuantity(1, unit, base)
  if (!c) return null
  const frac = FRACTION[c.fromUnit]
  // Every other size in the table is a finite decimal, exact as written.
  return frac ? { n: new D(frac[0]), d: new D(frac[1]) } : { n: new D(String(c.factor)), d: new D(1) }
}

/**
 * A quantity of an item in one unit, expressed in another: the same family by
 * the unit table; packs and pieces by the item's pieces per pack; pieces to
 * mass by the item's weight per piece. Returns the reason when it cannot.
 */
export function convert(q: Dec, from: string, to: string, item: Item): Converted {
  if (from.trim().toLowerCase() === to.trim().toLowerCase()) return { value: q }
  const direct = convertQuantity(1, from, to)
  if (direct) {
    const f = toBase(from)
    const t = toBase(to)
    // Multiply first, divide last: 90 min is 90 x 1 / 60 = 1.5 h exactly.
    if (f && t) return { value: q.times(f.n).times(t.d).div(f.d.times(t.n)) }
    return { value: q.times(new D(String(direct.factor))) }
  }
  const ff = unitFamily(from), tf = unitFamily(to)
  // Litres and kilograms through the item's stated density (MOD-2); never guessed.
  if ((ff === 'volume' && tf === 'mass') || (ff === 'mass' && tf === 'volume')) {
    if (item.densityKgPerL == null) return { problem: `no density for ${item.name}: litres and kg cannot be converted`, question: `density:${item.id}` }
    const d = new D(item.densityKgPerL)
    if (d.lte(0)) return { problem: `the density stated for ${item.name} is not more than zero` }
    if (ff === 'volume') {
      const litres = convert(q, from, 'L', item)
      return 'problem' in litres ? litres : convert(litres.value.times(d), 'kg', to, item)
    }
    const kg = convert(q, from, 'kg', item)
    return 'problem' in kg ? kg : convert(kg.value.div(d), 'L', to, item)
  }
  // A mass or a volume in pieces, by the weight of one piece (a made part costed per piece and used by the kg).
  if ((ff === 'mass' || ff === 'volume') && (isPiece(to) || isPack(to))) {
    if (item.weightKg == null || !new D(item.weightKg).gt(0)) return { problem: `weight per piece of ${item.name} unknown`, question: `weight:${item.id}` }
    const kg = convert(q, from, 'kg', item)
    if ('problem' in kg) return kg
    const pieces = kg.value.div(new D(item.weightKg))
    if (isPiece(to)) return { value: pieces }
    return item.perPurchase == null ? { problem: `pieces per pack of ${item.name} unknown`, question: `pack:${item.id}` } : { value: pieces.div(new D(item.perPurchase)) }
  }
  if (!isPack(from) && !isPiece(from)) return { problem: `${from} cannot be expressed in ${to}` }
  const packUnknown: Converted = { problem: `pieces per pack of ${item.name} unknown`, question: `pack:${item.id}` }
  let pieces: Dec
  if (isPack(from)) {
    if (item.perPurchase == null) return packUnknown
    pieces = q.times(new D(item.perPurchase))
  } else pieces = q
  if (isPiece(to)) return { value: pieces }
  if (isPack(to)) return item.perPurchase == null ? packUnknown : { value: pieces.div(new D(item.perPurchase)) }
  if (tf === 'mass' || tf === 'volume') {
    if (item.weightKg == null) return { problem: `weight per piece of ${item.name} unknown`, question: `weight:${item.id}` }
    return convert(pieces.times(new D(item.weightKg)), 'kg', to, item)
  }
  return { problem: `${from} cannot be expressed in ${to}` }
}

/** The model with a change list applied (a copy; the base is never edited). Saving a draft makes this the next version. */
export function applyChanges(model: Model, changes: Change[]): Model {
  if (!changes.length) return model
  const m: Model = structuredClone(model)
  const findInput = (id: string) => {
    for (const r of Object.values(m.recipes))
      for (const op of r.operations) {
        const i = op.inputs.findIndex((x) => x.id === id)
        if (i >= 0) return { op, i }
      }
    throw new ModelError(`change names an input that does not exist: ${id}`)
  }
  const findOp = (id: string) => {
    for (const r of Object.values(m.recipes)) {
      const op = r.operations.find((o) => o.id === id)
      if (op) return op
    }
    throw new ModelError(`change names an operation that does not exist: ${id}`)
  }
  for (const c of changes) {
    if (c.kind === 'input.quantity') {
      const { op, i } = findInput(c.inputId)
      // A quantity a person typed says so, and names the record it replaces: the file's row no longer backs the figure
      // (2026-12-10: the step panel showed a typed 0.35 kg as "Parts.csv row 4").
      const was = op.inputs[i].source
      const source = was?.kind === 'typed' ? was : { label: was?.label ? `entered in the editor, replacing ${was.label}` : 'entered in the editor', kind: 'typed' as const }
      op.inputs[i] = { ...op.inputs[i], quantity: c.quantity, source }
      // R9c: a typed amount takes a formula's place.
      delete op.inputs[i].formula
    } else if (c.kind === 'input.formula') {
      const { op, i } = findInput(c.inputId)
      op.inputs[i] = { ...op.inputs[i], quantity: c.quantity, formula: c.formula, source: { label: `worked out: ${c.formula}`.slice(0, 255), kind: 'typed' } }
    } else if (c.kind === 'operation.coProducts') {
      const op = findOp(c.operationId)
      if (c.coProducts) op.coProducts = structuredClone(c.coProducts)
      else delete op.coProducts
    } else if (c.kind === 'input.move') {
      const { op, i } = findInput(c.inputId)
      const [moved] = op.inputs.splice(i, 1)
      // A person placed it (LANG-2): its "which operation uses it?" question is answered, even when they keep it where it was.
      findOp(c.operationId).inputs.push({ ...moved, placed: 'named' })
    } else if (c.kind === 'input.add') {
      // Copies: a change is applied again and again (every draft preview), and must never be edited by its own apply.
      findOp(c.operationId).inputs.push(structuredClone(c.input))
    } else if (c.kind === 'input.remove') {
      const { op, i } = findInput(c.inputId)
      op.inputs.splice(i, 1)
    } else if (c.kind === 'item.price') {
      // A changed price is in force from its own date and wins over the base on those dates.
      m.items[c.itemId].prices = [c.price, ...m.items[c.itemId].prices]
    } else if (c.kind === 'item.factor') {
      // A changed factor replaces the base factor of the same rule.
      const it = m.items[c.itemId]
      it.factors = [c.factor, ...it.factors.filter((f) => f.rule !== c.factor.rule)]
    } else if (c.kind === 'item.factor.end') {
      const it = m.items[c.itemId]
      if (it) it.factors = it.factors.filter((f) => f.rule !== c.rule)
    } else if (c.kind === 'operation.add') {
      const op = structuredClone(c.operation)
      // R2: a step names its place by name; its row is the map's place of that name, when there is one.
      if (op.workCentre !== undefined) op.placeId = placeNamed(m, op.workCentre)
      m.recipes[c.recipeId].operations.push(op)
      m.recipes[c.recipeId].operations.sort((a, b) => a.seq - b.seq)
    } else if (c.kind === 'item.add') {
      if (!m.items[c.item.id]) m.items[c.item.id] = structuredClone(c.item)
    } else if (c.kind === 'operation.update') {
      const op = findOp(c.operationId)
      Object.assign(op, c.patch)
      if ('workCentre' in c.patch) op.placeId = placeNamed(m, c.patch.workCentre)
      for (const r of Object.values(m.recipes)) r.operations.sort((a, b) => a.seq - b.seq)
    } else if (c.kind === 'item.density') {
      const it = m.items[c.itemId]
      if (it) Object.assign(it, { densityKgPerL: c.densityKgPerL, densitySource: c.source })
    } else if (c.kind === 'item.weight') {
      const it = m.items[c.itemId]
      if (it) Object.assign(it, { weightKg: c.weightKg, weightSource: c.source, ...(c.material && !it.material?.trim() ? { material: c.material } : {}) })
    } else if (c.kind === 'recipe.madeAt') {
      const r = m.recipes[c.recipeId]
      if (!r) throw new ModelError(`no recipe ${c.recipeId}`)
      if (c.placeId == null) delete r.madeAt
      else r.madeAt = c.placeId
    } else if (c.kind === 'operation.remove') {
      for (const r of Object.values(m.recipes)) {
        const i = r.operations.findIndex((o) => o.id === c.operationId)
        if (i < 0) continue
        if (r.operations[i].inputs.length) throw new ModelError(`operation ${c.operationId} still consumes inputs: move or remove them first`)
        r.operations.splice(i, 1)
      }
    }
  }
  return m
}

/** What the model may never hold: a driver off an operation, an input counted twice, an unknown item, no base quantity. */
export function checkModel(model: Model): void {
  for (const r of Object.values(model.recipes)) {
    if (!model.items[r.itemId]) throw new ModelError(`recipe ${r.id} makes an unknown item ${r.itemId}`)
    if (new D(r.baseQuantity).lte(0)) throw new ModelError(`recipe ${r.id} has no base quantity`)
    for (const i of r.unallocated) if (i.kind !== 'component') throw new ModelError(`${i.kind} ${i.id} is not on an operation`)
    for (const op of r.operations) if (op.inputs.filter((i) => i.kind === 'time').length > 1) throw new ModelError(`operation ${op.id} states its time twice`)
    const seen = new Set<string>()
    for (const i of [...r.operations.flatMap((op) => op.inputs), ...r.unallocated]) {
      if (seen.has(i.id)) throw new ModelError(`input ${i.id} is counted twice`)
      seen.add(i.id)
      if (i.kind === 'time') {
        if (!unitFamily(i.unit) || unitFamily(i.unit) !== 'time') throw new ModelError(`the time of ${i.id} is in ${i.unit}, not a unit of time`)
        continue
      }
      if (!model.items[i.itemId]) throw new ModelError(`input ${i.id} names an unknown item ${i.itemId}`)
    }
  }
}

/** A made item: one with a recipe (any version), not a bought one. */
function isMade(model: Model, item: Item): boolean {
  return !!item.recipeId || Object.values(model.recipes).some((r) => r.itemId === item.id)
}

function fmt(d: Dec, places = 8): string {
  return d.toDecimalPlaces(places).toFixed()
}
/** An impact category's figure: 12 significant digits (CTUh per kg is near 1e-8, so fixed places would lose it). */
const sig = (d: Dec): string => d.toSignificantDigits(12).toFixed()

/**
 * What one of an item's declared unit weighs by its own record: a mass unit by the unit table, a volume by the item's
 * density, a piece by its weight. Null when no record says (MOD-7 then cannot check it).
 */
export function ownMass(item: Item, unit: string): { kg: Dec; from: string } | null {
  const fam = unitFamily(unit)
  if (fam === 'mass') {
    const c = convert(new D(1), unit, 'kg', item)
    return 'problem' in c ? null : { kg: c.value, from: `1 ${unit} is ${fmt(c.value, 6)} kg` }
  }
  if (fam === 'volume') {
    const c = convert(new D(1), unit, 'kg', item)
    return 'problem' in c ? null : { kg: c.value, from: `density ${item.densityKgPerL} kg/L (${item.densitySource?.label ?? 'not stated'})` }
  }
  if (isPiece(unit) && item.weightKg != null && new D(item.weightKg).gt(0)) return { kg: new D(item.weightKg), from: `weight ${item.weightKg} kg a piece (${item.weightSource?.label ?? 'not stated'})` }
  return null
}

/** What one input adds to its recipe's totals. */
interface Contribution {
  cost: Dec | null
  kg: Dec | null
  byRule: Partial<Record<FactorRule, Dec>>
  byCategory: Record<string, Dec>
  mass: Dec | null
  questions: string[]
  /** Its other impact categories (R1); null when none are counted (no factor, or a factor with carbon only). */
  impacts: Partial<Record<ImpactCode, Dec>> | null
  /** Inputs counted for carbon whose factors give no other category, here or inside a made part. */
  carbonOnly: string[]
}

/** Grid electricity: an energy item named electricity (a demand charge or a fee is a charge, not energy). */
export const isGridElectricity = (item: Item) => item.category === 'energy' && /^electricity\b/i.test(item.name.trim())

/**
 * R2, fault 17: the site's grid for grid electricity, unless a supplier's own factor is in force or a factor in force is
 * already at the site's region (the site product's own, read from its bills).
 */
function gridFor(model: Model, item: Item, asOf: string): FactorValue | null {
  if (!model.grid || !isGridElectricity(item)) return null
  const live = inForce(item.factors, asOf)
  if (live.some((f) => f.rule === 'supplier' || (f.region && f.region === model.grid!.region))) return null
  return model.grid
}

/** The place on the map of a name (a step's work centre), when the model has it. */
function placeNamed(m: Model, name: string | undefined): string | undefined {
  if (!name) return undefined
  const key = name.trim().toLowerCase()
  const named = Object.values(m.places ?? {}).filter((p) => p.name.toLowerCase() === key)
  // A place in use before a retired one of the same name.
  return (named.find((p) => !p.retired) ?? named[0])?.id
}

const TIME_ITEM: Item = { id: 'time', name: 'time', category: 'labour', prices: [], factors: [] }

/**
 * R4: an input's item. A recipe line's item is in the model's items; a place's driver line names the driver's own item
 * (Machine power's electricity), which is not, so a reader that looked only in the items took it for a cost-only charge.
 */
export function itemOf(model: Pick<Model, 'items' | 'places'>, id: string): Item | undefined {
  if (model.items[id]) return model.items[id]
  for (const place of Object.values(model.places ?? {})) for (const d of place.drivers) if (d.item?.id === id) return d.item
  return undefined
}

/**
 * R6.14 item 3: a waste stream's Library item (lib/plant/waste.ts), what a place's waste driver carries. A step carries its
 * carbon only (Shreya, 2026-12-10): the hauler's dollars stay where the books hold them (item.wasteCost says where).
 */
export const WASTE_ITEM_PREFIX = 'waste-stream-'
export const isWasteItem = (item: Pick<Item, 'id'> | null | undefined): boolean => !!item && item.id.startsWith(WASTE_ITEM_PREFIX)

/**
 * R4: a step's known time is not an input. It is the basis its place's rates and drivers act on (the lines evaluated
 * along it), so its line carries no cost or carbon of its own and must never be read as "not priced" or "not counted".
 * A time not known yet is not counted: nothing along it can be. Every reader that walks a product's inputs uses this.
 */
export const isStepTimeBasis = (i: { kind: string; notCounted?: string[] }) => i.kind === 'time' && !i.notCounted?.length
/**
 * A step's time at its place: its own time input, else (an ERP's routing: Odoo, SAP) the one work-centre time it
 * consumes, a labour item in a unit of time. Two or more of those name no one time, so the step's time stays a question.
 */
export function stepTimeInput(op: Operation, items?: Model['items']): Input | undefined {
  const own = op.inputs.find((i) => i.kind === 'time')
  if (own || !items) return own
  const erp = op.inputs.filter((i) => i.kind === 'driver' && items[i.itemId]?.category === 'labour' && unitFamily(i.unit) === 'time')
  return erp.length === 1 ? erp[0] : undefined
}

/** A step's time per the recipe's base quantity, in hours: undefined when it states none, null when it is not known yet. */
export function stepHours(op: Operation, items?: Model['items']): Dec | null | undefined {
  const t = stepTimeInput(op, items)
  if (!t) return undefined
  if (t.quantity == null) return null
  const h = convert(new D(t.quantity), t.unit, 'h', TIME_ITEM)
  return 'problem' in h ? null : h.value
}

const BASIS_WORDS: Record<PlaceDriver['basis'], string> = { hour: 'per hour there', piece: 'per one made', year: 'per year', batch: 'per run' }

type PlaceLine =
  | { ask: string; why: string; label: string }
  | { driver: PlaceDriver; per: Dec; input: Input | null; said: string; from: NonNullable<InputResult['fromPlace']>; label?: string; key?: string }

/**
 * R2: what a step's place gives it, per the recipe's base quantity. A resource becomes an input of its Library item
 * (priced and factored by it as any other); a rate is money along the step's time. Per-hour drivers wait on the step's
 * time (one question); per-year drivers are the place's standing load, carried by no product.
 */
export function placeLines(place: Place, op: Operation, base: Dec, hours: Dec | null | undefined, runs?: Dec | null, stepRates: PlaceDriver[] = []): PlaceLine[] {
  const out: PlaceLine[] = []
  const hourly = place.drivers.filter((d) => d.basis === 'hour')
  if (hourly.length && hours == null) {
    out.push({ ask: `time:${op.id}`, label: `Time at ${place.name}`, why: `the step states no time, so ${place.name}'s ${hourly.length === 1 ? 'driver' : `${hourly.length} drivers`} per hour (${hourly.map((d) => d.label).join(', ')}) wait on it` })
  }
  // R5a: drivers per run wait on the runs: the production records' orders for this product in the year.
  const perRun = place.drivers.filter((d) => d.basis === 'batch')
  if (perRun.length && runs == null) {
    out.push({ ask: `runs:${op.id}`, label: `Runs at ${place.name}`, why: `the production records give no runs (orders) of this product in the year, so ${place.name}'s ${perRun.length === 1 ? 'driver' : `${perRun.length} drivers`} per run (${perRun.map((d) => d.label).join(', ')}) wait on them` })
  }
  for (const d of place.drivers) {
    if (d.basis === 'year') continue
    if (d.basis === 'batch' && runs == null) continue
    // R5a: a setup's time, priced at each of the place's hourly rates (and so capacity used); with none, at the step's
    // own rate from its record (an ERP's work centre cost per hour, as Odoo prices its own setups); no rate, no price yet.
    if (d.minutes != null) {
      const setupH = runs!.times(new D(d.minutes)).div(60)
      const placeRates = hourly.filter((r) => r.amount != null)
      const rates = placeRates.length ? placeRates : stepRates
      if (!rates.length) out.push({ ask: `setup:${op.id}@${d.id}`, label: `${d.label} at ${place.name}`, why: `a setup is priced at the place's hourly rates, and ${place.name} has none yet: give it a rate, or a pool and its capacity` })
      for (const r of rates) {
        const from = { placeId: place.id, place: place.name, driverId: r.id, basis: 'hour' as const, per: r.amount!, unit: 'h', setup: { driverId: d.id, label: d.label, hoursPerOne: setupH.div(base).toFixed() } }
        const said = `${place.name}, ${d.label} ${d.minutes} min per run x ${fmt(runs!.div(base), 8)} runs per one made, at ${r.label} $${r.amount} per hour`
        out.push({ driver: r, per: setupH, input: null, said, from, label: `${d.label} (${r.label})`, key: `${d.id}~${r.id}` })
      }
      continue
    }
    const per = d.basis === 'hour' ? hours : d.basis === 'batch' ? runs! : base
    if (per == null) continue
    const unit = d.basis === 'hour' ? 'h' : d.basis === 'batch' ? 'run' : 'one made'
    const from = { placeId: place.id, place: place.name, driverId: d.id, basis: d.basis, per: d.item ? d.quantity! : d.amount!, unit: d.item ? d.unit! : unit }
    const said = `${place.name}, ${d.item ? `${d.quantity} ${d.unit}` : `$${d.amount}`} ${BASIS_WORDS[d.basis]}${d.basis === 'hour' ? ` x ${fmt(per.div(base), 6)} h per one made` : d.basis === 'batch' ? ` x ${fmt(per.div(base), 8)} runs per one made` : ''}`
    if (d.item) {
      out.push({ driver: d, per, said, from, input: { id: `${op.id}@${d.id}`, itemId: d.item.id, label: d.label, kind: 'driver', quantity: per.times(new D(d.quantity!)).toFixed(), unit: d.unit!, source: d.source } })
    } else out.push({ driver: d, per, said, from: { ...from, unit }, input: null })
  }
  return out
}

function evaluateRecipe(model: Model, recipe: Recipe, asOf: string, path: string[]): ProductResult {
  if (path.includes(recipe.id)) throw new ModelError(`recipe ${recipe.id} makes itself (${[...path, recipe.id].join(' > ')})`)
  const base = new D(recipe.baseQuantity)
  // R5a: runs per base quantity, from the production records' runs and units of this product in the year (none: unknown).
  const batch = model.batches?.[recipe.itemId]
  const runsPerBase = batch && new D(batch.units).gt(0) && new D(batch.runs).gt(0) ? new D(batch.runs).div(batch.units).times(base) : null

  const evalInput = (input: Input, operationId: string, own?: Item): { res: InputResult; c: Contribution } => {
    const c: Contribution = { cost: null, kg: null, byRule: {}, byCategory: {}, mass: null, questions: [], impacts: null, carbonOnly: [] }
    if (input.kind === 'time') {
      // R2: the step's time carries nothing itself; the place's drivers say what an hour of it carries.
      const res: InputResult = {
        inputId: input.id, itemId: '', label: input.label, kind: 'time', operationId, quantity: null, unit: input.unit, cost: null, kg: null, massKg: null,
        price: null, factor: null, notCounted: [], questions: [], trace: '',
      }
      if (input.quantity == null) {
        res.notCounted.push('time not known yet')
        res.questions.push(`quantity:${input.id}`)
        c.questions.push(`quantity:${input.id}`)
        res.trace = `${input.label}: no time yet`
      } else {
        res.quantity = fmt(new D(input.quantity).div(base))
        res.quantitySource = input.source
        res.trace = `${input.label}: ${fmt(new D(input.quantity).div(base), 6)} ${input.unit} per one made (${input.source.label})`
      }
      return { res, c }
    }
    // R5a: a transport leg's tonne-km, worked from the part it carries: that part's kg per base quantity x km / 1000.
    let legSaid: string | null = null
    if (input.leg) {
      const carried = [...recipe.operations.flatMap((o) => o.inputs), ...recipe.unallocated].filter((x) => x.itemId === input.leg!.carries && !x.leg && x.kind === 'component')
      const part = model.items[input.leg.carries]
      let kgPerBase: Dec | null = carried.length ? ZERO : null
      let problem: string | null = carried.length ? null : `the part it carries (${part?.name ?? input.leg.carries}) is not in this recipe`
      for (const x of carried) {
        if (x.quantity == null || kgPerBase == null) { kgPerBase = null; problem ??= `${x.label} has no quantity yet`; continue }
        const m = convert(new D(x.quantity), x.unit, 'kg', part)
        if ('problem' in m) { kgPerBase = null; problem = `${x.label} in kg: ${m.problem}`; continue }
        kgPerBase = kgPerBase.plus(m.value)
      }
      if (kgPerBase == null) {
        const res: InputResult = {
          inputId: input.id, itemId: input.itemId, label: input.label, kind: input.kind, operationId, quantity: null, unit: 'tkm', cost: null, kg: null, massKg: null,
          price: null, factor: null, notCounted: [`tonne-km not worked out: ${problem}`], questions: [`leg:${input.id}`], trace: `${input.label}: ${problem}`,
        }
        c.questions.push(`leg:${input.id}`)
        return { res, c }
      }
      const tkm = kgPerBase.times(input.leg.distanceKm).div(1000)
      legSaid = `carries ${fmt(kgPerBase.div(base), 6)} kg of ${part?.name ?? input.leg.carries} per one made ${input.leg.distanceKm} km = ${fmt(tkm.div(base), 8)} t*km`
      input = { ...input, quantity: tkm.toFixed(), unit: 'tkm' }
    }
    // A place's resource brings its own Library item (R2); every other input names one of the model's.
    const item = own ?? model.items[input.itemId]
    const res: InputResult = {
      inputId: input.id,
      itemId: item.id,
      label: input.label,
      kind: input.kind,
      operationId,
      quantity: null,
      unit: input.unit,
      cost: null,
      kg: null,
      massKg: null,
      price: null,
      factor: null,
      notCounted: [],
      questions: [],
      trace: '',
    }
    const ask = (q: string) => {
      res.questions.push(q)
      c.questions.push(q)
    }
    if (input.quantity == null) {
      res.notCounted.push('quantity not known yet')
      ask(`quantity:${input.id}`)
      res.trace = `${input.label}: no quantity yet`
      return { res, c }
    }
    const q = new D(input.quantity).div(base)
    res.quantity = fmt(q)
    res.quantitySource = input.source
    const parts: string[] = []

    if (isMade(model, item)) {
      // A made component: its own recipe version in force on the date, per one of it, times how many are consumed.
      const subRecipe = recipeFor(model, item.id, asOf)
      let sub = evaluateRecipe(model, subRecipe, asOf, [...path, recipe.id])
      // One figure for the whole of it, where a person chose that: its parts keep their cost, and it takes their carbon's place.
      const whole = inForce(item.factors, asOf).find(countsWhole), each = whole?.perUnit === 'kg' && sub.operations.length ? ownMass(item, sub.unit)?.kg ?? partsWeigh(sub) : null
      if (each) sub = countedWhole(sub, item, whole!, each)
      res.made = sub
      c.questions.push(...sub.questions)
      // In the made part's own declared unit (MOD-3): a premix made per kg and used by the litre goes through its density.
      const n = convert(q, input.unit, subRecipe.unit ?? 'piece', item)
      if ('problem' in n) {
        res.notCounted.push(n.problem)
        if (n.question) ask(n.question)
      } else {
        res.madeQuantity = fmt(n.value)
        c.cost = n.value.times(sub.cost)
        c.kg = n.value.times(sub.kg)
        c.mass = n.value.times(sub.massKg)
        for (const rule of RULE_ORDER) c.byRule[rule] = n.value.times(sub.kgByRule[rule])
        c.impacts = Object.fromEntries(IMPACT_CODES.map((k) => [k, n.value.times(sub.impacts[k])]))
        c.carbonOnly.push(...sub.carbonOnly.map((l) => `${l} (in ${item.name})`))
        for (const [k, v] of Object.entries(sub.costByCategory)) c.byCategory[k] = n.value.times(v)
        parts.push(`${fmt(n.value, 6)} ${sub.unit} x ${item.name} (made: $${fmt(new D(sub.cost), 4)}, ${fmt(new D(sub.kg), 4)} kg CO2e per ${sub.unit})`)
      }
    } else {
      const price = isWasteItem(item) ? null : priceOf(item, asOf)
      res.price = price
      if (isWasteItem(item)) {
        res.waste = true
        c.cost = ZERO
        const m = `$0 on the step: ${item.wasteCost ?? "a step carries a waste's carbon only"}`
        res.math = { ...res.math, cost: m }
        parts.push(m)
      } else if (!price) res.notCounted.push(`no price for ${item.name} on ${asOf}`)
      else {
        const p = convert(q, input.unit, price.perUnit, item)
        if ('problem' in p) {
          res.notCounted.push(`cost: ${p.problem}`)
          if (p.question) ask(p.question)
        } else {
          c.cost = p.value.times(new D(price.value))
          c.byCategory[item.category] = c.cost
          const m = `${fmt(p.value, 6)} ${price.perUnit} x $${price.value}/${price.perUnit} = $${fmt(c.cost, 4)}`
          res.math = { ...res.math, cost: m }
          parts.push(`${m} (${price.source.label})`)
        }
      }
      if (NO_CARBON.has(item.category)) {
        c.kg = ZERO
        parts.push(`no carbon on ${item.category}`)
      } else {
        const chosen = gridFor(model, item, asOf) ?? factorOf(item, asOf)
        const factor = chosen && withCategories(item, chosen, asOf)
        res.factor = factor
        if (!factor) res.notCounted.push(`no factor for ${item.name} on ${asOf}`)
        else {
          const f = convert(q, input.unit, factor.perUnit, item)
          if ('problem' in f) {
            res.notCounted.push(`carbon: ${f.problem}`)
            if (f.question) ask(f.question)
          } else {
            c.kg = f.value.times(new D(factor.value))
            res.factorQuantity = f.value.toFixed()
            c.byRule[factor.rule] = c.kg
            const m = `${fmt(f.value, 6)} ${factor.perUnit} x ${factor.value} kg/${factor.perUnit} = ${fmt(c.kg, 4)} kg`
            res.math = { ...res.math, kg: m }
            parts.push(`${m} (${factor.source.label}, ${factor.rule})`)
            const per = factor.impacts
            if (per && IMPACT_CODES.every((k) => per[k] != null)) c.impacts = Object.fromEntries(IMPACT_CODES.map((k) => [k, f.value.times(new D(per[k]!))]))
            else if (!c.kg.isZero()) c.carbonOnly.push(input.label)
          }
        }
      }
      if (input.kind === 'component') {
        const m = convert(q, input.unit, 'kg', item)
        if (!('problem' in m)) c.mass = m.value
      }
      // R4: a line counted in pieces whose kg came from the item's stated weight carries that weight and its source,
      // so every file that prints the line can say what the kg rests on (a simulated weight says so).
      const byMass = (u: string | undefined) => u != null && unitFamily(u) === 'mass'
      if (isPiece(input.unit) && item.weightKg != null && (byMass(res.factor?.perUnit) || byMass(res.price?.perUnit) || (input.kind === 'component' && c.mass != null))) {
        res.weight = { kgEach: item.weightKg, source: item.weightSource ?? { label: 'not stated', kind: 'typed' } }
      }
    }
    if (input.placed === 'first-operation') {
      ask(`allocate:${input.id}`)
      parts.push('placed at the first operation: the record names none')
    }
    res.cost = c.cost == null ? null : fmt(c.cost)
    res.kg = c.kg == null ? null : fmt(c.kg)
    if (c.impacts) res.impacts = Object.fromEntries(Object.entries(c.impacts).map(([k, v]) => [k, sig(v!)]))
    res.massKg = c.mass == null ? null : fmt(c.mass)
    if (legSaid) { parts.unshift(legSaid); res.carries = input.leg!.carries }
    res.trace = `${input.label}: ${parts.join('; ') || 'nothing counted'}`
    return { res, c }
  }

  const kgByRule: Record<FactorRule, Dec> = { supplier: ZERO, industry: ZERO, global: ZERO, proxy: ZERO }
  const impacts: Record<ImpactCode, Dec> = Object.fromEntries(IMPACT_CODES.map((k) => [k, ZERO])) as Record<ImpactCode, Dec>
  const carbonOnly: string[] = []
  const costByCategory: Record<string, Dec> = {}
  let mass = ZERO
  const questions = new Set<string>()
  const notCounted: InputResult[] = []

  // R9e: what the product carries so far, unrounded: a step that also makes something else shares all of it.
  let soFar = { cost: ZERO, kg: ZERO }

  const operations: OperationResult[] = [...recipe.operations]
    .sort((a, b) => a.seq - b.seq)
    .map((op) => {
      let cost = ZERO
      let kg = ZERO
      const take = (res: InputResult, c: Contribution) => {
        if (c.cost) cost = cost.plus(c.cost)
        if (c.kg) kg = kg.plus(c.kg)
        if (c.mass) mass = mass.plus(c.mass)
        for (const rule of RULE_ORDER) if (c.byRule[rule]) kgByRule[rule] = kgByRule[rule].plus(c.byRule[rule]!)
        if (c.impacts) for (const k of IMPACT_CODES) if (c.impacts[k]) impacts[k] = impacts[k].plus(c.impacts[k]!)
        carbonOnly.push(...c.carbonOnly)
        for (const [k, v] of Object.entries(c.byCategory)) costByCategory[k] = (costByCategory[k] ?? ZERO).plus(v)
        for (const qn of c.questions) questions.add(qn)
        if (res.notCounted.length) notCounted.push(res)
        return res
      }
      const inputs = op.inputs.map((i) => {
        const { res, c } = evalInput(i, op.id)
        return take(res, c)
      })
      // R2: what the step's place carries along its time (per hour) and per one made through it.
      const place = op.placeId ? model.places?.[op.placeId] : undefined
      const hours = stepHours(op, model.items)
      if (place) {
        // R5a: the step's own time rates from its record (an ERP work centre's cost per hour), for a setup at a place
        // with no rate of its own: per hour, in dollars, as the item's price says on the day.
        const stepRates: PlaceDriver[] = []
        for (const i of op.inputs) {
          const it = i.kind === 'driver' && unitFamily(i.unit) === 'time' ? model.items[i.itemId] : undefined
          const price = it && it.category === 'labour' ? priceOf(it, asOf) : null
          if (!it || !price || unitFamily(price.perUnit) !== 'time') continue
          const perH = convertQuantity(1, 'h', price.perUnit)
          if (perH == null) continue
          stepRates.push({ id: `step-${i.id}`, basis: 'hour', label: `${it.name}, the step's rate`, amount: new D(price.value).times(perH.quantity).toFixed(), currency: 'USD', source: price.source })
        }
        for (const line of placeLines(place, op, base, hours, runsPerBase, stepRates)) {
          if ('ask' in line) {
            const res: InputResult = {
              inputId: `${op.id}@time`, itemId: '', label: line.label, kind: 'time', operationId: op.id, quantity: null, unit: 'h', cost: null, kg: null,
              massKg: null, price: null, factor: null, notCounted: [line.why], questions: [line.ask], trace: `${line.label}: ${line.why}`,
            }
            take(res, { cost: null, kg: null, byRule: {}, byCategory: {}, mass: null, questions: [line.ask], impacts: null, carbonOnly: [] })
            inputs.push(res)
          } else if (line.input) {
            const { res, c } = evalInput(line.input, op.id, line.driver.item)
            res.fromPlace = line.from
            res.trace = `${line.said}: ${res.trace}`
            res.math = { ...res.math, place: line.said }
            inputs.push(take(res, c))
          } else {
            const money = line.per.times(new D(line.driver.amount!)).div(base)
            const usd = (line.driver.currency ?? 'USD') === 'USD'
            const res: InputResult = {
              inputId: `${op.id}@${line.key ?? line.driver.id}`, itemId: '', label: line.label ?? line.driver.label, kind: 'rate', operationId: op.id, quantity: fmt(line.per.div(base)),
              unit: line.from.unit, cost: usd ? fmt(money) : null, kg: '0', massKg: null,
              price: { value: line.driver.amount!, perUnit: line.from.unit, source: line.driver.source }, factor: null,
              notCounted: usd ? [] : [`a rate in ${line.driver.currency}: this model counts dollars`], questions: [], fromPlace: line.from,
              math: { cost: `${fmt(line.per.div(base), 6)} ${line.from.unit} x $${line.driver.amount}/${line.from.unit} = $${fmt(money, 4)}`, place: line.said },
              trace: `${line.said}: ${fmt(line.per.div(base), 6)} ${line.from.unit} x $${line.driver.amount}/${line.from.unit} = $${fmt(money, 4)} (${line.driver.source.label}; a rate carries no impact)`,
            }
            take(res, { cost: usd ? money : null, kg: ZERO, byRule: {}, byCategory: usd ? { rate: money } : {}, mass: null, questions: [], impacts: null, carbonOnly: [] })
            inputs.push(res)
          }
        }
      }
      soFar = { cost: soFar.cost.plus(cost), kg: soFar.kg.plus(kg) }
      if (op.coProducts) {
        const problem = splitProblem(op.coProducts)
        if (problem) throw new ModelError(`${op.name} also makes something else: ${problem}`)
        const parts = fractions(op.coProducts), shown = sharesShown(op.coProducts)
        const all = soFar
        op.coProducts.outputs.forEach((o, n) => {
          if (n === 0) return
          const off = { cost: all.cost.times(parts[n].toFixed()).negated(), kg: all.kg.times(parts[n].toFixed()).negated() }
          cost = cost.plus(off.cost)
          kg = kg.plus(off.kg)
          soFar = { cost: soFar.cost.plus(off.cost), kg: soFar.kg.plus(off.kg) }
          const sayCost = `$${fmt(all.cost, 4)} so far x ${shown[n]}% = $${fmt(off.cost.negated(), 4)}`, sayKg = `${fmt(all.kg, 4)} kg so far x ${shown[n]}% = ${fmt(off.kg.negated(), 4)} kg`
          inputs.push({
            inputId: `${op.id}@co${n}`, itemId: '', label: `Carried by ${o.label}`, kind: 'rate', operationId: op.id, quantity: null, unit: '', cost: fmt(off.cost), kg: fmt(off.kg), massKg: null,
            price: null, factor: null, notCounted: [], questions: [], coProduct: { share: shown[n], basis: op.coProducts!.basis },
            math: { cost: sayCost, kg: sayKg }, trace: `${o.label} carries ${shown[n]}% by ${op.coProducts!.basis}: ${sayCost}; ${sayKg}`,
          })
        })
        const kept = new D(parts[0].toFixed())
        for (const rule of RULE_ORDER) kgByRule[rule] = kgByRule[rule].times(kept)
        for (const k of IMPACT_CODES) impacts[k] = impacts[k].times(kept)
        for (const k of Object.keys(costByCategory)) costByCategory[k] = costByCategory[k].times(kept)
      }
      return {
        operationId: op.id, seq: op.seq, name: op.name, group: op.group,
        ...(op.coProducts ? { coProducts: { kept: fractions(op.coProducts)[0].toFixed(), massKept: massKept(op.coProducts) } } : {}),
        ...(place ? { place: { id: place.id, name: place.name, kind: place.kind, path: place.path } } : {}),
        ...(hours !== undefined ? { hours: hours == null ? null : fmt(hours.div(base), 8) } : {}),
        cost: fmt(cost), kg: fmt(kg), inputs,
      }
    })

  // Components the recipe names no operation for: shown and asked about, in no total.
  const unallocated = recipe.unallocated.map((i) => {
    const { res, c } = evalInput(i, '')
    res.notCounted.unshift('consumed at no operation yet')
    res.questions.push(`allocate:${i.id}`)
    questions.add(`allocate:${i.id}`)
    for (const qn of c.questions) questions.add(qn)
    return res
  })

  const own = ownMass(model.items[recipe.itemId], recipe.unit ?? 'piece')
  return {
    recipeId: recipe.id,
    itemId: recipe.itemId,
    unit: recipe.unit ?? 'piece',
    ownMassKg: own ? fmt(own.kg) : null,
    ownMassFrom: own?.from ?? null,
    asOf,
    cost: fmt(operations.reduce((a, o) => a.plus(o.cost), ZERO)),
    kg: fmt(operations.reduce((a, o) => a.plus(o.kg), ZERO)),
    kgByRule: Object.fromEntries(RULE_ORDER.map((r) => [r, fmt(kgByRule[r])])) as Record<FactorRule, string>,
    impacts: Object.fromEntries(IMPACT_CODES.map((k) => [k, sig(impacts[k])])) as Record<ImpactCode, string>,
    carbonOnly,
    costByCategory: Object.fromEntries(Object.entries(costByCategory).map(([k, v]) => [k, fmt(v)])),
    massKg: fmt(mass),
    operations,
    unallocated,
    notCounted,
    questions: [...questions],
    changesApplied: [],
  }
}

/**
 * The part of a model one product uses: its item, every recipe version of each made item it reaches (all dates, so a
 * dated version stays), and every item those recipes name. A company model holds every product; a product's version
 * holds only its own tree (a big company's SAP has hundreds of products sharing thousands of items).
 */
export function modelOf(model: Model, itemId: string): Model {
  const byItem = new Map<string, Recipe[]>()
  for (const r of Object.values(model.recipes)) byItem.set(r.itemId, [...(byItem.get(r.itemId) ?? []), r])
  const items: Record<string, Item> = {}, recipes: Record<string, Recipe> = {}
  const todo = [itemId]
  while (todo.length) {
    const id = todo.pop()!
    if (items[id] || !model.items[id]) continue
    items[id] = model.items[id]
    for (const r of byItem.get(id) ?? []) {
      recipes[r.id] = r
      for (const op of r.operations) for (const i of op.inputs) if (i.kind !== 'time') todo.push(i.itemId)
      for (const i of r.unallocated) todo.push(i.itemId)
    }
  }
  // R2: the places its steps are done at (read live, with their own Library items).
  const places: Record<string, Place> = {}
  for (const r of Object.values(recipes)) for (const op of r.operations) if (op.placeId && model.places?.[op.placeId]) places[op.placeId] = model.places[op.placeId]
  return structuredClone({ items, recipes, ...(Object.keys(places).length ? { places } : {}) })
}

/** The recipe version of an item in force on a date. */
export function recipeFor(model: Model, itemId: string, asOf: string): Recipe {
  const live = Object.values(model.recipes)
    .filter((r) => r.itemId === itemId && (!r.validFrom || r.validFrom <= asOf) && (!r.validTo || asOf <= r.validTo))
    .sort((a, b) => String(b.validFrom ?? '').localeCompare(String(a.validFrom ?? '')))
  if (!live.length) throw new ModelError(`no recipe for ${itemId} on ${asOf}`)
  return live[0]
}

export interface Explosion {
  /** Per item: how much one unit of the product consumes, in the input's unit (pieces for packs once known). */
  items: Record<string, { quantity: string; unit: string; unallocated: boolean }>
}

/**
 * What one unit of an item consumes, all the way down: made items are opened
 * into their recipes, quantities multiply level by level, and components no
 * operation consumes are listed and marked. Time and energy drivers are summed
 * per item in their own unit.
 */
export function explode(model: Model, itemId: string, asOf: string): Explosion {
  checkModel(model)
  const acc: Record<string, { quantity: Dec; unit: string; unallocated: boolean }> = {}
  const add = (id: string, q: Dec, unit: string, unallocated: boolean, item: Item) => {
    const cur = acc[id]
    if (!cur) acc[id] = { quantity: q, unit, unallocated }
    else {
      const conv = convert(q, unit, cur.unit, item)
      if ('problem' in conv) throw new ModelError(`cannot add ${unit} of ${id} to ${cur.unit}: ${conv.problem}`)
      cur.quantity = cur.quantity.plus(conv.value)
      cur.unallocated = cur.unallocated || unallocated
    }
  }
  const walk = (id: string, times: Dec, path: string[]) => {
    const r = recipeFor(model, id, asOf)
    if (path.includes(r.id)) throw new ModelError(`recipe ${r.id} makes itself`)
    const per = times.div(new D(r.baseQuantity))
    const visit = (i: Input, unallocated: boolean, own?: Item) => {
      if (i.quantity == null || i.kind === 'time') return
      const q = new D(i.quantity).times(per)
      const item = own ?? model.items[i.itemId]
      if (isMade(model, item) && !unallocated) {
        const n = convert(q, i.unit, recipeFor(model, item.id, asOf).unit ?? 'piece', item)
        if ('problem' in n) throw new ModelError(n.problem)
        walk(item.id, n.value, [...path, r.id])
      } else add(i.itemId, q, i.unit, unallocated, item)
    }
    for (const op of r.operations) {
      for (const i of op.inputs) visit(i, false)
      // R2: the resources the step's place gives it (a rate is money, not an item).
      const place = op.placeId ? model.places?.[op.placeId] : undefined
      if (place) for (const l of placeLines(place, op, new D(r.baseQuantity), stepHours(op, model.items))) if ('input' in l && l.input) visit(l.input, false, l.driver.item)
    }
    for (const i of r.unallocated) visit(i, true)
  }
  walk(itemId, new D(1), [])
  return {
    items: Object.fromEntries(Object.entries(acc).map(([k, v]) => [k, { quantity: fmt(v.quantity), unit: v.unit, unallocated: v.unallocated }])),
  }
}

/**
 * The items a product uses, all the way down, whether or not it is known how much: a part whose amount no record gives is
 * still a part of it, and can be weighed and given a factor. `noAmount`: at least one of its lines has none.
 */
export function itemsUsed(model: Model, itemId: string, asOf: string): Map<string, { unit: string; noAmount: boolean }> {
  const out = new Map<string, { unit: string; noAmount: boolean }>()
  const walk = (id: string, path: string[]) => {
    const r = recipeFor(model, id, asOf)
    if (path.includes(r.id)) throw new ModelError(`recipe ${r.id} makes itself`)
    const visit = (i: Input, unallocated: boolean, own?: Item) => {
      if (i.kind === 'time') return
      const item = own ?? model.items[i.itemId]
      if (item && isMade(model, item) && !unallocated) return walk(item.id, [...path, r.id])
      const cur = out.get(i.itemId)
      out.set(i.itemId, { unit: cur?.unit ?? i.unit, noAmount: (cur?.noAmount ?? false) || i.quantity == null })
    }
    for (const op of r.operations) {
      for (const i of op.inputs) visit(i, false)
      const place = op.placeId ? model.places?.[op.placeId] : undefined
      if (place) for (const l of placeLines(place, op, new D(r.baseQuantity), stepHours(op, model.items))) if ('input' in l && l.input) visit(l.input, false, l.driver.item)
    }
    for (const i of r.unallocated) visit(i, true)
  }
  walk(itemId, [])
  return out
}

/** Cost and carbon of one unit of an item, as of a date, with a change list applied on top of the base. */
export function evaluate(model: Model, itemId: string, opts: { asOf: string; changes?: Change[] }): ProductResult {
  checkModel(model)
  const changes = opts.changes ?? []
  const m = applyChanges(model, changes)
  checkModel(m)
  const result = evaluateRecipe(m, recipeFor(m, itemId, opts.asOf), opts.asOf, [])
  result.changesApplied = changes.map((c) => c.note)
  return result
}
