/**
 * The site from Books (plan 08, P2 step 4): what Site, the site what-ifs, Records' ties and the forecast read, built
 * from the utility bills the company posted (an ITAC import's year, a Green Button bill, any other) and from V2's own
 * carbon engine. Nothing here reads ITAC for energy, cost or carbon.
 *   - The year: the latest year with utility bills (a person picks another on Site in P4).
 *   - Streams: the year's bill lines by meter service and charge type, coded as ITAC codes them (EC electricity used,
 *     ED demand, EF electricity fees and fixed charges, E2 natural gas), so the site's answer reads the same either way.
 *   - Emissions: V2's facilityInventory over the year (scope 1; scope 2 location-based at the facility's eGRID region
 *     and market-based at its residual mix or instruments), from the emissions V2 posted (runEmissions on import and
 *     on each posted bill).
 *   - Plant facts no bill states (sales, production level and hours, products): the ITAC record's, when the company
 *     has one (kept as evidence with its reading); otherwise unknown, and Site says what that blocks.
 */
import { tidyNumbers } from '@/lib/text/clip'
import type { PoolConnection } from '@/lib/db'
import { facilityInventory } from '@/lib/carbon/emissions'
import { facilityBenchmark } from '@/lib/checks/benchmarks'
import type { ItacFact, ItacRecord, ItacStream } from './itac'
import type { SiteBill } from '@/lib/checks/verdict'

type Conn = PoolConnection

async function q(conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> {
  const [r] = await conn.query(sql, params)
  return r as any[]
}

export interface SiteEmissions {
  scope1Kg: string
  scope2LocationKg: string
  scope2MarketKg: string
  /** Where V2's run took each figure from (factor sets and regions), as its inventory states them. */
  sources: { scope1: string; scope2Location: string; scope2Market: string }
  /** What has no carbon behind it, and why (V2's inventory: "never zero"). */
  uncounted: Array<{ what: string; quantity: string | null; unit: string | null; reason: string }>
  /** Scope 3 as the inventory counts it (purchased goods received with their carbon or by spend, and waste bills). */
  scope3Kg: string
}

/** One facility's year (the company view): its bills' cost, its scopes, and where it sits among DOE-assessed peers. */
export interface SiteFacility {
  id: number; name: string; naics: string | null; region: string | null; bills: number; cost: string
  scope1Kg: string; scope2LocationKg: string; scope2MarketKg: string
  /** V2's facilityBenchmark: the facility's figures beside ITAC plants of its industry (counts and quartiles). */
  peers: unknown
}

/** One kind of charge on the year's bills, named by its own type and traced to its own lines (SITE-4). */
export interface SiteCharge { service: string; charge: string; label: string; cost: string; quantity: string | null; unit: string | null; bills: number; cell: string }

/** Demand as the bills state it (SITE-3): the peak kW of each month and the year's highest, never a sum of peaks. */
export interface SiteDemand { months: Array<{ month: string; kw: string }>; peakKw: string | null; peakMonth: string | null; kwMonths: string | null; unit: 'kW' | 'kW-months' }

/** What the company's records hold for the year beyond the bills (SITE-6), counted from its own tables. */
export interface SiteRecords { billMonths: string[]; purchases: number; payroll: number; hoursLogged: number; wasteManifests: number }

export interface SiteBooks {
  year: number
  facilities: SiteFacility[]
  /** The bills behind the year, for the trace. */
  bills: number
  record: ItacRecord
  emissions: SiteEmissions
  charges: SiteCharge[]
  demand: SiteDemand | null
  records: SiteRecords
  /** The first facility's grid region, for the one verdict Site, Readiness and Reports share (SITE-5). */
  region: string | null
  /** The utility bills whose service period touches the year (or dated in it, with none), for the check service (CHK-1). */
  periodBills: SiteBill[]
}

/**
 * The utility bills a period's check reads (CHK-1): each bill on a meter whose service period touches the period, or,
 * with no service period, dated in it; its energy line's quantity and unit, and its total.
 */
export async function periodBills(conn: Conn, orgId: number, from: string, to: string): Promise<SiteBill[]> {
  const rows = await q(
    conn,
    `SELECT b.bill_id, b.bill_number, b.meter_id, m.service_kind, b.bill_date::text AS bill_date, b.service_start::text AS ss, b.service_end::text AS se, b.total::text AS total,
            (SELECT l.quantity::text FROM bill_lines l WHERE l.bill_id = b.bill_id AND l.org_id = b.org_id AND l.charge_type = 'energy' AND l.quantity IS NOT NULL ORDER BY l.line_no LIMIT 1) AS quantity,
            (SELECT l.unit FROM bill_lines l WHERE l.bill_id = b.bill_id AND l.org_id = b.org_id AND l.charge_type = 'energy' AND l.quantity IS NOT NULL ORDER BY l.line_no LIMIT 1) AS unit
       FROM bills b JOIN meters m ON m.meter_id = b.meter_id AND m.org_id = b.org_id
      WHERE b.org_id = ? AND b.kind = 'bill' AND NOT b.is_void
        AND (CASE WHEN b.service_start IS NOT NULL AND b.service_end IS NOT NULL THEN b.service_start <= ?::date AND b.service_end >= ?::date
                  ELSE b.bill_date BETWEEN ?::date AND ?::date END)
      ORDER BY b.meter_id, b.service_start NULLS LAST, b.bill_id`,
    [orgId, to, from, from, to],
  )
  return rows.map((r) => ({
    id: Number(r.bill_id), number: String(r.bill_number ?? r.bill_id), meter: Number(r.meter_id), service: String(r.service_kind), billDate: String(r.bill_date),
    start: r.ss ?? null, end: r.se ?? null, quantity: r.quantity ?? null, unit: r.unit ?? null, total: String(r.total),
  }))
}

const CODE: Record<string, Record<string, string>> = {
  electricity: { energy: 'EC', demand: 'ED', fee: 'EF', fixed: 'EF', tax: 'EF', other: 'EF', credit: 'EF' },
  naturalGas: { energy: 'E2' },
}
const LABEL: Record<string, string> = { EC: 'Electricity used', ED: 'Electricity demand', EF: 'Electricity fees and other charges', E2: 'Natural gas' }
const SERVICE: Record<string, string> = { electricity: 'Electricity', naturalGas: 'Natural gas', propane: 'Propane', water: 'Water', steam: 'Steam', fuelOil: 'Fuel oil' }
const CHARGE: Record<string, string> = { energy: 'used', demand: 'demand', fee: 'fees', fixed: 'fixed charges', tax: 'taxes', other: 'other charges', credit: 'credits' }
const words = (k: string) => k.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
/** A charge's own name from its meter service and charge type, never from whichever bill line came last. */
export function chargeLabel(service: string, charge: string): string {
  if (service === 'naturalGas' && charge === 'energy') return 'Natural gas'
  const s = SERVICE[service] ?? words(service).replace(/^./, (c) => c.toUpperCase())
  return `${s} ${CHARGE[charge] ?? words(charge)}`
}

/**
 * The year the site's utility bills cover: the latest, unless it is plainly partial: fewer bills than the year before it
 * (a log of a year's bills whose last one is dated in January makes a next year of one bill). Null with no bills.
 */
export async function billsYear(conn: Conn, orgId: number): Promise<number | null> {
  const years = await q(conn, `SELECT extract(year FROM bill_date)::int AS y, count(*)::int AS n FROM bills WHERE org_id = ? AND meter_id IS NOT NULL AND NOT is_void GROUP BY 1 ORDER BY 1 DESC LIMIT 2`, [orgId])
  const [last, before] = years.map((r) => ({ y: Number(r.y), n: Number(r.n) }))
  return !last ? null : before && before.y === last.y - 1 && before.n > last.n ? before.y : last.y
}

/** PER-1: the calendar years the company's records cover (a bill, or anything posted), latest first: the years it can report. */
export async function recordYears(conn: Conn, orgId: number): Promise<number[]> {
  const rows = await q(
    conn,
    `SELECT y FROM (SELECT extract(year FROM bill_date)::int AS y FROM bills WHERE org_id = ? AND NOT is_void
                    UNION SELECT extract(year FROM posting_date)::int FROM journal_entries WHERE org_id = ?) t ORDER BY y DESC`,
    [orgId, orgId],
  )
  return rows.map((r) => Number(r.y))
}

/**
 * The site in a year from its posted utility bills, or null when it has none. The year is the reporting year the person
 * chose (PER-1), else the year the bills cover.
 */
export async function siteFromBooks(conn: Conn, orgId: number, evidence?: ItacRecord | null, chosen?: number | null): Promise<SiteBooks | null> {
  const covered = await billsYear(conn, orgId)
  if (covered == null) return null
  const year = chosen ?? covered
  const from = `${year}-01-01`, to = `${year}-12-31`
  const rows = await q(
    conn,
    `SELECT m.service_kind, coalesce(l.charge_type, 'other') AS charge_type, sum(l.amount)::text AS amount, round(sum(l.quantity)::numeric, 6)::text AS quantity, max(l.unit) AS unit,
            count(DISTINCT b.bill_id)::int AS bills, min(split_part(coalesce(l.description, '') COLLATE "C", ' (', 1)) AS what,
            min(split_part(split_part(coalesce(l.description, '') COLLATE "C", ' (', 2), ' row ', 1)) AS src, count(DISTINCT split_part(coalesce(l.description, '') COLLATE "C", ' (', 1))::int AS kinds
       FROM bills b JOIN meters m ON m.meter_id = b.meter_id AND m.org_id = b.org_id
       JOIN bill_lines l ON l.bill_id = b.bill_id AND l.org_id = b.org_id
      WHERE b.org_id = ? AND NOT b.is_void AND b.bill_date BETWEEN ?::date AND ?::date
      GROUP BY 1, 2 ORDER BY 1, 2`,
    [orgId, from, to],
  )
  const [{ n: bills }] = await q(conn, `SELECT count(*)::int AS n FROM bills WHERE org_id = ? AND meter_id IS NOT NULL AND NOT is_void AND bill_date BETWEEN ?::date AND ?::date`, [orgId, from, to])
  // Each charge type is its own row, named from its type and traced to its own bill lines (SITE-4); the streams the
  // what-ifs and the forecast price (EC, ED, EF, E2) add the same rows up, each cell listing every part it holds.
  const charges: SiteCharge[] = []
  const byCode = new Map<string, ItacStream>()
  for (const r of rows) {
    const label = chargeLabel(r.service_kind, r.charge_type)
    // Where the charge was read: the column (or cell) its lines name, and the file, without any one row's number.
    const what = r.what ? String(r.what).replace(/\)$/, '') : `${r.service_kind} ${r.charge_type}`
    const src = r.src ? String(r.src).replace(/\)$/, '') : ''
    const n = Number(r.bills)
    const cell = `${n} ${n === 1 ? 'bill' : 'bills'} of ${year}: ${what}${Number(r.kinds) > 1 ? ' and others' : ''}${src && !what.includes(src) ? `, ${src}` : ''}`
    charges.push({ service: r.service_kind, charge: r.charge_type, label, cost: Number(r.amount).toFixed(2), quantity: r.quantity, unit: r.quantity != null ? r.unit : null, bills: Number(r.bills), cell })
    const code = CODE[r.service_kind]?.[r.charge_type] ?? `${r.service_kind}:${r.charge_type}`
    const s = byCode.get(code) ?? { code, label: LABEL[code] ?? label, costCents: 0, costCell: '', usage: null, usageUnit: null, usageCell: null }
    s.costCents = Math.round((s.costCents ?? 0) + Number(r.amount) * 100)
    const counted = code !== 'EF' && r.quantity != null
    if (counted) {
      s.usage = Number(((s.usage ?? 0) + Number(r.quantity)).toFixed(6))
      // Demand bills state each month's peak kW; the stream adds them as kW-months (what a demand tariff prices).
      s.usageUnit = code === 'ED' && r.unit === 'kW' ? 'kW-months' : r.unit
      s.usageCell = `${label}: ${cell}`
    }
    s.costCell = s.costCell ? `${s.costCell}; ${label}: ${cell}` : `${label}: ${cell}`
    byCode.set(code, s)
  }
  // Demand by month: a bill's demand line is its month's peak; a month with two bills keeps the higher.
  const peaks = await q(
    conn,
    `SELECT to_char(b.bill_date, 'YYYY-MM') AS month, max(l.quantity) AS kw, max(l.unit) AS unit
       FROM bills b JOIN meters m ON m.meter_id = b.meter_id AND m.org_id = b.org_id
       JOIN bill_lines l ON l.bill_id = b.bill_id AND l.org_id = b.org_id
      WHERE b.org_id = ? AND NOT b.is_void AND b.bill_date BETWEEN ?::date AND ?::date AND m.service_kind = 'electricity' AND l.charge_type = 'demand' AND l.quantity IS NOT NULL
      GROUP BY 1 ORDER BY 1`,
    [orgId, from, to],
  )
  const ed = byCode.get('ED')
  let demand: SiteDemand | null = null
  if (peaks.length && peaks.every((p) => p.unit === 'kW')) {
    const months = peaks.map((p) => ({ month: String(p.month), kw: String(Number(Number(p.kw).toFixed(3))) }))
    const top = months.reduce((a, m) => (Number(m.kw) > Number(a.kw) ? m : a))
    demand = { months, peakKw: top.kw, peakMonth: top.month, kwMonths: ed?.usage != null ? String(ed.usage) : null, unit: 'kW' }
  } else if (ed?.usage != null) {
    // A record that states the year's demand as one figure (an ITAC year) gives no monthly peak to show.
    demand = { months: [], peakKw: null, peakMonth: null, kwMonths: String(ed.usage), unit: 'kW-months' }
  }
  // The year's other records, counted from the company's own tables (SITE-6).
  const [counts] = await q(
    conn,
    `SELECT (SELECT coalesce(array_agg(DISTINCT to_char(bill_date, 'YYYY-MM') ORDER BY to_char(bill_date, 'YYYY-MM')), '{}') FROM bills WHERE org_id = ? AND meter_id IS NOT NULL AND NOT is_void AND bill_date BETWEEN ?::date AND ?::date) AS months,
            (SELECT count(*)::int FROM bills WHERE org_id = ? AND meter_id IS NULL AND NOT is_void AND bill_date BETWEEN ?::date AND ?::date) AS purchases,
            (SELECT count(*)::int FROM payroll_runs WHERE org_id = ? AND pay_date BETWEEN ?::date AND ?::date) AS payroll,
            (SELECT count(*)::int FROM job_hours WHERE org_id = ? AND work_date BETWEEN ?::date AND ?::date) AS hours,
            (SELECT count(*)::int FROM waste_manifests WHERE org_id = ? AND shipped_on BETWEEN ?::date AND ?::date) AS waste`,
    [orgId, from, to, orgId, from, to, orgId, from, to, orgId, from, to, orgId, from, to],
  )
  const records: SiteRecords = { billMonths: (counts?.months ?? []).map(String), purchases: Number(counts?.purchases ?? 0), payroll: Number(counts?.payroll ?? 0), hoursLogged: Number(counts?.hours ?? 0), wasteManifests: Number(counts?.waste ?? 0) }
  const [facility] = await q(conn, `SELECT facility_id, facility_name, naics_code, region_code FROM facilities WHERE org_id = ? ORDER BY facility_id LIMIT 1`, [orgId])
  const fact = (value: number | string | null, unit = ''): ItacFact => ({ value, unit, cell: 'not in the books' })
  const plant: ItacRecord['plant'] = evidence?.plant ?? {
    id: facility?.facility_name ?? 'Site', fiscalYear: fact(year), naics: fact(facility?.naics_code ?? null), state: fact(null), products: fact(null),
    salesCents: fact(null), employees: fact(null), plantAreaSqFt: fact(null), productionLevel: fact(null), productionHours: fact(null),
  }
  const record: ItacRecord = {
    source: { name: 'Books: posted utility bills', url: '', file: evidence ? `${evidence.source.file}, entered as ${bills} utility bill(s)` : `${bills} utility bill(s) of ${year}` },
    plant: { ...plant, fiscalYear: { ...plant.fiscalYear, value: year } },
    streams: [...byCode.values()],
    recommendations: evidence?.recommendations ?? [],
  }
  const inv = await facilityInventory(conn as any, orgId, { from, to })
  const loc = inv.scope_2_location_based as any, mkt = inv.scope_2_market_based as any
  const facLoc = (loc?.by_facility ?? [])[0], facMkt = (mkt?.by_facility ?? [])[0]
  const emissions: SiteEmissions = {
    scope1Kg: String(inv.scope_1.kg_co2e), scope2LocationKg: String(loc.kg_co2e), scope2MarketKg: String(mkt.kg_co2e),
    sources: {
      scope1: `the ${year} emissions from the bills: fuels at the factor library's factors`,
      scope2Location: `the ${year} emissions from the bills: grid electricity at eGRID ${facLoc?.region ?? facility?.region_code ?? '(no grid subregion set)'}`,
      scope2Market: `the ${year} emissions from the bills: ${facMkt?.rest?.basis ?? 'instruments and the residual mix'}${facMkt?.rest?.source ? ` (${tidyNumbers(String(facMkt.rest.source))})` : ''}`,
    },
    uncounted: ((inv as any).uncounted ?? []).map((u: any) => ({ what: String(u.what), quantity: u.quantity == null ? null : String(u.quantity), unit: u.unit ?? null, reason: String(u.reason) })),
    scope3Kg: String(Number((inv as any).scope_3?.category_1_purchased_goods?.kg_co2e ?? 0) + Number((inv as any).scope_3?.category_5_waste?.kg_co2e ?? 0)),
  }
  // The company view: every facility with bills in the year, its own figures and its peers (V2's benchmark; the plant's
  // production hours from the ITAC record when there is one, for kWh per production hour).
  const facilities: SiteFacility[] = []
  for (const fx of await q(
    conn,
    `SELECT f.facility_id, f.facility_name, f.naics_code, f.region_code, count(DISTINCT b.bill_id)::int AS bills, sum(b.total)::text AS cost
       FROM facilities f JOIN meters m ON m.facility_id = f.facility_id AND m.org_id = f.org_id
       JOIN bills b ON b.meter_id = m.meter_id AND b.org_id = m.org_id
      WHERE f.org_id = ? AND NOT b.is_void AND b.bill_date BETWEEN ?::date AND ?::date
      GROUP BY f.facility_id ORDER BY f.facility_id`,
    [orgId, from, to],
  )) {
    const one = await facilityInventory(conn as any, orgId, { from, to, facility_id: Number(fx.facility_id) })
    const hours = evidence ? Number(evidence.plant.productionHours.value) || null : null
    facilities.push({
      id: Number(fx.facility_id), name: fx.facility_name, naics: fx.naics_code ?? null, region: fx.region_code ?? null, bills: Number(fx.bills), cost: Number(fx.cost).toFixed(2),
      scope1Kg: String(one.scope_1.kg_co2e), scope2LocationKg: String((one.scope_2_location_based as any).kg_co2e), scope2MarketKg: String((one.scope_2_market_based as any).kg_co2e),
      peers: await facilityBenchmark(conn as any, orgId, { facility_id: Number(fx.facility_id), from, to, production_hours: hours }),
    })
  }
  return { year, facilities, bills: Number(bills), record, emissions, charges, demand, records, region: facility?.region_code ?? null, periodBills: await periodBills(conn, orgId, from, to) }
}
