// Should-cost sheets on the books (V2 Phase 3g, migrate-212): each line
// priced as of a date from where the plant's rates live, never typed in
// without a source:
//
//   rate_card    a rate card's version in force (labour: wage x (1 + burden);
//                energy: its unbanded energy price; otherwise its first part)
//   occupation   BLS OEWS May 2025 national mean wage, loaded by BLS ECEC
//                manufacturing burden (June 2026)
//   activity     a cost run's activity rate for a centre (it holds energy
//                when the centre's pool holds utility charges: flagged)
//   asset        an asset's machine-hour rate (its depreciation only)
//   stock        an item's moving average at the date, with its carbon
//   market       EIA's US industrial electricity or natural gas price (per
//                MMBtu through EIA's heat content), or USGS for a metal
//   entered      a price with the source the person names
//
// The sheet is priced (lib/costing/should-cost.ts), set against a job's
// actual cost per unit when one is named, and kept.

import { z } from 'zod'
import { money, toDb } from '@/lib/exact-money'
import { BooksError, type Conn } from '@/lib/ledger/books'
import { ELECTRICITY_INDUSTRIAL, materialRate, NATURAL_GAS_BTU_PER_FT3, NATURAL_GAS_INDUSTRIAL, OEWS_MAY_2025 } from '@/lib/costs/rate-book'
import { ECEC_MANUFACTURING_2026_06, loadedRate, versionOn, type CardPart } from './rate-cards'
import { listAssets } from './assets'
import { onHand } from './inventory'
import { listJobs } from './jobs'
import { priceSheet, type SheetLine } from './should-cost'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const id = z.number().int().positive()
const decimal = z.union([z.string().regex(/^\d+(\.\d+)?$/, 'a number such as 0.4'), z.number().min(0)])

const PriceFrom = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('entered'), price: decimal, source: z.string().trim().min(1).max(255) }).strict(),
  z.object({ kind: z.literal('rate_card'), rate_card_id: id }).strict(),
  z.object({ kind: z.literal('occupation'), occupation_code: z.string().regex(/^\d{2}-\d{4}$/) }).strict(),
  z.object({ kind: z.literal('activity'), run_id: id, cost_center_id: id }).strict(),
  z.object({ kind: z.literal('asset'), asset_id: id }).strict(),
  z.object({ kind: z.literal('stock'), item_id: id, location_id: id.optional() }).strict(),
  z.object({ kind: z.literal('market'), what: z.enum(['electricity', 'natural_gas', 'material']), substance: z.string().trim().min(1).max(120).optional() }).strict(),
])

export const SheetBody = z
  .object({
    name: z.string().trim().min(1).max(200),
    unit: z.string().trim().min(1).max(120),
    as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD'),
    quantity: decimal.optional(),
    job_id: id.nullable().optional(),
    lines: z
      .array(
        z
          .object({
            section: z.enum(['materials', 'labour', 'machine', 'energy', 'logistics']),
            name: z.string().trim().min(1).max(160),
            quantity: decimal,
            unit: z.string().trim().min(1).max(20),
            price_from: PriceFrom,
            scrap_quantity: decimal.nullable().optional(),
            scrap_price: decimal.nullable().optional(),
            kg_co2e_per_unit: decimal.nullable().optional(),
            carbon_source: z.string().trim().min(1).max(255).nullable().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(200),
    overhead: z.object({ fraction: decimal, base: z.enum(['conversion', 'cost']), source: z.string().trim().min(1).max(255) }).strict().nullable().optional(),
    margin: z.object({ fraction: decimal, source: z.string().trim().min(1).max(255) }).strict().nullable().optional(),
  })
  .strict()

type Body = z.infer<typeof SheetBody>
const text = (v: string | number) => String(v)

/** A line's price, its source, and (for stock) its carbon; refused when the reference is not in these books or has no price for the date. */
async function resolve(conn: Conn, orgId: number, asOf: string, l: Body['lines'][number]): Promise<Pick<SheetLine, 'price' | 'source' | 'includes_energy' | 'kg_co2e_per_unit' | 'carbon_source'>> {
  const p = l.price_from
  switch (p.kind) {
    case 'entered':
      return { price: text(p.price), source: p.source }
    case 'rate_card': {
      const v = await versionOn(conn, orgId, p.rate_card_id, asOf)
      if (!v) throw new BooksError(`${l.name}: rate card ${p.rate_card_id} has no version in force on ${asOf}.`)
      const parts = v.parts as CardPart[]
      if (parts.some((x) => x.part_kind === 'wage')) {
        const r = loadedRate(parts)
        return { price: r.loaded, source: `${v.source} (wage ${r.wage} x (1 + burden ${r.burden}), version from ${v.valid_from})` }
      }
      const energy = parts.find((x) => x.part_kind === 'energy' && x.band === null) ?? parts[0]
      if (!energy) throw new BooksError(`${l.name}: that rate card's version has no parts.`)
      if (energy.per_unit.toLowerCase() !== l.unit.toLowerCase()) throw new BooksError(`${l.name}: the card prices per ${energy.per_unit}, the line is in ${l.unit}.`)
      return { price: energy.price, source: `${v.source} (${energy.part_kind}, version from ${v.valid_from})` }
    }
    case 'occupation': {
      const o = OEWS_MAY_2025[p.occupation_code]
      if (!o) throw new BooksError(`${l.name}: no BLS OEWS May 2025 wage for ${p.occupation_code} in these books.`)
      const r = loadedRate([
        { part_kind: 'wage', band: null, price: String(o.rate), per_unit: 'h' },
        { part_kind: 'burden', band: null, price: ECEC_MANUFACTURING_2026_06.burden, per_unit: 'fraction' },
      ])
      return { price: r.loaded, source: `BLS OEWS May 2025 national mean, ${o.title} (${p.occupation_code}), $${r.wage}/h, loaded by ${ECEC_MANUFACTURING_2026_06.source} (${r.burden})` }
    }
    case 'activity': {
      const [run] = await rowsOf(conn, `SELECT run_id, basis, period_from::text AS f, period_to::text AS t, result FROM allocation_runs WHERE run_id = ? AND org_id = ? AND basis <> 'both'`, [p.run_id, orgId])
      if (!run) throw new BooksError(`${l.name}: allocation run ${p.run_id} is not in these books.`)
      const result = typeof run.result === 'string' ? JSON.parse(run.result) : run.result
      const rate = ((result.activity_rates ?? []) as any[]).find((r) => Number(r.cost_center_id) === p.cost_center_id && r.rate !== undefined)
      if (!rate) throw new BooksError(`${l.name}: run ${p.run_id} has no activity rate for centre ${p.cost_center_id}.`)
      const accounts = ((result.lines ?? []) as any[]).filter((x) => Number(x.cost_center_id) === p.cost_center_id).map((x) => Number(x.account_id))
      const [e] = await rowsOf(conn, `SELECT EXISTS (SELECT 1 FROM bill_lines WHERE org_id = ? AND account_id = ANY(?::integer[]) AND charge_type IS NOT NULL) AS e`, [orgId, accounts])
      return {
        price: String(rate.rate),
        source: `Allocation run ${p.run_id} (${run.f} to ${run.t}): centre ${p.cost_center_id}'s pool ${rate.pool} over ${rate.practical_capacity} ${rate.driver}`,
        includes_energy: e?.e === true || Number(e?.e) === 1,
      }
    }
    case 'asset': {
      const a = (await listAssets(conn, orgId)).assets.find((x) => x.asset_id === p.asset_id)
      if (!a) throw new BooksError(`${l.name}: asset ${p.asset_id} is not in these books.`)
      if (!a.machine_hour_rate) throw new BooksError(`${l.name}: ${a.asset_name} has no practical hours a year, so no machine-hour rate.`)
      return { price: a.machine_hour_rate.rate, source: `${a.asset_name}: straight-line depreciation over its practical hours (depreciation only)` }
    }
    case 'stock': {
      const s = (await onHand(conn, orgId, asOf)).stock.filter((x) => x.item_id === p.item_id && (p.location_id === undefined || x.location_id === p.location_id))
      const hit = s.find((x) => x.average_cost !== null)
      if (!hit) throw new BooksError(`${l.name}: item ${p.item_id} has nothing on hand at a cost on ${asOf}.`)
      if (hit.unit.toLowerCase() !== l.unit.toLowerCase()) throw new BooksError(`${l.name}: the item is kept in ${hit.unit}, the line is in ${l.unit}.`)
      const uncounted = !money(hit.uncounted_quantity)!.isZero()
      return {
        price: hit.average_cost!,
        source: `${hit.item_name}: moving average on hand at ${asOf}`,
        kg_co2e_per_unit: uncounted ? null : hit.average_kg_co2e,
        carbon_source: uncounted ? null : `${hit.item_name}: carbon on hand at ${asOf}, averaged as its cost`,
      }
    }
    case 'market': {
      if (p.what === 'electricity') {
        if (l.unit !== 'kWh') throw new BooksError(`${l.name}: EIA's price is per kWh.`)
        return { price: String(ELECTRICITY_INDUSTRIAL.rate), source: ELECTRICITY_INDUSTRIAL.source }
      }
      if (p.what === 'natural_gas') {
        if (l.unit === 'Mcf') return { price: String(NATURAL_GAS_INDUSTRIAL.rate), source: NATURAL_GAS_INDUSTRIAL.source }
        if (l.unit !== 'MMBtu') throw new BooksError(`${l.name}: EIA's gas price is per Mcf (or per MMBtu through its heat content).`)
        const perMMBtu = money(String(NATURAL_GAS_INDUSTRIAL.rate))!.div(money(NATURAL_GAS_BTU_PER_FT3.value)!.div(1000))
        return { price: toDb(perMMBtu, 8)!, source: `${NATURAL_GAS_INDUSTRIAL.source}; ${NATURAL_GAS_BTU_PER_FT3.source}` }
      }
      const m = p.substance ? materialRate(p.substance) : null
      if (!m) throw new BooksError(`${l.name}: no cited market price for ${p.substance ?? 'that material'}.`)
      if (m.per !== l.unit) throw new BooksError(`${l.name}: ${m.label} is per ${m.per}, the line is in ${l.unit}.`)
      return { price: String(m.rate), source: `${m.label}, ${m.source}` }
    }
  }
}

/** Price and keep a sheet; returns it. */
export async function makeSheet(conn: Conn, orgId: number, userId: number, b: Body) {
  const lines: SheetLine[] = []
  for (const l of b.lines) {
    if ((l.kg_co2e_per_unit == null) !== (l.carbon_source == null)) throw new BooksError(`${l.name}: a carbon figure comes with its source.`)
    const r = await resolve(conn, orgId, b.as_of, l)
    lines.push({
      section: l.section, name: l.name, quantity: text(l.quantity), unit: l.unit, price: r.price, source: r.source,
      scrap_quantity: l.scrap_quantity == null ? null : text(l.scrap_quantity), scrap_price: l.scrap_price == null ? null : text(l.scrap_price),
      // The person's own figure wins; else what the stock carries.
      kg_co2e_per_unit: l.kg_co2e_per_unit != null ? text(l.kg_co2e_per_unit) : r.kg_co2e_per_unit ?? null,
      carbon_source: l.carbon_source ?? r.carbon_source ?? null,
      includes_energy: r.includes_energy ?? false,
    })
  }
  let result
  try {
    result = priceSheet({
      name: b.name, unit: b.unit, lines, quantity: b.quantity == null ? null : text(b.quantity),
      overhead: b.overhead ? { fraction: text(b.overhead.fraction), base: b.overhead.base, source: b.overhead.source } : null,
      margin: b.margin ? { fraction: text(b.margin.fraction), source: b.margin.source } : null,
    })
  } catch (e: any) {
    throw new BooksError(String(e.message))
  }
  let actual = null
  if (b.job_id != null) {
    const [j] = await listJobs(conn, orgId, b.job_id)
    if (!j) throw new BooksError(`Job ${b.job_id} is not in these books.`)
    if (j.quantity === null) throw new BooksError(`Job ${j.job_number} has no quantity, so no cost per unit to set the sheet against.`)
    actual = j.totals.map((t) => {
      const perUnit = money(t.cost)!.div(money(j.quantity)!)
      return { currency: t.currency, job_cost: t.cost, quantity: j.quantity, per_unit: toDb(perUnit, 8)!, against_should_cost: toDb(perUnit.minus(money(result.cost)!), 8)!, margin_final: j.margin_final }
    })
  }
  const stored = { ...result, as_of: b.as_of, actual }
  const [r] = await conn.query(`INSERT INTO should_cost_sheets (org_id, sheet_name, as_of, job_id, input, result, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`, [
    orgId, b.name, b.as_of, b.job_id ?? null, JSON.stringify(b), JSON.stringify(stored), userId,
  ])
  return { sheet_id: Number((r as any).insertId), ...stored }
}

export async function listSheets(conn: Conn, orgId: number, sheetId?: number) {
  const rows = await rowsOf(
    conn,
    `SELECT sheet_id, sheet_name, as_of::text AS as_of, job_id, result, created_at FROM should_cost_sheets
      WHERE org_id = ? AND (?::integer IS NULL OR sheet_id = ?::integer) ORDER BY sheet_id DESC LIMIT 200`,
    [orgId, sheetId ?? null, sheetId ?? null],
  )
  return rows.map((r) => ({
    sheet_id: Number(r.sheet_id),
    sheet_name: String(r.sheet_name),
    as_of: String(r.as_of),
    job_id: r.job_id === null ? null : Number(r.job_id),
    created_at: r.created_at,
    ...(typeof r.result === 'string' ? JSON.parse(r.result) : r.result),
  }))
}
