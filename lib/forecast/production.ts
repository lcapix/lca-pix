/**
 * R3 (doc 14): what the forecast reads to work from production, loaded for its routes (lib/workspace/sql.ts), typed:
 *   - each product: what one of it costs and emits by its own routing and parts (the engine as of today, without its
 *     share of the site), the resources its steps take from their places per one made (R2's drivers), its rates, the
 *     units made in the reporting year (the production records, counted in pieces its figures multiply), and its
 *     planned units by calendar year (production_plans, migrate-286);
 *   - what else was made in the reporting year that is no product here (it shares the base load too, held at that year);
 *   - the reporting year's bills at the site per carrier (what they read, cost and emit) and what the steps carried of
 *     them, as the shares run works them (workShares): the base load is the one less the other.
 * Nothing is rounded here; lib/workspace/forecast.ts works the years.
 */
import Decimal from 'decimal.js'
import type { PoolConnection } from '@/lib/db'
import { evaluate, ModelError } from '@/lib/model/engine'
import type { FactorValue, Item, Model, Source } from '@/lib/model/types'
import { placesOf, carryOf } from '@/lib/plant/carry'
import { rateLoads, stepLoads, stepTimes } from '@/lib/plant/loads'
import { machinePlan, machinesState, type MachinePlanPlace } from '@/lib/plant/machines'
import { capacities, poolsByPlace } from '@/lib/plant/pools'
import { POOL_RATE } from '@/lib/plant/edit'
import { countsAs, workShares } from '@/lib/workspace/shares'
import { WorkspaceError } from '@/lib/workspace/files'
import { productVerdict } from '@/lib/checks/verdict'
import { MONTHLY_DAYS } from '@/lib/forecast/base'
import type { Product, Workspace } from '@/lib/workspace/types'

type Conn = PoolConnection
// The books' own arithmetic (lib/exact-money.ts): forty digits, half up.
const X = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP, toExpNeg: -30, toExpPos: 30 })
const D = (x: Decimal.Value) => new X(x.toString())
async function q(conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> {
  const [r] = await conn.query(sql, params)
  return r as any[]
}

/** A year's plan for a product, as kept (production_plans' current row). */
export interface PlanRow { year: number; quantity: string; unit: string; source: Source; note: string | null; by: string | null; at: string }

/** A resource a product's steps take from a place, per one made. */
export interface ProductionLoad {
  placeId: string; place: string; driverId: string; label: string; item: Item; unit: string
  /** Per one made, unrounded. */
  perOne: string
  /** The driver as set on the map: how much per its basis. */
  basis: 'hour' | 'piece' | 'year' | 'batch'; perBasis: string | null
  /** The bills' service it is (electricity, naturalGas); null when no bill meters it. */
  service: string | null
}

export interface ProductionProduct {
  id: string; name: string
  /** The product's item row (production_plans.item_id). */
  row: number
  /** The unit its recipe makes it in. */
  unit: string
  /** Per one made, by its own routing and parts (no share of the site); null when it cannot be worked out (why). */
  own: { cost: string; kg: string } | null
  /** What its own cost counts when that is not every input (the product page's words), else null. */
  costCovers: string | null
  why: string | null
  loads: ProductionLoad[]
  /** Its rates per one made (money, no impact); placeId: the place on the map whose rate it is; fromPool: its capacity rate. */
  rates: Array<{ place: string; placeId?: string; label: string; unit: string; perOne: string; costPerOne: string | null; fromPool?: boolean }>
  /**
   * R5a: per one made, the keys the site's rest is shared by: its hours at places that run machines (routing and setups)
   * and the kWh its steps take; as the shares run weighs them (lib/workspace/shares.ts).
   */
  keyPerOne: { machine_h: string; kWh: string }
  /** Units made in the reporting year, in pieces its figures multiply; null when none are in the records. */
  made: string | null
  /** Units made in a unit its figures cannot multiply (left out, said why). */
  madeIn: string[]
  plans: PlanRow[]
  /**
   * R3 months: the units made in each month of the reporting year (12, exact; they add to made), each record spread
   * over its own days in that year; null when none are in the records.
   */
  byMonth: string[] | null
  /** How the records date them: 'dates' when any record spans two months or less, else 'days' (a year's total). */
  shape: 'dates' | 'days' | null
}

/** One carrier the reporting year's bills meter at the site, and what the steps carried of it. */
export interface ProductionCarrier {
  service: string
  unit: string | null
  /** Bills in more than one unit: their quantity cannot be added. A quantity of null with this false: the bills give none. */
  mixedUnits: boolean
  metered: { quantity: string | null; cost: string; kg: string }
  carried: { quantity: string; cost: string; kg: string }
  /** Of what the steps did not carry, the places' per-year drivers (the standing load); the rest no driver explains. */
  standing: { quantity: string; cost: string; kg: string; labels: string[] }
}

export interface ForecastProduction {
  /** The reporting year: units made and the base load are read from it. */
  year: number | null
  asOf: string
  grid?: FactorValue
  products: ProductionProduct[]
  /** Made in the reporting year but no product here: counted in the base load's sharing, held at that year. */
  others: Array<{ name: string; quantity: string; unit: string | null }>
  /** The reporting year's bills at the site, per carrier; empty when that year has none (or no production records). */
  carriers: ProductionCarrier[]
  /**
   * Plan item 2: each place's machines (an asset list) in the years after the reporting year, by their plan, against the
   * reporting year's actuals they replace; with the place's pool and practical capacity (a site's rest has neither).
   */
  machines?: Array<MachinePlanPlace & { pool: string | null; capacity: string | null; rate: string | null }>
}

const latest = (p: Product): Model => p.versions[p.versions.length - 1].model
const DAY = 86_400_000
/** A record's days in each month of the year, from its first day to its last (both kept to the year). */
function daysOf(from: string, to: string, year: number): number[] {
  const a = Math.max(Date.parse(`${from}T00:00:00Z`), Date.UTC(year, 0, 1)), b = Math.min(Date.parse(`${to < from ? from : to}T00:00:00Z`), Date.UTC(year, 11, 31))
  return Array.from({ length: 12 }, (_, i) => {
    const lo = Math.max(a, Date.UTC(year, i, 1)), hi = Math.min(b, Date.UTC(year, i + 1, 1) - DAY)
    return hi >= lo ? Math.round((hi - lo) / DAY) + 1 : 0
  })
}
const who = (col: string) => `(SELECT coalesce(nullif(btrim(a.full_name), ''), a.username) FROM account a WHERE a.id = ${col})`

/** The current plans, by product row. */
async function plansOf(conn: Conn, orgId: number): Promise<Map<number, PlanRow[]>> {
  const rows = await q(conn, `SELECT p.*, ${who('p.added_by')} AS added_name FROM production_plans p WHERE p.org_id = ? AND p.ended_at IS NULL ORDER BY p.item_id, p.plan_year`, [orgId])
  const out = new Map<number, PlanRow[]>()
  for (const r of rows) {
    const list = out.get(Number(r.item_id)) ?? out.set(Number(r.item_id), []).get(Number(r.item_id))!
    list.push({ year: Number(r.plan_year), quantity: D(r.quantity).toFixed(), unit: String(r.unit), source: { label: String(r.source), kind: r.source_kind }, note: r.note ?? null, by: r.added_name ?? null, at: new Date(r.added_at).toISOString() })
  }
  return out
}

export async function loadProduction(conn: Conn, orgId: number, ws: Workspace, rowOf: (p: Product) => number | undefined, asOf: string, partRowOf?: (p: Product, itemId: string) => number | undefined): Promise<ForecastProduction | undefined> {
  const places = placesOf(ws.products)
  // A plant with no drivers on its map carries nothing: its forecast stays from the bills.
  if (!Object.values(places).some((x) => x.drivers.length)) return undefined
  // The reporting year: the books' (bills and journal entries); a plant with neither takes its production records'
  // latest year (R3 months: Odoo's dated orders), so a year with no plan holds at what they made.
  const year = ws.period?.year ?? ((await q(conn, `SELECT max(extract(year FROM opened_on))::int AS y FROM jobs WHERE org_id = ? AND made_name IS NOT NULL AND quantity IS NOT NULL`, [orgId]))[0]?.y ?? null)
  const plans = await plansOf(conn, orgId)
  const jobs = year == null ? [] : await q(conn, `SELECT item_id, made_name, quantity, unit, to_char(opened_on, 'YYYY-MM-DD') AS opened, to_char(closed_on, 'YYYY-MM-DD') AS closed FROM jobs WHERE org_id = ? AND made_name IS NOT NULL AND quantity IS NOT NULL AND opened_on BETWEEN ?::date AND ?::date ORDER BY job_id`, [orgId, `${year}-01-01`, `${year}-12-31`])
  let grid: Model['grid'] | undefined
  const products: ProductionProduct[] = []
  const rows = new Set<number>()
  for (const p of ws.products) {
    const row = rowOf(p)
    if (row == null || !p.versions.length) continue
    rows.add(row)
    const model = latest(p)
    grid = grid ?? model.grid
    const recipe = model.items[p.itemId]?.recipeId ? model.recipes[model.items[p.itemId].recipeId!] : undefined
    const unit = recipe?.unit ?? 'piece'
    let own: ProductionProduct['own'] = null, costCovers: string | null = null, why: string | null = null, loads: ProductionLoad[] = [], rates: ProductionProduct['rates'] = []
    let keyPerOne: ProductionProduct['keyPerOne'] = { machine_h: '0', kWh: '0' }
    try {
      const res = evaluate(model, p.itemId, { asOf })
      own = { cost: res.cost, kg: res.kg }
      costCovers = productVerdict(res, model, p.name, null).covers.cost
      loads = stepLoads(model, res).map((l) => {
        const d = model.places?.[l.placeId]?.drivers.find((x) => x.id === l.driverId)
        return { placeId: l.placeId, place: model.places?.[l.placeId]?.name ?? l.placeId, driverId: l.driverId, label: l.label, item: l.item, unit: l.unit, perOne: l.perOne.toFixed(), basis: d?.basis ?? 'hour', perBasis: d?.quantity ?? null, service: l.service }
      })
      rates = rateLoads(model, res).map((r) => ({ place: model.places?.[r.placeId]?.name ?? r.placeId, placeId: r.placeId, ...(r.label.toLowerCase() === POOL_RATE.toLowerCase() ? { fromPool: true } : {}), label: r.label, unit: r.unit, perOne: r.perOne.toFixed(), costPerOne: r.costPerOne?.toFixed() ?? null }))
      keyPerOne = {
        machine_h: stepTimes(model, res).filter((t) => t.powered).reduce((a, t) => a.plus(t.perOne), new Decimal(0)).toFixed(),
        kWh: loads.filter((l) => l.service === 'electricity' && l.unit.toLowerCase() === 'kwh').reduce((a, l) => a.plus(l.perOne), new Decimal(0)).toFixed(),
      }
    } catch (e) {
      if (!(e instanceof ModelError)) throw e
      why = e.message
    }
    let made: InstanceType<typeof X> | null = null
    const madeIn = new Set<string>()
    let byMonth: Array<InstanceType<typeof X>> | null = null, short = false
    for (const j of jobs) {
      if (j.item_id == null || Number(j.item_id) !== row) continue
      if (countsAs(j.unit == null ? null : String(j.unit), unit)) {
        made = (made ?? D(0)).plus(j.quantity)
        // Spread over its own days in the year (opened to closed; one day when it is still open), as the bills' months are.
        const days = daysOf(String(j.opened), j.closed == null ? String(j.opened) : String(j.closed), year!)
        const of = days.reduce((a, d) => a + d, 0)
        byMonth = byMonth ?? days.map(() => D(0))
        days.forEach((d, i) => { if (d) byMonth![i] = byMonth![i].plus(D(j.quantity).times(d).div(of)) })
        if (of <= MONTHLY_DAYS) short = true
      } else madeIn.add(j.unit == null ? 'no unit' : String(j.unit))
    }
    products.push({ id: p.id, name: p.name, row, unit, own, costCovers, why, loads, rates, keyPerOne, made: made?.toFixed() ?? null, madeIn: [...madeIn], plans: plans.get(row) ?? [], byMonth: byMonth?.map((x) => x.toFixed()) ?? null, shape: byMonth ? (short ? 'dates' : 'days') : null })
  }
  const others = jobs.filter((j) => j.item_id == null || !rows.has(Number(j.item_id))).map((j) => ({ name: String(j.made_name), quantity: D(j.quantity).toFixed(), unit: j.unit == null ? null : String(j.unit) }))

  // The reporting year's bills and what the steps carried of them, as the shares run works them (the site's places
  // added up: a plant with sub-meters shares each meter's base load on its own when Stage 4 gives it line depth).
  const carriers = new Map<string, ProductionCarrier>()
  const carry = year == null ? undefined : carryOf(ws.products, rowOf, asOf, partRowOf)
  const worked = year == null ? null : await workShares(conn, orgId, year, carry)
  for (const pool of worked ?? []) {
    for (const m of pool.services) {
      const c = carriers.get(m.service) ?? carriers.set(m.service, {
        service: m.service, unit: m.unit, mixedUnits: false,
        metered: { quantity: '0', cost: '0', kg: '0' }, carried: { quantity: '0', cost: '0', kg: '0' }, standing: { quantity: '0', cost: '0', kg: '0', labels: [] },
      }).get(m.service)!
      // A second place's bills of the carrier in another unit cannot be added to the first's.
      const sameUnit = c.unit == null || m.unit == null || c.unit.toLowerCase() === m.unit.toLowerCase()
      c.unit = c.unit ?? m.unit
      c.mixedUnits = c.mixedUnits || m.mixedUnits || !sameUnit
      c.metered = {
        quantity: c.mixedUnits || c.metered.quantity == null || m.quantity == null ? null : D(c.metered.quantity).plus(m.quantity).toFixed(),
        cost: D(c.metered.cost).plus(m.cost).toFixed(), kg: D(c.metered.kg).plus(m.kg).toFixed(),
      }
      // Only what the steps carry of a carrier these bills meter is carried of them (lib/workspace/shares.ts).
      for (const x of pool.carried.filter((r) => r.service === m.service)) {
        c.carried = { quantity: D(c.carried.quantity).plus(x.quantity).toFixed(), cost: D(c.carried.cost).plus(x.cost ?? 0).toFixed(), kg: D(c.carried.kg).plus(x.kg ?? 0).toFixed() }
      }
      for (const x of pool.standing.filter((r) => r.service === m.service)) {
        c.standing = { quantity: D(c.standing.quantity).plus(x.quantity).toFixed(), cost: D(c.standing.cost).plus(x.cost ?? 0).toFixed(), kg: D(c.standing.kg).plus(x.kg ?? 0).toFixed(), labels: [...c.standing.labels, x.label] }
      }
    }
  }
  // Plan item 2: the machines' plan for the years after the reporting year (Pub 946's depreciation and the maintenance plan).
  const ms = year == null ? null : await machinesState(conn, orgId, ws)
  let machines: ForecastProduction['machines']
  if (ms && year != null) {
    const caps = await capacities(conn, orgId), pools = await poolsByPlace(conn, orgId)
    machines = machinePlan(ms, Array.from({ length: MACHINE_YEARS }, (_, i) => year + 1 + i)).map((p) => {
      const rate = p.placeId ? places[p.placeId]?.drivers.find((d) => d.basis === 'hour' && d.label === POOL_RATE)?.amount ?? null : null
      return { ...p, pool: p.placeId ? pools.get(p.placeId)?.amount.toFixed(2) ?? null : null, capacity: p.placeId ? caps.get(p.placeId)?.hours ?? null : null, rate }
    })
  }
  return { year, asOf, ...(grid ? { grid } : {}), products, others, carriers: [...carriers.values()], ...(machines?.length ? { machines } : {}) }
}

/** How many years after the reporting year the machines' plan is worked for (a forecast reads as many as it shows). */
const MACHINE_YEARS = 30

/**
 * A person's planned units, as one save (explicit; nothing saves on its own): each product and year a number of units,
 * or empty to take the year's plan away (it goes back to the reporting year's units made). Where the figures come from
 * and their kind (typed: a plan someone gave; simulated: made up to try) go with every row saved. A row that says what
 * the current one says is left as it is; any other ends the current row and adds the next (the history).
 */
export async function savePlans(conn: Conn, orgId: number, userId: number, ws: Workspace, body: any): Promise<number> {
  const list = Array.isArray(body?.plans) ? body.plans : null
  if (!list?.length) throw new WorkspaceError('Say the units planned: a product, a year and how many')
  const kind = String(body?.kind ?? '')
  if (kind !== 'typed' && kind !== 'simulated') throw new WorkspaceError('Say what the figures are: a plan someone gave (typed), or made up to try (simulated)')
  const source = String(body?.source ?? '').trim()
  if (!source) throw new WorkspaceError('Say where the figures come from (a sales plan, a customer forecast, a figure to try)')
  if (source.length > 255) throw new WorkspaceError('Where the figures come from is at most 255 characters')
  const note = body?.note ? String(body.note).trim().slice(0, 500) || null : null
  const production = ws.forecast.production
  let changed = 0
  for (const x of list) {
    const p = production?.products.find((y) => y.id === String(x?.product ?? ''))
    if (!p) throw new WorkspaceError(`No product ${String(x?.product ?? '')} to plan`)
    const year = Number(x?.year)
    if (!Number.isInteger(year) || year < 1990 || year > 2100) throw new WorkspaceError(`${x?.year} is not a year to plan`)
    const raw = x?.units == null ? '' : String(x.units).replace(/,/g, '').trim()
    let units: InstanceType<typeof X> | null = null
    if (raw !== '') {
      if (!/^\d+(\.\d+)?$/.test(raw)) throw new WorkspaceError(`${p.name}, ${year}: units are a number of ${p.unit} (${x.units} is not)`)
      units = D(raw)
    }
    const [current] = await q(conn, `SELECT plan_id, quantity, source, source_kind, note FROM production_plans WHERE org_id = ? AND item_id = ? AND plan_year = ? AND ended_at IS NULL`, [orgId, p.row, year])
    if (units == null) {
      if (current) { await conn.query(`UPDATE production_plans SET ended_at = now(), ended_by = ? WHERE org_id = ? AND plan_id = ?`, [userId, orgId, current.plan_id]); changed++ }
      continue
    }
    if (current && D(current.quantity).eq(units) && current.source === source && current.source_kind === kind && (current.note ?? null) === note) continue
    if (current) await conn.query(`UPDATE production_plans SET ended_at = now(), ended_by = ? WHERE org_id = ? AND plan_id = ?`, [userId, orgId, current.plan_id])
    await conn.query(`INSERT INTO production_plans (org_id, item_id, plan_year, quantity, unit, source, source_kind, note, added_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [orgId, p.row, year, units.toFixed(), p.unit.slice(0, 20), source, kind, note, userId])
    changed++
  }
  if (production) {
    const plans = await plansOf(conn, orgId)
    for (const p of production.products) p.plans = plans.get(p.row) ?? []
  }
  return changed
}
