// Compliance obligations (V2 Phase 5, decision D10; migrate-214): a permit
// fee, a monitoring programme, a closure cost. An obligation's cost has four
// parts (RIGOUR.md 3): how much, when (from a date, every so many months),
// when it ends, and what is recovered (insurance, rebates, cost sharing).
//
// Its schedule lists each occurrence; its present value discounts each net
// amount to a date:
//
//   PV = sum over occurrences of (amount - recovered) / (1 + r)^t
//
// t in years from the valuation date, by whole months and the part month by
// its days. An end date the data cannot support is not invented: with no end,
// the value is shown for a ladder of horizons (1, 5, 10 and 20 years) and for
// the horizon asked, each labelled as such.

import { z } from 'zod'
import { money, toDb, type Money } from '@/lib/exact-money'
import { BooksError, orgCurrency, type Conn } from '@/lib/ledger/books'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD')
const cents = z.union([z.string(), z.number()])
const s = (v: unknown) => (v === null || v === undefined ? null : String(v))

export const ObligationBody = z
  .object({
    obligation_name: z.string().trim().min(1).max(200),
    facility_id: z.number().int().positive().optional(),
    kind: z.enum(['permit', 'monitoring', 'closure', 'reporting', 'other']),
    authority: z.string().trim().min(1).max(200).nullable().optional(),
    amount: cents,
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    every_months: z.number().int().min(1).max(600).nullable().optional(),
    starts_on: date,
    ends_on: date.nullable().optional(),
    end_basis: z.string().trim().min(1).max(255).nullable().optional(),
    recovered: cents.optional(),
    recovered_basis: z.string().trim().min(1).max(255).nullable().optional(),
    account_id: z.number().int().positive().nullable().optional(),
    source: z.string().trim().min(1).max(255),
  })
  .strict()

function cash(v: unknown, what: string): Money {
  let m: Money | null
  try {
    m = money(v)
  } catch {
    m = null
  }
  if (m === null || m.isNegative() || m.decimalPlaces() > 2) throw new BooksError(`${what}: an amount in cents, zero or more`)
  return m
}

export async function addObligation(conn: Conn, orgId: number, userId: number, b: z.infer<typeof ObligationBody>): Promise<number> {
  const amount = cash(b.amount, 'amount')
  const recovered = cash(b.recovered ?? 0, 'recovered')
  if (recovered.greaterThan(amount)) throw new BooksError('More is recovered than the obligation costs.')
  if (recovered.greaterThan(0) && !b.recovered_basis) throw new BooksError('Say what recovers it (insurance, a rebate, cost sharing).')
  if (b.ends_on && !b.end_basis) throw new BooksError('Say what sets the end date (a permit term, a closure plan); with none, leave the end open.')
  let facility = b.facility_id ?? null
  if (facility === null) {
    const [f] = await rowsOf(
      conn,
      `SELECT c.facility_id FROM org_settings st JOIN cost_centers c ON c.cost_center_id = st.default_cost_center_id AND c.org_id = st.org_id WHERE st.org_id = ?`,
      [orgId],
    )
    if (!f) throw new BooksError('Name the facility the obligation is for.')
    facility = Number(f.facility_id)
  }
  const [r] = await conn.query(
    `INSERT INTO obligations (org_id, facility_id, obligation_name, kind, authority, amount, currency, every_months, starts_on, ends_on, end_basis, recovered, recovered_basis, account_id, source, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      orgId, facility, b.obligation_name, b.kind, b.authority ?? null, toDb(amount, 2), b.currency ?? (await orgCurrency(conn, orgId)), b.every_months ?? null, b.starts_on,
      b.ends_on ?? null, b.end_basis ?? null, toDb(recovered, 2), b.recovered_basis ?? null, b.account_id ?? null, b.source, userId,
    ],
  )
  return Number((r as any).insertId)
}

interface Obligation {
  obligation_id: number
  obligation_name: string
  kind: string
  authority: string | null
  amount: string
  currency: string
  every_months: number | null
  starts_on: string
  ends_on: string | null
  end_basis: string | null
  recovered: string
  recovered_basis: string | null
  source: string
}

export async function listObligations(conn: Conn, orgId: number, obligationId?: number): Promise<Obligation[]> {
  const rows = await rowsOf(
    conn,
    `SELECT obligation_id, obligation_name, kind, authority, amount, currency, every_months, starts_on::text AS starts_on, ends_on::text AS ends_on, end_basis,
            recovered, recovered_basis, source
       FROM obligations WHERE org_id = ? AND (?::integer IS NULL OR obligation_id = ?::integer) ORDER BY starts_on, obligation_id`,
    [orgId, obligationId ?? null, obligationId ?? null],
  )
  return rows.map((r) => ({
    obligation_id: Number(r.obligation_id),
    obligation_name: String(r.obligation_name),
    kind: String(r.kind),
    authority: s(r.authority),
    amount: toDb(money(String(r.amount)), 2)!,
    currency: String(r.currency),
    every_months: r.every_months === null ? null : Number(r.every_months),
    starts_on: String(r.starts_on),
    ends_on: s(r.ends_on),
    end_basis: s(r.end_basis),
    recovered: toDb(money(String(r.recovered)), 2)!,
    recovered_basis: s(r.recovered_basis),
    source: String(r.source),
  }))
}

const ymd = (d: string) => d.split('-').map(Number) as [number, number, number]
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()

/** The date `k` months after `start`, on the same day, or the month's last day when it is shorter. */
function addMonths(start: string, k: number): string {
  const [y, m, d] = ymd(start)
  const total = y * 12 + (m - 1) + k
  const ny = Math.floor(total / 12)
  const nm = (total % 12) + 1
  return iso(ny, nm, Math.min(d, lastDay(ny, nm)))
}

/** Years from `from` to `to`: whole months, and the part month by its days, over twelve. */
export function yearsBetween(from: string, to: string): Money {
  const [fy, fm, fd] = ymd(from)
  const [ty, tm, td] = ymd(to)
  let months = (ty - fy) * 12 + (tm - fm)
  let days = td - fd
  if (days < 0) {
    months -= 1
    const [py, pm] = ymd(addMonths(to, -1))
    days += lastDay(py, pm)
  }
  const [ay, am] = ymd(addMonths(from, months))
  return money(months)!.plus(money(days)!.div(lastDay(ay, am))).div(12)
}

/** Occurrences from `from` to `to` (inclusive), within the obligation's own dates. */
export function schedule(o: Pick<Obligation, 'starts_on' | 'ends_on' | 'every_months' | 'amount' | 'recovered'>, from: string, to: string) {
  const out: Array<{ on: string; amount: string; recovered: string; net: string }> = []
  const end = o.ends_on && o.ends_on < to ? o.ends_on : to
  const net = toDb(money(o.amount)!.minus(money(o.recovered)!), 2)!
  for (let k = 0; k < 2400; k++) {
    const on = o.every_months === null ? (k === 0 ? o.starts_on : null) : addMonths(o.starts_on, k * o.every_months)
    if (on === null || on > end) break
    if (on >= from) out.push({ on, amount: o.amount, recovered: o.recovered, net })
  }
  return out
}

function pv(rows: Array<{ on: string; net: string }>, asOf: string, rate: Money): Money {
  return rows.reduce((t, r) => t.plus(money(r.net)!.div(money(1)!.plus(rate).pow(yearsBetween(asOf, r.on)))), money(0)!)
}

/** An obligation's schedule and present value as of a date, at a rate; an open end is valued over horizons, never given an end. */
export function value(o: Obligation, q: { as_of: string; rate: string; horizon_years?: number | null }) {
  const rate = money(q.rate)!
  if (rate.isNegative()) throw new BooksError('rate: zero or more.')
  if (o.ends_on) {
    const rows = schedule(o, q.as_of, o.ends_on)
    return { as_of: q.as_of, rate: q.rate, ends_on: o.ends_on, end_basis: o.end_basis, schedule: rows, present_value: toDb(pv(rows, q.as_of, rate), 2)!, horizons: null }
  }
  const horizon = (years: number) => {
    const rows = schedule(o, q.as_of, addMonths(q.as_of, years * 12 - 1).slice(0, 10))
    return { years, occurrences: rows.length, present_value: toDb(pv(rows, q.as_of, rate), 2)! }
  }
  const asked = q.horizon_years ?? null
  return {
    as_of: q.as_of,
    rate: q.rate,
    ends_on: null,
    end_basis: 'no end the data supports: valued over horizons, none of them an end date',
    schedule: schedule(o, q.as_of, addMonths(q.as_of, (asked ?? 5) * 12 - 1)),
    present_value: null,
    horizons: [...new Set([1, 5, 10, 20, ...(asked ? [asked] : [])])].sort((a, b) => a - b).map(horizon),
  }
}
