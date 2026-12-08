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
import { rateLoads, stepLoads } from './loads'

const latest = (p: Product): Model => p.versions[p.versions.length - 1].model

/** The company's places as the products carry them (every model has the same places attached at load). */
export function placesOf(products: Product[]): Record<string, Place> {
  for (const p of products) {
    const m = p.versions.length ? latest(p) : null
    if (m?.places) return m.places
  }
  return {}
}

export function carryOf(products: Product[], rowOf: (p: Product) => number | undefined, asOf: string): CarryInput | undefined {
  const places = placesOf(products)
  if (!Object.values(places).some((x) => x.drivers.length)) return undefined
  const loads: CarryInput['loads'] = new Map()
  let grid: Model['grid'] | undefined
  for (const p of products) {
    const row = rowOf(p)
    if (row == null || !p.versions.length) continue
    const model = latest(p)
    grid = grid ?? model.grid
    try {
      const res = evaluate(model, p.itemId, { asOf })
      const mine = stepLoads(model, res)
      // Its rates too (money, which no bill meters): the map shows them as each place's work in the year, never shared.
      const rates = rateLoads(model, res)
      const recipe = model.items[p.itemId]?.recipeId ? model.recipes[model.items[p.itemId].recipeId!] : undefined
      if (mine.length || rates.length) loads.set(row, { name: p.name, unit: recipe?.unit ?? null, loads: mine, rates })
    } catch (e) {
      // A product that cannot be worked out (a recipe that makes itself) carries nothing; its page says why.
      if (!(e instanceof ModelError)) throw e
    }
  }
  const standing = new Map<number, PlaceDriver[]>()
  for (const place of Object.values(places)) {
    const year = place.drivers.filter((d) => d.basis === 'year' && d.item)
    if (year.length && !place.retired) standing.set(Number(place.id), year)
  }
  return { loads, standing, ...(grid ? { grid } : {}), asOf }
}
