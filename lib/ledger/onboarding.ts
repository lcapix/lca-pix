// Onboarding a plant (V2 Phase 8): where a new organisation stands on the way
// to closing its first month in V2 without help. Each step is read from the
// books, never ticked by hand:
//
//   books          the chart, a facility and its periods are set up
//   facility       a facility with its NAICS code (peers) and eGRID
//                  subregion (scope 2)
//   people         who is in it; an accountant is optional, and said so
//   opening        the old books brought in at a cut-over (D17), or none
//   first month    the first month after the cut-over (or the first with
//                  any records) has a bill on every active meter, a payroll
//                  journal and a bank statement, and is closed
//   first product  a job with a quantity (a footprint per unit), or an LCA
//                  project
//   readiness      which capabilities the records support (RIGOUR.md 4)
//
// Each step says what is done and, when it is not, what to do next.

import { type Conn, hasChart } from './books'
import { readiness } from '@/lib/checks/readiness'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const monthAfter = (d: string) => {
  const [y, m] = d.slice(0, 7).split('-').map(Number)
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}
const lastDay = (month: string) => {
  const [y, m] = month.split('-').map(Number)
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}

export interface Step {
  step: 'books' | 'facility' | 'people' | 'opening' | 'first_month' | 'first_product' | 'readiness'
  done: boolean
  what: string
  next: string | null
}

export async function onboardingStatus(conn: Conn, orgId: number, today = new Date().toISOString().slice(0, 10)) {
  const steps: Step[] = []
  const chart = await hasChart(conn, orgId)
  const [periods] = await rowsOf(conn, `SELECT COUNT(*)::int AS n FROM fiscal_periods WHERE org_id = ?`, [orgId])
  steps.push({
    step: 'books',
    done: chart && periods.n > 0,
    what: chart ? `The chart is set up, with ${periods.n} monthly periods open.` : 'The books are not set up.',
    next: chart ? null : 'Set the books up (POST /api/books): the starting chart, a first facility and the fiscal year\'s periods.',
  })

  const facilities = await rowsOf(conn, `SELECT facility_name, naics_code, region_code FROM facilities WHERE org_id = ? AND is_active ORDER BY facility_id`, [orgId])
  const missing = facilities.flatMap((f) => [f.naics_code === null ? `${f.facility_name}: its NAICS code` : null, f.region_code === null ? `${f.facility_name}: its eGRID subregion` : null]).filter(Boolean)
  steps.push({
    step: 'facility',
    done: facilities.length > 0 && missing.length === 0,
    what: facilities.length ? `${facilities.length} facilit${facilities.length === 1 ? 'y' : 'ies'}${missing.length ? `; missing ${missing.join(', ')}` : ', each with its NAICS code and grid subregion'}.` : 'No facility yet.',
    next: facilities.length === 0 ? 'Add the plant as a facility.' : missing.length ? 'Set the NAICS code (peers) and the eGRID subregion (scope 2) on each facility.' : null,
  })

  const people = await rowsOf(conn, `SELECT org_role, COUNT(*)::int AS n FROM org_members WHERE org_id = ? GROUP BY org_role`, [orgId])
  const count = (r: string) => Number(people.find((p) => p.org_role === r)?.n ?? 0)
  steps.push({
    step: 'people',
    done: true,
    what: `${count('owner')} owner, ${count('admin')} admin${count('admin') === 1 ? '' : 's'}, ${count('accountant')} accountant${count('accountant') === 1 ? '' : 's'}, ${count('member')} member${count('member') === 1 ? '' : 's'}.`,
    next: count('accountant') ? null : "Optional: add the plant's accountant (POST /api/orgs/members), who works in the books and takes the year-end set.",
  })

  const [opening] = await rowsOf(conn, `SELECT as_of::text AS as_of, source_system FROM opening_balances WHERE org_id = ?`, [orgId])
  steps.push({
    step: 'opening',
    done: !!opening,
    what: opening ? `Opened at ${opening.as_of} from ${opening.source_system}.` : 'No opening balances.',
    next: opening ? null : "Bring in the old books' trial balance at a month end, with the open bills and invoices, fixed assets and stock behind it (POST /api/books/opening/check, then /api/books/opening); a new plant with no old books starts without one.",
  })

  // The first month: after the cut-over, else the first with any records.
  const [first] = opening
    ? [{ month: monthAfter(opening.as_of) }]
    : await rowsOf(conn, `SELECT to_char(min(posting_date), 'YYYY-MM') AS month FROM journal_entries WHERE org_id = ? AND NOT is_opening`, [orgId])
  if (!first?.month) {
    steps.push({ step: 'first_month', done: false, what: 'Nothing posted yet.', next: "Bring in a month's documents: each meter's utility bill, the payroll journal, the bank statement." })
  } else {
    const from = `${first.month}-01`
    const to = lastDay(first.month)
    const meters = await rowsOf(
      conn,
      `SELECT m.meter_id, m.service_kind, m.meter_number,
              EXISTS (SELECT 1 FROM bills b
                       WHERE b.org_id = m.org_id AND b.meter_id = m.meter_id AND NOT b.is_void
                         AND coalesce(b.service_end, b.bill_date) >= ?::date AND coalesce(b.service_start, b.bill_date) <= ?::date) AS billed
         FROM meters m WHERE m.org_id = ? AND m.is_active ORDER BY m.meter_id`,
      [from, to, orgId],
    )
    const [docs] = await rowsOf(
      conn,
      `SELECT (SELECT COUNT(*)::int FROM payroll_runs WHERE org_id = ? AND pay_date BETWEEN ?::date AND ?::date) AS payroll,
              (SELECT COUNT(*)::int FROM bank_statements WHERE org_id = ? AND coalesce(ends_on, balance_as_of) >= ?::date AND coalesce(starts_on, balance_as_of) <= ?::date) AS statements,
              (SELECT bool_and(is_closed) FROM fiscal_periods WHERE org_id = ? AND starts_on = ?::date) AS closed`,
      [orgId, from, to, orgId, from, to, orgId, from],
    )
    const unbilled = meters.filter((m) => !(m.billed === true || Number(m.billed) === 1))
    const closed = docs.closed === true || Number(docs.closed) === 1
    const gaps = [
      meters.length === 0 ? 'no meters' : unbilled.length ? `no bill for ${unbilled.map((m) => `meter ${m.meter_id} (${m.service_kind})`).join(', ')}` : null,
      docs.payroll ? null : 'no payroll journal',
      docs.statements ? null : 'no bank statement',
      closed ? null : 'the month is not closed',
    ].filter(Boolean)
    steps.push({
      step: 'first_month',
      done: gaps.length === 0,
      what: `${first.month}: ${meters.length - unbilled.length} of ${meters.length} meters billed, ${docs.payroll} payroll journal${docs.payroll === 1 ? '' : 's'}, ${docs.statements} bank statement${docs.statements === 1 ? '' : 's'}${closed ? ', closed' : ''}.`,
      next: gaps.length ? `To close ${first.month}: ${gaps.join('; ')}.` : null,
    })
  }

  const [product] = await rowsOf(
    conn,
    `SELECT (SELECT COUNT(*)::int FROM jobs WHERE org_id = ? AND quantity IS NOT NULL) AS jobs, (SELECT COUNT(*)::int FROM project WHERE org_id = ?) AS projects`,
    [orgId, orgId],
  )
  steps.push({
    step: 'first_product',
    done: product.jobs > 0 || product.projects > 0,
    what: `${product.jobs} job${product.jobs === 1 ? '' : 's'} with a quantity, ${product.projects} stud${product.projects === 1 ? 'y' : 'ies'}.`,
    next: product.jobs || product.projects ? null : 'Open a job for a product with its quantity (its cost and carbon per unit follow), or start a study.',
  })

  const year = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`
  const r = await readiness(conn, orgId, { from: year, to: today })
  // Each capability in words (never its own name, scope_2).
  const WORDS: Record<string, string> = { forecast_model: 'a forecast model', benchmarks: 'benchmarks beside peer plants', scope_2: 'scope 2', labour_allocation: 'labour allocation', product_footprint: 'product footprints', cash: 'cash' }
  const ready = r.capabilities.filter((c) => c.ready).map((c) => WORDS[c.capability] ?? c.capability.replace(/_/g, ' '))
  steps.push({
    step: 'readiness',
    done: r.ready,
    what: ready.length ? `Ready from the last twelve months' records: ${ready.join(', ')}.` : "Nothing is ready from the last twelve months' records yet.",
    next: r.ready ? null : `See the data-gap report (GET /api/books/readiness): ${r.gaps.length} gap${r.gaps.length === 1 ? '' : 's'}.`,
  })
  return { done: steps.every((s) => s.done), steps }
}
