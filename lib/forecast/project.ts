// The forecast (V2 Phase 6; FORECASTING.md; asked for 2026-10-22): the next
// twelve months of spend after a date, by month and for the year, per
// facility, cost centre and account, with the carbon on the same drivers, an
// interval, the plant's budget beside it, and every figure labelled.
//
// Each kind of cost is projected its own way (FORECASTING.md 2), by
// arithmetic over the records, the deterministic first:
//
//   energy, demand   last year's same month's quantity (bills spread over
//                    their service days) x the month's volume factor x the
//                    forward rate (a rate card's version in force that
//                    month, else the average the plant paid over the year);
//                    the interval is the range of the plant's own months
//   fixed charges    last year's same month
//   quantities       other lines with a quantity: last year's quantity x
//                    volume x the rate the plant paid
//   scheduled        depreciation and obligations: their own schedules
//   committed        open purchase order lines: known spend (the order
//                    gives no date, so the first month, said so)
//   the rest         last year's same month, a projection: a lumpy cost
//                    (maintenance, waste, rework) needs a forecast model,
//                    and a model needs 24 months of history and to pass its
//                    promotion gates (FORECASTING.md 6), which none has yet
//
// So every figure is a projection, and says why. Carbon rides on the energy
// lines' quantities (Phase 4's factors). A scenario is a layer of overrides
// applied to the same projection, never a copy.

import { z } from 'zod'
import { money, toDb, type Money } from '@/lib/exact-money'
import { type Conn } from '@/lib/ledger/books'
import { factors, pick, type Factor } from '@/lib/carbon/emissions'
import { straightLine } from '@/lib/costing/depreciation'
import { transferAccounts } from '@/lib/costing/runs'
import { versionOn } from '@/lib/costing/rate-cards'
import { listPurchaseOrders } from '@/lib/projects/initiatives'
import { listObligations, schedule } from '@/lib/projects/obligations'
import { BOOKS_ONLY } from '@/lib/costing/list-rows'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const zero = () => money(0)!
const s = (v: unknown) => (v === null || v === undefined ? null : String(v))
const ym = (d: string) => d.slice(0, 7)
const addMonths = (month: string, k: number) => {
  const [y, m] = month.split('-').map(Number)
  const t = y * 12 + (m - 1) + k
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`
}
const firstDay = (month: string) => `${month}-01`
const lastDay = (month: string) => {
  const [y, m] = month.split('-').map(Number)
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}

export const ForecastQuery = z.object({
  as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD'),
  facility_id: z.number().int().positive().nullable().optional(),
  scenario_id: z.number().int().positive().nullable().optional(),
})

type Kind = 'energy' | 'demand' | 'fixed' | 'quantity' | 'scheduled' | 'committed' | 'repeat'

interface Row {
  key: string
  facility_id: number
  cost_center_id: number
  account_id: number
  kind: Kind
  unit: string | null
  meter_id: number | null
  activity: string | null
  region: string | null
  reason: string
  /** Last year's quantity and amount by calendar month (MM). */
  slots: Map<string, { qty: Money; amount: Money }>
  /** The rate the plant paid over the year (amount / quantity), when there is a quantity. */
  observed_rate: Money | null
  /** Fixed amounts by future month (schedules, commitments). */
  fixed: Map<string, Money>
}

export interface ForecastRow {
  facility_id: number
  cost_center_id: number
  account_id: number
  account_number: string | null
  account_name: string | null
  kind: Kind
  unit: string | null
  label: 'projection'
  reason: string
  interval_basis: string
  /** history: last year's same month (or a schedule, a commitment, a scenario's change) is behind the figure; false is no record at all (PER-4). */
  months: Array<{ month: string; quantity: string | null; rate: string | null; rate_source: string | null; cost: string; low: string; high: string; kg_co2e: string | null; history: boolean }>
  year: { cost: string; low: string; high: string; kg_co2e: string | null }
}

/** Spread an amount and quantity over calendar months by service days, or put them in the posting month. */
function spread(amount: Money, qty: Money | null, posting: string, start: string | null, end: string | null) {
  if (!start || !end) return [{ month: ym(posting), amount, qty }]
  const s0 = Date.parse(`${start}T00:00:00Z`)
  const e0 = Date.parse(`${end}T00:00:00Z`)
  const total = Math.round((e0 - s0) / 86400000) + 1
  const days = new Map<string, number>()
  for (let d = s0; d <= e0; d += 86400000) {
    const m = new Date(d).toISOString().slice(0, 7)
    days.set(m, (days.get(m) ?? 0) + 1)
  }
  return [...days.entries()].map(([month, n]) => ({ month, amount: amount.times(n).div(total), qty: qty === null ? null : qty.times(n).div(total) }))
}

/**
 * The next twelve months after `as_of`'s month. Every figure is a projection
 * with its reason; the budget beside it is the last revision approved
 * strictly before `as_of` (the plan-vintage rule).
 */
export async function forecast(conn: Conn, orgId: number, q: z.infer<typeof ForecastQuery>) {
  const firstMonth = addMonths(ym(q.as_of), 1)
  const months = Array.from({ length: 12 }, (_, i) => addMonths(firstMonth, i))
  const histFrom = firstDay(addMonths(firstMonth, -12))
  const histTo = lastDay(addMonths(firstMonth, -1))
  const fac = q.facility_id ?? null
  const transfers = await transferAccounts(conn, orgId)
  const rows = new Map<string, Row>()
  const row = (r: Omit<Row, 'slots' | 'fixed' | 'observed_rate' | 'key'>) => {
    const key = `${r.facility_id}|${r.cost_center_id}|${r.account_id}|${r.kind}|${r.unit ?? ''}|${r.meter_id ?? ''}`
    if (!rows.has(key)) rows.set(key, { ...r, key, slots: new Map(), fixed: new Map(), observed_rate: null })
    return rows.get(key)!
  }
  const slot = (r: Row, month: string, amount: Money, qty: Money | null) => {
    const k = month.slice(5)
    const cur = r.slots.get(k) ?? { qty: zero(), amount: zero() }
    r.slots.set(k, { qty: qty === null ? cur.qty : cur.qty.plus(qty), amount: cur.amount.plus(amount) })
  }

  // Utility bills: each charge type its own row, spread over the service days.
  const utility = await rowsOf(
    conn,
    `SELECT jl.line_id, jl.facility_id, jl.cost_center_id, jl.account_id, e.posting_date::text AS posting_date, b.service_start::text AS ss, b.service_end::text AS se,
            b.kind, bl.charge_type, bl.quantity, bl.unit, bl.amount, m.meter_id, m.service_kind, f.region_code
       FROM bills b JOIN bill_lines bl ON bl.bill_id = b.bill_id AND bl.org_id = b.org_id
       JOIN meters m ON m.meter_id = b.meter_id AND m.org_id = b.org_id
       JOIN facilities f ON f.facility_id = m.facility_id AND f.org_id = m.org_id
       JOIN journal_entries e ON e.entry_id = b.entry_id AND e.org_id = b.org_id
       JOIN journal_lines jl ON jl.entry_id = b.entry_id AND jl.org_id = b.org_id
        AND jl.source_line_key = (CASE WHEN b.kind = 'bill' THEN 'Bill ' ELSE 'Credit memo ' END) || b.bill_number || ' line ' || bl.line_no
      WHERE b.org_id = ? AND NOT b.is_void AND e.posting_date BETWEEN ?::date AND ?::date AND (?::integer IS NULL OR jl.facility_id = ?::integer)`,
    [orgId, histFrom, histTo, fac, fac],
  )
  const utilityLines = new Set<number>()
  for (const u of utility) {
    utilityLines.add(Number(u.line_id))
    const charge = String(u.charge_type ?? 'other')
    const kind: Kind = charge === 'energy' ? 'energy' : charge === 'demand' ? 'demand' : 'fixed'
    const sign = String(u.kind) === 'credit_memo' ? -1 : 1
    const amount = money(String(u.amount))!.times(sign)
    const qty = u.quantity === null || kind === 'fixed' ? null : money(String(u.quantity))!.times(sign)
    const r = row({
      facility_id: Number(u.facility_id), cost_center_id: Number(u.cost_center_id), account_id: Number(u.account_id), kind, unit: kind === 'fixed' ? null : s(u.unit),
      meter_id: Number(u.meter_id), activity: String(u.service_kind), region: s(u.region_code),
      reason: kind === 'fixed' ? "last year's same month (a fixed charge)" : "last year's same month's quantity x volume x the forward rate",
    })
    for (const p of spread(amount, qty, String(u.posting_date), s(u.ss), s(u.se))) slot(r, p.month, p.amount, p.qty)
  }

  // Everything else on expense accounts: not a job's, not a transfer, not carbon alone, not an opening balance, and not
  // spent on an initiative (a project's one-time cost, as ITAC's implemented changes post theirs; repeating it as a
  // monthly cost added WV0661's $1,870 of implementation cost to every coming year: found in plan 08's P2).
  const other = await rowsOf(
    conn,
    `SELECT l.line_id, l.facility_id, l.cost_center_id, l.account_id, e.posting_date::text AS posting_date, l.debit - l.credit AS amount, l.quantity, l.unit,
            EXISTS (SELECT 1 FROM asset_depreciation d WHERE d.org_id = l.org_id AND d.entry_id = l.entry_id) AS depreciation
       FROM journal_lines l JOIN journal_entries e ON e.entry_id = l.entry_id AND e.org_id = l.org_id
       JOIN gl_accounts a ON a.account_id = l.account_id AND a.org_id = l.org_id
      WHERE l.org_id = ? AND a.account_type = 'expense' AND e.posting_date BETWEEN ?::date AND ?::date AND NOT e.is_opening
        AND l.job_id IS NULL AND l.initiative_id IS NULL AND l.account_id <> ALL(?::integer[]) AND (l.debit > 0 OR l.credit > 0)
        AND (?::integer IS NULL OR l.facility_id = ?::integer)`,
    [orgId, histFrom, histTo, transfers, fac, fac],
  )
  for (const o of other) {
    if (utilityLines.has(Number(o.line_id))) continue
    // Depreciation comes from the asset schedules below, not from last year.
    if (o.depreciation === true || Number(o.depreciation) === 1) continue
    const hasQty = o.quantity !== null && o.unit !== null
    const r = row({
      facility_id: Number(o.facility_id), cost_center_id: Number(o.cost_center_id), account_id: Number(o.account_id), kind: hasQty ? 'quantity' : 'repeat',
      unit: hasQty ? String(o.unit) : null, meter_id: null, activity: null, region: null,
      reason: hasQty
        ? "last year's same month's quantity x volume x the rate the plant paid"
        : "last year's same month: a forecast model for a cost like this needs 24 months of history and to pass its promotion gates",
    })
    slot(r, ym(String(o.posting_date)), money(String(o.amount))!, hasQty ? money(String(o.quantity))! : null)
  }
  for (const r of rows.values()) {
    if (r.kind === 'fixed' || r.kind === 'repeat') continue
    const q = [...r.slots.values()].reduce((t, x) => t.plus(x.qty), zero())
    const a = [...r.slots.values()].reduce((t, x) => t.plus(x.amount), zero())
    r.observed_rate = q.isZero() ? null : a.div(q)
  }

  // Depreciation, by each asset's schedule.
  const [settings] = await rowsOf(conn, `SELECT default_cost_center_id FROM org_settings WHERE org_id = ?`, [orgId])
  const assets = await rowsOf(
    conn,
    `SELECT a.asset_id, a.cost_center_id, c.facility_id, a.expense_account_id, a.cost, a.salvage, a.life_months, a.placed_in_service::text AS pis, a.disposed_on::text AS disposed_on
       FROM assets a JOIN cost_centers c ON c.cost_center_id = a.cost_center_id AND c.org_id = a.org_id
      WHERE a.org_id = ? AND a.method = 'straight_line' AND a.status = 'in_service' AND (?::integer IS NULL OR c.facility_id = ?::integer)
        AND ${BOOKS_ONLY('a')}`,
    [orgId, fac, fac],
  )
  for (const a of assets) {
    const r = row({ facility_id: Number(a.facility_id), cost_center_id: Number(a.cost_center_id), account_id: Number(a.expense_account_id), kind: 'scheduled', unit: null, meter_id: null, activity: null, region: null, reason: "the asset's depreciation schedule" })
    for (const m of straightLine({ cost: String(a.cost), salvage: String(a.salvage), life_months: Number(a.life_months), placed_in_service: String(a.pis) })) {
      const k = ym(m.period_start)
      if (months.includes(k)) r.fixed.set(k, (r.fixed.get(k) ?? zero()).plus(money(m.amount)!))
    }
  }

  // Obligations, by their schedules (net of what is recovered), on their accounts.
  for (const o of await listObligations(conn, orgId)) {
    const [meta] = await rowsOf(conn, `SELECT facility_id, account_id FROM obligations WHERE obligation_id = ? AND org_id = ?`, [o.obligation_id, orgId])
    if (fac !== null && Number(meta.facility_id) !== fac) continue
    if (meta.account_id === null || settings?.default_cost_center_id == null) continue
    const r = row({ facility_id: Number(meta.facility_id), cost_center_id: Number(settings.default_cost_center_id), account_id: Number(meta.account_id), kind: 'scheduled', unit: null, meter_id: null, activity: null, region: null, reason: `the obligation's schedule (${o.obligation_name})` })
    for (const x of schedule(o, firstDay(months[0]), lastDay(months[11]))) r.fixed.set(ym(x.on), (r.fixed.get(ym(x.on)) ?? zero()).plus(money(x.net)!))
  }

  // Open purchase order lines: known spend, in the first month (an order gives no delivery date).
  for (const po of await listPurchaseOrders(conn, orgId)) {
    if (po.status !== 'open' || settings?.default_cost_center_id == null) continue
    for (const l of po.lines) {
      if (money(l.committed)!.isZero()) continue
      const [c] = await rowsOf(conn, `SELECT facility_id FROM cost_centers WHERE cost_center_id = ? AND org_id = ?`, [settings.default_cost_center_id, orgId])
      if (fac !== null && Number(c.facility_id) !== fac) continue
      const r = row({ facility_id: Number(c.facility_id), cost_center_id: Number(settings.default_cost_center_id), account_id: l.account_id, kind: 'committed', unit: null, meter_id: null, activity: null, region: null, reason: `committed on order ${po.po_number} (${po.currency}); the order gives no delivery date, so the first month` })
      r.fixed.set(months[0], (r.fixed.get(months[0]) ?? zero()).plus(money(l.committed)!))
    }
  }

  // Volume factors and scenario overrides.
  const volume = await rowsOf(conn, `SELECT to_char(month, 'YYYY-MM') AS month, cost_center_id, factor FROM volume_plans WHERE org_id = ? AND month BETWEEN ?::date AND ?::date`, [orgId, firstDay(months[0]), firstDay(months[11])])
  const overrides = q.scenario_id
    ? await rowsOf(
        conn,
        `SELECT kind, account_id, cost_center_id, unit, value, to_char(from_month, 'YYYY-MM') AS from_month, to_char(to_month, 'YYYY-MM') AS to_month FROM scenario_overrides WHERE org_id = ? AND scenario_id = ? ORDER BY override_id`,
        [orgId, q.scenario_id],
      )
    : []
  const volumeOf = (month: string, centre: number) => {
    const o = overrides.find((x) => String(x.kind) === 'volume' && (x.cost_center_id === null || Number(x.cost_center_id) === centre) && (x.from_month === null || x.from_month <= month) && (x.to_month === null || x.to_month >= month))
    if (o) return money(String(o.value))!
    const v = volume.find((x) => String(x.month) === month && Number(x.cost_center_id) === centre) ?? volume.find((x) => String(x.month) === month && x.cost_center_id === null)
    return v ? money(String(v.factor))! : money(1)!
  }

  const facts: Factor[] = await factors(conn, orgId)
  const accounts = await rowsOf(conn, `SELECT account_id, account_number, account_name FROM gl_accounts WHERE org_id = ?`, [orgId])
  const out: ForecastRow[] = []
  for (const r of rows.values()) {
    const applies = (o: any, month: string) =>
      Number(o.account_id) === r.account_id && (o.cost_center_id === null || Number(o.cost_center_id) === r.cost_center_id) && (o.unit === null || String(o.unit) === r.unit) &&
      (o.from_month === null || o.from_month <= month) && (o.to_month === null || o.to_month >= month)
    // Quantities by month before any override.
    const baseQty = months.map((m) => (r.kind === 'energy' || r.kind === 'demand' || r.kind === 'quantity' ? (r.slots.get(m.slice(5))?.qty ?? zero()).times(volumeOf(m, r.cost_center_id)) : zero()))
    const totalBase = baseQty.reduce((t, x) => t.plus(x), zero())
    const monthsOut = []
    for (const [i, m] of months.entries()) {
      let qty = baseQty[i]
      // A driver changed by so much a year: spread over the months as the base is, evenly when there is none.
      for (const o of overrides.filter((x) => String(x.kind) === 'driver_per_year' && applies(x, m))) {
        const inRange = months.filter((mm) => applies(o, mm))
        const share = totalBase.isZero() ? money(1)!.div(inRange.length) : baseQty[i].div(inRange.reduce((t, mm) => t.plus(baseQty[months.indexOf(mm)]), zero()))
        qty = qty.plus(money(String(o.value))!.times(share))
      }
      for (const o of overrides.filter((x) => String(x.kind) === 'driver_per_month' && applies(x, m))) qty = qty.plus(money(String(o.value))!)
      let rate: Money | null = r.observed_rate
      let rateSource = 'the average the plant paid over the year'
      if ((r.kind === 'energy' || r.kind === 'demand') && r.meter_id !== null) {
        const [card] = await rowsOf(conn, `SELECT rate_card_id FROM rate_cards WHERE org_id = ? AND meter_id = ? ORDER BY rate_card_id LIMIT 1`, [orgId, r.meter_id])
        if (card) {
          const v = await versionOn(conn, orgId, Number(card.rate_card_id), firstDay(m))
          const part = v?.parts.find((p: any) => p.part_kind === r.kind && p.band === null)
          if (part) {
            rate = money(part.price)!
            rateSource = `rate card ${card.rate_card_id}, version from ${v!.valid_from}`
          }
        }
      }
      const rateOverride = overrides.find((x) => String(x.kind) === 'rate' && applies(x, m))
      if (rateOverride) {
        rate = money(String(rateOverride.value))!
        rateSource = 'the scenario'
      }
      let cost: Money
      if (r.kind === 'fixed' || r.kind === 'repeat') cost = r.slots.get(m.slice(5))?.amount ?? zero()
      else if (r.kind === 'scheduled' || r.kind === 'committed') cost = r.fixed.get(m) ?? zero()
      else cost = rate === null ? zero() : qty.times(rate)
      let kg: Money | null = null
      if (r.kind === 'energy' && r.activity) {
        const got = pick(facts, { activity: r.activity, region: r.region, unit: r.unit ?? '', day: firstDay(m) })
        if (!('reason' in got)) kg = got.qtyFactor(qty).times(got.factor.per_unit)
      }
      // PER-4: a month with nothing behind it (no bill last year that month, no schedule, no change) is no history, not $0.00.
      const last = r.slots.get(m.slice(5))
      const history = (!!last && (!last.amount.isZero() || !last.qty.isZero())) || r.fixed.has(m) || overrides.some((x) => String(x.kind).startsWith('driver_per') && applies(x, m))
      monthsOut.push({ month: m, quantity: r.unit ? toDb(qty, 6) : null, rate: rate === null ? null : toDb(rate), rate_source: r.kind === 'energy' || r.kind === 'demand' || r.kind === 'quantity' ? rateSource : null, cost, kg, history })
    }
    // The interval: the range of the plant's own months, for quantities; a schedule or a commitment is a point.
    const filled = [...r.slots.values()].filter((x) => !x.qty.isZero())
    let low = money(1)!
    let high = money(1)!
    let intervalBasis = 'a schedule or a commitment: no range'
    if ((r.kind === 'energy' || r.kind === 'demand' || r.kind === 'quantity') && filled.length > 1) {
      const mean = filled.reduce((t, x) => t.plus(x.qty), zero()).div(filled.length)
      const ratios = filled.map((x) => x.qty.div(mean))
      low = ratios.reduce((a, b) => (a.lessThan(b) ? a : b))
      high = ratios.reduce((a, b) => (a.greaterThan(b) ? a : b))
      intervalBasis = `the range of the plant's own ${filled.length} months`
    } else if (r.kind === 'energy' || r.kind === 'demand' || r.kind === 'quantity') {
      intervalBasis = 'one month of history: no range to learn from'
    } else if (r.kind === 'fixed' || r.kind === 'repeat') {
      intervalBasis = "last year's figure: no range to learn from"
    }
    const acct = accounts.find((a) => Number(a.account_id) === r.account_id)
    const yearCost = monthsOut.reduce((t, x) => t.plus(x.cost), zero())
    const yearKg = monthsOut.some((x) => x.kg !== null) ? monthsOut.reduce((t, x) => t.plus(x.kg ?? zero()), zero()) : null
    out.push({
      facility_id: r.facility_id,
      cost_center_id: r.cost_center_id,
      account_id: r.account_id,
      account_number: acct ? String(acct.account_number) : null,
      account_name: acct ? String(acct.account_name) : null,
      kind: r.kind,
      unit: r.unit,
      label: 'projection',
      reason: r.reason,
      interval_basis: intervalBasis,
      months: monthsOut.map((x) => ({
        month: x.month,
        quantity: x.quantity,
        rate: x.rate,
        rate_source: x.rate_source,
        cost: toDb(x.cost, 2)!,
        low: toDb(x.cost.times(low), 2)!,
        high: toDb(x.cost.times(high), 2)!,
        kg_co2e: x.kg === null ? null : toDb(x.kg, 3),
        history: x.history,
      })),
      year: { cost: toDb(yearCost, 2)!, low: toDb(yearCost.times(low), 2)!, high: toDb(yearCost.times(high), 2)!, kg_co2e: yearKg === null ? null : toDb(yearKg, 3) },
    })
  }
  out.sort((a, b) => a.facility_id - b.facility_id || a.cost_center_id - b.cost_center_id || String(a.account_number).localeCompare(String(b.account_number)) || a.kind.localeCompare(b.kind))

  // The budget beside it: per budget name, the revision approved strictly before the date.
  const budget = await rowsOf(
    conn,
    `WITH chosen AS (
       SELECT DISTINCT ON (budget_name) budget_id, budget_name, revision, approved_on FROM operating_budgets
        WHERE org_id = ? AND approved_on IS NOT NULL AND approved_on < ?::date ORDER BY budget_name, approved_on DESC, revision DESC)
     SELECT c.budget_name, c.revision, l.account_id, to_char(l.month, 'YYYY-MM') AS month, SUM(l.amount) AS amount
       FROM chosen c JOIN operating_budget_lines l ON l.budget_id = c.budget_id AND l.org_id = ?
      WHERE l.month BETWEEN ?::date AND ?::date GROUP BY c.budget_name, c.revision, l.account_id, l.month`,
    [orgId, q.as_of, orgId, firstDay(months[0]), firstDay(months[11])],
  )
  const accountIds = [...new Set([...out.map((r) => r.account_id), ...budget.map((b) => Number(b.account_id))])]
  const byAccount = accountIds.map((a) => {
    const mine = out.filter((r) => r.account_id === a)
    const acct = accounts.find((x) => Number(x.account_id) === a)
    const perMonth = months.map((m) => {
      const cost = mine.reduce((t, r) => t.plus(money(r.months.find((x) => x.month === m)!.cost)!), zero())
      const b = budget.filter((x) => Number(x.account_id) === a && String(x.month) === m)
      return { month: m, cost: toDb(cost, 2)!, budget: b.length ? toDb(b.reduce((t, x) => t.plus(money(String(x.amount))!), zero()), 2) : null }
    })
    const yearBudget = budget.filter((x) => Number(x.account_id) === a)
    return {
      account_id: a,
      account_number: acct ? String(acct.account_number) : null,
      account_name: acct ? String(acct.account_name) : null,
      months: perMonth,
      year: { cost: toDb(perMonth.reduce((t, x) => t.plus(money(x.cost)!), zero()), 2)!, budget: yearBudget.length ? toDb(yearBudget.reduce((t, x) => t.plus(money(String(x.amount))!), zero()), 2) : null },
    }
  })
  const totals = months.map((m) => ({
    month: m,
    cost: toDb(out.reduce((t, r) => t.plus(money(r.months.find((x) => x.month === m)!.cost)!), zero()), 2)!,
    kg_co2e: toDb(out.reduce((t, r) => t.plus(money(r.months.find((x) => x.month === m)!.kg_co2e ?? '0')!), zero()), 3)!,
    history: out.some((r) => r.months.find((x) => x.month === m)!.history),
  }))
  return {
    as_of: q.as_of,
    months,
    history: { from: histFrom, to: histTo },
    scenario_id: q.scenario_id ?? null,
    label: 'projection',
    note: 'Every figure is a projection: arithmetic on the records (drivers x forward rates, schedules, commitments). A forecast needs a model that has passed its promotion gates on 24 months or more of this plant\'s history (FORECASTING.md 6); none has yet.',
    budget_basis: budget.length ? `the revision of each budget approved strictly before ${q.as_of}` : `no budget approved before ${q.as_of}`,
    rows: out,
    by_account: byAccount,
    // The year adds only the months with history, and says how many those are (PER-4).
    totals: { months: totals, year: { cost: toDb(totals.reduce((t, x) => t.plus(money(x.cost)!), zero()), 2)!, kg_co2e: toDb(totals.reduce((t, x) => t.plus(money(x.kg_co2e)!), zero()), 3)!, months_with_history: totals.filter((x) => x.history).length } },
  }
}
