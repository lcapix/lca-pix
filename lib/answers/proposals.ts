/**
 * Scoring the local model's proposals against a hand reading (steps C2.8 and C2.9, 06): a pick is right when the
 * reader's own parser reads it as the hand reading's value. From C2.9 every proposal shown is scored: one for a value
 * the hand reading does not hold counts as wrong and is listed for a look by hand (the C2.8 run left two out).
 */
import type { Expected } from './types'
import type { OpenValue } from '@/lib/intake/read'
import { PROPOSED } from '@/lib/intake/propose'
import { parseDate, parsePrinted, quantityUnit, standardOf, weightOf, type DateOrder } from '@/lib/intake/documents'

export type ProposalResult = 'right' | 'wrong' | 'wrong (no hand value)' | 'unsure' | 'dropped' | 'no options' | 'not proposed'

export interface ProposalRow {
  id: string
  key: string
  type: OpenValue['type']
  /** Printed strings offered to the model. */
  options: number
  pick: string | null
  /** The hand reading's value, or "-" when it holds none. */
  hand: string
  result: ProposalResult
  ms: number
}

/** One call to the model for one open value, as the suites record it. */
export interface ProposalCall { options: number; pick: string | null; ms: number }

const code = (s: string) => s.replace(/[‐‑–—]/g, '-').replace(/\s+/g, '').toUpperCase()
/** A weight's hand value, under its own CAS number or the one its ingredient is kept under (`sameIngredient`). */
const weight = (e: Expected, key: string) => e.values[key] ?? (e.sameIngredient?.[key] ? e.values[e.sameIngredient[key]] : undefined)

/** The hand reading's value for an open value, as text; null when the hand reading holds none. */
export function handValue(e: Expected, o: OpenValue): string | null {
  const v = e.values
  const s = (x: string | number | undefined) => (x === undefined ? null : String(x))
  switch (o.type) {
    case 'code': return s(v.declaration_number)
    case 'standard': return s(v.standard)
    case 'date': return s(v.issue_date)
    case 'validity': return v.valid_until !== undefined ? String(v.valid_until) : v.validity_years !== undefined ? `${v.validity_years} years` : null
    case 'unit': return s(v.declared_unit)
    case 'gwp': return s(v.gwp_total_a1a3_kg ?? v.gwp_a1a3_kg)
    case 'weight': return s(weight(e, o.key))
  }
}

/** Whether a pick is the hand reading's value, read through the reader's own parsers; null when there is no hand value. */
export function judgeProposal(e: Expected, o: OpenValue, pick: string, order: DateOrder | undefined): boolean | null {
  const v = e.values
  if (handValue(e, o) === null) return null
  switch (o.type) {
    case 'code': return code(pick) === code(String(v.declaration_number))
    case 'standard': return standardOf(pick) === v.standard
    case 'date': return parseDate(pick, order) === v.issue_date
    case 'validity':
      if (v.valid_until !== undefined) return parseDate(pick, order) === v.valid_until
      return /year/i.test(pick) && Number(/\d+/.exec(pick)?.[0]) === Number(v.validity_years)
    case 'unit': return quantityUnit(pick) === v.declared_unit
    case 'gwp': { const p = parsePrinted(pick); return !!p && p.value.equals(Number(v.gwp_total_a1a3_kg ?? v.gwp_a1a3_kg)) }
    case 'weight': return String(weightOf(pick)) === String(weight(e, o.key))
  }
}

/** The row for one open value: what the model was offered, what it picked, and how that scores. */
export function proposalRow(id: string, e: Expected, o: OpenValue, call: ProposalCall | undefined, shown: boolean, order: DateOrder | undefined): ProposalRow {
  const hand = handValue(e, o) ?? '-'
  const base = { id, key: o.key, type: o.type, options: call?.options ?? 0, pick: call?.pick ?? null, hand, ms: call?.ms ?? 0 }
  let result: ProposalResult
  if (!PROPOSED.includes(o.type)) result = 'not proposed'
  else if (!call) result = 'no options'
  else if (!call.pick) result = 'unsure'
  else if (!shown) result = 'dropped'
  else {
    const right = judgeProposal(e, o, call.pick, order)
    result = right === null ? 'wrong (no hand value)' : right ? 'right' : 'wrong'
  }
  return { ...base, result }
}

/**
 * The bar (06, C2.8 and C2.9): right on at least half of the open values tried, wrong on at most 1 in 10 of the
 * proposals made. Tried: a proposed kind with options offered, leaving out an unsure pick on a value with no hand
 * reading (nothing to score). Made: the proposals shown.
 */
export function proposalSummary(rows: ProposalRow[]): { tried: number; right: number; wrong: number; made: number; met: boolean; text: string } {
  const tried = rows.filter((r) => !['not proposed', 'no options'].includes(r.result) && !(r.result === 'unsure' && r.hand === '-'))
  const right = tried.filter((r) => r.result === 'right').length
  const wrong = tried.filter((r) => r.result.startsWith('wrong')).length
  const made = right + wrong
  const met = tried.length > 0 && right * 2 >= tried.length && wrong * 10 <= made
  const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '-')
  const text = `Right on ${right} of ${tried.length} tried (${pct(right, tried.length)}; bar 50%). Wrong on ${wrong} of ${made} proposals made (${pct(wrong, made)}; bar 10%). Bar: ${met ? 'met' : 'NOT met'}.`
  return { tried: tried.length, right, wrong, made, met, text }
}
