/**
 * ACT-1: a confirmed bill is activity. Its lines are read here, journal entry or not, each with the months its service
 * period covers and its share of each (PER-2, lib/activity/split.ts), for the emission run, the facility inventory and
 * Site. A bill with no service period counts in its bill date's month, whole.
 */
import type { Conn } from '@/lib/ledger/books'
import { mainMonth, monthsOf, splitAmount, splitQuantity, type MonthPart } from './split'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const s = (v: unknown) => (v === null || v === undefined ? null : String(v))

/**
 * Each meter's convention over all its bills (not only one year's): true when some bill starts on the day another ends,
 * so a bill's days are end minus start.
 */
export async function meterConventions(conn: Conn, orgId: number, meterIds: number[]): Promise<Map<number, boolean>> {
  const out = new Map<number, boolean>(meterIds.map((m) => [m, false]))
  if (!meterIds.length) return out
  for (const r of await rowsOf(
    conn,
    `SELECT DISTINCT a.meter_id FROM bills a
       JOIN bills b ON b.org_id = a.org_id AND b.meter_id = a.meter_id AND b.bill_id <> a.bill_id AND NOT b.is_void
        AND b.service_start = a.service_end AND b.service_start <> b.service_end
      WHERE a.org_id = ? AND NOT a.is_void AND a.meter_id = ANY(?::integer[])`,
    [orgId, meterIds],
  )) out.set(Number(r.meter_id), true)
  return out
}

/** A bill line as activity: the line, its bill, where it was used, and its months with their shares. */
export interface ActivityLine {
  bill_line_id: number
  line_no: number
  charge_type: string
  description: string | null
  amount: string
  quantity: string | null
  unit: string | null
  entered_kg: string | null
  account_id: number
  cost_center_id: number | null
  job_id: number | null
  /** S8: the item a purchase line names (empty until a rule or a person says). */
  item_id: number | null
  bill_id: number
  bill_number: string
  credit: boolean
  is_void: boolean
  bill_date: string
  service_start: string | null
  service_end: string | null
  currency: string
  /** The bill's journal entry, when the company keeps it in a ledger here; null for activity with no entry. */
  entry_id: number | null
  /** The bill line's journal line (the entry's line for it), when there is an entry. */
  journal_line_id: number | null
  meter_id: number | null
  service_kind: string | null
  facility_id: number | null
  region: string | null
  /** Every month of the service period, and each one's share of the line (amount to the cent, quantity to 6 places). */
  months: Array<MonthPart & { amount: string; quantity: string | null; entered_kg: string | null }>
  /** The month most of its days fall in (a peak demand is read there). */
  main_month: string
}

export interface ActivityQuery {
  /** Only lines whose months touch this range (inclusive dates). */
  from: string
  to: string
  /** Only energy lines with a quantity (what the emission run counts); default every line. */
  energy?: boolean
  /** Only lines on a meter's bills (utility activity); default every bill. */
  metered?: boolean
  /** Also lines with a live posting counting in the range (a line moved out of it is taken back). */
  withPostings?: boolean
}

/**
 * The bill lines whose service period (or bill date, when there is none) touches the range, each with all its months
 * (so a share is the same whichever range asks). Voided bills are included, flagged, so a run can take their carbon back.
 */
export async function activityLines(conn: Conn, orgId: number, q: ActivityQuery): Promise<ActivityLine[]> {
  const rows = await rowsOf(
    conn,
    `SELECT bl.bill_line_id, bl.line_no, coalesce(bl.charge_type, 'other') AS charge_type, bl.description, bl.amount::text AS amount, bl.quantity::text AS quantity, bl.unit,
            bl.kg_co2e::text AS kg_co2e, bl.account_id, bl.cost_center_id, bl.job_id, bl.item_id, b.bill_id, b.bill_number, b.kind, b.is_void, b.bill_date::text AS bill_date,
            b.service_start::text AS service_start, b.service_end::text AS service_end, b.currency, b.entry_id, jl.line_id AS journal_line_id,
            b.meter_id, m.service_kind, coalesce(m.facility_id, cc.facility_id) AS facility_id, f.region_code
       FROM bills b
       JOIN bill_lines bl ON bl.bill_id = b.bill_id AND bl.org_id = b.org_id
       LEFT JOIN meters m ON m.meter_id = b.meter_id AND m.org_id = b.org_id
       LEFT JOIN cost_centers cc ON cc.cost_center_id = bl.cost_center_id AND cc.org_id = bl.org_id
       LEFT JOIN facilities f ON f.facility_id = coalesce(m.facility_id, cc.facility_id) AND f.org_id = b.org_id
       LEFT JOIN journal_lines jl ON b.entry_id IS NOT NULL AND jl.entry_id = b.entry_id AND jl.org_id = b.org_id
        AND jl.source_line_key = (CASE WHEN b.kind = 'bill' THEN 'Bill ' ELSE 'Credit memo ' END) || b.bill_number || ' line ' || bl.line_no
      WHERE b.org_id = ?
        AND (NOT ?::boolean OR (bl.charge_type = 'energy' AND bl.quantity IS NOT NULL))
        AND (NOT ?::boolean OR b.meter_id IS NOT NULL)
        AND ((CASE WHEN b.service_start IS NOT NULL AND b.service_end IS NOT NULL THEN b.service_start <= ?::date AND b.service_end >= ?::date
                   ELSE b.bill_date BETWEEN ?::date AND ?::date END)
             OR (?::boolean AND EXISTS (SELECT 1 FROM emission_postings p WHERE p.org_id = bl.org_id AND p.bill_line_id = bl.bill_line_id
                                         AND p.reversed_by_run_id IS NULL AND p.period_month BETWEEN date_trunc('month', ?::date)::date AND ?::date)))
      ORDER BY coalesce(b.service_start, b.bill_date), b.bill_id, bl.line_no`,
    [orgId, q.energy ?? false, q.metered ?? false, q.to, q.from, q.from, q.to, q.withPostings ?? false, q.from, q.to],
  )
  const conventions = await meterConventions(conn, orgId, [...new Set(rows.filter((r) => r.meter_id != null).map((r) => Number(r.meter_id)))])
  return rows.map((r) => {
    const meter = r.meter_id == null ? null : Number(r.meter_id)
    const bill = { start: s(r.service_start), end: s(r.service_end), billDate: String(r.bill_date) }
    const parts = monthsOf(bill, meter != null && conventions.get(meter) === true)
    const amounts = splitAmount(String(r.amount), parts)
    const qty = r.quantity == null ? null : splitQuantity(String(r.quantity), parts)
    const kg = r.kg_co2e == null ? null : splitQuantity(String(r.kg_co2e), parts)
    return {
      bill_line_id: Number(r.bill_line_id),
      line_no: Number(r.line_no),
      charge_type: String(r.charge_type),
      description: s(r.description),
      amount: String(r.amount),
      quantity: s(r.quantity),
      unit: s(r.unit),
      entered_kg: s(r.kg_co2e),
      account_id: Number(r.account_id),
      cost_center_id: r.cost_center_id == null ? null : Number(r.cost_center_id),
      job_id: r.job_id == null ? null : Number(r.job_id),
      item_id: r.item_id == null ? null : Number(r.item_id),
      bill_id: Number(r.bill_id),
      bill_number: String(r.bill_number),
      credit: String(r.kind) === 'credit_memo',
      is_void: r.is_void === true || Number(r.is_void) === 1,
      bill_date: String(r.bill_date),
      service_start: s(r.service_start),
      service_end: s(r.service_end),
      currency: String(r.currency).trim(),
      entry_id: r.entry_id == null ? null : Number(r.entry_id),
      journal_line_id: r.journal_line_id == null ? null : Number(r.journal_line_id),
      meter_id: meter,
      service_kind: s(r.service_kind),
      facility_id: r.facility_id == null ? null : Number(r.facility_id),
      region: s(r.region_code),
      months: parts.map((p, i) => ({ ...p, amount: amounts[i], quantity: qty ? qty[i] : null, entered_kg: kg ? kg[i] : null })),
      main_month: mainMonth(parts),
    }
  })
}

/** The months of a range ("2024-01" to "2024-12" for a calendar year). */
export const inRange = (month: string, from: string, to: string) => month >= from.slice(0, 7) && month <= to.slice(0, 7)

/** The calendar years these bills count in: every year a service period reaches, else the bill date's (PER-2). */
export async function billYears(conn: Conn, orgId: number, billIds: number[]): Promise<number[]> {
  if (!billIds.length) return []
  const rows = await rowsOf(
    conn,
    `SELECT DISTINCT generate_series(extract(year FROM coalesce(service_start, bill_date))::int, extract(year FROM coalesce(service_end, bill_date))::int) AS y
       FROM bills WHERE org_id = ? AND bill_id = ANY(?::integer[]) ORDER BY 1`,
    [orgId, billIds],
  )
  return rows.map((r) => Number(r.y))
}
