/**
 * Stage 5: what the forecast and the plan read from the books, loaded once a request (lib/workspace/sql.ts): the site's
 * grid region; the factor the emission run would pick for each saved resource, today (the forecast's) and in the
 * reporting year (the site's); and every metered bill as activity (lib/activity/bills.ts), its lines' exact shares
 * gathered by calendar month for each meter: the days its bills cover in that month (whatever the year), and the
 * quantity and dollars of those days. Nothing is rounded here.
 */
import type { PoolConnection } from '@/lib/db'
import { activityLines } from '@/lib/activity/bills'
import { factors as loadFactors, pick, SERVICE_SCOPE, type Factor } from '@/lib/carbon/emissions'
import { D, RESOURCES, type FactorUse } from './changes'

type Conn = PoolConnection
/** A bill longer than this is not a monthly bill (an assessment's year): the forecast gives its year, never months from it. */
export const MONTHLY_DAYS = 62

export interface StreamMonth {
  days: number; quantity: string; amount: string; byYear: Record<string, number>
  /** The same month in each year apart (R3 months: the reporting year's own month, not every year's together). */
  years: Record<string, { days: number; quantity: string; amount: string }>
}
export interface Stream {
  meterId: number
  service: string
  unit: string | null
  /** The factor the run would pick for this meter's quantity today. */
  factor: FactorUse
  /** Calendar month ("01" to "12") to the bill days that fell in it, and their quantity and dollars. */
  months: Record<string, StreamMonth>
  days: number
  quantity: string
  amount: string
  /** A bill longer than a couple of months: the meter's figures are a year's, with no months. */
  yearly: { bill: string; days: number } | null
}
export interface ForecastBase {
  asOf: string
  /** The first forecast year: the current calendar year (PER-3, D-5). */
  year: number
  region: string | null
  /** The emission run's factor for each activity a cut can save, today and in the reporting year. */
  factors: { now: Record<string, FactorUse>; site: Record<string, FactorUse> }
  siteYear: number | null
  bills: { count: number; from: string | null; to: string | null }
  streams: Stream[]
}

const uses = (all: Factor[], activity: string, region: string | null, unit: string, day: string): FactorUse => {
  const p = pick(all, { activity, region, unit, day })
  if ('reason' in p) return { reason: p.reason }
  const f = p.factor
  return { kgPerUnit: p.qtyFactor(D(1) as any).times(f.per_unit).toString(), unit, source: `${f.factor_set ?? f.source}${f.region_code ? `, ${f.region_code}` : ''}` }
}

export async function forecastBase(conn: Conn, orgId: number, opts: { asOf: string; siteYear: number | null }): Promise<ForecastBase> {
  const [fac] = (await conn.query(`SELECT region_code FROM facilities WHERE org_id = ? ORDER BY facility_id LIMIT 1`, [orgId]))[0] as any[]
  const region = fac?.region_code ? String(fac.region_code) : null
  const all = await loadFactors(conn as any, orgId)
  const saving: Record<string, string> = {}
  for (const r of Object.values(RESOURCES)) if (r.activity) saving[r.activity] = r.unit
  const at = (day: string) => Object.fromEntries(Object.entries(saving).map(([a, unit]) => [a, uses(all, a, region, unit, day)]))
  const now = at(opts.asOf)
  const site = opts.siteYear != null ? at(`${opts.siteYear}-12-31`) : now

  const lines = (await activityLines(conn as any, orgId, { from: '1900-01-01', to: '2999-12-31', metered: true })).filter((l) => !l.is_void)
  const byMeter = new Map<number, Stream & { seen: Set<number> }>()
  let from: string | null = null, to: string | null = null
  const bills = new Set<number>()
  for (const l of lines) {
    const m = l.meter_id!
    if (!byMeter.has(m)) byMeter.set(m, { meterId: m, service: l.service_kind ?? 'other', unit: null, factor: { reason: 'no quantity on the bills' }, months: {}, days: 0, quantity: '0', amount: '0', yearly: null, seen: new Set() })
    const s = byMeter.get(m)!
    const sign = l.credit ? -1 : 1
    const start = l.service_start ?? l.bill_date, end = l.service_end ?? l.bill_date
    if (!from || start < from) from = start
    if (!to || end > to) to = end
    bills.add(l.bill_id)
    const of = l.months.reduce((d, p) => d + p.days, 0)
    if (!s.seen.has(l.bill_id)) {
      s.seen.add(l.bill_id)
      if (of > MONTHLY_DAYS && (!s.yearly || of > s.yearly.days)) s.yearly = { bill: l.bill_number, days: of }
      for (const p of l.months) {
        const k = p.month.slice(5, 7)
        s.months[k] ??= { days: 0, quantity: '0', amount: '0', byYear: {}, years: {} }
        s.months[k].days += p.days
        s.months[k].byYear[p.month.slice(0, 4)] = (s.months[k].byYear[p.month.slice(0, 4)] ?? 0) + p.days
        const y = (s.months[k].years[p.month.slice(0, 4)] ??= { days: 0, quantity: '0', amount: '0' })
        y.days += p.days
      }
      s.days += of
    }
    const counted = l.charge_type === 'energy' && l.quantity != null && l.unit != null && (s.unit == null || s.unit === l.unit)
    if (counted) s.unit = l.unit
    for (const p of l.months) {
      const k = p.month.slice(5, 7)
      const share = D(p.days).div(of).times(sign)
      s.months[k].amount = D(s.months[k].amount).plus(D(l.amount).times(share)).toString()
      if (counted) s.months[k].quantity = D(s.months[k].quantity).plus(D(l.quantity!).times(share)).toString()
      const y = s.months[k].years[p.month.slice(0, 4)]
      y.amount = D(y.amount).plus(D(l.amount).times(share)).toString()
      if (counted) y.quantity = D(y.quantity).plus(D(l.quantity!).times(share)).toString()
    }
    s.amount = D(s.amount).plus(D(l.amount).times(sign)).toString()
    if (counted) s.quantity = D(s.quantity).plus(D(l.quantity!).times(sign)).toString()
  }
  const streams = [...byMeter.values()].map(({ seen, ...s }) => ({
    ...s,
    factor: s.unit && SERVICE_SCOPE[s.service] ? uses(all, s.service, region, s.unit, opts.asOf) : { reason: s.unit ? `${s.service} has no scope in these books` : 'no quantity on the bills' },
  }))
  return { asOf: opts.asOf, year: Number(opts.asOf.slice(0, 4)), region, factors: { now, site }, siteYear: opts.siteYear, bills: { count: bills.size, from, to }, streams }
}
