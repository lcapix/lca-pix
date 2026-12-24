// Facility carbon on the books (V2 Phase 4, migrate-213). A utility bill's
// energy lines (a meter's kWh, therms, MMBtu; never its demand or fixed
// charges, which carry no emissions) are multiplied by the factor in force
// on the bill's date for the meter's service and the facility's grid region,
// and posted as carbon-only lines on each source line's account and cost
// centre. The facility inventory reads them by scope, with what is entered
// as kg on a line, stock received (scope 3, category 1: purchased goods) and
// everything that has no factor listed as uncounted with its reason, never
// counted as zero.
//
// Scope 2 is reported both ways, as the GHG Protocol's Scope 2 Guidance asks:
// location-based (the grid's average, eGRID) and market-based (Table 6.3:
// certificates and contracts that pass the quality criteria the records can
// show, then the utility's own rate, then the Green-e residual mix for the
// subregion, else eGRID, flagged). Scope 3 category 1 is counted from stock
// received with its carbon and, for the rest, from spend: a bill line on an
// account a person mapped to a NAICS code, in 2022 dollars by the CPI-U, at
// EPA's supply chain factor (pilot step 4, Phase 12.0, 12.1, 12.3).

import { activityCarbon } from './activity'
import type { GasFamily } from './refrigerants'
import { z } from 'zod'
import { money, toDb, type Money } from '@/lib/exact-money'
import { BooksError, postEntry, type Conn, type LineInput } from '@/lib/ledger/books'
import { co2e, DEFINED_UNITS, EGRID_2023, EGRID_2023_SOURCE, egridPerKwh, EPA_FUELS_2025, EPA_HUB_2025, GWP_AR6, KG_PER_LB } from './factors'
import { GREEN_E_2025, GREEN_E_2025_RESIDUAL } from './green-e'
import { activityLines, inRange, type ActivityLine } from '@/lib/activity/bills'
import { accountIndustries } from './spend'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD')
const decimal = z.union([z.string().regex(/^\d+(\.\d+)?$/, 'a number'), z.number().min(0)])
const s = (v: unknown) => (v === null || v === undefined ? null : String(v))

/** A meter's service as an activity, and its scope (purchased electricity, steam and heat: 2; fuels burned on site: 1). */
export const SERVICE_SCOPE: Readonly<Record<string, { scope: 1 | 2 | 3; category: number | null }>> = {
  electricity: { scope: 2, category: null },
  steam: { scope: 2, category: null },
  heat: { scope: 2, category: null },
  naturalGas: { scope: 1, category: null },
  propane: { scope: 1, category: null },
  fuelOil2: { scope: 1, category: null },
  lpg: { scope: 1, category: null },
  // Water and sewerage are purchased services (category 1); refuse is waste (category 5).
  water: { scope: 3, category: 1 },
  sewerage: { scope: 3, category: 5 },
  refuse: { scope: 3, category: 5 },
}

// ── factors ───────────────────────────────────────────────────────────────

const EGRID_SET = 'EPA eGRID2023 (GHG Emission Factors Hub 2025, Table 6)'
const HUB_SET = 'EPA GHG Emission Factors Hub 2025'
const GREEN_E_SET = 'Green-e 2025 Residual Mix (2023 data)'
export const SPEND_SET = 'EPA Supply Chain GHG Emission Factors v1.3'

/**
 * Seed the published factors once: eGRID2023 by subregion (from 2023), EPA hub
 * 2025 fuels (from 2024), and the Green-e 2025 residual mix by subregion as
 * market-based rates (from 2023). Each set is seeded when the books hold none
 * of it. Returns how many were added.
 */
export async function seedFactors(conn: Conn, orgId: number): Promise<number> {
  let added = 0
  const [has] = await rowsOf(conn, `SELECT COUNT(*)::int AS n FROM ghg_factors WHERE org_id = ? AND basis = 'location'`, [orgId])
  if (has.n === 0) {
    for (const r of EGRID_2023) {
      const g = egridPerKwh(r)
      await conn.query(
        `INSERT INTO ghg_factors (org_id, activity, scope, region_code, unit, co2_kg, ch4_kg, n2o_kg, valid_from, source, source_url, factor_set, gwp_set)
         VALUES (?, 'electricity', 2, ?, 'kWh', ?, ?, ?, '2023-01-01', ?, ?, ?, 'AR6')`,
        [orgId, r.region, toDb(g.co2, 18), toDb(g.ch4, 18), toDb(g.n2o, 18), `${EGRID_2023_SOURCE}: ${r.name}`, EPA_HUB_2025.url, EGRID_SET],
      )
      added++
    }
    // In force from 2023: the hub's September 2023 and June 2024 editions give these six fuels the same figures as its
    // January 2025 one (corpus/factors/epa-hub-2023, epa-hub-2024; R2 gate), so a 2023 bill's fuel is counted too.
    for (const f of EPA_FUELS_2025) {
      await conn.query(
        `INSERT INTO ghg_factors (org_id, activity, scope, region_code, unit, co2_kg, ch4_kg, n2o_kg, valid_from, source, source_url, factor_set, gwp_set)
         VALUES (?, ?, ?, NULL, 'MMBtu', ?, ?, ?, '2023-01-01', ?, ?, ?, 'AR6')`,
        [
          orgId, f.activity, f.scope, f.co2_kg_per_mmbtu, toDb(money(f.ch4_g_per_mmbtu)!.div(1000), 18), toDb(money(f.n2o_g_per_mmbtu)!.div(1000), 18),
          `${EPA_HUB_2025.title}, ${f.table}: ${f.name}`, EPA_HUB_2025.url, HUB_SET,
        ],
      )
      added++
    }
  }
  const [market] = await rowsOf(conn, `SELECT COUNT(*)::int AS n FROM ghg_factors WHERE org_id = ? AND basis = 'market' AND factor_set = ?`, [orgId, GREEN_E_SET])
  if (market.n === 0) {
    for (const r of GREEN_E_2025_RESIDUAL) {
      // lb CO2 per MWh to kg per kWh; CO2 only (Green-e publishes no CH4 or N2O residual rates). The source keeps the rate as
      // Green-e publishes it (the figure is counted at it, and an export cites it); screens show it to one place (LANG-4,
      // tidyNumbers), never the stored record.
      const perKwh = money(r.co2_lb_per_mwh)!.times(money(KG_PER_LB)!).div(1000)
      await conn.query(
        `INSERT INTO ghg_factors (org_id, activity, scope, region_code, unit, co2_kg, valid_from, source, source_url, factor_set, gwp_set, basis)
         VALUES (?, 'electricity', 2, ?, 'kWh', ?, ?, ?, ?, ?, 'AR6', 'market')`,
        [orgId, r.region, toDb(perKwh, 18), GREEN_E_2025.valid_from, `${GREEN_E_2025.title}: ${r.region} ${r.co2_lb_per_mwh} lb CO2/MWh`, GREEN_E_2025.url, GREEN_E_SET],
      )
      added++
    }
  }
  return added
}

export const FactorBody = z
  .object({
    activity: z.string().trim().min(1).max(20),
    scope: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    scope3_category: z.number().int().min(1).max(15).nullable().optional(),
    region_code: z.string().trim().min(1).max(20).nullable().optional(),
    unit: z.string().trim().min(1).max(20),
    co2_kg: decimal.nullable().optional(),
    ch4_kg: decimal.nullable().optional(),
    n2o_kg: decimal.nullable().optional(),
    co2e_kg: decimal.nullable().optional(),
    valid_from: date,
    valid_to: date.nullable().optional(),
    source: z.string().trim().min(1).max(255),
    source_url: z.string().trim().url().max(500).nullable().optional(),
    // Location (the grid's average) or market (a residual mix or a utility's own rate); the set it comes from and its GWPs.
    basis: z.enum(['location', 'market']).optional(),
    factor_set: z.string().trim().min(1).max(120).nullable().optional(),
    gwp_set: z.enum(['AR4', 'AR5', 'AR6']).optional(),
  })
  .strict()

export async function addFactor(conn: Conn, orgId: number, b: z.infer<typeof FactorBody>): Promise<number> {
  const gases = b.co2_kg != null || b.ch4_kg != null || b.n2o_kg != null
  if (gases === (b.co2e_kg != null)) throw new BooksError('A factor is gas by gas (co2_kg, ch4_kg, n2o_kg) or one CO2e figure (co2e_kg), not both or neither.')
  if (gases && b.co2_kg == null) throw new BooksError('A gas-by-gas factor names its CO2.')
  const [r] = await conn.query(
    `INSERT INTO ghg_factors (org_id, activity, scope, scope3_category, region_code, unit, co2_kg, ch4_kg, n2o_kg, co2e_kg, valid_from, valid_to, source, source_url, basis, factor_set, gwp_set)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      orgId, b.activity, b.scope, b.scope3_category ?? null, b.region_code ?? null, b.unit, b.co2_kg ?? null, b.ch4_kg ?? null, b.n2o_kg ?? null,
      b.co2e_kg ?? null, b.valid_from, b.valid_to ?? null, b.source, b.source_url ?? null, b.basis ?? 'location', b.factor_set ?? null, b.gwp_set ?? 'AR6',
    ],
  )
  return Number((r as any).insertId)
}

export const FactorEndBody = z.object({ valid_to: date, reason: z.string().trim().min(1).max(500) }).strict()

/**
 * End a factor on a day, so a newer one (a new eGRID edition, a utility's own
 * rate) can take over the day after. Only the end date changes; the history
 * keeps who ended it, when and why. Null when the factor is not in these books.
 */
export async function endFactor(conn: Conn, orgId: number, userId: number, factorId: number, b: z.infer<typeof FactorEndBody>) {
  const [f] = await rowsOf(conn, `SELECT factor_id, activity, region_code, unit, basis, valid_from::text AS valid_from, valid_to::text AS valid_to, source FROM ghg_factors WHERE org_id = ? AND factor_id = ? FOR UPDATE`, [orgId, factorId])
  if (!f) return null
  if (b.valid_to < String(f.valid_from)) throw new BooksError(`A factor ends on or after it starts (${f.valid_from}).`)
  await conn.query(`UPDATE ghg_factors SET valid_to = ? WHERE org_id = ? AND factor_id = ?`, [b.valid_to, orgId, factorId])
  await conn.query(`INSERT INTO books_events (org_id, user_id, action, subject_id, reason, details) VALUES (?, ?, 'factor.ended', ?, ?, ?::jsonb)`, [
    orgId, userId, factorId, b.reason, JSON.stringify({ activity: f.activity, region_code: f.region_code, unit: f.unit, basis: f.basis, source: f.source, was: f.valid_to, valid_to: b.valid_to }),
  ])
  return (await factors(conn, orgId)).find((x) => x.factor_id === factorId)!
}

export interface Factor {
  factor_id: number
  activity: string
  scope: 1 | 2 | 3
  scope3_category: number | null
  region_code: string | null
  unit: string
  valid_from: string
  valid_to: string | null
  source: string
  basis: 'location' | 'market'
  factor_set: string | null
  gwp_set: 'AR4' | 'AR5' | 'AR6'
  per_unit: Money
}

export async function listFactors(conn: Conn, orgId: number): Promise<Array<Omit<Factor, 'per_unit'> & { kg_co2e_per_unit: string; gases: Record<string, string | null> }>> {
  return (await factors(conn, orgId)).map((f) => ({ ...f, per_unit: undefined, kg_co2e_per_unit: toDb(f.per_unit, 12)!, gases: (f as any).gases })) as any
}

/** The organisation's factors, each with its kg CO2e per unit at AR6. */
export async function factors(conn: Conn, orgId: number): Promise<Factor[]> {
  const rows = await rowsOf(
    conn,
    `SELECT factor_id, activity, scope, scope3_category, region_code, unit, co2_kg, ch4_kg, n2o_kg, co2e_kg, valid_from::text AS valid_from, valid_to::text AS valid_to, source,
            basis, factor_set, gwp_set
       FROM ghg_factors WHERE org_id = ? ORDER BY basis, activity, region_code NULLS LAST, valid_from`,
    [orgId],
  )
  return rows.map((r) => ({
    factor_id: Number(r.factor_id),
    activity: String(r.activity),
    scope: Number(r.scope) as 1 | 2 | 3,
    scope3_category: r.scope3_category === null ? null : Number(r.scope3_category),
    region_code: s(r.region_code),
    unit: String(r.unit),
    valid_from: String(r.valid_from),
    valid_to: s(r.valid_to),
    source: String(r.source),
    basis: String(r.basis ?? 'location') as 'location' | 'market',
    factor_set: s(r.factor_set),
    gwp_set: String(r.gwp_set ?? 'AR6') as 'AR4' | 'AR5' | 'AR6',
    gases: { co2_kg: s(r.co2_kg), ch4_kg: s(r.ch4_kg), n2o_kg: s(r.n2o_kg), co2e_kg: s(r.co2e_kg) },
    per_unit: r.co2e_kg !== null ? money(String(r.co2e_kg))! : co2e({ co2: s(r.co2_kg), ch4: s(r.ch4_kg), n2o: s(r.n2o_kg) }),
  }))
}

/** A quantity as the factor's unit: the same unit, a unit by definition, or by the fuel's EPA heat content. Null when none applies. */
export function inFactorUnit(qty: Money, unit: string, f: Factor): Money | null {
  if (unit === f.unit) return qty
  const d = DEFINED_UNITS[unit]
  if (d && d.to === f.unit) return qty.times(money(d.factor)!)
  if (f.unit === 'MMBtu') {
    const heat = EPA_FUELS_2025.find((x) => x.activity === f.activity)?.heat_content[unit]
    if (heat) return qty.times(money(heat)!)
  }
  return null
}

/** A factor set's edition as a person names it: "EPA eGRID2023", "EPA GHG Emission Factors Hub 2025". */
export const editionOf = (f: Pick<Factor, 'factor_set' | 'source'>) => (f.factor_set ?? f.source).split(' (')[0]

/** Days from a day to a factor's time in force (0 when in force). */
function daysOff(f: Pick<Factor, 'valid_from' | 'valid_to'>, day: string): number {
  const d = Date.parse(day)
  if (f.valid_from > day) return (Date.parse(f.valid_from) - d) / 86400000
  if (f.valid_to !== null && f.valid_to < day) return (d - Date.parse(f.valid_to)) / 86400000
  return 0
}

/**
 * The factor for a line, or why there is none. With no edition in force on the line's day (a 2021 bill; the books load
 * eGRID2023 and the 2025 hub, in force from 2023), the nearest edition loaded stands in, and says so in `nearest`
 * (her rule, 2026-12-11: nearest edition, labelled, rather than loading each year's edition).
 */
export function pick(all: Factor[], line: { activity: string; region: string | null; unit: string; day: string }): { factor: Factor; qtyFactor: (q: Money) => Money; nearest?: string } | { reason: string } {
  const scoped = SERVICE_SCOPE[line.activity]
  if (!scoped) return { reason: `${line.activity} has no scope in these books` }
  // Location-based: a market rate (a residual mix, a utility's own rate) never stands in for the grid's average.
  const inForce = all.filter((f) => f.basis === 'location' && f.activity === line.activity && f.valid_from <= line.day && (f.valid_to === null || f.valid_to >= line.day))
  if (line.activity === 'electricity' && !line.region) return { reason: "the facility has no grid region (an eGRID subregion such as RFCW): set it to count its electricity" }
  const regional = inForce.filter((f) => f.region_code === line.region)
  let candidates = regional.length ? regional : inForce.filter((f) => f.region_code === null)
  let nearest: string | undefined
  if (!candidates.length) {
    const loaded = all.filter((f) => f.basis === 'location' && f.activity === line.activity)
    const own = loaded.filter((f) => f.region_code === line.region)
    const pool = own.length ? own : loaded.filter((f) => f.region_code === null)
    const gap = Math.min(...pool.map((f) => daysOff(f, line.day)))
    candidates = pool.filter((f) => daysOff(f, line.day) === gap)
    if (candidates.length) nearest = `${editionOf(candidates[0])}, the nearest edition loaded (none in force on ${line.day})`
  }
  if (!candidates.length) return { reason: `no ${line.activity} factor in force on ${line.day}${line.region ? ` for ${line.region}` : ''}` }
  for (const f of candidates) {
    if (inFactorUnit(money(1)!, line.unit, f) !== null) return { factor: f, qtyFactor: (q) => inFactorUnit(q, line.unit, f)!, ...(nearest ? { nearest } : {}) }
  }
  return { reason: `the bill reads in ${line.unit}; the ${line.activity} factor is per ${candidates[0].unit}, and no published conversion links them` }
}

// ── the run ───────────────────────────────────────────────────────────────
// ACT-1 and PER-2 (Stage 3): the run reads bill lines as activity (lib/activity/bills.ts), journal entry or not, and
// counts each by its service period, split by days across months: one live posting per bill line per month. It writes
// a carbon entry in the ledger only for bills that are in it (a company that keeps its books in LCAPIX, or reads its
// ERP's into it); a company that keeps its books elsewhere has its carbon with no entry.

/** The day a month's share is counted on: the later of the month's first day and the service period's (or bill's) first. */
const countedOn = (l: ActivityLine, month: string) => {
  const first = `${month}-01`
  const start = l.service_start ?? l.bill_date
  return start > first ? start : first
}

/** The live postings of these bill lines that count in the range, by line and month. */
async function livePostings(conn: Conn, orgId: number, lineIds: number[], from: string, to: string) {
  const rows = await rowsOf(
    conn,
    `SELECT posting_id, bill_line_id, to_char(period_month, 'YYYY-MM') AS month, factor_id, quantity::text AS quantity, kg_co2e::text AS kg_co2e, carbon_line_id
       FROM emission_postings
      WHERE org_id = ? AND reversed_by_run_id IS NULL AND bill_line_id = ANY(?::integer[]) AND period_month BETWEEN date_trunc('month', ?::date)::date AND ?::date`,
    [orgId, lineIds, from, to],
  )
  const out = new Map<number, Map<string, any>>()
  for (const r of rows) {
    const id = Number(r.bill_line_id)
    if (!out.has(id)) out.set(id, new Map())
    out.get(id)!.set(String(r.month), r)
  }
  return out
}

// ── spend-based scope 3, category 1 ──────────────────────────────────────

/** Meter services whose bills are scope 1 or 2: none of their lines is also counted from spend. */
const ENERGY_SERVICES = Object.entries(SERVICE_SCOPE).filter(([, v]) => v.scope !== 3).map(([k]) => k)
const CPI = 'CUUR0000SA0'

/** A year's dollars in the spend factors' 2022 dollars, by the CPI-U annual averages: amount x CPI(2022) / CPI(year). Null when a year has no average yet. */
export function toUsd2022(amount: Money, year: number, cpi: ReadonlyMap<number, Money>): Money | null {
  const base = cpi.get(2022)
  const then = cpi.get(year)
  if (!base || !then) return null
  return amount.times(base).div(then).toDecimalPlaces(6)
}

/** The organisation's factor for a NAICS code's spend, made from the reference table the first time it is used. */
async function spendFactor(conn: Conn, orgId: number, naics: string): Promise<Factor | null> {
  const activity = `spend:${naics}`
  const have = (await factors(conn, orgId)).find((f) => f.activity === activity)
  if (have) return have
  const [sf] = await rowsOf(conn, `SELECT naics_code, naics_title, kg_per_usd::text AS kg FROM spend_factors WHERE naics_code = ?`, [naics])
  if (!sf) return null
  await conn.query(
    `INSERT INTO ghg_factors (org_id, activity, scope, scope3_category, region_code, unit, co2e_kg, valid_from, source, source_url, factor_set, gwp_set)
     VALUES (?, ?, 3, 1, NULL, 'USD2022', ?, '2022-01-01', ?, 'https://pasteur.epa.gov/uploads/10.23719/1531143/', ?, 'AR5')`,
    [orgId, activity, String(sf.kg), `${SPEND_SET}, NAICS ${naics} ${String(sf.naics_title)}, with margins (kg CO2e per 2022 USD, purchaser price)`.slice(0, 255), SPEND_SET],
  )
  return (await factors(conn, orgId)).find((f) => f.activity === activity) ?? null
}

export const EmissionRunBody = z.object({ period_from: date, period_to: date, override_reason: z.string().trim().min(1).max(500).optional() }).strict()

/** A count stated in these units (or with none) is pieces. */
const PIECES = ['piece', 'pieces', 'pc', 'pcs', 'each', 'ea', 'unit', 'units']

/**
 * LNK-4: the factor an item has for a unit on a day, the most specific first (a supplier's, an industry's, a global
 * one, a proxy), as the item's history holds it (S6). Its scope is the factor's own (an energy item's is 1 or 2).
 */
async function itemFactor(conn: Conn, orgId: number, itemId: number, unit: string | null, day: string): Promise<Factor | null> {
  const piece = unit == null || PIECES.includes(unit.trim().toLowerCase())
  const [r] = await rowsOf(
    conn,
    `SELECT g.factor_id, g.activity, g.scope, g.scope3_category, g.region_code, g.unit, g.co2e_kg::text AS co2e_kg, g.co2_kg::text AS co2_kg, g.ch4_kg::text AS ch4_kg,
            g.n2o_kg::text AS n2o_kg, g.valid_from::text AS valid_from, g.valid_to::text AS valid_to, g.source, g.factor_set, g.gwp_set, l.rule, s.item_name
       FROM item_factors l
       JOIN ghg_factors g ON g.factor_id = l.factor_id AND g.org_id = l.org_id
       JOIN stock_items s ON s.item_id = l.item_id AND s.org_id = l.org_id
      WHERE l.org_id = ? AND l.item_id = ? AND (g.unit = ? OR (?::boolean AND lower(g.unit COLLATE "C") = ANY(?::text[])))
        AND (g.valid_from IS NULL OR g.valid_from <= ?::date) AND (g.valid_to IS NULL OR g.valid_to >= ?::date)
      ORDER BY CASE l.rule WHEN 'supplier' THEN 1 WHEN 'industry' THEN 2 WHEN 'global' THEN 3 ELSE 4 END, g.valid_from DESC NULLS LAST, g.factor_id DESC
      LIMIT 1`,
    [orgId, itemId, unit ?? '', piece, PIECES, day, day],
  )
  if (!r) return null
  const per = r.co2e_kg !== null ? money(String(r.co2e_kg))! : co2e({ co2: s(r.co2_kg), ch4: s(r.ch4_kg), n2o: s(r.n2o_kg) })
  return {
    factor_id: Number(r.factor_id), activity: String(r.activity), scope: (Number(r.scope) || 3) as 1 | 2 | 3,
    scope3_category: r.scope == null || Number(r.scope) === 3 ? (r.scope3_category == null ? 1 : Number(r.scope3_category)) : null,
    region_code: r.region_code ?? null, unit: String(r.unit), valid_from: String(r.valid_from ?? ''), valid_to: r.valid_to ?? null,
    source: `${r.source} (${r.rule} factor for ${r.item_name})`, basis: 'location', factor_set: r.factor_set ?? null,
    gwp_set: (['AR4', 'AR5', 'AR6'].includes(String(r.gwp_set)) ? String(r.gwp_set) : 'AR6') as Factor['gwp_set'], per_unit: per,
  }
}

interface Posting { line: ActivityLine; month: string; factor: Factor; activity: string; qty: Money; kg: Money; memo: string }
interface Reversal { line: ActivityLine; month: string; posting_id: number; kg: Money; ledgered: boolean; memo: string }

/**
 * Count a period's activity as carbon: each bill line's share of each month in the period, at the factor in force then
 * for the meter's service and the site's grid region; spend on accounts mapped to a NAICS code for the rest. One live
 * posting per bill line per month; repeating a run posts nothing twice. A voided bill's carbon is taken back. FB-1: a
 * posting whose factor is no longer the one that applies (the site's grid region changed), or whose month share is not
 * the one its service period gives (a posting made before PER-2, dated by the bill), is taken back, marked reversed by
 * this run, and posted again.
 */
export async function runEmissions(conn: Conn, orgId: number, userId: number, b: z.infer<typeof EmissionRunBody>) {
  if (b.period_from > b.period_to) throw new BooksError('The period ends before it starts.')
  await seedFactors(conn, orgId)
  const all = await factors(conn, orgId)
  const range = (m: string) => inRange(m, b.period_from, b.period_to)
  const every = await activityLines(conn, orgId, { from: b.period_from, to: b.period_to, withPostings: true })
  const live = await livePostings(conn, orgId, every.map((l) => l.bill_line_id), b.period_from, b.period_to)
  const postings: Posting[] = []
  const reversals: Reversal[] = []
  const reposted: Array<{ source_line_id: number | null; bill_line_id: number; month: string; bill_number: string; line_no: number; was_kg: string; was_factor_id: number }> = []
  const uncounted: Array<{ source_line_id: number | null; bill_line_id: number; bill_number: string; line_no: number; activity: string; quantity: string; unit: string; reason: string }> = []
  const asEntered: number[] = []
  const takeBack = (l: ActivityLine, month: string, done: any, memo: string) =>
    reversals.push({ line: l, month, posting_id: Number(done.posting_id), kg: money(String(done.kg_co2e))!.negated(), ledgered: done.carbon_line_id != null, memo: memo.slice(0, 500) })
  const sameQty = (a: Money, b: unknown) => a.toDecimalPlaces(6).eq(money(String(b))!)
  // A share posted while the bill had no journal entry, whose bill is in the ledger now (books turned on in LCAPIX):
  // posted again, so the carbon entry is written.
  const unledgered = (l: ActivityLine, done: any) => l.entry_id != null && done.carbon_line_id == null && !money(String(done.kg_co2e))!.isZero()

  // Energy: a meter's energy lines with a quantity.
  const energy = every.filter((l) => l.meter_id != null && l.charge_type === 'energy' && l.quantity != null && l.service_kind)
  for (const l of energy) {
    const mine = live.get(l.bill_line_id) ?? new Map<string, any>()
    const activity = l.service_kind!
    if (l.is_void) {
      for (const [m, done] of mine) takeBack(l, m, done, `Bill ${l.bill_number} was voided: its carbon taken back`)
      continue
    }
    if (l.entered_kg !== null) {
      if (!mine.size) asEntered.push(l.journal_line_id ?? l.bill_line_id)
      continue
    }
    const wanted = new Set<string>()
    const notCounted: { qty: Money; reason: string } = { qty: money(0)!, reason: '' }
    // Stage 4 gate: a line's carbon is rounded once, not once a month. Each month's kg is the line's running quantity
    // through that month at the factor, rounded, less the same through the month before, so a line's months add up to
    // its whole quantity x factor to the gram (TT0355's 6,520 MMBtu of gas over twelve months: 346,305.236 kg, not .238).
    const through = new Map<string, Money>()
    let running = money(0)!
    for (const x of l.months) { running = running.plus(money(x.quantity ?? '0')!); through.set(x.month, running) }
    for (const p of l.months.filter((x) => range(x.month))) {
      wanted.add(p.month)
      const done = mine.get(p.month)
      const got = pick(all, { activity, region: l.region, unit: l.unit!, day: countedOn(l, p.month) })
      if ('reason' in got) {
        // A share posted before keeps its posting when nothing counts it now; one never posted is uncounted, with why.
        if (!done) { notCounted.qty = notCounted.qty.plus(money(p.quantity!)!); notCounted.reason = got.reason }
        continue
      }
      const qty = got.qtyFactor(money(p.quantity!)!)
      if (done) {
        const sameQ = sameQty(qty, done.quantity)
        if (Number(done.factor_id) === got.factor.factor_id && sameQ && !unledgered(l, done)) continue
        const was = all.find((f) => f.factor_id === Number(done.factor_id))
        const why = Number(done.factor_id) !== got.factor.factor_id
          ? `re-posted at the factor that now applies: ${String(done.kg_co2e)} kg CO2e at ${was ? `${was.source}${was.region_code ? `, ${was.region_code}` : ''}` : `factor ${done.factor_id}`} taken back`
          : !sameQ
            ? `counted by its service period: ${String(done.kg_co2e)} kg CO2e for ${p.month} taken back`
            : `the bill is in the books now: ${String(done.kg_co2e)} kg CO2e posted again with its carbon entry`
        takeBack(l, p.month, done, `Bill ${l.bill_number} line ${l.line_no}, ${p.month}, ${why}`)
        reposted.push({ source_line_id: l.journal_line_id, bill_line_id: l.bill_line_id, month: p.month, bill_number: l.bill_number, line_no: l.line_no, was_kg: String(done.kg_co2e), was_factor_id: Number(done.factor_id) })
      }
      const upTo = through.get(p.month)!, before = upTo.minus(money(p.quantity!)!)
      const kgAt = (q: Money) => got.qtyFactor(q).times(got.factor.per_unit).toDecimalPlaces(3)
      const kg = kgAt(upTo).minus(kgAt(before)).times(l.credit ? -1 : 1)
      const memo = `${activity}, bill ${l.bill_number} line ${l.line_no}, ${p.month} (${p.days} of ${p.of} days): ${p.quantity} ${l.unit} x ${toDb(got.factor.per_unit, 8)} kg CO2e/${got.factor.unit} (${got.factor.source}; ${GWP_AR6.source})`
      postings.push({ line: l, month: p.month, factor: got.factor, activity, qty, kg, memo: memo.slice(0, 500) })
    }
    // A share counted in a month its service period does not reach (a posting dated by the bill) is taken back.
    for (const [m, done] of mine) if (!wanted.has(m)) takeBack(l, m, done, `Bill ${l.bill_number} line ${l.line_no}: counted by its service period, ${String(done.kg_co2e)} kg CO2e for ${m} taken back`)
    if (!notCounted.qty.isZero()) uncounted.push({ source_line_id: l.journal_line_id, bill_line_id: l.bill_line_id, bill_number: l.bill_number, line_no: l.line_no, activity, quantity: toDb(notCounted.qty, 6)!.replace(/\.?0+$/, ''), unit: l.unit!, reason: notCounted.reason })
  }

  // LNK-4: a purchase line that names an item (S8) is counted at the item's factor in force on the bill's date for the
  // line's unit (a count with no unit is pieces), in the scope the factor is for (scope 3, category 1, for goods). Only
  // lines on an expense account: goods into stock are counted when received (their stock moves), not twice. A line whose
  // item has no factor for its unit is counted from its spend, below, as secondary data.
  const expense = new Set((await rowsOf(conn, `SELECT account_id FROM gl_accounts WHERE org_id = ? AND account_type = 'expense'`, [orgId])).map((r) => Number(r.account_id)))
  const byItem = new Set<number>()
  for (const l of every.filter((x) => x.item_id != null && x.meter_id == null && x.entered_kg === null && x.quantity != null && expense.has(x.account_id))) {
    const factor = await itemFactor(conn, orgId, l.item_id!, l.unit, l.bill_date)
    if (!factor) continue
    byItem.add(l.bill_line_id)
    const mine = live.get(l.bill_line_id) ?? new Map<string, any>()
    if (l.is_void) {
      for (const [m, done] of mine) if (!reversals.some((r) => r.posting_id === Number(done.posting_id))) takeBack(l, m, done, `Bill ${l.bill_number} was voided: its carbon taken back`)
      continue
    }
    const wanted = new Set<string>()
    for (const p of l.months.filter((x) => range(x.month) && x.quantity != null)) {
      wanted.add(p.month)
      const qty = money(p.quantity!)!
      const done = mine.get(p.month)
      if (done && Number(done.factor_id) === factor.factor_id && sameQty(qty, done.quantity) && !unledgered(l, done)) continue
      if (done) takeBack(l, p.month, done, `Bill ${l.bill_number} line ${l.line_no}, ${p.month}: counted at its item's factor, ${String(done.kg_co2e)} kg CO2e taken back`)
      const kg = qty.times(factor.per_unit).toDecimalPlaces(3).times(l.credit ? -1 : 1)
      const memo = `bought, bill ${l.bill_number} line ${l.line_no}, ${p.month}: ${p.quantity} ${l.unit ?? 'pieces (no unit stated)'} x ${toDb(factor.per_unit, 8)} kg CO2e/${factor.unit} (${factor.source})`
      postings.push({ line: l, month: p.month, factor, activity: `item:${l.item_id}`, qty, kg, memo: memo.slice(0, 500) })
    }
    for (const [m, done] of mine) if (!wanted.has(m)) takeBack(l, m, done, `Bill ${l.bill_number} line ${l.line_no}: ${String(done.kg_co2e)} kg CO2e for ${m} taken back`)
  }

  // Spend, for bill lines on an account mapped to a NAICS code: in 2022 dollars by the CPI-U, at EPA's factor. Secondary
  // data (LNK-4): an industry average per dollar, the fallback for a purchase whose item has no factor.
  // The industry a person set for the account, else the account's default (G3-2).
  const industries = await accountIndustries(conn, orgId)
  const naicsOf = new Map<number, string>([...industries].map(([id, x]) => [id, x.naics]))
  const cpi = new Map<number, Money>(
    (await rowsOf(conn, `SELECT year, value::text AS value FROM price_indexes WHERE series_id = ?`, [CPI])).map((r) => [Number(r.year), money(String(r.value))!]),
  )
  // An account's default industry (G3-2) counts purchases, not a meter's bills: what a meter's bill does not count by its
  // activity is left to an industry a person sets.
  const spend = every.filter((l) => l.entered_kg === null && naicsOf.has(l.account_id) && !(l.meter_id != null && industries.get(l.account_id)!.isDefault) && !byItem.has(l.bill_line_id) && !(l.service_kind && ENERGY_SERVICES.includes(l.service_kind)) && !postings.some((p) => p.line.bill_line_id === l.bill_line_id))
  for (const l of spend) {
    const mine = live.get(l.bill_line_id) ?? new Map<string, any>()
    const naics = naicsOf.get(l.account_id)!
    if (l.is_void) {
      for (const [m, done] of mine) if (!reversals.some((r) => r.posting_id === Number(done.posting_id))) takeBack(l, m, done, `Bill ${l.bill_number} was voided: its carbon taken back`)
      continue
    }
    // An energy line on a scope 3 service (water, say) the activity factors already count is not counted again.
    if (energy.some((e) => e.bill_line_id === l.bill_line_id) && !uncounted.some((u) => u.bill_line_id === l.bill_line_id) && mine.size) continue
    const what = { source_line_id: l.journal_line_id, bill_line_id: l.bill_line_id, bill_number: l.bill_number, line_no: l.line_no, activity: `spend:${naics}`, quantity: l.amount, unit: l.currency }
    if (l.currency !== 'USD') {
      uncounted.push({ ...what, reason: `in ${l.currency}: the spend factors are per US dollar, and these books keep no exchange rates` })
      continue
    }
    const factor = await spendFactor(conn, orgId, naics)
    if (!factor) {
      uncounted.push({ ...what, reason: `NAICS ${naics} has no factor in EPA's supply chain set` })
      continue
    }
    const wanted = new Set<string>()
    let missingYear: number | null = null
    for (const p of l.months.filter((x) => range(x.month))) {
      const year = Number(p.month.slice(0, 4))
      const usd2022 = toUsd2022(money(p.amount)!, year, cpi)
      if (!usd2022) { missingYear = year; continue }
      wanted.add(p.month)
      const done = mine.get(p.month)
      if (done && Number(done.factor_id) === factor.factor_id && sameQty(usd2022, done.quantity) && !unledgered(l, done)) continue
      if (done) takeBack(l, p.month, done, `Bill ${l.bill_number} line ${l.line_no}, ${p.month}: ${unledgered(l, done) && sameQty(usd2022, done.quantity) ? 'the bill is in the books now, posted again with its carbon entry' : 'counted by its service period'}, ${String(done.kg_co2e)} kg CO2e taken back`)
      const kg = usd2022.times(factor.per_unit).toDecimalPlaces(3).times(l.credit ? -1 : 1)
      const memo = `secondary (spend-based): spend on NAICS ${naics}${industries.get(l.account_id)?.isDefault ? " (the account's default)" : ''}, bill ${l.bill_number} line ${l.line_no}, ${p.month}: ${p.amount} USD of ${year} = ${toDb(usd2022, 2)} 2022 USD (CPI-U ${toDb(cpi.get(2022)!, 3)}/${toDb(cpi.get(year)!, 3)}) x ${toDb(factor.per_unit, 6)} kg CO2e/USD (${factor.source}; AR5)`
      postings.push({ line: l, month: p.month, factor, activity: `spend:${naics}`, qty: usd2022, kg, memo: memo.slice(0, 500) })
    }
    for (const [m, done] of mine) if (!wanted.has(m) && missingYear == null) takeBack(l, m, done, `Bill ${l.bill_number} line ${l.line_no}: counted by its service period, ${String(done.kg_co2e)} kg CO2e for ${m} taken back`)
    if (missingYear != null && !wanted.size) {
      uncounted.push({ ...what, reason: `no CPI-U annual average for ${missingYear} in these books yet (BLS publishes a year's average in January)` })
      continue
    }
    // A line the activity factors could not count is counted from its spend instead.
    const i = uncounted.findIndex((u) => u.bill_line_id === l.bill_line_id && !u.activity.startsWith('spend:'))
    if (i >= 0 && wanted.size) uncounted.splice(i, 1)
  }

  // The ledger: a carbon entry for what is in it (bills with a journal entry), none for activity kept elsewhere.
  const onLedger = postings.filter((p) => p.line.entry_id != null && !p.kg.isZero())
  const backOnLedger = reversals.filter((r) => r.ledgered && !r.kg.isZero())
  const entryLines: LineInput[] = [
    // Carbon goes where the bill line went: its account, cost centre and job.
    ...onLedger.map((p) => ({ accountId: p.line.account_id, costCenterId: p.line.cost_center_id, jobId: p.line.job_id, kgCo2e: p.kg.toNumber(), memo: p.memo })),
    ...backOnLedger.map((r) => ({ accountId: r.line.account_id, costCenterId: r.line.cost_center_id, jobId: r.line.job_id, kgCo2e: r.kg.toNumber(), memo: r.memo })),
  ]
  const [run] = await conn.query(`INSERT INTO emission_runs (org_id, period_from, period_to, result, created_by) VALUES (?, ?, ?, '{}', ?)`, [orgId, b.period_from, b.period_to, userId])
  const runId = Number((run as any).insertId)
  let entryId: number | null = null
  let lineIds: number[] = []
  if (entryLines.length) {
    entryId = await postEntry(conn, orgId, { postingDate: b.period_to, memo: `Emissions, ${b.period_from} to ${b.period_to} (run ${runId})${reposted.length ? `: ${reposted.length} bill line${reposted.length === 1 ? '' : 's'} re-posted at the factor that now applies` : ''}`, lines: entryLines })
    lineIds = (await rowsOf(conn, `SELECT line_id FROM journal_lines WHERE entry_id = ? AND org_id = ? ORDER BY line_id`, [entryId, orgId])).map((r) => Number(r.line_id))
  }
  // Reversed first: a line's new posting is its only live one for the month (one live posting per line and month).
  for (const r of reversals) await conn.query(`UPDATE emission_postings SET reversed_by_run_id = ? WHERE posting_id = ? AND org_id = ?`, [runId, r.posting_id, orgId])
  let i = 0
  for (const p of postings) {
    const carbonLine = p.line.entry_id != null && !p.kg.isZero() ? lineIds[i++] ?? null : null
    await conn.query(
      `INSERT INTO emission_postings (org_id, run_id, source_line_id, bill_line_id, period_month, factor_id, scope, scope3_category, activity, quantity, unit, kg_co2e, carbon_line_id)
       VALUES (?, ?, ?, ?, ?::date, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [orgId, runId, p.line.journal_line_id, p.line.bill_line_id, `${p.month}-01`, p.factor.factor_id, p.factor.scope, p.factor.scope3_category, p.activity, toDb(p.qty, 6), p.factor.unit, toDb(p.kg, 3), carbonLine],
    )
  }
  const byScope = new Map<string, Money>()
  for (const p of postings) {
    const k = p.factor.scope === 3 ? `3.${p.factor.scope3_category}` : String(p.factor.scope)
    byScope.set(k, (byScope.get(k) ?? money(0)!).plus(p.kg))
  }
  const result = {
    posted: postings.map((p) => ({ source_line_id: p.line.journal_line_id, bill_line_id: p.line.bill_line_id, month: p.month, activity: p.activity, scope: p.factor.scope, quantity: toDb(p.qty, 6), unit: p.factor.unit, factor_id: p.factor.factor_id, kg_co2e: toDb(p.kg, 3) })),
    by_scope: Object.fromEntries([...byScope.entries()].map(([k, v]) => [k, toDb(v, 3)])),
    reversed: reversals.map((r) => ({ source_line_id: r.line.journal_line_id, bill_line_id: r.line.bill_line_id, month: r.month, kg_co2e: toDb(r.kg, 3) })),
    reposted,
    as_entered: asEntered,
    uncounted,
  }
  await conn.query(`UPDATE emission_runs SET entry_id = ?, result = ? WHERE run_id = ? AND org_id = ?`, [entryId, JSON.stringify(result), runId, orgId])
  return { run_id: runId, entry_id: entryId, period_from: b.period_from, period_to: b.period_to, ...result }
}

/**
 * The calendar years a facility's bills count in: every year a service period reaches (or the bill date's, with none),
 * and every year a live posting counts in (so a share moved out of a year is taken back).
 */
export async function facilityYears(conn: Conn, orgId: number, facilityId: number | null): Promise<number[]> {
  const rows = await rowsOf(
    conn,
    `SELECT DISTINCT y FROM (
       SELECT generate_series(extract(year FROM coalesce(b.service_start, b.bill_date))::int, extract(year FROM coalesce(b.service_end, b.bill_date))::int) AS y
         FROM bills b JOIN meters m ON m.meter_id = b.meter_id AND m.org_id = b.org_id
        WHERE b.org_id = ? AND (?::integer IS NULL OR m.facility_id = ?::integer)
       UNION
       SELECT extract(year FROM p.period_month)::int FROM emission_postings p
         JOIN bill_lines bl ON bl.bill_line_id = p.bill_line_id AND bl.org_id = p.org_id
         JOIN bills b ON b.bill_id = bl.bill_id AND b.org_id = bl.org_id
         JOIN meters m ON m.meter_id = b.meter_id AND m.org_id = b.org_id
        WHERE p.org_id = ? AND p.reversed_by_run_id IS NULL AND (?::integer IS NULL OR m.facility_id = ?::integer)) t ORDER BY y`,
    [orgId, facilityId, facilityId, orgId, facilityId, facilityId],
  )
  return rows.map((r) => Number(r.y))
}

/**
 * FB-1: after a site's grid region changes, every year the site has energy bills in is run again: lines waiting for a
 * factor are counted, and lines posted at the old region's factor are taken back and posted at the new one. `also` adds
 * years to run (the workspace's site year). One run a year, oldest first; repeat-safe.
 */
export async function runFacilityYears(conn: Conn, orgId: number, userId: number, facilityId: number, also: number[] = []) {
  const years = new Set<number>([...also, ...(await facilityYears(conn, orgId, facilityId))])
  const runs = []
  for (const y of [...years].sort()) runs.push(await runEmissions(conn, orgId, userId, { period_from: `${y}-01-01`, period_to: `${y}-12-31` }))
  return runs
}

export async function listEmissionRuns(conn: Conn, orgId: number) {
  const rows = await rowsOf(
    conn,
    `SELECT run_id, period_from::text AS period_from, period_to::text AS period_to, entry_id, result, created_at FROM emission_runs WHERE org_id = ? ORDER BY run_id DESC LIMIT 200`,
    [orgId],
  )
  return rows.map((r) => ({ run_id: Number(r.run_id), period_from: String(r.period_from), period_to: String(r.period_to), entry_id: r.entry_id === null ? null : Number(r.entry_id), created_at: r.created_at, ...(typeof r.result === 'string' ? JSON.parse(r.result) : r.result) }))
}

// ── the facility inventory ────────────────────────────────────────────────

// ── market-based scope 2 ──────────────────────────────────────────────────

export const InstrumentBody = z
  .object({
    facility_id: z.number().int().positive(),
    kind: z.enum(['certificate', 'contract', 'utility_rate']),
    description: z.string().trim().max(255).nullable().optional(),
    registry: z.string().trim().min(1).max(40).nullable().optional(),
    certificate_id: z.string().trim().min(1).max(100).nullable().optional(),
    mwh: decimal.nullable().optional(),
    co2e_kg_per_mwh: decimal,
    generation_year: z.number().int().min(1990).max(2100).nullable().optional(),
    generation_country: z.string().regex(/^[A-Z]{2}$/).nullable().optional(),
    retired_on: date.nullable().optional(),
    retired_for_plant: z.boolean().optional(),
    period_from: date,
    period_to: date,
    source: z.string().trim().min(1).max(255),
    document_id: z.number().int().positive().nullable().optional(),
  })
  .strict()

/** Record a certificate, a contract or the utility's own rate. A certificate is claimed once (the database refuses a second claim). */
export async function addInstrument(conn: Conn, orgId: number, userId: number, b: z.infer<typeof InstrumentBody>): Promise<number> {
  if (b.kind === 'utility_rate' && b.mwh != null) throw new BooksError("A utility's rate covers what the instruments do not; it has no MWh of its own.")
  if (b.kind !== 'utility_rate' && b.mwh == null) throw new BooksError('A certificate or contract names its MWh.')
  if (b.kind === 'certificate' && (!b.registry || !b.certificate_id)) throw new BooksError('A certificate names its registry and its id.')
  if (b.period_from > b.period_to) throw new BooksError('The period ends before it starts.')
  const [r] = await conn.query(
    `INSERT INTO scope2_instruments (org_id, facility_id, kind, description, registry, certificate_id, mwh, co2e_kg_per_mwh, generation_year, generation_country,
                                     retired_on, retired_for_plant, period_from, period_to, source, document_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, b.facility_id, b.kind, b.description ?? null, b.registry ?? null, b.certificate_id ?? null, b.mwh ?? null, b.co2e_kg_per_mwh, b.generation_year ?? null,
      b.generation_country ?? null, b.retired_on ?? null, b.retired_for_plant ?? false, b.period_from, b.period_to, b.source, b.document_id ?? null, userId],
  )
  return Number((r as any).insertId)
}

export async function listInstruments(conn: Conn, orgId: number) {
  const rows = await rowsOf(
    conn,
    `SELECT instrument_id, facility_id, kind, description, registry, certificate_id, mwh::text AS mwh, co2e_kg_per_mwh::text AS co2e_kg_per_mwh, generation_year,
            generation_country, retired_on::text AS retired_on, retired_for_plant, period_from::text AS period_from, period_to::text AS period_to, source, document_id
       FROM scope2_instruments WHERE org_id = ? ORDER BY period_from, instrument_id`,
    [orgId],
  )
  return rows.map((r) => ({
    ...r,
    instrument_id: Number(r.instrument_id),
    facility_id: Number(r.facility_id),
    generation_year: r.generation_year === null ? null : Number(r.generation_year),
    retired_for_plant: r.retired_for_plant === true || Number(r.retired_for_plant) === 1,
    document_id: r.document_id === null ? null : Number(r.document_id),
  }))
}

/**
 * What a certificate or contract fails of the Scope 2 quality criteria the
 * records can show: retired on the plant's behalf (QC 2, 3), generated in the
 * period's year or years (QC 4), in the same market, the US and Canada (QC 5,
 * 7). One claim per certificate (QC 1) is the database's own rule.
 */
export function instrumentProblems(i: { kind: string; retired_on: string | null; retired_for_plant: boolean; generation_year: number | null; generation_country: string | null }, period: { from: string; to: string }): string[] {
  if (i.kind === 'utility_rate') return []
  const out: string[] = []
  if (!i.retired_on || !i.retired_for_plant) out.push('not retired on the plant\'s behalf')
  const y0 = Number(period.from.slice(0, 4))
  const y1 = Number(period.to.slice(0, 4))
  if (i.generation_year === null) out.push('its generation year is not recorded')
  else if (i.generation_year < y0 || i.generation_year > y1) out.push(`generated in ${i.generation_year}, outside the reporting ${y0 === y1 ? `year ${y0}` : `years ${y0} to ${y1}`}`)
  if (!i.generation_country) out.push('where it was generated is not recorded')
  else if (!['US', 'CA'].includes(i.generation_country.toUpperCase())) out.push(`generated in ${i.generation_country}, outside the US and Canada market`)
  return out
}

/**
 * Market-based scope 2 for the period's posted electricity, facility by
 * facility, in the Scope 2 Guidance's order (Table 6.3): certificates and
 * contracts that pass the quality criteria, then the utility's own rate, then
 * the Green-e residual mix for the subregion, else the eGRID rate, flagged.
 */
async function marketBased(conn: Conn, orgId: number, all: Factor[], posted: any[], q: { from: string; to: string; facility_id?: number | null }) {
  const day = q.to
  const facilities = new Map<number, Money>()
  for (const p of posted) {
    if (Number(p.scope) !== 2 || String(p.activity) !== 'electricity' || String(p.unit) !== 'kWh') continue
    const id = Number(p.facility_id)
    facilities.set(id, (facilities.get(id) ?? money(0)!).plus(money(String(p.quantity))!))
  }
  const regions = new Map<number, string | null>(
    (await rowsOf(conn, `SELECT facility_id, region_code FROM facilities WHERE org_id = ?`, [orgId])).map((r) => [Number(r.facility_id), s(r.region_code)]),
  )
  const instruments = await listInstruments(conn, orgId)
  let total = money(0)!
  const byFacility = []
  for (const [facilityId, kwh] of facilities) {
    const region = regions.get(facilityId) ?? null
    let left = kwh
    let kgSum = money(0)!
    const used = []
    const flags: string[] = []
    // Within the period: an instrument claims the electricity of its own dates, which lie inside the report's.
    const mine = instruments.filter((i) => i.facility_id === facilityId && i.period_from >= q.from && i.period_to <= q.to)
    for (const i of mine.filter((x) => x.kind !== 'utility_rate')) {
      const problems = instrumentProblems(i, q)
      const rate = money(i.co2e_kg_per_mwh)!.div(1000)
      const kwhOf = money(i.mwh)!.times(1000)
      const take = problems.length ? money(0)! : kwhOf.lessThan(left) ? kwhOf : left
      left = left.minus(take)
      const k = take.times(rate)
      kgSum = kgSum.plus(k)
      used.push({ instrument_id: i.instrument_id, kind: i.kind, certificate_id: i.certificate_id, kwh_claimed: toDb(kwhOf, 3)!, kwh_used: toDb(take, 3)!, kg_co2e: toDb(k, 3)!, problems })
      if (!problems.length && take.lessThan(kwhOf)) flags.push(`${i.kind} ${i.certificate_id ?? i.instrument_id}: ${toDb(kwhOf.minus(take), 3)} kWh more than the electricity left to cover`)
    }
    let rest: { kwh: string; basis: string; rate_kg_per_kwh: string; source: string; kg_co2e: string } | null = null
    if (left.greaterThan(0)) {
      const utility = mine.find((x) => x.kind === 'utility_rate')
      const residual = all.find((f) => f.basis === 'market' && f.activity === 'electricity' && f.unit === 'kWh' && f.region_code === region && f.valid_from <= day && (f.valid_to === null || f.valid_to >= day))
      const location = region ? pick(all, { activity: 'electricity', region, unit: 'kWh', day }) : { reason: 'the facility has no grid region' }
      let basis: string
      let rate: Money | null
      let source: string
      if (utility) {
        basis = "the utility's own delivered rate"
        rate = money(utility.co2e_kg_per_mwh)!.div(1000)
        source = utility.source
      } else if (residual) {
        basis = 'residual mix'
        rate = residual.per_unit
        source = residual.source
      } else if (!('reason' in location)) {
        basis = 'eGRID location-based rate (no residual mix for the subregion: flagged)'
        rate = location.factor.per_unit
        source = location.factor.source
        flags.push(`no residual mix for ${region}: the location-based rate stands in`)
      } else {
        basis = 'none'
        rate = null
        source = ''
        flags.push(`${toDb(left, 3)} kWh not counted: ${location.reason}`)
      }
      if (rate) {
        const k = left.times(rate)
        kgSum = kgSum.plus(k)
        rest = { kwh: toDb(left, 3)!, basis, rate_kg_per_kwh: toDb(rate, 10)!, source, kg_co2e: toDb(k, 3)! }
      }
    }
    total = total.plus(kgSum)
    byFacility.push({ facility_id: facilityId, region, kwh: toDb(kwh, 3)!, instruments: used, rest, flags, kg_co2e: toDb(kgSum.toDecimalPlaces(3), 3)! })
  }
  return { kg_co2e: toDb(total.toDecimalPlaces(3), 3)!, by_facility: byFacility }
}

/**
 * The facility inventory for a period (by the source documents' dates):
 * scope 1 and 2 from the posted emissions, by activity, scope 2 both
 * location-based and market-based; kg entered on lines as they are; scope 3
 * by category (stock received and spend for category 1, purchased water too;
 * sewer and refuse for category 5); and what is uncounted, line by line,
 * with its reason.
 */
export async function facilityInventory(conn: Conn, orgId: number, q: { from: string; to: string; facility_id?: number | null }) {
  const fac = q.facility_id ?? null
  // The residual mix is reference data; books that ran their emissions before it existed get it here.
  await seedFactors(conn, orgId)
  // PER-2: what counts in the period's months, by the site of the bill's meter (or of the line's cost centre).
  const posted = await rowsOf(
    conn,
    `SELECT coalesce(m.facility_id, cc.facility_id) AS facility_id, p.scope, p.scope3_category, p.activity, p.unit, SUM(p.quantity) AS quantity, SUM(p.kg_co2e) AS kg
       FROM emission_postings p
       JOIN bill_lines bl ON bl.bill_line_id = p.bill_line_id AND bl.org_id = p.org_id
       JOIN bills b ON b.bill_id = bl.bill_id AND b.org_id = bl.org_id
       LEFT JOIN meters m ON m.meter_id = b.meter_id AND m.org_id = b.org_id
       LEFT JOIN cost_centers cc ON cc.cost_center_id = bl.cost_center_id AND cc.org_id = bl.org_id
      WHERE p.org_id = ? AND p.reversed_by_run_id IS NULL AND p.period_month BETWEEN date_trunc('month', ?::date)::date AND ?::date
        AND (?::integer IS NULL OR coalesce(m.facility_id, cc.facility_id) = ?::integer)
      GROUP BY 1, p.scope, p.scope3_category, p.activity, p.unit ORDER BY 1, p.scope, p.activity`,
    [orgId, q.from, q.to, fac, fac],
  )
  const inPeriod = (m: string) => inRange(m, q.from, q.to)
  const lines = (await activityLines(conn, orgId, { from: q.from, to: q.to, energy: true, metered: true })).filter((l) => !l.is_void && (fac === null || l.facility_id === fac))
  const postedMonths = new Set(
    (await rowsOf(conn, `SELECT bill_line_id, to_char(period_month, 'YYYY-MM') AS month FROM emission_postings WHERE org_id = ? AND reversed_by_run_id IS NULL AND bill_line_id = ANY(?::integer[])`, [orgId, lines.map((l) => l.bill_line_id)])).map((r) => `${r.bill_line_id}|${r.month}`),
  )
  const all = await factors(conn, orgId)
  // Kg entered on a line count in its months as its quantity does.
  const entered = lines.filter((l) => l.entered_kg !== null).map((l) => ({ ...l, credit: l.credit, activity: l.service_kind!, entered_kg: l.months.filter((p) => inPeriod(p.month)).reduce((t, p) => t.plus(money(p.entered_kg!)!), money(0)!).toString() }))
  const waiting = lines
    .filter((l) => l.entered_kg === null)
    .map((l) => ({ l, parts: l.months.filter((p) => inPeriod(p.month) && !postedMonths.has(`${l.bill_line_id}|${p.month}`)) }))
    .filter((x) => x.parts.length)
    .map(({ l, parts }) => ({ activity: l.service_kind!, region: l.region, unit: l.unit!, day: countedOn(l, parts[0].month), bill_number: l.bill_number, line_no: l.line_no, quantity: toDb(parts.reduce((t, p) => t.plus(money(p.quantity!)!), money(0)!), 6)!.replace(/\.?0+$/, '') }))
  const receipts = await rowsOf(
    conn,
    `SELECT c.facility_id, SUM(m.kg_co2e) AS kg, SUM(m.uncounted_quantity) AS uncounted, COUNT(*) FILTER (WHERE m.kg_co2e IS NULL)::int AS uncounted_moves
       FROM stock_moves m JOIN stock_locations sl ON sl.location_id = m.location_id AND sl.org_id = m.org_id
       JOIN cost_centers c ON c.cost_center_id = sl.cost_center_id AND c.org_id = sl.org_id
      WHERE m.org_id = ? AND m.kind = 'receipt' AND m.move_date BETWEEN ?::date AND ?::date AND (?::integer IS NULL OR c.facility_id = ?::integer)
      GROUP BY c.facility_id`,
    [orgId, q.from, q.to, fac, fac],
  )
  const manifests = await rowsOf(
    conn,
    `SELECT COUNT(*)::int AS n FROM waste_manifests WHERE org_id = ? AND shipped_on BETWEEN ?::date AND ?::date AND (?::integer IS NULL OR facility_id = ?::integer)`,
    [orgId, q.from, q.to, fac, fac],
  )
  // Her rule (2026-12-11): a month counted at the nearest edition, none being in force then, is named so screens label it.
  const stoodIn = await rowsOf(
    conn,
    `SELECT p.activity, to_char(p.period_month, 'YYYY') AS year, coalesce(f.factor_set, f.source) AS edition
       FROM emission_postings p
       JOIN ghg_factors f ON f.factor_id = p.factor_id AND f.org_id = p.org_id
       JOIN bill_lines bl ON bl.bill_line_id = p.bill_line_id AND bl.org_id = p.org_id
       JOIN bills b ON b.bill_id = bl.bill_id AND b.org_id = bl.org_id
       LEFT JOIN meters m ON m.meter_id = b.meter_id AND m.org_id = b.org_id
       LEFT JOIN cost_centers cc ON cc.cost_center_id = bl.cost_center_id AND cc.org_id = bl.org_id
      WHERE p.org_id = ? AND p.reversed_by_run_id IS NULL AND p.period_month BETWEEN date_trunc('month', ?::date)::date AND ?::date
        AND (?::integer IS NULL OR coalesce(m.facility_id, cc.facility_id) = ?::integer)
        AND (f.valid_from > (p.period_month + interval '1 month' - interval '1 day')::date OR f.valid_to < p.period_month)
      GROUP BY 1, 2, 3 ORDER BY 1, 2`,
    [orgId, q.from, q.to, fac, fac],
  )
  const sum = (xs: Money[]) => xs.reduce((t, x) => t.plus(x), money(0)!)
  const kg = (v: unknown) => money(String(v ?? '0'))!
  const scope1 = sum(posted.filter((p) => Number(p.scope) === 1).map((p) => kg(p.kg)))
  const scope2 = sum(posted.filter((p) => Number(p.scope) === 2).map((p) => kg(p.kg)))
  const enteredBy = (scope: number) => sum(entered.filter((l) => SERVICE_SCOPE[l.activity]?.scope === scope).map((l) => kg(l.entered_kg).times(l.credit ? -1 : 1)))
  const receivedCat1 = sum(receipts.map((r) => kg(r.kg)))
  // Posted scope 3 by category: water and spend are category 1; sewer and refuse category 5.
  const postedCat = (c: number) => sum(posted.filter((p) => Number(p.scope) === 3 && Number(p.scope3_category) === c).map((p) => kg(p.kg)))
  const spendCat1 = sum(posted.filter((p) => Number(p.scope) === 3 && String(p.activity).startsWith('spend:')).map((p) => kg(p.kg)))
  // LNK-4: purchases counted at their item's factor (S8), beside spend, the secondary fallback.
  const itemsCat1 = sum(posted.filter((p) => Number(p.scope) === 3 && String(p.activity).startsWith('item:')).map((p) => kg(p.kg)))
  const cat1 = receivedCat1.plus(postedCat(1))
  const cat5 = postedCat(5)
  // T4, C1: refrigerant topped up (scope 1) and travel, commuting and freight (scope 3, categories 4, 6, 7, 9).
  const activity = await activityCarbon(conn, orgId, { from: q.from, to: q.to, facilityId: fac })
  const gas = activity.refrigerants
  const market = await marketBased(conn, orgId, all, posted, q)
  return {
    period: { from: q.from, to: q.to },
    facility_id: fac,
    method: {
      gwp: GWP_AR6.source,
      scope2:
        'both, as the GHG Protocol Scope 2 Guidance asks: location-based at the eGRID subregion average; market-based (Table 6.3) from certificates and contracts that pass the quality criteria the records show, then the utility\'s own rate, then the Green-e residual mix, else eGRID (flagged)',
      scope3_category1: `stock received with its carbon; purchases that name an item, at the item's factor; for the rest, spend on accounts mapped to a NAICS code, in 2022 dollars by the CPI-U, at ${SPEND_SET} (AR5): secondary data`,
    },
    scope_1: {
      kg_co2e: toDb(scope1.plus(enteredBy(1)).plus(gas.kg.toDecimalPlaces(3)), 3)!, posted: toDb(scope1, 3)!, entered: toDb(enteredBy(1), 3)!,
      refrigerants: {
        kg_co2e: toDb(gas.kg, 3)!, exact_kg: gas.kg.toFixed(), services: gas.rows.length,
        by_gas: Object.fromEntries(Object.entries(gas.byFamily).map(([f, k]) => [f, toDb(k!, 3)!])) as Partial<Record<GasFamily, string>>,
        rows: gas.rows, sources: gas.sources,
      },
    },
    // HCFCs (R-22) are the Montreal Protocol's gases: the GHG Protocol has them reported apart from the scopes.
    outside_the_scopes: { hcfc_kg_co2e: toDb(gas.outsideKg, 3)! },
    scope_2_location_based: { kg_co2e: toDb(scope2.plus(enteredBy(2)), 3)!, posted: toDb(scope2, 3)!, entered: toDb(enteredBy(2), 3)! },
    scope_2_market_based: market,
    scope_3: {
      category_1_purchased_goods: {
        kg_co2e: toDb(cat1, 3)!,
        from: 'stock received with its carbon (moving average lots), purchases at their item\'s factor, purchased water, and spend by NAICS code (secondary)',
        received: toDb(receivedCat1, 3)!,
        from_items: toDb(itemsCat1, 3)!,
        spend_based: toDb(spendCat1, 3)!,
        spend_said: 'secondary data: an industry average per dollar spent, for purchases whose item has no factor',
        // The roadmap's "share from primary data": what came with its carbon, against estimates from spend.
        share_from_supplier_data: cat1.isZero() ? null : toDb(receivedCat1.div(cat1), 4),
      },
      category_5_waste: { kg_co2e: toDb(cat5, 3)!, from: 'sewer and refuse bills at a factor in these books' },
      // Categories 4, 6, 7 and 9, only those with a row.
      activity: activity.scope3.map((a) => ({ category: a.category, kind: a.kind, kg_co2e: toDb(a.kg, 3)!, exact_kg: a.kg.toFixed(), rows: a.rows, source: a.source })),
    },
    by_activity: posted.map((p) => ({
      facility_id: Number(p.facility_id),
      scope: Number(p.scope),
      scope3_category: p.scope3_category === null ? null : Number(p.scope3_category),
      activity: String(p.activity),
      quantity: toDb(kg(p.quantity), 6)!,
      unit: String(p.unit),
      kg_co2e: toDb(kg(p.kg), 3)!,
    })),
    // Months counted at the nearest edition loaded, none being in force then: "electricity in 2021: EPA eGRID2023, ...".
    nearest_edition: stoodIn.map((r) => `${({ naturalGas: 'natural gas', fuelOil2: 'fuel oil No. 2', lpg: 'LPG' } as Record<string, string>)[String(r.activity)] ?? String(r.activity)} in ${r.year}: ${editionOf({ factor_set: String(r.edition), source: String(r.edition) })}, the nearest edition loaded`),
    // Never zero: what has no carbon behind it, and why.
    uncounted: [
      ...waiting.map((l) => {
        const got = pick(all, { activity: l.activity, region: l.region, unit: l.unit, day: l.day })
        return { what: `${l.activity}, bill ${l.bill_number} line ${l.line_no}`, quantity: l.quantity, unit: l.unit, reason: 'reason' in got ? got.reason : 'not posted yet: run the emissions for its period' }
      }),
      ...receipts.filter((r) => Number(r.uncounted_moves) > 0).map((r) => ({ what: `stock received at facility ${r.facility_id}`, quantity: toDb(kg(r.uncounted), 6)!, unit: 'stock units', reason: 'received with no carbon figure (scope 3, category 1)' })),
      ...(manifests[0].n > 0 ? [{ what: `${manifests[0].n} hazardous waste manifest(s)`, quantity: null, unit: null, reason: 'no waste factor in these books (scope 3, category 5)' }] : []),
      ...activity.uncounted,
    ],
  }
}
