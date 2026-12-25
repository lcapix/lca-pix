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
import { exactCarbon } from './shares'
import { facilityBenchmark } from '@/lib/checks/benchmarks'
import type { ItacFact, ItacRecord, ItacStream } from './itac'
import type { SiteBill } from '@/lib/checks/verdict'
import { activityLines, inRange, meterConventions, type ActivityLine } from '@/lib/activity/bills'
import { shareIn } from '@/lib/activity/split'
import { money, toDb, type Money } from '@/lib/exact-money'
import { PRODUCTION_HOURS } from '@/lib/costing/jobs'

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
  /** Scope 1 by fuel (SITE-1): each fuel the run counted, its quantity in the factor's unit (MMBtu) and its kg CO2e. */
  fuels?: Array<{ activity: string; quantity: string; unit: string; kg: string }>
  /** Scope 1 and location-based scope 2 together, exact (unrounded): what Plan's effect subtracts from and rounds once. */
  exactKg?: string
  /** T4, C1: the part of scope 1 that is refrigerant put back into equipment, and what counts it; absent with none. */
  refrigerants?: { kg: string; services: number; netKg: string }
  /** T4, C1: the scope 3 categories counted from travel, commuting and freight rows. */
  scope3Rows?: number[]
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
export interface SiteRecords {
  billMonths: string[]; purchases: number; payroll: number; hoursLogged: number; wasteManifests: number
  /** R6.14 item 3: the year's waste against the steps that carry it (lib/plant/waste.ts), set once the products are loaded. */
  waste?: import('@/lib/plant/waste').WasteSummary
}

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
  /** The year's cost of its bills, each line's share kept exact and the total rounded once, at the end. */
  cost: string
}

/**
 * The utility bills a period's check reads (CHK-1): each bill on a meter whose service period touches the period, or,
 * with no service period, dated in it; its energy line's quantity and unit, and its total.
 */
export async function periodBills(conn: Conn, orgId: number, from: string, to: string, facilityId: number | null = null): Promise<SiteBill[]> {
  const rows = await q(
    conn,
    `SELECT b.bill_id, b.document_id, b.bill_number, b.meter_id, m.service_kind, b.bill_date::text AS bill_date, b.service_start::text AS ss, b.service_end::text AS se, b.total::text AS total,
            (SELECT f.facility_name FROM facilities f WHERE f.facility_id = m.facility_id AND f.org_id = m.org_id AND ?::integer IS NULL AND EXISTS (SELECT 1 FROM facilities o WHERE o.org_id = f.org_id AND o.facility_id <> f.facility_id)) AS site,
            (SELECT l.quantity::text FROM bill_lines l WHERE l.bill_id = b.bill_id AND l.org_id = b.org_id AND l.charge_type = 'energy' AND l.quantity IS NOT NULL ORDER BY l.line_no LIMIT 1) AS quantity,
            (SELECT l.unit FROM bill_lines l WHERE l.bill_id = b.bill_id AND l.org_id = b.org_id AND l.charge_type = 'energy' AND l.quantity IS NOT NULL ORDER BY l.line_no LIMIT 1) AS unit
       FROM bills b JOIN meters m ON m.meter_id = b.meter_id AND m.org_id = b.org_id
      WHERE b.org_id = ? AND b.kind = 'bill' AND NOT b.is_void AND (?::integer IS NULL OR m.facility_id = ?::integer)
        AND (CASE WHEN b.service_start IS NOT NULL AND b.service_end IS NOT NULL THEN b.service_start <= ?::date AND b.service_end >= ?::date
                  ELSE b.bill_date BETWEEN ?::date AND ?::date END)
      ORDER BY b.meter_id, b.service_start NULLS LAST, b.bill_id`,
    [facilityId, orgId, facilityId, facilityId, to, from, from, to],
  )
  // PER-2: whether each meter's bills share their boundary day is read over all its bills, not only this period's.
  const shares = await meterConventions(conn as any, orgId, [...new Set(rows.map((r) => Number(r.meter_id)))])
  return rows.map((r) => ({
    id: Number(r.bill_id), number: String(r.bill_number ?? r.bill_id), meter: Number(r.meter_id), service: String(r.service_kind), billDate: String(r.bill_date),
    start: r.ss ?? null, end: r.se ?? null, quantity: r.quantity ?? null, unit: r.unit ?? null, total: String(r.total),
    endExclusive: shares.get(Number(r.meter_id)) === true, ...(r.site ? { site: String(r.site) } : {}), ...(r.document_id != null ? { documentId: Number(r.document_id) } : {}),
  }))
}

const CODE: Record<string, Record<string, string>> = {
  electricity: { energy: 'EC', demand: 'ED', fee: 'EF', fixed: 'EF', tax: 'EF', other: 'EF', credit: 'EF' },
  naturalGas: { energy: 'E2' },
  // The ITAC codes of the other fuels the books take (E3 LPG, E5 No. 2 fuel oil, which a diesel bill is read as); propane
  // keeps its own name.
  lpg: { energy: 'E3' }, fuelOil2: { energy: 'E5' },
}
const LABEL: Record<string, string> = { EC: 'Electricity used', ED: 'Electricity demand', EF: 'Electricity fees and other charges', E2: 'Natural gas', E3: 'LPG', E5: 'Fuel oil No. 2' }
const SERVICE: Record<string, string> = { electricity: 'Electricity', naturalGas: 'Natural gas', propane: 'Propane', water: 'Water', steam: 'Steam', fuelOil: 'Fuel oil', fuelOil2: 'Fuel oil No. 2', lpg: 'LPG' }
const FUEL_NAME: Record<string, string> = { naturalGas: 'Natural gas', propane: 'Propane', lpg: 'LPG', fuelOil2: 'Fuel oil No. 2' }
const CHARGE: Record<string, string> = { energy: 'used', demand: 'demand', fee: 'fees', fixed: 'fixed charges', tax: 'taxes', other: 'other charges', credit: 'credits' }
const words = (k: string) => k.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
/** A charge's own name from its meter service and charge type, never from whichever bill line came last. */
export function chargeLabel(service: string, charge: string): string {
  if (charge === 'energy' && service !== 'electricity' && FUEL_NAME[service]) return FUEL_NAME[service]
  const s = SERVICE[service] ?? words(service).replace(/^./, (c) => c.toUpperCase())
  return `${s} ${CHARGE[charge] ?? words(charge)}`
}

/** Scope 1 by fuel from the inventory's postings (every facility's added up), in the order fuels are named. */
function scope1Fuels(rows: Array<{ scope: number; activity: string; quantity: string; unit: string; kg_co2e: string }>) {
  const by = new Map<string, { activity: string; quantity: Money; unit: string; kg: Money }>()
  for (const r of rows) {
    if (Number(r.scope) !== 1) continue
    const f = by.get(`${r.activity}|${r.unit}`) ?? { activity: String(r.activity), quantity: money(0)!, unit: String(r.unit), kg: money(0)! }
    f.quantity = f.quantity.plus(money(r.quantity)!); f.kg = f.kg.plus(money(r.kg_co2e)!)
    by.set(`${r.activity}|${r.unit}`, f)
  }
  return [...by.values()].map((f) => ({ activity: f.activity, quantity: toDb(f.quantity, 6)!, unit: f.unit, kg: toDb(f.kg, 3)! }))
}

/** PER-2: each bill with every calendar year its service period reaches (its bill date's, with none). */
const BILL_YEARS = `SELECT b.bill_id, b.meter_id, generate_series(extract(year FROM coalesce(b.service_start, b.bill_date))::int,
                                                  extract(year FROM coalesce(b.service_end, b.bill_date))::int) AS y
                      FROM bills b WHERE b.org_id = ? AND NOT b.is_void`

/**
 * The year the site's utility bills cover: the latest, unless it is plainly partial: fewer bills reach it than the year
 * before (a log of 2024's bills whose last runs to 23 January 2025 reaches 2025 with one bill). Null with no bills.
 */
export async function billsYear(conn: Conn, orgId: number): Promise<number | null> {
  const years = await q(conn, `SELECT y, count(*)::int AS n FROM (${BILL_YEARS}) t WHERE meter_id IS NOT NULL GROUP BY 1 ORDER BY 1 DESC LIMIT 2`, [orgId])
  const [last, before] = years.map((r) => ({ y: Number(r.y), n: Number(r.n) }))
  return !last ? null : before && before.y === last.y - 1 && before.n > last.n ? before.y : last.y
}

/** PER-1: the calendar years the company's records cover (a bill, or anything posted), latest first: the years it can report. */
export async function recordYears(conn: Conn, orgId: number): Promise<number[]> {
  const rows = await q(
    conn,
    `SELECT y FROM (SELECT y FROM (${BILL_YEARS}) b
                    UNION SELECT extract(year FROM posting_date)::int FROM journal_entries WHERE org_id = ?) t ORDER BY y DESC`,
    [orgId, orgId],
  )
  return rows.map((r) => Number(r.y))
}

/**
 * The site in a year from its posted utility bills, or null when it has none. The year is the reporting year the person
 * chose (PER-1), else the year the bills cover. T4, C3: `facilityId` gives one site's own year (its meters' bills, its
 * inventory), null when it has none; without it, the whole company.
 */
export async function siteFromBooks(conn: Conn, orgId: number, evidence?: ItacRecord | null, chosen?: number | null, facilityId: number | null = null): Promise<SiteBooks | null> {
  const covered = await billsYear(conn, orgId)
  if (covered == null) return null
  const year = chosen ?? covered
  const from = `${year}-01-01`, to = `${year}-12-31`
  // PER-2: the year's part of each bill line, by its service period split by days (lib/activity/split.ts): an amount
  // kept exact (its days in the year over its days), rounded to the cent only in each total shown; a quantity to six
  // places. A demand line's quantity is the bill's peak kW, which is not split: it is read whole in the month most of
  // the bill's days fall in.
  const lines = (await activityLines(conn as any, orgId, { from, to, metered: true })).filter((l) => !l.is_void && (facilityId === null || l.facility_id === facilityId))
  if (facilityId !== null && !lines.length) return null
  const inYear = (m: string) => inRange(m, from, to)
  const share = (l: ActivityLine) => {
    const months = l.months.filter((m) => inYear(m.month))
    const amount = shareIn(l.amount, l.months, inYear)
    const quantity = l.quantity == null ? null
      : l.charge_type === 'demand' ? (inYear(l.main_month) ? money(l.quantity)! : null)
      : months.reduce((a, m) => a.plus(money(m.quantity!)!), money(0)!)
    return { amount, quantity }
  }
  type Group = { service: string; charge: string; amount: Money; quantity: Money | null; unit: string | null; bills: Set<number>; heads: Set<string>; src: string | null }
  const groups = new Map<string, Group>()
  for (const l of lines) {
    const service = l.service_kind ?? 'other', charge = l.charge_type
    const g = groups.get(`${service}|${charge}`) ?? { service, charge, amount: money(0)!, quantity: null, unit: null, bills: new Set<number>(), heads: new Set<string>(), src: null }
    const p = share(l)
    g.amount = g.amount.plus(p.amount)
    if (p.quantity) g.quantity = (g.quantity ?? money(0)!).plus(p.quantity)
    if (l.unit && (!g.unit || l.unit > g.unit)) g.unit = l.unit
    g.bills.add(l.bill_id)
    // Where the charge was read: the column its lines name, and the file, without any one row's number.
    const d = l.description ?? ''
    g.heads.add(d.split(' (')[0])
    const src = (d.split(' (')[1] ?? '').split(' row ')[0]
    if (g.src === null || src < g.src) g.src = src
    groups.set(`${service}|${charge}`, g)
  }
  const rows = [...groups.values()].sort((a, b) => (a.service === b.service ? (a.charge < b.charge ? -1 : 1) : a.service < b.service ? -1 : 1)).map((g) => ({
    service_kind: g.service, charge_type: g.charge, exact: g.amount, amount: toDb(g.amount, 2)!, quantity: g.quantity ? toDb(g.quantity, 6) : null, unit: g.unit,
    bills: g.bills.size, what: [...g.heads].sort()[0] || null, src: g.src || null, kinds: g.heads.size,
  }))
  const bills = new Set(lines.map((l) => l.bill_id)).size
  // The year's cost, rounded once at the end: each row is rounded on its own, so the rows can add up to a cent more or
  // less than it (NYCHA 2024: $259,032.91, its three rows $259,032.92).
  const cost = toDb(rows.reduce((t, r) => t.plus(r.exact), money(0)!), 2)!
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
    const cell = `${n} ${n === 1 ? 'bill' : 'bills'}, their days in ${year}: ${what}${Number(r.kinds) > 1 ? ' and others' : ''}${src && !what.includes(src) ? `, ${src}` : ''}`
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
  // Demand by month: a bill's demand line is the peak of the month most of its days fall in; a month two bills peak in
  // keeps the higher.
  const peakOf = new Map<string, { kw: Money; unit: string | null }>()
  for (const l of lines) {
    if (l.service_kind !== 'electricity' || l.charge_type !== 'demand' || l.quantity == null || !inYear(l.main_month)) continue
    const was = peakOf.get(l.main_month), kw = money(l.quantity)!
    peakOf.set(l.main_month, { kw: was && was.kw.gt(kw) ? was.kw : kw, unit: was && was.unit && l.unit && was.unit > l.unit ? was.unit : l.unit })
  }
  const peaks = [...peakOf.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([month, p]) => ({ month, kw: toDb(p.kw, 6)!, unit: p.unit }))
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
    `SELECT (SELECT count(*)::int FROM bills WHERE org_id = ? AND meter_id IS NULL AND NOT is_void
                AND (CASE WHEN service_start IS NOT NULL AND service_end IS NOT NULL THEN service_start <= ?::date AND service_end >= ?::date
                          ELSE bill_date BETWEEN ?::date AND ?::date END)) AS purchases,
            (SELECT count(*)::int FROM payroll_runs WHERE org_id = ? AND pay_date BETWEEN ?::date AND ?::date) AS payroll,
            (SELECT count(*)::int FROM job_hours WHERE org_id = ? AND work_date BETWEEN ?::date AND ?::date AND driver <> ?) AS hours,
            (SELECT count(*)::int FROM waste_manifests WHERE org_id = ? AND shipped_on BETWEEN ?::date AND ?::date) AS waste`,
    // Labour is people's logged time: a production log's run hours (fault 12) are the plant's hours, not labour records.
    [orgId, to, from, from, to, orgId, from, to, orgId, from, to, PRODUCTION_HOURS, orgId, from, to],
  )
  // The months of the year the meters' bills cover (days of a service period in them).
  const billMonths = [...new Set(lines.flatMap((l) => l.months.filter((m) => inYear(m.month)).map((m) => m.month)))].sort()
  const records: SiteRecords = { billMonths, purchases: Number(counts?.purchases ?? 0), payroll: Number(counts?.payroll ?? 0), hoursLogged: Number(counts?.hours ?? 0), wasteManifests: Number(counts?.waste ?? 0) }
  const [facility] = await q(conn, `SELECT facility_id, facility_name, naics_code, region_code FROM facilities WHERE org_id = ? AND (?::integer IS NULL OR facility_id = ?::integer) ORDER BY facility_id LIMIT 1`, [orgId, facilityId, facilityId])
  const fact = (value: number | string | null, unit = ''): ItacFact => ({ value, unit, cell: 'not in the books' })
  const plant: ItacRecord['plant'] = evidence?.plant ?? {
    id: facility?.facility_name ?? 'Site', fiscalYear: fact(year), naics: fact(facility?.naics_code ?? null), state: fact(null), products: fact(null),
    salesCents: fact(null), employees: fact(null), plantAreaSqFt: fact(null), productionLevel: fact(null), productionHours: fact(null),
  }
  const record: ItacRecord = {
    source: { name: 'Books: posted utility bills', url: '', file: evidence ? `${evidence.source.file}, entered as ${bills} utility bill(s)` : `${bills} utility bill(s), their days in ${year}` },
    plant: { ...plant, fiscalYear: { ...plant.fiscalYear, value: year } },
    streams: [...byCode.values()],
    recommendations: evidence?.recommendations ?? [],
  }
  const inv = await facilityInventory(conn as any, orgId, { from, to, facility_id: facilityId })
  const loc = inv.scope_2_location_based as any, mkt = inv.scope_2_market_based as any
  const facLoc = (loc?.by_facility ?? [])[0], facMkt = (mkt?.by_facility ?? [])[0]
  // Her rule (2026-12-11): a year counted at the nearest edition loaded says so beside its source.
  const nearest: string[] = (inv as any).nearest_edition ?? []
  const stoodIn = (elec: boolean) => nearest.filter((n) => n.startsWith('electricity') === elec).map((n) => `; ${n}`).join('')
  const emissions: SiteEmissions = {
    scope1Kg: String(inv.scope_1.kg_co2e), scope2LocationKg: String(loc.kg_co2e), scope2MarketKg: String(mkt.kg_co2e),
    sources: {
      scope1: `the ${year} emissions from the bills: fuels at the factor library's factors${stoodIn(false)}`,
      scope2Location: `the ${year} emissions from the bills: grid electricity at eGRID ${facLoc?.region ?? facility?.region_code ?? '(no grid subregion set)'}${stoodIn(true)}`,
      scope2Market: `the ${year} emissions from the bills: ${facMkt?.rest?.basis ?? 'instruments and the residual mix'}${facMkt?.rest?.source ? ` (${tidyNumbers(String(facMkt.rest.source))})` : ''}`,
    },
    uncounted: ((inv as any).uncounted ?? []).map((u: any) => ({ what: String(u.what), quantity: u.quantity == null ? null : String(u.quantity), unit: u.unit ?? null, reason: String(u.reason) })),
    scope3Kg: String(Number((inv as any).scope_3?.category_1_purchased_goods?.kg_co2e ?? 0) + Number((inv as any).scope_3?.category_5_waste?.kg_co2e ?? 0) + inv.scope_3.activity.reduce((a, x) => a + Number(x.kg_co2e), 0)),
    fuels: scope1Fuels((inv as any).by_activity ?? []),
    ...(inv.scope_1.refrigerants.services ? { refrigerants: {
      kg: inv.scope_1.refrigerants.kg_co2e, services: inv.scope_1.refrigerants.services,
      netKg: inv.scope_1.refrigerants.rows.filter((r) => r.kg !== null && !r.firstFill).reduce((a, r) => a.plus(r.netKg), money(0)!).toFixed(),
    } } : {}),
    scope3Rows: inv.scope_3.activity.map((a) => a.category),
    // The inventory adds postings rounded to the gram; each line's exact figure replaces its posted one (exactCarbon).
    // (Every site's lines together, so only the company's own view carries it.)
    exactKg: facilityId !== null ? undefined : [...(await exactCarbon(conn as any, orgId, from, to)).values()].reduce((a, x) => a.plus(x.exact).minus(x.posted), money(String(inv.scope_1.kg_co2e))!.plus(String(loc.kg_co2e))).toString(),
  }
  // The company view: every facility with bills in the year, its own figures and its peers (V2's benchmark; the plant's
  // production hours from the ITAC record when there is one, for kWh per production hour).
  const facilities: SiteFacility[] = []
  const byFacility = new Map<number, { bills: Set<number>; cost: Money }>()
  for (const l of lines) {
    if (l.facility_id == null) continue
    const f = byFacility.get(l.facility_id) ?? { bills: new Set<number>(), cost: money(0)! }
    f.bills.add(l.bill_id); f.cost = f.cost.plus(share(l).amount)
    byFacility.set(l.facility_id, f)
  }
  // T4, C1: a site with refrigerant, travel or freight rows and no bill is a site of the year too.
  const withRows = facilityId !== null ? [] : (await q(conn,
    `SELECT facility_id FROM refrigerant_events WHERE org_id = ? AND ended_at IS NULL AND serviced_on BETWEEN ?::date AND ?::date
     UNION SELECT facility_id FROM activity_records WHERE org_id = ? AND ended_at IS NULL AND kind <> 'chemical' AND happened_on BETWEEN ?::date AND ?::date`,
    [orgId, from, to, orgId, from, to])).map((r) => Number(r.facility_id))
  for (const id of withRows) if (!byFacility.has(id)) byFacility.set(id, { bills: new Set<number>(), cost: money(0)! })
  const facRows = byFacility.size
    ? await q(conn, `SELECT facility_id, facility_name, naics_code, region_code FROM facilities WHERE org_id = ? AND facility_id = ANY(?::integer[]) ORDER BY facility_id`, [orgId, [...byFacility.keys()]])
    : []
  for (const f of facRows) {
    const fx = { ...f, bills: byFacility.get(Number(f.facility_id))!.bills.size, cost: toDb(byFacility.get(Number(f.facility_id))!.cost, 2) }
    const one = await facilityInventory(conn as any, orgId, { from, to, facility_id: Number(fx.facility_id) })
    // Fault 12 (doc 14, R0): the ITAC record's production hours when there is one, else the hours the site's production
    // log gives for the year (job hours under the production driver, lib/workspace/sql.ts), with where they are from.
    let hours = evidence ? Number(evidence.plant.productionHours.value) || null : null
    let hoursFrom = hours ? `${hours.toLocaleString('en-US')} production hours, from the DOE ITAC record` : null
    if (!hours) {
      const [h] = await q(conn,
        `SELECT coalesce(sum(h.quantity), 0) AS hours, count(*) AS n FROM job_hours h JOIN jobs j ON j.job_id = h.job_id AND j.org_id = h.org_id
          WHERE h.org_id = ? AND j.facility_id = ? AND h.driver = ? AND h.work_date BETWEEN ?::date AND ?::date`,
        [orgId, Number(fx.facility_id), PRODUCTION_HOURS, from, to])
      if (Number(h?.hours) > 0) {
        hours = Number(h.hours)
        hoursFrom = `${hours.toLocaleString('en-US')} production hours, from ${Number(h.n) === 1 ? "the production log's row" : `${Number(h.n)} rows of the production log`} for ${year}`
      }
    }
    facilities.push({
      id: Number(fx.facility_id), name: fx.facility_name, naics: fx.naics_code ?? null, region: fx.region_code ?? null, bills: Number(fx.bills), cost: Number(fx.cost).toFixed(2),
      scope1Kg: String(one.scope_1.kg_co2e), scope2LocationKg: String((one.scope_2_location_based as any).kg_co2e), scope2MarketKg: String((one.scope_2_market_based as any).kg_co2e),
      peers: await facilityBenchmark(conn as any, orgId, { facility_id: Number(fx.facility_id), from, to, production_hours: hours, production_hours_from: hoursFrom }),
    })
  }
  return { year, facilities, bills: Number(bills), record, emissions, charges, demand, records, region: facility?.region_code ?? null, periodBills: await periodBills(conn, orgId, from, to, facilityId), cost }
}
