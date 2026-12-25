/**
 * The year's carbon, row by row (Stage 6, REP-2 and TR-10): what the pack, the GHG inventory and Home read so every
 * figure they give traces to the bills and file rows behind it. Read from the emission run's live postings for the
 * calendar year (each a bill line's share of a month, PER-2) joined to the bill lines they came from, and from V2's
 * facility inventory for the market-based scope 2 and scope 3. Nothing here computes carbon: it groups what the run
 * posted and names where each part came from.
 */
import type { PoolConnection } from '@/lib/db'
import Decimal from 'decimal.js'
import { facilityInventory, factors as loadFactors } from '@/lib/carbon/emissions'
import { toDb } from '@/lib/exact-money'

type Conn = PoolConnection

async function q(conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> {
  const [r] = await conn.query(sql, params)
  return r as any[]
}

/** One activity's year in one scope: a fuel burned, the grid's electricity, a purchase category. */
export interface TraceRow {
  scope: number
  /** Scope 3's GHG Protocol category, when the posting names one. */
  category: number | null
  activity: string
  quantity: string
  unit: string
  /** The kg as posted (each line rounded once to the gram): what ties to the site's figure. */
  kg: string
  /**
   * The same carbon exact: the quantity times the factor, unrounded (the rule on every screen: add the exact figures,
   * round once at display). The posted kg when the factor's unit is not the posting's.
   */
  exactKg: string
  /** The factor the run applied, kg CO2e per unit at full precision (else kg over the quantity), and its source. */
  kgPerUnit: string | null
  source: string
  region: string | null
  /** How many bills and bill lines it came from, and the file rows that carried them. */
  bills: number
  lines: number
  rows: string
}

export interface MarketPart { kwh: string; basis: string; kgPerKwh: string | null; source: string; kg: string; region: string | null }

export interface YearTrace {
  year: number
  rows: TraceRow[]
  /** Scope 2 market-based as V2's inventory works it out: instruments, then the residual mix (or the flagged fallback). */
  market: { kg: string; parts: MarketPart[]; flags: string[] }
  scope3: { category1Kg: string; fromItemsKg: string; spendKg: string; receivedKg: string; category5Kg: string; activity?: Array<{ category: number; kg: string; rows: number; source: string }> }
  /** Kg CO2e typed on bill lines as they are (no factor applied), by scope: part of the scope's figure, posted by no run. */
  entered: { scope1Kg: string; scope2Kg: string }
  /** What has no carbon behind it, and why (V2's inventory: never a silent zero). */
  uncounted: Array<{ what: string; quantity: string | null; unit: string | null; reason: string }>
  /** Purchases in the year: bills on no meter, their count and total (Home's spend). */
  purchases: { bills: number; total: string }
}

/**
 * "nycha.csv rows 2 to 13", from the bill lines' descriptions, each of which ends with the file and row it was read
 * from ("energy, column "kwh" (nycha.csv row 3)"). A line that names no row is counted as "entered".
 */
export function rowsInWords(descriptions: Array<string | null>): string {
  const byFile = new Map<string, number[]>()
  let other = 0
  for (const d of descriptions) {
    const m = /\(([^()]*?),? row (\d+)\)\s*$/.exec(String(d ?? ''))
    if (!m) { other++; continue }
    const file = m[1].trim()
    byFile.set(file, [...(byFile.get(file) ?? []), Number(m[2])])
  }
  const runs = (ns: number[]) => {
    const s = [...new Set(ns)].sort((a, b) => a - b)
    const out: string[] = []
    for (let i = 0; i < s.length; i++) {
      let j = i
      while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++
      out.push(j > i + 1 ? `${s[i]} to ${s[j]}` : j === i + 1 ? `${s[i]}, ${s[j]}` : String(s[i]))
      i = j
    }
    return { text: out.join(', '), n: s.length }
  }
  const parts = [...byFile].sort(([a], [b]) => (a < b ? -1 : 1)).map(([file, ns]) => { const r = runs(ns); return `${file} ${r.n === 1 ? 'row' : 'rows'} ${r.text}` })
  if (other) parts.push(`${other} ${other === 1 ? 'line' : 'lines'} entered on screen`)
  return parts.join('; ') || 'no rows'
}

const num = (v: unknown) => (v == null ? '0' : String(v))

/** The calendar year's carbon of a company, by scope and activity, with the rows behind each (null with no postings and no bills). */
export async function yearTrace(conn: Conn, orgId: number, year: number): Promise<YearTrace> {
  const from = `${year}-01-01`, to = `${year}-12-31`
  const grouped = await q(
    conn,
    `SELECT p.scope, p.scope3_category, p.activity, p.unit, f.source, f.region_code, f.factor_id, f.unit AS factor_unit,
            SUM(p.quantity)::text AS quantity, SUM(p.kg_co2e)::text AS kg,
            count(DISTINCT bl.bill_id)::int AS bills, count(DISTINCT bl.bill_line_id)::int AS lines,
            array_agg(DISTINCT bl.description) AS descs
       FROM emission_postings p
       JOIN ghg_factors f ON f.factor_id = p.factor_id AND f.org_id = p.org_id
       JOIN bill_lines bl ON bl.bill_line_id = p.bill_line_id AND bl.org_id = p.org_id
      WHERE p.org_id = ? AND p.reversed_by_run_id IS NULL AND p.period_month BETWEEN ?::date AND ?::date
      GROUP BY p.scope, p.scope3_category, p.activity, p.unit, f.source, f.region_code, f.factor_id, f.unit
      ORDER BY p.scope, p.activity, f.source`,
    [orgId, from, to],
  )
  const perUnit = new Map((await loadFactors(conn as any, orgId)).map((f) => [Number(f.factor_id), f]))
  const rows: TraceRow[] = grouped.map((g) => {
    const quantity = Number(g.quantity)
    const f = perUnit.get(Number(g.factor_id))
    const exact = f && String(g.factor_unit) === String(g.unit) ? new Decimal(num(g.quantity)).times(toDb(f.per_unit, 18)!) : null
    return {
      scope: Number(g.scope), category: g.scope3_category == null ? null : Number(g.scope3_category), activity: String(g.activity), unit: String(g.unit),
      quantity: num(g.quantity), kg: num(g.kg), exactKg: exact ? exact.toFixed() : num(g.kg),
      kgPerUnit: exact ? new Decimal(toDb(f!.per_unit, 18)!).toFixed() : quantity ? String(Number(g.kg) / quantity) : null,
      source: String(g.source ?? ''), region: g.region_code ?? null,
      bills: Number(g.bills), lines: Number(g.lines), rows: rowsInWords(g.descs ?? []),
    }
  })
  const inv = await facilityInventory(conn as any, orgId, { from, to })
  // T4, C1: refrigerant put back is scope 1: a line a gas, its kg rounded to the gram so the lines add to the scope.
  const gas = inv.scope_1.refrigerants
  if (gas.services) {
    const groups = new Map<string, typeof gas.rows>()
    for (const r of gas.rows) if (r.kg !== null && !new Decimal(r.kg).isZero()) groups.set(r.gasRead!, [...(groups.get(r.gasRead!) ?? []), r])
    let left = new Decimal(gas.kg_co2e)
    ;[...groups].forEach(([name, rs], i) => {
      const exactKg = rs.reduce((a, r) => a.plus(r.kg!), new Decimal(0)), lost = rs.reduce((a, r) => a.plus(r.netKg), new Decimal(0))
      // The last line takes the gram that rounding each line leaves over.
      const kg = i === groups.size - 1 ? left : exactKg.toDecimalPlaces(3)
      left = left.minus(kg)
      rows.push({
        scope: 1, category: null, activity: `refrigerant ${name}`, unit: 'kg', quantity: lost.toFixed(), kg: kg.toFixed(), exactKg: exactKg.toFixed(), kgPerUnit: exactKg.div(lost).toDecimalPlaces(6).toFixed(),
        source: gas.sources.map((x) => x.name).join('; '), region: null, bills: 0, lines: rs.length, rows: [...new Set(rs.map((r) => r.source))].join('; '),
      })
    })
  }
  const mkt = inv.scope_2_market_based as any
  const parts: MarketPart[] = []
  const flags: string[] = []
  for (const f of mkt?.by_facility ?? []) {
    for (const i of f.instruments ?? []) parts.push({ kwh: num(i.kwh_used), basis: String(i.kind), kgPerKwh: Number(i.kwh_used) ? String(Number(i.kg_co2e) / Number(i.kwh_used)) : null, source: `${i.kind} ${i.certificate_id ?? i.instrument_id}`, kg: num(i.kg_co2e), region: f.region ?? null })
    if (f.rest) parts.push({ kwh: num(f.rest.kwh), basis: String(f.rest.basis), kgPerKwh: f.rest.rate_kg_per_kwh ?? null, source: String(f.rest.source ?? ''), kg: num(f.rest.kg_co2e), region: f.region ?? null })
    flags.push(...(f.flags ?? []).map(String))
  }
  const s3 = (inv as any).scope_3
  const [p] = await q(
    conn,
    `SELECT count(*)::int AS n, coalesce(sum(total), 0)::text AS total FROM bills
      WHERE org_id = ? AND meter_id IS NULL AND kind = 'bill' AND NOT is_void
        AND (CASE WHEN service_start IS NOT NULL AND service_end IS NOT NULL THEN service_start <= ?::date AND service_end >= ?::date
                  ELSE bill_date BETWEEN ?::date AND ?::date END)`,
    [orgId, to, from, from, to],
  )
  return {
    year, rows,
    market: { kg: num(mkt?.kg_co2e), parts, flags },
    scope3: {
      category1Kg: num(s3?.category_1_purchased_goods?.kg_co2e), fromItemsKg: num(s3?.category_1_purchased_goods?.from_items),
      spendKg: num(s3?.category_1_purchased_goods?.spend_based), receivedKg: num(s3?.category_1_purchased_goods?.received),
      category5Kg: num(s3?.category_5_waste?.kg_co2e),
      activity: inv.scope_3.activity.map((a) => ({ category: a.category, kg: a.exact_kg, rows: a.rows, source: a.source.name })),
    },
    entered: { scope1Kg: num((inv as any).scope_1?.entered), scope2Kg: num((inv as any).scope_2_location_based?.entered) },
    uncounted: ((inv as any).uncounted ?? []).map((u: any) => ({ what: String(u.what), quantity: u.quantity == null ? null : String(u.quantity), unit: u.unit ?? null, reason: String(u.reason) })),
    purchases: { bills: Number(p?.n ?? 0), total: num(p?.total) },
  }
}
