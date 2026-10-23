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
// Scope 2 here is location-based (the grid's average, eGRID). The GHG
// Protocol also asks for a market-based figure, which needs the utility's
// own rate or the plant's contracts: not computed, and said so.

import { z } from 'zod'
import { money, toDb, type Money } from '@/lib/exact-money'
import { BooksError, postEntry, type Conn, type LineInput } from '@/lib/ledger/books'
import { co2e, DEFINED_UNITS, EGRID_2023, EGRID_2023_SOURCE, egridPerKwh, EPA_FUELS_2025, EPA_HUB_2025, GWP_AR6 } from './factors'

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
  // Water and sewerage are purchased services (category 1); refuse is waste (category 5).
  water: { scope: 3, category: 1 },
  sewerage: { scope: 3, category: 5 },
  refuse: { scope: 3, category: 5 },
}

// ── factors ───────────────────────────────────────────────────────────────

/** Seed the published factors once: eGRID2023 by subregion (from 2023), EPA hub 2025 fuels (from 2024). Returns how many were added. */
export async function seedFactors(conn: Conn, orgId: number): Promise<number> {
  const [has] = await rowsOf(conn, `SELECT COUNT(*)::int AS n FROM ghg_factors WHERE org_id = ?`, [orgId])
  if (has.n > 0) return 0
  let added = 0
  for (const r of EGRID_2023) {
    const g = egridPerKwh(r)
    await conn.query(
      `INSERT INTO ghg_factors (org_id, activity, scope, region_code, unit, co2_kg, ch4_kg, n2o_kg, valid_from, source, source_url)
       VALUES (?, 'electricity', 2, ?, 'kWh', ?, ?, ?, '2023-01-01', ?, ?)`,
      [orgId, r.region, toDb(g.co2, 18), toDb(g.ch4, 18), toDb(g.n2o, 18), `${EGRID_2023_SOURCE}: ${r.name}`, EPA_HUB_2025.url],
    )
    added++
  }
  for (const f of EPA_FUELS_2025) {
    await conn.query(
      `INSERT INTO ghg_factors (org_id, activity, scope, region_code, unit, co2_kg, ch4_kg, n2o_kg, valid_from, source, source_url)
       VALUES (?, ?, ?, NULL, 'MMBtu', ?, ?, ?, '2024-01-01', ?, ?)`,
      [
        orgId, f.activity, f.scope, f.co2_kg_per_mmbtu, toDb(money(f.ch4_g_per_mmbtu)!.div(1000), 18), toDb(money(f.n2o_g_per_mmbtu)!.div(1000), 18),
        `${EPA_HUB_2025.title}, ${f.table}: ${f.name}`, EPA_HUB_2025.url,
      ],
    )
    added++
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
  })
  .strict()

export async function addFactor(conn: Conn, orgId: number, b: z.infer<typeof FactorBody>): Promise<number> {
  const gases = b.co2_kg != null || b.ch4_kg != null || b.n2o_kg != null
  if (gases === (b.co2e_kg != null)) throw new BooksError('A factor is gas by gas (co2_kg, ch4_kg, n2o_kg) or one CO2e figure (co2e_kg), not both or neither.')
  if (gases && b.co2_kg == null) throw new BooksError('A gas-by-gas factor names its CO2.')
  const [r] = await conn.query(
    `INSERT INTO ghg_factors (org_id, activity, scope, scope3_category, region_code, unit, co2_kg, ch4_kg, n2o_kg, co2e_kg, valid_from, valid_to, source, source_url)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      orgId, b.activity, b.scope, b.scope3_category ?? null, b.region_code ?? null, b.unit, b.co2_kg ?? null, b.ch4_kg ?? null, b.n2o_kg ?? null,
      b.co2e_kg ?? null, b.valid_from, b.valid_to ?? null, b.source, b.source_url ?? null,
    ],
  )
  return Number((r as any).insertId)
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
  per_unit: Money
}

export async function listFactors(conn: Conn, orgId: number): Promise<Array<Omit<Factor, 'per_unit'> & { kg_co2e_per_unit: string; gases: Record<string, string | null> }>> {
  return (await factors(conn, orgId)).map((f) => ({ ...f, per_unit: undefined, kg_co2e_per_unit: toDb(f.per_unit, 12)!, gases: (f as any).gases })) as any
}

/** The organisation's factors, each with its kg CO2e per unit at AR6. */
export async function factors(conn: Conn, orgId: number): Promise<Factor[]> {
  const rows = await rowsOf(
    conn,
    `SELECT factor_id, activity, scope, scope3_category, region_code, unit, co2_kg, ch4_kg, n2o_kg, co2e_kg, valid_from::text AS valid_from, valid_to::text AS valid_to, source
       FROM ghg_factors WHERE org_id = ? ORDER BY activity, region_code NULLS LAST, valid_from`,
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
    gases: { co2_kg: s(r.co2_kg), ch4_kg: s(r.ch4_kg), n2o_kg: s(r.n2o_kg), co2e_kg: s(r.co2e_kg) },
    per_unit: r.co2e_kg !== null ? money(String(r.co2e_kg))! : co2e({ co2: s(r.co2_kg), ch4: s(r.ch4_kg), n2o: s(r.n2o_kg) }),
  }))
}

/** A quantity as the factor's unit: the same unit, a unit by definition, or by the fuel's EPA heat content. Null when none applies. */
function inFactorUnit(qty: Money, unit: string, f: Factor): Money | null {
  if (unit === f.unit) return qty
  const d = DEFINED_UNITS[unit]
  if (d && d.to === f.unit) return qty.times(money(d.factor)!)
  if (f.unit === 'MMBtu') {
    const heat = EPA_FUELS_2025.find((x) => x.activity === f.activity)?.heat_content[unit]
    if (heat) return qty.times(money(heat)!)
  }
  return null
}

/** The factor for a line, or why there is none. */
export function pick(all: Factor[], line: { activity: string; region: string | null; unit: string; day: string }): { factor: Factor; qtyFactor: (q: Money) => Money } | { reason: string } {
  const scoped = SERVICE_SCOPE[line.activity]
  if (!scoped) return { reason: `${line.activity} has no scope in these books` }
  const inForce = all.filter((f) => f.activity === line.activity && f.valid_from <= line.day && (f.valid_to === null || f.valid_to >= line.day))
  if (line.activity === 'electricity' && !line.region) return { reason: "the facility has no grid region (an eGRID subregion such as RFCW): set it to count its electricity" }
  const regional = inForce.filter((f) => f.region_code === line.region)
  const candidates = regional.length ? regional : inForce.filter((f) => f.region_code === null)
  if (!candidates.length) return { reason: `no ${line.activity} factor in force on ${line.day}${line.region ? ` for ${line.region}` : ''}` }
  for (const f of candidates) {
    if (inFactorUnit(money(1)!, line.unit, f) !== null) return { factor: f, qtyFactor: (q) => inFactorUnit(q, line.unit, f)! }
  }
  return { reason: `the bill reads in ${line.unit}; the ${line.activity} factor is per ${candidates[0].unit}, and no published conversion links them` }
}

// ── the run ───────────────────────────────────────────────────────────────

interface SourceLine {
  line_id: number
  account_id: number
  cost_center_id: number
  facility_id: number
  posting_date: string
  bill_id: number
  bill_number: string
  line_no: number
  credit: boolean
  is_void: boolean
  activity: string
  region: string | null
  quantity: string
  unit: string
  entered_kg: string | null
}

async function energyLines(conn: Conn, orgId: number, from: string, to: string): Promise<SourceLine[]> {
  const rows = await rowsOf(
    conn,
    `SELECT jl.line_id, jl.account_id, jl.cost_center_id, jl.facility_id, e.posting_date::text AS posting_date, b.bill_id, b.bill_number, bl.line_no,
            b.kind, b.is_void, m.service_kind, f.region_code, bl.quantity, bl.unit, bl.kg_co2e
       FROM bills b
       JOIN bill_lines bl ON bl.bill_id = b.bill_id AND bl.org_id = b.org_id
       JOIN meters m ON m.meter_id = b.meter_id AND m.org_id = b.org_id
       JOIN facilities f ON f.facility_id = m.facility_id AND f.org_id = m.org_id
       JOIN journal_entries e ON e.entry_id = b.entry_id AND e.org_id = b.org_id
       JOIN journal_lines jl ON jl.entry_id = b.entry_id AND jl.org_id = b.org_id
        AND jl.source_line_key = (CASE WHEN b.kind = 'bill' THEN 'Bill ' ELSE 'Credit memo ' END) || b.bill_number || ' line ' || bl.line_no
      WHERE b.org_id = ? AND bl.charge_type = 'energy' AND bl.quantity IS NOT NULL AND e.posting_date BETWEEN ?::date AND ?::date
      ORDER BY e.posting_date, b.bill_id, bl.line_no`,
    [orgId, from, to],
  )
  return rows.map((r) => ({
    line_id: Number(r.line_id),
    account_id: Number(r.account_id),
    cost_center_id: Number(r.cost_center_id),
    facility_id: Number(r.facility_id),
    posting_date: String(r.posting_date),
    bill_id: Number(r.bill_id),
    bill_number: String(r.bill_number),
    line_no: Number(r.line_no),
    credit: String(r.kind) === 'credit_memo',
    is_void: r.is_void === true || Number(r.is_void) === 1,
    activity: String(r.service_kind),
    region: s(r.region_code),
    quantity: String(r.quantity),
    unit: String(r.unit),
    entered_kg: s(r.kg_co2e),
  }))
}

export const EmissionRunBody = z.object({ period_from: date, period_to: date, override_reason: z.string().trim().min(1).max(500).optional() }).strict()

/**
 * Post a period's energy lines as carbon: one entry dated the period's end,
 * one carbon-only line per source line, each source line once. A voided
 * bill's carbon, posted before, is taken back. Repeating a run posts nothing twice.
 */
export async function runEmissions(conn: Conn, orgId: number, userId: number, b: z.infer<typeof EmissionRunBody>) {
  if (b.period_from > b.period_to) throw new BooksError('The period ends before it starts.')
  await seedFactors(conn, orgId)
  const all = await factors(conn, orgId)
  const lines = await energyLines(conn, orgId, b.period_from, b.period_to)
  const posted = await rowsOf(
    conn,
    `SELECT posting_id, source_line_id, kg_co2e, reversed_by_run_id FROM emission_postings WHERE org_id = ? AND source_line_id = ANY(?::integer[])`,
    [orgId, lines.map((l) => l.line_id)],
  )
  const postings: Array<{ line: SourceLine; factor: Factor; qty: Money; kg: Money }> = []
  const reversals: Array<{ line: SourceLine; posting_id: number; kg: Money }> = []
  const uncounted: Array<{ source_line_id: number; bill_number: string; line_no: number; activity: string; quantity: string; unit: string; reason: string }> = []
  const asEntered: number[] = []
  for (const l of lines) {
    const done = posted.find((p) => Number(p.source_line_id) === l.line_id)
    if (l.is_void) {
      if (done && done.reversed_by_run_id === null) reversals.push({ line: l, posting_id: Number(done.posting_id), kg: money(String(done.kg_co2e))!.negated() })
      continue
    }
    if (done) continue
    if (l.entered_kg !== null) {
      asEntered.push(l.line_id)
      continue
    }
    const got = pick(all, { activity: l.activity, region: l.region, unit: l.unit, day: l.posting_date })
    if ('reason' in got) {
      uncounted.push({ source_line_id: l.line_id, bill_number: l.bill_number, line_no: l.line_no, activity: l.activity, quantity: l.quantity, unit: l.unit, reason: got.reason })
      continue
    }
    const qty = got.qtyFactor(money(l.quantity)!)
    const kg = qty.times(got.factor.per_unit).toDecimalPlaces(3).times(l.credit ? -1 : 1)
    postings.push({ line: l, factor: got.factor, qty, kg })
  }
  const memo = (p: { line: SourceLine; factor: Factor }) =>
    `${p.line.activity}, bill ${p.line.bill_number} line ${p.line.line_no}: ${p.line.quantity} ${p.line.unit} x ${toDb(p.factor.per_unit, 8)} kg CO2e/${p.factor.unit} (${p.factor.source}; ${GWP_AR6.source})`.slice(0, 500)
  const entryLines: LineInput[] = [
    ...postings.map((p) => ({ accountId: p.line.account_id, costCenterId: p.line.cost_center_id, kgCo2e: p.kg.toNumber(), memo: memo(p) })),
    ...reversals.map((r) => ({ accountId: r.line.account_id, costCenterId: r.line.cost_center_id, kgCo2e: r.kg.toNumber(), memo: `Bill ${r.line.bill_number} was voided: its carbon taken back` })),
  ].filter((l) => l.kgCo2e !== 0)
  const [run] = await conn.query(`INSERT INTO emission_runs (org_id, period_from, period_to, result, created_by) VALUES (?, ?, ?, '{}', ?)`, [orgId, b.period_from, b.period_to, userId])
  const runId = Number((run as any).insertId)
  let entryId: number | null = null
  let lineIds: number[] = []
  if (entryLines.length) {
    entryId = await postEntry(conn, orgId, { postingDate: b.period_to, memo: `Emissions, ${b.period_from} to ${b.period_to} (run ${runId})`, lines: entryLines })
    lineIds = (await rowsOf(conn, `SELECT line_id FROM journal_lines WHERE entry_id = ? AND org_id = ? ORDER BY line_id`, [entryId, orgId])).map((r) => Number(r.line_id))
  }
  let i = 0
  for (const p of postings) {
    const carbonLine = p.kg.isZero() ? null : lineIds[i++] ?? null
    await conn.query(
      `INSERT INTO emission_postings (org_id, run_id, source_line_id, factor_id, scope, scope3_category, activity, quantity, unit, kg_co2e, carbon_line_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [orgId, runId, p.line.line_id, p.factor.factor_id, p.factor.scope, p.factor.scope3_category, p.line.activity, toDb(p.qty, 6), p.factor.unit, toDb(p.kg, 3), carbonLine],
    )
  }
  for (const r of reversals) await conn.query(`UPDATE emission_postings SET reversed_by_run_id = ? WHERE posting_id = ? AND org_id = ?`, [runId, r.posting_id, orgId])
  const byScope = new Map<string, Money>()
  for (const p of postings) {
    const k = p.factor.scope === 3 ? `3.${p.factor.scope3_category}` : String(p.factor.scope)
    byScope.set(k, (byScope.get(k) ?? money(0)!).plus(p.kg))
  }
  const result = {
    posted: postings.map((p) => ({ source_line_id: p.line.line_id, activity: p.line.activity, scope: p.factor.scope, quantity: toDb(p.qty, 6), unit: p.factor.unit, factor_id: p.factor.factor_id, kg_co2e: toDb(p.kg, 3) })),
    by_scope: Object.fromEntries([...byScope.entries()].map(([k, v]) => [k, toDb(v, 3)])),
    reversed: reversals.map((r) => ({ source_line_id: r.line.line_id, kg_co2e: toDb(r.kg, 3) })),
    as_entered: asEntered,
    uncounted,
  }
  await conn.query(`UPDATE emission_runs SET entry_id = ?, result = ? WHERE run_id = ? AND org_id = ?`, [entryId, JSON.stringify(result), runId, orgId])
  return { run_id: runId, entry_id: entryId, period_from: b.period_from, period_to: b.period_to, ...result }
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

/**
 * The facility inventory for a period (by the source documents' dates):
 * scope 1 and 2 (location-based) from the posted emissions, by activity;
 * kg entered on lines as they are; scope 3 category 1 from stock received;
 * and what is uncounted, line by line, with its reason.
 */
export async function facilityInventory(conn: Conn, orgId: number, q: { from: string; to: string; facility_id?: number | null }) {
  const fac = q.facility_id ?? null
  const posted = await rowsOf(
    conn,
    `SELECT jl.facility_id, p.scope, p.scope3_category, p.activity, p.unit, SUM(p.quantity) AS quantity, SUM(p.kg_co2e) AS kg
       FROM emission_postings p JOIN journal_lines jl ON jl.line_id = p.source_line_id AND jl.org_id = p.org_id
       JOIN journal_entries e ON e.entry_id = jl.entry_id AND e.org_id = jl.org_id
      WHERE p.org_id = ? AND p.reversed_by_run_id IS NULL AND e.posting_date BETWEEN ?::date AND ?::date AND (?::integer IS NULL OR jl.facility_id = ?::integer)
      GROUP BY jl.facility_id, p.scope, p.scope3_category, p.activity, p.unit ORDER BY jl.facility_id, p.scope, p.activity`,
    [orgId, q.from, q.to, fac, fac],
  )
  const lines = (await energyLines(conn, orgId, q.from, q.to)).filter((l) => !l.is_void && (fac === null || l.facility_id === fac))
  const postedIds = new Set(
    (await rowsOf(conn, `SELECT source_line_id FROM emission_postings WHERE org_id = ? AND source_line_id = ANY(?::integer[])`, [orgId, lines.map((l) => l.line_id)])).map((r) => Number(r.source_line_id)),
  )
  const all = await factors(conn, orgId)
  const entered = lines.filter((l) => l.entered_kg !== null)
  const waiting = lines.filter((l) => l.entered_kg === null && !postedIds.has(l.line_id))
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
  const sum = (xs: Money[]) => xs.reduce((t, x) => t.plus(x), money(0)!)
  const kg = (v: unknown) => money(String(v ?? '0'))!
  const scope1 = sum(posted.filter((p) => Number(p.scope) === 1).map((p) => kg(p.kg)))
  const scope2 = sum(posted.filter((p) => Number(p.scope) === 2).map((p) => kg(p.kg)))
  const enteredBy = (scope: number) => sum(entered.filter((l) => SERVICE_SCOPE[l.activity]?.scope === scope).map((l) => kg(l.entered_kg).times(l.credit ? -1 : 1)))
  const cat1 = sum(receipts.map((r) => kg(r.kg)))
  return {
    period: { from: q.from, to: q.to },
    facility_id: fac,
    method: { gwp: GWP_AR6.source, scope2: 'location-based (eGRID subregion averages); market-based needs the utility\'s own rate or the plant\'s contracts, and is not computed' },
    scope_1: { kg_co2e: toDb(scope1.plus(enteredBy(1)), 3)!, posted: toDb(scope1, 3)!, entered: toDb(enteredBy(1), 3)! },
    scope_2_location_based: { kg_co2e: toDb(scope2.plus(enteredBy(2)), 3)!, posted: toDb(scope2, 3)!, entered: toDb(enteredBy(2), 3)! },
    scope_3: {
      category_1_purchased_goods: { kg_co2e: toDb(cat1, 3)!, from: 'stock received with its carbon (moving average lots)' },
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
    // Never zero: what has no carbon behind it, and why.
    uncounted: [
      ...waiting.map((l) => {
        const got = pick(all, { activity: l.activity, region: l.region, unit: l.unit, day: l.posting_date })
        return { what: `${l.activity}, bill ${l.bill_number} line ${l.line_no}`, quantity: l.quantity, unit: l.unit, reason: 'reason' in got ? got.reason : 'not posted yet: run the emissions for its period' }
      }),
      ...receipts.filter((r) => Number(r.uncounted_moves) > 0).map((r) => ({ what: `stock received at facility ${r.facility_id}`, quantity: toDb(kg(r.uncounted), 6)!, unit: 'stock units', reason: 'received with no carbon figure (scope 3, category 1)' })),
      ...(manifests[0].n > 0 ? [{ what: `${manifests[0].n} hazardous waste manifest(s)`, quantity: null, unit: null, reason: 'no waste factor in these books (scope 3, category 5)' }] : []),
    ],
  }
}
