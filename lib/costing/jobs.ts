// Jobs on the books (V2 Phases 3d and 3f; decision D6; ARCHITECTURE.md 7
// "Product and job cost"): a customer order with what it costs and earns.
//
//   cost     = stock issued to it (moving average, 3d) + its hours at the
//              centre's activity rate (charged from an allocation run) +
//              direct costs (a vendor's bill line naming the job);
//   revenue  = invoice lines naming the job (credit notes take it back);
//   margin   = revenue - cost, by currency; a job still open is work in
//              process, its margin not final.
//
// Hours are charged once, at the rate of the run named: work in process on
// the job against "production cost applied to jobs" on the centre, so the
// centre keeps what it did not charge (unused capacity). Closing a job moves
// its work in process to "jobs delivered"; reopening moves it back.
//
// The reconciliation is the Phase 3 gate's identity: for an allocation run's
// period, the ledger's cost (expense lines, and costs posted straight to
// jobs) equals job costs + unused capacity + overhead (the centres without an
// activity rate), to the cent, or it says by how much it does not.

import { z } from 'zod'
import { coverage, type MarginBasis } from '@/lib/books/coverage'
import { money, toDb, type Money } from '@/lib/exact-money'
import { BooksError, postEntry, type Conn, type LineInput } from '@/lib/ledger/books'
import { transferAccounts } from './runs'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const id = z.number().int().positive()
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD')
const zero = () => money(0)!
const text = (v: unknown, places: number) => (v === null || v === undefined ? null : toDb(money(String(v)), places))
const flag = (v: unknown) => v === true || Number(v) === 1
const utcToday = () => new Date().toISOString().slice(0, 10)

/** The coverage label for one currency in a period. No counted cost is still energy-only: materials and labour are absent. */
async function basisIn(conn: Conn, orgId: number, from: string, to: string, currency: string, cache: Map<string, Awaited<ReturnType<typeof coverage>>>): Promise<MarginBasis> {
  const key = `${from}|${to}`
  if (!cache.has(key)) cache.set(key, await coverage(conn, orgId, from, to))
  return cache.get(key)!.find((r) => r.currency === currency)?.margin_basis ?? 'energy_only'
}

/** Point the job accounts at the starting chart's (5900 applied, 5050 delivered) where they are not set. */
export async function ensureJobAccounts(conn: Conn, orgId: number): Promise<void> {
  await conn.query(
    `UPDATE org_settings s SET
       applied_cost_account_id = coalesce(s.applied_cost_account_id, (SELECT account_id FROM gl_accounts WHERE org_id = s.org_id AND account_number = '5900')),
       jobs_delivered_account_id = coalesce(s.jobs_delivered_account_id, (SELECT account_id FROM gl_accounts WHERE org_id = s.org_id AND account_number = '5050'))
     WHERE s.org_id = ?`,
    [orgId],
  )
}

async function jobAccounts(conn: Conn, orgId: number) {
  await ensureJobAccounts(conn, orgId)
  const [s] = await rowsOf(conn, `SELECT applied_cost_account_id, jobs_delivered_account_id, wip_account_id FROM org_settings WHERE org_id = ?`, [orgId])
  const need = (v: unknown, what: string) => {
    if (v === null || v === undefined) throw new BooksError(`These books have no ${what} account set.`)
    return Number(v)
  }
  return { applied: need(s?.applied_cost_account_id, 'production cost applied to jobs'), delivered: need(s?.jobs_delivered_account_id, 'jobs delivered'), wip: need(s?.wip_account_id, 'work in process') }
}

// ── jobs ──────────────────────────────────────────────────────────────────

export const JobBody = z
  .object({
    job_number: z.string().trim().min(1).max(40),
    facility_id: id.optional(),
    customer_id: id.nullable().optional(),
    description: z.string().trim().min(1).max(255).nullable().optional(),
    quantity: z.number().positive().nullable().optional(),
    unit: z.string().trim().min(1).max(20).nullable().optional(),
    opened_on: date,
    /** S11 (LNK-2): production activity. The period's last day closes it (a year's production is done). */
    closed_on: date.nullable().optional(),
    item_id: id.nullable().optional(),
    made_name: z.string().trim().min(1).max(200).nullable().optional(),
    cost_center_id: id.nullable().optional(),
    document_id: id.nullable().optional(),
    source_row: z.string().trim().min(1).max(255).nullable().optional(),
  })
  .strict()

export async function addJob(conn: Conn, orgId: number, b: z.infer<typeof JobBody>): Promise<number> {
  // S11: a record may state a quantity with no unit (ITAC GT1003's production level); a unit still needs a quantity.
  if (b.unit != null && b.quantity == null) throw new BooksError("A job's unit comes with its quantity.")
  let facility = b.facility_id ?? null
  if (facility === null) {
    const [f] = await rowsOf(
      conn,
      `SELECT c.facility_id FROM org_settings s JOIN cost_centers c ON c.cost_center_id = s.default_cost_center_id AND c.org_id = s.org_id WHERE s.org_id = ?`,
      [orgId],
    )
    if (!f) throw new BooksError('Name the facility that runs this job.')
    facility = Number(f.facility_id)
  }
  const [r] = await conn.query(
    `INSERT INTO jobs (org_id, facility_id, customer_id, job_number, description, quantity, unit, opened_on, status, closed_on, item_id, made_name, cost_center_id, document_id, source_row)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, facility, b.customer_id ?? null, b.job_number, b.description ?? null, b.quantity ?? null, b.unit ?? null, b.opened_on, b.closed_on ? 'closed' : 'open', b.closed_on ?? null,
      b.item_id ?? null, b.made_name ?? null, b.cost_center_id ?? null, b.document_id ?? null, b.source_row ?? null],
  )
  return Number((r as any).insertId)
}

/**
 * Jobs with what is on them: work in process, cost and revenue by currency,
 * margin, carbon, hours (charged and not), rework, the stock issued (counted
 * and uncounted carbon) and a customer's material tracked on it.
 */
export async function listJobs(conn: Conn, orgId: number, jobId?: number) {
  const jobs = await rowsOf(
    conn,
    `SELECT job_id, facility_id, customer_id, job_number, description, quantity, unit, status, opened_on::text AS opened_on, closed_on::text AS closed_on
       FROM jobs WHERE org_id = ? AND (?::integer IS NULL OR job_id = ?::integer) ORDER BY opened_on DESC, job_id DESC`,
    [orgId, jobId ?? null, jobId ?? null],
  )
  if (!jobs.length) return []
  const ids = jobs.map((j) => Number(j.job_id))
  const [s] = await rowsOf(conn, `SELECT wip_account_id FROM org_settings WHERE org_id = ?`, [orgId])
  const wip = s?.wip_account_id === null || s?.wip_account_id === undefined ? -1 : Number(s.wip_account_id)
  const ledger = await rowsOf(
    conn,
    `SELECT l.job_id, l.currency, a.account_type,
            SUM(l.debit) - SUM(l.credit) AS net, SUM(l.kg_co2e) AS kg,
            SUM(CASE WHEN l.account_id = ? THEN l.debit - l.credit ELSE 0 END) AS wip,
            SUM(CASE WHEN l.account_id = ? THEN l.kg_co2e ELSE 0 END) AS wip_kg
       FROM journal_lines l JOIN gl_accounts a ON a.account_id = l.account_id AND a.org_id = l.org_id
      WHERE l.org_id = ? AND l.job_id = ANY(?::integer[]) GROUP BY l.job_id, l.currency, a.account_type`,
    [wip, wip, orgId, ids],
  )
  const material = await rowsOf(
    conn,
    `SELECT m.job_id, m.item_id, i.item_name, i.stock_unit, i.owner,
            -SUM(m.quantity) AS quantity, -SUM(m.value) AS value, -SUM(m.kg_co2e) AS kg, -SUM(m.uncounted_quantity) AS uncounted
       FROM stock_moves m JOIN stock_items i ON i.item_id = m.item_id AND i.org_id = m.org_id
      WHERE m.org_id = ? AND m.job_id = ANY(?::integer[]) GROUP BY m.job_id, m.item_id, i.item_name, i.stock_unit, i.owner ORDER BY i.item_name`,
    [orgId, ids],
  )
  const hours = await rowsOf(
    conn,
    `SELECT job_id, is_rework, (charge_id IS NOT NULL) AS charged, SUM(quantity) AS q FROM job_hours
      WHERE org_id = ? AND job_id = ANY(?::integer[]) GROUP BY job_id, is_rework, (charge_id IS NOT NULL)`,
    [orgId, ids],
  )
  const charges = await rowsOf(conn, `SELECT result, basis FROM job_charges WHERE org_id = ?`, [orgId])
  const charged = (jid: number, basis: 'cost' | 'carbon' = 'cost') =>
    charges
      .filter((c) => String(c.basis) === basis)
      .flatMap((c) => ((typeof c.result === 'string' ? JSON.parse(c.result) : c.result).jobs ?? []) as any[])
      .filter((x) => Number(x.job_id) === jid)
  const built = jobs.map((j) => {
    const jid = Number(j.job_id)
    const mine = ledger.filter((l) => Number(l.job_id) === jid)
    const currencies = [...new Set(mine.map((l) => String(l.currency)))]
    const byCurrency = currencies.map((cur) => {
      const of = mine.filter((l) => String(l.currency) === cur)
      const cost = of.filter((l) => l.account_type === 'asset' || l.account_type === 'expense').reduce((t, l) => t.plus(money(String(l.net))!), zero())
      const revenue = of.filter((l) => l.account_type === 'income').reduce((t, l) => t.minus(money(String(l.net))!), zero())
      const kg = of.filter((l) => l.account_type === 'asset' || l.account_type === 'expense').reduce((t, l) => t.plus(money(String(l.kg ?? 0))!), zero())
      const wipValue = of.reduce((t, l) => t.plus(money(String(l.wip ?? 0))!), zero())
      return { currency: cur, cost: toDb(cost, 2)!, revenue: toDb(revenue, 2)!, margin: toDb(revenue.minus(cost), 2)!, kg_co2e: toDb(kg, 3)!, work_in_process: toDb(wipValue, 2)! }
    })
    // The footprint per unit of the job's quantity: its carbon (stock issued, hours charged for carbon) over its units.
    const jobKg = mine.filter((l) => l.account_type === 'asset' || l.account_type === 'expense').reduce((t, l) => t.plus(money(String(l.kg ?? 0))!), zero())
    const mat = material.filter((m) => Number(m.job_id) === jid)
    const h = hours.filter((x) => Number(x.job_id) === jid)
    const sumH = (pred: (x: any) => boolean) => toDb(h.filter(pred).reduce((t, x) => t.plus(money(String(x.q))!), zero()), 4)!
    const ch = charged(jid)
    return {
      job_id: jid,
      job_number: String(j.job_number),
      facility_id: Number(j.facility_id),
      customer_id: j.customer_id === null ? null : Number(j.customer_id),
      description: j.description ?? null,
      quantity: j.quantity === null ? null : String(j.quantity),
      unit: j.unit ?? null,
      status: String(j.status),
      opened_on: String(j.opened_on),
      closed_on: j.closed_on ?? null,
      // Work in process from the ledger: cost and carbon on the job's work-in-process lines.
      work_in_process: currencies
        .map((cur) => {
          const of = mine.filter((l) => String(l.currency) === cur)
          const v = of.reduce((t, l) => t.plus(money(String(l.wip ?? 0))!), zero())
          const k = of.reduce((t, l) => (l.wip_kg === null ? t : t.plus(money(String(l.wip_kg))!)), zero())
          const anyKg = of.some((l) => l.wip_kg !== null && !money(String(l.wip_kg))!.isZero())
          return { currency: cur, cost: toDb(v, 2)!, kg_co2e: anyKg ? toDb(k, 3) : null }
        })
        .filter((w) => !money(w.cost)!.isZero() || w.kg_co2e !== null),
      totals: byCurrency,
      hours: {
        charged: sumH((x) => flag(x.charged)),
        not_charged: sumH((x) => !flag(x.charged)),
        rework: sumH((x) => flag(x.is_rework)),
        charged_cost: toDb(ch.reduce((t, x) => t.plus(money(x.charged)!), zero()), 2)!,
        rework_cost: toDb(ch.filter((x) => x.is_rework).reduce((t, x) => t.plus(money(x.charged)!), zero()), 2)!,
        charged_kg_co2e: toDb(charged(jid, 'carbon').reduce((t, x) => t.plus(money(x.charged)!), zero()), 3)!,
      },
      footprint:
        j.quantity === null
          ? null
          : { kg_co2e: toDb(jobKg, 3)!, per_unit: toDb(jobKg.div(money(String(j.quantity))!), 8)!, unit: j.unit ?? null, uncounted_material: mat.some((m) => !money(String(m.uncounted))!.isZero()) },
      material: mat.map((m) => ({
        item_id: Number(m.item_id),
        item_name: String(m.item_name),
        unit: String(m.stock_unit),
        customer_owned: String(m.owner) === 'customer',
        quantity: text(m.quantity, 6)!,
        value: text(m.value, 2),
        kg_co2e: text(m.kg, 3),
        // Issued with no carbon behind it: flagged, never counted as zero.
        uncounted_quantity: text(m.uncounted, 6)!,
      })),
      carbon_uncounted: mat.some((m) => !money(String(m.uncounted))!.isZero()),
      margin_final: String(j.status) === 'closed',
    }
  })
  const cache = new Map<string, Awaited<ReturnType<typeof coverage>>>()
  for (const job of built) {
    const to = job.closed_on ?? utcToday()
    job.totals = await Promise.all(
      job.totals.map(async (t) => ({
        ...t,
        margin_basis: await basisIn(conn, orgId, job.opened_on, to, t.currency, cache),
        coverage_from: job.opened_on,
        coverage_to: to,
      })),
    )
  }
  return built
}

// ── hours and charges ─────────────────────────────────────────────────────

/**
 * The driver a production log's hours are kept under on its jobs (fault 12, doc 14 R0): the plant's production hours,
 * read for kWh per production hour. Not a costing driver: no activity rate is ever set for it, so a run never charges it.
 */
export const PRODUCTION_HOURS = 'production h'

export const HoursBody = z
  .object({
    job_id: id,
    cost_center_id: id,
    work_date: date,
    driver: z.string().trim().min(1).max(20).optional(),
    quantity: z.number().positive(),
    is_rework: z.boolean().optional(),
    source: z.string().trim().min(1).max(255),
  })
  .strict()

export async function addHours(conn: Conn, orgId: number, userId: number, b: z.infer<typeof HoursBody>): Promise<number> {
  const [j] = await rowsOf(conn, `SELECT status FROM jobs WHERE job_id = ? AND org_id = ?`, [b.job_id, orgId])
  if (j && String(j.status) === 'closed') throw new BooksError('That job is closed; reopen it to add to it.')
  const [r] = await conn.query(
    `INSERT INTO job_hours (org_id, job_id, cost_center_id, work_date, driver, quantity, is_rework, source, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, b.job_id, b.cost_center_id, b.work_date, b.driver ?? 'h', b.quantity, b.is_rework ?? false, b.source, userId],
  )
  return Number((r as any).insertId)
}

export async function listHours(conn: Conn, orgId: number, jobId?: number | null) {
  const rows = await rowsOf(
    conn,
    `SELECT hours_id, job_id, cost_center_id, work_date::text AS work_date, driver, quantity, is_rework, source, charge_id FROM job_hours
      WHERE org_id = ? AND (?::integer IS NULL OR job_id = ?::integer) ORDER BY work_date, hours_id LIMIT 2000`,
    [orgId, jobId ?? null, jobId ?? null],
  )
  return rows.map((r) => ({
    hours_id: Number(r.hours_id),
    job_id: Number(r.job_id),
    cost_center_id: Number(r.cost_center_id),
    work_date: String(r.work_date),
    driver: String(r.driver),
    quantity: String(r.quantity),
    is_rework: flag(r.is_rework),
    source: String(r.source),
    charge_id: r.charge_id === null ? null : Number(r.charge_id),
  }))
}

export const ChargeBody = z.object({ run_id: id, override_reason: z.string().trim().min(1).max(500).optional() }).strict()

interface RunRate {
  cost_center_id: number
  currency: string
  pool: string
  driver: string
  practical_capacity: number
  rate: string
}

async function costRun(conn: Conn, orgId: number, runId: number) {
  const [r] = await rowsOf(conn, `SELECT run_id, basis, period_from::text AS period_from, period_to::text AS period_to, result FROM allocation_runs WHERE run_id = ? AND org_id = ? AND basis <> 'both'`, [runId, orgId])
  if (!r) return null
  const result = typeof r.result === 'string' ? JSON.parse(r.result) : r.result
  const rates: RunRate[] = ((result.activity_rates ?? []) as any[]).filter((x) => x.rate !== undefined && !x.error)
  return {
    run_id: Number(r.run_id),
    basis: String(r.basis) as 'cost' | 'carbon',
    period_from: String(r.period_from),
    period_to: String(r.period_to),
    lines: result.lines as Array<{ cost_center_id: number; account_id: number; currency: string; amount: string }>,
    rates,
    reconciliation: result.reconciliation,
  }
}

/**
 * Charge the hours recorded in a run's period, not yet charged on its basis,
 * at the run's activity rates: one entry dated the period's end. A cost run
 * charges money; a carbon run charges kg CO2e (carbon-only lines), apart, so
 * an hour is charged once for each. Null when the run is not in these books;
 * `charged: []` when there is nothing to charge.
 */
export async function chargeJobs(conn: Conn, orgId: number, userId: number, b: z.infer<typeof ChargeBody>) {
  const run = await costRun(conn, orgId, b.run_id)
  if (!run) return null
  const acc = await jobAccounts(conn, orgId)
  const carbon = run.basis === 'carbon'
  const mark = carbon ? 'carbon_charge_id' : 'charge_id'
  const places = carbon ? 3 : 2
  const lines: LineInput[] = []
  const centres: any[] = []
  const jobs: any[] = []
  const hourIds: number[] = []
  for (const r of run.rates) {
    const rows = await rowsOf(
      conn,
      `SELECT hours_id, job_id, quantity, is_rework FROM job_hours
        WHERE org_id = ? AND cost_center_id = ? AND driver = ? AND work_date BETWEEN ?::date AND ?::date AND ${mark} IS NULL ORDER BY hours_id FOR UPDATE`,
      [orgId, r.cost_center_id, r.driver, run.period_from, run.period_to],
    )
    if (!rows.length) continue
    const [before] = await rowsOf(
      conn,
      `SELECT coalesce(SUM(h.quantity), 0) AS q FROM job_hours h JOIN job_charges c ON c.charge_id = h.${mark} AND c.org_id = h.org_id
        WHERE h.org_id = ? AND c.run_id = ? AND h.cost_center_id = ? AND h.driver = ?`,
      [orgId, run.run_id, r.cost_center_id, r.driver],
    )
    const total = rows.reduce((t, x) => t.plus(money(String(x.quantity))!), money(String(before.q))!)
    if (total.greaterThan(money(r.practical_capacity)!)) {
      throw new BooksError(`Centre ${r.cost_center_id} would be charged ${toDb(total, 4)} ${r.driver} of a practical capacity of ${r.practical_capacity}: the capacity is too low.`)
    }
    const rate = money(r.rate)!
    const groups = new Map<string, { job_id: number; is_rework: boolean; hours: Money }>()
    for (const x of rows) {
      const k = `${x.job_id}|${flag(x.is_rework)}`
      const g = groups.get(k) ?? { job_id: Number(x.job_id), is_rework: flag(x.is_rework), hours: zero() }
      g.hours = g.hours.plus(money(String(x.quantity))!)
      groups.set(k, g)
      hourIds.push(Number(x.hours_id))
    }
    let centreTotal = zero()
    for (const g of groups.values()) {
      const amt = g.hours.times(rate).toDecimalPlaces(places)
      if (amt.isZero()) continue
      centreTotal = centreTotal.plus(amt)
      const memo = `${toDb(g.hours, 4)} ${r.driver}${g.is_rework ? ' (rework)' : ''} at ${r.rate}${carbon ? ' kg CO2e' : ''}`
      lines.push(
        carbon
          ? { accountId: acc.wip, costCenterId: r.cost_center_id, jobId: g.job_id, kgCo2e: amt.toNumber(), memo }
          : { accountId: acc.wip, costCenterId: r.cost_center_id, jobId: g.job_id, currency: r.currency, debit: toDb(amt, 2)!, memo },
      )
      jobs.push({ job_id: g.job_id, cost_center_id: r.cost_center_id, is_rework: g.is_rework, hours: toDb(g.hours, 4), charged: toDb(amt, places), currency: r.currency })
    }
    if (!centreTotal.isZero()) {
      const memo = `Applied to jobs at ${r.rate} per ${r.driver}`
      lines.push(
        carbon
          ? { accountId: acc.applied, costCenterId: r.cost_center_id, kgCo2e: centreTotal.negated().toNumber(), memo }
          : { accountId: acc.applied, costCenterId: r.cost_center_id, currency: r.currency, credit: toDb(centreTotal, 2)!, memo },
      )
    }
    centres.push({ cost_center_id: r.cost_center_id, currency: r.currency, driver: r.driver, rate: r.rate, practical_capacity: r.practical_capacity, hours: toDb(total.minus(money(String(before.q))!), 4), charged: toDb(centreTotal, places) })
  }
  if (!hourIds.length) return { run_id: run.run_id, basis: run.basis, charge_id: null, entry_id: null, centres: [], charged: [] }
  const entryId = lines.length
    ? await postEntry(conn, orgId, { postingDate: run.period_to, memo: `Hours charged to jobs${carbon ? ' (carbon)' : ''}, ${run.period_from} to ${run.period_to} (allocation run ${run.run_id})`, lines })
    : null
  const [res] = await conn.query(
    `INSERT INTO job_charges (org_id, run_id, basis, period_from, period_to, entry_id, result, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, run.run_id, run.basis, run.period_from, run.period_to, entryId, JSON.stringify({ centres, jobs }), userId],
  )
  const chargeId = Number((res as any).insertId)
  await conn.query(`UPDATE job_hours SET ${mark} = ? WHERE org_id = ? AND hours_id = ANY(?::integer[])`, [chargeId, orgId, hourIds])
  return { run_id: run.run_id, basis: run.basis, charge_id: chargeId, entry_id: entryId, centres, charged: jobs }
}

export async function listCharges(conn: Conn, orgId: number) {
  const rows = await rowsOf(
    conn,
    `SELECT charge_id, run_id, period_from::text AS period_from, period_to::text AS period_to, entry_id, result, created_at FROM job_charges WHERE org_id = ? ORDER BY charge_id DESC LIMIT 200`,
    [orgId],
  )
  return rows.map((r) => ({ ...r, charge_id: Number(r.charge_id), run_id: Number(r.run_id), entry_id: r.entry_id === null ? null : Number(r.entry_id), result: typeof r.result === 'string' ? JSON.parse(r.result) : r.result }))
}

// ── closing and reopening ─────────────────────────────────────────────────

export const CloseBody = z.object({ date, override_reason: z.string().trim().min(1).max(500).optional() }).strict()

async function wipByCentre(conn: Conn, orgId: number, jobId: number, wip: number) {
  return rowsOf(
    conn,
    `SELECT cost_center_id, currency, SUM(debit) - SUM(credit) AS net, SUM(kg_co2e) AS kg FROM journal_lines
      WHERE org_id = ? AND job_id = ? AND account_id = ? GROUP BY cost_center_id, currency ORDER BY cost_center_id, currency`,
    [orgId, jobId, wip],
  )
}

function transfer(rows: any[], from: number, to: number, jobId: number, memo: string): LineInput[] {
  return rows.flatMap((r) => {
    const net = money(String(r.net))!
    const kg = r.kg === null ? null : money(String(r.kg))!
    if (net.isZero() && (kg === null || kg.isZero())) return []
    const side = (m: Money, debit: boolean) => (m.greaterThan(0) === debit ? { debit: toDb(m.abs(), 2)! } : { credit: toDb(m.abs(), 2)! })
    return [
      { accountId: to, costCenterId: Number(r.cost_center_id), jobId, currency: String(r.currency), ...side(net, true), kgCo2e: kg === null || kg.isZero() ? null : kg.toNumber(), memo },
      { accountId: from, costCenterId: Number(r.cost_center_id), jobId, currency: String(r.currency), ...side(net, false), kgCo2e: kg === null || kg.isZero() ? null : kg.negated().toNumber(), memo },
    ]
  })
}

/** Close a job: its work in process to jobs delivered. Refused while hours on it are not charged. Null when not in these books. */
export async function closeJob(conn: Conn, orgId: number, userId: number, jobId: number, b: z.infer<typeof CloseBody>) {
  const [j] = await rowsOf(conn, `SELECT job_id, job_number, status, opened_on::text AS opened_on FROM jobs WHERE job_id = ? AND org_id = ? FOR UPDATE`, [jobId, orgId])
  if (!j) return null
  if (String(j.status) === 'closed') throw new BooksError('That job is closed already.')
  if (b.date < String(j.opened_on)) throw new BooksError('A job closes on or after it opens.')
  const [open] = await rowsOf(conn, `SELECT COALESCE(SUM(quantity), 0) AS q FROM job_hours WHERE org_id = ? AND job_id = ? AND charge_id IS NULL`, [orgId, jobId])
  if (!money(String(open.q))!.isZero()) throw new BooksError(`${toDb(money(String(open.q)), 4)} hours on this job are not charged yet: charge them (an allocation run for their period) first.`)
  const acc = await jobAccounts(conn, orgId)
  const memo = `Job ${j.job_number} closed: work in process delivered`
  const lines = transfer(await wipByCentre(conn, orgId, jobId, acc.wip), acc.wip, acc.delivered, jobId, memo)
  const entryId = lines.length ? await postEntry(conn, orgId, { postingDate: b.date, memo, lines }) : null
  await conn.query(`INSERT INTO job_closings (org_id, job_id, closed_on, entry_id, created_by) VALUES (?, ?, ?, ?, ?)`, [orgId, jobId, b.date, entryId, userId])
  await conn.query(`UPDATE jobs SET status = 'closed', closed_on = ? WHERE job_id = ? AND org_id = ?`, [b.date, jobId, orgId])
  return { job_id: jobId, entry_id: entryId }
}

/** Reopen a closed job: what it delivered back to work in process. Null when not in these books. */
export async function reopenJob(conn: Conn, orgId: number, jobId: number, b: z.infer<typeof CloseBody>) {
  const [j] = await rowsOf(conn, `SELECT job_id, job_number, status, closed_on::text AS closed_on FROM jobs WHERE job_id = ? AND org_id = ? FOR UPDATE`, [jobId, orgId])
  if (!j) return null
  if (String(j.status) !== 'closed') throw new BooksError('That job is open.')
  if (b.date < String(j.closed_on)) throw new BooksError('A job reopens on or after it closed.')
  const acc = await jobAccounts(conn, orgId)
  const [closing] = await rowsOf(conn, `SELECT closing_id, entry_id FROM job_closings WHERE org_id = ? AND job_id = ? AND reopened_on IS NULL ORDER BY closing_id DESC LIMIT 1`, [orgId, jobId])
  // What the closing delivered, by centre, back again.
  const delivered = closing?.entry_id
    ? await rowsOf(
        conn,
        `SELECT cost_center_id, currency, SUM(debit) - SUM(credit) AS net, SUM(kg_co2e) AS kg FROM journal_lines
          WHERE org_id = ? AND entry_id = ? AND account_id = ? GROUP BY cost_center_id, currency ORDER BY cost_center_id, currency`,
        [orgId, closing.entry_id, acc.delivered],
      )
    : []
  const memo = `Job ${j.job_number} reopened: back to work in process`
  const lines = transfer(delivered, acc.delivered, acc.wip, jobId, memo)
  const entryId = lines.length ? await postEntry(conn, orgId, { postingDate: b.date, memo, lines }) : null
  if (closing) await conn.query(`UPDATE job_closings SET reopened_on = ?, reopen_entry_id = ? WHERE closing_id = ? AND org_id = ?`, [b.date, entryId, closing.closing_id, orgId])
  await conn.query(`UPDATE jobs SET status = 'open', closed_on = NULL WHERE job_id = ? AND org_id = ?`, [jobId, orgId])
  return { job_id: jobId, entry_id: entryId }
}

// ── margins and the reconciliation ────────────────────────────────────────

/** Margin by customer over their jobs (all time), and revenue invoiced to them on no job. */
export async function margins(conn: Conn, orgId: number) {
  const jobs = await listJobs(conn, orgId)
  const customers = await rowsOf(conn, `SELECT customer_id, customer_name FROM customers WHERE org_id = ? ORDER BY customer_name`, [orgId])
  const unassigned = await rowsOf(
    conn,
    `SELECT i.customer_id, l.currency, SUM(l.credit) - SUM(l.debit) AS revenue
       FROM invoices i JOIN journal_lines l ON l.entry_id = i.entry_id AND l.org_id = i.org_id JOIN gl_accounts a ON a.account_id = l.account_id AND a.org_id = l.org_id
      WHERE i.org_id = ? AND a.account_type = 'income' AND l.job_id IS NULL GROUP BY i.customer_id, l.currency`,
    [orgId],
  )
  const groups = [...customers.map((c) => ({ customer_id: Number(c.customer_id) as number | null, name: String(c.customer_name) })), { customer_id: null, name: 'No customer named' }]
  const cache = new Map<string, Awaited<ReturnType<typeof coverage>>>()
  const out = []
  for (const g of groups) {
    const mine = jobs.filter((j) => j.customer_id === g.customer_id)
    const currencies = [...new Set([...mine.flatMap((j) => j.totals.map((t) => t.currency)), ...unassigned.filter((u) => (u.customer_id === null ? null : Number(u.customer_id)) === g.customer_id).map((u) => String(u.currency))])]
    const from = mine.length ? [...mine.map((j) => j.opened_on)].sort()[0] : null
    const to = mine.length ? [...mine.map((j) => j.closed_on ?? utcToday())].sort().at(-1)! : null
    const by_currency = await Promise.all(
      currencies.map(async (cur) => {
        const t = mine.flatMap((j) => j.totals.filter((x) => x.currency === cur))
        const cost = t.reduce((s, x) => s.plus(money(x.cost)!), zero())
        const revenue = t.reduce((s, x) => s.plus(money(x.revenue)!), zero())
        const off = unassigned.filter((u) => (u.customer_id === null ? null : Number(u.customer_id)) === g.customer_id && String(u.currency) === cur).reduce((s, u) => s.plus(money(String(u.revenue))!), zero())
        return {
          currency: cur,
          revenue: toDb(revenue, 2)!,
          cost: toDb(cost, 2)!,
          margin: toDb(revenue.minus(cost), 2)!,
          revenue_on_no_job: toDb(off, 2)!,
          margin_basis: from && to ? await basisIn(conn, orgId, from, to, cur, cache) : 'energy_only',
          coverage_from: from,
          coverage_to: to,
        }
      }),
    )
    if (mine.length || by_currency.length) {
      out.push({
        customer_id: g.customer_id,
        customer_name: g.name,
        jobs: mine.length,
        open_jobs: mine.filter((j) => j.status === 'open').length,
        by_currency,
      })
    }
  }
  return out
}

/**
 * For a run's period: the ledger's cost (or, for a carbon run, its kg CO2e:
 * expense lines less the accounts that move to jobs, plus what was posted
 * straight to jobs) against job costs + unused capacity + overhead. Null when
 * the run is not in these books.
 */
export async function costReconciliation(conn: Conn, orgId: number, runId: number) {
  const run = await costRun(conn, orgId, runId)
  if (!run) return null
  const carbon = run.basis === 'carbon'
  const places = carbon ? 3 : 2
  // What a line adds: money (debit less credit), or its kg CO2e; the "currency" a carbon run reports in.
  const amount = carbon ? 'coalesce(SUM(l.kg_co2e), 0)' : 'SUM(l.debit) - SUM(l.credit)'
  const currency = carbon ? `'kg CO2e'` : 'l.currency'
  const transfers = await transferAccounts(conn, orgId)
  const chargeEntries = (await rowsOf(conn, `SELECT entry_id FROM job_charges WHERE org_id = ? AND run_id = ? AND entry_id IS NOT NULL`, [orgId, run.run_id])).map((r) => Number(r.entry_id))
  const allCharges = (await rowsOf(conn, `SELECT entry_id FROM job_charges WHERE org_id = ? AND entry_id IS NOT NULL`, [orgId])).map((r) => Number(r.entry_id))
  const closings = (await rowsOf(conn, `SELECT entry_id, reopen_entry_id FROM job_closings WHERE org_id = ?`, [orgId])).flatMap((r) => [r.entry_id, r.reopen_entry_id]).filter((v) => v !== null).map(Number)
  const expense = await rowsOf(
    conn,
    `SELECT ${currency} AS currency, ${amount} AS net FROM journal_lines l JOIN journal_entries e ON e.entry_id = l.entry_id AND e.org_id = l.org_id
       JOIN gl_accounts a ON a.account_id = l.account_id AND a.org_id = l.org_id
      WHERE l.org_id = ? AND a.account_type = 'expense' AND l.job_id IS NULL AND l.account_id <> ALL(?::integer[]) AND e.posting_date BETWEEN ?::date AND ?::date AND NOT e.is_opening
      GROUP BY 1`,
    [orgId, transfers, run.period_from, run.period_to],
  )
  // Posted straight to jobs in the period: stock issued, a vendor's bill line naming a job; not charges, not closings.
  const direct = await rowsOf(
    conn,
    `SELECT ${currency} AS currency, ${amount} AS net FROM journal_lines l JOIN journal_entries e ON e.entry_id = l.entry_id AND e.org_id = l.org_id
       JOIN gl_accounts a ON a.account_id = l.account_id AND a.org_id = l.org_id
      WHERE l.org_id = ? AND a.account_type IN ('asset', 'expense') AND l.job_id IS NOT NULL AND e.posting_date BETWEEN ?::date AND ?::date
        AND l.entry_id <> ALL(?::integer[])
      GROUP BY 1`,
    [orgId, run.period_from, run.period_to, [...allCharges, ...closings]],
  )
  const charged = await rowsOf(
    conn,
    `SELECT ${currency} AS currency, ${amount} AS net FROM journal_lines l
      WHERE l.org_id = ? AND l.job_id IS NOT NULL AND l.entry_id = ANY(?::integer[]) GROUP BY 1`,
    [orgId, chargeEntries],
  )
  const chargedBy = new Map<string, Money>()
  for (const c of await rowsOf(conn, `SELECT result FROM job_charges WHERE org_id = ? AND run_id = ?`, [orgId, run.run_id])) {
    const result = typeof c.result === 'string' ? JSON.parse(c.result) : c.result
    for (const x of result.centres ?? []) {
      const k = `${x.cost_center_id}|${x.currency}`
      chargedBy.set(k, (chargedBy.get(k) ?? zero()).plus(money(x.charged)!))
    }
  }
  const currencies = [...new Set([...run.lines.map((l) => l.currency), ...expense.map((e) => String(e.currency)), ...direct.filter((d) => d.currency !== null).map((d) => String(d.currency))])]
  const pick = (rows: any[], cur: string) => money(String(rows.find((r) => String(r.currency) === cur)?.net ?? '0'))!
  const centres = [...new Set(run.lines.map((l) => l.cost_center_id))]
  return {
    run_id: run.run_id,
    basis: run.basis,
    period_from: run.period_from,
    period_to: run.period_to,
    by_currency: currencies.map((cur) => {
      const pools = centres.map((c) => ({ cost_center_id: c, pool: run.lines.filter((l) => l.cost_center_id === c && l.currency === cur).reduce((t, l) => t.plus(money(l.amount)!), zero()) }))
      const rated = new Set(run.rates.filter((r) => r.currency === cur).map((r) => r.cost_center_id))
      const unused = pools.filter((p) => rated.has(p.cost_center_id)).reduce((t, p) => t.plus(p.pool.minus(chargedBy.get(`${p.cost_center_id}|${cur}`) ?? zero())), zero())
      const overhead = pools.filter((p) => !rated.has(p.cost_center_id)).reduce((t, p) => t.plus(p.pool), zero())
      const ledger = pick(expense, cur).plus(pick(direct, cur))
      const jobs = pick(direct, cur).plus(pick(charged, cur))
      return {
        currency: cur,
        ledger: toDb(ledger, places)!,
        jobs: toDb(jobs, places)!,
        unused_capacity: toDb(unused, places)!,
        overhead: toDb(overhead, places)!,
        difference: toDb(ledger.minus(jobs).minus(unused).minus(overhead), places)!,
        centres: pools.map((p) => ({
          cost_center_id: p.cost_center_id,
          pool: toDb(p.pool, places)!,
          rated: rated.has(p.cost_center_id),
          charged: toDb(chargedBy.get(`${p.cost_center_id}|${cur}`) ?? zero(), places)!,
        })),
      }
    }),
  }
}
