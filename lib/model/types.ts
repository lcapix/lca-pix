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
   *  proxy: a stand-in for a missing value; answer: a person's answer to a question. */
  kind: 'record' | 'published' | 'typed' | 'proxy' | 'answer'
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
  material?: string | null
  /** A made item: the recipe that makes it. */
  recipeId?: string | null
  prices: DatedValue[]
  factors: FactorValue[]
}

/** One stored quantity consumed at an operation: a recipe line (component) or a driver (energy, labour, time). */
export interface Input {
  id: string
  itemId: string
  label: string
  kind: 'component' | 'driver'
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
}

export interface Operation {
  id: string
  seq: number
  name: string
  workCentre?: string
  /** The grouping shown in the tier view (a line or a sub-process). */
  group?: string
  dependsOn?: string[]
  /** What the operation passes on (shown, not computed). */
  outputs?: string
  remark?: string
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
  operations: Operation[]
  /** Components the file names no operation for: shown, asked about, not counted. */
  unallocated: Input[]
}

export interface Model {
  items: Record<string, Item>
  recipes: Record<string, Recipe>
}

/** A dated change applied on top of the base at evaluation; the base is never copied or edited. */
export type Change =
  | { kind: 'input.quantity'; inputId: string; quantity: string | null; note: string }
  | { kind: 'input.move'; inputId: string; operationId: string; note: string }
  | { kind: 'input.add'; operationId: string; input: Input; note: string }
  | { kind: 'input.remove'; inputId: string; note: string }
  | { kind: 'item.price'; itemId: string; price: DatedValue; note: string }
  | { kind: 'item.factor'; itemId: string; factor: FactorValue; note: string }
  | { kind: 'operation.add'; recipeId: string; operation: Operation; note: string }
  /** An item brought into the product from the company's Library (the editor's "add from the Library"). */
  | { kind: 'item.add'; item: Item; note: string }
  /** An operation's name, sequence, line or work centre changed (the editor's operation drawer). */
  | { kind: 'operation.update'; operationId: string; patch: Partial<Pick<Operation, 'name' | 'seq' | 'group' | 'workCentre' | 'remark'>>; note: string }
  | { kind: 'operation.remove'; operationId: string; note: string }

export interface InputResult {
  inputId: string
  itemId: string
  label: string
  kind: Input['kind']
  operationId: string
  quantity: string | null
  unit: string
  cost: string | null
  kg: string | null
  /** Mass in kg of a component, when it can be known. */
  massKg: string | null
  price: DatedValue | null
  factor: FactorValue | null
  /** Why cost or carbon is not counted (empty when both are). */
  notCounted: string[]
  /** Questions this input raises for a person (pack, quantity, weight). */
  questions: string[]
  trace: string
  /** A made component's own result. */
  made?: ProductResult
}

export interface OperationResult {
  operationId: string
  seq: number
  name: string
  group?: string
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
  costByCategory: Record<string, string>
  massKg: string
  operations: OperationResult[]
  unallocated: InputResult[]
  notCounted: InputResult[]
  questions: string[]
  changesApplied: string[]
}
