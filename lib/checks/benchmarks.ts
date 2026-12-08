// Peer benchmarks (V2 Phase 7; DISCOVERY.md: the 22,909 ITAC plants). A
// facility's year from its own bills, beside plants of its industry assessed
// by DOE's Industrial Training and Assessment Centers from FY2015 on
// (lib/checks/itac-peers.json, made by scripts/fixtures/itac-peers.mjs: only
// counts and quartiles leave the workbook):
//
//   non-kWh share        electricity's demand and fees over all of it
//   energy per sales     every energy bill over revenue
//   kWh per hour         when the plant gives its production hours
//   $ per kWh, per MMBtu what it paid for consumption and for gas
//
// Each sits in a quarter of its peers (below the 25th percentile, to the
// median, to the 75th, above it), against the six-digit NAICS group when it
// has plants enough, the four-digit one, and all plants.

import { money, toDb, type Money } from '@/lib/exact-money'
import { type Conn } from '@/lib/ledger/books'
import { DEFINED_UNITS, EPA_FUELS_2025 } from '@/lib/carbon/factors'
import peers from './itac-peers.json'
import { activityLines, inRange } from '@/lib/activity/bills'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const zero = () => money(0)!

type Metric = 'non_kwh_share' | 'energy_cost_per_sales' | 'kwh_per_production_hour' | 'electricity_cost_per_kwh' | 'gas_cost_per_mmbtu'
type Stat = { n: number; p25?: number; median?: number; p75?: number }

export const PEERS = peers as unknown as {
  source: string
  url: string
  plants_in_workbook: number
  from_fiscal_year: number
  plants_from_fiscal_year: number
  all: Record<Metric, Stat>
  groups: Record<string, { plants: number } & Record<Metric, Stat>>
}

/** The groups a facility is set against, closest first: six-digit NAICS, four-digit, all plants. */
export function peerGroups(naics: string | null) {
  const out: Array<{ group: string; plants: number; stats: Record<Metric, Stat> }> = []
  if (naics && PEERS.groups[`naics6:${naics}`]) out.push({ group: `NAICS ${naics}`, plants: PEERS.groups[`naics6:${naics}`].plants, stats: PEERS.groups[`naics6:${naics}`] })
  if (naics && PEERS.groups[`naics4:${naics.slice(0, 4)}`]) out.push({ group: `NAICS ${naics.slice(0, 4)}`, plants: PEERS.groups[`naics4:${naics.slice(0, 4)}`].plants, stats: PEERS.groups[`naics4:${naics.slice(0, 4)}`] })
  out.push({ group: 'all plants', plants: PEERS.plants_from_fiscal_year, stats: PEERS.all })
  return out
}

export function quarter(value: number, s: Stat): string | null {
  if (!s.n || s.p25 === undefined || s.median === undefined || s.p75 === undefined) return null
  if (value < s.p25) return 'below the 25th percentile'
  if (value < s.median) return 'between the 25th percentile and the median'
  if (value <= s.p75) return 'between the median and the 75th percentile'
  return 'above the 75th percentile'
}

/** A facility's figures from its bills over a period, and where they sit among its peers. */
export async function facilityBenchmark(conn: Conn, orgId: number, q: { facility_id: number; from: string; to: string; production_hours?: number | null; production_hours_from?: string | null }) {
  const [fac] = await rowsOf(conn, `SELECT facility_id, facility_name, naics_code FROM facilities WHERE facility_id = ? AND org_id = ?`, [q.facility_id, orgId])
  if (!fac) return null
  // ACT-1, PER-2: the facility's bill lines as activity (journal entry or not), each its period's share by service days.
  const lines = (await activityLines(conn, orgId, { from: q.from, to: q.to, metered: true }))
    .filter((l) => !l.is_void && l.facility_id === q.facility_id)
    .map((l) => {
      const months = l.months.filter((m) => inRange(m.month, q.from, q.to))
      return {
        service_kind: l.service_kind, charge_type: l.charge_type, unit: l.unit, kind: l.credit ? 'credit_memo' : 'bill',
        amount: toDb(months.reduce((t, m) => t.plus(money(m.amount)!), zero()), 2)!,
        quantity: l.quantity === null ? null : toDb(months.reduce((t, m) => t.plus(money(m.quantity!)!), zero()), 6),
      }
    })
  const signed = (l: any) => money(String(l.amount))!.times(String(l.kind) === 'credit_memo' ? -1 : 1)
  const elec = lines.filter((l) => String(l.service_kind) === 'electricity')
  const energyKwh = elec.filter((l) => String(l.charge_type) === 'energy')
  const consumption = energyKwh.reduce((t, l) => t.plus(signed(l)), zero())
  const kwh = energyKwh.reduce((t, l) => {
    const d = DEFINED_UNITS[String(l.unit)]
    return d && d.to === 'kWh' && l.quantity !== null ? t.plus(money(String(l.quantity))!.times(money(d.factor)!)) : t
  }, zero())
  const demandAndFees = elec.filter((l) => String(l.charge_type) !== 'energy').reduce((t, l) => t.plus(signed(l)), zero())
  const energyMeters = new Set(['electricity', 'naturalGas', 'propane', 'steam', 'heat'])
  const energyCost = lines.filter((l) => energyMeters.has(String(l.service_kind))).reduce((t, l) => t.plus(signed(l)), zero())
  const gasLines = lines.filter((l) => String(l.service_kind) === 'naturalGas' && String(l.charge_type) === 'energy' && l.quantity !== null)
  const heat = EPA_FUELS_2025.find((f) => f.activity === 'naturalGas')!.heat_content
  let mmbtu: Money | null = zero()
  for (const l of gasLines) {
    const unit = String(l.unit)
    const d = DEFINED_UNITS[unit]
    const per = d && d.to === 'MMBtu' ? money(d.factor)! : heat[unit] ? money(heat[unit])! : null
    if (per === null) {
      mmbtu = null
      break
    }
    mmbtu = mmbtu!.plus(money(String(l.quantity))!.times(per))
  }
  const gasCost = gasLines.reduce((t, l) => t.plus(signed(l)), zero())
  const [rev] = await rowsOf(
    conn,
    `SELECT coalesce(SUM(l.credit) - SUM(l.debit), 0) AS revenue FROM journal_lines l JOIN journal_entries e ON e.entry_id = l.entry_id AND e.org_id = l.org_id
       JOIN gl_accounts a ON a.account_id = l.account_id AND a.org_id = l.org_id
      WHERE l.org_id = ? AND l.facility_id = ? AND a.account_type = 'income' AND e.posting_date BETWEEN ?::date AND ?::date AND NOT e.is_opening`,
    [orgId, q.facility_id, q.from, q.to],
  )
  const revenue = money(String(rev.revenue))!
  const electricity = consumption.plus(demandAndFees)
  const figures: Record<Metric, Money | null> = {
    non_kwh_share: electricity.greaterThan(0) && consumption.greaterThan(0) ? demandAndFees.div(electricity) : null,
    energy_cost_per_sales: revenue.greaterThan(0) && energyCost.greaterThan(0) ? energyCost.div(revenue) : null,
    kwh_per_production_hour: q.production_hours && kwh.greaterThan(0) ? kwh.div(q.production_hours) : null,
    electricity_cost_per_kwh: kwh.greaterThan(0) ? consumption.div(kwh) : null,
    gas_cost_per_mmbtu: mmbtu !== null && mmbtu.greaterThan(0) ? gasCost.div(mmbtu) : null,
  }
  const groups = peerGroups(fac.naics_code === null ? null : String(fac.naics_code))
  return {
    facility_id: Number(fac.facility_id),
    facility_name: String(fac.facility_name),
    naics_code: fac.naics_code === null ? null : String(fac.naics_code),
    period: { from: q.from, to: q.to },
    peers: { source: PEERS.source, url: PEERS.url, from_fiscal_year: PEERS.from_fiscal_year },
    metrics: (Object.keys(figures) as Metric[]).map((k) => {
      const value = figures[k]
      return {
        metric: k,
        value: value === null ? null : toDb(value, 6),
        ...(k === 'kwh_per_production_hour' && value !== null && q.production_hours_from ? { from: q.production_hours_from } : {}),
        beside: groups.map((g) => ({
          group: g.group,
          plants: g.stats[k]?.n ?? 0,
          p25: g.stats[k]?.p25 ?? null,
          median: g.stats[k]?.median ?? null,
          p75: g.stats[k]?.p75 ?? null,
          where: value === null ? null : quarter(value.toNumber(), g.stats[k] ?? { n: 0 }),
        })),
      }
    }),
  }
}
