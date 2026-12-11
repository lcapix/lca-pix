/**
 * Pricing from the plant's purchases, its pure half (lib/items/purchase-lines.ts): lines added up by item, a price only
 * where every line gives a quantity in one unit, the label naming the file, the item and the rows. Small worked lines (a
 * test of the arithmetic, not data); CC0015's own file is tests/journeys/purchase-prices.test.ts.
 */
import { describe, expect, it } from 'vitest'
import { normName as identityName } from '@/lib/items/identities'
import { normName, purchasedItems, purchaseLabel, purchaseLabelPrefix, purchasePrice, purchaseYear, rowsWords } from '@/lib/items/purchase-lines'

const line = (row: number, fields: Record<string, unknown>) => ({ ref: `buy.xlsx row ${row}`, fields: { date: '2023-03-01', account: '5000', ...fields } })

describe('purchasedItems', () => {
  it('adds each item up and prices it at the spend over the quantity, to 6 places half up', () => {
    const items = purchasedItems([
      line(4, { item: 'Aluminium  bar', quantity: 3, unit: 'kg', amount: 10 }),
      line(9, { item: 'aluminium bar', quantity: 3, unit: 'kg', amount: 10.01 }),
      line(5, { item: 'Cutting oil', amount: 55.5 }),
    ])
    expect(items.map((x) => [x.name, x.unit, x.quantity, x.amount, x.lines, x.rows, x.price, x.why])).toEqual([
      ['Aluminium  bar', 'kg', '6', '20.01', 2, [4, 9], '3.335', null],
      ['Cutting oil', null, null, '55.50', 1, [5], null, 'its lines give no quantity (bought by the dollar)'],
    ])
  })

  it('no price for mixed units, a line without a quantity, no item, or a zero quantity; a year keeps its own lines', () => {
    const why = (fields: Array<Record<string, unknown>>) => purchasedItems(fields.map((f, i) => line(i + 4, f)))[0].why
    expect(why([{ item: 'A', quantity: 1, unit: 'kg', amount: 1 }, { item: 'A', quantity: 1, unit: 'lb', amount: 1 }])).toBe('bought in more than one unit (kg, lb)')
    expect(why([{ item: 'A', quantity: 1, unit: 'kg', amount: 1 }, { item: 'A', amount: 1 }])).toBe('1 of its 2 lines give no quantity and unit')
    expect(why([{ amount: 1 }])).toBe('its lines name no item')
    expect(why([{ item: 'A', quantity: 1, unit: 'kg', amount: 1 }, { item: 'A', quantity: -1, unit: 'kg', amount: 1 }])).toBe('its quantities add up to zero')
    const two = [line(4, { item: 'A', quantity: 1, unit: 'kg', amount: 2 }), line(5, { item: 'A', quantity: 1, unit: 'kg', amount: 4, date: '2024-01-02' })]
    expect(purchasedItems(two, 2023).map((x) => [x.quantity, x.amount])).toEqual([['1', '2.00']])
    expect(purchasedItems(two).map((x) => [x.quantity, x.price])).toEqual([['2', '3']])
  })

  it('a line with no amount is in no price; given (or free, 0), it counts and the label names its row', () => {
    const asked = [line(4, { item: 'Box', quantity: 10, unit: 'kg', amount: 20 }), line(5, { item: 'Box', quantity: 10, unit: 'kg' })]
    expect(purchasedItems(asked).map((x) => [x.quantity, x.amount, x.rows, x.price, x.given])).toEqual([['10', '20.00', [4], '2', undefined]])
    const given = [asked[0], line(5, { item: 'Box', quantity: 10, unit: 'kg', amount: 30, amount_given: 'yes' })]
    const [box] = purchasedItems(given)
    expect([box.quantity, box.amount, box.rows, box.price, box.given]).toEqual(['20', '50.00', [4, 5], '2.5', [5]])
    expect(purchaseLabel('buy.xlsx', box, 2023)).toBe("buy.xlsx: Box, 20 kg for $50.00 in 2023, the year's spend / quantity (rows 4, 5; row 5 its amount as a person gave it)")
    const free = [asked[0], line(5, { item: 'Box', quantity: 10, unit: 'kg', amount: 0, amount_given: 'yes' })]
    expect(purchasedItems(free).map((x) => [x.quantity, x.amount, x.price])).toEqual([['20', '20.00', '1']])
  })

  it('keys names as item_identities does', () => {
    for (const s of ['  Corrugated   box ', 'CORRUGATED BOX', 'Stainless 304\tmesh']) expect(normName(s)).toBe(identityName(s))
  })
})

describe('the price and its label', () => {
  const [it0] = purchasedItems(Array.from({ length: 12 }, (_, i) => line(4 + 22 * i, { item: 'Aluminium frame stock', quantity: 1140, unit: 'kg', amount: 7143.58 })))
  it('names the file, the item, what was bought for what, and the rows; the price is in force from the year', () => {
    const label = purchaseLabel('buy.xlsx', it0, 2023)
    expect(label).toBe("buy.xlsx: Aluminium frame stock, 13,680 kg for $85,722.96 in 2023, the year's spend / quantity (rows 4, 26, 48, 70, 92, 114, 136, 158, 180, 202, 224, 246)")
    expect(label.startsWith(purchaseLabelPrefix('buy.xlsx', 'Aluminium frame stock'))).toBe(true)
    expect(purchasePrice('buy.xlsx', it0, 2023)).toEqual({ value: '6.266298', perUnit: 'kg', validFrom: '2023-01-01', source: { label, kind: 'record', year: 2023 } })
  })
  it('keeps the rows in words when they fit, else the first, the last and how many; the label fits its column', () => {
    expect(rowsWords([7])).toBe('row 7')
    expect(rowsWords([4, 26, 48], 10)).toBe('rows 4 to 48 (3 lines)')
    const long = { ...it0, name: 'x'.repeat(200) }
    expect(purchaseLabel('buy.xlsx', long, 2023).length).toBeLessThanOrEqual(255)
  })
  it("the year is the reading's own, else the year of its first line", () => {
    expect([purchaseYear({ year: '2023' }), purchaseYear({ period_start: '2022-07-01' }), purchaseYear({})]).toEqual([2023, 2022, null])
  })
})
