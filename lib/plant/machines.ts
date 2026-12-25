/**
 * Plan item 2 (2026-12-10): machines inside their places, from the plant's fixed-asset list (R5a's asset_list spend file).
 * A machine is one row of `assets`, written when its list is confirmed (lib/plant/asset-rows.ts, migrate-293): its
 * name, the place it sits at, its basis, the day placed in service, its MACRS class, its rated kW, load factor and share of
 * its place's hours, its maintenance plan and what it costs a year; and its Pub 946 years as 'tax' rows of
 * asset_depreciation. The map, Pools, the step's rate, its power and the forecast read the machine from there, never from
 * the file. The year's depreciation is its line placed at a place's pool (pool_lines, from the list's amount, tied to the
 * accounts) as any spend line is. A line with no row (not MACRS GDS, or no place yet) is read from the file, and says why.
 *
 * The rules:
 *  - The reporting year uses the accounts: the list's depreciation (it ties to the accounts' depreciation line) and the
 *    accounts' repairs of machinery, split between the places by the machines' plans. Each forecast year uses the plan:
 *    each asset's depreciation for that year by IRS Publication 946's tables, and its planned maintenance. Never both in
 *    one year.
 *  - The list's depreciation ties to the accounts' depreciation line, to the cent, or the gap is said.
 *  - A machine's energy is counted once. The electricity bill is on Site, so a machine's power reaches its step as the
 *    place's kWh an hour (its Machine power), priced and factored as any kWh; it never joins the pool as dollars.
 */
import Decimal from 'decimal.js'
import type { PoolConnection } from '@/lib/db'
import type { Workspace } from '@/lib/workspace/types'
import { fileState, linesLoaded } from '@/lib/workspace/files'
import { notACost } from '@/lib/workspace/account-kind'
import type { Placement, PlaceForPool } from './pools'
import type { Item } from '@/lib/model/types'
import { PlaceError, setDriver } from './edit'
import { serviceOfItem } from './loads'
import { toTable } from '@/lib/intake/table'
import { ensureListAssets, listRows, listTag, rowOfLine, TAX_BOOK, type ListRow } from './asset-rows'

type Conn = PoolConnection
const D = (x: Decimal.Value) => new Decimal(x)
const cents = (x: Decimal) => x.toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
async function q(conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> {
  const [r] = await conn.query(sql, params)
  return r as any[]
}

/** The label a place's machine power has on the map (R2's driver), and the one the machines set. */
export const MACHINE_POWER = 'Machine power'

// ── IRS Publication 946 (2025), Appendix A ───────────────────────────────────────────────────────────────────────────
// Table A-1: 3-, 5-, 7-, 10-, 15- and 20-year property, half-year convention (200% declining balance for 3 to 10 years,
// 150% for 15 and 20), percent of the unadjusted basis by recovery year.
const A1: Record<string, string[]> = {
  '3': ['33.33', '44.45', '14.81', '7.41'],
  '5': ['20.00', '32.00', '19.20', '11.52', '11.52', '5.76'],
  '7': ['14.29', '24.49', '17.49', '12.49', '8.93', '8.92', '8.93', '4.46'],
  '10': ['10.00', '18.00', '14.40', '11.52', '9.22', '7.37', '6.55', '6.55', '6.56', '6.55', '3.28'],
  '15': ['5.00', '9.50', '8.55', '7.70', '6.93', '6.23', '5.90', '5.90', '5.91', '5.90', '5.91', '5.90', '5.91', '5.90', '5.91', '2.95'],
  '20': ['3.750', '7.219', '6.677', '6.177', '5.713', '5.285', '4.888', '4.522', '4.462', '4.461', '4.462', '4.461', '4.462', '4.461', '4.462', '4.461', '4.462', '4.461', '4.462', '4.461', '2.231'],
}
// Table A-8: straight line, half-year convention (the recovery periods read here; qualified improvement property placed
// in service after 2017 is 15-year property under GDS using straight line, Pub 946 chapter 4, Table 4-1).
const A8: Record<string, string[]> = {
  '5': ['10.0', '20.0', '20.0', '20.0', '20.0', '10.0'],
  '7': ['7.14', '14.29', '14.29', '14.28', '14.29', '14.28', '14.29', '7.14'],
  '10': ['5.0', '10.0', '10.0', '10.0', '10.0', '10.0', '10.0', '10.0', '10.0', '10.0', '5.0'],
  '15': ['3.33', '6.67', '6.67', '6.67', '6.67', '6.67', '6.67', '6.66', '6.67', '6.66', '6.67', '6.66', '6.67', '6.66', '6.67', '3.33'],
}
export const PUB946 = 'IRS Publication 946 (2025), Table A-1 (half-year convention) and Table A-8 (straight line, half-year convention)'

/** The table a line's method, recovery period and convention name, or why none is read. */
export function tableOf(recovery: string | null, method: string | null, convention: string | null): { rates: string[]; table: string } | { why: string } {
  const years = String(recovery ?? '').match(/^\s*(\d+(?:\.\d+)?)\s*(?:y|yr|yrs|years?)?\s*$/i)?.[1]
  if (!years) return { why: `no recovery period read (${recovery ?? 'none given'})` }
  const conv = String(convention ?? '').trim().toLowerCase().replace(/[^a-z]/g, '')
  if (!['hy', 'halfyear'].includes(conv)) return { why: `the ${convention ?? 'unstated'} convention: only the half-year tables are read here` }
  const m = String(method ?? '').trim().toLowerCase().replace(/[^a-z0-9]/g, '')
  if (/^(200db|200|ddb|db200|200decliningbalance)$/.test(m) && ['3', '5', '7', '10'].includes(years)) return { rates: A1[years], table: `Table A-1, ${years}-year` }
  if (/^(150db|150|db150|150decliningbalance)$/.test(m) && ['15', '20'].includes(years)) return { rates: A1[years], table: `Table A-1, ${years}-year` }
  if (/^(sl|straightline)$/.test(m) && A8[years]) return { rates: A8[years], table: `Table A-8, ${years} years` }
  return { why: `${method ?? 'no method'} over ${years} years is not a table read here` }
}

/** Each tax year's deduction for a basis placed in service in a year, to the cent (the basis times the table's rate). */
export function scheduleOf(basis: Decimal.Value, inServiceYear: number, rates: string[]): Array<{ year: number; amount: string }> {
  return rates.map((r, i) => ({ year: inServiceYear + i, amount: cents(D(basis).times(r).div(100)).toFixed(2) }))
}

// ── the machines, from the asset list's lines ────────────────────────────────────────────────────────────────────────

export interface Machine {
  /** Its row of `assets` when it has one (read from it), or why it is read from the list's file. */
  from: 'row' | 'file'
  assetId: number | null
  tag: string | null
  held: string | null
  /** Which book the row keeps: the tax book only (MACRS by Pub 946), with no book life. */
  book: string | null
  documentId: number
  file: string
  simulated: boolean
  /** The line as read (its row), and the asset's name. */
  ref: string
  name: string
  /** What the list's Location says, as written. */
  location: string | null
  /** Where its depreciation sits: placed (a pool row), proposed (the list's Location names a place), or neither. */
  where: 'placed' | 'proposed' | 'none'
  placed: Placement | null
  placeId: string | null
  place: string | null
  basis: string
  inService: string | null
  recovery: string | null
  method: string | null
  convention: string | null
  /** The year's depreciation, as the list states it. */
  depreciation: string | null
  /** Each tax year's deduction by Pub 946 (the plan), or why there is none; and whether the year's stated figure is the table's. */
  schedule: Array<{ year: number; amount: string }> | null
  table: string | null
  scheduleWhy: string | null
  matchesTable: boolean | null
  /** The maintenance plan in the list's words and its cost a year. */
  plan: string | null
  planPerYear: string | null
  /** Energy: rated kW x load factor x its share of the place's hours = kWh an hour of the place's work. */
  kw: string | null
  loadFactor: string | null
  share: string | null
  kwhPerHour: string | null
}

const num = (v: unknown): Decimal | null => {
  if (v == null || v === '') return null
  const s = String(v).replace(/[$,\s]/g, '')
  const frac = s.match(/^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/)
  try {
    const d = frac ? D(frac[1]).div(frac[2]) : s.endsWith('%') ? D(s.slice(0, -1)).div(100) : D(s)
    return d.isFinite() ? d : null
  } catch { return null }
}
const text = (v: unknown) => (v == null || String(v).trim() === '' ? null : String(v).trim())
const yearOf = (v: unknown) => { const m = String(v ?? '').match(/\b(19|20)\d{2}\b/); return m ? Number(m[0]) : null }
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** The place a list's Location names: a place on the map by its name, or the site's rest for the site or plant as a whole. */
export function locationPlace(location: string | null, places: PlaceForPool[]): { placed: Placement; placeId: string | null } | null {
  if (!location) return null
  const at = places.find((p) => p.kind !== 'site' && same(p.name, location))
  if (at) return { placed: 'place', placeId: at.id }
  const site = places.find((p) => p.kind === 'site')
  if ((site && same(site.name, location)) || /^(the )?(site|plant|whole plant|plant-wide|plant wide|building|general|shared)$/i.test(location.trim())) return { placed: 'rest', placeId: null }
  return null
}

interface PoolRowLite { documentId: number; ref: string; placed: Placement; placeId: string | null; place: string | null; amount: string }

/**
 * Every machine on the company's asset lists, where it sits, its schedule, plan and energy. With `stored` (the rows of
 * `assets` the lists made), a line that has a row is read wholly from it and its tax years: its name, place, basis, day
 * placed in service, class, schedule, power, load factor, share of hours and maintenance plan. A line with no row is read
 * from the file and says why it has none.
 */
export function machinesOf(files: Array<{ documentId: number; name: string; simulated: boolean; lines: Array<{ ref: string; fields: Record<string, any> }> }>, rows: PoolRowLite[], places: PlaceForPool[], year: number | null, stored?: Map<string, ListRow>): Machine[] {
  const out: Machine[] = []
  const siteId = places.find((p) => p.kind === 'site')?.id ?? null
  for (const f of files) {
    for (const l of f.lines) {
      const fl = l.fields
      const name = String(fl.description ?? '').trim()
      const ref = name
      const mine = rows.filter((r) => r.documentId === f.documentId && r.ref === ref)
      const location = text(fl.place)
      const tag = listTag(f.documentId, l.ref)
      const row = tag ? stored?.get(tag) : undefined
      const energyOf = (kw: Decimal | null, lf: Decimal | null, share: Decimal | null, plan: string | null, planPerYear: string | null) => ({
        plan, planPerYear, kw: kw?.toFixed() ?? null, loadFactor: lf?.toFixed() ?? null, share: share?.toFixed() ?? null,
        kwhPerHour: kw && lf && share ? kw.times(lf).times(share).toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toFixed() : null,
      })
      if (row) {
        // Read from its row: nothing of the file's line is used.
        const years = Number(row.macrsClass.split('-')[0])
        const pooled = mine.reduce((a, r) => a.plus(r.amount), D(0))
        const tableYear = year != null ? row.schedule.find((s) => s.year === year)?.amount ?? null : null
        const dec = (v: string | null) => (v == null ? null : D(v))
        const at = row.placeId ? places.find((p) => p.id === row.placeId)?.name ?? null : null
        out.push({
          from: 'row', assetId: row.assetId, tag: row.tag, held: null, book: TAX_BOOK(row.macrsClass),
          documentId: f.documentId, file: f.name, simulated: f.simulated, ref, name: row.name,
          location: at ?? places.find((p) => p.kind === 'site')?.name ?? null,
          where: mine.length ? 'placed' : 'proposed', placed: row.placeId ? 'place' : 'rest', placeId: row.placeId, place: at,
          basis: row.basis, inService: row.placedInService, recovery: String(years), method: years >= 15 ? '150DB' : '200DB', convention: 'HY',
          // The year's: what its line put in the pool (the list's amount), or its tax year when not placed yet.
          depreciation: mine.length ? pooled.toFixed(2) : tableYear,
          schedule: row.schedule, table: `Table A-1, ${years}-year`, scheduleWhy: row.schedule.length ? null : 'no tax years written',
          matchesTable: mine.length && tableYear != null ? pooled.minus(tableYear).abs().lte('0.01') : null,
          ...energyOf(dec(row.ratedKw), dec(row.loadFactor), dec(row.hoursShare), row.maintenancePlan, row.maintenancePerYear),
        })
        continue
      }
      const stated = fl.depreciation == null ? null : D(fl.depreciation)
      const energy = energyOf(num(fl.power_kw), num(fl.load_factor), num(fl.hours_share), text(fl.maintenance_plan), num(fl.maintenance_year)?.toFixed(2) ?? null)
      const why = stored ? rowOfLine(f.documentId, l, rows, places, siteId) : null
      const named = locationPlace(location, places)
      const where: Machine['where'] = mine.length ? 'placed' : named ? 'proposed' : 'none'
      const at = mine.find((r) => r.placed === 'place') ?? mine[0]
      const placed = at ? at.placed : named?.placed ?? null
      const placeId = at ? at.placeId : named?.placeId ?? null
      const basis = num(fl.basis) ?? D(0)
      const inServiceYear = yearOf(fl.placed)
      const t = tableOf(text(fl.recovery), text(fl.method), text(fl.convention))
      const schedule = 'rates' in t && inServiceYear != null ? scheduleOf(basis, inServiceYear, t.rates) : null
      const dep = stated
      const tableYear = schedule && year != null ? D(schedule.find((s) => s.year === year)?.amount ?? 0) : null
      out.push({
        from: 'file', assetId: null, tag, held: why ? ('why' in why ? why.why : 'no row yet: confirm the list on Records again') : null, book: null,
        documentId: f.documentId, file: f.name, simulated: f.simulated, ref, name, location, where, placed, placeId,
        place: placeId ? places.find((p) => p.id === placeId)?.name ?? null : null,
        basis: basis.toFixed(2), inService: text(fl.placed), recovery: text(fl.recovery), method: text(fl.method), convention: text(fl.convention),
        depreciation: dep ? dep.toFixed(2) : null,
        schedule, table: 'rates' in t ? t.table : null,
        scheduleWhy: 'why' in t ? t.why : inServiceYear == null ? `no year placed in service read (${fl.placed ?? 'none given'})` : null,
        matchesTable: dep && tableYear ? dep.minus(tableYear).abs().lte('0.01') : null,
        ...energy,
      })
    }
  }
  return out
}

// ── the accounts' lines the machines answer to ───────────────────────────────────────────────────────────────────────

const words = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `
/** An accounts' line of depreciation (the asset list splits it by asset). */
export const isDepreciation = (name: string) => / (depreciation) /.test(words(name))
/** An accounts' line of machinery repairs and maintenance (the machines' plans split it between their places). */
export const isMachineRepairs = (name: string) => {
  const w = words(name)
  return / (repairs?|maintenance) /.test(w) && / (machinery|machines?|equipment) /.test(w) && !/ (buildings?|vehicles?|computers?|software) /.test(w)
}

/**
 * The accounts' repairs line split between the places by the machines' plans: each place's (or the site's rest's) part is
 * the line times its machines' planned maintenance over all the plans, to the cent, the cents left over to the largest part,
 * so the parts add up to the line. Null when no machine has a planned cost a year.
 */
export function repairsSplit(amount: Decimal.Value, machines: Machine[]): Array<{ placed: Placement; placeId: string | null; amount: string; plan: string }> | null {
  const planned = machines.filter((m) => m.planPerYear != null && D(m.planPerYear).gt(0) && m.placed != null && m.placed !== 'outside')
  const total = planned.reduce((a, m) => a.plus(m.planPerYear!), D(0))
  if (total.lte(0)) return null
  const groups = new Map<string, { placed: Placement; placeId: string | null; plan: Decimal }>()
  for (const m of planned) {
    const k = m.placed === 'place' ? `p${m.placeId}` : 'rest'
    const g = groups.get(k) ?? groups.set(k, { placed: m.placed === 'place' ? 'place' : 'rest', placeId: m.placed === 'place' ? m.placeId : null, plan: D(0) }).get(k)!
    g.plan = g.plan.plus(m.planPerYear!)
  }
  const line = D(amount)
  const parts = [...groups.values()].map((g) => ({ ...g, amount: line.times(g.plan).div(total).toDecimalPlaces(2, Decimal.ROUND_DOWN) }))
  const left = line.minus(parts.reduce((a, p) => a.plus(p.amount), D(0)))
  const big = parts.reduce((a, p) => (p.plan.gt(a.plan) ? p : a), parts[0])
  big.amount = big.amount.plus(left)
  return parts.map((p) => ({ placed: p.placed, placeId: p.placeId, amount: p.amount.toFixed(2), plan: p.plan.toFixed(2) }))
}

/** A place's machine power: the sum of its machines' kWh an hour of its work, with the working in words. */
export function powerOf(machines: Machine[]): { kwhPerHour: string; working: string; counted: number; left: string[] } | null {
  const counted = machines.filter((m) => m.kwhPerHour != null)
  const left = machines.filter((m) => m.kwhPerHour == null && (m.kw != null || m.loadFactor != null || m.share != null)).map((m) => m.name)
  if (!counted.length) return null
  const total = counted.reduce((a, m) => a.plus(m.kwhPerHour!), D(0))
  const working = counted.map((m) => `${m.name} ${m.kw} kW x ${m.loadFactor} x ${m.share}`).join(' + ')
  return { kwhPerHour: total.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(), working, counted: counted.length, left }
}

// ── loading ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The asset lists read on Records (stated), with their lines, and the accounts files with theirs. */
export async function spendLinesOf(conn: Conn, orgId: number, ws: Workspace): Promise<{
  assets: Array<{ documentId: number; name: string; simulated: boolean; lines: Array<{ ref: string; fields: Record<string, any> }> }>
  accounts: Array<{ documentId: number; name: string; lines: Array<{ ref: string; fields: Record<string, any> }> }>
}> {
  const stated = ws.files.filter((f) => fileState(f) === 'stated' && ['asset_list', 'spend_by_account'].includes(String(f.result.kind.value)))
  const loaded = new Map<number, any[]>()
  // A file loaded with its lines has them; one loaded light is read here (its draft's reading holds them).
  const light = stated.filter((f) => !linesLoaded(f)).map((f) => Number(f.id.replace(/^d/, ''))).filter((n) => Number.isInteger(n))
  if (light.length) {
    for (const r of await q(conn, `SELECT document_id, COALESCE(reading #> '{result,read,lines}', '[]'::jsonb) AS lines FROM document_drafts WHERE org_id = ? AND reading IS NOT NULL AND document_id IN (${light.map(() => '?').join(', ')})`, [orgId, ...light])) {
      loaded.set(Number(r.document_id), typeof r.lines === 'string' ? JSON.parse(r.lines) : r.lines)
    }
  }
  const linesOf = (f: Workspace['files'][number]) => (linesLoaded(f) ? f.result.read.lines : loaded.get(Number(f.id.replace(/^d/, ''))) ?? []) as Array<{ ref: string; fields: Record<string, any> }>
  return {
    assets: stated.filter((f) => f.result.kind.value === 'asset_list').map((f) => ({ documentId: Number(f.id.replace(/^d/, '')), name: f.name, simulated: f.result.read.values.simulated === 'yes', lines: linesOf(f) })),
    accounts: stated.filter((f) => f.result.kind.value === 'spend_by_account').map((f) => ({ documentId: Number(f.id.replace(/^d/, '')), name: f.name, lines: linesOf(f) })),
  }
}

// ── the list's own columns the intake does not read ─────────────────────────────────────────────────────────────────
// The intake reads Form 4562's columns (lib/intake/rules.ts assetRoles). An asset list may say more of each machine: where
// it sits, its power, its maintenance plan. Those are read here from the file's kept bytes, by the row its line came from,
// with the same table reader; a field the reading already holds wins.
const EXTRA: Array<[string, RegExp]> = [
  ['place', /^(location|department|cost cent(er|re)|work cent(er|re)|place)$/],
  ['power_kw', /^(rated power|connected load|power|rated load)( ?\(?kw\)?)?$/],
  ['load_factor', /^(load factor|average load( factor)?)$/],
  ['hours_share', /^(share of (its|the) place'?s hours|share of hours|hours share)$/],
  ['maintenance_plan', /^(maintenance plan|preventive maintenance( plan)?|pm plan|service plan)$/],
  ['maintenance_year', /^(planned maintenance|maintenance plan cost|planned maintenance cost)( a year| per year| \(\$ a year\))?$/],
]
const extraCache = new Map<string, Map<string, Record<string, string>>>()
export function extraColumns(buf: Buffer, name: string): Map<string, Record<string, string>> {
  const t = toTable(buf, name)
  const roles = t.headers.map((h) => EXTRA.find(([, re]) => re.test(h.toLowerCase().replace(/\s+/g, ' ').trim()))?.[0] ?? null)
  const out = new Map<string, Record<string, string>>()
  if (!roles.some(Boolean)) return out
  for (const r of t.rows) {
    const x: Record<string, string> = {}
    t.headers.forEach((h, i) => { const role = roles[i]; const v = String(r.cells[h] ?? '').trim(); if (role && v && !(role in x)) x[role] = v })
    if (Object.keys(x).length) out.set(`${name} row ${r.row}`, x)
  }
  return out
}
export async function withExtras(conn: Conn, orgId: number, f: { documentId: number; name: string; lines: Array<{ ref: string; fields: Record<string, any> }> }) {
  const want = f.lines.some((l) => EXTRA.some(([k]) => l.fields[k] == null))
  if (!want) return f.lines
  const key = `${orgId}:${f.documentId}`
  let extra = extraCache.get(key)
  if (!extra) {
    const [r] = await q(conn, `SELECT bytes FROM document_files WHERE org_id = ? AND document_id = ? LIMIT 1`, [orgId, f.documentId])
    try { extra = r ? extraColumns(Buffer.from(r.bytes), f.name) : new Map() } catch { extra = new Map() }
    if (extraCache.size > 200) extraCache.clear()
    extraCache.set(key, extra)
  }
  return f.lines.map((l) => { const x = extra!.get(l.ref); return x ? { ...l, fields: { ...x, ...l.fields } } : l })
}

/** The asset lists' lines on a workspace loaded for one request, with their own columns the intake does not read. */
export async function addAssetColumns(conn: Conn, orgId: number, ws: Workspace): Promise<void> {
  for (const f of ws.files.filter((x) => x.result.kind.value === 'asset_list' && linesLoaded(x) && x.result.read.lines.length)) {
    f.result.read.lines = await withExtras(conn, orgId, { documentId: Number(f.id.replace(/^d/, '')), name: f.name, lines: f.result.read.lines as any }) as any
  }
}

export async function poolRowsLite(conn: Conn, orgId: number): Promise<Array<PoolRowLite & { name: string }>> {
  return (await q(
    conn,
    `SELECT l.document_id, l.line_ref, l.line_name, l.amount::text AS amount, l.placed, l.cost_center_id, c.center_name
       FROM pool_lines l LEFT JOIN cost_centers c ON c.cost_center_id = l.cost_center_id AND c.org_id = l.org_id
      WHERE l.org_id = ? AND l.ended_at IS NULL ORDER BY l.pool_line_id`,
    [orgId],
  )).map((r) => ({ documentId: Number(r.document_id), ref: String(r.line_ref), name: String(r.line_name), amount: String(r.amount), placed: r.placed as Placement, placeId: r.cost_center_id == null ? null : String(r.cost_center_id), place: r.center_name ?? null }))
}

export async function placesLite(conn: Conn, orgId: number): Promise<PlaceForPool[]> {
  return (await q(conn, `SELECT cost_center_id, center_name, place_kind FROM cost_centers WHERE org_id = ? AND is_active ORDER BY cost_center_id`, [orgId]))
    .map((r) => ({ id: String(r.cost_center_id), name: String(r.center_name), kind: String(r.place_kind), machine: false }))
}

/** One place's machines (or the site's rest's, placeId null), as the map and Forecast read them. */
export interface PlaceMachines {
  placeId: string | null
  place: string
  machines: Machine[]
  /** The year's actuals placed here: the list's depreciation and the accounts' repairs of machinery. */
  depreciation: string
  repairs: string
  /** The machines' planned maintenance a year. */
  planPerYear: string
  /** Its machines' power, kWh an hour of its work, and the place's machine power now. */
  power: ReturnType<typeof powerOf>
  powerNow: string | null
}
export interface MachinesState {
  year: number | null
  files: Array<{ documentId: number; name: string; simulated: boolean }>
  places: PlaceMachines[]
  /** The list's depreciation against the accounts' depreciation line(s) it splits. */
  tie: { list: string; accounts: string | null; gap: string | null; lines: string[] } | null
  /** The accounts' repairs of machinery: the line, where it sits, and the plans that split it. */
  repairs: { line: string; amount: string; plan: string } | null
}

/** Every machine by its place, the year's actuals there and the plan, the depreciation tie and the repairs line. */
export async function machinesState(conn: Conn, orgId: number, ws: Workspace, places?: PlaceForPool[]): Promise<MachinesState | null> {
  const { assets: read, accounts } = await spendLinesOf(conn, orgId, ws)
  if (!read.length) return null
  const assets = await Promise.all(read.map(async (f) => ({ ...f, lines: await withExtras(conn, orgId, f) })))
  // Lists confirmed before rows were kept get theirs on first read (asset-rows.ts); then every machine reads its row.
  await ensureListAssets(conn, orgId, ws)
  const stored = await listRows(conn, orgId)
  const all = places ?? await placesLite(conn, orgId)
  const rows = await poolRowsLite(conn, orgId)
  const year = ws.period?.year ?? null
  const machines = machinesOf(assets, rows, all, year, stored)
  const listTotal = assets.reduce((a, f) => a.plus(f.lines.reduce((b, l) => b.plus(l.fields.depreciation ?? 0), D(0))), D(0))
  // The accounts' depreciation lines the list splits: placed as split in another file, or proposed so (not placed yet).
  // T9: never what a ledger holds as a balance ("Accumulated depreciation"), only a year's cost.
  const cost = (l: { fields: Record<string, any> }) => !notACost(l.fields.type, String(l.fields.name ?? ''))
  const depLines = accounts.flatMap((f) => f.lines.filter((l) => isDepreciation(String(l.fields.name ?? '')) && cost(l)).map((l) => ({ f, l })))
  const accDep = depLines.reduce((a, x) => a.plus(x.l.fields.amount ?? 0), D(0))
  const repairsLines = accounts.flatMap((f) => f.lines.filter((l) => isMachineRepairs(String(l.fields.name ?? '')) && cost(l)).map((l) => ({ f, l })))
  const repairRows = rows.filter((r) => repairsLines.some((x) => x.f.documentId === r.documentId && String(x.l.fields.account ?? x.l.fields.name ?? '').trim() === r.ref))
  const assetRows = rows.filter((r) => assets.some((f) => f.documentId === r.documentId))
  const groups = new Map<string, Machine[]>()
  for (const m of machines) {
    const k = m.placed === 'place' && m.placeId ? m.placeId : m.placed === 'rest' ? 'rest' : 'none'
    ;(groups.get(k) ?? groups.set(k, []).get(k)!).push(m)
  }
  // A place with actuals placed and no machine still shows them (repairs placed whole at one place, say).
  for (const r of [...assetRows, ...repairRows]) {
    const k = r.placed === 'place' && r.placeId ? r.placeId : r.placed === 'rest' ? 'rest' : null
    if (k && !groups.has(k)) groups.set(k, [])
  }
  const siteName = all.find((p) => p.kind === 'site')?.name ?? 'the site'
  const placesOut: PlaceMachines[] = []
  for (const [k, ms] of groups) {
    if (k === 'none') continue
    const placeId = k === 'rest' ? null : k
    const at = (r: PoolRowLite) => (placeId ? r.placed === 'place' && r.placeId === placeId : r.placed === 'rest')
    const nowRow = placeId ? ws.places?.[placeId]?.drivers.find((d) => d.basis === 'hour' && d.label.toLowerCase() === MACHINE_POWER.toLowerCase()) : undefined
    placesOut.push({
      placeId, place: placeId ? all.find((p) => p.id === placeId)?.name ?? placeId : `${siteName}'s rest`, machines: ms,
      depreciation: assetRows.filter(at).reduce((a, r) => a.plus(r.amount), D(0)).toFixed(2),
      repairs: repairRows.filter(at).reduce((a, r) => a.plus(r.amount), D(0)).toFixed(2),
      planPerYear: ms.reduce((a, m) => a.plus(m.planPerYear ?? 0), D(0)).toFixed(2),
      power: placeId ? powerOf(ms) : null,
      powerNow: nowRow?.quantity ?? null,
    })
  }
  const unplaced = groups.get('none')
  if (unplaced?.length) placesOut.push({ placeId: null, place: 'not placed yet', machines: unplaced, depreciation: '0.00', repairs: '0.00', planPerYear: unplaced.reduce((a, m) => a.plus(m.planPerYear ?? 0), D(0)).toFixed(2), power: null, powerNow: null })
  const repairsTotal = repairsLines.reduce((a, x) => a.plus(x.l.fields.amount ?? 0), D(0))
  return {
    year,
    files: assets.map((f) => ({ documentId: f.documentId, name: f.name, simulated: f.simulated })),
    places: placesOut,
    tie: { list: listTotal.toFixed(2), accounts: depLines.length ? accDep.toFixed(2) : null, gap: depLines.length ? listTotal.minus(accDep).toFixed(2) : null, lines: depLines.map((x) => String(x.l.fields.name)) },
    repairs: repairsLines.length ? { line: repairsLines.map((x) => String(x.l.fields.name)).join(', '), amount: repairsTotal.toFixed(2), plan: machines.reduce((a, m) => a.plus(m.planPerYear ?? 0), D(0)).toFixed(2) } : null,
  }
}

// ── the forecast: the plan in place of the year's actuals ───────────────────────────────────────────────────────────

/** A place's machine costs in a forecast year, by the plan, against the reporting year's actuals they replace. */
export interface MachinePlanYear { year: number; depreciation: string; maintenance: string; held: string[] }
export interface MachinePlanPlace {
  placeId: string | null
  place: string
  /** The reporting year's actuals placed here (they leave the pool in every forecast year). */
  actual: { depreciation: string; repairs: string }
  years: MachinePlanYear[]
}

/**
 * Each place's machine costs in each forecast year by the plan: the depreciation Pub 946's table gives each asset that
 * year (none once it is fully depreciated; no purchases are planned), and the machines' planned maintenance. A machine
 * whose schedule cannot be read holds its stated depreciation, and a place whose machines have no plan holds its repairs;
 * each said in `held`.
 */
export function machinePlan(state: MachinesState, years: number[]): MachinePlanPlace[] {
  const out: MachinePlanPlace[] = []
  for (const p of state.places) {
    if (p.place === 'not placed yet') continue
    // Only the machines placed at it: one proposed and not placed yet has no actuals in the pool for its plan to replace.
    const placed = p.machines.filter((m) => m.where === 'placed')
    const planned = placed.filter((m) => m.planPerYear != null)
    out.push({
      placeId: p.placeId, place: p.place, actual: { depreciation: p.depreciation, repairs: p.repairs },
      years: years.map((y) => {
        const held: string[] = []
        let dep = D(0)
        for (const m of placed) {
          if (m.schedule) dep = dep.plus(m.schedule.find((s) => s.year === y)?.amount ?? 0)
          else if (m.depreciation) { dep = dep.plus(m.depreciation); held.push(`${m.name}'s depreciation held at the year's (${m.scheduleWhy})`) }
        }
        let maint = planned.reduce((a, m) => a.plus(m.planPerYear!), D(0))
        if (!planned.length && D(p.repairs).gt(0)) { maint = D(p.repairs); held.push(`no machine here has a maintenance plan: its repairs held at the year's`) }
        return { year: y, depreciation: dep.toFixed(2), maintenance: maint.toFixed(2), held }
      }),
    })
  }
  return out
}

// ── a place's machine power from its machines (a person's click) ────────────────────────────────────────────────────

/**
 * Set a place's Machine power (kWh an hour of its work) to what its machines on the asset list draw: the sum of each
 * machine's rated kW x load factor x its share of the place's hours. It ends the power set before (kept in the history),
 * as any driver edit does, so the step's rate takes it at the Library's electricity price and the site's grid factor.
 */
export async function setMachinePower(conn: Conn, orgId: number, userId: number, placeId: number, ws: Workspace, library: Record<string, Item>): Promise<string> {
  const state = await machinesState(conn, orgId, ws)
  const p = state?.places.find((x) => x.placeId === String(placeId))
  if (!p) throw new PlaceError('No machine on an asset list sits at that place')
  if (!p.power) throw new PlaceError(`No machine at ${p.place} has its rated kW, load factor and share of the place's hours on the asset list`)
  const now = ws.places?.[String(placeId)]?.drivers.find((d) => d.basis === 'hour' && d.label.toLowerCase() === MACHINE_POWER.toLowerCase())
  const item = now?.item && library[now.item.id] ? library[now.item.id] : Object.values(library).find((i) => serviceOfItem(i) === 'electricity')
  if (!item) throw new PlaceError('Electricity is not in the Library: add it with its price first')
  const files = [...new Set(p.machines.map((m) => m.file))].join(', ')
  const simulated = p.machines.some((m) => m.simulated)
  await setDriver(conn, orgId, userId, placeId, {
    basis: 'hour', label: MACHINE_POWER, itemId: item.id, quantity: p.power.kwhPerHour, unit: 'kWh',
    source: `From its ${p.power.counted} machine${p.power.counted === 1 ? '' : 's'} on ${files}: rated kW x load factor x share of its hours, added up`.slice(0, 255),
    sourceKind: simulated ? 'simulated' : 'record',
  }, library)
  return p.power.kwhPerHour
}

/** A list's number as written ($, commas, a fraction like 1/22, a percent), for the rows asset-rows.ts writes. */
export const readNumber = num
