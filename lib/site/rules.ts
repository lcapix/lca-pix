/**
 * Waste and chemical checks (sprint V2, T4, C2): what the records point to, for a person to file by. Never legal advice.
 *
 * The limits are rows of regulatory_thresholds (migrate-304), each with the EPA page it is read from; none is typed here.
 *
 * - Generator size, by month (40 CFR 260.10): hazardous waste, acute hazardous waste and acute cleanup residue each
 *   against their own limit; the largest size any of them reaches is the month's.
 * - TRI, by year (40 CFR 372): what was made, what was processed and what was otherwise used of a listed chemical, each
 *   against its own limit and never added together; then ten full-time staff (20,000 hours) and a covered industry.
 */
import type { PoolConnection } from '@/lib/db'
import { money, type Money } from '@/lib/exact-money'

export type Size = 'very_small' | 'small' | 'large'
export const SIZE_WORDS: Record<Size, string> = { very_small: 'very small quantity generator', small: 'small quantity generator', large: 'large quantity generator' }

export interface Threshold {
  program: 'rcra_generator' | 'tri'; category: string; subject: string; cas: string | null
  /** The category a chemical is added to (MDI: N120), when EPA names it inside one. */
  countsAs: string | null
  amountOf: 'generated' | 'made_or_processed' | 'otherwise_used'; outcome: 'small' | 'large' | 'report'
  comparison: 'over' | 'at_least'; quantity: string; unit: 'kg' | 'lb' | 'g'; citation: string; sourceName: string; sourceUrl: string
}

const D = (x: string) => money(x)!
const add = (xs: Money[]) => xs.reduce((a, x) => a.plus(x), D('0'))
const reaches = (amount: Money, t: Threshold) => (t.comparison === 'over' ? amount.gt(t.quantity) : amount.gte(t.quantity))

// ---- Hazardous waste ---------------------------------------------------------------------------------------------------

/** Form 8700-22's units: by mass to kg and by volume to litres, exactly. */
const KG_PER: Record<string, string> = { K: '1', M: '1000', P: '0.45359237', T: '907.18474' }
const L_PER: Record<string, string> = { G: '3.785411784', L: '1', N: '1000', Y: '764.554857984' }
export const UNIT_WORDS: Record<string, string> = { G: 'gal', K: 'kg', L: 'L', M: 't', N: 'm3', P: 'lb', T: 'short tons', Y: 'cubic yards' }

/** A line's kg; a volume needs its waste's density (kg per litre), and without one it is null: not known, never zero. */
export function kgOf(quantity: string, unit: string, kgPerL?: string | null): Money | null {
  if (KG_PER[unit]) return D(quantity).times(KG_PER[unit])
  if (L_PER[unit] && kgPerL) return D(quantity).times(L_PER[unit]).times(kgPerL)
  return null
}

/** A federal code: D, F, K, P or U and three digits. States add their own; those alone do not make a federal hazardous waste. */
export const federal = (codes: string[]) => codes.map((c) => c.trim().toUpperCase()).filter((c) => /^[DFKPU]\d{3}$/.test(c))
/** Acute hazardous waste: the P list, and the F codes EPA marks (H) (EPA, Defining Hazardous Waste; 40 CFR 261.31 and 261.33(e)). */
const ACUTE_F = new Set(['F020', 'F021', 'F022', 'F023', 'F026', 'F027'])
export const isAcute = (codes: string[]) => federal(codes).some((c) => c.startsWith('P') || ACUTE_F.has(c))

export interface WasteLine { kg: Money | null; codes: string[]; residue?: boolean }
export interface MonthCheck {
  /** Null: not known, because some waste has no kg and what is known does not decide it. */
  size: Size | null
  kg: { hazardous: Money; acute: Money; residue: Money }
  /** Lines with no kg, and lines with no federal code (left out). */
  unknown: number
  notFederal: number
  /** The limits that decided the size (when it is very small: what it stayed under). */
  rules: Threshold[]
  why: string
}
const show = (m: Money) => Number(m.toFixed(2)).toLocaleString('en-US', { maximumFractionDigits: 2 })
const WASTE_WORDS: Record<string, string> = { hazardous: 'hazardous waste', acute: 'acute hazardous waste', acute_residue: 'acute cleanup residue' }

export function generatorMonth(lines: WasteLine[], thresholds: Threshold[]): MonthCheck {
  const mine = thresholds.filter((t) => t.program === 'rcra_generator')
  const bigLimit = mine.find((t) => t.outcome === 'large' && t.category === 'hazardous')
  if (!bigLimit) throw new Error('the generator limits are not loaded')
  const fed = lines.filter((l) => federal(l.codes).length)
  const of = (f: (l: WasteLine) => boolean) => add(fed.filter(f).map((l) => l.kg).filter((k): k is Money => k !== null))
  const kg = { hazardous: of((l) => !isAcute(l.codes)), acute: of((l) => isAcute(l.codes) && !l.residue), residue: of((l) => isAcute(l.codes) && !!l.residue) }
  const amount: Record<string, Money> = { hazardous: kg.hazardous, acute: kg.acute, acute_residue: kg.residue }
  const hit = mine.filter((t) => reaches(amount[t.category], t))
  const large = hit.filter((t) => t.outcome === 'large'), small = hit.filter((t) => t.outcome === 'small')
  const unknown = fed.filter((l) => l.kg === null).length
  const base = { kg, unknown, notFederal: lines.length - fed.length }
  const said = (t: Threshold) => `${show(amount[t.category])} kg of ${WASTE_WORDS[t.category]} is ${t.comparison === 'over' ? 'over' : 'at or over'} ${show(D(t.quantity))} kg`
  if (large.length) return { ...base, size: 'large', rules: large, why: large.map(said).join('; ') }
  if (unknown) return { ...base, size: null, rules: mine, why: `${unknown === 1 ? 'one waste line is' : `${unknown} waste lines are`} given by volume with no density, so the month's kg is not known` }
  if (small.length) return { ...base, size: 'small', rules: [...small, bigLimit], why: `${said(small[0])} and under ${show(D(bigLimit.quantity))} kg` }
  return { ...base, size: 'very_small', rules: mine.filter((t) => t !== bigLimit), why: 'under every limit for the month' }
}

// ---- TRI -----------------------------------------------------------------------------------------------------------------

export const TRI_STAFF_HOURS = '20000'
export const TRI_STAFF_SOURCE = { name: 'EPA, TRI Reporting: Basic Concepts, RY 2025', url: 'https://www.epa.gov/system/files/documents/2026-04/ry25_tri_basic_concepts_final.pdf', citation: '40 CFR 372.3 and 372.22' }
/** Manufacturing (NAICS 31 to 33) is covered; EPA's page lists the others "with exceptions", so the screen says to check. */
const COVERED = ['31', '32', '33']
const PARTLY = ['113', '211', '212', '221', '424', '425', '488', '512', '5131', '516', '541', '562', '811']
export function industryCovered(naics: string | null | undefined): 'yes' | 'some' | 'no' | 'not known' {
  const n = String(naics ?? '').trim()
  if (!n) return 'not known'
  if (COVERED.some((c) => n.startsWith(c))) return 'yes'
  if (PARTLY.some((c) => n.startsWith(c))) return 'some'
  return 'no'
}

const G_PER: Record<string, string> = { g: '1', kg: '1000', lb: '453.59237', 'short ton': '907184.74', tonne: '1000000' }
export type Use = 'manufactured' | 'processed' | 'otherwise_used'
export interface ChemicalAmount { cas: string; use: Use; quantity: string; unit: string; alloy?: boolean }
export interface UseCheck { use: Use; amount: Money; unit: string; limit: Threshold; percent: Money; over: boolean }
export interface TriCheck {
  cas: string; listed: boolean; name: string | null
  /** Over a limit, with neither staff nor industry known to rule it out. */
  report: boolean
  why: 'not listed' | 'industry' | 'staff' | 'under the limits' | null
  uses: UseCheck[]
  /** The nearest any use comes to its limit, percent. */
  nearest: Money | null
}
export const casOf = (x: string) => x.trim().toUpperCase().replace(/\s+/g, '')

/** What a chemical is counted under: its category's code when EPA names it inside one, else its own number. */
export function groupOf(cas: string, thresholds: Threshold[]): string {
  const key = casOf(cas)
  return thresholds.find((t) => t.program === 'tri' && t.cas === key)?.countsAs ?? key
}

export function triCheck(cas: string, amounts: ChemicalAmount[], thresholds: Threshold[], site: { staffHours?: string | null; naics?: string | null }): TriCheck {
  const key = groupOf(cas, thresholds)
  const rules = thresholds.filter((t) => t.program === 'tri' && t.cas === key)
  if (!rules.length) return { cas: key, listed: false, name: null, report: false, why: 'not listed', uses: [], nearest: null }
  const uses: UseCheck[] = []
  for (const use of ['manufactured', 'processed', 'otherwise_used'] as Use[]) for (const alloy of [false, true]) {
    const mine = amounts.filter((a) => groupOf(a.cas, thresholds) === key && a.use === use && !!a.alloy === alloy)
    if (!mine.length) continue
    const of = use === 'otherwise_used' ? 'otherwise_used' : 'made_or_processed'
    const forUse = rules.filter((t) => t.amountOf === of)
    const limit = (alloy ? forUse.find((t) => t.category === 'alloy') : undefined) ?? forUse.find((t) => t.category !== 'alloy')!
    const amount = add(mine.map((a) => { if (!G_PER[a.unit]) throw new Error(`a weight in lb, kg, g, short tons or tonnes, not ${a.unit}`); return D(a.quantity).times(G_PER[a.unit]) })).div(G_PER[limit.unit])
    uses.push({ use, amount, unit: limit.unit, limit, percent: amount.div(limit.quantity).times(100), over: reaches(amount, limit) })
  }
  const nearest = uses.reduce<Money | null>((a, u) => (a === null || u.percent.gt(a) ? u.percent : a), null)
  const over = uses.some((u) => u.over)
  const industry = industryCovered(site.naics) === 'no', staff = site.staffHours != null && D(site.staffHours).lt(TRI_STAFF_HOURS)
  const why = !over ? 'under the limits' : industry ? 'industry' : staff ? 'staff' : null
  return { cas: key, listed: true, name: rules.find((t) => t.category !== 'alloy')!.subject, report: over && !industry && !staff, why, uses, nearest }
}

export async function loadThresholds(conn: PoolConnection, asOf: string): Promise<Threshold[]> {
  const [rows] = (await conn.query(
    `SELECT program, category, subject, cas_number, counts_as, amount_of, outcome, comparison, quantity::text AS quantity, unit, citation, source_name, source_url
       FROM regulatory_thresholds WHERE effective_from <= greatest(?::date, DATE '2025-01-01') AND (effective_to IS NULL OR effective_to >= ?::date) ORDER BY threshold_id`,
    [asOf, asOf])) as any
  return (rows as any[]).map((r) => ({
    program: r.program, category: r.category, subject: String(r.subject), cas: r.cas_number ?? null, countsAs: r.counts_as ?? null, amountOf: r.amount_of, outcome: r.outcome,
    comparison: r.comparison, quantity: money(String(r.quantity))!.toFixed(), unit: r.unit, citation: String(r.citation), sourceName: String(r.source_name), sourceUrl: String(r.source_url),
  }))
}
