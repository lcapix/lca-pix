/**
 * The Cases list (E07): your cases and everyone else's, each with its latest
 * answer, the header line, and search. Pure; the page reads the case
 * summaries route.
 */

import { caseTotal, fixed, money } from '@/lib/ui/format'

export interface CaseSummary {
  case_id: number
  case_name: string
  case_type: 'base' | 'comparative' | string
  description?: string | null
  created_by: number | null
  author: string | null
  created_at?: string | null
  /** What one answer is per ("bracket"), when the case names it. */
  reference_flow_unit?: string | null
  latest_run: {
    run_id: number
    method?: string | null
    region?: string | null
    headline: { value: number; unit: string } | null
    /** Cost per functional unit (demo review, screen 2). */
    cost?: { value: number; currency: string } | null
  } | null
}

export function splitCases<C extends CaseSummary>(cases: C[], userId: number): { mine: C[]; others: C[] } {
  return { mine: cases.filter((c) => c.created_by === userId), others: cases.filter((c) => c.created_by !== userId) }
}

/** "34 cases · 2 yours, 32 from others · TRACI 2.1 · US". */
export function casesHeader(n: { all: number; mine: number; others: number }, scope: string | null): string {
  const parts = [`${n.all} ${n.all === 1 ? 'case' : 'cases'}`]
  if (n.others) parts.push(`${n.mine} yours, ${n.others} from others`)
  if (scope) parts.push(scope)
  return parts.join(' · ')
}

/** The answer a card or row shows (3 places), or null. */
export function answerOf(c: CaseSummary): string | null {
  const v = c.latest_run?.headline?.value
  return v === undefined || v === null ? null : caseTotal(v, c.case_type)
}

/** Against the Base case: "▼ 3.1%" (at the 3 places shown), or null. */
export function changeVsBase(c: CaseSummary, base: CaseSummary | undefined): string | null {
  const a = c.latest_run?.headline?.value
  const b = base?.latest_run?.headline?.value
  if (a == null || b == null || !b || c.case_id === base?.case_id) return null
  const d = (Number(fixed(a, 3)) - Number(fixed(b, 3))) / Number(fixed(b, 3))
  if (Math.abs(d) < 0.0005) return 'Same'
  return `${d < 0 ? '▼' : '▲'} ${fixed(Math.abs(d) * 100, 1)}%`
}

/** Find a person or case: by the person's name or the case's. */
export function matchesSearch(c: CaseSummary, q: string): boolean {
  const t = q.trim().toLowerCase()
  return !t || (c.author ?? '').toLowerCase().includes(t) || c.case_name.toLowerCase().includes(t)
}

/** The cost a row shows beside its carbon ("$1.86"), or null when the run froze none. */
export function costOf(c: CaseSummary): string | null {
  const k = c.latest_run?.cost
  return k ? money(k.value, k.currency) : null
}

/**
 * A what-if's cost against the Base case, beside its carbon change
 * ("▼ $0.19"), at the cents shown; "Same" under half a cent; null when either
 * has no cost or the currencies differ.
 */
export function costChangeVsBase(c: CaseSummary, base: CaseSummary | undefined): string | null {
  const a = c.latest_run?.cost
  const b = base?.latest_run?.cost
  if (!a || !b || c.case_id === base?.case_id || a.currency !== b.currency) return null
  const d = a.value - b.value
  if (Math.abs(d) < 0.005) return 'Same'
  return `${d < 0 ? '▼' : '▲'} ${money(Math.abs(d), a.currency)}`
}
