/**
 * R2 (doc 14, faults 16 and 18): the plant map as the plant's own model. Every place on cost_centers with its current
 * drivers, the steps of the products done there and the products made there, and what those steps carry in the year
 * (every resource, not only electricity, each figured once on its total); the bills check per place whose bills meter
 * it (metered, carried by the steps, the standing load, the gap), and the products the map does not place yet.
 */
import Decimal from 'decimal.js'
import { capacities, capacityFigure, poolsByPlace, type CapacityFigure } from './pools'
import { machinesState, type MachinesState, type PlaceMachines } from './machines'
import { POOL_RATE } from './edit'
import type { RestKey } from '@/lib/workspace/shares'
import type { PoolConnection } from '@/lib/db'
import type { Model, Place } from '@/lib/model/types'
import { stepTimeInput } from '@/lib/model/engine'
import { WORD_OF } from '@/lib/agent/drawing'
import type { Meta } from '@/lib/workspace/sql'
import { workShares, type Metered, overheadOf } from '@/lib/workspace/shares'
import type { Workspace } from '@/lib/workspace/types'
import { wholeOf, type ProductWhole } from '@/lib/workspace/products'
import { carryOf, placesOf } from './carry'
import { placeRows, pathOf } from './places'
import { siteGridFactor } from './grid'
import type { Carried } from './loads'

type Conn = PoolConnection
const D = (x: Decimal.Value) => new Decimal(x)
const money = (d: Decimal | null) => (d == null ? null : d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2))
const kgs = (d: Decimal | null) => (d == null ? null : d.toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toFixed(3))
const qty = (d: Decimal | null) => (d == null ? null : d.toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toFixed())

export interface MapDriver {
  id: string; basis: 'hour' | 'piece' | 'year' | 'batch'; label: string
  item: { id: string; name: string } | null; quantity: string | null; unit: string | null
  amount: string | null; currency: string | null
  /** R5a: a time per run (a setup), in minutes. */
  minutes?: string | null
  source: { label: string; kind: string; url?: string; year?: number }
}
export interface MapFigure {
  label: string; item: string; unit: string; quantity: string; cost: string | null; kg: string | null; standing: boolean; notCounted: string[]; by: Array<{ product: string; units: string; perOne: string }>
  /** A rate (money along the step's time, or per piece): the place's work in the year, which no bill meters. */
  rate?: boolean
}
export interface MapPlace {
  id: string; name: string; kind: string; parentId: string | null; depth: number; path: string[]; retired: boolean
  drivers: MapDriver[]
  /** The steps of products' current versions done here: product, step number and name, time per one made. */
  steps: Array<{ product: string; productId: string; operationId: string; seq: number; name: string; time: string | null; timeUnit: string | null }>
  made: Array<{ product: string; productId: string }>
  /** What the steps here carry in the year, and the standing load, each resource figured once on its total. */
  figures: MapFigure[]
  /** R5a: its pool of spend, practical capacity, rate, and the capacity its steps use and leave unused (never charged). */
  capacity?: CapacityFigure
  /** Plan item 2: the machines inside it (an asset list's lines), the year's actuals placed here, their plan and power. */
  machines?: PlaceMachines
}
export interface BillRow {
  service: string; word: string; unit: string | null; mixedUnits: boolean
  metered: { quantity: string | null; cost: string; kg: string }
  carried: { quantity: string | null; cost: string; kg: string }
  standing: { quantity: string | null; cost: string; kg: string }
  gap: { quantity: string | null; cost: string; kg: string }
  notes: string[]
}
export interface BillCheck {
  placeId: string; place: string; year: number; rows: BillRow[]; carriedCost: string; carriedKg: string; sharedCost: string; sharedKg: string; notes: string[]
  /** R5a: spend placed at the site's rest that joins the shared cost, and the keys the rest is shared by (chosen or the default). */
  spendCost?: string
  keys?: { cost: { kind: RestKey; total: string | null; unit: string | null }; carbon: { kind: RestKey; total: string | null; unit: string | null } }
  want?: { cost: RestKey; carbon: RestKey }
}
export type { ProductWhole } from '@/lib/workspace/products'

export interface PlantModel {
  site: { name: string; region: string | null; grid: { region: string; kgPerKwh: string; source: string } | null }
  year: number | null
  places: MapPlace[]
  library: Array<{ id: string; name: string; category: string; unit: string | null }>
  /** Every product: the places its steps are done at (in step order), where it is made, and its share of the bills. */
  products: Array<{ product: string; productId: string; places: string[]; madeAt: string | null; share: { cost: string; kg: string; overhead?: string } | null
    /** F6: the product's own figure, as Products and Home give it: per one made, and times the units made in the year. */
    whole?: ProductWhole | null }>
  /** Products the map does not place: no place said for where they are made, and no step at a place. */
  unplaced: Array<{ product: string; productId: string; units: string | null; unit: string | null; why: string }>
  bills: BillCheck[]
  /** Plan item 2: the asset lists' machines not inside a place (the site's rest, not placed yet), the tie and the repairs. */
  machines?: { files: MachinesState['files']; tie: MachinesState['tie']; repairs: MachinesState['repairs']; others: PlaceMachines[] } | null
}

/** Quantities of one carrier in a unit, or null when they cannot be added up in the bills' unit. */
function inUnit(rows: Carried[], unit: string | null): { quantity: Decimal | null; notes: string[] } {
  const notes: string[] = []
  let total: Decimal | null = D(0)
  for (const r of rows) {
    if (unit && r.unit.toLowerCase() === unit.toLowerCase()) total = total!.plus(r.quantity)
    else { total = null; notes.push(`${r.label} is in ${r.unit} and the bills read ${unit ?? 'no unit'}, so its quantity is not set against them (its dollars and kg are)`) }
    if (total == null) break
  }
  return { quantity: total, notes }
}

export async function plantModel(conn: Conn, orgId: number, ws: Workspace, meta: Meta): Promise<PlantModel> {
  // Every place with its drivers as loaded, so a driver set before any product is built still shows.
  const places = ws.places ?? placesOf(ws.products)
  const rows = await placeRows(conn, orgId)
  const byId = new Map(rows.map((r) => [r.id, r]))
  // The map draws every place even when no product is built (placesOf reads them off the products).
  const known: Record<string, Place> = Object.keys(places).length ? places : Object.fromEntries(rows.map((r) => [String(r.id), { id: String(r.id), name: r.name, kind: r.kind, parentId: r.parentId == null ? null : String(r.parentId), path: pathOf(byId, r.id), ...(r.active ? {} : { retired: true }), drivers: [] }]))
  const siteRow = rows.find((r) => r.kind === 'site')
  const siteName = ws.facility?.name ?? siteRow?.name ?? 'the site'
  const grid = siteGridFactor(ws.facility?.region)
  const year = ws.period?.year ?? null

  const out = new Map<string, MapPlace>()
  for (const r of rows) {
    const p = known[String(r.id)]
    out.set(String(r.id), {
      id: String(r.id), name: r.kind === 'site' ? siteName : r.name, kind: r.kind, parentId: r.parentId == null ? null : String(r.parentId),
      depth: pathOf(byId, r.id).length, path: pathOf(byId, r.id).map((n, i, a) => (i === a.length - 1 && byId.get(r.parentId!)?.kind === 'site' ? siteName : n)), retired: !r.active,
      drivers: (p?.drivers ?? []).map((d) => ({
        id: d.id, basis: d.basis, label: d.label, item: d.item ? { id: d.item.id, name: d.item.name } : null, quantity: d.quantity ?? null, unit: d.unit ?? null,
        amount: d.amount ?? null, currency: d.currency ?? null, ...(d.minutes != null ? { minutes: d.minutes } : {}), source: d.source,
      })),
      steps: [], made: [], figures: [],
    })
  }
  // Steps and products made, from each product's current version.
  const unplaced: PlantModel['unplaced'] = []
  const products: PlantModel['products'] = []
  const madeUnits = new Map<string, { units: Decimal; unit: string | null; units2: Set<string> }>()
  for (const m of ws.site.made ?? []) {
    const k = m.name.toLowerCase()
    const was = madeUnits.get(k) ?? { units: D(0), unit: m.unit, units2: new Set<string>() }
    was.units = was.units.plus(m.quantity)
    was.units2.add(m.unit ?? '')
    madeUnits.set(k, was)
  }
  for (const p of ws.products) {
    const model: Model = p.versions[p.versions.length - 1].model
    const recipe = model.items[p.itemId]?.recipeId ? model.recipes[model.items[p.itemId].recipeId!] : undefined
    let placed = false
    const at: string[] = []
    for (const r of Object.values(model.recipes)) {
      for (const op of r.operations) {
        if (!op.placeId || !out.has(op.placeId)) continue
        placed = true
        if (!at.includes(op.placeId)) at.push(op.placeId)
        const t = stepTimeInput(op, model.items)
        out.get(op.placeId)!.steps.push({ product: p.name, productId: p.id, operationId: op.id, seq: op.seq, name: op.name, time: t?.quantity == null ? null : D(t.quantity).div(r.baseQuantity).toFixed(), timeUnit: t?.unit ?? null })
      }
    }
    if (recipe?.madeAt && out.has(recipe.madeAt)) { placed = true; out.get(recipe.madeAt)!.made.push({ product: p.name, productId: p.id }) }
    const mine = (ws.site.shares ?? []).flatMap((run) => run.lines.map((l) => ({ ...l, overhead: overheadOf(run, l.cost) }))).filter((l) => l.name != null && l.name.trim().toLowerCase() === p.name.trim().toLowerCase())
    products.push({
      product: p.name, productId: p.id, places: at, madeAt: recipe?.madeAt && out.has(recipe.madeAt) ? recipe.madeAt : null,
      whole: wholeOf(ws, p),
      share: mine.length ? { cost: mine.reduce((a, l) => a.plus(l.cost), D(0)).toFixed(2), kg: mine.reduce((a, l) => a.plus(l.kg), D(0)).toFixed(3), overhead: mine.reduce((a, l) => a.plus(l.overhead), D(0)).toFixed(2) } : null,
    })
    if (!placed) {
      const m = madeUnits.get(p.name.toLowerCase())
      const mixed = m && m.units2.size > 1
      unplaced.push({
        product: p.name, productId: p.id, units: m ? m.units.toFixed() : null, unit: m && !mixed ? m.unit : null,
        why: !m ? `nothing made of it is in the records for ${year ?? 'the year'}` : mixed ? 'the records count what was made in units that differ' : m.unit == null ? 'the records give no unit for what was made' : `the records give ${m.units.toNumber().toLocaleString('en-US')} ${m.unit} made in ${year}`,
      })
    }
  }

  // What the steps carry and the bills check, for the workspace's year.
  const bills: BillCheck[] = []
  const usedAt = new Map<string, Decimal>()
  if (year != null) {
    const carry = carryOf(ws.products, (x) => meta.products.get(x.id)?.itemId, new Date().toISOString().slice(0, 10), (x, id) => meta.products.get(x.id)?.items.get(id)?.itemId)
    const worked = await workShares(conn, orgId, year, carry)
    for (const w of worked ?? []) {
      // R5a: the hours each place's steps (and setups) use, from its hourly rates (each rate carries the same hours).
      for (const r of w.rates ?? []) if (r.unit === 'h' && !usedAt.has(r.placeId)) usedAt.set(r.placeId, r.quantity)
      for (const c of [...w.carried.map((x) => ({ x, standing: false })), ...w.standing.map((x) => ({ x, standing: true }))]) {
        const place = out.get(c.x.placeId)
        if (!place) continue
        place.figures.push({
          label: c.x.label, item: c.x.item.name, unit: c.x.unit, quantity: qty(c.x.quantity)!, cost: money(c.x.cost), kg: kgs(c.x.kg), standing: c.standing, notCounted: c.x.notCounted,
          by: c.x.by.map((b) => ({ product: b.product, units: b.units.toFixed(), perOne: qty(b.perOne)! })),
        })
      }
      // The rates: each place's work in the year (its activity cost), with no impact and outside the bills check.
      for (const r of w.rates ?? []) {
        const place = out.get(r.placeId)
        if (!place) continue
        place.figures.push({
          label: r.label, item: 'a rate', unit: r.unit, quantity: qty(r.quantity)!, cost: money(r.cost), kg: '0.000', standing: false, rate: true,
          notCounted: r.cost == null ? ['a rate not in dollars: this model counts dollars'] : [],
          by: r.by.map((b) => ({ product: b.product, units: b.units.toFixed(), perOne: qty(b.perOne)! })),
        })
      }
      const services = new Map<string, Metered>(w.services.map((m) => [m.service, m]))
      for (const c of [...w.carried, ...w.standing]) if (c.service && !services.has(c.service)) services.set(c.service, { service: c.service, unit: null, quantity: null, mixedUnits: false, cost: D(0), kg: D(0) })
      const rowsOut: BillRow[] = []
      for (const m of services.values()) {
        const steps = w.carried.filter((c) => c.service === m.service)
        const stand = w.standing.filter((c) => c.service === m.service)
        if (!steps.length && !stand.length && m.quantity == null && m.cost.isZero()) continue
        const sq = inUnit(steps, m.unit), tq = inUnit(stand, m.unit)
        const sum = (xs: Carried[], k: 'cost' | 'kg') => xs.reduce((a, x) => a.plus(x[k] ?? 0), D(0))
        const notes = [...sq.notes, ...tq.notes]
        for (const x of [...steps, ...stand]) for (const n of x.notCounted) notes.push(`${x.label}: ${n}`)
        if (m.mixedUnits) notes.push('the bills read this in units that differ, so their quantity is not added up')
        if (m.quantity == null && !m.mixedUnits && m.cost.isZero()) notes.push(`no bill for ${WORD_OF[m.service] ?? m.service} sits at this place in ${year}: what the steps carry of it is not part of these bills`)
        const metered = { quantity: m.quantity, cost: m.cost.toDecimalPlaces(2, Decimal.ROUND_HALF_UP), kg: m.kg.toDecimalPlaces(3, Decimal.ROUND_HALF_UP) }
        const carried = { quantity: sq.quantity, cost: sum(steps, 'cost').toDecimalPlaces(2, Decimal.ROUND_HALF_UP), kg: sum(steps, 'kg').toDecimalPlaces(3, Decimal.ROUND_HALF_UP) }
        const standing = { quantity: tq.quantity, cost: sum(stand, 'cost').toDecimalPlaces(2, Decimal.ROUND_HALF_UP), kg: sum(stand, 'kg').toDecimalPlaces(3, Decimal.ROUND_HALF_UP) }
        const gapQ = metered.quantity != null && carried.quantity != null && standing.quantity != null && !m.mixedUnits ? metered.quantity.minus(carried.quantity).minus(standing.quantity) : null
        rowsOut.push({
          service: m.service, word: WORD_OF[m.service] ?? m.service, unit: m.unit, mixedUnits: m.mixedUnits,
          metered: { quantity: qty(metered.quantity), cost: metered.cost.toFixed(2), kg: metered.kg.toFixed(3) },
          carried: { quantity: qty(carried.quantity), cost: carried.cost.toFixed(2), kg: carried.kg.toFixed(3) },
          standing: { quantity: qty(standing.quantity), cost: standing.cost.toFixed(2), kg: standing.kg.toFixed(3) },
          gap: { quantity: qty(gapQ), cost: metered.cost.minus(carried.cost).minus(standing.cost).toFixed(2), kg: metered.kg.minus(carried.kg).minus(standing.kg).toFixed(3) },
          notes,
        })
      }
      if (!rowsOut.length && !w.notes.length) continue
      const shared = w.lines.reduce((a, l) => ({ cost: a.cost.plus(l.cost), kg: a.kg.plus(l.kg) }), { cost: D(0), kg: D(0) })
      bills.push({ placeId: String(w.place), place: out.get(String(w.place))?.name ?? w.placeName, year, rows: rowsOut, carriedCost: w.carriedCost.toFixed(2), carriedKg: w.carriedKg.toFixed(3), sharedCost: shared.cost.toFixed(2), sharedKg: shared.kg.toFixed(3), notes: w.notes , ...(w.spendCost.gt(0) ? { spendCost: w.spendCost.toFixed(2) } : {}), keys: w.keys, want: w.want })
    }
  }

  // R5a: each place's pool and capacity (activity-based costing): its rate, and what its steps use and leave unused.
  const pools = await poolsByPlace(conn, orgId)
  const caps = await capacities(conn, orgId)
  for (const place of out.values()) {
    const pool = pools.get(place.id), cap = caps.get(place.id)
    if (!pool && !cap) continue
    const fromPool = place.drivers.find((d) => d.basis === 'hour' && d.label === POOL_RATE)
    const typed = !fromPool && place.drivers.some((d) => d.basis === 'hour' && d.amount != null)
    place.capacity = capacityFigure(pool ?? { amount: D(0), lines: 0, files: [], simulated: false }, cap, usedAt.get(place.id) ?? null, fromPool?.amount ?? null, typed)
  }
  // Plan item 2: each place's machines (the asset list's lines placed there, or named there by its Location).
  const machines = await machinesState(conn, orgId, ws)
  for (const pm of machines?.places ?? []) if (pm.placeId && out.has(pm.placeId)) out.get(pm.placeId)!.machines = pm

  return {
    site: { name: siteName, region: ws.facility?.region ?? null, grid: grid ? { region: grid.region!, kgPerKwh: grid.value, source: grid.source.label } : null },
    year,
    // The books' own centre ("General") is no place a person made: off the map while nothing sits at it, so a new
    // company's map starts empty (found at the R2 gate). Drivers, steps, what is made, a place under it or bills bring it back.
    places: [...out.values()].filter((p) => !(byId.get(Number(p.id))?.books && !p.drivers.length && !p.steps.length && !p.made.length
      && !rows.some((r) => r.active && r.parentId === Number(p.id)) && !bills.some((b) => b.placeId === p.id))),
    products,
    library: Object.values(ws.library).map((i) => ({ id: i.id, name: i.name, category: i.category, unit: i.prices[0]?.perUnit ?? i.factors[0]?.perUnit ?? null })).sort((a, b) => a.name.localeCompare(b.name)),
    unplaced,
    bills,
    ...(machines ? { machines: { files: machines.files, tie: machines.tie, repairs: machines.repairs, others: machines.places.filter((p) => !p.placeId || !out.has(p.placeId)) } } : {}),
  }
}
