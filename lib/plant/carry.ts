/**
 * R2: what the steps carry, from the workspace's products, for the shares run (lib/workspace/shares.ts CarryInput). Each
 * product's saved version is worked out as it stands (without its share of the site, which is what this decides), and
 * its steps' loads per one made are read off it (lib/plant/loads.ts). A company whose places have no drivers carries
 * nothing and gets none: its run is as before R2.
 */
import { evaluate, ModelError } from '@/lib/model/engine'
import type { Model, Place, PlaceDriver } from '@/lib/model/types'
import type { CarryInput } from '@/lib/workspace/shares'
import type { Product } from '@/lib/workspace/types'
import { rateLoads, stepLoads, stepTimes } from './loads'

const latest = (p: Product): Model => p.versions[p.versions.length - 1].model

/** The company's places as the products carry them (every model has the same places attached at load). */
export function placesOf(products: Product[]): Record<string, Place> {
  for (const p of products) {
    const m = p.versions.length ? latest(p) : null
    if (m?.places) return m.places
  }
  return {}
}

/**
 * partRowOf: a made part's item row in a product's model (by the model's own id). R5a: a made part made in its own
 * orders in the year (runs on its model) carries its own work, keyed by its row as a product is, and the products that
 * use it leave it to those orders (no work counted twice). Its share of the rest is its own run line.
 */
export function carryOf(products: Product[], rowOf: (p: Product) => number | undefined, asOf: string, partRowOf?: (p: Product, itemId: string) => number | undefined): CarryInput | undefined {
  const places = placesOf(products)
  if (!Object.values(places).some((x) => x.drivers.length)) return undefined
  const loads: CarryInput['loads'] = new Map()
  let grid: Model['grid'] | undefined
  for (const p of products) {
    const row = rowOf(p)
    if (row == null || !p.versions.length) continue
    const model = latest(p)
    grid = grid ?? model.grid
    // A made item has a recipe, by its id or by the recipe naming it (a shared made part, S6), as the engine reads it.
    const recipeOf = (itemId: string) => {
      const id = model.items[itemId]?.recipeId
      return id ? model.recipes[id] : Object.values(model.recipes).find((r) => r.itemId === itemId)
    }
    const skip = (itemId: string) => itemId !== p.itemId && !!model.batches?.[itemId] && !!recipeOf(itemId)
    const carryItem = (itemId: string, at: number, name: string) => {
      try {
        const res = evaluate(model, itemId, { asOf })
        const mine = stepLoads(model, res, skip)
        // Its rates too (money, which no bill meters): the map shows them as each place's work in the year, never shared.
        const rates = rateLoads(model, res, skip)
        const recipe = recipeOf(itemId)
        // R5a: the hours its steps spend at each place (machine hours, the key the site's rest shares cost by).
        const hours = stepTimes(model, res, skip)
        if (mine.length || rates.length || hours.length) loads.set(at, { name, unit: recipe?.unit ?? null, loads: mine, rates, hours })
      } catch (e) {
        // A product that cannot be worked out (a recipe that makes itself) carries nothing; its page says why.
        if (!(e instanceof ModelError)) throw e
      }
    }
    carryItem(p.itemId, row, p.name)
    // R5a: its made parts made in their own orders in the year, each once (a part several products use is one row).
    for (const id of Object.keys(model.batches ?? {})) {
      const part = model.items[id]
      const at = part && recipeOf(id) && id !== p.itemId ? partRowOf?.(p, id) : undefined
      if (at == null || at === row || loads.has(at)) continue
      carryItem(id, at, part.name)
    }
  }
  const standing = new Map<number, PlaceDriver[]>()
  for (const place of Object.values(places)) {
    const year = place.drivers.filter((d) => d.basis === 'year' && d.item)
    if (year.length && !place.retired) standing.set(Number(place.id), year)
  }
  return { loads, standing, ...(grid ? { grid } : {}), asOf }
}
