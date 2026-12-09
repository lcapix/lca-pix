// Ledger checks (V2 Phase 7; DISCOVERY.md 6: what an EPD checker does for a
// study, these do for the books). Each finding reads as RIGOUR.md 6 asks:
// the check, what happened, why it matters, how to fix it.
//
//   missing month      a meter whose bills skip a stretch of days between
//                      service periods, or, without service dates, a month
//                      gone from a run of monthly bills (three or more). One
//                      bill a year, with no dates, is not a run: nothing to say
//   far from peers     a bill's price per kWh or per MMBtu more than twice the
//                      75th percentile of its ITAC peers or under half the
//                      25th (a factor of two beyond their middle half), or
//                      that far from the meter's own median over three or
//                      more other bills: a slipped decimal, a wrong unit
//   mass in, mass out  a customer's parts still on the books when their job
//                      has closed; stock that went below zero
//
// A plant's clean records raise nothing; a planted anomaly is found (the
// tests plant them in copies of real records).

import { money, toDb, type Money } from '@/lib/exact-money'
import { type Conn } from '@/lib/ledger/books'
import { DEFINED_UNITS, EPA_FUELS_2025 } from '@/lib/carbon/factors'
import { peerGroups } from './benchmarks'
import { periodFindings, periodLabel } from './verdict'
import { periodBills } from '@/lib/workspace/site-books'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}

export interface Finding {
  check: 'missing_month' | 'overlapping_periods' | 'duplicate_bill' | 'far_from_peers' | 'far_from_own_bills' | 'customer_parts_on_closed_job' | 'stock_below_zero'
  what: string
  why: string
  fix: string
  refs: Record<string, unknown>
}

const day = 86400000
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)
const t0 = (d: string) => Date.parse(`${d}T00:00:00Z`)
const ym = (d: string) => d.slice(0, 7)
const nextMonth = (m: string) => {
  const [y, mo] = m.split('-').map(Number)
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`
}

/** Price per kWh (electricity) or per MMBtu (gas) for a bill's energy line, or null when the unit has no published link. */
function unitPrice(kind: string, amount: Money, qty: Money, unit: string): { price: Money; per: 'kWh' | 'MMBtu' } | null {
  if (!qty.greaterThan(0)) return null
  const d = DEFINED_UNITS[unit]
  if (kind === 'electricity' && d?.to === 'kWh') return { price: amount.div(qty.times(money(d.factor)!)), per: 'kWh' }
  if (kind === 'naturalGas') {
    const heat = EPA_FUELS_2025.find((f) => f.activity === 'naturalGas')!.heat_content[unit]
    const per = d?.to === 'MMBtu' ? money(d.factor)! : heat ? money(heat)! : null
    if (per) return { price: amount.div(qty.times(per)), per: 'MMBtu' }
  }
  return null
}

const median = (xs: Money[]) => {
  const s = [...xs].sort((a, b) => a.comparedTo(b))
  const m = s.length >> 1
  return s.length % 2 ? s[m] : s[m - 1].plus(s[m]).div(2)
}

export async function ledgerChecks(conn: Conn, orgId: number, q: { from: string; to: string }): Promise<{ period: { from: string; to: string }; findings: Finding[]; checked: Record<string, number>; passed: string[] }> {
  const findings: Finding[] = []
  const bills = await rowsOf(
    conn,
    `SELECT b.bill_id, b.bill_number, b.meter_id, b.service_start::text AS ss, b.service_end::text AS se, coalesce(e.posting_date, b.bill_date)::text AS posted, m.service_kind, f.naics_code,
            (SELECT bl.amount FROM bill_lines bl WHERE bl.bill_id = b.bill_id AND bl.org_id = b.org_id AND bl.charge_type = 'energy' AND bl.quantity IS NOT NULL ORDER BY bl.line_no LIMIT 1) AS amount,
            (SELECT bl.quantity FROM bill_lines bl WHERE bl.bill_id = b.bill_id AND bl.org_id = b.org_id AND bl.charge_type = 'energy' AND bl.quantity IS NOT NULL ORDER BY bl.line_no LIMIT 1) AS quantity,
            (SELECT bl.unit FROM bill_lines bl WHERE bl.bill_id = b.bill_id AND bl.org_id = b.org_id AND bl.charge_type = 'energy' AND bl.quantity IS NOT NULL ORDER BY bl.line_no LIMIT 1) AS unit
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

  // CHK-1: the days the bills' service periods cover, periods that overlap and the same bill twice, from the one check
  // service (the count Site and Readiness give). A gap between two bills is a missing month; the period's own edges are
  // the Site screen's (a meter that starts billing mid-year is not missing its earlier months here).
  const period = periodFindings(await periodBills(conn as any, orgId, q.from, q.to), q.from, q.to, periodLabel(q.from, q.to))
  for (const d of period.days) {
    for (const g of d.gapRanges.filter((x) => x.after && x.before)) {
      findings.push({
        check: 'missing_month',
        what: `Meter ${d.meter}: no bill covers ${g.from} to ${g.to}, between bill ${g.after!.number} and bill ${g.before!.number}.`,
        why: 'A missing bill leaves its cost and carbon out of the month, and the forecast learns from the hole.',
        fix: 'Enter the bill for those days (or a credit memo if the utility skipped them), with its service period.',
        refs: { meter_id: d.meter, from: g.from, to: g.to, before: g.after!.id, after: g.before!.id },
      })
    }
  }
  for (const f of period.findings.filter((x) => (x.check === 'overlap' || x.check === 'duplicate') && x.verdict !== 'passes')) {
    findings.push({
      check: f.check === 'overlap' ? 'overlapping_periods' : 'duplicate_bill',
      what: f.said,
      why: f.check === 'overlap' ? 'Days two bills both cover are counted twice: their cost and carbon too.' : "The same bill twice doubles its energy, cost and carbon; the site's figures are held back until one is voided.",
      fix: f.check === 'overlap' ? 'Check the service periods against the bills; correct the one typed wrong, or void a bill entered twice.' : 'Void one of each pair.',
      refs: { rows: f.rows ?? [] },
    })
  }
  for (const meterId of [...new Set(bills.map((b) => Number(b.meter_id)))]) {
    const mine = bills.filter((b) => Number(b.meter_id) === meterId)
    const undated = mine.filter((b) => b.ss === null || b.se === null).map((b) => ym(String(b.posted)))
    if (undated.length >= 3) {
      const months = [...new Set(undated)].sort()
      for (let i = 1; i < months.length; i++) {
        let m = nextMonth(months[i - 1])
        while (m < months[i]) {
          findings.push({
            check: 'missing_month',
            what: `Meter ${meterId}: billed monthly, but nothing posted in ${m}.`,
            why: 'A missing bill leaves its cost and carbon out of the month, and the forecast learns from the hole.',
            fix: 'Enter the bill for that month, with its service period.',
            refs: { meter_id: meterId, month: m },
          })
          m = nextMonth(m)
        }
      }
    }
  }

  // Prices far from peers, and from the meter's own bills.
  let priced = 0
  for (const b of bills) {
    if (b.amount === null || b.quantity === null) continue
    const p = unitPrice(String(b.service_kind), money(String(b.amount))!, money(String(b.quantity))!, String(b.unit))
    if (!p) continue
    priced++
    const metric = p.per === 'kWh' ? 'electricity_cost_per_kwh' : 'gas_cost_per_mmbtu'
    const group = peerGroups(b.naics_code === null ? null : String(b.naics_code)).find((g) => (g.stats[metric]?.n ?? 0) >= 5)
    const s = group?.stats[metric]
    if (s && s.p25 !== undefined && s.p75 !== undefined) {
      const high = money(s.p75)!.times(2)
      const low = money(s.p25)!.div(2)
      if (p.price.greaterThan(high) || p.price.lessThan(low)) {
        findings.push({
          check: 'far_from_peers',
          what: `Bill ${b.bill_number}: $${toDb(p.price, 4)} per ${p.per}, against $${s.p25} to $${s.p75} for the middle half of ${Number(group!.plants).toLocaleString('en-US')} ITAC plants (${group!.group}).`,
          why: `More than a factor of two beyond the peers' middle half: often a slipped decimal or a wrong unit on the bill's quantity.`,
          fix: `Check the bill's quantity and unit against the paper bill; if they are right, say why this ${p.per} costs what it does.`,
          refs: { bill_id: Number(b.bill_id), price: toDb(p.price, 6), per: p.per, group: group!.group },
        })
      }
    }
    const others = bills.filter((o) => Number(o.meter_id) === Number(b.meter_id) && Number(o.bill_id) !== Number(b.bill_id) && o.amount !== null && o.quantity !== null)
    const prices = others.map((o) => unitPrice(String(o.service_kind), money(String(o.amount))!, money(String(o.quantity))!, String(o.unit))).filter((x): x is { price: Money; per: 'kWh' | 'MMBtu' } => x !== null).map((x) => x.price)
    if (prices.length >= 3) {
      const med = median(prices)
      if (p.price.greaterThan(med.times(2)) || p.price.lessThan(med.div(2))) {
        findings.push({
          check: 'far_from_own_bills',
          what: `Bill ${b.bill_number}: $${toDb(p.price, 4)} per ${p.per}, against a median of $${toDb(med, 4)} on this meter's other ${prices.length} bills.`,
          why: 'More than twice, or under half, what the meter usually costs: often a slipped decimal or a wrong unit.',
          fix: "Check the bill's quantity and unit against the paper bill.",
          refs: { bill_id: Number(b.bill_id), price: toDb(p.price, 6), median: toDb(med, 6) },
        })
      }
    }
  }

  // A customer's parts on a closed job.
  const parts = await rowsOf(
    conn,
    `SELECT j.job_id, j.job_number, j.closed_on::text AS closed_on, i.item_id, i.item_name, i.stock_unit, SUM(m.quantity) AS on_hand
       FROM stock_moves m JOIN jobs j ON j.job_id = m.job_id AND j.org_id = m.org_id JOIN stock_items i ON i.item_id = m.item_id AND i.org_id = m.org_id
      WHERE m.org_id = ? AND i.owner = 'customer' AND j.status = 'closed' AND j.closed_on BETWEEN ?::date AND ?::date
      GROUP BY j.job_id, j.job_number, j.closed_on, i.item_id, i.item_name, i.stock_unit HAVING SUM(m.quantity) <> 0`,
    [orgId, q.from, q.to],
  )
  for (const p of parts) {
    findings.push({
      check: 'customer_parts_on_closed_job',
      what: `Job ${p.job_number} closed on ${p.closed_on} with ${toDb(money(String(p.on_hand)), 6)} ${p.stock_unit} of ${p.item_name} still on the books.`,
      why: "A customer's parts that came in and did not go back are either still on the floor or went out without a record.",
      fix: 'Record their return (or scrap, with the customer told), or reopen the job.',
      refs: { job_id: Number(p.job_id), item_id: Number(p.item_id), on_hand: String(p.on_hand) },
    })
  }
  const below = await rowsOf(
    conn,
    `SELECT m.move_id, m.move_date::text AS move_date, i.item_name, m.qty_after FROM stock_moves m JOIN stock_items i ON i.item_id = m.item_id AND i.org_id = m.org_id
      WHERE m.org_id = ? AND m.negative_stock AND m.move_date BETWEEN ?::date AND ?::date ORDER BY m.move_date, m.move_id`,
    [orgId, q.from, q.to],
  )
  for (const s of below) {
    findings.push({
      check: 'stock_below_zero',
      what: `${s.item_name} went to ${toDb(money(String(s.qty_after)), 6)} on ${s.move_date} (move ${s.move_id}).`,
      why: 'More left than came in: a receipt is missing, or an issue is wrong.',
      fix: 'Enter the missing receipt (its date fixes the cost of what left), or correct the issue with a count.',
      refs: { move_id: Number(s.move_id) },
    })
  }
  // G3-4: the bill checks that pass, in words, so a person sees what was checked as well as what was raised.
  const passed = period.findings.filter((f) => f.verdict === 'passes').map((f) => f.said)
  return { period: { from: q.from, to: q.to }, findings, checked: { bills: bills.length, priced_bills: priced, closed_jobs_with_customer_parts: parts.length }, passed }
}
