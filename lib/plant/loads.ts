/**
 * R2 (doc 14): what the steps carry. A product's steps at their places carry the places' resource drivers per one made
 * (the engine's place lines). Over a year, units made times the quantity per one gives what the steps carry of each
 * resource; priced and factored once on the total (as a person works it by hand: total kWh, then the price and the
 * factor), never by adding up rounded per-one figures. The bills check (lib/plant/reconcile.ts) sets the carriers among
 * them (electricity, gas) against the bills; the shares run shares only what the steps do not carry.
 */
import Decimal from 'decimal.js'
import { evaluate, isWasteItem, ModelError, stepHours } from '@/lib/model/engine'
import type { Item, Model, PlaceDriver, ProductResult } from '@/lib/model/types'
import { serviceOf } from '@/lib/intake/rules'

const D = (x: Decimal.Value) => new Decimal(x)

/** One resource a product's step takes from its place, per one of the product. */
export interface StepLoad {
  placeId: string
  driverId: string
  label: string
  item: Item
  unit: string
  /** Per one of the product, unrounded where the model gives it (time x quantity / base quantity). */
  perOne: Decimal
  /** The bills' service it is (electricity, naturalGas, ...), null when it is not one a bill meters (labour, water by hand). */
  service: string | null
}

/** The bills' service a Library item is, by its name (as the intake reads a printed name); energy charges only. */
export function serviceOfItem(item: Item): string | null {
  // R6.14 item 3: a waste stream is never a utility, whatever its name says ("waste gas cylinders").
  if (isWasteItem(item)) return null
  const s = serviceOf(item.name)
  return s && s.charge === 'energy' ? s.service_kind : null
}

/**
 * Every resource a product's steps take from their places, per one made, through its made parts too (a part's loads
 * times how many of it one product takes). Rates are money, not a resource, and are left to the product's own cost.
 */
/**
 * R5a: walking a product's made parts, a part for which `skip` says yes (one made in its own orders in the year) is left
 * to those orders: its work is counted once, by them, not again through the product.
 */
export type SkipPart = (itemId: string) => boolean

export function stepLoads(model: Model, res: ProductResult, skip?: SkipPart): StepLoad[] {
  const out: StepLoad[] = []
  // The step and its recipe, to work the quantity per one again unrounded (the result's is to 8 places).
  const stepOf = new Map<string, { base: Decimal; hours: Decimal | null | undefined }>()
  for (const r of Object.values(model.recipes)) for (const op of r.operations) stepOf.set(op.id, { base: D(r.baseQuantity), hours: stepHours(op, model.items) })
  const exact = (operationId: string, d: PlaceDriver, shown: string): Decimal => {
    const s = stepOf.get(operationId)
    const per = !s ? null : d.basis === 'hour' ? s.hours : d.basis === 'piece' ? s.base : null
    return s && per != null && d.quantity != null ? per.times(d.quantity).div(s.base) : D(shown)
  }
  const walk = (r: ProductResult, times: Decimal) => {
    for (const op of r.operations) {
      for (const i of op.inputs) {
        if (i.made && i.madeQuantity != null && !skip?.(i.itemId)) walk(i.made, times.times(i.madeQuantity))
        const from = i.fromPlace
        if (!from || i.kind !== 'driver' || i.quantity == null) continue
        const driver: PlaceDriver | undefined = model.places?.[from.placeId]?.drivers.find((d) => d.id === from.driverId)
        if (!driver?.item) continue
        out.push({ placeId: from.placeId, driverId: from.driverId, label: driver.label, item: driver.item, unit: i.unit, perOne: times.times(exact(i.operationId, driver, i.quantity)), service: serviceOfItem(driver.item) })
      }
    }
  }
  walk(res, D(1))
  return out
}

/**
 * R5a: the hours a product's steps spend at each place, per one made, through its made parts too, with the setups' time
 * (minutes per run over the year's runs). A place is powered when it draws a metered energy per hour (a machine): its
 * hours are machine hours, the key the site's rest shares cost by.
 */
export interface StepTime { placeId: string; perOne: Decimal; setup: boolean; powered: boolean }
export function stepTimes(model: Model, res: ProductResult, skip?: SkipPart): StepTime[] {
  const out: StepTime[] = []
  const stepOf = new Map<string, { base: Decimal; hours: Decimal | null | undefined; itemId: string; placeId?: string }>()
  for (const r of Object.values(model.recipes)) for (const op of r.operations) stepOf.set(op.id, { base: D(r.baseQuantity), hours: stepHours(op, model.items), itemId: r.itemId, placeId: op.placeId })
  const powered = (placeId: string) => !!model.places?.[placeId]?.drivers.some((d) => d.basis === 'hour' && d.item && serviceOfItem(d.item) != null)
  const walk = (r: ProductResult, times: Decimal) => {
    for (const op of r.operations) {
      for (const i of op.inputs) if (i.made && i.madeQuantity != null && !skip?.(i.itemId)) walk(i.made, times.times(i.madeQuantity))
      const s = stepOf.get(op.operationId)
      if (!s?.placeId) continue
      const place = model.places?.[s.placeId]
      if (s.hours != null) out.push({ placeId: s.placeId, perOne: times.times(s.hours.div(s.base)), setup: false, powered: powered(s.placeId) })
      const batch = model.batches?.[s.itemId]
      if (!place || !batch || !D(batch.units).gt(0)) continue
      for (const d of place.drivers) {
        if (d.basis !== 'batch' || d.minutes == null) continue
        out.push({ placeId: s.placeId, perOne: times.times(D(batch.runs).div(batch.units).times(d.minutes).div(60)), setup: true, powered: powered(s.placeId) })
      }
    }
  }
  walk(res, D(1))
  return out
}

/** One rate a product's step takes from its place, per one of the product: the time there (or one made) and its money. */
export interface RateLoad {
  placeId: string
  driverId: string
  label: string
  /** 'h' for a rate per hour of the step, 'pieces' for a rate per piece. */
  unit: string
  perOne: Decimal
  /** Null for a rate not in dollars (the model counts dollars). */
  costPerOne: Decimal | null
}

/**
 * Every rate a product's steps take from their places, per one made, through its made parts too. Money only, which no
 * bill meters: shown at the place as what its work costs in the year (its activity cost), never set against the bills
 * and never shared. Worked unrounded from the step's time, as stepLoads works the resources.
 */
export function rateLoads(model: Model, res: ProductResult, skip?: SkipPart): RateLoad[] {
  const out: RateLoad[] = []
  const stepOf = new Map<string, { base: Decimal; hours: Decimal | null | undefined }>()
  for (const r of Object.values(model.recipes)) for (const op of r.operations) stepOf.set(op.id, { base: D(r.baseQuantity), hours: stepHours(op, model.items) })
  const walk = (r: ProductResult, times: Decimal) => {
    for (const op of r.operations) {
      for (const i of op.inputs) {
        if (i.made && i.madeQuantity != null && !skip?.(i.itemId)) walk(i.made, times.times(i.madeQuantity))
        const from = i.fromPlace
        if (!from || i.kind !== 'rate') continue
        const driver: PlaceDriver | undefined = model.places?.[from.placeId]?.drivers.find((d) => d.id === from.driverId)
        if (!driver || driver.amount == null) continue
        const s = stepOf.get(i.operationId)
        // R5a: a setup's hours at this rate are its own (runs x minutes), not the step's time.
        const per = !s || from.setup ? null : driver.basis === 'hour' ? s.hours : driver.basis === 'piece' ? s.base : null
        const each = from.setup ? D(from.setup.hoursPerOne) : s && per != null ? per.div(s.base) : i.quantity != null ? D(i.quantity) : null
        if (each == null) continue
        const perOne = times.times(each)
        out.push({ placeId: from.placeId, driverId: from.driverId, label: driver.label, unit: driver.basis === 'hour' ? 'h' : driver.basis === 'batch' ? 'runs' : 'pieces', perOne, costPerOne: (driver.currency ?? 'USD') === 'USD' ? perOne.times(driver.amount) : null })
      }
    }
  }
  walk(res, D(1))
  return out
}

/** What a place's rates come to in a year: units made times the time (or pieces) per one, times the rate. */
export interface RateCarried {
  placeId: string
  label: string
  unit: string
  quantity: Decimal
  cost: Decimal | null
  by: Array<{ product: string; units: Decimal; perOne: Decimal }>
}
export function ratesCarriedOf(products: Array<{ name: string; rates: RateLoad[]; units: Decimal | null }>): RateCarried[] {
  const rows = new Map<string, RateCarried>()
  for (const p of products) {
    if (p.units == null || p.units.lte(0)) continue
    for (const l of p.rates) {
      const key = `${l.placeId}|${l.driverId}|${l.unit}`
      const row = rows.get(key) ?? rows.set(key, { placeId: l.placeId, label: l.label, unit: l.unit, quantity: D(0), cost: D(0), by: [] }).get(key)!
      row.quantity = row.quantity.plus(p.units.times(l.perOne))
      row.cost = row.cost == null || l.costPerOne == null ? null : row.cost.plus(p.units.times(l.costPerOne))
      row.by.push({ product: p.name, units: p.units, perOne: l.perOne })
    }
  }
  return [...rows.values()]
}

/** A quantity of a Library item priced and factored as the engine does any input (the site's grid for electricity). */
export interface Figures { cost: Decimal | null; kg: Decimal | null; notCounted: string[] }
export function figuresOf(item: Item, quantity: Decimal, unit: string, grid: Model['grid'] | undefined, asOf: string): Figures {
  const model: Model = {
    items: { [item.id]: item, 'carried-by-steps': { id: 'carried-by-steps', name: 'carried by the steps', category: 'made', recipeId: 'carried-r', prices: [], factors: [] } },
    recipes: {
      'carried-r': {
        id: 'carried-r', itemId: 'carried-by-steps', version: '1', baseQuantity: '1', unallocated: [],
        operations: [{ id: 'carried-op', seq: 1, name: 'carried', inputs: [{ id: 'carried-in', itemId: item.id, label: item.name, kind: 'driver', quantity: quantity.toFixed(), unit, source: { label: 'the steps', kind: 'typed' } }] }],
      },
    },
    ...(grid ? { grid } : {}),
  }
  try {
    const r = evaluate(model, 'carried-by-steps', { asOf })
    const i = r.operations[0]?.inputs[0]
    return { cost: i?.cost == null ? null : D(i.cost), kg: i?.kg == null ? null : D(i.kg), notCounted: i?.notCounted ?? [] }
  } catch (e) {
    if (e instanceof ModelError) return { cost: null, kg: null, notCounted: [e.message] }
    throw e
  }
}

/** What the steps carry in a year at one place, of one resource: units made times the quantity per one, then figured. */
export interface Carried {
  placeId: string
  label: string
  item: Item
  unit: string
  service: string | null
  quantity: Decimal
  cost: Decimal | null
  kg: Decimal | null
  notCounted: string[]
  /** The products that carry it, with the units made and the quantity per one. */
  by: Array<{ product: string; units: Decimal; perOne: Decimal }>
}

/**
 * Sum the products' loads over the units each made in the year: one row per place and resource (and unit), each figured
 * once. made: units made per product name in the year, in a unit that counts its pieces (else left out, with why).
 */
export function carriedOf(products: Array<{ name: string; loads: StepLoad[]; units: Decimal | null }>, grid: Model['grid'] | undefined, asOf: string): Carried[] {
  const rows = new Map<string, Omit<Carried, 'cost' | 'kg' | 'notCounted'>>()
  for (const p of products) {
    if (p.units == null || p.units.lte(0)) continue
    for (const l of p.loads) {
      const key = `${l.placeId}|${l.driverId}|${l.unit.toLowerCase()}`
      const row = rows.get(key) ?? rows.set(key, { placeId: l.placeId, label: l.label, item: l.item, unit: l.unit, service: l.service, quantity: D(0), by: [] }).get(key)!
      row.quantity = row.quantity.plus(p.units.times(l.perOne))
      row.by.push({ product: p.name, units: p.units, perOne: l.perOne })
    }
  }
  return [...rows.values()].map((r) => ({ ...r, ...figuresOf(r.item, r.quantity, r.unit, grid, asOf) }))
}

/** A place's standing load over a year: its per-year resource drivers, figured as the steps' are. */
export function standingOf(placeId: string, drivers: PlaceDriver[], grid: Model['grid'] | undefined, asOf: string): Carried[] {
  return drivers
    .filter((d) => d.basis === 'year' && d.item && d.quantity != null && d.unit)
    .map((d) => ({ placeId, label: d.label, item: d.item!, unit: d.unit!, service: serviceOfItem(d.item!), quantity: D(d.quantity!), by: [], ...figuresOf(d.item!, D(d.quantity!), d.unit!, grid, asOf) }))
}
