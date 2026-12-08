/**
 * LNK-1 (S10, S12, S13): a site's energy reaches what was made there.
 *
 * For a year, each place's bills (their cost to the cent, the year's days of each; their kg CO2e as V2's emission run
 * counts them, scope 1 and scope 2 location-based: each line's exact quantity in the year x its factor, added exact and
 * rounded once to the gram, never a sum of figures already rounded) are shared to the products made there by one rule for cost and
 * carbon: the "made" key, units made, read from the jobs (S11). What cannot be shared is a named remainder, never a
 * silent gap. The run's results are rows (allocation_run_lines), and they tie: the products' shares plus the remainder
 * are the place's bills, to the cent and the gram.
 *
 * Rules for the made key:
 *   - nothing made at the place in the year: all of it is the remainder, and it says so;
 *   - one product made there: its share is the whole place (its unit may be missing or a code: the share stands, and
 *     only its per-unit figure waits on the unit);
 *   - several products in one unit: by units made;
 *   - several products in units that differ (or with one missing): units that differ cannot be added, so all of it is
 *     the remainder, saying why, until a key such as hours shares it.
 * The split is pure (splitByKey, apportion), so a key of hours shares a work centre the same way (the Odoo check).
 *
 * Bills sit at the site's own place unless a line or its meter is on a line place; line depth on screen waits for a
 * plant with sub-meters (Stage 4 trim 3), but the rows carry the place already.
 *
 * R2 (doc 14): the steps carry their part first. A product's steps at places with drivers carry kWh or MMBtu per one
 * made (lib/plant/loads.ts); units made in the year times that is what the steps carry of the bills of the carrier the
 * bills meter, priced and factored once. The run shares only the rest by units made (carried_cost, carried_kg on the
 * run), so every product's routing cost plus its share plus the remainder add up to the bills. A place with no drivers
 * carries nothing and the run is as before. Steps that carry more than the bills hold share nothing: the over-carry is
 * the remainder, named, for a person to check the drivers.
 */
import Decimal from 'decimal.js'
import type { PoolConnection } from '@/lib/db'
import { activityLines, inRange } from '@/lib/activity/bills'
import { shareIn } from '@/lib/activity/split'
import { factors, inFactorUnit } from '@/lib/carbon/emissions'
import { money } from '@/lib/exact-money'
import { isPiece } from '@/lib/model/engine'
import type { FactorValue, PlaceDriver } from '@/lib/model/types'
import { carriedOf, ratesCarriedOf, standingOf, type Carried, type RateCarried, type RateLoad, type StepLoad } from '@/lib/plant/loads'

type Conn = PoolConnection
const D = (x: Decimal.Value) => new Decimal(x)

async function q(conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> {
  const [r] = await conn.query(sql, params)
  return r as any[]
}

/**
 * Parts of a whole at a number of decimal places, in proportion to the weights, adding up to the whole exactly (largest
 * remainder: each part rounded down, the units left over to the parts with the largest fractions, first part first on
 * a tie). The whole is taken at those places first.
 */
export function apportion(whole: Decimal, weights: Decimal[], places: number): Decimal[] {
  const total = weights.reduce((a, w) => a.plus(w), D(0))
  const unit = D(10).pow(-places)
  const w0 = whole.toDecimalPlaces(places, Decimal.ROUND_HALF_UP)
  if (total.lte(0) || !weights.length) return weights.map(() => D(0))
  const sign = w0.isNegative() ? -1 : 1
  const abs = w0.abs()
  const exact = weights.map((w) => abs.times(w).div(total))
  const parts = exact.map((x) => x.toDecimalPlaces(places, Decimal.ROUND_DOWN))
  let left = abs.minus(parts.reduce((a, p) => a.plus(p), D(0))).div(unit).round().toNumber()
  const order = exact.map((x, i) => ({ i, frac: x.minus(parts[i]) })).sort((a, b) => b.frac.cmp(a.frac) || a.i - b.i)
  for (let k = 0; left > 0 && order.length; k = (k + 1) % order.length, left--) parts[order[k].i] = parts[order[k].i].plus(unit)
  return parts.map((p) => p.times(sign))
}

export interface SplitLine {
  /** The product it reached; null for the remainder. */
  name: string | null
  itemId: number | null
  /** Why what is left was not shared; null on a product's line. */
  reason: string | null
  keyQuantity: string | null
  keyUnit: string | null
  cost: Decimal
  kg: Decimal
}

/**
 * A whole (cost, kg) shared by a key: each part by its key quantity, and what the key does not explain (rest) as the
 * named remainder. The lines add up to the whole, to the cent and the gram.
 */
export function splitByKey(whole: { cost: Decimal; kg: Decimal }, parts: Array<{ name: string; itemId: number | null; quantity: Decimal; unit: string | null }>, rest: { quantity: Decimal; reason: string; unit?: string | null; keyed?: boolean }): SplitLine[] {
  const weights = [...parts.map((p) => p.quantity), rest.quantity]
  const all = weights.reduce((a, w) => a.plus(w), D(0))
  const cost = all.gt(0) ? apportion(whole.cost, weights, 2) : [...parts.map(() => D(0)), whole.cost.toDecimalPlaces(2, Decimal.ROUND_HALF_UP)]
  const kg = all.gt(0) ? apportion(whole.kg, weights, 3) : [...parts.map(() => D(0)), whole.kg.toDecimalPlaces(3, Decimal.ROUND_HALF_UP)]
  return [
    ...parts.map((p, i) => ({ name: p.name, itemId: p.itemId, reason: null, keyQuantity: p.quantity.toFixed(), keyUnit: p.unit, cost: cost[i], kg: kg[i] })),
    // The remainder's key quantity only when it is one (hours the routings do not explain); else none.
    { name: null, itemId: null, reason: rest.reason, keyQuantity: rest.keyed ? rest.quantity.toFixed() : null, keyUnit: rest.keyed ? rest.unit ?? null : null, cost: cost[parts.length], kg: kg[parts.length] },
  ]
}

export interface Made { name: string; itemId: number | null; quantity: Decimal; unit: string | null }

/** One place's bills shared by units made there in a year (the made key's rules, above). */
export function splitMade(place: string, year: number, bills: { cost: Decimal; kg: Decimal }, made: Made[]): SplitLine[] {
  const by = new Map<string, Made & { units: Set<string> }>()
  for (const m of made) {
    const k = m.name.toLowerCase()
    const was = by.get(k) ?? { ...m, quantity: D(0), units: new Set<string>() }
    was.quantity = was.quantity.plus(m.quantity)
    was.units.add(m.unit ?? '')
    was.itemId = was.itemId ?? m.itemId
    by.set(k, was)
  }
  const products = [...by.values()]
  if (!products.length) return splitByKey(bills, [], { quantity: D(1), reason: `nothing made at ${place} in ${year} is in the records, so its bills reach no product` })
  if (products.length === 1) {
    const p = products[0]
    const unit = p.units.size === 1 ? [...p.units][0] || null : null
    return splitByKey(bills, [{ name: p.name, itemId: p.itemId, quantity: p.quantity.gt(0) ? p.quantity : D(1), unit }], { quantity: D(0), reason: `nothing left: ${p.name} is the one product made at ${place} in ${year}, so it takes the whole of its bills` })
  }
  const units = new Set(products.flatMap((p) => [...p.units]))
  if (units.size === 1 && !units.has('')) {
    const unit = [...units][0]
    return splitByKey(bills, products.map((p) => ({ name: p.name, itemId: p.itemId, quantity: p.quantity, unit })), { quantity: D(0), reason: `nothing left: every product made at ${place} in ${year} is counted in ${unit}, so its bills are shared by units made` })
  }
  const said = [...units].map((u) => u || 'no unit').join(', ')
  return splitByKey(bills, [], { quantity: D(1), reason: `what was made at ${place} in ${year} is counted in units that differ (${said}), and units that differ cannot be added: its bills are not shared until a key such as hours shares them` })
}

/** The place a bill line sits at: its line's or its meter's place when that is a line (or deeper), else the site's. */
async function placesOf(conn: Conn, orgId: number) {
  // A site place goes by its site's name as it is now (the place took it when the site was made).
  const rows = await q(conn, `SELECT c.cost_center_id, c.facility_id, CASE WHEN c.place_kind = 'site' THEN f.facility_name ELSE c.center_name END AS center_name, c.place_kind, c.parent_id
                                FROM cost_centers c JOIN facilities f ON f.facility_id = c.facility_id AND f.org_id = c.org_id WHERE c.org_id = ?`, [orgId])
  const site = new Map<number, { id: number; name: string }>()
  const kind = new Map<number, { facility: number; name: string; kind: string; parent: number | null }>()
  for (const r of rows) {
    kind.set(Number(r.cost_center_id), { facility: Number(r.facility_id), name: String(r.center_name), kind: String(r.place_kind), parent: r.parent_id == null ? null : Number(r.parent_id) })
    if (r.place_kind === 'site') site.set(Number(r.facility_id), { id: Number(r.cost_center_id), name: String(r.center_name) })
  }
  return { site, kind }
}

export interface SharesRun {
  runId: number; year: number; facility: number; place: number; placeName: string; billsCost: string; billsKg: string
  /** R2: what the steps carry of the bills (the run shares only the rest); null on a run before R2 (it shared them all). */
  carriedCost: string | null; carriedKg: string | null
  /** The place's kg exact (unrounded), when the books still give the run's figure: what screens add and round once. */
  exactKg?: string
  lines: Array<{ name: string | null; itemId: number | null; reason: string | null; keyQuantity: string | null; keyUnit: string | null; cost: string; kg: string; exactKg?: string }>
}

/**
 * The scope 1 and location-based scope 2 carbon of each bill line in a period, exact: a line's months at one factor add
 * their quantities (the month parts add up to the bill exactly) and take the factor once, unrounded, as V2's emission run
 * counts them before it rounds each posting to the gram. With it, what the posting holds (to the gram). A line whose
 * factor or unit cannot be found again keeps its posted kg. The rule on every screen: add the exact figures, round once.
 */
export async function exactCarbon(conn: Conn, orgId: number, from: string, to: string, lines?: Awaited<ReturnType<typeof activityLines>>): Promise<Map<number, { exact: Decimal; posted: Decimal }>> {
  const posted = await q(
    conn,
    `SELECT p.bill_line_id, to_char(p.period_month, 'YYYY-MM') AS month, p.factor_id, p.kg_co2e::text AS kg FROM emission_postings p
      WHERE p.org_id = ? AND p.reversed_by_run_id IS NULL AND p.scope IN (1, 2) AND p.bill_line_id IS NOT NULL AND p.period_month BETWEEN ?::date AND ?::date
      ORDER BY 1, 2`,
    [orgId, from, to],
  )
  const out = new Map<number, { exact: Decimal; posted: Decimal }>()
  if (!posted.length) return out
  const byId = new Map((await factors(conn as any, orgId)).map((f) => [f.factor_id, f]))
  const line = new Map((lines ?? (await activityLines(conn as any, orgId, { from, to, metered: true }))).map((l) => [l.bill_line_id, l]))
  const groups = new Map<string, { line: number; factor: number; months: Set<string>; kg: Decimal }>()
  for (const r of posted) {
    const k = `${r.bill_line_id}|${r.factor_id}`
    const g = groups.get(k) ?? groups.set(k, { line: Number(r.bill_line_id), factor: Number(r.factor_id), months: new Set(), kg: D(0) }).get(k)!
    g.months.add(String(r.month))
    g.kg = g.kg.plus(r.kg)
  }
  for (const g of groups.values()) {
    const l = line.get(g.line), f = byId.get(g.factor)
    const qty = l ? l.months.filter((m) => g.months.has(m.month) && m.quantity != null).reduce((a, m) => a.plus(money(m.quantity!)!), money(0)!) : null
    const inUnit = l && f && l.unit && qty ? inFactorUnit(qty, l.unit, f) : null
    const exact = inUnit && f && l ? D(inUnit.times(f.per_unit).toString()).times(l.credit ? -1 : 1) : g.kg
    const was = out.get(g.line) ?? { exact: D(0), posted: D(0) }
    out.set(g.line, { exact: was.exact.plus(exact), posted: was.posted.plus(g.kg) })
  }
  return out
}

/**
 * Each run with its place's exact kg and each line's exact share (the place's exact kg by the run's key), when the books
 * as they stand still give the run's rounded figure; else the run as stored.
 */
export function withExact(runs: SharesRun[], worked: Awaited<ReturnType<typeof workShares>>): SharesRun[] {
  if (!worked) return runs
  return runs.map((r) => {
    const w = worked.find((x) => x.place === r.place)
    if (!w || !D(r.billsKg).eq(w.kg) || !D(r.carriedKg ?? 0).eq(w.carriedKg)) return r
    const weights = r.lines.map((l) => D(l.keyQuantity ?? 0))
    const total = weights.reduce((a, x) => a.plus(x), D(0))
    // What is shared is the bills less what the steps carry, exact.
    const shared = w.exactKg.minus(w.exactCarriedKg)
    return {
      ...r, exactKg: w.exactKg.toString(),
      lines: r.lines.map((l, i) => ({ ...l, exactKg: (total.gt(0) ? shared.times(weights[i]).div(total) : l.name == null ? shared : D(0)).toString() })),
    }
  })
}

/** R2: what the steps carry, given by the caller from the workspace (lib/plant/carry.ts); none: nothing is carried. */
export interface CarryInput {
  /** Per product, by its item's row id: its name, the unit its recipe makes, and its steps' loads per one made. */
  loads: Map<number, { name: string; unit: string | null; loads: StepLoad[]; rates?: RateLoad[] }>
  /** Each place's per-year drivers (its standing load), by place id. */
  standing: Map<number, PlaceDriver[]>
  grid?: FactorValue
  asOf: string
}

/** A carrier the place's bills meter in the year: what they read and what they cost (all its charges) and emit. */
export interface Metered { service: string; unit: string | null; quantity: Decimal | null; mixedUnits: boolean; cost: Decimal; kg: Decimal }

/** Units made counted in pieces the product's per-one figures can multiply: a count unit, or the recipe's own unit. */
export function countsAs(jobUnit: string | null, recipeUnit: string | null): boolean {
  if (jobUnit == null) return false
  if (recipeUnit && recipeUnit.trim().toLowerCase() === jobUnit.trim().toLowerCase()) return true
  return isPiece(jobUnit) && (recipeUnit == null || isPiece(recipeUnit))
}

/**
 * The year's shares for every place that has bills or production, worked out from the books (pure of any earlier run).
 * Null for a year with no production in the records: then nothing is shared (a company that builds its product from
 * the site's whole energy, the ITAC record's way, keeps that way).
 */
export async function workShares(conn: Conn, orgId: number, year: number, carry?: CarryInput) {
  const from = `${year}-01-01`, to = `${year}-12-31`
  const jobs = await q(
    conn,
    `SELECT j.facility_id, j.cost_center_id, j.made_name, j.item_id, j.quantity, j.unit FROM jobs j
      WHERE j.org_id = ? AND j.made_name IS NOT NULL AND j.quantity IS NOT NULL AND j.opened_on BETWEEN ?::date AND ?::date ORDER BY j.job_id`,
    [orgId, from, to],
  )
  if (!jobs.length) return null
  const { site, kind } = await placesOf(conn, orgId)
  const placeOf = (facility: number | null, centre: number | null): number | null => {
    const c = centre != null ? kind.get(centre) : undefined
    if (c && c.kind !== 'site') return centre
    return facility != null ? site.get(facility)?.id ?? null : null
  }
  type Pool = { facility: number; cost: Decimal; kg: Decimal; made: Made[]; billed: boolean; services: Map<string, Metered> }
  const pools = new Map<number, Pool>()
  const pool = (place: number, facility: number) => pools.get(place) ?? pools.set(place, { facility, cost: D(0), kg: D(0), made: [], billed: false, services: new Map() }).get(place)!
  const metered = (p: Pool, service: string) => p.services.get(service) ?? p.services.set(service, { service, unit: null, quantity: null, mixedUnits: false, cost: D(0), kg: D(0) }).get(service)!
  // The bills: each line's part of the year by its days (as Site counts it), at its place.
  const inYear = (m: string) => inRange(m, from, to)
  const lines = (await activityLines(conn as any, orgId, { from, to, metered: true })).filter((l) => !l.is_void)
  const lineAt = new Map<number, { place: number; service: string }>()
  for (const l of lines) {
    // A utility bill's lines sit on its meter's centre unless a line names one (enterUtilityBill).
    const place = placeOf(l.facility_id, l.cost_center_id)
    if (place == null || l.facility_id == null) continue
    const service = l.service_kind ?? 'other'
    lineAt.set(l.bill_line_id, { place, service })
    const p = pool(place, l.facility_id)
    const m = metered(p, service)
    p.billed = true
    const amount = D(shareIn(l.amount, l.months, inYear).toString())
    p.cost = p.cost.plus(amount)
    m.cost = m.cost.plus(amount)
    // R2: what the carrier read in the year (its energy lines' quantities, by the same days), for the bills check.
    if (l.charge_type === 'energy' && l.quantity != null) {
      const read = l.months.filter((x) => inYear(x.month) && x.quantity != null).reduce((a, x) => a.plus(x.quantity!), D(0)).times(l.credit ? -1 : 1)
      if (m.quantity == null && !m.mixedUnits) { m.unit = l.unit; m.quantity = read }
      else if (!m.mixedUnits && (m.unit ?? '').toLowerCase() === (l.unit ?? '').toLowerCase()) m.quantity = m.quantity!.plus(read)
      else m.mixedUnits = true
    }
    // Kg entered on a line count in its months as its quantity does.
    for (const x of l.months) if (inYear(x.month) && x.entered_kg != null) { p.kg = p.kg.plus(x.entered_kg); m.kg = m.kg.plus(x.entered_kg) }
  }
  // Their carbon, as V2's run counts it, exact (exactCarbon): the place's total is rounded once, at the end.
  if (lineAt.size) {
    for (const [id, x] of await exactCarbon(conn, orgId, from, to, lines)) {
      const at = lineAt.get(id)
      if (at == null) continue
      const p = pools.get(at.place)!
      p.kg = p.kg.plus(x.exact)
      metered(p, at.service).kg = metered(p, at.service).kg.plus(x.exact)
    }
  }
  // R2: the place whose bills a place's work is part of: itself or the nearest place above it with bills in the year,
  // else its site's place. A job made at a line with no meter of its own shares the site's bills, as its steps' loads do.
  const poolOf = (placeId: number): number | null => {
    let at: number | null = placeId
    for (let hops = 0; at != null && hops < 64; hops++) {
      if (pools.get(at)?.billed) return at
      const k = kind.get(at)
      if (!k) return null
      if (k.kind === 'site') return at
      at = k.parent ?? site.get(k.facility)?.id ?? null
    }
    return null
  }
  for (const j of jobs) {
    const at = placeOf(Number(j.facility_id), j.cost_center_id == null ? null : Number(j.cost_center_id))
    const place = at == null ? null : poolOf(at)
    if (place == null) continue
    pool(place, Number(j.facility_id)).made.push({ name: String(j.made_name), itemId: j.item_id == null ? null : Number(j.item_id), quantity: D(j.quantity), unit: j.unit == null ? null : String(j.unit) })
  }

  // R2: what the steps carry, at the place whose bills meter it (poolOf).
  const carried = new Map<number, { steps: Carried[]; standing: Carried[]; rates: RateCarried[]; notes: string[] }>()
  if (carry) {
    const at = (place: number) => carried.get(place) ?? carried.set(place, { steps: [], standing: [], rates: [], notes: [] }).get(place)!
    // Units made in the year, per product, in a unit its per-one figures multiply.
    const units = new Map<number, Decimal>()
    const uncounted = new Map<number, Set<string>>()
    for (const j of jobs) {
      const row = j.item_id == null ? null : Number(j.item_id)
      const mine = row == null ? undefined : carry.loads.get(row)
      if (row == null || !mine) continue
      if (countsAs(j.unit == null ? null : String(j.unit), mine.unit)) units.set(row, (units.get(row) ?? D(0)).plus(j.quantity))
      else (uncounted.get(row) ?? uncounted.set(row, new Set()).get(row)!).add(j.unit == null ? 'no unit' : String(j.unit))
    }
    const byPool = new Map<number, Array<{ name: string; loads: StepLoad[]; units: Decimal | null }>>()
    for (const [row, p] of carry.loads) {
      const n = units.get(row) ?? null
      const split = new Map<number, StepLoad[]>()
      for (const l of p.loads) {
        const place = poolOf(Number(l.placeId))
        if (place == null) continue
        ;(split.get(place) ?? split.set(place, []).get(place)!).push(l)
      }
      for (const [place, loads] of split) {
        ;(byPool.get(place) ?? byPool.set(place, []).get(place)!).push({ name: p.name, loads, units: n })
        if (uncounted.has(row)) at(place).notes.push(`${p.name}: what was made is counted in ${[...uncounted.get(row)!].join(', ')}, not in pieces its steps' figures multiply, so those units carry nothing here`)
        else if (n == null) at(place).notes.push(`${p.name}: nothing made of it is in the records for ${year}, so its steps carry nothing in the year`)
      }
    }
    for (const [place, list] of byPool) at(place).steps.push(...carriedOf(list, carry.grid, carry.asOf))
    // The rates the steps take, over the same units made: each place's work in the year, shown with the place whose
    // bills it sits under, never set against them and never shared (the shares below read only the resources).
    const rateRows = new Map<number, Array<{ name: string; rates: RateLoad[]; units: Decimal | null }>>()
    for (const [row, p] of carry.loads) {
      const split = new Map<number, RateLoad[]>()
      for (const l of p.rates ?? []) {
        const place = poolOf(Number(l.placeId))
        if (place != null) (split.get(place) ?? split.set(place, []).get(place)!).push(l)
      }
      for (const [place, rates] of split) (rateRows.get(place) ?? rateRows.set(place, []).get(place)!).push({ name: p.name, rates, units: units.get(row) ?? null })
    }
    for (const [place, list] of rateRows) at(place).rates.push(...ratesCarriedOf(list))
    for (const [placeId, drivers] of carry.standing) {
      const place = poolOf(placeId)
      if (place != null) at(place).standing.push(...standingOf(String(placeId), drivers, carry.grid, carry.asOf))
    }
    // A place whose steps carry but which has neither bills nor production still shows in the bills check.
    for (const place of carried.keys()) if (!pools.has(place)) pool(place, kind.get(place)!.facility)
  }

  return [...pools.entries()].map(([place, p]) => {
    const name = kind.get(place)?.name ?? 'the site'
    const cost = p.cost.toDecimalPlaces(2, Decimal.ROUND_HALF_UP), kg = p.kg.toDecimalPlaces(3, Decimal.ROUND_HALF_UP)
    const c = carried.get(place) ?? { steps: [], standing: [], rates: [], notes: [] }
    // Only a carrier these bills meter is carried of them (a step's gas is not part of a place's electricity bill).
    const ofBills = c.steps.filter((x) => x.service != null && p.services.has(x.service))
    const carriedCost = ofBills.reduce((a, x) => a.plus(x.cost ?? 0), D(0)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
    const exactCarriedKg = ofBills.reduce((a, x) => a.plus(x.kg ?? 0), D(0))
    const carriedKg = exactCarriedKg.toDecimalPlaces(3, Decimal.ROUND_HALF_UP)
    const rest = { cost: cost.minus(carriedCost), kg: kg.minus(carriedKg) }
    const over = rest.cost.isNegative() || rest.kg.isNegative()
    const lines: SplitLine[] = over
      ? [{ name: null, itemId: null, reason: `the steps carry more of ${name}'s bills in ${year} than the bills hold, so nothing is shared: check the drivers on the map`, keyQuantity: null, keyUnit: null, cost: rest.cost, kg: rest.kg }]
      : splitMade(name, year, rest, p.made)
    return {
      place, placeName: name, facility: p.facility, cost, kg, exactKg: p.kg, lines,
      carriedCost, carriedKg, exactCarriedKg,
      services: [...p.services.values()], carried: c.steps, standing: c.standing, rates: c.rates, notes: c.notes,
    }
  })
}

/** The "made" rule of a place: one rule for cost and carbon (S12), made once and kept. */
async function madeRule(conn: Conn, orgId: number, place: number, name: string): Promise<number> {
  const [r] = await q(conn, `SELECT rule_id FROM allocation_rules WHERE org_id = ? AND basis = 'both' AND key_kind = 'made' AND from_center_id = ?`, [orgId, place])
  if (r) return Number(r.rule_id)
  const [n] = await q(conn, `SELECT coalesce(max(run_order), 0) + 1 AS n FROM allocation_rules WHERE org_id = ? AND basis = 'both'`, [orgId])
  const [res] = await conn.query(
    `INSERT INTO allocation_rules (org_id, basis, run_order, rule_name, from_center_id, key_kind, key_source) VALUES (?, 'both', ?, ?, ?, 'made', ?)`,
    [orgId, Number(n.n), `${name}: its bills to what was made there`.slice(0, 160), place, 'units made at the place in the period, from the production records (jobs)'],
  )
  return Number((res as any).insertId)
}

/** The latest run's rows for a place and year, as the tie and the screens read them. */
export async function latestShares(conn: Conn, orgId: number, year: number): Promise<SharesRun[]> {
  const runs = await q(
    conn,
    `SELECT DISTINCT ON (r.facility_id, l.cost_center_id) r.run_id, r.facility_id, l.cost_center_id, r.bills_cost::text AS bills_cost, r.bills_kg::text AS bills_kg,
            r.carried_cost::text AS carried_cost, r.carried_kg::text AS carried_kg
       FROM allocation_runs r JOIN allocation_run_lines l ON l.run_id = r.run_id AND l.org_id = r.org_id
      WHERE r.org_id = ? AND r.basis = 'both' AND r.period_from = ?::date AND r.period_to = ?::date
      ORDER BY r.facility_id, l.cost_center_id, r.run_id DESC`,
    [orgId, `${year}-01-01`, `${year}-12-31`],
  )
  if (!runs.length) return []
  const lines = await q(
    conn,
    `SELECT l.run_id, l.cost_center_id, CASE WHEN c.place_kind = 'site' THEN f.facility_name ELSE c.center_name END AS center_name, l.item_id, l.made_name, l.remainder_reason, l.key_quantity::text AS key_quantity, l.key_unit, l.cost::text AS cost, l.kg_co2e::text AS kg
       FROM allocation_run_lines l JOIN cost_centers c ON c.cost_center_id = l.cost_center_id AND c.org_id = l.org_id
       JOIN facilities f ON f.facility_id = c.facility_id AND f.org_id = c.org_id
      WHERE l.org_id = ? AND l.run_id = ANY(?::integer[]) ORDER BY l.line_id`,
    [orgId, runs.map((r) => Number(r.run_id))],
  )
  return runs.map((r) => {
    const mine = lines.filter((l) => Number(l.run_id) === Number(r.run_id) && Number(l.cost_center_id) === Number(r.cost_center_id))
    return {
      runId: Number(r.run_id), year, facility: Number(r.facility_id), place: Number(r.cost_center_id), placeName: String(mine[0]?.center_name ?? 'the site'),
      billsCost: String(r.bills_cost), billsKg: String(r.bills_kg),
      carriedCost: r.carried_cost == null ? null : String(r.carried_cost), carriedKg: r.carried_kg == null ? null : String(r.carried_kg),
      lines: mine.map((l) => ({ name: l.made_name ?? null, itemId: l.item_id == null ? null : Number(l.item_id), reason: l.remainder_reason ?? null, keyQuantity: l.key_quantity ?? null, keyUnit: l.key_unit ?? null, cost: String(l.cost), kg: String(l.kg) })),
    }
  })
}

const same = (a: SharesRun['lines'], b: SplitLine[]) =>
  a.length === b.length && a.every((x, i) => x.name === b[i].name && x.itemId === b[i].itemId && x.reason === b[i].reason && D(x.cost).eq(b[i].cost) && D(x.kg).eq(b[i].kg) && (x.keyUnit ?? null) === (b[i].keyUnit ?? null) && D(x.keyQuantity ?? 0).eq(b[i].keyQuantity ?? 0))

/**
 * Run the shares for every year that has production in the records: link each job to its product by name (a product
 * built after its production was read), work the year out, and write a run (its lines as rows) for each place whose
 * shares changed since its last run. Returns the runs written.
 */
export async function runShares(conn: Conn, orgId: number, userId: number | null, carry?: CarryInput): Promise<number[]> {
  await conn.query(
    `UPDATE jobs j SET item_id = p.item_id FROM products p
      WHERE j.org_id = ? AND j.item_id IS NULL AND j.made_name IS NOT NULL AND p.org_id = j.org_id AND p.product_name = j.made_name`,
    [orgId],
  )
  const years = (await q(conn, `SELECT DISTINCT extract(year FROM opened_on)::int AS y FROM jobs WHERE org_id = ? AND made_name IS NOT NULL ORDER BY 1`, [orgId])).map((r) => Number(r.y))
  const written: number[] = []
  for (const year of years) {
    const worked = await workShares(conn, orgId, year, carry)
    if (!worked) continue
    const before = await latestShares(conn, orgId, year)
    for (const w of worked) {
      const was = before.find((b) => b.place === w.place)
      // A place with no bills in the year has nothing to share: no run (its products carry no share line of zero).
      if (!was && w.cost.isZero() && w.kg.isZero()) continue
      if (was && D(was.billsCost).eq(w.cost) && D(was.billsKg).eq(w.kg) && D(was.carriedCost ?? 0).eq(w.carriedCost) && D(was.carriedKg ?? 0).eq(w.carriedKg) && same(was.lines, w.lines)) continue
      const rule = await madeRule(conn, orgId, w.place, w.placeName)
      // The shares and the remainder, with what the steps carry, are the bills to the cent and the gram.
      const tied = w.lines.reduce((a, l) => a.plus(l.cost), D(0)).plus(w.carriedCost).eq(w.cost) && w.lines.reduce((a, l) => a.plus(l.kg), D(0)).plus(w.carriedKg).eq(w.kg)
      const [res] = await conn.query(
        `INSERT INTO allocation_runs (org_id, basis, period_from, period_to, result, reconciled, run_by, facility_id, bills_cost, bills_kg, carried_cost, carried_kg) VALUES (?, 'both', ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
        [orgId, `${year}-01-01`, `${year}-12-31`, tied, userId, w.facility, w.cost.toFixed(2), w.kg.toFixed(3), w.carriedCost.toFixed(2), w.carriedKg.toFixed(3)],
      )
      const runId = Number((res as any).insertId)
      for (const l of w.lines) {
        await conn.query(
          `INSERT INTO allocation_run_lines (org_id, run_id, cost_center_id, rule_id, key_kind, item_id, made_name, remainder_reason, key_quantity, key_unit, cost, kg_co2e)
           VALUES (?, ?, ?, ?, 'made', ?, ?, ?, ?, ?, ?, ?)`,
          [orgId, runId, w.place, rule, l.name ? l.itemId : null, l.name ? l.name.slice(0, 200) : null, l.reason ? l.reason.slice(0, 500) : null, l.keyQuantity, l.keyUnit ? l.keyUnit.slice(0, 20) : null, l.cost.toFixed(2), l.kg.toFixed(3)],
        )
      }
      written.push(runId)
    }
  }
  return written
}
