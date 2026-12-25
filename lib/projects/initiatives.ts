// Initiatives on the books (V2 Phase 5, migrate-214): improvements, capital
// purchases and compliance projects with their budget revisions, purchase
// orders, actuals, savings and forecast at completion.
//
//   budget (on a date)  the last revision approved strictly before that date
//                       (the plan-vintage rule; never a "current" flag)
//   committed           open purchase order lines less what is billed on them
//                       (a PO closed short commits nothing more)
//   actual              lines in the ledger that name the initiative: capital
//                       on asset accounts, other cost on expense accounts
//   forecast (EAC)      actual + the latest estimate to complete
//   variance            budget - EAC; an overrun shows as a negative, never as
//                       zero (RIGOUR.md 2, rule 9)
//   payback             (capital + other - rebates) / planned savings a year
//
// Over the budget and over a purchase order's amount are two findings on two
// bases, never added together. Budget checks run at a PO, at an actual and
// cumulatively, each set to stop, warn or ignore.

import { z } from 'zod'
import { money, toDb, type Money } from '@/lib/exact-money'
import { BooksError, orgCurrency, postEntry, type Conn } from '@/lib/ledger/books'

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
const today = () => new Date().toISOString().slice(0, 10)

function amount(v: unknown, what: string): Money {
  let m: Money | null
  try {
    m = money(v)
  } catch {
    m = null
  }
  if (m === null || m.isNegative()) throw new BooksError(`${what}: an amount, zero or more`)
  if (m.decimalPlaces() > 2) throw new BooksError(`${what}: keeps cents (${m.toString()} has more places)`)
  return m
}

// ── initiatives and budgets ───────────────────────────────────────────────

export const InitiativeBody = z
  .object({
    initiative_name: z.string().trim().min(1).max(200),
    facility_id: id.optional(),
    kind: z.enum(['improvement', 'capital', 'compliance', 'other']).optional(),
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    source: z.string().trim().min(1).max(255),
    itac_ref: z.string().trim().min(1).max(20).nullable().optional(),
    arc_code: z.number().nullable().optional(),
    description: z.string().trim().min(1).max(500).nullable().optional(),
  })
  .strict()

async function defaultFacility(conn: Conn, orgId: number): Promise<number> {
  const [f] = await rowsOf(
    conn,
    `SELECT c.facility_id FROM org_settings s JOIN cost_centers c ON c.cost_center_id = s.default_cost_center_id AND c.org_id = s.org_id WHERE s.org_id = ?`,
    [orgId],
  )
  if (!f) throw new BooksError('Name the facility the initiative is at.')
  return Number(f.facility_id)
}

export async function addInitiative(conn: Conn, orgId: number, userId: number, b: z.infer<typeof InitiativeBody>): Promise<number> {
  const facility = b.facility_id ?? (await defaultFacility(conn, orgId))
  const [r] = await conn.query(
    `INSERT INTO initiatives (org_id, facility_id, initiative_name, kind, currency, source, itac_ref, arc_code, description, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, facility, b.initiative_name, b.kind ?? 'improvement', b.currency ?? (await orgCurrency(conn, orgId)), b.source, b.itac_ref ?? null, b.arc_code ?? null, b.description ?? null, userId],
  )
  return Number((r as any).insertId)
}

export const BudgetBody = z
  .object({
    capital: cents,
    other: cents,
    rebates: cents.optional(),
    financing: z.object({ amount: cents, rate: z.union([z.string(), z.number()]), years: z.number().int().min(1).max(50) }).strict().nullable().optional(),
    source: z.string().trim().min(1).max(255),
    // Approve it on adding (a date), or later.
    approved_on: date.nullable().optional(),
  })
  .strict()

export async function addBudget(conn: Conn, orgId: number, userId: number, initiativeId: number, b: z.infer<typeof BudgetBody>): Promise<number | null> {
  const [i] = await rowsOf(conn, `SELECT initiative_id FROM initiatives WHERE initiative_id = ? AND org_id = ? FOR UPDATE`, [initiativeId, orgId])
  if (!i) return null
  const [last] = await rowsOf(conn, `SELECT coalesce(MAX(revision), 0) AS r FROM initiative_budgets WHERE org_id = ? AND initiative_id = ?`, [orgId, initiativeId])
  const capital = amount(b.capital, 'capital')
  const other = amount(b.other, 'other')
  const rebates = amount(b.rebates ?? 0, 'rebates')
  const [r] = await conn.query(
    `INSERT INTO initiative_budgets (org_id, initiative_id, revision, capital, other, rebates, financing_amount, financing_rate, financing_years, source, approved_on, approved_by, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      orgId, initiativeId, Number(last.r) + 1, toDb(capital, 2), toDb(other, 2), toDb(rebates, 2),
      b.financing ? toDb(amount(b.financing.amount, 'financing amount'), 2) : null, b.financing ? String(b.financing.rate) : null, b.financing?.years ?? null,
      b.source, b.approved_on ?? null, b.approved_on ? userId : null, userId,
    ],
  )
  return Number((r as any).insertId)
}

export const ApproveBody = z.object({ revision: z.number().int().positive(), approved_on: date }).strict()

export async function approveBudget(conn: Conn, orgId: number, userId: number, initiativeId: number, b: z.infer<typeof ApproveBody>): Promise<boolean> {
  const [row] = await rowsOf(conn, `SELECT budget_id, approved_on FROM initiative_budgets WHERE org_id = ? AND initiative_id = ? AND revision = ?`, [orgId, initiativeId, b.revision])
  if (!row) return false
  if (row.approved_on !== null) throw new BooksError(`Revision ${b.revision} is approved already: add a new revision to change it.`)
  await conn.query(`UPDATE initiative_budgets SET approved_on = ?, approved_by = ? WHERE budget_id = ? AND org_id = ?`, [b.approved_on, userId, row.budget_id, orgId])
  await conn.query(`UPDATE initiatives SET status = 'approved' WHERE initiative_id = ? AND org_id = ? AND status = 'candidate'`, [initiativeId, orgId])
  return true
}

/** The budget in force on a date: the last revision approved strictly before it. Null when none was. */
export async function budgetOn(conn: Conn, orgId: number, initiativeId: number, day: string) {
  const [b] = await rowsOf(
    conn,
    `SELECT revision, capital, other, rebates, financing_amount, financing_rate, financing_years, source, approved_on::text AS approved_on FROM initiative_budgets
      WHERE org_id = ? AND initiative_id = ? AND approved_on IS NOT NULL AND approved_on < ?::date ORDER BY approved_on DESC, revision DESC LIMIT 1`,
    [orgId, initiativeId, day],
  )
  if (!b) return null
  const capital = money(String(b.capital))!
  const other = money(String(b.other))!
  return {
    revision: Number(b.revision),
    approved_on: String(b.approved_on),
    capital: toDb(capital, 2)!,
    other: toDb(other, 2)!,
    total: toDb(capital.plus(other), 2)!,
    rebates: toDb(money(String(b.rebates)), 2)!,
    financing: b.financing_amount === null ? null : { amount: String(b.financing_amount), rate: String(b.financing_rate), years: Number(b.financing_years) },
    source: String(b.source),
  }
}

// ── savings and estimates ─────────────────────────────────────────────────

export const SavingBody = z
  .object({
    kind: z.enum(['planned', 'verified']),
    resource: z.string().trim().min(1).max(40),
    quantity: z.number().nullable().optional(),
    unit: z.string().trim().min(1).max(20).nullable().optional(),
    amount_per_year: cents,
    period_from: date.nullable().optional(),
    period_to: date.nullable().optional(),
    method: z.string().trim().min(1).max(255),
  })
  .strict()

export async function addSaving(conn: Conn, orgId: number, userId: number, initiativeId: number, b: z.infer<typeof SavingBody>) {
  if ((b.quantity == null) !== (b.unit == null)) throw new BooksError('A saved quantity comes with its unit.')
  if (b.kind === 'verified' && (b.period_from == null || b.period_to == null)) throw new BooksError('A verified saving was measured over a period: give its dates.')
  let m: Money | null
  try {
    m = money(b.amount_per_year)
  } catch {
    m = null
  }
  if (m === null || m.decimalPlaces() > 2) throw new BooksError('amount_per_year: an amount in cents.')
  await conn.query(
    `INSERT INTO initiative_savings (org_id, initiative_id, kind, resource, quantity, unit, amount_per_year, period_from, period_to, method, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, initiativeId, b.kind, b.resource, b.quantity ?? null, b.unit ?? null, toDb(m, 2), b.period_from ?? null, b.period_to ?? null, b.method, userId],
  )
}

export const EstimateBody = z.object({ as_of: date, estimate_to_complete: cents, basis: z.string().trim().min(1).max(255) }).strict()

export async function addEstimate(conn: Conn, orgId: number, userId: number, initiativeId: number, b: z.infer<typeof EstimateBody>) {
  await conn.query(`INSERT INTO initiative_estimates (org_id, initiative_id, as_of, estimate_to_complete, basis, created_by) VALUES (?, ?, ?, ?, ?, ?)`, [
    orgId, initiativeId, b.as_of, toDb(amount(b.estimate_to_complete, 'estimate_to_complete'), 2), b.basis, userId,
  ])
}

// ── purchase orders ───────────────────────────────────────────────────────

export const PoBody = z
  .object({
    vendor_id: id,
    initiative_id: id.nullable().optional(),
    po_number: z.string().trim().min(1).max(60),
    po_date: date,
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    document_id: id.nullable().optional(),
    lines: z
      .array(
        z
          .object({
            description: z.string().trim().min(1).max(500).nullable().optional(),
            account_id: id,
            kind: z.enum(['capital', 'other']),
            quantity: z.number().nullable().optional(),
            unit: z.string().trim().min(1).max(20).nullable().optional(),
            amount: cents,
          })
          .strict(),
      )
      .min(1)
      .max(200),
  })
  .strict()

export interface BudgetFinding {
  check: 'po' | 'actual' | 'cumulative'
  action: 'stop' | 'warn' | 'ignore'
  initiative_id: number
  budget: string | null
  would_be: string
  over_by: string
  message: string
}

async function checkAction(conn: Conn, orgId: number, which: 'po' | 'actual' | 'cumulative'): Promise<'stop' | 'warn' | 'ignore'> {
  const [st] = await rowsOf(conn, `SELECT budget_check_po, budget_check_actual, budget_check_cumulative FROM org_settings WHERE org_id = ?`, [orgId])
  return String(st?.[`budget_check_${which}`] ?? 'warn') as 'stop' | 'warn' | 'ignore'
}

/**
 * A budget check: `adding` on top of what the initiative already has (for a
 * PO: committed + actual; for an actual: actual; cumulative: committed +
 * actual). Stop refuses; warn returns the finding; ignore says nothing.
 */
export async function budgetCheck(conn: Conn, orgId: number, initiativeId: number, which: 'po' | 'actual' | 'cumulative', adding: Money, day: string): Promise<BudgetFinding | null> {
  const action = await checkAction(conn, orgId, which)
  if (action === 'ignore') return null
  const b = await budgetOn(conn, orgId, initiativeId, day)
  const sum = await initiativeSums(conn, orgId, initiativeId)
  const base = which === 'actual' ? sum.actual : sum.actual.plus(sum.committed)
  const wouldBe = base.plus(adding)
  const limit = b ? money(b.total)! : zero()
  if (!wouldBe.greaterThan(limit)) return null
  const finding: BudgetFinding = {
    check: which,
    action,
    initiative_id: initiativeId,
    budget: b ? b.total : null,
    would_be: toDb(wouldBe, 2)!,
    over_by: toDb(wouldBe.minus(limit), 2)!,
    message: b
      ? `Over the budget approved before ${day} (revision ${b.revision}, ${b.total}) by ${toDb(wouldBe.minus(limit), 2)} at the ${which === 'po' ? 'purchase order' : which} check.`
      : `No budget was approved before ${day}: the ${which === 'po' ? 'purchase order' : which} check has nothing to hold it to.`,
  }
  if (action === 'stop') throw new BooksError(finding.message)
  return finding
}

export async function addPurchaseOrder(conn: Conn, orgId: number, userId: number, b: z.infer<typeof PoBody>) {
  const lines = b.lines.map((l, i) => {
    if ((l.quantity == null) !== (l.unit == null)) throw new BooksError(`Line ${i + 1}: a quantity comes with its unit.`)
    const a = amount(l.amount, `Line ${i + 1} amount`)
    if (!a.greaterThan(0)) throw new BooksError(`Line ${i + 1}: an amount above zero.`)
    return { ...l, money: a }
  })
  const total = lines.reduce((t, l) => t.plus(l.money), zero())
  const currency = b.currency ?? (await orgCurrency(conn, orgId))
  let findings: BudgetFinding[] = []
  if (b.initiative_id != null) {
    const [i] = await rowsOf(conn, `SELECT currency FROM initiatives WHERE initiative_id = ? AND org_id = ?`, [b.initiative_id, orgId])
    if (!i) throw new BooksError(`Initiative ${b.initiative_id} is not in these books.`)
    if (String(i.currency) !== currency) throw new BooksError(`The initiative is budgeted in ${i.currency}; this order is in ${currency}.`)
    findings = [await budgetCheck(conn, orgId, b.initiative_id, 'po', total, b.po_date)].filter((f): f is BudgetFinding => f !== null)
  }
  const [r] = await conn.query(
    `INSERT INTO purchase_orders (org_id, vendor_id, initiative_id, po_number, po_date, currency, document_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, b.vendor_id, b.initiative_id ?? null, b.po_number, b.po_date, currency, b.document_id ?? null, userId],
  )
  const poId = Number((r as any).insertId)
  for (const [i, l] of lines.entries()) {
    await conn.query(`INSERT INTO po_lines (org_id, po_id, line_no, description, account_id, kind, quantity, unit, amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
      orgId, poId, i + 1, l.description ?? null, l.account_id, l.kind, l.quantity ?? null, l.unit ?? null, toDb(l.money, 2),
    ])
  }
  return { po_id: poId, findings }
}

export const ClosePoBody = z.object({ closed_on: date, reason: z.string().trim().min(1).max(255) }).strict()

/** Close a purchase order (short, when not all is billed): what it did not spend is no longer committed. */
export async function closePurchaseOrder(conn: Conn, orgId: number, poId: number, b: z.infer<typeof ClosePoBody>): Promise<boolean> {
  const [po] = await rowsOf(conn, `SELECT status FROM purchase_orders WHERE po_id = ? AND org_id = ? FOR UPDATE`, [poId, orgId])
  if (!po) return false
  if (String(po.status) === 'closed') throw new BooksError('That purchase order is closed already.')
  await conn.query(`UPDATE purchase_orders SET status = 'closed', closed_on = ?, close_reason = ? WHERE po_id = ? AND org_id = ?`, [b.closed_on, b.reason, poId, orgId])
  return true
}

/** Purchase orders with each line's ordered, billed and open (committed) amounts, and over-PO findings. */
export async function listPurchaseOrders(conn: Conn, orgId: number, poId?: number) {
  const pos = await rowsOf(
    conn,
    `SELECT po_id, vendor_id, initiative_id, po_number, po_date::text AS po_date, currency, status, closed_on::text AS closed_on, close_reason FROM purchase_orders
      WHERE org_id = ? AND (?::integer IS NULL OR po_id = ?::integer) ORDER BY po_date DESC, po_id DESC LIMIT 500`,
    [orgId, poId ?? null, poId ?? null],
  )
  if (!pos.length) return []
  const lines = await rowsOf(
    conn,
    `SELECT pl.po_line_id, pl.po_id, pl.line_no, pl.description, pl.account_id, pl.kind, pl.quantity, pl.unit, pl.amount,
            (SELECT coalesce(SUM(CASE WHEN b.kind = 'bill' THEN bl.amount ELSE -bl.amount END), 0) FROM bill_lines bl JOIN bills b ON b.bill_id = bl.bill_id AND b.org_id = bl.org_id
              WHERE bl.org_id = pl.org_id AND bl.po_line_id = pl.po_line_id AND NOT b.is_void) AS billed
       FROM po_lines pl WHERE pl.org_id = ? AND pl.po_id = ANY(?::integer[]) ORDER BY pl.po_id, pl.line_no`,
    [orgId, pos.map((p) => Number(p.po_id))],
  )
  return pos.map((p) => {
    const closed = String(p.status) === 'closed'
    const mine = lines.filter((l) => Number(l.po_id) === Number(p.po_id)).map((l) => {
      const ordered = money(String(l.amount))!
      const billed = money(String(l.billed))!
      // What the line still had open: never below zero (a line billed over is its own finding, not a credit to the others).
      const unbilled = billed.greaterThan(ordered) ? zero() : ordered.minus(billed)
      const open = closed ? zero() : unbilled
      return {
        unbilled,
        po_line_id: Number(l.po_line_id),
        line_no: Number(l.line_no),
        description: s(l.description),
        account_id: Number(l.account_id),
        kind: String(l.kind),
        quantity: s(l.quantity),
        unit: s(l.unit),
        ordered: toDb(ordered, 2)!,
        billed: toDb(billed, 2)!,
        committed: toDb(open, 2)!,
        // Over the order: its own finding, on the order's basis, never added to a budget overrun.
        over_po_by: billed.greaterThan(ordered) ? toDb(billed.minus(ordered), 2) : null,
      }
    })
    const sum = (k: 'ordered' | 'billed' | 'committed') => toDb(mine.reduce((t, l) => t.plus(money(l[k])!), zero()), 2)!
    const released = toDb(mine.reduce((t, l) => t.plus(l.unbilled), zero()), 2)!
    return {
      po_id: Number(p.po_id),
      vendor_id: Number(p.vendor_id),
      initiative_id: n(p.initiative_id),
      po_number: String(p.po_number),
      po_date: String(p.po_date),
      currency: String(p.currency),
      status: String(p.status),
      closed_on: s(p.closed_on),
      close_reason: s(p.close_reason),
      ordered: sum('ordered'),
      billed: sum('billed'),
      committed: sum('committed'),
      // Closed short: what the order no longer commits, line by line.
      released: closed ? released : null,
      lines: mine.map(({ unbilled: _u, ...l }) => l),
    }
  })
}

// ── what an initiative has ────────────────────────────────────────────────

async function initiativeSums(conn: Conn, orgId: number, initiativeId: number) {
  const [a] = await rowsOf(
    conn,
    `SELECT coalesce(SUM(CASE WHEN a.account_type = 'asset' THEN l.debit - l.credit ELSE 0 END), 0) AS capital,
            coalesce(SUM(CASE WHEN a.account_type = 'expense' THEN l.debit - l.credit ELSE 0 END), 0) AS other,
            coalesce(SUM(CASE WHEN a.account_type = 'income' THEN l.credit - l.debit ELSE 0 END), 0) AS rebates_received
       FROM journal_lines l JOIN gl_accounts a ON a.account_id = l.account_id AND a.org_id = l.org_id
      WHERE l.org_id = ? AND l.initiative_id = ?`,
    [orgId, initiativeId],
  )
  const committed = (await listPurchaseOrders(conn, orgId)).filter((p) => p.initiative_id === initiativeId).reduce((t, p) => t.plus(money(p.committed)!), zero())
  const capital = money(String(a.capital))!
  const other = money(String(a.other))!
  return { capital, other, actual: capital.plus(other), rebates_received: money(String(a.rebates_received))!, committed }
}

/** One initiative: budget (as of a date), committed, actual, estimate, forecast at completion, variance, savings, payback. */
export async function initiativeSummary(conn: Conn, orgId: number, initiativeId: number, asOf?: string | null) {
  const [i] = await rowsOf(
    conn,
    `SELECT initiative_id, facility_id, initiative_name, kind, status, currency, source, itac_ref, arc_code, description FROM initiatives WHERE initiative_id = ? AND org_id = ?`,
    [initiativeId, orgId],
  )
  if (!i) return null
  const day = asOf ?? today()
  // The plan-vintage rule reads "approved strictly before": the day after the date asked about.
  const next = new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)
  const budget = await budgetOn(conn, orgId, initiativeId, next)
  const sum = await initiativeSums(conn, orgId, initiativeId)
  const [est] = await rowsOf(
    conn,
    `SELECT as_of::text AS as_of, estimate_to_complete, basis FROM initiative_estimates WHERE org_id = ? AND initiative_id = ? AND as_of <= ?::date ORDER BY as_of DESC LIMIT 1`,
    [orgId, initiativeId, day],
  )
  const etc = est ? money(String(est.estimate_to_complete))! : null
  const eac = etc === null ? null : sum.actual.plus(etc)
  const savings = await rowsOf(
    conn,
    `SELECT kind, resource, quantity, unit, amount_per_year, period_from::text AS period_from, period_to::text AS period_to, method FROM initiative_savings
      WHERE org_id = ? AND initiative_id = ? ORDER BY kind, saving_id`,
    [orgId, initiativeId],
  )
  const planned = savings.filter((x) => String(x.kind) === 'planned').reduce((t, x) => t.plus(money(String(x.amount_per_year))!), zero())
  const verified = savings.filter((x) => String(x.kind) === 'verified').reduce((t, x) => t.plus(money(String(x.amount_per_year))!), zero())
  // A candidate has no approved budget: its payback reads its latest revision, said so.
  const [latest] = await rowsOf(
    conn,
    `SELECT revision, capital, other, rebates, approved_on::text AS approved_on, source FROM initiative_budgets WHERE org_id = ? AND initiative_id = ? ORDER BY revision DESC LIMIT 1`,
    [orgId, initiativeId],
  )
  const proposed = latest
    ? {
        revision: Number(latest.revision),
        approved_on: s(latest.approved_on),
        capital: toDb(money(String(latest.capital)), 2)!,
        other: toDb(money(String(latest.other)), 2)!,
        total: toDb(money(String(latest.capital))!.plus(money(String(latest.other))!), 2)!,
        rebates: toDb(money(String(latest.rebates)), 2)!,
        source: String(latest.source),
      }
    : null
  const basis = budget ?? proposed
  const investment = basis ? money(basis.total)!.minus(money(basis.rebates)!) : null
  return {
    initiative_id: Number(i.initiative_id),
    initiative_name: String(i.initiative_name),
    facility_id: Number(i.facility_id),
    kind: String(i.kind),
    status: String(i.status),
    currency: String(i.currency),
    source: String(i.source),
    itac_ref: s(i.itac_ref),
    arc_code: i.arc_code === null ? null : String(i.arc_code),
    description: s(i.description),
    as_of: day,
    budget,
    latest_revision: proposed,
    committed: toDb(sum.committed, 2)!,
    actual: { capital: toDb(sum.capital, 2)!, other: toDb(sum.other, 2)!, total: toDb(sum.actual, 2)!, rebates_received: toDb(sum.rebates_received, 2)! },
    estimate_to_complete: est ? { as_of: String(est.as_of), amount: toDb(etc, 2)!, basis: String(est.basis) } : null,
    forecast_at_completion: eac === null ? null : toDb(eac, 2)!,
    // Budget less forecast: an overrun is negative, never floored at zero.
    variance: budget && eac !== null ? toDb(money(budget.total)!.minus(eac), 2)! : null,
    savings: {
      planned_per_year: toDb(planned, 2)!,
      verified_per_year: toDb(verified, 2)!,
      lines: savings.map((x) => ({ kind: String(x.kind), resource: String(x.resource), quantity: s(x.quantity), unit: s(x.unit), amount_per_year: toDb(money(String(x.amount_per_year)), 2)!, period_from: s(x.period_from), period_to: s(x.period_to), method: String(x.method) })),
    },
    payback_years: investment !== null && planned.greaterThan(0) ? toDb(investment.div(planned), 4)! : null,
    payback_basis: budget ? `budget revision ${budget.revision}, approved ${budget.approved_on}` : proposed ? `revision ${proposed.revision}, not approved` : null,
  }
}

export async function listInitiatives(conn: Conn, orgId: number, asOf?: string | null) {
  const ids = await rowsOf(conn, `SELECT initiative_id FROM initiatives WHERE org_id = ? ORDER BY initiative_id`, [orgId])
  // V2 sprint, T7: a cut that came from a suggestion keeps the kg the engine worked for it, or why it is not known.
  const from = new Map((await rowsOf(conn, `SELECT initiative_id, kg_per_year::text AS kg, question FROM agent_proposals WHERE org_id = ? AND initiative_id IS NOT NULL`, [orgId])).map((r) => [Number(r.initiative_id), { kg: r.kg ?? null, why: r.question ?? null }]))
  const out: any[] = []
  for (const r of ids) out.push({ ...(await initiativeSummary(conn, orgId, Number(r.initiative_id), asOf)), suggested: from.get(Number(r.initiative_id)) ?? null })
  return out
}

// ── ITAC recommendations as candidates ────────────────────────────────────

/** An ITAC recommendation as the record holds it (RECC: SUPERID, ARC, implemented, costs in cents, savings by resource). */
export const ItacRecommendation = z
  .object({
    superId: z.string().trim().min(1).max(20),
    arc: z.number(),
    implemented: z.boolean(),
    costCents: z.number().int().nullable(),
    capitalCents: z.number().int().nullable(),
    otherCents: z.number().int().nullable(),
    resources: z.array(z.object({ code: z.string().trim().min(1).max(10), conserved: z.number().nullable(), savedCents: z.number().int().nullable() }).passthrough()).max(10),
  })
  .passthrough()

/** ITAC resource codes to the units they are conserved in (ITAC's own definitions). */
const ITAC_UNITS: Readonly<Record<string, string>> = { EC: 'kWh', ED: 'kW-month', EF: 'dollars', E2: 'MMBtu' }

export const ItacLoadBody = z
  .object({
    assessment: z.string().trim().min(1).max(20),
    recommendations: z.array(ItacRecommendation).min(1).max(100),
    // The seven a plant did carry actuals: posted on this date to these accounts (capital, other), against this one.
    actuals: z.object({ posted_on: date, capital_account_id: id, other_account_id: id, paid_from_account_id: id, memo: z.string().trim().min(1).max(255) }).strict().nullable().optional(),
  })
  .strict()

/**
 * Load an assessment's recommendations as candidate initiatives: each with a
 * budget revision of its real capital and other split, and its planned
 * savings by resource. With `actuals`, an implemented recommendation's cost
 * is posted against it (capital to an asset account, other to an expense),
 * so it carries actuals; nothing is approved for the plant.
 */
export async function loadItac(conn: Conn, orgId: number, userId: number, b: z.infer<typeof ItacLoadBody>) {
  const out: Array<{ initiative_id: number; itac_ref: string; implemented: boolean; entry_id: number | null }> = []
  for (const r of b.recommendations) {
    const initiativeId = await addInitiative(conn, orgId, userId, {
      initiative_name: `ITAC ${r.superId} (ARC ${r.arc})`, kind: 'improvement', source: `DOE ITAC assessment ${b.assessment}, recommendation ${r.superId}`,
      itac_ref: r.superId, arc_code: r.arc,
    })
    const capital = money(r.capitalCents ?? 0)!.div(100)
    const other = money(r.otherCents ?? 0)!.div(100)
    if (r.costCents !== null && !capital.plus(other).equals(money(r.costCents)!.div(100))) {
      throw new BooksError(`${r.superId}: capital and other (${toDb(capital.plus(other), 2)}) do not add to its cost (${toDb(money(r.costCents)!.div(100), 2)}).`)
    }
    // A recommendation that states no cost at all (no total, no capital, no other) gets no budget revision: its cost is
    // not given, not zero (doc 14 R0, fault 5). Plan and the chooser read the missing revision as "no cost to weigh".
    if (r.costCents !== null || r.capitalCents !== null || r.otherCents !== null) {
      await addBudget(conn, orgId, userId, initiativeId, { capital: toDb(capital, 2)!, other: toDb(other, 2)!, source: `DOE ITAC ${r.superId}: implementation cost, capital and other` })
    }
    for (const res of r.resources) {
      if (res.savedCents === null) continue
      const unit = ITAC_UNITS[res.code] ?? null
      await addSaving(conn, orgId, userId, initiativeId, {
        kind: 'planned', resource: res.code, quantity: res.conserved != null && unit ? res.conserved : null, unit: res.conserved != null && unit ? unit : null,
        amount_per_year: toDb(money(res.savedCents)!.div(100), 2)!, method: `DOE ITAC ${r.superId}: assessors' estimate`,
      })
    }
    let entryId: number | null = null
    if (r.implemented && b.actuals) {
      await conn.query(`UPDATE initiatives SET status = 'completed' WHERE initiative_id = ? AND org_id = ?`, [initiativeId, orgId])
      const lines = [
        ...(capital.greaterThan(0) ? [{ accountId: b.actuals.capital_account_id, initiativeId, debit: toDb(capital, 2)!, memo: `${r.superId}: capital` }] : []),
        ...(other.greaterThan(0) ? [{ accountId: b.actuals.other_account_id, initiativeId, debit: toDb(other, 2)!, memo: `${r.superId}: other cost` }] : []),
      ]
      if (lines.length) {
        lines.push({ accountId: b.actuals.paid_from_account_id, credit: toDb(capital.plus(other), 2)!, memo: `${r.superId}: paid` } as any)
        entryId = await postEntry(conn, orgId, { postingDate: b.actuals.posted_on, memo: `${b.actuals.memo} (${r.superId})`.slice(0, 500), lines })
      }
    }
    out.push({ initiative_id: initiativeId, itac_ref: r.superId, implemented: r.implemented, entry_id: entryId })
  }
  return out
}
