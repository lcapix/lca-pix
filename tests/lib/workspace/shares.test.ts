/**
 * LNK-1: the shares are pure (lib/workspace/shares.ts): a whole split by a key into products and a named remainder that
 * add up to the whole, to the cent and the gram.
 *
 * Several products are checked on the Odoo workbook by hours (checklist Stage 4, "Several products"): a work centre's
 * logged productive time at its cost per hour is the whole; each product's share is its routed minutes there (operation
 * minutes x units on its orders); the logged minutes the routings do not explain are the remainder. The figures come
 * from the workbook's own tabs (corpus/erp-odoo/odoo-demo-exports-as-tabs.xlsx, real Odoo demo exports):
 *   Assembly 1, $33.56/h, 4,320 min logged = $2,416.32; Drill 1, $31.34/h, 2,880 min = $1,504.32.
 *   Done orders (the ties' rule, happy path 7): Drawer 13 units x (60 + 180) = 3,120 min at Assembly 1, 13 x 30 = 390
 *     at Drill 1; the remainders are the ties' own "not explained", $671.20 and $1,300.61.
 *   Done and confirmed orders: Table Top's confirmed order (1 unit x 60 min) joins the Drawer at Assembly 1, so two
 *     products share it. The records do not say whether that order's time falls inside the logged window (it starts
 *     after the log): it is counted here to check the split with several products, not as a claim about the plant.
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import XLSX from 'xlsx'
import { apportion, splitByKey, splitMade } from '@/lib/workspace/shares'

const D = (x: Decimal.Value) => new Decimal(x)
const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(process.cwd(), '..', 'corpus')
const BOOK = path.join(CORPUS, 'erp-odoo', 'odoo-demo-exports-as-tabs.xlsx')

function odoo() {
  const wb = XLSX.read(readFileSync(BOOK))
  const tab = (n: string) => XLSX.utils.sheet_to_json<Record<string, any>>(wb.Sheets[n], { defval: null })
  const rate = new Map(tab('work_centers').map((r) => [String(r['Work Center']), D(r['Cost per hour'])]))
  const logged = new Map<string, Decimal>()
  for (const r of tab('work_center_time_logs')) if (r['Loss Reason/Category'] === 'Productive') logged.set(r['Work Center'], (logged.get(r['Work Center']) ?? D(0)).plus(r.Duration))
  const ops = tab('operations')
  const orders = tab('manufacturing_orders')
  /** Routed minutes per product at a centre over the orders in the given states. */
  const routed = (centre: string, states: string[]) => {
    const by = new Map<string, Decimal>()
    for (const o of orders.filter((x) => states.includes(String(x.State)))) {
      const product = String(o['Bill of Material/Product/Name'])
      const minutes = ops.filter((x) => x['Bill of Material/Product/Name'] === product && x['Work Center/Work Center'] === centre).reduce((a, x) => a.plus(x['Manual Duration']), D(0))
      if (minutes.gt(0)) by.set(product, (by.get(product) ?? D(0)).plus(minutes.times(o['Quantity To Produce'])))
    }
    return [...by.entries()].map(([name, quantity]) => ({ name, itemId: null, quantity, unit: 'min' }))
  }
  const split = (centre: string, states: string[]) => {
    const whole = { cost: logged.get(centre)!.div(60).times(rate.get(centre)!), kg: D(0) }
    const parts = routed(centre, states)
    const rest = logged.get(centre)!.minus(parts.reduce((a, p) => a.plus(p.quantity), D(0)))
    return { whole, lines: splitByKey(whole, parts, { quantity: rest, reason: `logged at ${centre} and not explained by the orders' routings (losses, set-up, other work)`, unit: 'min', keyed: true }) }
  }
  return { split }
}
const shown = (lines: ReturnType<typeof splitByKey>) => lines.map((l) => [l.name ?? 'remainder', l.keyQuantity, l.cost.toFixed(2)])
const adds = (lines: ReturnType<typeof splitByKey>) => lines.reduce((a, l) => a.plus(l.cost), D(0)).toFixed(2)

describe.skipIf(!existsSync(BOOK))('a work centre shared by hours (the Odoo workbook)', () => {
  it("done orders, the ties' rule: the Drawer's routed minutes, and the ties' own not-explained as the remainder", () => {
    const { split } = odoo()
    const a = split('Assembly 1', ['Done']), d = split('Drill 1', ['Done'])
    expect([a.whole.cost.toFixed(2), shown(a.lines), adds(a.lines)]).toEqual(['2416.32', [['Drawer', '3120', '1745.12'], ['remainder', '1200', '671.20']], '2416.32'])
    expect([d.whole.cost.toFixed(2), shown(d.lines), adds(d.lines)]).toEqual(['1504.32', [['Drawer', '390', '203.71'], ['remainder', '2490', '1300.61']], '1504.32'])
  })

  it('two products at one centre: shares by hours plus the remainder add up to the centre, to the cent', () => {
    const { split } = odoo()
    const a = split('Assembly 1', ['Done', 'Confirmed'])
    // 4,320 min at $33.56/h: Drawer 3,120 min = 52 h, Table Top 60 min = 1 h, 1,140 min = 19 h left.
    expect(shown(a.lines)).toEqual([['Drawer', '3120', '1745.12'], ['Table Top', '60', '33.56'], ['remainder', '1140', '637.64']])
    expect(adds(a.lines)).toBe('2416.32')
  })
})

describe('the made key (units made at a place in a year)', () => {
  const bills = { cost: D('396500.00'), kg: D('1207256.899') }

  it('one product takes the whole place; its remainder is zero and says why', () => {
    const lines = splitMade('Main site', 2026, bills, [{ name: 'Carpet Underlay', itemId: 7, quantity: D(140400), unit: 'thousand feet' }])
    expect(lines.map((l) => [l.name, l.keyQuantity, l.keyUnit, l.cost.toFixed(2), l.kg.toFixed(3)])).toEqual([
      ['Carpet Underlay', '140400', 'thousand feet', '396500.00', '1207256.899'], [null, null, null, '0.00', '0.000'],
    ])
    expect(lines[1].reason).toMatch(/^nothing left: Carpet Underlay is the one product made at Main site in 2026/)
  })

  it('several products in one unit share by units, to the cent and the gram (largest remainder, never a lost cent)', () => {
    const lines = splitMade('Main site', 2026, { cost: D('100.00'), kg: D('1.000') }, [
      { name: 'A', itemId: 1, quantity: D(1), unit: 'kg' }, { name: 'B', itemId: 2, quantity: D(1), unit: 'kg' }, { name: 'C', itemId: 3, quantity: D(1), unit: 'kg' },
    ])
    expect(lines.map((l) => [l.name, l.cost.toFixed(2), l.kg.toFixed(3)])).toEqual([['A', '33.34', '0.334'], ['B', '33.33', '0.333'], ['C', '33.33', '0.333'], [null, '0.00', '0.000']])
  })

  it('forced red: units that differ are never added; all of it is the remainder, and it says why', () => {
    const lines = splitMade('Main site', 2026, bills, [{ name: 'Mats', itemId: 1, quantity: D(10), unit: 'pieces' }, { name: 'Underlay', itemId: 2, quantity: D(5), unit: null }])
    expect(lines.map((l) => [l.name, l.cost.toFixed(2)])).toEqual([[null, '396500.00']])
    expect(lines[0].reason).toMatch(/units that differ \(pieces, no unit\), and units that differ cannot be added/)
  })

  it('apportion keeps the sign and adds up exactly', () => {
    const parts = apportion(D('-0.10'), [D(1), D(1), D(1)], 2)
    expect(parts.map((p) => p.toFixed(2))).toEqual(['-0.04', '-0.03', '-0.03'])
    expect(parts.reduce((a, p) => a.plus(p), D(0)).toFixed(2)).toBe('-0.10')
  })
})
