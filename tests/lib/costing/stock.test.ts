// Moving-average stock (lib/costing/stock.ts) against Odoo's published AVCO
// example (Odoo 18 documentation, Inventory valuation configuration, "Costing
// method", read 2026-10-23): receive 8 for $10/unit, receive 4 for $16/unit,
// deliver 10, receive 2 for $6/unit; unit cost $10, $12, $12, $9; inventory
// value $80, $144, $24, $36. Negative stock follows ERPNext's moving average
// (erpnext/stock/stock_ledger.py, get_moving_average_values, read 2026-10-23):
// a receipt into stock at or below zero resets the rate to its own.
//
// Carbon goes through the same arithmetic as cost: the tests give each
// receipt kg CO2e equal to its dollars, so the carbon columns must equal the
// cost columns at every step. No factor is invented; a real lot's carbon (a
// supplier's figure) waits on a real plant's receipts.
import { describe, expect, it } from 'vitest'
import { averages, valueMoves, type MoveIn } from '@/lib/costing/stock'

const odoo: MoveIn[] = [
  { move_id: 1, kind: 'receipt', quantity: '8', value: '80.00', kg: '80' },
  { move_id: 2, kind: 'receipt', quantity: '4', value: '64.00', kg: '64' },
  { move_id: 3, kind: 'issue', quantity: '-10' },
  { move_id: 4, kind: 'receipt', quantity: '2', value: '12.00', kg: '12' },
]

describe("Odoo's AVCO example", () => {
  const v = valueMoves(odoo, { allowNegative: false })

  it('unit cost $10, $12, $12, $9; inventory value $80, $144, $24, $36; on hand 8, 12, 2, 4', () => {
    expect(v.map((x) => averages(x).cost)).toEqual(['10.00000000', '12.00000000', '12.00000000', '9.00000000'])
    expect(v.map((x) => x.value_after)).toEqual(['80.00', '144.00', '24.00', '36.00'])
    expect(v.map((x) => x.qty_after)).toEqual(['8.000000', '12.000000', '2.000000', '4.000000'])
  })

  it('the delivery takes -10 x $12', () => {
    expect(v[2].value).toBe('-120.00')
  })

  it('carbon averages exactly as cost does', () => {
    expect(v.map((x) => x.kg_after)).toEqual(['80.000', '144.000', '24.000', '36.000'])
    expect(v.map((x) => averages(x).kg)).toEqual(['10.00000000', '12.00000000', '12.00000000', '9.00000000'])
    expect(v[2].kg).toBe('-120.000')
  })
})

describe('uncounted carbon is flagged, never zero', () => {
  it("a receipt with no carbon: its quantity is uncounted, and leaves in proportion with the counted share's carbon", () => {
    const v = valueMoves([{ ...odoo[0] }, { ...odoo[1], kg: null }, { ...odoo[2] }], { allowNegative: false })
    expect(v[1]).toMatchObject({ kg: null, uncounted: '4.000000', uncounted_after: '4.000000', kg_after: '80.000' })
    // 10 of 12 leave: 10 x 4/12 of them have no carbon; the carbon that leaves is 10 x 80/12.
    expect(v[2]).toMatchObject({ uncounted: '-3.333333', kg: '-66.667', value: '-120.00' })
    expect(v[2].uncounted_after).toBe('0.666667')
  })
})

describe('below zero (ERPNext)', () => {
  it('refused unless the organisation allows it, saying by how much', () => {
    expect(() => valueMoves([odoo[0], { move_id: 2, kind: 'issue', quantity: '-10' }], { allowNegative: false })).toThrow(/short by 2\.000000/)
  })

  it('allowed: the issue takes the average and is flagged; the next receipt resets to its own rate and the reset is its own correction', () => {
    const v = valueMoves([odoo[0], { move_id: 2, kind: 'issue', quantity: '-10' }, { move_id: 3, kind: 'receipt', quantity: '4', value: '64.00', kg: '64' }], { allowNegative: true })
    expect(v[1]).toMatchObject({ value: '-100.00', qty_after: '-2.000000', value_after: '-20.00', negative: true })
    // 2 on hand at $16: $32. The two issued short cost $16, not $10: $12 more, to stock adjustments.
    expect(v[2]).toMatchObject({ value: '64.00', qty_after: '2.000000', value_after: '32.00', correction_value: '-12.00', correction_kg: '-12.000', negative: false })
  })

  it('an outflow from nothing, with no receipt before it, is refused even when allowed', () => {
    expect(() => valueMoves([{ move_id: 1, kind: 'issue', quantity: '-1' }], { allowNegative: true })).toThrow(/no cost yet/)
  })
})

describe('zero is not positive', () => {
  it('a receipt of nothing is refused (decimal.js counts zero as positive; the chain does not)', () => {
    expect(() => valueMoves([{ move_id: 1, kind: 'receipt', quantity: '0', value: '0.00', kg: null }], { allowNegative: false })).toThrow(/brings stock in/)
  })
})

describe('the cents stay with the stock', () => {
  it('$10.00 for three leaves as $3.33, then $3.34 ($6.67 for two, $3.335 rounded half up), then all that is left', () => {
    const v = valueMoves(
      [
        { move_id: 1, kind: 'receipt', quantity: '3', value: '10.00', kg: null },
        { move_id: 2, kind: 'issue', quantity: '-1' },
        { move_id: 3, kind: 'scrap', quantity: '-1' },
        { move_id: 4, kind: 'issue', quantity: '-1' },
      ],
      { allowNegative: false },
    )
    expect(v.slice(1).map((x) => x.value)).toEqual(['-3.33', '-3.34', '-3.33'])
    expect(v[3]).toMatchObject({ value_after: '0.00', qty_after: '0.000000', uncounted_after: '0.000000' })
  })
})

describe('counts', () => {
  it("a count names the shelf; the move is the difference at the chain's average", () => {
    const v = valueMoves([...odoo, { move_id: 5, kind: 'count', quantity: '0', counted: '1' }], { allowNegative: false })
    expect(v[4]).toMatchObject({ quantity: '-3.000000', value: '-27.00', qty_after: '1.000000', value_after: '9.00' })
  })
  it('a count that finds stock before any receipt has no cost to take', () => {
    expect(() => valueMoves([{ move_id: 1, kind: 'count', quantity: '0', counted: '5' }], { allowNegative: false })).toThrow(/enter it as a receipt/)
  })
  it('a count that matches the shelf moves nothing', () => {
    const v = valueMoves([...odoo, { move_id: 5, kind: 'count', quantity: '0', counted: '4' }], { allowNegative: false })
    expect(v[4]).toMatchObject({ quantity: '0.000000', value: '0.00', value_after: '36.00' })
  })
})

describe("a customer's material", () => {
  it('tracked in and out, never valued, never below what the customer delivered', () => {
    const moves: MoveIn[] = [
      { move_id: 1, kind: 'customer_in', quantity: '5' },
      { move_id: 2, kind: 'customer_out', quantity: '-3' },
    ]
    const v = valueMoves(moves, { allowNegative: true, customerOwned: true })
    expect(v.map((x) => [x.qty_after, x.value, x.kg])).toEqual([['5.000000', null, null], ['2.000000', null, null]])
    expect(() => valueMoves([...moves, { move_id: 3, kind: 'customer_out', quantity: '-3' }], { allowNegative: true, customerOwned: true })).toThrow(/short by 1\.000000/)
    expect(() => valueMoves([{ move_id: 1, kind: 'receipt', quantity: '1', value: '1.00' }], { allowNegative: false, customerOwned: true })).toThrow(/only comes in from and goes back/)
  })
})
