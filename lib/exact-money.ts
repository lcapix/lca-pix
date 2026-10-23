// Exact money (V2 Phase 2b, decided 2026-10-22: decimal.js). Postgres hands
// numeric columns over as strings (lib/db.ts); money stays exact from there to
// the database and back: sums and products in Decimal, never in a JavaScript
// number, which turns 0.1 + 0.2 into 0.30000000000000004 and loses cents in
// long sums. A number is made only at the display edge (toNumber), and a test
// (tests/lib/money-guard.test.ts) fails when money passes through Number or
// parseFloat anywhere else.

import Decimal from 'decimal.js'

/** Rates and unit costs keep eight places (numeric(21,8)); ledger amounts two (numeric(18,2)). */
export const UNIT_PLACES = 8
export const LEDGER_PLACES = 2

// Money never needs scientific notation, and rounds half up the way accounts do.
const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP, toExpNeg: -30, toExpPos: 30 })
export type Money = InstanceType<typeof D>

/** A money value from a database string, a typed string or a number; null and '' stay null. Throws on anything else. */
export function money(v: unknown): Money | null {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error(`not a money value: ${v}`)
    // From a number's shortest decimal text, so 0.1 is 0.1 and not 0.1000000000000000055…
    return new D(String(v))
  }
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) return new D(v.trim())
  if (v instanceof D) return v
  throw new Error(`not a money value: ${String(v)}`)
}

/** The sum of money values; nulls are skipped; null when every value is null. */
export function sum(values: unknown[]): Money | null {
  let total: Money | null = null
  for (const v of values) {
    const m = money(v)
    if (m !== null) total = total === null ? m : total.plus(m)
  }
  return total
}

/** quantity x rate, exact, rounded to `places` (unit costs: eight). */
export function times(quantity: unknown, rate: unknown, places = UNIT_PLACES): Money {
  const q = money(quantity)
  const r = money(rate)
  if (q === null || r === null) throw new Error('times: a quantity and a rate')
  return q.times(r).toDecimalPlaces(places)
}

/** The text a numeric column takes, at `places`. */
export function toDb(m: Money | null, places = UNIT_PLACES): string | null {
  return m === null ? null : m.toDecimalPlaces(places).toFixed(places)
}

/** Exact decimal text as a numeric column takes it ("0.38745000"). */
export type MoneyText = string

/** `v` as exact text at `places` (unit costs: eight); null stays null. */
export function asText(v: unknown, places = UNIT_PLACES): MoneyText | null {
  return toDb(money(v), places)
}

/** True when two money values are the same amount ("5.00" and 5 are). Nulls equal only nulls. */
export function sameMoney(a: unknown, b: unknown): boolean {
  const [x, y] = [money(a), money(b)]
  return x === null || y === null ? x === y : x.equals(y)
}

/** A number for display only (charts, formatting). Never for arithmetic that is stored. */
export function toNumber(m: Money | null): number | null {
  return m === null ? null : m.toNumber()
}

/** Round to cents for a ledger amount. */
export function cents(m: Money): Money {
  return m.toDecimalPlaces(LEDGER_PLACES)
}
