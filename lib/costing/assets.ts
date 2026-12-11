// Fixed assets on the books (V2 Phase 3e, migrate-210): assets at or above
// the capitalisation threshold, the management book's depreciation posted by
// runs (one entry per period end: depreciation expense on the asset's cost
// centre against accumulated depreciation), usage for assets depreciated by
// it, disposal (the part month's depreciation, the cost and its accumulated
// depreciation taken off, proceeds in, a gain or a loss), maintenance, and the
// tax book computed beside it (lib/costing/depreciation.ts).
//
// An asset's purchase posts through its bill (a line coded to the asset's cost
// account) or an opening entry; making the asset posts nothing. An asset
// brought in at the cut-over (migrate-216) carries its depreciation so far as
// one posted period answered by the opening entry, and the months (or units)
// it took; what is left of cost less salvage spreads over what is left of its
// life, as ERPNext treats an existing asset (opening accumulated depreciation,
// depreciations booked). The list sets
// the assets' cost and accumulated depreciation against those accounts in the
// ledger: a difference is shown, never hidden (a bill coded to plant and
// equipment with no asset, or the other way round).

import { z } from 'zod'
import { money, toDb, type Money } from '@/lib/exact-money'
import { BooksError, postEntry, type Conn, type LineInput } from '@/lib/ledger/books'
import { booksSettings } from '@/lib/ledger/settings'
import { byUsage, machineHourRate, MACRS_SOURCE, macrs, midQuarterApplies, straightLine, type MacrsClass, type Month } from './depreciation'
import { LIST_TAG } from './list-rows'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const id = z.number().int().positive()
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD')
const cents = z.union([z.string(), z.number()])
const zero = () => money(0)!
const s = (v: unknown) => (v === null || v === undefined ? null : String(v))
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v))

function amount(v: unknown, what: string, positive = false): Money {
  let m: Money | null
  try {
    m = money(v)
  } catch {
    m = null
  }
  if (m === null || m.isNegative() || (positive && m.isZero())) throw new BooksError(`${what}: an amount${positive ? ' above zero' : ', zero or more'}`)
  if (m.decimalPlaces() > 2) throw new BooksError(`${what}: keeps cents (${m.toString()} has more places)`)
  return m
}

const accountByNumber = async (conn: Conn, orgId: number, number: string) => {
  const [a] = await rowsOf(conn, `SELECT account_id FROM gl_accounts WHERE org_id = ? AND account_number = ?`, [orgId, number])
  return a ? Number(a.account_id) : null
}

// ── assets ────────────────────────────────────────────────────────────────

export const AssetBody = z
  .object({
    asset_name: z.string().trim().min(1).max(200),
    tag: z.string().trim().min(1).max(60).refine((t) => !t.toLowerCase().startsWith(LIST_TAG), `A tag starting "${LIST_TAG}" is kept for machines from an asset list`).nullable().optional(),
    cost_center_id: id.optional(),
    cost_account_id: id.optional(),
    accumulated_account_id: id.optional(),
    expense_account_id: id.optional(),
    bill_id: id.nullable().optional(),
    acquired_on: date,
    placed_in_service: date.optional(),
    cost: cents,
    salvage: cents.optional(),
    method: z.enum(['straight_line', 'units']),
    life_months: z.number().int().min(1).max(1200).optional(),
    total_units: z.number().positive().optional(),
    units_name: z.string().trim().min(1).max(20).optional(),
    practical_hours_per_year: z.number().positive().nullable().optional(),
    macrs_class: z.enum(['5-year', '7-year']).nullable().optional(),
  })
  .strict()

export async function addAsset(conn: Conn, orgId: number, userId: number, b: z.infer<typeof AssetBody>): Promise<number> {
  const settings = await booksSettings(conn, orgId)
  const cost = amount(b.cost, 'cost', true)
  const salvage = amount(b.salvage ?? 0, 'salvage')
  if (!salvage.lessThan(cost)) throw new BooksError('Salvage is less than cost.')
  if (cost.lessThan(money(settings.capitalization_threshold)!)) {
    throw new BooksError(
      `$${toDb(cost, 2)} is below the capitalisation threshold of $${settings.capitalization_threshold}: expense it, or lower the threshold in the books' settings.`,
    )
  }
  if (b.method === 'straight_line' && (b.life_months == null || b.total_units != null)) throw new BooksError('Straight line takes a life in months (and no units).')
  if (b.method === 'units' && (b.total_units == null || b.units_name == null || b.life_months != null)) throw new BooksError('By usage takes the expected units and their name (hours, cycles).')
  const placed = b.placed_in_service ?? b.acquired_on
  if (placed < b.acquired_on) throw new BooksError('An asset is placed in service on or after it is acquired.')
  const costAccount = b.cost_account_id ?? (await accountByNumber(conn, orgId, '1500'))
  const accumulated = b.accumulated_account_id ?? (await accountByNumber(conn, orgId, '1510'))
  const expense = b.expense_account_id ?? (await accountByNumber(conn, orgId, '5800'))
  const centre = b.cost_center_id ?? settings.default_cost_center_id
  if (costAccount === null || accumulated === null || expense === null) throw new BooksError("Name the asset's cost, accumulated depreciation and expense accounts (the starting chart's 1500, 1510 and 5800 are not in these books).")
  if (centre === null) throw new BooksError('Name the cost centre that uses the asset.')
  if (b.bill_id != null) {
    const [line] = await rowsOf(conn, `SELECT SUM(amount) AS total FROM bill_lines WHERE org_id = ? AND bill_id = ? AND account_id = ?`, [orgId, b.bill_id, costAccount])
    if (!line || line.total === null) throw new BooksError("That bill has no line on the asset's cost account: code its line to the asset account first.")
  }
  const [r] = await conn.query(
    `INSERT INTO assets (org_id, asset_name, tag, cost_center_id, cost_account_id, accumulated_account_id, expense_account_id, bill_id, acquired_on, placed_in_service,
                         cost, salvage, method, life_months, total_units, units_name, practical_hours_per_year, macrs_class, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      orgId, b.asset_name, b.tag ?? null, centre, costAccount, accumulated, expense, b.bill_id ?? null, b.acquired_on, placed, toDb(cost, 2), toDb(salvage, 2),
      b.method, b.life_months ?? null, b.total_units ?? null, b.units_name ?? null, b.practical_hours_per_year ?? null, b.macrs_class ?? null, userId,
    ],
  )
  return Number((r as any).insertId)
}

// ── brought in at the cut-over ────────────────────────────────────────────

export const OpeningAssetBody = AssetBody.omit({ bill_id: true })
  .extend({
    /** Depreciation to the cut-over, as the old books hold it. */
    accumulated_depreciation: cents,
    /** Straight line: the months of its life depreciated before the cut-over. */
    months_depreciated: z.number().int().min(0).max(1200).optional(),
    /** By usage: the units used before the cut-over. */
    units_used: z.number().min(0).optional(),
  })
  .strict()

export interface OpeningAsset {
  body: z.infer<typeof OpeningAssetBody>
  cost: Money
  salvage: Money
  accumulated: Money
  placed_in_service: string
  cost_account_id: number
  accumulated_account_id: number
  expense_account_id: number
  cost_center_id: number
}

/** An asset for the opening, checked against the cut-over and with its accounts resolved; or what is wrong with it. */
export async function checkOpeningAsset(conn: Conn, orgId: number, asOf: string, b: z.infer<typeof OpeningAssetBody>): Promise<OpeningAsset | { problem: string }> {
  const settings = await booksSettings(conn, orgId)
  let cost: Money, salvage: Money, accumulated: Money
  try {
    cost = amount(b.cost, 'cost', true)
    salvage = amount(b.salvage ?? 0, 'salvage')
    accumulated = amount(b.accumulated_depreciation, 'accumulated depreciation')
  } catch (e) {
    return { problem: (e as Error).message }
  }
  if (!salvage.lessThan(cost)) return { problem: 'Salvage is less than cost.' }
  if (accumulated.greaterThan(cost.minus(salvage))) return { problem: `Accumulated depreciation of $${toDb(accumulated, 2)} is more than cost less salvage ($${toDb(cost.minus(salvage), 2)}).` }
  const placed = b.placed_in_service ?? b.acquired_on
  if (placed < b.acquired_on) return { problem: 'An asset is placed in service on or after it is acquired.' }
  if (placed > asOf) return { problem: `Placed in service on ${placed}, after the cut-over: it is not on the old books' trial balance.` }
  if (b.method === 'straight_line') {
    if (b.life_months == null || b.total_units != null || b.units_used != null) return { problem: 'Straight line takes a life in months and the months depreciated before the cut-over (and no units).' }
    if (b.months_depreciated == null) return { problem: 'Say how many months of its life were depreciated before the cut-over.' }
    if (b.months_depreciated > b.life_months) return { problem: `${b.months_depreciated} months depreciated is more than its life of ${b.life_months}.` }
  } else {
    if (b.total_units == null || b.units_name == null || b.life_months != null || b.months_depreciated != null) return { problem: 'By usage takes the expected units and their name, and the units used before the cut-over.' }
    if (b.units_used == null) return { problem: `Say how many ${b.units_name} it was used for before the cut-over.` }
    if (b.units_used > b.total_units) return { problem: `${b.units_used} ${b.units_name} used is more than the ${b.total_units} expected.` }
  }
  const costAccount = b.cost_account_id ?? (await accountByNumber(conn, orgId, '1500'))
  const accumulatedAccount = b.accumulated_account_id ?? (await accountByNumber(conn, orgId, '1510'))
  const expense = b.expense_account_id ?? (await accountByNumber(conn, orgId, '5800'))
  const centre = b.cost_center_id ?? settings.default_cost_center_id
  if (costAccount === null || accumulatedAccount === null || expense === null) return { problem: "Name the asset's cost, accumulated depreciation and expense accounts (the starting chart's 1500, 1510 and 5800 are not in these books)." }
  if (centre === null) return { problem: 'Name the cost centre that uses the asset.' }
  return { body: b, cost, salvage, accumulated, placed_in_service: placed, cost_account_id: costAccount, accumulated_account_id: accumulatedAccount, expense_account_id: expense, cost_center_id: centre }
}

/** Put a checked asset on the register at the cut-over: its depreciation to then is one period, answered by the opening entry. */
export async function addOpeningAsset(conn: Conn, orgId: number, userId: number, opening: { opening_id: number; entry_id: number; as_of: string }, a: OpeningAsset): Promise<number> {
  const b = a.body
  const [r] = await conn.query(
    `INSERT INTO assets (org_id, asset_name, tag, cost_center_id, cost_account_id, accumulated_account_id, expense_account_id, acquired_on, placed_in_service,
                         cost, salvage, method, life_months, total_units, units_name, practical_hours_per_year, macrs_class, created_by, opening_id, opening_months, opening_units)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      orgId, b.asset_name, b.tag ?? null, a.cost_center_id, a.cost_account_id, a.accumulated_account_id, a.expense_account_id, b.acquired_on, a.placed_in_service,
      toDb(a.cost, 2), toDb(a.salvage, 2), b.method, b.life_months ?? null, b.total_units ?? null, b.units_name ?? null, b.practical_hours_per_year ?? null,
      b.macrs_class ?? null, userId, opening.opening_id, b.months_depreciated ?? null, b.units_used ?? null,
    ],
  )
  const assetId = Number((r as any).insertId)
  if (!a.accumulated.isZero() || b.method === 'units') {
    await conn.query(
      `INSERT INTO asset_depreciation (org_id, asset_id, period_start, period_end, amount, units, entry_id) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [orgId, assetId, a.placed_in_service, opening.as_of, toDb(a.accumulated, 2), b.method === 'units' ? b.units_used : null, a.accumulated.isZero() ? null : opening.entry_id],
    )
  }
  return assetId
}

interface AssetRow {
  asset_id: number
  asset_name: string
  tag: string | null
  cost_center_id: number
  cost_account_id: number
  accumulated_account_id: number
  expense_account_id: number
  bill_id: number | null
  acquired_on: string
  placed_in_service: string
  cost: string
  salvage: string
  /** 'macrs': a machine from an asset list, the tax book only (no book life, nothing posted; migrate-293). */
  method: 'straight_line' | 'units' | 'macrs'
  life_months: number | null
  total_units: string | null
  units_name: string | null
  practical_hours_per_year: string | null
  macrs_class: MacrsClass | null
  status: 'in_service' | 'disposed'
  disposed_on: string | null
  disposal_proceeds: string | null
  disposal_entry_id: number | null
  /** Brought in at the cut-over: its day, the months or units used before it, and its depreciation to then. */
  opening: { as_of: string; months: number | null; units: string | null; accumulated: string } | null
}

async function assetRows(conn: Conn, orgId: number, assetId?: number, lock = false): Promise<AssetRow[]> {
  const rows = await rowsOf(
    conn,
    `SELECT asset_id, asset_name, tag, cost_center_id, cost_account_id, accumulated_account_id, expense_account_id, bill_id, acquired_on::text AS acquired_on,
            placed_in_service::text AS placed_in_service, cost, salvage, method, life_months, total_units, units_name, practical_hours_per_year, macrs_class, status,
            disposed_on::text AS disposed_on, disposal_proceeds, disposal_entry_id, opening_months, opening_units,
            (SELECT o.as_of::text FROM opening_balances o WHERE o.opening_id = assets.opening_id AND o.org_id = assets.org_id) AS opening_as_of,
            (SELECT d.amount FROM asset_depreciation d WHERE d.org_id = assets.org_id AND d.asset_id = assets.asset_id AND assets.opening_id IS NOT NULL
                AND d.period_start = assets.placed_in_service AND d.entry_id = (SELECT o.entry_id FROM opening_balances o WHERE o.opening_id = assets.opening_id AND o.org_id = assets.org_id)) AS opening_accumulated
       FROM assets WHERE org_id = ? AND (?::integer IS NULL OR asset_id = ?::integer) ORDER BY placed_in_service, asset_id${lock ? ' FOR UPDATE' : ''}`,
    [orgId, assetId ?? null, assetId ?? null],
  )
  return rows.map((r) => ({
    asset_id: Number(r.asset_id),
    asset_name: String(r.asset_name),
    tag: s(r.tag),
    cost_center_id: Number(r.cost_center_id),
    cost_account_id: Number(r.cost_account_id),
    accumulated_account_id: Number(r.accumulated_account_id),
    expense_account_id: Number(r.expense_account_id),
    bill_id: n(r.bill_id),
    acquired_on: String(r.acquired_on),
    placed_in_service: String(r.placed_in_service),
    cost: String(r.cost),
    salvage: String(r.salvage),
    method: String(r.method) as AssetRow['method'],
    life_months: n(r.life_months),
    total_units: s(r.total_units),
    units_name: s(r.units_name),
    practical_hours_per_year: s(r.practical_hours_per_year),
    macrs_class: (s(r.macrs_class) as AssetRow['macrs_class']) ?? null,
    status: String(r.status) as AssetRow['status'],
    disposed_on: s(r.disposed_on),
    disposal_proceeds: s(r.disposal_proceeds),
    disposal_entry_id: n(r.disposal_entry_id),
    opening:
      r.opening_as_of === null
        ? null
        : { as_of: String(r.opening_as_of), months: n(r.opening_months), units: s(r.opening_units), accumulated: toDb(money(String(r.opening_accumulated ?? '0')), 2)! },
  }))
}

const dayAfter = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)

/**
 * The management book's straight-line months for an asset (until `untilDay`,
 * a disposal, when given). One brought in at the cut-over: its depreciation to
 * then as one period, and the rest of cost less salvage over the rest of its
 * life from the day after.
 */
export function scheduleOf(a: Pick<AssetRow, 'cost' | 'salvage' | 'life_months' | 'placed_in_service' | 'opening'>, untilDay?: string): Month[] {
  if (a.opening === null) return straightLine({ cost: a.cost, salvage: a.salvage, life_months: a.life_months!, placed_in_service: a.placed_in_service }, untilDay)
  const before = money(a.opening.accumulated)!
  const head: Month[] = before.isZero() ? [] : [{ period_start: a.placed_in_service, period_end: a.opening.as_of, amount: toDb(before, 2)!, cumulative: toDb(before, 2)! }]
  const months = a.life_months! - (a.opening.months ?? 0)
  if (months <= 0) return head
  const rest = straightLine({ cost: toDb(money(a.cost)!.minus(before), 2)!, salvage: a.salvage, life_months: months, placed_in_service: dayAfter(a.opening.as_of) }, untilDay)
  return [...head, ...rest.map((m) => ({ ...m, cumulative: toDb(money(m.cumulative)!.plus(before), 2)! }))]
}

/** By usage, for an asset brought in at the cut-over: what is left of cost less salvage over the units left. */
function usageBasis(a: AssetRow): { cost: string; salvage: string; total_units: string; offset: Money } {
  if (a.opening === null) return { cost: a.cost, salvage: a.salvage, total_units: a.total_units!, offset: zero() }
  const used = money(a.opening.units ?? '0')!
  return { cost: toDb(money(a.cost)!.minus(money(a.opening.accumulated)!), 2)!, salvage: a.salvage, total_units: toDb(money(a.total_units!)!.minus(used), 4)!, offset: used }
}

async function postedOf(conn: Conn, orgId: number, assetIds: number[]) {
  if (!assetIds.length) return []
  const rows = await rowsOf(
    conn,
    `SELECT asset_id, period_start::text AS period_start, period_end::text AS period_end, amount, units, usage_id, entry_id FROM asset_depreciation
      WHERE org_id = ? AND asset_id = ANY(?::integer[]) AND book = 'book' ORDER BY asset_id, period_start`,
    [orgId, assetIds],
  )
  return rows.map((r) => ({ asset_id: Number(r.asset_id), period_start: String(r.period_start), period_end: String(r.period_end), amount: String(r.amount), units: s(r.units), usage_id: n(r.usage_id), entry_id: n(r.entry_id) }))
}

/** Assets with what is depreciated so far and their net book value; and the ledger against them, account by account. */
export async function listAssets(conn: Conn, orgId: number, asOf?: string | null) {
  const assets = await assetRows(conn, orgId)
  const posted = await postedOf(conn, orgId, assets.map((a) => a.asset_id))
  const day = asOf ?? new Date().toISOString().slice(0, 10)
  const list = assets.map((a) => {
    const mine = posted.filter((p) => p.asset_id === a.asset_id)
    const accumulated = mine.reduce((t, p) => t.plus(money(p.amount)!), zero())
    return {
      ...a,
      accumulated: toDb(accumulated, 2)!,
      net_book_value: a.status === 'disposed' ? '0.00' : toDb(money(a.cost)!.minus(accumulated), 2)!,
      depreciated_through: mine.length ? mine[mine.length - 1].period_end : null,
      machine_hour_rate:
        a.method === 'straight_line' && a.practical_hours_per_year !== null
          ? { rate: machineHourRate({ cost: a.cost, salvage: a.salvage, life_months: a.life_months! }, a.practical_hours_per_year), per: 'h' }
          : null,
    }
  })
  // The ledger, account by account, at the day: assets in service then, and what was posted for them. A machine from an
  // asset list keeps the tax book only and posts nothing, so it is not set against the ledger.
  const held = list.filter((a) => a.method !== 'macrs' && a.placed_in_service <= day && (a.disposed_on === null || a.disposed_on > day))
  const accountIds = [...new Set(held.flatMap((a) => [a.cost_account_id, a.accumulated_account_id]))]
  const ledger = accountIds.length
    ? await rowsOf(
        conn,
        `SELECT l.account_id, SUM(l.debit) - SUM(l.credit) AS balance FROM journal_lines l JOIN journal_entries e ON e.entry_id = l.entry_id AND e.org_id = l.org_id
          WHERE l.org_id = ? AND l.account_id = ANY(?::integer[]) AND e.posting_date <= ?::date GROUP BY l.account_id`,
        [orgId, accountIds, day],
      )
    : []
  const book = (accountId: number) => money(String(ledger.find((l) => Number(l.account_id) === accountId)?.balance ?? '0'))!
  const reconciliation = [
    ...[...new Set(held.map((a) => a.cost_account_id))].map((accountId) => {
      const register = held.filter((a) => a.cost_account_id === accountId).reduce((t, a) => t.plus(money(a.cost)!), zero())
      return { account_id: accountId, what: 'cost', register: toDb(register, 2)!, ledger: toDb(book(accountId), 2)!, difference: toDb(book(accountId).minus(register), 2)! }
    }),
    ...[...new Set(held.map((a) => a.accumulated_account_id))].map((accountId) => {
      const register = posted
        .filter((p) => held.some((a) => a.asset_id === p.asset_id && a.accumulated_account_id === accountId) && p.period_end <= day)
        .reduce((t, p) => t.plus(money(p.amount)!), zero())
      // Accumulated depreciation is a credit balance.
      const ledgerCredit = book(accountId).negated()
      return { account_id: accountId, what: 'accumulated', register: toDb(register, 2)!, ledger: toDb(ledgerCredit, 2)!, difference: toDb(ledgerCredit.minus(register), 2)! }
    }),
  ]
  return { as_of: day, assets: list, reconciliation }
}

/** One asset: both books, its usage and its maintenance. */
export async function assetDetail(conn: Conn, orgId: number, assetId: number) {
  const [a] = await assetRows(conn, orgId, assetId)
  if (!a) return null
  const posted = await postedOf(conn, orgId, [assetId])
  const usage = (
    await rowsOf(
      conn,
      `SELECT u.usage_id, u.period_start::text AS period_start, u.period_end::text AS period_end, u.units, u.source, d.depreciation_id
         FROM asset_usage u LEFT JOIN asset_depreciation d ON d.usage_id = u.usage_id AND d.org_id = u.org_id
        WHERE u.org_id = ? AND u.asset_id = ? ORDER BY u.period_start`,
      [orgId, assetId],
    )
  ).map((u) => ({ usage_id: Number(u.usage_id), period_start: String(u.period_start), period_end: String(u.period_end), units: String(u.units), source: String(u.source), posted: u.depreciation_id !== null }))
  const maintenance = (
    await rowsOf(
      conn,
      `SELECT m.event_id, m.performed_on::text AS performed_on, m.kind, m.description, m.downtime_hours, m.bill_id, b.bill_number,
              (SELECT SUM(bl.amount) FROM bill_lines bl WHERE bl.org_id = m.org_id AND bl.bill_id = m.bill_id) AS bill_total
         FROM maintenance_events m LEFT JOIN bills b ON b.bill_id = m.bill_id AND b.org_id = m.org_id
        WHERE m.org_id = ? AND m.asset_id = ? ORDER BY m.performed_on, m.event_id`,
      [orgId, assetId],
    )
  ).map((m) => ({
    event_id: Number(m.event_id),
    performed_on: String(m.performed_on),
    kind: String(m.kind),
    description: String(m.description),
    downtime_hours: s(m.downtime_hours),
    bill: m.bill_id === null ? null : { bill_id: Number(m.bill_id), bill_number: String(m.bill_number), total: toDb(money(String(m.bill_total ?? '0')), 2) },
  }))
  const management =
    a.method === 'straight_line'
      ? scheduleOf(a, a.disposed_on ?? undefined).map((m) => ({
          ...m,
          posted: posted.some((p) => p.period_start === m.period_start),
        }))
      : posted.map((p) => ({ period_start: p.period_start, period_end: p.period_end, amount: p.amount, units: p.units, posted: true }))
  let tax = null
  if (a.macrs_class) {
    const settings = await booksSettings(conn, orgId)
    const placed = new Date(`${a.placed_in_service}T00:00:00Z`)
    const startMonth = settings.fiscal_year_start_month
    const firstYear = placed.getUTCMonth() + 1 >= startMonth ? placed.getUTCFullYear() : placed.getUTCFullYear() - 1
    const yearStart = `${firstYear}-${String(startMonth).padStart(2, '0')}-01`
    const yearEnd = new Date(Date.UTC(firstYear + 1, startMonth - 1, 0)).toISOString().slice(0, 10)
    const sameYear = await rowsOf(
      conn,
      `SELECT placed_in_service::text AS placed_in_service, cost FROM assets a WHERE org_id = ? AND macrs_class IS NOT NULL AND placed_in_service BETWEEN ?::date AND ?::date`,
      [orgId, yearStart, yearEnd],
    )
    const midQuarter = midQuarterApplies(sameYear.map((r) => ({ placed_in_service: String(r.placed_in_service), basis: String(r.cost) })), yearEnd)
    tax = {
      macrs_class: a.macrs_class,
      convention: 'half-year',
      source: MACRS_SOURCE,
      mid_quarter_applies: midQuarter,
      // When the 40% test is met, the half-year table is the wrong one: the accountant's schedule, not ours.
      schedule: midQuarter ? null : macrs(a.cost, a.macrs_class, firstYear),
      note: midQuarter ? "More than 40% of this tax year's depreciable bases were placed in service in its last three months: the mid-quarter convention applies (Pub 946), which these books do not compute." : null,
    }
  }
  const [listed] = (await listAssets(conn, orgId)).assets.filter((x) => x.asset_id === assetId)
  return { asset: listed, management, tax, usage, maintenance }
}

// ── usage, runs, disposal, maintenance ────────────────────────────────────

export const UsageBody = z.object({ period_start: date, period_end: date, units: z.number().min(0), source: z.string().trim().min(1).max(255) }).strict()

export async function addUsage(conn: Conn, orgId: number, assetId: number, b: z.infer<typeof UsageBody>): Promise<number | null> {
  const [a] = await assetRows(conn, orgId, assetId)
  if (!a) return null
  if (a.method === 'macrs') throw new BooksError('This machine is kept from its asset list (the tax book only): it takes no usage.')
  if (a.method !== 'units') throw new BooksError('This asset is depreciated on a straight line: it takes no usage.')
  if (b.period_end < b.period_start) throw new BooksError('The span ends before it starts.')
  if (b.period_start < a.placed_in_service) throw new BooksError('Usage starts on or after the asset is placed in service.')
  if (a.opening && b.period_start <= a.opening.as_of) throw new BooksError(`This asset came in at the cut-over with its usage to ${a.opening.as_of}: usage starts after it.`)
  if (a.disposed_on !== null) throw new BooksError('This asset is disposed of.')
  const [r] = await conn.query(`INSERT INTO asset_usage (org_id, asset_id, period_start, period_end, units, source) VALUES (?, ?, ?, ?, ?, ?)`, [
    orgId, assetId, b.period_start, b.period_end, b.units, b.source,
  ])
  return Number((r as any).insertId)
}

export const RunBody = z.object({ through: date, override_reason: z.string().trim().min(1).max(500).optional() }).strict()

interface Due {
  asset: AssetRow
  period_start: string
  period_end: string
  amount: Money
  units: string | null
  usage_id: number | null
}

/** What is due for each asset in service up to `through` and not yet posted; and what waits for usage. */
async function dueThrough(conn: Conn, orgId: number, through: string, only?: AssetRow[]) {
  // A machine from an asset list keeps the tax book only (method 'macrs', migrate-293): nothing of it is posted.
  const assets = only ?? (await assetRows(conn, orgId, undefined, true)).filter((a) => a.status === 'in_service' && a.placed_in_service <= through && a.method !== 'macrs')
  const posted = await postedOf(conn, orgId, assets.map((a) => a.asset_id))
  const due: Due[] = []
  const waiting: Array<{ asset_id: number; asset_name: string; reason: string }> = []
  for (const a of assets) {
    const mine = posted.filter((p) => p.asset_id === a.asset_id)
    if (a.method === 'straight_line') {
      for (const m of scheduleOf(a)) {
        if (m.period_end > through) break
        if (mine.some((p) => p.period_start === m.period_start)) continue
        due.push({ asset: a, period_start: m.period_start, period_end: m.period_end, amount: money(m.amount)!, units: null, usage_id: null })
      }
    } else {
      let before = mine.reduce((t, p) => t.plus(money(p.units ?? '0')!), zero())
      const usage = await rowsOf(
        conn,
        `SELECT u.usage_id, u.period_start::text AS period_start, u.period_end::text AS period_end, u.units FROM asset_usage u
          WHERE u.org_id = ? AND u.asset_id = ? AND u.period_end <= ?::date
            AND NOT EXISTS (SELECT 1 FROM asset_depreciation d WHERE d.org_id = u.org_id AND d.usage_id = u.usage_id)
          ORDER BY u.period_start`,
        [orgId, a.asset_id, through],
      )
      const basis = usageBasis(a)
      for (const u of usage) {
        const got = money(basis.total_units)!.greaterThan(0)
          ? byUsage(basis, toDb(before.minus(basis.offset), 4)!, String(u.units))
          : { amount: '0.00', cumulative: toDb(money(basis.cost)!.minus(money(basis.salvage)!), 2)! }
        due.push({ asset: a, period_start: String(u.period_start), period_end: String(u.period_end), amount: money(got.amount)!, units: String(u.units), usage_id: Number(u.usage_id) })
        before = before.plus(money(String(u.units))!)
      }
      const lastEnd = [...mine.map((p) => p.period_end), ...usage.map((u) => String(u.period_end))].sort().pop() ?? null
      if (lastEnd === null || lastEnd < through) {
        waiting.push({ asset_id: a.asset_id, asset_name: a.asset_name, reason: `No ${a.units_name} recorded ${lastEnd ? `after ${lastEnd}` : 'yet'}: its depreciation waits for the usage.` })
      }
    }
  }
  return { due, waiting }
}

async function recordDue(conn: Conn, orgId: number, due: Due[], entryId: number | null) {
  for (const d of due) {
    await conn.query(
      `INSERT INTO asset_depreciation (org_id, asset_id, period_start, period_end, amount, units, usage_id, entry_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [orgId, d.asset.asset_id, d.period_start, d.period_end, toDb(d.amount, 2), d.units, d.usage_id, d.amount.isZero() ? null : entryId],
    )
  }
}

function depreciationLines(due: Due[]): LineInput[] {
  return due
    .filter((d) => !d.amount.isZero())
    .flatMap((d) => [
      { accountId: d.asset.expense_account_id, costCenterId: d.asset.cost_center_id, debit: toDb(d.amount, 2)!, memo: `Depreciation: ${d.asset.asset_name}` },
      { accountId: d.asset.accumulated_account_id, costCenterId: d.asset.cost_center_id, credit: toDb(d.amount, 2)!, memo: `Depreciation: ${d.asset.asset_name}` },
    ])
}

/** Post the management book through `through`: one entry per period end. Repeating it posts nothing twice. */
export async function runDepreciation(conn: Conn, orgId: number, b: z.infer<typeof RunBody>) {
  const { due, waiting } = await dueThrough(conn, orgId, b.through)
  const byDate = new Map<string, Due[]>()
  for (const d of due) byDate.set(d.period_end, [...(byDate.get(d.period_end) ?? []), d])
  const entries: Array<{ posting_date: string; entry_id: number | null; total: string; assets: number }> = []
  for (const [day, list] of [...byDate.entries()].sort(([x], [y]) => x.localeCompare(y))) {
    const lines = depreciationLines(list)
    const entryId = lines.length ? await postEntry(conn, orgId, { postingDate: day, memo: `Depreciation to ${day}`, lines }) : null
    await recordDue(conn, orgId, list, entryId)
    entries.push({ posting_date: day, entry_id: entryId, total: toDb(list.reduce((t, d) => t.plus(d.amount), zero()), 2)!, assets: list.length })
  }
  return { through: b.through, entries, waiting }
}

export async function listDepreciation(conn: Conn, orgId: number) {
  const rows = await rowsOf(
    conn,
    `SELECT d.period_end::text AS period_end, d.entry_id, COUNT(*)::int AS assets, SUM(d.amount) AS total FROM asset_depreciation d
      WHERE d.org_id = ? AND d.book = 'book' GROUP BY d.period_end, d.entry_id ORDER BY d.period_end DESC LIMIT 500`,
    [orgId],
  )
  return rows.map((r) => ({ period_end: String(r.period_end), entry_id: n(r.entry_id), assets: Number(r.assets), total: toDb(money(String(r.total)), 2)! }))
}

export const DisposeBody = z
  .object({
    disposed_on: date,
    proceeds: cents,
    // Where the proceeds went (cash at bank, a receivable); needed when there are any.
    proceeds_account_id: id.optional(),
    gain_loss_account_id: id.optional(),
    override_reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict()

/** Dispose of an asset: its part month's depreciation, cost and accumulated depreciation off, proceeds in, the gain or loss. */
export async function disposeAsset(conn: Conn, orgId: number, assetId: number, b: z.infer<typeof DisposeBody>) {
  const [a] = await assetRows(conn, orgId, assetId, true)
  if (!a) return null
  if (a.status === 'disposed') throw new BooksError('This asset is already disposed of.')
  if (a.method === 'macrs') throw new BooksError('This machine is kept from its asset list (the tax book only): take it off the list and confirm the list again.')
  if (b.disposed_on < a.placed_in_service) throw new BooksError('An asset is disposed of on or after it is placed in service.')
  const proceeds = amount(b.proceeds, 'proceeds')
  if (proceeds.greaterThan(0) && b.proceeds_account_id == null) throw new BooksError('Name the account the proceeds went to (cash at bank, a receivable).')
  // 7150 keeps the gain or loss out of operating cash (cash_flow_class gain_or_loss); a chart without it falls back to 7100.
  const gainLoss = b.gain_loss_account_id ?? (await accountByNumber(conn, orgId, '7150')) ?? (await accountByNumber(conn, orgId, '7100'))
  if (gainLoss === null) throw new BooksError('Name the account for the gain or loss (the starting chart\'s 7150 is not in these books).')
  const posted = await postedOf(conn, orgId, [assetId])
  let last: Due | null = null
  // The disposal month depreciated in full already (a run through its end): the days after the disposal come back.
  let excess = zero()
  if (a.method === 'straight_line') {
    const schedule = scheduleOf(a, b.disposed_on)
    const tail = schedule[schedule.length - 1]
    const finalMonth = tail && tail.period_start <= b.disposed_on && b.disposed_on <= tail.period_end ? tail : null
    const earlier = finalMonth ? schedule.slice(0, -1) : schedule
    const missing = earlier.filter((m) => !posted.some((p) => p.period_start === m.period_start))
    if (missing.length) throw new BooksError(`Run depreciation through ${missing[missing.length - 1].period_end} first.`)
    const already = finalMonth ? posted.find((p) => p.period_start === finalMonth.period_start) : undefined
    if (finalMonth && !already) {
      last = { asset: a, period_start: finalMonth.period_start, period_end: b.disposed_on, amount: money(finalMonth.amount)!, units: null, usage_id: null }
    } else if (finalMonth && already) {
      excess = money(already.amount)!.minus(money(finalMonth.amount)!)
    }
    // Months after the disposal month posted already: all of it comes back.
    for (const p of posted) if (p.period_start > b.disposed_on) excess = excess.plus(money(p.amount)!)
  } else {
    const [open] = await rowsOf(
      conn,
      `SELECT COUNT(*)::int AS n FROM asset_usage u WHERE u.org_id = ? AND u.asset_id = ? AND u.period_start <= ?::date
         AND NOT EXISTS (SELECT 1 FROM asset_depreciation d WHERE d.org_id = u.org_id AND d.usage_id = u.usage_id)`,
      [orgId, assetId, b.disposed_on],
    )
    if (open.n > 0) throw new BooksError(`Run depreciation through ${b.disposed_on} first: usage before the disposal is not posted.`)
  }
  const cost = money(a.cost)!
  const accumulated = posted.reduce((t, p) => t.plus(money(p.amount)!), zero()).plus(last?.amount ?? zero()).minus(excess)
  const result = cost.minus(accumulated).minus(proceeds) // positive: a loss
  const lines: LineInput[] = [
    ...(last ? depreciationLines([last]) : []),
    ...(excess.isZero()
      ? []
      : [
          { accountId: a.accumulated_account_id, costCenterId: a.cost_center_id, debit: toDb(excess, 2)!, memo: `Disposal: ${a.asset_name}, depreciation after ${b.disposed_on} back` },
          { accountId: a.expense_account_id, costCenterId: a.cost_center_id, credit: toDb(excess, 2)!, memo: `Disposal: ${a.asset_name}, depreciation after ${b.disposed_on} back` },
        ]),
    ...(accumulated.isZero() ? [] : [{ accountId: a.accumulated_account_id, costCenterId: a.cost_center_id, debit: toDb(accumulated, 2)!, memo: `Disposal: ${a.asset_name}, accumulated depreciation off` }]),
    ...(proceeds.isZero() ? [] : [{ accountId: b.proceeds_account_id!, costCenterId: a.cost_center_id, debit: toDb(proceeds, 2)!, memo: `Disposal: ${a.asset_name}, proceeds` }]),
    ...(result.isZero()
      ? []
      : [{ accountId: gainLoss, costCenterId: a.cost_center_id, ...(result.greaterThan(0) ? { debit: toDb(result, 2)! } : { credit: toDb(result.negated(), 2)! }), memo: `Disposal: ${a.asset_name}, ${result.greaterThan(0) ? 'loss' : 'gain'}` }]),
    { accountId: a.cost_account_id, costCenterId: a.cost_center_id, credit: toDb(cost, 2)!, memo: `Disposal: ${a.asset_name}, cost off` },
  ]
  const entryId = await postEntry(conn, orgId, { postingDate: b.disposed_on, memo: `Disposal of ${a.asset_name}`, lines })
  if (last) await recordDue(conn, orgId, [last], entryId)
  await conn.query(`UPDATE assets SET status = 'disposed', disposed_on = ?, disposal_proceeds = ?, disposal_entry_id = ? WHERE asset_id = ? AND org_id = ?`, [
    b.disposed_on, toDb(proceeds, 2), entryId, assetId, orgId,
  ])
  return { asset_id: assetId, entry_id: entryId, accumulated: toDb(accumulated, 2)!, proceeds: toDb(proceeds, 2)!, [result.isNegative() ? 'gain' : 'loss']: toDb(result.abs(), 2)! }
}

export const MaintenanceBody = z
  .object({
    performed_on: date,
    kind: z.enum(['preventive', 'corrective', 'inspection']),
    description: z.string().trim().min(1).max(500),
    downtime_hours: z.number().min(0).nullable().optional(),
    bill_id: id.nullable().optional(),
  })
  .strict()

export async function addMaintenance(conn: Conn, orgId: number, userId: number, assetId: number, b: z.infer<typeof MaintenanceBody>): Promise<number | null> {
  const [a] = await assetRows(conn, orgId, assetId)
  if (!a) return null
  const [r] = await conn.query(
    `INSERT INTO maintenance_events (org_id, asset_id, performed_on, kind, description, downtime_hours, bill_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, assetId, b.performed_on, b.kind, b.description, b.downtime_hours ?? null, b.bill_id ?? null, userId],
  )
  return Number((r as any).insertId)
}
