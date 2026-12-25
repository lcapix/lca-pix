/**
 * Carbon targets (sprint V2, T4, C3; migrate-305): scope 1 and location-based scope 2, for the company or one site. The
 * path is the straight line from the base year to the target year. A year is missing when no bill covers it, and partial
 * when bills cover only some of its months: neither is ever a zero, and neither is used as a base or an end.
 */
import { z } from 'zod'
import type { PoolConnection } from '@/lib/db'
import { money, type Money } from '@/lib/exact-money'
import { activityLines } from '@/lib/activity/bills'
import { facilityInventory } from '@/lib/carbon/emissions'
import { WorkspaceError } from '@/lib/workspace/files'

type Conn = PoolConnection
const q = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => { const [r] = await conn.query(sql, params); return r as any[] }
const D = (x: string) => money(x)!

export interface Target { baseYear: number; targetYear: number; cutPercent: string; typedBaseKg: string | null; baseSource: string | null }
/** `why`: energy or refrigerant of the year that could not be counted, so its kg is not the year's whole carbon. */
export interface Actual { year: number; kg: string; months: number; why?: string | null }
export interface Cut { id: string; name: string; kg: string; from: string | null }

export interface TargetYear { year: number; pathKg: string | null; actualKg: string | null; months: number; why: string | null; overKg: string | null }
export interface TargetSums {
  baseKg: string | null; baseWhy: string | null; endKg: string | null
  years: TargetYear[]
  /** The latest year with all 12 months. */
  latest: number | null
  /** What the accepted cuts still to come take off a year, and those left out because that year already shows them. */
  cutsKg: string; cuts: Cut[]; already: Cut[]
  /** The latest full year less those cuts, and how far that is above the target (negative: past it). */
  whereKg: string | null; gapKg: string | null
}

export function targetSums(t: Target, actuals: Actual[], accepted: Cut[], lastYear: number): TargetSums {
  const of = (y: number) => actuals.find((a) => a.year === y) ?? null
  const full = (y: number) => { const a = of(y); return a && a.months === 12 && !a.why ? D(a.kg) : null }
  const base: Money | null = t.typedBaseKg !== null ? D(t.typedBaseKg) : full(t.baseYear)
  const n = of(t.baseYear)?.months ?? 0
  const baseWhy = base ? null : of(t.baseYear)?.why ? `${of(t.baseYear)!.why} in ${t.baseYear}` : n ? `the records hold ${n} of 12 months of ${t.baseYear}` : `no bills for ${t.baseYear} in the records`
  const cut = base ? base.times(t.cutPercent).div(100) : null
  const end = base && cut ? base.minus(cut) : null
  const path = (y: number) => (base && cut ? base.minus(cut.times(y - t.baseYear).div(t.targetYear - t.baseYear)) : null)
  const years: TargetYear[] = []
  for (let y = t.baseYear; y <= t.targetYear; y++) {
    const p = path(y), a = y === t.baseYear && t.typedBaseKg !== null ? D(t.typedBaseKg) : full(y)
    years.push({ year: y, pathKg: p?.toFixed() ?? null, actualKg: a?.toFixed() ?? null, months: y > lastYear ? 0 : of(y)?.months ?? 0, why: of(y)?.why ?? null, overKg: a && p ? a.minus(p).toFixed() : null })
  }
  const latest = actuals.filter((a) => a.months === 12 && !a.why && a.year <= t.targetYear).reduce<number | null>((m, a) => (m === null || a.year > m ? a.year : m), null)
  const already = latest === null ? [] : accepted.filter((c) => c.from !== null && Number(c.from.slice(0, 4)) <= latest)
  const cuts = accepted.filter((c) => !already.includes(c))
  const cutsKg = cuts.reduce((a, c) => a.plus(c.kg), D('0'))
  const where = latest === null ? null : full(latest)!.minus(cutsKg)
  return {
    baseKg: base?.toFixed() ?? null, baseWhy, endKg: end?.toFixed() ?? null, years, latest, cutsKg: cutsKg.toFixed(), cuts, already,
    whereKg: where?.toFixed() ?? null, gapKg: where && end ? where.minus(end).toFixed() : null,
  }
}

export interface TargetState extends TargetSums { id: number; facilityId: number | null; site: string; target: Target }

/** The kg and the months the bills cover, year by year. */
async function actualsOf(conn: Conn, orgId: number, facilityId: number | null, from: number, to: number): Promise<Actual[]> {
  const lines = (await activityLines(conn, orgId, { from: `${from}-01-01`, to: `${to}-12-31`, metered: true, energy: true })).filter((l) => !l.is_void && (facilityId === null || l.facility_id === facilityId))
  // A site's year is whole when every site counted has a bill in each month: the least covered one decides.
  const by = new Map<string, Set<string>>()
  for (const l of lines) for (const m of l.months) { const k = `${l.facility_id}|${m.month.slice(0, 4)}`; (by.get(k) ?? by.set(k, new Set()).get(k)!).add(m.month) }
  const sites = new Set(lines.map((l) => l.facility_id))
  const out: Actual[] = []
  for (let y = from; y <= to; y++) {
    const months = sites.size ? Math.min(...[...sites].map((s) => by.get(`${s}|${y}`)?.size ?? 0)) : 0
    const some = [...sites].some((s) => (by.get(`${s}|${y}`)?.size ?? 0) > 0)
    if (!some) continue
    const inv = await facilityInventory(conn, orgId, { from: `${y}-01-01`, to: `${y}-12-31`, facility_id: facilityId })
    // Energy lines and refrigerant are scope 1 and 2; purchases left uncounted are scope 3, which no target here covers.
    const left = inv.uncounted.filter((u: any) => /^(electricity|naturalGas|propane|lpg|fuelOil|heat|steam|refrigerant)/i.test(u.what)).length
    out.push({ year: y, months, why: left ? `${left} energy or refrigerant line${left === 1 ? ' is' : 's are'} not counted` : null, kg: D(String(inv.scope_1.kg_co2e)).plus(String(inv.scope_2_location_based.kg_co2e)).toFixed() })
  }
  return out
}

export async function targetStates(conn: Conn, orgId: number, sites: Array<{ id: number; name: string }>, accepted: Array<Cut & { facilityId: number | null }>, today = new Date().toISOString().slice(0, 10)): Promise<TargetState[]> {
  const rows = await q(conn, `SELECT * FROM carbon_targets WHERE org_id = ? AND ended_at IS NULL ORDER BY facility_id NULLS FIRST`, [orgId])
  const out: TargetState[] = []
  for (const r of rows) {
    const facilityId = r.facility_id == null ? null : Number(r.facility_id)
    const target: Target = {
      baseYear: Number(r.base_year), targetYear: Number(r.target_year), cutPercent: D(String(r.cut_percent)).toFixed(),
      typedBaseKg: r.base_kg_co2e == null ? null : D(String(r.base_kg_co2e)).toFixed(), baseSource: r.base_source ?? null,
    }
    const last = Math.min(Number(today.slice(0, 4)), target.targetYear)
    const actuals = last >= target.baseYear ? await actualsOf(conn, orgId, facilityId, target.baseYear, last) : []
    const mine = accepted.filter((c) => facilityId === null || c.facilityId === facilityId).map(({ facilityId: _, ...c }) => c)
    out.push({ id: Number(r.carbon_target_id), facilityId, site: facilityId === null ? 'The whole company' : sites.find((s) => s.id === facilityId)?.name ?? 'A site', target, ...targetSums(target, actuals, mine, last) })
  }
  return out
}

const Body = z.object({
  facilityId: z.number().int().positive().nullable().optional(),
  baseYear: z.coerce.number().int().min(1990).max(2100), targetYear: z.coerce.number().int().min(1990).max(2100),
  cutPercent: z.string().trim().regex(/^\d{1,3}(\.\d{1,4})?$/),
  baseTonnes: z.string().trim().regex(/^\d{1,12}(\.\d{1,6})?$/).nullable().optional(), baseSource: z.string().trim().max(255).nullable().optional(),
}).strict()

/** Keep a target: the one before it ends and stays on record. */
export async function saveTarget(conn: Conn, orgId: number, userId: number, body: unknown): Promise<void> {
  const parsed = Body.safeParse(body)
  if (!parsed.success) throw new WorkspaceError('a target needs a base year, a target year and a cut in percent, such as 2022, 2030 and 30')
  const b = parsed.data, cut = D(b.cutPercent)
  if (b.targetYear <= b.baseYear) throw new WorkspaceError('the target year has to be after the base year')
  if (cut.lte(0) || cut.gt(100)) throw new WorkspaceError('the cut is a percent above 0 and up to 100')
  const typed = b.baseTonnes ? D(b.baseTonnes).times(1000) : null
  if (typed && typed.lte(0)) throw new WorkspaceError('the base year carbon has to be above zero')
  if (typed && !b.baseSource) throw new WorkspaceError('say where the base year carbon is from, such as last year\'s report')
  const facilityId = b.facilityId ?? null
  if (facilityId !== null && !(await q(conn, `SELECT 1 FROM facilities WHERE org_id = ? AND facility_id = ?`, [orgId, facilityId])).length) throw new WorkspaceError('no such site in this company')
  await conn.query(`UPDATE carbon_targets SET ended_at = now(), ended_by = ? WHERE org_id = ? AND facility_id IS NOT DISTINCT FROM ?::integer AND ended_at IS NULL`, [userId, orgId, facilityId])
  await conn.query(
    `INSERT INTO carbon_targets (org_id, facility_id, base_year, target_year, cut_percent, base_kg_co2e, base_source, source_kind, added_by) VALUES (?, ?, ?, ?, ?, ?, ?, 'typed', ?)`,
    [orgId, facilityId, b.baseYear, b.targetYear, cut.toFixed(), typed?.toFixed() ?? null, typed ? b.baseSource : null, userId])
}
