/**
 * S2, S3: forecasts kept as they were made (forecast_runs, forecast_run_months; migrate-295) and what people said about a
 * bill (bill_checks; migrate-296). A forecast is kept each time utility bills are put in the books, so the next bill always
 * has one made before it; the same bills are never kept twice.
 */
import type { PoolConnection } from '@/lib/db'
import { WorkspaceError } from '@/lib/workspace/files'
import { countsAs } from '@/lib/workspace/shares'
import { D, daysInMonth } from './changes'
import type { ForecastBase } from './base'
import { billCheck, type BillAnswer, type CheckInputs, type KeptRun, type UnitMoves } from './check'
import type { ForecastProduction } from './production'
import { METHOD, nextTwelve } from './next'
import { monthIso, monthNo } from './range'

type Conn = PoolConnection
async function q(conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> {
  const [r] = await conn.query(sql, params)
  return r as any[]
}
const first = (t: number) => `${monthIso(t)}-01`
const nine = (x: string | null) => (x == null ? null : D(x).toDecimalPlaces(9).toFixed(9))
const utc = (col: string) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`

/** Keep the forecast these bills make, once: null when there is none to keep, or the last one kept says the same. */
export async function keepRun(conn: Conn, orgId: number, userId: number, base: ForecastBase): Promise<number | null> {
  const n = nextTwelve(base)
  if (!('months' in n) || !base.bills.from || !base.bills.to) return null
  const [last] = await q(conn, `SELECT run_id, method, bills_count, bills_from::text AS a, bills_to::text AS b, amount::text AS amount, kg_co2e::text AS kg FROM forecast_runs WHERE org_id = ? ORDER BY made_at DESC, run_id DESC LIMIT 1`, [orgId])
  if (last && last.method === METHOD && Number(last.bills_count) === base.bills.count && last.a === base.bills.from && last.b === base.bills.to && last.amount === nine(n.amount) && last.kg === nine(n.kg)) return null
  // The clock, not the transaction's start: a run kept after a bill in one request is later than that bill.
  const [made] = await conn.query(
    `INSERT INTO forecast_runs (org_id, made_at, made_by, method, bills_count, bills_from, bills_to, months_billed, first_month, amount, amount_low, amount_high, kg_co2e, no_range_why) VALUES (?, clock_timestamp(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, userId, METHOD, base.bills.count, base.bills.from, base.bills.to, n.monthsBilled, first(n.first), nine(n.amount), nine(n.low), nine(n.high), nine(n.kg), n.why?.slice(0, 500) ?? null])
  const id = Number((made as any).insertId)
  const rows = n.months.map((m) => [id, orgId, m.meterId, first(m.t), first(m.from), m.fromDays, m.quantity == null ? null : m.unit, nine(m.quantity), nine(m.quantityLow), nine(m.quantityHigh), nine(m.amount), nine(m.amountLow), nine(m.amountHigh), nine(m.kg)])
  await conn.query(
    `INSERT INTO forecast_run_months (run_id, org_id, meter_id, month, from_month, from_days, unit, quantity, quantity_low, quantity_high, amount, amount_low, amount_high, kg_co2e) VALUES ${rows.map((r) => `(${r.map(() => '?').join(', ')})`).join(', ')}`,
    rows.flat())
  return id
}

/** Every kept forecast, and the current answers. */
export async function loadKept(conn: Conn, orgId: number): Promise<{ runs: KeptRun[]; answers: BillAnswer[] }> {
  const runs = new Map<number, KeptRun>()
  for (const r of await q(conn, `SELECT r.run_id, ${utc('r.made_at')} AS made_at, m.meter_id, m.month::text AS month, m.quantity::text AS quantity, m.amount::text AS amount
      FROM forecast_runs r JOIN forecast_run_months m ON m.run_id = r.run_id AND m.org_id = r.org_id WHERE r.org_id = ? ORDER BY r.made_at, r.run_id, m.meter_id, m.month`, [orgId])) {
    const run = runs.get(Number(r.run_id)) ?? runs.set(Number(r.run_id), { id: Number(r.run_id), madeAt: String(r.made_at), months: [] }).get(Number(r.run_id))!
    run.months.push({ meterId: Number(r.meter_id), t: monthNo(Number(r.month.slice(0, 4)), Number(r.month.slice(5, 7))), quantity: r.quantity ?? null, amount: String(r.amount) })
  }
  const answers = (await q(conn, `SELECT c.bill_id, c.answer, c.note, ${utc('c.answered_at')} AS at, coalesce(nullif(btrim(a.full_name), ''), a.username) AS by_name
      FROM bill_checks c LEFT JOIN account a ON a.id = c.answered_by WHERE c.org_id = ? AND c.ended_at IS NULL`, [orgId]))
    .map((r) => ({ billId: Number(r.bill_id), answer: String(r.answer), note: r.note ?? null, by: r.by_name ?? null, at: String(r.at) }))
  return { runs: [...runs.values()], answers }
}

const DAY = 86_400_000
/**
 * What the change in units made takes of each service, month by month: this month's units less the same month's a year
 * before (each production record spread over its own days), times what one takes from its places. A month whose own
 * records, or last year's, have no production at all is left out: not known, never zero.
 */
export async function unitMoves(conn: Conn, orgId: number, P: ForecastProduction | undefined): Promise<UnitMoves> {
  const products = (P?.products ?? []).filter((p) => p.own && p.loads.some((l) => l.service))
  if (!products.length) return {}
  const made = new Map<number, Map<number, ReturnType<typeof D>>>(), recorded = new Set<number>()
  for (const j of await q(conn, `SELECT item_id, quantity::text AS quantity, unit, opened_on::text AS a, coalesce(closed_on, opened_on)::text AS b FROM jobs WHERE org_id = ? AND made_name IS NOT NULL AND quantity IS NOT NULL AND opened_on IS NOT NULL`, [orgId])) {
    const from = Date.parse(`${j.a}T00:00:00Z`), to = Math.max(from, Date.parse(`${j.b}T00:00:00Z`)), days = Math.round((to - from) / DAY) + 1
    const p = products.find((x) => x.row === Number(j.item_id) && countsAs(j.unit == null ? null : String(j.unit), x.unit))
    // A record of a year's total says nothing of its months.
    if (days > 62) continue
    for (let d = new Date(from); d.getTime() <= to;) {
      const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1, t = monthNo(y, m), end = Math.min(to, Date.UTC(y, m - 1, daysInMonth(y, m)))
      recorded.add(t)
      if (p) { const by = made.get(p.row) ?? made.set(p.row, new Map()).get(p.row)!; by.set(t, (by.get(t) ?? D(0)).plus(D(j.quantity).times(Math.round((end - d.getTime()) / DAY) + 1).div(days))) }
      d = new Date(end + DAY)
    }
  }
  const out: UnitMoves = {}
  for (const t of recorded) {
    if (!recorded.has(t - 12)) continue
    for (const p of products) for (const l of p.loads) {
      if (!l.service) continue
      const more = (made.get(p.row)?.get(t) ?? D(0)).minus(made.get(p.row)?.get(t - 12) ?? 0).times(l.perOne)
      const by = (out[l.service] ??= {})
      by[t] = D(by[t] ?? 0).plus(more).toFixed()
    }
  }
  return out
}

/** The answers Home offers to "Do you know what changed?". */
export const ANSWERS: ReadonlyArray<readonly [string, string]> = [
  ['made_more', 'We made more'], ['made_less', 'We made less'], ['new_machine', 'A machine was added or changed'], ['weather', 'The weather'],
  ['bill_wrong', 'The bill looks wrong'], ['not_known', 'Not known yet'], ['other', 'Something else'],
]

/** A person's answer about a bill, with the figures they saw; the answer before it ends. */
export async function answerBill(conn: Conn, orgId: number, userId: number, base: ForecastBase, kept: CheckInputs, body: any): Promise<void> {
  const billId = Number(body?.bill), answer = String(body?.answer ?? ''), note = body?.note ? String(body.note).trim() || null : null
  if (!ANSWERS.some(([k]) => k === answer)) throw new WorkspaceError('Pick what changed')
  if (answer === 'other' && !note) throw new WorkspaceError('Say what changed in the box')
  if (note && note.length > 500) throw new WorkspaceError('What changed is at most 500 characters')
  const s = base.streams.find((x) => x.bills?.some((b) => b.id === billId)), b = s?.bills?.find((x) => x.id === billId)
  const c = s && b ? billCheck(s, b, kept) : null
  if (!c) throw new WorkspaceError('That bill has no forecast to set it against')
  await conn.query(`UPDATE bill_checks SET ended_at = now(), ended_by = ? WHERE org_id = ? AND bill_id = ? AND ended_at IS NULL`, [userId, orgId, billId])
  await conn.query(`INSERT INTO bill_checks (org_id, bill_id, run_id, expected, actual, units_part, price_part, rest_part, answer, note, answered_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, billId, c.run?.id ?? null, c.expected, c.actual, c.units, c.price, c.rest, answer, note, userId])
}
