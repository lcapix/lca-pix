/**
 * R3 gate (doc 14): the forecast from production on the base plant CC0015, against the hand work
 * (research/v2/redesign/answer-sets/r3-forecast: r3-hand.py, its output, and the simulated plan it reads).
 *
 * The plant is built from empty as at R2 (tests/journeys/cc0015.ts). Before any plan, every year is held at 2023's units
 * made, so the first year is 2023's bills again; then the simulated plan (D1: made up to test the arithmetic, tagged) is
 * saved as a person saves it, and every year's energy, each product's figures a piece and what the products come to
 * are read back. The plan keeps its history; the second company (the Odoo demo, no bills) forecasts from its plan alone.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { company, query, request } from './support'
import { withBooks } from '@/lib/ledger/books'
import { mapState } from '@/lib/agent/plant-map'
import { setDriver } from '@/lib/plant/edit'
import { buildCC0015, call, CORPUS, ok, onMap, P1, P2 } from './cc0015'

const AS_OF = { asOf: '2026-12-08' }
// The hand work is as of 2026-12-08, so the test's clock is that day (Date only; timers stay real). The app dates a saved
// version by today in UTC, so a run after 7 pm in North Carolina saved the next day's versions, not yet in force on the
// day the forecast is asked about, and the products' steps went unread.
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-08T17:00:00Z') }) })
afterAll(() => { vi.useRealTimers() })
const PLAN = JSON.parse(readFileSync(path.resolve(CORPUS, '..', 'research', 'v2', 'redesign', 'answer-sets', 'r3-forecast', 'r3-plan-simulated.json'), 'utf8'))

// The hand work (r3-hand.out.txt): each year's energy, each product a piece, and what the products come to.
type Year = { units: string; kwh: string; ref: string; low: string; high: string; kg: string; p1: [string, string, string]; p2: [string, string, string]; all: [string, string]; base: string; rates: string }
const HAND: Record<number, Year> = {
  2026: { units: '76000', kwh: '1925687.00', ref: '245070.17', low: '245070.17', high: '245070.17', kg: '960300.890', p1: ['45600', '15.277734', '13.818967'], p2: ['30400', '21.682918', '16.771071'], all: ['1355825.37', '1139985.435'], base: '187519.69', rates: '1110755.20' },
  2027: { units: '80560', kwh: '1965267.80', ref: '238258.06', low: '219736.94', high: '266639.79', kg: '970948.296', p1: ['50160', '15.022765', '13.262348'], p2: ['30400', '21.414774', '16.214453'], all: ['1404551.02', '1158158.757'], base: '180353.47', rates: '1166292.96' },
  2028: { units: '80000', kwh: '2002071.00', ref: '238327.05', low: '215285.43', high: '294903.77', kg: '980848.516', p1: ['40000', '15.011105', '13.327287'], p2: ['40000', '21.395404', '16.279392'], all: ['1456260.38', '1184267.149'], base: '179400.55', rates: '1217933.33' },
  2029: { units: '76000', kwh: '1925687.00', ref: '237934.02', low: '211214.31', high: '308564.89', kg: '960300.890', p1: ['45600', '15.190942', '13.818967'], p2: ['30400', '21.578363', '16.771071'], all: ['1348689.22', '1139985.435'], base: '183623.63', rates: '1110755.20' },
  2030: { units: '76000', kwh: '1925687.00', ref: '251195.64', low: '214973.29', high: '318514.49', kg: '960300.890', p1: ['45600', '15.362874', '13.818967'], p2: ['30400', '21.756703', '16.771071'], all: ['1361950.84', '1139985.435'], base: '195716.36', rates: '1110755.20' },
}

const matches = (fc: any, y: number) => {
  const h = HAND[y]
  const r = fc.rows.find((x: any) => x.year === y)
  expect(r, `row ${y}`).toBeTruthy()
  expect([r.units, r.kwh, r.mmbtu, r.cost.reference, r.cost.low, r.cost.high, r.kg], `${y} energy`).toEqual([h.units, h.kwh, '8327.000', h.ref, h.low, h.high, h.kg])
  const py = fc.production.years.find((x: any) => x.year === y)
  const one = (name: string) => { const x = py.products.find((p: any) => p.name === name); return [x.units, x.cost, x.kg] }
  expect(one(P1), `${y} ${P1}`).toEqual(h.p1)
  expect(one(P2), `${y} ${P2}`).toEqual(h.p2)
  expect([py.all.cost, py.all.kg, py.all.energy, py.all.base, py.all.rates, py.all.rest], `${y} the products`).toEqual([h.all[0], h.all[1], h.ref, h.base, h.rates, '0.00'])
}

describe('R3 gate: the forecast from production', () => {
  it('CC0015: held years are 2023 again; the simulated plan moves each year as the hand work does; the plan keeps its history', { timeout: 300_000 }, async () => {
    const ctx = await company('R3 forecast CC0015')
    const { p1, p2 } = await buildCC0015(ctx)
    const forecast = async () => ok(await call(ctx, 'GET', '/forecast', undefined, AS_OF))

    // 1. No plan yet: every year held at 2023's units made; the first year is 2023's bills, as the forecast from the
    //    bills gave it (2023's year over its 365 days, times 2026's 365).
    let fc = await forecast()
    expect(fc.mode).toBe('production')
    expect(fc.notFromProduction).toBeUndefined()
    expect(fc.year).toBe(2026)
    matches(fc, 2026)
    expect(fc.rows.map((r: any) => r.units)).toEqual(['76000', '76000', '76000', '76000', '76000'])
    expect(fc.production.held).toEqual({ cost: '187519.69', of: '245070.17', percent: '76.5' })
    expect(fc.months).toBeNull()

    // 2. Every input named: units and where they come from, the drivers per piece with their places, the base load.
    const named = (id: string) => fc.production.products.find((x: any) => x.id === id)
    expect(named(p1).made).toBe('45600')
    expect(named(p1).drivers).toEqual(['Machining, Machine power: 8.68 kWh a piece (43.4 kWh an hour x 0.2 h of its step)'])
    expect(named(p2).drivers).toEqual(['Machining, Machine power: 13.02 kWh a piece (43.4 kWh an hour x 0.3 h of its step)'])
    expect(named(p1).rates).toEqual(['Machining, Machinist: $5.276 a piece, held', 'Assembly and test, Assembler: $6.903333 a piece, held'])
    expect(named(p1).own).toEqual({ cost: '12.810369', kg: '3.985377', rates: '12.179333' })
    const base = (what: string) => fc.production.base.find((b: any) => b.what === what)
    expect([base('electricity').quantity, base('electricity').cost, base('electricity').kg]).toEqual(['1134071', '85389.69', '305069.993'])
    expect([base('natural gas').quantity, base('natural gas').cost, base('natural gas').kg]).toEqual(['8327', '102130.00', '442282.776'])
    expect(base('electricity').standing.labels).toEqual(['Lighting'])
    expect(new Decimal(base('electricity').gap).toFixed()).toBe('932184')
    expect(fc.rests).toBe("From production: each product's units (planned, or held at 2023's units made) times what one takes from its places, plus the base load from 2023's bills (2 bills, 2023-01-01 to 2023-12-31).")
    expect(fc.rule).toMatch(/held at that each year/)
    expect(fc.prices).toMatch(/Rates \(people's time\), parts and other inputs stay at today's prices/)

    // 3. The simulated plan, saved as a person saves it (one Save, the figures' source and kind with it).
    const ids: Record<string, string> = { [P1]: p1, [P2]: p2 }
    const plans = PLAN.plans.map((x: any) => ({ product: ids[x.product], year: x.year, units: x.units }))
    const saved = ok(await call(ctx, 'POST', '/forecast/plans', { plans, kind: PLAN.kind, source: PLAN.source }))
    expect(saved.changed).toBe(3)
    fc = await forecast()
    for (const y of [2026, 2027, 2028, 2029, 2030]) matches(fc, y)
    const y27 = fc.production.years.find((x: any) => x.year === 2027).products
    expect(y27.map((x: any) => [x.name, x.from])).toEqual([[P1, 'planned: R3 gate, simulated volumes (simulated)'], [P2, "held at 2023's units made"]])
    const rows = await query(ctx, `SELECT plan_year, quantity::text AS q, unit, source_kind, ended_at FROM production_plans WHERE org_id = ? ORDER BY plan_id`, [ctx.orgId])
    expect(rows.map((r: any) => [r.plan_year, new Decimal(r.q).toFixed(), r.source_kind, r.ended_at])).toEqual([[2027, '50160', 'simulated', null], [2028, '40000', 'simulated', null], [2028, '40000', 'simulated', null]])

    // 4. The same figures again change nothing; a change ends the row and adds the next; clearing a year takes its plan away.
    expect(ok(await call(ctx, 'POST', '/forecast/plans', { plans, kind: PLAN.kind, source: PLAN.source })).changed).toBe(0)
    ok(await call(ctx, 'POST', '/forecast/plans', { plans: [{ product: p1, year: 2027, units: '50,000' }], kind: 'typed', source: 'a sales plan' }))
    ok(await call(ctx, 'POST', '/forecast/plans', { plans: [{ product: p2, year: 2028, units: '' }], kind: 'typed', source: 'a sales plan' }))
    fc = await forecast()
    const at = (y: number, name: string) => fc.production.years.find((x: any) => x.year === y).products.find((p: any) => p.name === name)
    expect([at(2027, P1).units, at(2027, P1).from]).toEqual(['50000', 'planned: a sales plan (typed)'])
    expect([at(2028, P2).units, at(2028, P2).from]).toEqual(['30400', "held at 2023's units made"])
    const history = await query(ctx, `SELECT plan_year, quantity::text AS q, ended_at IS NOT NULL AS ended, ended_by IS NOT NULL AS by FROM production_plans WHERE org_id = ? AND item_id = (SELECT item_id FROM production_plans WHERE org_id = ? ORDER BY plan_id LIMIT 1) AND plan_year = 2027 ORDER BY plan_id`, [ctx.orgId, ctx.orgId])
    expect(history.map((r: any) => [new Decimal(r.q).toFixed(), !!Number(r.ended), !!Number(r.by)])).toEqual([['50160', true, true], ['50000', false, false]])
    // Back to the simulated plan: the hand work holds again.
    ok(await call(ctx, 'POST', '/forecast/plans', { plans, kind: PLAN.kind, source: PLAN.source }))
    for (const y of [2026, 2027, 2028, 2029, 2030]) matches(await forecast(), y)

    // 5. Refused in their own words, and nothing kept.
    const refused = async (body: any, said: RegExp) => { const r = await call(ctx, 'POST', '/forecast/plans', body); expect(r.status).toBe(400); expect((r.json as any).error).toMatch(said) }
    await refused({ plans: [{ product: p1, year: 2027, units: '9' }], source: 'x' }, /Say what the figures are/)
    await refused({ plans: [{ product: p1, year: 2027, units: '9' }], kind: 'typed' }, /Say where the figures come from/)
    await refused({ plans: [{ product: p1, year: 2027, units: 'many' }], kind: 'typed', source: 'x' }, /units are a number of piece/)
    await refused({ plans: [{ product: 'nope', year: 2027, units: '9' }], kind: 'typed', source: 'x' }, /No product nope to plan/)
    matches(await forecast(), 2027)

    // 6. The table's own rules: one current row per product and year.
    const [row] = await query(ctx, `SELECT item_id FROM production_plans WHERE org_id = ? AND ended_at IS NULL LIMIT 1`, [ctx.orgId])
    await expect(query(ctx, `INSERT INTO production_plans (org_id, item_id, plan_year, quantity, unit, source, source_kind) VALUES (?, ?, 2027, 1, 'piece', 'x', 'typed')`, [ctx.orgId, row.item_id])).rejects.toThrow(/production_plans__one_current/)
    await expect(query(ctx, `INSERT INTO production_plans (org_id, item_id, plan_year, quantity, unit, source, source_kind) VALUES (?, ?, 2031, -1, 'piece', 'x', 'typed')`, [ctx.orgId, row.item_id])).rejects.toThrow(/check/)
  })

  it('the second company (the Odoo demo, no bills): planned units times what its steps carry, with no base load', { timeout: 300_000 }, async () => {
    const ctx = await company('R3 second company Odoo')
    const dir = path.join(CORPUS, 'erp-odoo')
    const id: Record<string, string> = {}
    for (const f of ['bills_of_materials.csv', 'operations.csv', 'work_centers.csv', 'products.csv']) {
      id[f] = ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(dir, f)), name: f } })).files?.[0]?.id ?? ok(await call(ctx, 'GET', '/files')).files.find((x: any) => x.name === f).id
      const one = ok(await call(ctx, 'GET', `/files/${id[f]}`))
      if (one.result.asked.length) ok(await call(ctx, 'POST', `/files/${id[f]}/answers`, { answers: Object.fromEntries(one.result.asked.map((q: any) => [q.code, q.proposed])) }))
    }
    ok(await call(ctx, 'POST', '/products', { from: 'odoo', boms: id['bills_of_materials.csv'], operations: id['operations.csv'], workCentres: id['work_centers.csv'], items: id['products.csv'] }))
    const table = ok(await call(ctx, 'GET', '/products')).products.find((p: any) => p.name === 'Table')

    // Before any driver: no step carries energy, so the forecast stays as it was (no bills: nothing to forecast).
    expect(ok(await call(ctx, 'GET', '/forecast', undefined, AS_OF)).empty).toBeTruthy()

    // The R2 driver (simulated) on Assembly 1: 180 min of the Table there, 4.5 kWh a Table.
    const plant = (await withBooks(ctx.userId, ctx.orgId, (conn) => mapState(conn, ctx.orgId)) as any).plant
    const assembly1 = Number(plant.places.find((x: any) => x.name === 'Assembly 1').id)
    await onMap(ctx, (conn, library) => setDriver(conn, ctx.orgId, ctx.userId, assembly1, { basis: 'hour', label: 'Bench power', itemId: 'electricity', quantity: '1.5', unit: 'kWh', source: 'SIMULATED (R2 gate, second company): a centre power no export gives', sourceKind: 'simulated' }, library))
    let fc = ok(await call(ctx, 'GET', '/forecast', undefined, AS_OF))
    expect(fc.mode).toBe('production')
    expect(fc.production.billed).toBe(false)
    expect(fc.production.anyUnits).toBe(false)
    expect(fc.rests).toMatch(/There are no bills, so nothing beyond what the steps carry is known/)

    // 100 Tables a year planned in 2026 and 2027 (simulated): 450 kWh, at the Library's $0.0862 and eGRID's US average as CO2e, 0.35163523784851 a kWh since R4 (it was 0.350, the CO2 alone).
    ok(await call(ctx, 'POST', '/forecast/plans', { plans: [{ product: table.id, year: 2026, units: '100' }, { product: table.id, year: 2027, units: '100' }], kind: 'simulated', source: 'R3 gate, second company' }))
    fc = ok(await call(ctx, 'GET', '/forecast', undefined, AS_OF))
    const [r26, r27, r28] = fc.rows
    expect([r26.units, r26.kwh, r26.cost.reference, r26.kg]).toEqual(['100', '450.00', '38.79', '158.236'])
    const aeo = JSON.parse(readFileSync(path.resolve(process.cwd(), 'lib', 'workspace', 'aeo2026-industrial.json'), 'utf8'))
    expect(r27.cost.reference).toBe(new Decimal('38.79').times(aeo.reference.electricity['2027']).div(aeo.reference.electricity['2026']).toDecimalPlaces(2).toFixed(2))
    expect([r28.units, r28.kwh]).toEqual(['0', '0.00'])
    // A Table a piece: its own figures, no base load shared.
    const own = ok(await request(ctx, { method: 'GET', path: ['products', table.id] })).answer.saved
    const t26 = fc.production.years[0].products.find((x: any) => x.name === 'Table')
    expect([t26.cost, t26.kg]).toEqual([new Decimal(own.cost).toFixed(6), new Decimal(own.kg).toFixed(6)])
    expect(fc.production.years[0].share).toBeNull()
  })
})
