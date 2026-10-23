// Stock at moving-average cost, carrying carbon (V2 Phase 3d; decision D15;
// ARCHITECTURE.md 7 "Inventory"; RIGOUR.md 3 "Inventory").
//
// One item at one location is a chain of moves in date order (then entry
// order). Receipts bring their value and their kg CO2e; every other move
// takes the average at its place in the chain:
//
//   average cost    = value on hand / quantity on hand
//   average carbon  = kg on hand / quantity on hand
//
// as Odoo's AVCO example works it (receive 8 at $10 and 4 at $16: $144 for 12,
// $12 each; deliver 10 at $12; receive 2 at $6: $36 for 4, $9 each). Value
// stays exact to the cent: an outflow takes quantity x average rounded half up,
// and the outflow that empties the stock takes all of what is left, so the
// stock's value always equals what the ledger posted to it.
//
// Carbon averages the same way. A receipt with no carbon (no supplier figure,
// no factor on the item) is uncounted, never zero: its quantity is tracked as
// uncounted and leaves in proportion, so a job learns how much of what it used
// had no carbon behind it. (Carbon on hand over all units, uncounted ones
// included, times the quantity issued is exactly the counted share's carbon.)
//
// Stock below zero follows ERPNext's moving average (stock_ledger.py,
// get_moving_average_values): refused unless the organisation allows it; when
// allowed, an outflow past zero is valued at the last average, the move is
// flagged, and a receipt into stock at or below zero resets the average to the
// receipt's own rate. What that reset changes in the stock's value is a
// correction of its own (to stock adjustments), never folded into the receipt.

import { money, toDb, type Money } from '@/lib/exact-money'

// An opening move (migrate-216) is stock on hand at the cut-over, valued as the old books held it: it comes in as a receipt does.
export type MoveKind = 'receipt' | 'issue' | 'scrap' | 'count' | 'return' | 'customer_in' | 'customer_out' | 'opening'

export interface MoveIn {
  move_id: number
  kind: MoveKind
  /** Stock units, signed: in is positive, out negative. A count names what is on the shelf instead (counted). */
  quantity: string
  /** A count: the quantity counted on the shelf; the move becomes the difference. */
  counted?: string | null
  /** A receipt: its value, exact cents. */
  value?: string | null
  /** A receipt: its kg CO2e; null, uncounted. */
  kg?: string | null
}

export interface Valued {
  move_id: number
  /** Signed stock units (a count's is the difference from what the chain had). */
  quantity: string
  /** Signed value moved, cents; null for customer-owned stock. */
  value: string | null
  /** Signed kg CO2e moved, grams; null for an uncounted receipt and for customer-owned stock. */
  kg: string | null
  /** Signed quantity that moved without carbon. */
  uncounted: string
  /** A receipt into stock at or below zero: what the reset of the average changed (to stock adjustments). */
  correction_value: string
  correction_kg: string
  qty_after: string
  value_after: string | null
  kg_after: string | null
  uncounted_after: string
  negative: boolean
}

/** A move the chain refuses, said so a person can act on it. */
export class StockError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StockError'
  }
}

const Q = 6 // quantities
const V = 2 // money
const K = 3 // kg CO2e, to the gram
const zero = () => money(0)!
const t = (m: Money, places: number) => toDb(m, places)!

const OUT_KINDS: MoveKind[] = ['issue', 'scrap', 'return', 'customer_out']

/**
 * Value a chain of moves (already in date order, then entry order).
 * `allowNegative`: the organisation's choice. `customerOwned`: the customer's
 * material, tracked in and out and never valued (and never below zero).
 */
export function valueMoves(moves: MoveIn[], opts: { allowNegative: boolean; customerOwned?: boolean; label?: string }): Valued[] {
  const what = opts.label ?? 'this item'
  let qty = zero()
  let value = zero()
  let kg = zero()
  let unc = zero()
  // The last average while stock was not zero, for an outflow from nothing (ERPNext's fallback).
  let last: { rate: Money; kgRate: Money; uncShare: Money } | null = null
  const out: Valued[] = []

  for (const m of moves) {
    let q = money(m.quantity)!
    if (m.kind === 'count') {
      const counted = money(m.counted ?? null)
      if (counted === null || counted.isNegative()) throw new StockError('A count names the quantity on the shelf, zero or more.')
      q = counted.minus(qty)
    }
    if (OUT_KINDS.includes(m.kind) && !q.isNegative()) throw new StockError(`A move of kind ${m.kind} takes stock out (a negative quantity).`)
    if ((m.kind === 'receipt' || m.kind === 'opening' || m.kind === 'customer_in') && !q.greaterThan(0)) {
      throw new StockError(`A ${m.kind === 'customer_in' ? 'customer delivery' : m.kind === 'opening' ? 'balance brought in' : 'receipt'} brings stock in (a positive quantity).`)
    }

    if (opts.customerOwned) {
      if (m.kind !== 'customer_in' && m.kind !== 'customer_out' && m.kind !== 'count') throw new StockError('Customer-owned material only comes in from and goes back to its customer, or is counted.')
      if (qty.plus(q).isNegative()) throw new StockError(`More of ${what} would leave than the customer delivered (short by ${t(qty.plus(q).negated(), Q)}).`)
      qty = qty.plus(q)
      out.push({ move_id: m.move_id, quantity: t(q, Q), value: null, kg: null, uncounted: t(zero(), Q), correction_value: t(zero(), V), correction_kg: t(zero(), K), qty_after: t(qty, Q), value_after: null, kg_after: null, uncounted_after: t(zero(), Q), negative: false })
      continue
    }
    if (m.kind === 'customer_in' || m.kind === 'customer_out') throw new StockError(`${what} is the plant's own stock, not a customer's.`)

    let mv = zero()
    let mk: Money | null = zero()
    let mu = zero()
    let cv = zero()
    let ck = zero()

    // The average at this place in the chain: the stock's own while it is not zero, else the last one.
    const average = () => (!qty.isZero() ? { rate: value.div(qty), kgRate: kg.div(qty), uncShare: unc.div(qty) } : last)

    if (m.kind === 'receipt' || m.kind === 'opening') {
      const v = money(m.value ?? null)
      if (v === null || v.isNegative()) throw new StockError('A receipt has a value, zero or more.')
      if (v.decimalPlaces() > V) throw new StockError(`A receipt's value keeps cents (${v.toString()} has more places).`)
      const k = money(m.kg ?? null)
      if (k !== null && k.isNegative()) throw new StockError("A receipt's kg CO2e is zero or more.")
      mv = v
      mk = k === null ? null : k.toDecimalPlaces(K)
      mu = k === null ? q : zero()
      if (!qty.greaterThan(0)) {
        // Into stock at or below zero: the average resets to this receipt's own (ERPNext).
        const after = qty.plus(q)
        const valueAfter = after.times(v).div(q).toDecimalPlaces(V)
        const kgAfter = k === null ? zero() : after.times(mk!).div(q).toDecimalPlaces(K)
        cv = valueAfter.minus(value.plus(mv))
        ck = kgAfter.minus(kg.plus(mk ?? zero()))
        qty = after
        value = valueAfter
        kg = kgAfter
        unc = k === null ? after : zero()
      } else {
        qty = qty.plus(q)
        value = value.plus(mv)
        kg = kg.plus(mk ?? zero())
        unc = unc.plus(mu)
      }
    } else if (q.isZero()) {
      // A count that matches the shelf moves nothing.
    } else if (q.greaterThan(0)) {
      // A count above what the chain had: in at the average; with no average yet, it needs a cost (a receipt).
      const a = average()
      if (!a) throw new StockError(`A count that adds ${what} before any receipt has no cost to take: enter it as a receipt with its value.`)
      mv = q.times(a.rate).toDecimalPlaces(V)
      mk = q.times(a.kgRate).toDecimalPlaces(K)
      mu = q.times(a.uncShare).toDecimalPlaces(Q)
      qty = qty.plus(q)
      value = value.plus(mv)
      kg = kg.plus(mk)
      unc = unc.plus(mu)
    } else {
      const need = q.negated()
      if (need.greaterThan(qty) && !opts.allowNegative) {
        throw new StockError(`Not enough ${what} on hand: ${t(qty, Q)} at this date, ${t(need, Q)} asked for (short by ${t(need.minus(qty), Q)}). Record the receipt first, or allow stock below zero in the books' settings.`)
      }
      if (need.equals(qty)) {
        // Empties the stock: everything left goes, so nothing is stranded by rounding.
        mv = value.negated()
        mk = kg.negated()
        mu = unc.negated()
      } else {
        const a = average()
        if (!a) throw new StockError(`${what} has no cost yet (no receipt before this date), so it cannot go below zero.`)
        mv = need.times(a.rate).toDecimalPlaces(V).negated()
        mk = need.times(a.kgRate).toDecimalPlaces(K).negated()
        mu = need.times(a.uncShare).toDecimalPlaces(Q).negated()
      }
      qty = qty.plus(q)
      value = value.plus(mv)
      kg = kg.plus(mk)
      unc = unc.plus(mu)
    }
    if (!qty.isZero()) last = { rate: value.div(qty), kgRate: kg.div(qty), uncShare: unc.div(qty) }
    out.push({
      move_id: m.move_id,
      quantity: t(q, Q),
      value: t(mv, V),
      kg: mk === null ? null : t(mk, K),
      uncounted: t(mu, Q),
      correction_value: t(cv, V),
      correction_kg: t(ck, K),
      qty_after: t(qty, Q),
      value_after: t(value, V),
      kg_after: t(kg, K),
      uncounted_after: t(unc, Q),
      negative: qty.isNegative(),
    })
  }
  return out
}

/** The average cost and carbon per stock unit after a move (eight places); null when nothing is on hand. */
export function averages(v: Pick<Valued, 'qty_after' | 'value_after' | 'kg_after'>): { cost: string | null; kg: string | null } {
  const q = money(v.qty_after)!
  if (q.isZero() || v.value_after === null) return { cost: null, kg: null }
  return { cost: toDb(money(v.value_after)!.div(q)), kg: v.kg_after === null ? null : toDb(money(v.kg_after)!.div(q)) }
}
