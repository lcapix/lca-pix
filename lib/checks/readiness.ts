// The readiness check (V2 Phase 8; RIGOUR.md 4, the Enfos readiness method):
// run on an organisation's records, field by field, before a forecast model,
// a benchmark or a footprint uses them. Each field is read eight ways:
//
//   C1 source            which document and column it comes from, and how
//                        many records came from a document rather than typing
//   C2 type, unit        does the unit convert (kWh, MMBtu, a NAICS code, an
//                        eGRID subregion), is it the organisation's currency
//   C3 range             is it plausible (a service period of a sensible
//                        length, a price a factor of two inside the ITAC
//                        peers' middle half or the meter's own median)
//   C4 blanks            does zero mean zero or missing; estimated reads;
//                        placeholder dates
//   C5 reconciliation    does it tie to a figure known to be right (a bank
//                        statement's ledger balance; consecutive service
//                        periods with no gap)
//   C6 across customers  not assessed here: one organisation never reads
//                        another's records (it is our study across plants)
//   C7 leakage           was it known on the date it would be used for (a
//                        bill entered long after its posting date is not in
//                        a backtest dated before it was entered)
//   C8 unused signal     information in the records nothing reads yet
//
// Verdicts: usable (60% or more of its records usable), partial (some, under
// 60%), drifting (usable for some meters or facilities, empty for others),
// subset (absent for this plant), dead (present, none usable). A capability
// is ready when every field it needs is usable; one that is not gets a
// data-gap report, never a model: the check, what happened, why it matters,
// how to fix it (RIGOUR.md 6).

import { money, toDb, type Money } from '@/lib/exact-money'
import { type Conn } from '@/lib/ledger/books'
import { DEFINED_UNITS, EPA_FUELS_2025 } from '@/lib/carbon/factors'
import { gridVerdict } from '@/lib/carbon/grid-verdict'
import { PEERS, peerGroups } from './benchmarks'
import { periodFindings, periodLabel } from './verdict'
import { periodBills } from '@/lib/workspace/site-books'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}

export type Verdict = 'usable' | 'partial' | 'drifting' | 'subset' | 'dead'
export type FieldName =
  | 'bill.service_period'
  | 'bill.energy_quantity'
  | 'facility.naics_code'
  | 'facility.region_code'
  | 'income.by_facility'
  | 'payroll.hours'
  | 'receipt.kg_co2e'
  | 'bank.ledger_balance'
export type Capability = 'forecast_model' | 'benchmarks' | 'scope_2' | 'labour_allocation' | 'product_footprint' | 'cash'

export interface FieldReport {
  field: FieldName
  verdict: Verdict
  records: number
  present: number
  usable: number
  share: string | null
  /** Usable share by meter, facility or item, when the field has groups. */
  groups: Array<{ group: string; records: number; usable: number }>
  checks: Record<'C1' | 'C2' | 'C3' | 'C4' | 'C5' | 'C6' | 'C7' | 'C8', string>
}
export interface Gap {
  field: FieldName
  check: string
  what: string
  why: string
  fix: string
  waits: Capability[]
}

/** What each capability reads, and what else it needs. */
export const NEEDS: Readonly<Record<Capability, readonly FieldName[]>> = {
  forecast_model: ['bill.service_period', 'bill.energy_quantity'],
  benchmarks: ['bill.energy_quantity', 'facility.naics_code', 'income.by_facility'],
  scope_2: ['bill.energy_quantity', 'facility.region_code'],
  labour_allocation: ['payroll.hours'],
  product_footprint: ['receipt.kg_co2e'],
  cash: ['bank.ledger_balance'],
}
/**
 * R5: a company that keeps its books outside LCAPIX (Settings) has no payroll journal, stock receipts or bank here, so
 * the capabilities that read only those are not gaps: each says where its work is done instead. Before, CC0015's
 * Readiness said a product's footprint was "not yet" while Products showed both products' footprints.
 */
export const BOOKS_ONLY: Readonly<Partial<Record<Capability, string>>> = {
  labour_allocation: "On the Plant map: each place's labour rates by its hours. The payroll is kept outside LCAPIX.",
  product_footprint: "On Products: each product's footprint from its parts and steps. Stock receipts are kept outside LCAPIX.",
  cash: 'Kept outside LCAPIX, with the bank.',
}
/** A forecast model also needs this many months of bills (FORECASTING.md 4, set 2026-10-21). */
export const MODEL_MONTHS = 24

const day = 86400000
const t0 = (d: string) => Date.parse(`${d}T00:00:00Z`)
const share = (u: number, n: number) => (n ? toDb(money(u)!.div(n), 4)! : null)
const placeholder = (d: string | null) => d !== null && (d < '1990-01-01' || d > '2100-12-31')

/** The verdict from the counts and the groups (RIGOUR.md 4). */
export function verdictOf(records: number, present: number, usable: number, groups: Array<{ records: number; usable: number }>): Verdict {
  if (records === 0 || present === 0) return 'subset'
  if (usable === 0) return 'dead'
  const rich = groups.filter((g) => g.records > 0 && g.usable / g.records >= 0.6)
  const empty = groups.filter((g) => g.records > 0 && g.usable === 0)
  if (rich.length && empty.length) return 'drifting'
  return usable / records >= 0.6 ? 'usable' : 'partial'
}

function grouped<T>(items: T[], key: (x: T) => string, ok: (x: T) => boolean) {
  const by = new Map<string, { group: string; records: number; usable: number }>()
  for (const x of items) {
    const k = key(x)
    const g = by.get(k) ?? { group: k, records: 0, usable: 0 }
    g.records++
    if (ok(x)) g.usable++
    by.set(k, g)
  }
  // Numbers in order (meter 9 before meter 10), not as text.
  return [...by.values()].sort((a, b) => a.group.localeCompare(b.group, 'en', { numeric: true }))
}

const NOT_ACROSS = 'Not assessed here: one organisation never reads another\'s records; whether this holds across plants is our study, not this report.'

/** The price per kWh or MMBtu of an energy line, or null when its unit does not convert. */
function perUnit(kind: string, amount: Money, qty: Money, unit: string): { price: Money; per: 'kWh' | 'MMBtu' } | null {
  if (!qty.greaterThan(0)) return null
  const d = DEFINED_UNITS[unit]
  if (kind === 'electricity') return d?.to === 'kWh' ? { price: amount.div(qty.times(money(d.factor)!)), per: 'kWh' } : null
  if (kind === 'naturalGas') {
    const heat = EPA_FUELS_2025.find((f) => f.activity === 'naturalGas')!.heat_content[unit]
    const per = d?.to === 'MMBtu' ? money(d.factor)! : heat ? money(heat)! : null
    return per ? { price: amount.div(qty.times(per)), per: 'MMBtu' } : null
  }
  return null
}

export async function readiness(conn: Conn, orgId: number, q: { from: string; to: string }) {
  const fields: FieldReport[] = []
  const [settings] = await rowsOf(conn, `SELECT currency, books_kept_in FROM org_settings WHERE org_id = ?`, [orgId])
  const currency = String(settings?.currency ?? 'USD')
  const elsewhere = String(settings?.books_kept_in ?? 'lcapix') === 'elsewhere'

  // ── utility bills ──
  const bills = await rowsOf(
    conn,
    `SELECT b.bill_id, b.meter_id, m.service_kind, f.naics_code, b.service_start::text AS ss, b.service_end::text AS se, b.estimated_read, b.document_id, b.currency,
            coalesce(e.posting_date, b.bill_date)::text AS posted, b.created_at::date::text AS entered,
            (SELECT bl.amount FROM bill_lines bl WHERE bl.bill_id = b.bill_id AND bl.org_id = b.org_id AND bl.charge_type = 'energy' ORDER BY bl.line_no LIMIT 1) AS amount,
            (SELECT bl.quantity FROM bill_lines bl WHERE bl.bill_id = b.bill_id AND bl.org_id = b.org_id AND bl.charge_type = 'energy' ORDER BY bl.line_no LIMIT 1) AS quantity,
            (SELECT bl.unit FROM bill_lines bl WHERE bl.bill_id = b.bill_id AND bl.org_id = b.org_id AND bl.charge_type = 'energy' ORDER BY bl.line_no LIMIT 1) AS unit,
            (SELECT COUNT(*)::int FROM bill_lines bl WHERE bl.bill_id = b.bill_id AND bl.org_id = b.org_id AND bl.charge_type IN ('other', 'demand') AND bl.quantity IS NOT NULL) AS other_quantities
       FROM bills b JOIN meters m ON m.meter_id = b.meter_id AND m.org_id = b.org_id
       JOIN facilities f ON f.facility_id = m.facility_id AND f.org_id = m.org_id
       LEFT JOIN journal_entries e ON e.entry_id = b.entry_id AND e.org_id = b.org_id
      -- ACT-1, PER-2: every confirmed bill (journal entry or not) whose service period touches the period, as the check
      -- service reads them (periodBills), or, with no service period, dated in it.
      WHERE b.org_id = ? AND b.kind = 'bill' AND NOT b.is_void
        AND (CASE WHEN b.service_start IS NOT NULL AND b.service_end IS NOT NULL THEN b.service_start <= ?::date AND b.service_end >= ?::date
                ELSE b.bill_date BETWEEN ?::date AND ?::date END)
      ORDER BY b.meter_id, coalesce(b.service_start, b.bill_date), b.bill_id`,
    [orgId, q.to, q.from, q.from, q.to],
  )
  // CHK-1: the days the bills cover, overlaps and the same bill twice, from the one check service (as Site and the
  // ledger checks give them).
  const period = periodFindings(await periodBills(conn as any, orgId, q.from, q.to), q.from, q.to, periodLabel(q.from, q.to))
  const between = period.days.reduce((a, d) => a + d.gapRanges.filter((g) => g.after && g.before).length, 0)
  // Only what does not pass: the period's findings list the checks that pass too (G3-4).
  const overlaps = period.findings.filter((f) => f.check === 'overlap' && f.verdict !== 'passes').reduce((a, f) => a + (f.rows?.length ?? 0), 0)
  const twice = period.findings.filter((f) => f.check === 'duplicate' && f.verdict !== 'passes')
  const fromDoc = bills.filter((b) => b.document_id !== null).length
  const late = bills.filter((b) => t0(String(b.entered)) - t0(String(b.posted)) > 45 * day).length

  {
    const present = bills.filter((b) => b.ss !== null && b.se !== null)
    const ok = (b: any) => b.ss !== null && b.se !== null && !placeholder(b.ss) && !placeholder(b.se) && (t0(b.se) - t0(b.ss)) / day + 1 >= 1 && (t0(b.se) - t0(b.ss)) / day + 1 <= 400
    const groups = grouped(bills, (b) => `meter ${b.meter_id}`, ok)
    const usable = bills.filter(ok).length
    fields.push({
      field: 'bill.service_period',
      verdict: verdictOf(bills.length, present.length, usable, groups),
      records: bills.length,
      present: present.length,
      usable,
      share: share(usable, bills.length),
      groups,
      checks: {
        C1: `The utility bill's service period (its "from" and "to" dates; Green Button UsageSummary billingPeriod): ${fromDoc} of ${bills.length} bills read from a document, the rest typed.`,
        C2: 'Dates.',
        C3: `${bills.filter((b) => b.ss !== null && b.se !== null && !ok(b)).length} with a period under a day or over 400 days, or a date before 1990 or after 2100.`,
        C4: `${bills.length - present.length} without a period (posted by date only); ${bills.filter((b) => b.estimated_read === true || Number(b.estimated_read) === 1).length} on an estimated read.`,
        C5: `${between} gap${between === 1 ? '' : 's'} between consecutive periods on a meter (the missing-month check); ${overlaps} pair${overlaps === 1 ? '' : 's'} of periods overlapping; ${twice.reduce((a, f) => a + (f.rows?.length ?? 0), 0)} bill${twice.length === 1 ? '' : 's'} in the books twice.`,
        C6: NOT_ACROSS,
        C7: `${late} of ${bills.length} bills entered more than 45 days after their posting date: a backtest dates them by entry, not posting.`,
        C8: 'None found.',
      },
    })
  }

  // The energy quantity: does it convert, is its price plausible.
  {
    const energy = bills.filter((b) => ['electricity', 'naturalGas'].includes(String(b.service_kind)))
    const priced = energy.map((b) => ({ b, p: b.amount !== null && b.quantity !== null && b.unit !== null ? perUnit(String(b.service_kind), money(String(b.amount))!, money(String(b.quantity))!, String(b.unit)) : null }))
    const meterMedian = new Map<number, Money>()
    for (const m of new Set(priced.map((x) => Number(x.b.meter_id)))) {
      const ps = priced.filter((x) => Number(x.b.meter_id) === m && x.p).map((x) => x.p!.price).sort((a, b) => a.comparedTo(b))
      if (ps.length >= 3) meterMedian.set(m, ps.length % 2 ? ps[ps.length >> 1] : ps[(ps.length >> 1) - 1].plus(ps[ps.length >> 1]).div(2))
    }
    const plausible = (x: (typeof priced)[number]) => {
      if (!x.p) return false
      const metric = x.p.per === 'kWh' ? 'electricity_cost_per_kwh' : 'gas_cost_per_mmbtu'
      const s = peerGroups(x.b.naics_code === null ? null : String(x.b.naics_code)).find((g) => (g.stats[metric]?.n ?? 0) >= 5)?.stats[metric]
      if (s?.p25 !== undefined && s.p75 !== undefined) {
        return !x.p.price.greaterThan(money(s.p75)!.times(2)) && !x.p.price.lessThan(money(s.p25)!.div(2))
      }
      const med = meterMedian.get(Number(x.b.meter_id))
      return med ? !x.p.price.greaterThan(med.times(2)) && !x.p.price.lessThan(med.div(2)) : true
    }
    const present = priced.filter((x) => x.b.quantity !== null)
    const usable = priced.filter(plausible).length
    const groups = grouped(priced, (x) => `meter ${x.b.meter_id}`, plausible)
    const zeroQty = priced.filter((x) => x.b.quantity !== null && !money(String(x.b.quantity))!.greaterThan(0) && x.b.amount !== null && money(String(x.b.amount))!.greaterThan(0)).length
    const unconverted = present.filter((x) => !x.p && money(String(x.b.quantity))!.greaterThan(0)).length
    const foreign = energy.filter((b) => String(b.currency) !== currency).length
    const otherQty = energy.reduce((t, b) => t + Number(b.other_quantities ?? 0), 0)
    fields.push({
      field: 'bill.energy_quantity',
      verdict: verdictOf(energy.length, present.length, usable, groups),
      records: energy.length,
      present: present.length,
      usable,
      share: share(usable, energy.length),
      groups,
      checks: {
        C1: "An electricity or gas bill's energy line: its quantity and unit (kWh, therm, ccf) and its amount.",
        C2: `${unconverted} with a unit that does not convert to kWh or MMBtu; ${foreign} in a currency other than ${currency}.`,
        C3: `${priced.filter((x) => x.p && !plausible(x)).length} priced more than a factor of two beyond the ITAC peers' middle half (or the meter's own median).`,
        C4: `${energy.length - present.length} with no quantity; ${zeroQty} with a quantity of zero and an amount above zero (zero meaning missing).`,
        C5: 'None known: a bill ties to its payment, not to a meter reading the books hold.',
        C6: NOT_ACROSS,
        C7: `${late} entered more than 45 days after posting (as for the service period).`,
        C8: otherQty ? `${otherQty} demand or other line${otherQty === 1 ? '' : 's'} with a quantity (kW, a time-of-use band): read by the forecast's demand rows, not yet by carbon or benchmarks.` : 'None found.',
      },
    })
  }

  // ── facilities ──
  const facilities = await rowsOf(conn, `SELECT facility_id, facility_name, naics_code, region_code FROM facilities WHERE org_id = ? AND is_active ORDER BY facility_id`, [orgId])
  {
    const present = facilities.filter((f) => f.naics_code !== null)
    const ok = (f: any) => f.naics_code !== null && (PEERS.groups[`naics6:${f.naics_code}`] !== undefined || PEERS.groups[`naics4:${String(f.naics_code).slice(0, 4)}`] !== undefined)
    const usable = facilities.filter(ok).length
    fields.push({
      field: 'facility.naics_code',
      verdict: verdictOf(facilities.length, present.length, usable, []),
      records: facilities.length,
      present: present.length,
      usable,
      share: share(usable, facilities.length),
      groups: grouped(facilities, (f) => String(f.facility_name), ok),
      checks: {
        C1: 'The facility\'s six-digit NAICS code, as the plant gives it (its tax return or Census registration).',
        C2: 'A six-digit code (checked when entered).',
        C3: `${present.length - usable} whose code has no ITAC peer group at six or four digits (benchmarks fall back to all plants).`,
        C4: `${facilities.length - present.length} with no code.`,
        C5: 'None known.',
        C6: NOT_ACROSS,
        C7: 'Not dated: a code holds for the facility, not a period.',
        C8: 'None found.',
      },
    })
  }
  {
    // One verdict with Site and Reports (SITE-5): a subregion is usable; the US average is counted but partial, warned.
    const present = facilities.filter((f) => f.region_code !== null)
    const ok = (f: any) => gridVerdict(f.region_code).status === 'subregion'
    const usable = facilities.filter(ok).length
    const national = facilities.filter((f) => gridVerdict(f.region_code).status === 'national').length
    const counted = facilities.filter((f) => gridVerdict(f.region_code).counted).length
    const v = verdictOf(facilities.length, present.length, counted, [])
    fields.push({
      field: 'facility.region_code',
      verdict: national && v === 'usable' ? 'partial' : national && v === 'dead' ? 'partial' : v,
      records: facilities.length,
      present: present.length,
      usable,
      share: share(usable, facilities.length),
      groups: grouped(facilities, (f) => String(f.facility_name), ok),
      checks: {
        C1: "The facility's eGRID subregion (EPA's Power Profiler, by ZIP code).",
        C2: `${present.length - usable} not an eGRID2023 subregion code${national ? ` (${national} at the US national average: counted, with a warning on Site and Reports)` : ''}.`,
        C3: 'A code, no range.',
        C4: `${facilities.length - present.length} with none: their electricity is not counted in scope 2 until it is set.`,
        C5: 'None known.',
        C6: NOT_ACROSS,
        C7: 'Not dated.',
        C8: 'None found.',
      },
    })
  }

  // Revenue by facility, month by month (benchmarks set energy against sales).
  {
    const months: string[] = []
    for (let m = q.from.slice(0, 7); m <= q.to.slice(0, 7); ) {
      months.push(m)
      const [y, mo] = m.split('-').map(Number)
      m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`
    }
    const income = await rowsOf(
      conn,
      `SELECT l.facility_id, to_char(e.posting_date, 'YYYY-MM') AS month FROM journal_lines l JOIN journal_entries e ON e.entry_id = l.entry_id AND e.org_id = l.org_id
         JOIN gl_accounts a ON a.account_id = l.account_id AND a.org_id = l.org_id
        WHERE l.org_id = ? AND a.account_type = 'income' AND NOT e.is_opening AND e.posting_date BETWEEN ?::date AND ?::date GROUP BY l.facility_id, 2`,
      [orgId, q.from, q.to],
    )
    const cells = facilities.flatMap((f) => months.map((m) => ({ f, m, ok: income.some((r) => Number(r.facility_id) === Number(f.facility_id) && String(r.month) === m) })))
    const usable = cells.filter((c) => c.ok).length
    fields.push({
      field: 'income.by_facility',
      verdict: verdictOf(cells.length, usable, usable, grouped(cells, (c) => String(c.f.facility_name), (c) => c.ok)),
      records: cells.length,
      present: usable,
      usable,
      share: share(usable, cells.length),
      groups: grouped(cells, (c) => String(c.f.facility_name), (c) => c.ok),
      checks: {
        C1: 'Income lines on the ledger, by the facility of their cost centre (customer invoices, or entries).',
        C2: `In ${currency}.`,
        C3: 'Not range-checked.',
        C4: `${cells.length - usable} facility-month${cells.length - usable === 1 ? '' : 's'} with no income: a month without sales, or invoices kept elsewhere.`,
        C5: 'Ties to the trial balance by construction.',
        C6: NOT_ACROSS,
        C7: 'Posted on its invoice date.',
        C8: 'None found.',
      },
    })
  }

  // ── payroll hours ──
  {
    const runs = await rowsOf(conn, `SELECT payroll_run_id, hours, hours_complete, pay_date::text AS pay_date FROM payroll_runs WHERE org_id = ? AND pay_date BETWEEN ?::date AND ?::date`, [orgId, q.from, q.to])
    const ok = (r: any) => r.hours_complete === true || Number(r.hours_complete) === 1
    const present = runs.filter((r) => r.hours !== null)
    const usable = runs.filter(ok).length
    fields.push({
      field: 'payroll.hours',
      verdict: verdictOf(runs.length, present.length, usable, []),
      records: runs.length,
      present: present.length,
      usable,
      share: share(usable, runs.length),
      groups: [],
      checks: {
        C1: "The payroll journal's hours column, line by line (the provider's export).", // D18
        C2: 'Hours.',
        C3: 'Not range-checked.',
        C4: `${runs.length - usable} journal${runs.length - usable === 1 ? '' : 's'} with a production labour line and no hours on it.`,
        C5: 'None known: hours tie to timesheets the books do not hold.',
        C6: NOT_ACROSS,
        C7: 'Posted on its pay date.',
        C8: 'None found.',
      },
    })
  }

  // ── carbon on receipts ──
  {
    const receipts = await rowsOf(
      conn,
      `SELECT m.move_id, m.item_id, i.item_name, m.kg_co2e, m.uncounted_quantity, m.carbon_source FROM stock_moves m JOIN stock_items i ON i.item_id = m.item_id AND i.org_id = m.org_id
        WHERE m.org_id = ? AND m.kind = 'receipt' AND i.owner = 'plant' AND m.move_date BETWEEN ?::date AND ?::date`,
      [orgId, q.from, q.to],
    )
    const ok = (r: any) => r.kg_co2e !== null && money(String(r.uncounted_quantity))!.isZero()
    const usable = receipts.filter(ok).length
    const groups = grouped(receipts, (r) => String(r.item_name), ok)
    fields.push({
      field: 'receipt.kg_co2e',
      verdict: verdictOf(receipts.length, receipts.filter((r) => r.kg_co2e !== null).length, usable, groups),
      records: receipts.length,
      present: receipts.filter((r) => r.kg_co2e !== null).length,
      usable,
      share: share(usable, receipts.length),
      groups,
      checks: {
        C1: "A receipt's kg CO2e: the lot's own figure (a supplier's EPD) or the item's factor, with its source.",
        C2: 'kg CO2e.',
        C3: 'Not range-checked.',
        C4: `${receipts.length - usable} receipt${receipts.length - usable === 1 ? '' : 's'} with no carbon figure (uncounted, never zero).`,
        C5: 'None known.',
        C6: NOT_ACROSS,
        C7: 'Dated by the receipt.',
        C8: 'None found.',
      },
    })
  }

  // ── cash: the bank's own ledger balance against the books ──
  {
    const statements = await rowsOf(
      conn,
      `SELECT s.statement_id, s.ledger_balance, s.balance_as_of::text AS as_of, s.bank_account_id, a.gl_account_id,
              (SELECT coalesce(SUM(l.debit) - SUM(l.credit), 0) FROM journal_lines l JOIN journal_entries e ON e.entry_id = l.entry_id AND e.org_id = l.org_id
                WHERE l.org_id = s.org_id AND l.account_id = a.gl_account_id AND e.posting_date <= s.balance_as_of) AS book
         FROM bank_statements s JOIN bank_accounts a ON a.bank_account_id = s.bank_account_id AND a.org_id = s.org_id
        WHERE s.org_id = ? AND (s.balance_as_of IS NULL OR s.balance_as_of BETWEEN ?::date AND ?::date)`,
      [orgId, q.from, q.to],
    )
    const ok = (s: any) => s.ledger_balance !== null && s.as_of !== null && money(String(s.ledger_balance))!.equals(money(String(s.book))!)
    const present = statements.filter((s) => s.ledger_balance !== null && s.as_of !== null)
    const usable = statements.filter(ok).length
    fields.push({
      field: 'bank.ledger_balance',
      verdict: verdictOf(statements.length, present.length, usable, grouped(statements, (s) => `bank account ${s.bank_account_id}`, ok)),
      records: statements.length,
      present: present.length,
      usable,
      share: share(usable, statements.length),
      groups: grouped(statements, (s) => `bank account ${s.bank_account_id}`, ok),
      checks: {
        C1: "The statement's ledger balance and its date (OFX LEDGERBAL), as the bank sends it.",
        C2: 'Money, in the account\'s currency.',
        C3: 'Not range-checked.',
        C4: `${statements.length - present.length} statement${statements.length - present.length === 1 ? '' : 's'} with no ledger balance.`,
        C5: `${present.length - usable} where the books' balance of the bank account at that date differs from the bank's.`,
        C6: NOT_ACROSS,
        C7: 'Dated by the bank.',
        C8: 'None found.',
      },
    })
  }

  // ── capabilities ──
  const by = new Map(fields.map((f) => [f.field, f]))
  const monthsOfBills = new Set(bills.filter((b) => b.se !== null).map((b) => String(b.se).slice(0, 7))).size
  // The same bill twice fails the check service (CHK-1): what reads the bills' energy waits until one is voided.
  const doubled = (c: Capability) => twice.length > 0 && (NEEDS[c] as readonly string[]).includes('bill.energy_quantity')
  const capabilities = (Object.keys(NEEDS) as Capability[]).map((c) => {
    const failing = NEEDS[c].filter((f) => by.get(f)!.verdict !== 'usable')
    const short = c === 'forecast_model' && monthsOfBills < MODEL_MONTHS
    const kept = elsewhere ? BOOKS_ONLY[c] ?? null : null
    if (kept) return { capability: c, ready: false, waits_on: [] as string[], kept }
    return {
      capability: c,
      ready: failing.length === 0 && !short && !doubled(c),
      waits_on: [...failing, ...(short ? [`${MODEL_MONTHS} months of bills (${monthsOfBills} here)`] : []), ...(doubled(c) ? ['a bill in the books twice'] : [])],
      kept: null as string | null,
    }
  })
  const gaps: Gap[] = []
  for (const f of fields) {
    if (f.verdict === 'usable') continue
    const waits = capabilities.filter((c) => !c.kept && (NEEDS[c.capability] as readonly string[]).includes(f.field)).map((c) => c.capability)
    // A field only a capability done elsewhere reads holds nothing back here (R5).
    if (elsewhere && !waits.length) continue
    gaps.push({ field: f.field, check: `readiness: ${f.verdict}`, ...GAP_WORDS[f.field](f), waits })
  }
  if (monthsOfBills < MODEL_MONTHS) {
    gaps.push({
      field: 'bill.service_period',
      check: 'readiness: history',
      what: `${monthsOfBills} month${monthsOfBills === 1 ? '' : 's'} of utility bills between ${q.from} and ${q.to}.`,
      why: `A forecast model is fitted and tested on ${MODEL_MONTHS} months or more of the plant's own history (FORECASTING.md 4); with less, LCAPIX shows the projection, labelled as one.`,
      fix: `Bring in the earlier bills (a utility's Green Button download or the paper bills), back to ${MODEL_MONTHS} months.`,
      waits: ['forecast_model'],
    })
  }
  for (const f of twice) gaps.push({ field: 'bill.energy_quantity', check: 'checks: duplicate', what: f.said, why: "The same bill twice doubles its energy, cost and carbon; the site's figures are held back until one is voided.", fix: 'Void one of each pair (Books, Bills).', waits: (Object.keys(NEEDS) as Capability[]).filter(doubled) })
  for (const f of period.findings.filter((x) => x.check === 'overlap' && x.verdict !== 'passes')) gaps.push({ field: 'bill.service_period', check: 'checks: overlap', what: f.said, why: 'Days two bills both cover are counted twice, their cost and carbon too.', fix: 'Check the service periods against the bills; correct the one typed wrong.', waits: [] })
  return { period: { from: q.from, to: q.to }, ready: capabilities.every((c) => c.ready || !!c.kept), fields, capabilities, gaps, checks: period.findings }
}

const pct = (f: FieldReport) => (f.share === null ? 'none' : `${toDb(money(f.share)!.times(100), 0)}%`)
const GAP_WORDS: Record<FieldName, (f: FieldReport) => { what: string; why: string; fix: string }> = {
  'bill.service_period': (f) => ({
    what: `${f.usable} of ${f.records} utility bills (${pct(f)}) carry a usable service period.`,
    why: 'Costs and carbon are spread over the days a bill covers; without them a month is guessed from the posting date.',
    fix: "Enter each bill's from and to dates as the bill prints them (or read them from the utility's Green Button file).",
  }),
  'bill.energy_quantity': (f) => ({
    what: `${f.usable} of ${f.records} energy bills (${pct(f)}) carry a quantity in a unit that converts and a plausible price.`,
    why: "Carbon is quantity times a factor, and a benchmark is price per kWh or MMBtu: a bill without a usable quantity has neither.",
    fix: "Enter the kWh, therms or ccf from the bill's usage line, in the unit it prints; check a price flagged far from the peers against the paper bill.",
  }),
  'facility.naics_code': (f) => ({
    what: f.records ? `${f.usable} of ${f.records} facilities have a NAICS code with industry peers in the DOE plant assessments.` : 'No facility is set up.',
    why: 'Peers are plants of the same industry; without a code a facility is set beside all 6,227 plants, which says little.',
    fix: "Set each facility's six-digit NAICS code (the plant's tax return names its principal business activity code).",
  }),
  'facility.region_code': (f) => ({
    what: f.records ? `${f.usable} of ${f.records} facilities name their eGRID subregion.` : 'No facility is set up.',
    why: "Scope 2 electricity carbon depends on the grid that serves the plant; without the subregion its electricity is listed as uncounted, never guessed.",
    fix: "Look up the plant's ZIP code in EPA's Power Profiler and set the subregion it gives.",
  }),
  'income.by_facility': (f) => ({
    what: `${f.usable} of ${f.records} facility-months (${pct(f)}) have sales on the books.`,
    why: 'Energy per sales needs the sales of the same months.',
    fix: 'Enter customer invoices in the books, or post the month\'s sales from the old system as an entry.',
  }),
  'payroll.hours': (f) => ({
    what: f.records ? `${f.usable} of ${f.records} payroll journals (${pct(f)}) carry hours on every production labour line.` : 'No payroll journal in the period.',
    why: 'Labour is allocated and charged to jobs by hours; a journal without them leaves the labour rate unknown.',
    fix: "Map the hours column when bringing in the provider's journal (most providers export hours by earning line).",
  }),
  'receipt.kg_co2e': (f) => ({
    what: f.records ? `${f.usable} of ${f.records} stock receipts (${pct(f)}) carry a carbon figure.` : 'No stock receipts in the period.',
    why: "A product's footprint carries the carbon of what went into it; a receipt without a figure is left out of it, and the footprint says so.",
    fix: "Give each item a factor with its source (a supplier's EPD), or each lot its own figure on receipt.",
  }),
  'bank.ledger_balance': (f) => ({
    what: f.records ? `${f.usable} of ${f.records} bank statements tie to the books at their balance date.` : 'No bank statement in the period.',
    why: "The bank's balance is the one figure known to be right: books that do not reach it are missing a payment or a deposit.",
    fix: "Import the bank's statements (OFX), match their lines, and enter what is missing until the balance ties.",
  }),
}

/** One capability's verdict and its gaps (for a route that uses it: the forecast, the benchmarks). */
export async function readinessFor(conn: Conn, orgId: number, capability: Capability, q: { from: string; to: string }) {
  const r = await readiness(conn, orgId, q)
  const c = r.capabilities.find((x) => x.capability === capability)!
  return { capability, ready: c.ready, waits_on: c.waits_on, gaps: r.gaps.filter((g) => g.waits.includes(capability)) }
}
