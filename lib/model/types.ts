import type { ImpactCode } from './impacts'

/**
 * The redesigned product model in memory (redesign session 3, decided
 * 2026-11-11; stage B of 06-build-stages.md). Items, recipe versions,
 * operations in sequence with the inputs they consume, dated prices and
 * factors, and change lists. Drivers sit only on operations; everything above
 * an operation is a sum. Quantities are decimal strings: nothing here is a
 * JavaScript number, so money and mass stay exact.
 */

/** Where a value comes from. Every number in a result traces back to one. */
export interface Source {
  label: string
  url?: string
  /** The year the value describes (a price's year, a factor's data year). */
  year?: number
  /** record: the plant's own document; published: a cited public source; typed: entered with no source;
   *  proxy: a stand-in for a missing value; answer: a person's answer to a question; simulated: a join no public record
   *  carries, made by a cited method and shown as simulated (doc 14, D1). */
  kind: 'record' | 'published' | 'typed' | 'proxy' | 'answer' | 'simulated'
}

/** A dated value per unit of something: a price (USD per perUnit) or a factor (kg CO2e per perUnit). */
export interface DatedValue {
  value: string
  perUnit: string
  validFrom?: string | null
  validTo?: string | null
  source: Source
}

/** supplier: the supplier's own declaration (EPD, PACT); industry: an industry average; global: a global average; proxy: a stand-in material. */
export type FactorRule = 'supplier' | 'industry' | 'global' | 'proxy'

export interface FactorValue extends DatedValue {
  rule: FactorRule
  /** Where the figure holds (EXP-4): a country, a region, "global", as its source says; none when it says nothing. */
  region?: string | null
  /** Every other TRACI 2.1 category per perUnit (R1, lib/model/impacts.ts); absent when the source gives carbon only. */
  impacts?: Partial<Record<ImpactCode, string>>
  /** A category's own source where it is not the factor's (an EPD that does not report a category keeps the catalogue's). */
  impactSources?: Partial<Record<ImpactCode, string>>
  /** The catalogue dataset (lci_datasets.dataset_id) the factor was taken from. */
  dataset?: string | null
}

/** labour and charge (a demand charge, a fee) carry no carbon by definition; every other category needs a factor. */
export type ItemCategory = 'material' | 'consumable' | 'packaging' | 'energy' | 'labour' | 'charge' | 'part' | 'made'

export interface Item {
  id: string
  name: string
  /** The company's own code for it (its spreadsheet's part number, or SAP's material number); none when its records give none. */
  code?: string | null
  category: ItemCategory
  /** Pieces in one purchase unit (a pack). Null when unknown: a question for a person. */
  perPurchase?: string | null
  /** Mass of one piece, in kg. */
  weightKg?: string | null
  weightSource?: Source
  /** kg per litre, as a record or a person states it with its source (MOD-2): how litres and kilograms of it convert. */
  densityKgPerL?: string | null
  densitySource?: Source
  material?: string | null
  /** A made item: the recipe that makes it. */
  recipeId?: string | null
  prices: DatedValue[]
  factors: FactorValue[]
  /** R6.14 item 3: a waste stream's (lib/plant/waste.ts), where its hauler's dollars sit, since a step carries its carbon only. */
  wasteCost?: string
}

/**
 * One stored quantity consumed at an operation: a recipe line (component), a driver (energy, labour, time priced as an
 * item), or the step's time at its place (R2: kind 'time', no item, itemId ''; the place's drivers say what an hour of
 * it carries).
 */
export interface Input {
  id: string
  itemId: string
  label: string
  kind: 'component' | 'driver' | 'time'
  /** Per base quantity of the recipe. Null: not known yet (not counted until it is). */
  quantity: string | null
  /** 'kg', 'kWh', 'h', 'piece', 'pack', 'm', ... ('pack' is the item's purchase unit). */
  unit: string
  source: Source
  /**
   * How the input came to be on its operation: named by the record (the default), or placed at the
   * item's first operation because the record names none (the ERP convention; counted, and asked about).
   */
  placed?: 'named' | 'first-operation'
  /**
   * R5a: a transport leg: the part it carries (an item of this recipe, by id) and how far. Its quantity is worked, never
   * typed: the part's kg per base quantity x the km / 1000, in tonne-km (t*km), as the USLCI truck datasets count it.
   */
  leg?: { carries: string; distanceKm: string }
  /** R9c: the formula, per one made, its quantity was worked from, in the product's parameters. Absent: typed or read. */
  formula?: string
}

/** R9e: one thing a step makes, with the figures it can be split by. */
export interface StepOutput { label: string; massKg?: string | null; energyMj?: string | null; valueUsd?: string | null }
/** R9e: what a step makes when it makes more than the product (its own output first), what it is split by and why. */
export interface CoProducts { basis: 'mass' | 'energy' | 'value'; reason: string; outputs: StepOutput[] }

export interface Operation {
  id: string
  seq: number
  name: string
  /** The place on the map the step is done at, by name (cost_centers.center_name); placeId is its row, read on load. */
  workCentre?: string
  placeId?: string
  /** The grouping shown in the tier view (a line or a sub-process). */
  group?: string
  dependsOn?: string[]
  /** What the operation passes on (shown, not computed). */
  outputs?: string
  remark?: string
  /** R9e: this step also makes something else. */
  coProducts?: CoProducts
  inputs: Input[]
}

/** A recipe version: what a made item consumes and how, per baseQuantity of it. */
export interface Recipe {
  id: string
  itemId: string
  version: string
  validFrom?: string | null
  validTo?: string | null
  baseQuantity: string
  /** The unit baseQuantity is in, and so the item's declared unit: what one of it is (per L, per kg, per piece). 'piece' when absent (MOD-2). */
  unit?: string
  operations: Operation[]
  /** Components the file names no operation for: shown, asked about, not counted. */
  unallocated: Input[]
  /** R2: the place on the map this version is made at (recipes.made_at), when a person or a record says. */
  madeAt?: string
}

export interface Model {
  items: Record<string, Item>
  recipes: Record<string, Recipe>
  /** R2: the map's places the steps are done at, read live with their current drivers (never part of a version). */
  places?: Record<string, Place>
  /**
   * R2, fault 17: the site's grid factor per kWh (eGRID2023 subregion), read live. Grid electricity takes it over an
   * industry or global average; a supplier's own factor still wins, and a factor already at this region is kept.
   */
  grid?: FactorValue
  /**
   * R5a: runs and units made in the year per product (by item id), from the production records (jobs): what a driver per
   * run (a setup) is spread over. Read live, never part of a version.
   */
  batches?: Record<string, { runs: string; units: string; year: number }>
}

/**
 * R2: what one unit of a place's activity carries (place_drivers): per hour of a step's time there, per one made passing
 * through, or per year standing (a base load: no product carries it). A resource is a Library item, priced and factored
 * by it; a rate is money with no impact.
 */
export interface PlaceDriver {
  id: string
  /** R5a: 'batch' is per run (one production order). */
  basis: 'hour' | 'piece' | 'year' | 'batch'
  label: string
  /** A resource: the item (its prices and factors), how much per basis, in its unit. */
  item?: Item
  quantity?: string
  unit?: string
  /** A rate: money per basis. */
  amount?: string
  currency?: string
  /** R5a: per run only, a time (a setup) in minutes: priced at the place's hourly rates. */
  minutes?: string
  source: Source
}

export interface Place {
  id: string
  name: string
  kind: 'site' | 'line' | 'stage' | 'operation' | 'task'
  parentId: string | null
  /** The places above it, nearest first (its line, its site), by name: the canvas groups a step by them. */
  path: string[]
  /** Taken off the map (kept for history and for the steps that still name it). */
  retired?: boolean
  /** The books' own centre ("General", the default for lines that name none), not a place on the plant: the map and a
   * step's place list leave it off while nothing sits at it. */
  books?: boolean
  drivers: PlaceDriver[]
}

/** A dated change applied on top of the base at evaluation; the base is never copied or edited. */
export type Change =
  | { kind: 'input.quantity'; inputId: string; quantity: string | null; note: string }
  | { kind: 'input.move'; inputId: string; operationId: string; note: string }
  | { kind: 'input.add'; operationId: string; input: Input; note: string }
  | { kind: 'input.remove'; inputId: string; note: string }
  | { kind: 'item.price'; itemId: string; price: DatedValue; note: string }
  | { kind: 'item.factor'; itemId: string; factor: FactorValue; note: string }
  /** An item's factor of one rule no longer used, and nothing in its place (an assembly counted by its parts again). */
  | { kind: 'item.factor.end'; itemId: string; rule: FactorRule; note: string }
  | { kind: 'operation.add'; recipeId: string; operation: Operation; note: string }
  /** An item brought into the product from the company's Library (the editor's "add from the Library"). */
  | { kind: 'item.add'; item: Item; note: string }
  /** An operation's name, sequence, line or work centre changed (the editor's operation drawer). */
  | { kind: 'operation.update'; operationId: string; patch: Partial<Pick<Operation, 'name' | 'seq' | 'group' | 'workCentre' | 'remark'>>; note: string }
  | { kind: 'operation.remove'; operationId: string; note: string }
  /** An item's density as stated (the Library's "State a density"): saved at once, never kept in an open draft. */
  | { kind: 'item.density'; itemId: string; densityKgPerL: string; source: Source; note: string }
  /** What one piece of an item weighs as stated (the Library's "State a weight"): saved at once, like a density. */
  | { kind: 'item.weight'; itemId: string; weightKg: string; source: Source; note: string; /** What it is made of, when a person said so as they weighed it and nothing did before. */ material?: string }
  /** R2: the place on the map a product version is made at (null: not said). Saved at once, never kept in an open draft. */
  | { kind: 'recipe.madeAt'; recipeId: string; placeId: string | null; note: string }
  /** R9c: a line's amount by a formula, with the amount it gives. Saved at once, never kept in an open draft. */
  | { kind: 'input.formula'; inputId: string; formula: string; quantity: string; note: string }
  /** R9e: what else a step makes and how it is split (null: nothing else). Saved at once, never kept in an open draft. */
  | { kind: 'operation.coProducts'; operationId: string; coProducts: CoProducts | null; note: string }

export interface InputResult {
  inputId: string
  itemId: string
  label: string
  /** rate: a place's money rate along the step's time (R2), no item and no impact. */
  kind: Input['kind'] | 'rate'
  operationId: string
  quantity: string | null
  unit: string
  cost: string | null
  kg: string | null
  /** Its other impact categories (R1), where its factor carries them; none when its carbon is counted alone. */
  impacts?: Partial<Record<ImpactCode, string>>
  /** Mass in kg of a component, when it can be known. */
  massKg: string | null
  price: DatedValue | null
  factor: FactorValue | null
  /** R8: its quantity for one of the product in its factor's own unit, unrounded, so another method's factor can be read over it. */
  factorQuantity?: string
  /** Why cost or carbon is not counted (empty when both are). */
  notCounted: string[]
  /** Questions this input raises for a person (pack, quantity, weight). */
  questions: string[]
  trace: string
  /** The trace with its figures unrounded, where the screen's is rounded at display (an export cites this one). */
  traceExact?: string
  /** A made component's own result. */
  made?: ProductResult
  /** The assembly whose one figure carries this line's carbon (lib/model/whole.ts); its own is then 0, and its cost its own. */
  inWhole?: string
  /** The one line that carries the carbon, and the weight, of an assembly counted whole. */
  whole?: true
  /** A made component: how many of its declared unit this input stands for (2 kg of a premix made per kg is 2). */
  madeQuantity?: string | null
  /** R2: a line the step's place gave it (the driver, its basis and how much per basis). */
  fromPlace?: {
    placeId: string; place: string; driverId: string; basis: PlaceDriver['basis']; per: string; unit: string
    /** R5a: a setup's time priced at this hourly rate: the setup driver and its hours per one made, unrounded. */
    setup?: { driverId: string; label: string; hoursPerOne: string }
  }
  /** R9e: the part of the burden up to this step that something else it makes carries (below zero). */
  coProduct?: { share: string; basis: CoProducts['basis'] }
  /** R6.14 item 3: a waste its place's steps make (a manifest's stream, lib/plant/waste.ts): its carbon, at $0 on the step. */
  waste?: true
  /** R4: where its quantity comes from: the recipe line's source, or, for a line a place gave, the place driver's. */
  quantitySource?: Source
  /** R4: what one piece weighs, when its pieces were turned into kg (for its factor, price or mass), and the weight's source. */
  /** A transport leg: the Library item it carries, whose weight its tonne-km rest on. */
  carries?: string
  weight?: { kgEach: string; source: Source }
  /** The arithmetic as the engine worked it, its source left out (the step panel and Inventory show it beside the source):
   *  cost "0.3 kg x $2.1/kg = $0.63", kg "0.3 kg x 4.6466 kg/kg = 1.394 kg", place what the step's place gives it along
   *  its time ("Machining, 43.4 kWh per hour x 0.2 h per one made"). */
  math?: { cost?: string; kg?: string; place?: string }
}

export interface OperationResult {
  operationId: string
  seq: number
  /** Shown by its name alone: an operation the recipe does not number (a product's share of its site's bills, whose seq
   *  only orders it last). */
  unnumbered?: true
  name: string
  group?: string
  /** R2: the place on the map, its kind and the places above it, nearest first. */
  place?: { id: string; name: string; kind: Place['kind']; path: string[] }
  /** R2: the step's time per one made, in hours, when it is stated. */
  hours?: string | null
  /**
   * R9e: this step also makes something else. `kept`: the part of everything so far the product carries, exact; `massKept`:
   * the part of the kilograms so far that stays in it, when known.
   */
  coProducts?: { kept: string; massKept: string | null }
  cost: string
  kg: string
  inputs: InputResult[]
}

export interface ProductResult {
  recipeId: string
  itemId: string
  asOf: string
  cost: string
  kg: string
  kgByRule: Record<FactorRule, string>
  /** The product's share of its site's own bills, kg CO2e per unit (the shares run): the company's own records, counted
   *  at published grid and fuel factors. Outside kgByRule, which is by the rule of an input's own factor. */
  kgFromSiteRecords?: string
  /** Every other TRACI 2.1 category, summed over the inputs whose factors carry them (R1). */
  impacts: Record<ImpactCode, string>
  /** Inputs whose carbon is counted but whose factor gives no other category: the other totals leave them out. */
  carbonOnly: string[]
  costByCategory: Record<string, string>
  /** Mass of the components, per one of the declared unit. */
  massKg: string
  /** The declared unit: what one of the product is (L, kg, piece). */
  unit: string
  /** What one of the declared unit weighs by the product's own record (a kg is 1 kg; a litre by its density; a piece by
   *  its weight), and how that is known; null when no record says. */
  ownMassKg: string | null
  ownMassFrom: string | null
  operations: OperationResult[]
  unallocated: InputResult[]
  notCounted: InputResult[]
  questions: string[]
  changesApplied: string[]
}
