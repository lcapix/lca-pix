/**
 * R3 months (doc 14, the amendment): the first forecast year month by month from production, against the hand work
 * (research/v2/redesign/answer-sets/r3-months: r3-months-hand.py and its output).
 *
 * CC0015 is built from empty as at R2 and R3, with its 2023 energy posted as the simulated monthly bill log (D1's monthly
 * split, tagged) in place of the ITAC record. Held at 2023's units, each 2026 month is 2023's bill again and the months
 * add to R3's 2026; with product 1 planned at 50,160 for 2026 (simulated), the steps move and the base load does not.
 * The second company (the Odoo demo, no bills) gives months from its dated manufacturing orders, the steps alone.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { company, request } from './support'
import { withBooks } from '@/lib/ledger/books'
import { mapState } from '@/lib/agent/plant-map'
import { setDriver } from '@/lib/plant/edit'
import { buildCC0015, call, CORPUS, ok, onMap, P1 } from './cc0015'

const AS_OF = { asOf: '2026-12-08' }
// The hand work is as of 2026-12-08, so the test's clock is that day (Date only; timers stay real). The app dates a saved
// version by today in UTC, so a run after 7 pm in North Carolina saved the next day's versions, not yet in force on the
// day the forecast is asked about, and the products' steps went unread.
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-08T17:00:00Z') }) })
afterAll(() => { vi.useRealTimers() })
const SETS = path.resolve(CORPUS, '..', 'research', 'v2', 'redesign', 'answer-sets')
const PLAN = JSON.parse(readFileSync(path.join(SETS, 'r3-months', 'r3-months-plan-simulated.json'), 'utf8'))
// The hand work's two month tables (r3-months-hand.out.txt): A held at 2023's units, B with the months plan.
const HAND = (() => {
  const text = readFileSync(path.join(SETS, 'r3-months', 'r3-months-hand.out.txt'), 'utf8')
  const table = (from: string) => text.split(from)[1].split('\n').filter((l) => /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|12 months) \|/.test(l)).slice(0, 13).map((l) => l.split(' | '))
  return { A: table('== A'), B: table('== B') }
})()
const shownMonths = (fc: any) => [...fc.months.map((m: any) => [m.month, m.kwh, m.mmbtu, m.cost, m.kg]), ['12 months', fc.total.kwh, fc.total.mmbtu, fc.total.cost, fc.total.kg]]

describe('R3 months: the first forecast year month by month', () => {
  it('CC0015 with monthly bills: 2026 month by month as the hand work, adding to the year; a plan moves the steps and not the base load', { timeout: 300_000 }, async () => {
    const ctx = await company('R3 months CC0015')
    const { p1 } = await buildCC0015(ctx, undefined, 'CC0015-bills-monthly-simulated.xlsx')
    const forecast = async () => ok(await call(ctx, 'GET', '/forecast', undefined, AS_OF))

    // 1. Held at 2023's units: the months are 2023's bills, and add to R3's 2026.
    let fc = await forecast()
    expect(fc.mode).toBe('production')
    expect(fc.rests).toMatch(/plus the base load from 2023's bills \(24 bills, 2023-01-01 to 2023-12-31\)/)
    expect(shownMonths(fc)).toEqual(HAND.A)
    expect([fc.rows[0].kwh, fc.rows[0].cost.reference, fc.rows[0].kg]).toEqual(['1925687.00', '245070.17', '960300.890'])
    expect(fc.months.every((m: any) => m.missing === null && m.from === `the steps, plus ${m.month} 2023's base load`)).toBe(true)
    expect(fc.monthsRule).toMatch(/^2026 month by month: each product's units for the year spread as 2023's production records spread them/)
    expect(fc.rule).toContain(fc.monthsRule)
    expect(fc.noMonths).toBeUndefined()
    // The production log gives each product's year, not its months: by days, and the screen says so.
    expect(fc.production.products.map((p: any) => p.spread)).toEqual(["by the days in each month: 2023's production records give its year, not its months", "by the days in each month: 2023's production records give its year, not its months"])
    // The base load a year is R3's (the monthly bills add to the annual record's).
    const base = (what: string) => fc.production.base.find((b: any) => b.what === what)
    expect([base('electricity').quantity, base('electricity').cost, base('natural gas').cost]).toEqual(['1134071', '85389.69', '102130.00'])

    // 2. Product 1 planned at 50,160 for 2026 (simulated): its steps move by month; the months add to the year row.
    const plan = PLAN.plans.map((x: any) => ({ product: x.product === P1 ? p1 : x.product, year: x.year, units: x.units }))
    ok(await call(ctx, 'POST', '/forecast/plans', { plans: plan, kind: PLAN.kind, source: PLAN.source }))
    fc = await forecast()
    expect(shownMonths(fc)).toEqual(HAND.B)
    expect([fc.rows[0].units, fc.rows[0].kwh, fc.rows[0].cost.reference, fc.rows[0].kg]).toEqual(['80560', HAND.B[12][1], HAND.B[12][3], HAND.B[12][4]])
  })

  it('CC0015 with its annual record: years only, and the screen says why', { timeout: 300_000 }, async () => {
    const ctx = await company('R3 months CC0015 annual')
    await buildCC0015(ctx)
    const fc = ok(await call(ctx, 'GET', '/forecast', undefined, AS_OF))
    expect(fc.months).toBeNull()
    expect(fc.noMonths).toMatch(/^electricity bill .+ covers 365 days, so the bills give 2023's year and not its months$/)
    expect(fc.rule).toContain(`By the year, with no months: ${fc.noMonths}.`)
    expect(fc.production.products.every((p: any) => p.spread === null)).toBe(true)
  })

  it('the second company (the Odoo demo, no bills): months from its dated manufacturing orders, the steps alone', { timeout: 300_000 }, async () => {
    const ctx = await company('R3 months Odoo')
    const dir = path.join(CORPUS, 'erp-odoo')
    const id: Record<string, string> = {}
    for (const f of ['bills_of_materials.csv', 'operations.csv', 'work_centers.csv', 'products.csv', 'manufacturing_orders.csv']) {
      id[f] = ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(dir, f)), name: f } })).files?.[0]?.id ?? ok(await call(ctx, 'GET', '/files')).files.find((x: any) => x.name === f).id
      const one = ok(await call(ctx, 'GET', `/files/${id[f]}`))
      if (one.result.asked.length) ok(await call(ctx, 'POST', `/files/${id[f]}/answers`, { answers: Object.fromEntries(one.result.asked.map((q: any) => [q.code, q.proposed])) }))
    }
    ok(await call(ctx, 'POST', '/products', { from: 'odoo', boms: id['bills_of_materials.csv'], operations: id['operations.csv'], workCentres: id['work_centers.csv'], items: id['products.csv'] }))
    const table = ok(await call(ctx, 'GET', '/products')).products.find((p: any) => p.name === 'Table')
    const plant = (await withBooks(ctx.userId, ctx.orgId, (conn) => mapState(conn, ctx.orgId)) as any).plant
    const assembly1 = Number(plant.places.find((x: any) => x.name === 'Assembly 1').id)
    await onMap(ctx, (conn, library) => setDriver(conn, ctx.orgId, ctx.userId, assembly1, { basis: 'hour', label: 'Bench power', itemId: 'electricity', quantity: '1.5', unit: 'kWh', source: 'SIMULATED (R2 gate, second company): a centre power no export gives', sourceKind: 'simulated' }, library))
    ok(await call(ctx, 'POST', '/forecast/plans', { plans: [{ product: table.id, year: 2026, units: '100' }], kind: 'simulated', source: 'R3 gate, second company' }))
    const fc = ok(await call(ctx, 'GET', '/forecast', undefined, AS_OF))
    expect(fc.mode).toBe('production')
    expect(fc.production.billed).toBe(false)
    // With no bills, the reporting year is the orders' (2026). At 1.5 kWh an hour of Assembly 1: a Drawer 1 h and 3 h
    // (6 kWh), a Table 2 h and its top's 1 h (4.5 kWh).
    expect(fc.production.reportingYear).toBe(2026)
    const product = (name: string) => fc.production.products.find((p: any) => p.name === name)
    expect(product('Drawer').drivers.map((d: string) => d.split(': ')[1].split(' (')[0])).toEqual(['1.5 kWh a piece', '4.5 kWh a piece'])
    expect(product('Table').drivers.map((d: string) => d.split(': ')[1].split(' (')[0])).toEqual(['1.5 kWh a piece', '3 kWh a piece'])
    expect([product('Drawer').spread, product('Table').spread]).toEqual(["by the dates on 2026's production records", 'by the days in each month: no units made in 2026'])
    // The orders (done or confirmed; the draft Table is no job): Drawers 5 on 28 Oct, 3 on 4 Nov, 5 on 11 Nov, held at
    // those 13 in 2026; the Table Top made on 11 Nov is no product here (it shares a base load only, and there is none).
    // The 100 Tables planned spread by days.
    expect(product('Drawer').made).toBe('13')
    const days = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    const hand = days.map((d, i) => new Decimal(100).times(d).div(365).times('4.5').plus(i === 9 ? 5 * 6 : i === 10 ? 8 * 6 : 0))
    expect(fc.months.map((m: any) => m.kwh)).toEqual(hand.map((x) => x.toDecimalPlaces(2).toFixed(2)))
    expect(fc.months.every((m: any) => m.from === 'the steps only (no bills)' && m.mmbtu === '0.000')).toBe(true)
    expect([fc.total.kwh, fc.rows[0].kwh]).toEqual(['528.00', '528.00'])
    expect(fc.monthsRule).toMatch(/with no base load \(there are no bills\)/)
  })
})
