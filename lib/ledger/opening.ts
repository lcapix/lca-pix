// Moving over from QuickBooks or a spreadsheet (V2 Phase 8, D17, migrate-216):
// opening balances at a cut-over date. The old books' trial balance as of a
// month end comes in a row per old account, each to an account of these books
// (directly, or through the plant's chart as it was mapped in Phase 2d); open
// bills and invoices, fixed assets with their depreciation so far, and stock
// on hand come in beside it. Everything posts as one opening entry, dated the
// cut-over; the subledgers' records are answered by that entry and never post
// a second time.
//
// It must tie to the cent before anything posts:
//   the trial balance balances;
//   every row reaches an account of these books;
//   each control account equals what stands behind it: payables the open
//     bills less open credit memos, receivables the open invoices less credit
//     notes, each inventory account the stock on it, each fixed-asset account
//     the assets' cost, each accumulated depreciation account their
//     depreciation so far (an account with a balance and nothing behind it
//     fails too: a payment could never be applied to it);
//   nothing else is in the books on or before the cut-over;
// and after posting, the books' own trial balance, payables, receivables,
// asset register and stock on hand at the cut-over equal what came in.
// A check that fails posts nothing and returns the report.
//
// Income and expense rows are allowed (a cut-over inside a fiscal year): the
// year's statements then include the old months, and forecasting and the
// allocation pools leave the opening entry out.

import { OPENING_ROWS } from './opening-limits'
import { z } from 'zod'
import { money, sum, toDb, type Money } from '@/lib/exact-money'
import { BooksError, fiscalYearOf, listPeriods, openFiscalYear, postEntry, trialBalance, type Conn, type LineInput } from './books'
import { ensureControlAccounts } from './payables'
import { addOpeningAsset, checkOpeningAsset, listAssets, OpeningAssetBody, type OpeningAsset } from '@/lib/costing/assets'
import { addOpeningStock, itemsById, onHand } from '@/lib/costing/inventory'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const zero = () => money(0)!
const id = z.number().int().positive()
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD')
const amount = z.union([z.string().regex(/^\d+(\.\d+)?$/, 'an amount such as 120.40'), z.number().nonnegative()])
const text = (max: number) => z.string().trim().min(1).max(max)

export const SOURCE_SYSTEMS = ['quickbooks', 'xero', 'sage', 'netsuite', 'other'] as const

const OpenBill = z
  .object({
    vendor_id: id.optional(),
    vendor_name: text(200).optional(),
    kind: z.enum(['bill', 'credit_memo']).optional(),
    number: text(60),
    date,
    due_date: date.nullable().optional(),
    /** What was still open at the cut-over (the bill's original total, less what was paid on it). */
    open_amount: amount,
    memo: text(500).nullable().optional(),
  })
  .strict()
  .refine((b) => (b.vendor_id === undefined) !== (b.vendor_name === undefined), { message: 'a vendor_id or a vendor_name, one of them' })

const OpenInvoice = z
  .object({
    customer_id: id.optional(),
    customer_name: text(200).optional(),
    kind: z.enum(['invoice', 'credit_note']).optional(),
    number: text(60),
    date,
    due_date: date.nullable().optional(),
    open_amount: amount,
    memo: text(500).nullable().optional(),
  })
  .strict()
  .refine((b) => (b.customer_id === undefined) !== (b.customer_name === undefined), { message: 'a customer_id or a customer_name, one of them' })

export const OpeningBody = z
  .object({
    as_of: date,
    source_system: z.enum(SOURCE_SYSTEMS),
    trial_balance: z
      .array(
        z
          .object({
            /** The account's number in the old system; its name when it has none. */
            code: text(120).nullable().optional(),
            name: text(200),
            debit: amount.optional(),
            credit: amount.optional(),
            /** The account of these books, when the row is not mapped through the plant's chart. */
            account_id: id.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(OPENING_ROWS.accounts),
    open_bills: z.array(OpenBill).max(OPENING_ROWS.bills).optional(),
    open_invoices: z.array(OpenInvoice).max(OPENING_ROWS.invoices).optional(),
    assets: z.array(OpeningAssetBody).max(OPENING_ROWS.assets).optional(),
    stock: z
      .array(
        z
          .object({
            item_id: id,
            location_id: id,
            quantity: z.number().positive(),
            value: amount,
            kg_co2e: z.number().min(0).nullable().optional(),
            carbon_source: text(255).nullable().optional(),
          })
          .strict(),
      )
      .max(5000)
      .optional(),
  })
  .strict()
export type OpeningInput = z.infer<typeof OpeningBody>

export interface OpeningCheck {
  check: 'balanced' | 'mapped' | 'items' | 'nothing_before' | 'one_opening' | 'control_accounts' | 'books_after'
  ok: boolean
  what: string
}
export interface AccountTie {
  account_id: number
  account_number: string
  account_name: string
  /** Debit less credit, as the trial balance gives it. */
  trial_balance: string
  /** What the records behind it add to (debit less credit), when it is a control account. */
  behind_it: string | null
  stands_for: string[]
  difference: string | null
}
export interface OpeningReport {
  as_of: string
  ties: boolean
  totals: { debit: string; credit: string }
  checks: OpeningCheck[]
  accounts: AccountTie[]
  unmapped: Array<{ row: number; code: string | null; name: string }>
  problems: Array<{ section: 'trial_balance' | 'open_bills' | 'open_invoices' | 'assets' | 'stock'; row: number; problem: string }>
  /** What is carried in without a check, said so. */
  notes: string[]
}

/** A refusal that carries the tie report. */
export class OpeningError extends BooksError {
  constructor(
    message: string,
    readonly report: OpeningReport,
  ) {
    super(message)
    this.name = 'OpeningError'
  }
}

function cents(v: unknown): Money | null {
  try {
    const m = money(v ?? 0)
    return m !== null && !m.isNegative() && m.decimalPlaces() <= 2 ? m : null
  } catch {
    return null
  }
}

const isMonthEnd = (d: string) => {
  const t = Date.parse(`${d}T00:00:00Z`)
  return !Number.isNaN(t) && new Date(t + 86400000).getUTCDate() === 1 && new Date(t).toISOString().startsWith(d)
}

interface Plan {
  report: OpeningReport
  rows: Array<{ line_no: number; code: string | null; name: string; debit: Money; credit: Money; account_id: number }>
  assets: OpeningAsset[]
  currency: string
  stockKg: Map<number, Money>
}

/** Everything checked that can be before posting: the report, and what would post. */
async function prepare(conn: Conn, orgId: number, b: OpeningInput): Promise<Plan> {
  const problems: OpeningReport['problems'] = []
  const checks: OpeningCheck[] = []
  await ensureControlAccounts(conn, orgId)
  const [settings] = await rowsOf(conn, `SELECT currency, payable_account_id, receivable_account_id FROM org_settings WHERE org_id = ?`, [orgId])
  const currency = String(settings?.currency ?? 'USD')

  if (!isMonthEnd(b.as_of)) throw new BooksError(`Choose the last day of the old books, a month end (${b.as_of} is not).`)
  const [existing] = await rowsOf(conn, `SELECT as_of::text AS as_of FROM opening_balances WHERE org_id = ?`, [orgId])
  checks.push({
    check: 'one_opening',
    ok: !existing,
    what: existing ? `These books already opened at ${existing.as_of}; a correction is an adjusting entry after it.` : 'No opening yet.',
  })
  const [before] = await rowsOf(
    conn,
    `SELECT (SELECT COUNT(*)::int FROM journal_entries WHERE org_id = ? AND posting_date <= ?::date) AS entries,
            (SELECT COUNT(*)::int FROM stock_moves WHERE org_id = ? AND move_date <= ?::date) AS moves`,
    [orgId, b.as_of, orgId, b.as_of],
  )
  checks.push({
    check: 'nothing_before',
    ok: before.entries === 0 && before.moves === 0,
    what:
      before.entries === 0 && before.moves === 0
        ? `Nothing in these books on or before ${b.as_of}.`
        : `${before.entries} entr${before.entries === 1 ? 'y is' : 'ies are'} and ${before.moves} stock move${before.moves === 1 ? ' is' : 's are'} dated on or before ${b.as_of}: the opening comes first, or choose a later cut-over.`,
  })

  // The trial balance, row by row, to accounts of these books.
  const plant = await rowsOf(conn, `SELECT source_code, account_id FROM plant_accounts WHERE org_id = ? AND source_system = ?`, [orgId, b.source_system])
  const accounts = await rowsOf(conn, `SELECT account_id, account_number, account_name, is_active FROM gl_accounts WHERE org_id = ?`, [orgId])
  const accountOf = new Map(accounts.map((a) => [Number(a.account_id), a]))
  const unmapped: OpeningReport['unmapped'] = []
  const rows: Plan['rows'] = []
  b.trial_balance.forEach((r, i) => {
    const debit = cents(r.debit)
    const credit = cents(r.credit)
    if (debit === null || credit === null) return problems.push({ section: 'trial_balance', row: i + 1, problem: `${r.name}: an amount in cents, zero or more.` })
    if (debit.greaterThan(0) && credit.greaterThan(0)) return problems.push({ section: 'trial_balance', row: i + 1, problem: `${r.name}: a row is a debit or a credit, not both (a total row is left out).` })
    const code = r.code ?? r.name
    const mapped = r.account_id ?? plant.find((p) => String(p.source_code).toLowerCase() === code.toLowerCase())?.account_id ?? null
    if (mapped === null || mapped === undefined || !accountOf.has(Number(mapped))) return unmapped.push({ row: i + 1, code: r.code ?? null, name: r.name })
    rows.push({ line_no: i + 1, code: r.code ?? null, name: r.name, debit, credit, account_id: Number(mapped) })
  })
  const totalDebit = sum(b.trial_balance.map((r) => cents(r.debit) ?? zero()))!
  const totalCredit = sum(b.trial_balance.map((r) => cents(r.credit) ?? zero()))!
  checks.push({
    check: 'balanced',
    ok: totalDebit.equals(totalCredit),
    what: totalDebit.equals(totalCredit)
      ? `Debits and credits are both $${toDb(totalDebit, 2)}.`
      : `Debits $${toDb(totalDebit, 2)}, credits $${toDb(totalCredit, 2)}: $${toDb(totalDebit.minus(totalCredit).abs(), 2)} apart.`,
  })
  checks.push({
    check: 'mapped',
    ok: unmapped.length === 0,
    what: unmapped.length === 0 ? 'Every row reaches an account of these books.' : `${unmapped.length} row${unmapped.length === 1 ? '' : 's'} of the old chart map to no account of these books yet (map them on the plant's chart, or name the account).`,
  })

  // What stands behind each control account (debit less credit).
  const behind = new Map<number, { amount: Money; stands_for: Set<string> }>()
  const add = (accountId: number | null, v: Money, what: string) => {
    if (accountId === null) return
    const cur = behind.get(accountId) ?? { amount: zero(), stands_for: new Set<string>() }
    cur.amount = cur.amount.plus(v)
    cur.stands_for.add(what)
    behind.set(accountId, cur)
  }
  const payable = settings?.payable_account_id === null || settings?.payable_account_id === undefined ? null : Number(settings.payable_account_id)
  const receivable = settings?.receivable_account_id === null || settings?.receivable_account_id === undefined ? null : Number(settings.receivable_account_id)
  // Payables and receivables are watched even with nothing behind them: a
  // payment is applied to a bill or an invoice, so a balance needs its items.
  // Stock and fixed assets are watched once records come for them; a plant
  // that keeps either as a balance (periodic inventory, a register kept
  // elsewhere) brings the balance alone, and the report says so.
  add(payable, zero(), 'open bills')
  add(receivable, zero(), 'open invoices')
  if (b.stock?.length) {
    for (const r of await rowsOf(conn, `SELECT DISTINCT inventory_account_id FROM stock_items WHERE org_id = ? AND owner = 'plant' AND inventory_account_id IS NOT NULL`, [orgId])) {
      add(Number(r.inventory_account_id), zero(), 'stock on hand')
    }
  }
  if (b.assets?.length) {
    for (const [n, what] of [['1500', 'fixed assets at cost'], ['1510', 'accumulated depreciation']] as const) {
      const a = accounts.find((x) => String(x.account_number) === n)
      if (a) add(Number(a.account_id), zero(), what)
    }
  }

  if ((b.open_bills?.length || b.open_invoices?.length) && (payable === null || receivable === null)) {
    throw new BooksError('These books have no payables or receivables account set.')
  }
  b.open_bills?.forEach((x, i) => {
    const v = cents(x.open_amount)
    if (v === null || v.isZero()) return problems.push({ section: 'open_bills', row: i + 1, problem: `${x.number}: what is open, an amount above zero in cents.` })
    if (x.date > b.as_of) return problems.push({ section: 'open_bills', row: i + 1, problem: `${x.number} is dated ${x.date}, after the cut-over.` })
    add(payable, (x.kind ?? 'bill') === 'credit_memo' ? v : v.negated(), 'open bills')
  })
  b.open_invoices?.forEach((x, i) => {
    const v = cents(x.open_amount)
    if (v === null || v.isZero()) return problems.push({ section: 'open_invoices', row: i + 1, problem: `${x.number}: what is open, an amount above zero in cents.` })
    if (x.date > b.as_of) return problems.push({ section: 'open_invoices', row: i + 1, problem: `${x.number} is dated ${x.date}, after the cut-over.` })
    add(receivable, (x.kind ?? 'invoice') === 'credit_note' ? v.negated() : v, 'open invoices')
  })
  const assets: OpeningAsset[] = []
  for (const [i, x] of (b.assets ?? []).entries()) {
    const a = await checkOpeningAsset(conn, orgId, b.as_of, x)
    if ('problem' in a) {
      problems.push({ section: 'assets', row: i + 1, problem: `${x.asset_name}: ${a.problem}` })
      continue
    }
    assets.push(a)
    add(a.cost_account_id, a.cost, 'fixed assets at cost')
    add(a.accumulated_account_id, a.accumulated.negated(), 'accumulated depreciation')
  }
  const stockKg = new Map<number, Money>()
  const items = await itemsById(conn, orgId, [...new Set((b.stock ?? []).map((s) => s.item_id))])
  const seen = new Set<string>()
  b.stock?.forEach((s, i) => {
    const item = items.find((x) => x.item_id === s.item_id)
    const v = cents(s.value)
    if (!item) return problems.push({ section: 'stock', row: i + 1, problem: `Item ${s.item_id} is not in these books.` })
    if (item.owner !== 'plant') return problems.push({ section: 'stock', row: i + 1, problem: `${item.item_name} is a customer's material: it is not on the plant's trial balance.` })
    if (item.inventory_account_id === null) return problems.push({ section: 'stock', row: i + 1, problem: `${item.item_name} has no inventory account.` })
    if (v === null) return problems.push({ section: 'stock', row: i + 1, problem: `${item.item_name}: its value, an amount in cents.` })
    const key = `${s.item_id}|${s.location_id}`
    if (seen.has(key)) return problems.push({ section: 'stock', row: i + 1, problem: `${item.item_name} is on two rows for one location: one row per item and location.` })
    seen.add(key)
    add(item.inventory_account_id, v, 'stock on hand')
    if (s.kg_co2e != null) stockKg.set(item.inventory_account_id, (stockKg.get(item.inventory_account_id) ?? zero()).plus(money(s.kg_co2e)!.toDecimalPlaces(3)))
  })
  checks.push({
    check: 'items',
    ok: problems.length === 0,
    what: problems.length === 0 ? 'Every open item, asset and stock row is in order.' : `${problems.length} row${problems.length === 1 ? '' : 's'} to put right (see problems).`,
  })

  // The trial balance per account of these books, beside what stands behind it.
  const net = new Map<number, Money>()
  for (const r of rows) net.set(r.account_id, (net.get(r.account_id) ?? zero()).plus(r.debit).minus(r.credit))
  const ids = [...new Set([...net.keys(), ...behind.keys()])].filter((a) => accountOf.has(a))
  const ties: AccountTie[] = ids
    .map((a) => {
      const acc = accountOf.get(a)
      const tb = net.get(a) ?? zero()
      const bh = behind.get(a)
      return {
        account_id: a,
        account_number: String(acc.account_number),
        account_name: String(acc.account_name),
        trial_balance: toDb(tb, 2)!,
        behind_it: bh ? toDb(bh.amount, 2)! : null,
        stands_for: bh ? [...bh.stands_for] : [],
        difference: bh ? toDb(tb.minus(bh.amount), 2)! : null,
      }
    })
    .sort((x, y) => x.account_number.localeCompare(y.account_number))
  const off = ties.filter((t) => t.difference !== null && !money(t.difference)!.isZero())
  checks.push({
    check: 'control_accounts',
    ok: off.length === 0,
    what: off.length === 0
      ? 'Each control account equals the records behind it, to the cent.'
      : off.map((t) => `${t.account_number} ${t.account_name}: $${t.trial_balance} on the trial balance, $${t.behind_it} behind it (${t.stands_for.join(', ')}), $${t.difference} apart.`).join(' '),
  })
  const notes: string[] = []
  const types = new Map((await rowsOf(conn, `SELECT account_id, account_type, account_number FROM gl_accounts WHERE org_id = ?`, [orgId])).map((a) => [Number(a.account_id), a]))
  const plain = ties.filter((t) => t.behind_it === null && !money(t.trial_balance)!.isZero())
  if (plain.some((t) => ['income', 'expense'].includes(String(types.get(t.account_id)?.account_type)))) {
    notes.push('Income and expense to the cut-over come in: the fiscal year\'s statements include the old months; forecasts and allocation pools leave the opening out.')
  }
  const stockLike = plain.filter((t) => String(types.get(t.account_id)?.account_number) === '1200')
  if (stockLike.length && !b.stock?.length) notes.push(`${stockLike.map((t) => `${t.account_number} ${t.account_name}`).join(', ')} comes in as a balance with no stock records behind it (periodic inventory): stock moves will not reconcile to it until items are counted in.`)
  const assetLike = plain.filter((t) => ['1500', '1510'].includes(String(types.get(t.account_id)?.account_number)))
  if (assetLike.length && !b.assets?.length) notes.push(`${assetLike.map((t) => `${t.account_number} ${t.account_name}`).join(', ')} come${assetLike.length === 1 ? 's' : ''} in as a balance with no asset register behind it: depreciation is not run for it until its assets are on the register.`)
  const report: OpeningReport = {
    as_of: b.as_of,
    ties: checks.every((c) => c.ok) && unmapped.length === 0,
    totals: { debit: toDb(totalDebit, 2)!, credit: toDb(totalCredit, 2)! },
    checks,
    accounts: ties,
    unmapped,
    problems,
    notes,
  }
  return { report, rows, assets, currency, stockKg }
}

/** The report alone: what the opening would post, and whether it ties. Nothing is written. */
export async function checkOpening(conn: Conn, orgId: number, b: OpeningInput): Promise<OpeningReport> {
  return (await prepare(conn, orgId, b)).report
}

async function partyId(conn: Conn, orgId: number, kind: 'vendor' | 'customer', idGiven: number | undefined, name: string | undefined): Promise<number> {
  const t = kind === 'vendor' ? 'vendors' : 'customers'
  if (idGiven !== undefined) {
    const [p] = await rowsOf(conn, `SELECT ${kind}_id AS id FROM ${t} WHERE ${kind}_id = ? AND org_id = ?`, [idGiven, orgId])
    if (!p) throw new BooksError(`${kind === 'vendor' ? 'Vendor' : 'Customer'} ${idGiven} is not in these books.`)
    return Number(p.id)
  }
  const [p] = await rowsOf(conn, `SELECT ${kind}_id AS id FROM ${t} WHERE org_id = ? AND ${kind}_name = ? ORDER BY ${kind}_id LIMIT 1`, [orgId, name])
  if (p) return Number(p.id)
  const [r] = await conn.query(`INSERT INTO ${t} (org_id, ${kind}_name) VALUES (?, ?)`, [orgId, name])
  return Number((r as any).insertId)
}

/** The books at the cut-over, set beside what came in: the trial balance by account, and each subledger against its account. */
async function booksAt(conn: Conn, orgId: number, asOf: string, expected: Map<number, Money>) {
  const tb = await trialBalance(conn, orgId, asOf)
  const got = new Map<number, Money>()
  for (const r of tb.rows) got.set(r.account_id, (got.get(r.account_id) ?? zero()).plus(money(r.balance)!))
  const off: string[] = []
  for (const a of new Set([...got.keys(), ...expected.keys()])) {
    const g = got.get(a) ?? zero()
    const e = expected.get(a) ?? zero()
    if (!g.equals(e)) off.push(`account ${a}: the books hold ${toDb(g, 2)}, the trial balance ${toDb(e, 2)}`)
  }
  const [s] = await rowsOf(conn, `SELECT payable_account_id, receivable_account_id FROM org_settings WHERE org_id = ?`, [orgId])
  // Open at the cut-over: nothing is paid, credited or voided on or before it but in the old books, so each is open at its total.
  const [open] = await rowsOf(
    conn,
    `SELECT (SELECT coalesce(SUM(CASE WHEN b.kind = 'credit_memo' THEN -b.total ELSE b.total END), 0) FROM bills b WHERE b.org_id = ? AND b.bill_date <= ?::date) AS payable,
            (SELECT coalesce(SUM(CASE WHEN i.kind = 'credit_note' THEN -i.total ELSE i.total END), 0) FROM invoices i WHERE i.org_id = ? AND i.invoice_date <= ?::date) AS receivable`,
    [orgId, asOf, orgId, asOf],
  )
  const ap = got.get(Number(s.payable_account_id)) ?? zero()
  if (!ap.negated().equals(money(String(open.payable))!)) off.push(`payables: the account holds ${toDb(ap.negated(), 2)}, the open bills ${toDb(money(String(open.payable)), 2)}`)
  const ar = got.get(Number(s.receivable_account_id)) ?? zero()
  if (!ar.equals(money(String(open.receivable))!)) off.push(`receivables: the account holds ${toDb(ar, 2)}, the open invoices ${toDb(money(String(open.receivable)), 2)}`)
  for (const r of (await listAssets(conn, orgId, asOf)).reconciliation) if (!money(r.difference)!.isZero()) off.push(`asset register, account ${r.account_id} (${r.what}): ${r.difference} apart`)
  for (const r of (await onHand(conn, orgId, asOf)).reconciliation) if (!money(r.difference)!.isZero()) off.push(`stock, account ${r.account_id}: ${r.difference} apart`)
  return off
}

/**
 * Post the opening: one entry dated the cut-over, the old trial balance kept
 * as it came, and the open items, assets and stock behind it. Refused with
 * the report (and nothing written) unless every check passes, before and after.
 */
export async function importOpening(conn: Conn, orgId: number, userId: number, b: OpeningInput) {
  const plan = await prepare(conn, orgId, b)
  if (!plan.report.ties) throw new OpeningError('The opening does not tie: nothing was posted.', plan.report)
  // The old books' last year, the year the books start in, and every year from there to the newest open one: books set up
  // this year and opened from an earlier one would otherwise miss the years between, and take nothing dated in them.
  const cutover = await fiscalYearOf(conn, orgId, new Date(`${b.as_of}T00:00:00Z`))
  const first = await fiscalYearOf(conn, orgId, new Date(Date.parse(`${b.as_of}T00:00:00Z`) + 86_400_000))
  const newest = (await listPeriods(conn, orgId)).at(-1)
  const last = newest ? await fiscalYearOf(conn, orgId, new Date(`${newest.starts_on}T00:00:00Z`)) : first
  for (let y = cutover; y <= Math.max(first, last); y++) await openFiscalYear(conn, orgId, y)

  const lines: LineInput[] = plan.rows
    .filter((r) => !r.debit.isZero() || !r.credit.isZero())
    .map((r) => ({
      accountId: r.account_id,
      debit: toDb(r.debit, 2)!,
      credit: toDb(r.credit, 2)!,
      currency: plan.currency,
      memo: `Opening: ${r.code && r.code !== r.name ? `${r.code} ` : ''}${r.name}`.slice(0, 500),
      sourceLineKey: `opening:${r.line_no}`,
    }))
  // The stock's carbon sits on its inventory account, as a receipt's does (a carbon-only line).
  for (const [accountId, kg] of plan.stockKg) {
    if (!kg.isZero()) lines.push({ accountId, debit: 0, credit: 0, currency: plan.currency, kgCo2e: kg.toNumber(), memo: 'Opening: carbon in stock on hand' })
  }
  if (!lines.length) throw new OpeningError('The trial balance has no amounts: nothing to open.', plan.report)
  const entryId = await postEntry(conn, orgId, { postingDate: b.as_of, isOpening: true, memo: `Opening balances at ${b.as_of} (${b.source_system})`, lines })
  const [o] = await conn.query(`INSERT INTO opening_balances (org_id, as_of, source_system, entry_id, imported_by) VALUES (?, ?, ?, ?, ?)`, [
    orgId, b.as_of, b.source_system, entryId, userId,
  ])
  const openingId = Number((o as any).insertId)
  for (const r of plan.rows) {
    await conn.query(`INSERT INTO opening_lines (org_id, opening_id, line_no, source_code, source_name, debit, credit, account_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [
      orgId, openingId, r.line_no, r.code, r.name, toDb(r.debit, 2), toDb(r.credit, 2), r.account_id,
    ])
  }
  for (const x of b.open_bills ?? []) {
    const vendorId = await partyId(conn, orgId, 'vendor', x.vendor_id, x.vendor_name)
    await conn.query(
      `INSERT INTO bills (org_id, vendor_id, kind, bill_number, bill_date, due_date, currency, total, entry_id, memo, created_by, opening_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [orgId, vendorId, x.kind ?? 'bill', x.number, x.date, x.due_date ?? null, plan.currency, toDb(cents(x.open_amount), 2), entryId, x.memo ?? 'Open at the cut-over', userId, openingId],
    )
  }
  for (const x of b.open_invoices ?? []) {
    const customerId = await partyId(conn, orgId, 'customer', x.customer_id, x.customer_name)
    await conn.query(
      `INSERT INTO invoices (org_id, customer_id, kind, invoice_number, invoice_date, due_date, currency, total, entry_id, memo, created_by, opening_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [orgId, customerId, x.kind ?? 'invoice', x.number, x.date, x.due_date ?? null, plan.currency, toDb(cents(x.open_amount), 2), entryId, x.memo ?? 'Open at the cut-over', userId, openingId],
    )
  }
  const assetIds: number[] = []
  for (const a of plan.assets) assetIds.push(await addOpeningAsset(conn, orgId, userId, { opening_id: openingId, entry_id: entryId, as_of: b.as_of }, a))
  const moves = await addOpeningStock(
    conn,
    orgId,
    userId,
    entryId,
    b.as_of,
    (b.stock ?? []).map((s) => ({
      item_id: s.item_id,
      location_id: s.location_id,
      quantity: String(s.quantity),
      value: toDb(cents(s.value), 2)!,
      kg_co2e: s.kg_co2e == null ? null : toDb(money(s.kg_co2e)!.toDecimalPlaces(3), 3)!,
      carbon_source: s.carbon_source ?? null,
    })),
  )

  // The books, read back at the cut-over, equal what came in.
  const expected = new Map<number, Money>()
  for (const r of plan.rows) expected.set(r.account_id, (expected.get(r.account_id) ?? zero()).plus(r.debit).minus(r.credit))
  for (const [k, v] of [...expected]) if (v.isZero()) expected.delete(k)
  const off = await booksAt(conn, orgId, b.as_of, expected)
  if (off.length) {
    const report: OpeningReport = { ...plan.report, ties: false, checks: [...plan.report.checks, { check: 'books_after', ok: false, what: off.join('; ') }] }
    throw new OpeningError('The books after posting do not equal the opening: nothing was posted.', report)
  }
  return {
    opening_id: openingId,
    entry_id: entryId,
    as_of: b.as_of,
    report: { ...plan.report, checks: [...plan.report.checks, { check: 'books_after' as const, ok: true, what: 'The books at the cut-over equal the opening: trial balance, payables, receivables, asset register and stock.' }] },
    asset_ids: assetIds,
    move_ids: moves.map((m) => m.move_id),
  }
}

/** The opening as it came, and the books at the cut-over set beside it now (an adjusting opening entry shows here). */
export async function openingOf(conn: Conn, orgId: number) {
  const [o] = await rowsOf(
    conn,
    `SELECT opening_id, as_of::text AS as_of, source_system, entry_id, imported_by, imported_at FROM opening_balances WHERE org_id = ?`,
    [orgId],
  )
  if (!o) return null
  const lines = await rowsOf(
    conn,
    `SELECT l.line_no, l.source_code, l.source_name, l.debit, l.credit, l.account_id, a.account_number, a.account_name
       FROM opening_lines l JOIN gl_accounts a ON a.account_id = l.account_id AND a.org_id = l.org_id
      WHERE l.org_id = ? AND l.opening_id = ? ORDER BY l.line_no`,
    [orgId, Number(o.opening_id)],
  )
  const expected = new Map<number, Money>()
  for (const l of lines) expected.set(Number(l.account_id), (expected.get(Number(l.account_id)) ?? zero()).plus(money(String(l.debit))!).minus(money(String(l.credit))!))
  for (const [k, v] of [...expected]) if (v.isZero()) expected.delete(k)
  const off = await booksAt(conn, orgId, String(o.as_of), expected)
  const [counts] = await rowsOf(
    conn,
    `SELECT (SELECT COUNT(*)::int FROM bills WHERE org_id = ? AND opening_id = ?) AS bills,
            (SELECT COUNT(*)::int FROM invoices WHERE org_id = ? AND opening_id = ?) AS invoices,
            (SELECT COUNT(*)::int FROM assets WHERE org_id = ? AND opening_id = ?) AS assets,
            (SELECT COUNT(*)::int FROM stock_moves WHERE org_id = ? AND kind = 'opening') AS stock`,
    [orgId, o.opening_id, orgId, o.opening_id, orgId, o.opening_id, orgId],
  )
  return {
    opening_id: Number(o.opening_id),
    as_of: String(o.as_of),
    source_system: String(o.source_system),
    entry_id: Number(o.entry_id),
    imported_by: o.imported_by === null ? null : Number(o.imported_by),
    imported_at: o.imported_at,
    lines: lines.map((l) => ({
      line_no: Number(l.line_no),
      code: l.source_code === null ? null : String(l.source_code),
      name: String(l.source_name),
      debit: toDb(money(String(l.debit)), 2)!,
      credit: toDb(money(String(l.credit)), 2)!,
      account_id: Number(l.account_id),
      account_number: String(l.account_number),
      account_name: String(l.account_name),
    })),
    brought_in: counts,
    ties_now: off.length === 0,
    differences: off,
  }
}
