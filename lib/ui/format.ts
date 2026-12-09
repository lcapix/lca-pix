/**
 * Number display for the education screens. JavaScript's toFixed rounds the
 * binary value (0.0175 → "0.017", 0.0525 → "0.052"); the screens round the
 * decimal a person reads half away from zero (0.018, 0.053), as the design's
 * figures do. Shifting through the exponent in a string keeps it exact.
 */

/** `x` to `d` decimals, half away from zero, as a string ("0.018"). */
export function fixed(x: number, d: number): string {
  if (!Number.isFinite(x)) return '–'
  const sign = x < 0 ? -1 : 1
  // Float noise first: 0.05 × 0.35 is 0.017499999999999998 in binary, and a
  // person reads 0.0175. Twelve significant digits is far past anything shown.
  // Shift through the exponent of the exponential form, which also holds for
  // 1e-7 (whose plain string "1e-7" cannot take another "e3").
  const [mantissa, exp] = Number(Math.abs(x).toPrecision(12)).toExponential().split('e')
  const shifted = Math.round(Number(`${mantissa}e${Number(exp) + d}`))
  const v = sign * Number(`${shifted}e-${d}`)
  return (Object.is(v, -0) ? 0 : v).toFixed(d)
}

/**
 * A total as the screens show it: 3 decimals for every case, so a base case
 * and its what-ifs read alike side by side (demo review, screen 2: "1.72" next
 * to "1.340" read as two kinds of number). The case type is kept in the
 * signature for the callers.
 */
export function caseTotal(x: number, _caseType?: 'base' | 'comparative' | string): string {
  return fixed(x, 3)
}

/** A share of a total, 1 decimal ("89.4%"); the total rounded as shown first (rules.md). */
export function share(part: number, total: number): string {
  if (!total) return '–'
  return `${fixed((part / total) * 100, 1)}%`
}

/** An amount as entered: no trailing zeros forced, at most 4 decimals ("0.8", "0.0013", "12"). */
export function amount(x: number | null | undefined): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return '–'
  const a = Math.abs(x)
  if (a !== 0 && a < 0.0001) return x.toExponential(2)
  return String(Number(fixed(x, 4)))
}

/** An amount box value with the design's two places when short ("0.80", "0.12", "0.0013", "1"). */
export function amountBox(x: number | null | undefined): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return ''
  const s = amount(x)
  const decimals = s.includes('.') ? s.split('.')[1].length : 0
  return decimals === 1 ? fixed(x, 2) : s
}

/** "kg CO2 eq" → "kg CO₂-eq" for display. */
export function co2Unit(unit: string | null | undefined): string {
  return String(unit ?? 'kg CO2 eq').replace(/CO2(\s*eq)?/i, 'CO₂-eq').replace(/CO₂-eq\.?/, 'CO₂-eq')
}

/**
 * Money in cents ("$0.55", "$1.75"). A unit cost under half a cent is kept
 * exactly since migrate-201, and reads "< $0.01", never "$0.00".
 */
export function money(x: number | null | undefined, currency = 'USD'): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return '–'
  const symbol = currency === 'USD' ? '$' : `${currency} `
  if (x !== 0 && Math.abs(x) < 0.005) return `${x < 0 ? '−' : ''}< ${symbol}0.01`
  return `${x < 0 ? '−' : ''}${symbol}${fixed(Math.abs(x), 2)}`
}

/**
 * A cost to the cent, thousands grouped ("$1,234.57"). Per-unit costs are
 * often under a dollar, so whole dollars would show $1.83 as "$2" and $0.02
 * as "$0"; under half a cent reads "< $0.01", never "$0.00".
 */
export function cents(x: number | null | undefined): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return '–'
  if (x !== 0 && Math.abs(x) < 0.005) return `${x < 0 ? '−' : ''}< $0.01`
  return `${x < 0 ? '−' : ''}$${Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** A step as a screen names it: its number and name ("10 Cut"); one the recipe does not number by its name alone. */
export function stepName(o: { seq: number; name: string; unnumbered?: true }): string {
  return o.unnumbered ? o.name : `${o.seq} ${o.name}`
}

/** Thousands grouped for reading ("1,520.158"). Display only: Number() cannot read it back. */
export function grouped(s: string): string {
  const [int, dec] = s.split('.')
  return `${int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${dec !== undefined ? `.${dec}` : ''}`
}

/** A case's answer as the screens print it: the case total (rules.md decimals) with thousands grouped. */
export function answer(x: number, caseType: 'base' | 'comparative' | string): string {
  return grouped(caseTotal(x, caseType))
}

/**
 * A result to 3 decimals; a value that is not zero but too small to show at 3
 * decimals says so ("< 0.001") instead of reading as nothing (RUN-2).
 */
export function result3(x: number): string {
  if (x !== 0 && Number.isFinite(x) && Math.abs(x) < 0.0005) return x < 0 ? '> −0.001' : '< 0.001'
  return grouped(fixed(x, 3))
}

/**
 * One of a unit, for "kg per <unit>" and "less a <unit>" (fault 7, doc 14 R0): a file may name its count unit in the
 * plural ("pieces"), and "kg per pieces" reads wrong. Only units listed here change; any other is shown as written.
 */
const ONE: Readonly<Record<string, string>> = {
  pieces: 'piece', pcs: 'piece', pc: 'piece', units: 'unit', parts: 'part', items: 'item', sets: 'set', pairs: 'pair',
  boxes: 'box', cases: 'case', pallets: 'pallet', assemblies: 'assembly', frames: 'frame', ea: 'each',
  tons: 'ton', tonnes: 'tonne', pounds: 'pound', lbs: 'lb', gallons: 'gallon', feet: 'foot', 'square feet': 'square foot',
  'linear feet': 'linear foot', 'board feet': 'board foot', 'cubic feet': 'cubic foot',
}
/** What a figure's source is, in a person's words (a place's driver, an item's weight): the same list everywhere. */
export const SOURCE_KINDS: Array<['typed' | 'record' | 'published' | 'proxy' | 'simulated', string]> = [
  ['typed', 'typed by a person'], ['record', "the plant's own record"], ['published', 'published (cite it)'], ['proxy', 'a proxy'], ['simulated', 'simulated (no record carries it)'],
]

/** R4: a source as a file prints it: its label, and its year when the label does not already say it. */
export function sourceWords(src: { label: string; year?: number } | null | undefined): string | null {
  if (!src) return null
  return src.year != null && !src.label.includes(String(src.year)) ? `${src.label}, ${src.year}` : src.label
}

export function oneUnit(unit: string | null | undefined): string {
  if (!unit) return 'unit'
  const t = unit.trim()
  return ONE[t.toLowerCase()] ?? t
}
