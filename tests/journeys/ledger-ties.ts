/**
 * The Site ledger's tie, whatever the state (tests/journeys/site-ledger.test.ts, purchase-prices.test.ts): the four
 * landings are the base to the cent, each part adds up, nothing has no line.
 */
import Decimal from 'decimal.js'
import { expect } from 'vitest'

const D = (x: Decimal.Value) => new Decimal(x)
const sum = (xs: Decimal.Value[]) => xs.reduce<Decimal>((a, x) => a.plus(x), D(0))
export const landing = (l: any, k: string) => l.landings.find((x: any) => x.key === k).amount as string

export function ties(l: any) {
  expect(sum(l.landings.map((x: any) => x.amount)).toFixed(2), 'the four landings are the base').toBe(l.base.amount)
  expect(landing(l, 'products')).toBe(l.products.amount)
  expect(sum(l.products.rows.map((r: any) => r.total)).toFixed(2), 'the products one by one add up').toBe(l.products.amount)
  for (const r of l.products.rows) expect(sum([...r.places.map((x: any) => x.amount), r.carried, r.share, r.parts]).toFixed(2), r.product).toBe(r.total)
  expect(landing(l, 'unused')).toBe(l.unused.amount)
  expect(sum(l.unused.places.map((p: any) => p.amount)).toFixed(2)).toBe(l.unused.amount)
  // Materials: the lines placed in the parts are its total; the parts the products used at the purchases' prices and
  // what is left are that total; with parts priced from purchases, what is left is its named lines.
  expect(landing(l, 'materials')).toBe(l.materials.amount)
  expect(sum(l.materials.lines.map((x: any) => x.amount)).toFixed(2)).toBe(l.materials.total)
  expect(D(l.materials.inProducts).plus(l.materials.amount).toFixed(2)).toBe(l.materials.total)
  expect(sum(l.materials.parts.map((x: any) => x.used)).toFixed(2), 'the parts used are what reaches the products').toBe(l.materials.inProducts)
  expect(sum(l.products.rows.map((r: any) => r.parts)).toFixed(2), 'the products one by one carry the parts used').toBe(l.materials.inProducts)
  for (const x of l.materials.parts) expect(D(x.bought).minus(x.used).toFixed(2), x.item).toBe(x.left)
  if (l.materials.parts.length) expect(sum(l.materials.left.map((x: any) => x.amount)).toFixed(2), 'what is left is its lines').toBe(l.materials.amount)
  else expect(l.materials.inProducts).toBe('0.00')
  expect(sum(l.notPlaced.lines.map((x: any) => x.amount)).toFixed(2), 'not placed is its named lines').toBe(l.notPlaced.amount)
  // Every dollar has a line: none is left that the ledger cannot name.
  expect(l.notPlaced.lines.filter((x: any) => !x.named), JSON.stringify(l.notPlaced.lines)).toEqual([])
  expect(l.tied).toBe(true)
  // The places and pools pass on what they take in: to the products, unused, or not placed.
  for (const p of l.pots) expect(sum([p.products, p.unused, p.notPlaced]).toFixed(2), p.pot).toBe(D(p.in).toFixed(2))
  if (l.base.from === 'accounts') {
    // Every line of the profit and loss is listed with where it goes, and those in making are the base.
    expect(sum(l.lines.filter((x: any) => x.inMaking).map((x: any) => x.amount)).toFixed(2), 'the lines in making are the base').toBe(l.base.amount)
    for (const x of l.lines) expect([x.goesTo, x.landsIn].every((w: string) => w.length > 0), JSON.stringify(x)).toBe(true)
  }
}
