/**
 * The cross-screen check (2026-12-10 walkthrough): one product's cost and carbon must read the same on every screen
 * that shows it, or say why it differs. The gates before this checked each screen against its own hand answers; R5a
 * then added the profit and loss after Home, Forecast and Reports had passed, and the screens drifted apart (Home and
 * Site showed bills only, Forecast left out the overhead, Plan divided the share alone, the map's cards showed the
 * share alone). This builds CC0015 by clicks with its profit and loss and payroll (SIMULATED, D1, tagged), as R5a
 * does, then reads Products, the Plant map, Forecast, Plan, Home, Site and the carbon pack and ties them.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import { describe, expect, it } from 'vitest'
import { company, request } from './support'
import { withBooks } from '@/lib/ledger/books'
import { mapState } from '@/lib/agent/plant-map'
import { confirmProposals, poolsState, setPlaceCapacity } from '@/lib/plant/pools-state'
import { buildCC0015, call, CORPUS, ok, onMap, P1, P2 } from './cc0015'
import PURCHASES from '@/lib/integrations/purchase-prices-2023.json'
import { drawingAddsUp } from './as-made'

const DIR = path.join(CORPUS, 'base-plant-cc0015')
const PL = 'CC0015-profit-and-loss-simulated.xlsx'
const PAY = 'CC0015-payroll-simulated.xlsx'
const UNITS: Record<string, number> = { [P1]: 45600, [P2]: 30400 }
// The profit and loss's cost of making (r5a-hand.out.txt): every line but sales, advertising and the income lines.
const MAKING = '26135881.93'

describe('cross-screen: one product, one cost and one carbon on every screen', () => {
  it('Products, the map, Forecast, Plan, Home and the pack agree on CC0015 with its accounts', { timeout: 300_000 }, async () => {
    const ctx = await company('Cross-screen CC0015')
    const { p1, p2 } = await buildCC0015(ctx)
    for (const name of [PL, PAY]) ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(DIR, name)), name } }))
    const files = ok(await call(ctx, 'GET', '/files')).files as any[]
    for (const name of [PL, PAY]) {
      const f = files.find((x) => x.name.startsWith(name))
      const one = ok(await call(ctx, 'GET', `/files/${f.id}`))
      if (one.result.asked.length) ok(await call(ctx, 'POST', `/files/${f.id}/answers`, { answers: Object.fromEntries(one.result.asked.map((q: any) => [q.code, q.proposed])) }))
    }
    const pools = await withBooks(ctx.userId, ctx.orgId, (conn) => poolsState(conn, ctx.orgId))
    for (const f of pools.files) await onMap(ctx, (conn) => confirmProposals(conn, ctx.orgId, ctx.userId, f.documentId))
    for (const p of pools.proposals) await onMap(ctx, (conn) => setPlaceCapacity(conn, ctx.orgId, ctx.userId, Number(p.placeId), p.hours, p.source))

    // A cut on the plan, typed in plain units, so Plan shows what it does to each product.
    ok(await call(ctx, 'POST', '/plan/cuts', { name: 'Cross-screen cut', source: 'typed for the cross-screen check (SIMULATED, D1)', cost: '10000', saves: [{ resource: 'electricity', quantity: '50000', unit: 'kWh' }] }))

    // F7: R5a's transport leg (the aluminium carried 800 km, SIMULATED, D1), then the published prices applied to the three
    // bought parts and the truck as Library > Public prices does (purchase-prices-2023.json, each worked from its source).
    const truck = ok(await call(ctx, 'POST', '/library/items', { name: 'Combination truck, diesel', category: 'material' })).item
    const trucks = ok(await request(ctx, { method: 'GET', path: ['library', 'catalogue'], query: { q: 'combination truck diesel' } })).datasets as any[]
    ok(await call(ctx, 'POST', '/library/dataset', { itemId: truck.id, datasetId: trucks.find((x) => x.name === 'Transport, combination truck; diesel powered').id }))
    const machining = (Object.values(ok(await call(ctx, 'GET', `/products/${p1}`)).model.recipes)[0] as any).operations.find((o: any) => o.workCentre === 'Machining')
    const al = machining.inputs.find((i: any) => i.kind === 'component' && i.label === 'Aluminium frame stock')
    ok(await call(ctx, 'POST', `/products/${p1}/edit`, { action: 'addLeg', args: { itemId: truck.id, operationId: machining.id, carries: al.itemId, distanceKm: '800' } }))
    ok(await call(ctx, 'POST', `/products/${p1}/save`, { note: 'cross-screen: a transport leg, SIMULATED distance (D1)' }))
    const lib = ok(await call(ctx, 'GET', '/library'))
    const priced = new Map<string, Decimal>()
    for (const [name, id] of [['Aluminium frame stock', 'aluminium-extrusions-2023'], ['Stainless 304 mesh stock', 'stainless-woven-cloth-2023'], ['Corrugated box', 'corrugated-boxes-2023'], ['Combination truck, diesel', 'truck-freight-2022']]) {
      const target = [...lib.items, ...lib.bought].find((x: any) => x.name === name)
      const p = PURCHASES.prices.find((x) => x.id === id)!
      expect(target, name).toBeTruthy()
      ok(await call(ctx, 'POST', '/library/price', { itemId: target.id, value: p.value, perUnit: p.perUnit, source: p.source, sourceKind: 'published', year: p.year, url: p.url }))
      priced.set(target.id, new Decimal(p.value))
    }

    const products: Record<string, any> = { [P1]: ok(await call(ctx, 'GET', `/products/${p1}`)).answer.saved, [P2]: ok(await call(ctx, 'GET', `/products/${p2}`)).answer.saved }
    const plant = ((await withBooks(ctx.userId, ctx.orgId, (conn) => mapState(conn, ctx.orgId))) as any).plant
    const forecast = ok(await call(ctx, 'GET', '/forecast'))
    const plan = ok(await call(ctx, 'GET', '/plan'))
    const home = ok(await call(ctx, 'GET', '/home'))
    const site = ok(await call(ctx, 'GET', '/site'))
    const pack = ok(await call(ctx, 'GET', '/reports/pack'))

    // The table (kept beside the answer sets' outputs when CROSS_SCREEN_OUT is set, for the gate's record).
    const first = forecast.production.years[0]
    const cut = plan.options.find((o: any) => o.name === 'Cross-screen cut')
    const table = [P1, P2].map((name) => {
      const whole = plant.products.find((x: any) => x.product === name).whole
      const fc = first.products.find((x: any) => x.name === name)
      const pe = cut.effect.product.find((x: any) => x.product === name)
      return {
        product: name,
        products: { cost: products[name].cost, kg: products[name].kg },
        map: { perOneCost: whole.perOneCost, perOneKg: whole.perOneKg, units: whole.units, yearCost: whole.yearCost, yearKg: whole.yearKg },
        forecast: { year: first.year, cost: fc.cost, kg: fc.kg, units: fc.units },
        plan: { perUnitBefore: pe?.perUnit?.before ?? null, wholeBefore: pe?.whole?.before ?? null, why: pe?.why ?? null },
      }
    })
    const record = { table, home: { total: home.spend.total, making: home.spend.books?.making, groups: home.spend.books?.groups, partsCheck: home.spend.books?.partsCheck }, forecastOverhead: forecast.production.overhead, basis: pack.cdp?.allocations?.basis ?? null, coverage: site.coverage ?? null }
    if (process.env.CROSS_SCREEN_OUT) writeFileSync(process.env.CROSS_SCREEN_OUT, JSON.stringify(record, null, 2))

    for (const row of table) {
      const n = row.product
      // The map's card is Products' figure, per one and times units made.
      expect([row.map.perOneCost, row.map.perOneKg, row.map.units], n).toEqual([row.products.cost, row.products.kg, String(UNITS[n])])
      expect(row.map.yearKg, n).toBe(new Decimal(row.products.kg).times(UNITS[n]).toFixed(3))
      expect(row.map.yearCost, n).toBe(new Decimal(row.products.cost).times(UNITS[n]).toFixed(2))
      // Forecast's first year holds the reporting year's units and figures: per piece, Products' cost to the cent (it now
      // carries the overhead spend) and Products' carbon.
      expect([forecast.production.reportingYear, row.forecast.units], n).toEqual([2023, String(UNITS[n])])
      expect(new Decimal(row.forecast.kg).minus(row.products.kg).abs().toNumber(), `${n} forecast kg ${row.forecast.kg} vs ${row.products.kg}`).toBeLessThanOrEqual(0.0000005)
      expect(new Decimal(row.forecast.cost).minus(row.products.cost).abs().toNumber(), `${n} forecast cost ${row.forecast.cost} vs ${row.products.cost}`).toBeLessThanOrEqual(0.005)
      // Plan starts each product at Products' carbon a piece.
      expect(row.plan.perUnitBefore, `${n}: ${row.plan.why}`).toBe(new Decimal(row.products.kg).toFixed())
      // The pack names each product's whole footprint as Products gives it.
      expect((record.basis ?? []).join('\n'), n).toContain(`its whole footprint on Products is ${new Decimal(row.products.kg).toFixed(6)} kg CO2e a piece`)
    }
    // Home: the accounts' cost of making, by group, adds to the profit and loss; the tile reads it.
    expect([home.spend.books.making, home.spend.total]).toEqual([MAKING, MAKING])
    expect(home.spend.books.groups.reduce((a: Decimal, g: any) => a.plus(g.amount), new Decimal(0)).toFixed(2)).toBe(MAKING)
    // F7, the parts check: what the published prices give the parts in the year (each input's quantity a piece x its price
    // x units made, worked here from the inputs), against the accounts' materials; the gap is shown, never spread.
    let partsYear = new Decimal(0)
    for (const n of [P1, P2]) {
      const ins = [...products[n].operations.flatMap((o: any) => o.inputs), ...products[n].unallocated].filter((i: any) => priced.has(i.itemId))
      for (const i of ins) expect([i.price?.source?.kind, i.price?.source?.year], `${n} ${i.label}`).toEqual(['published', i.unit === 'tkm' ? 2022 : 2023])
      partsYear = partsYear.plus(ins.reduce((a: Decimal, i: any) => a.plus(new Decimal(i.quantity).times(priced.get(i.itemId)!)), new Decimal(0)).times(UNITS[n]))
    }
    const pc = home.spend.books.partsCheck
    expect(new Decimal(pc.products).minus(partsYear).abs().toNumber(), `${pc.products} vs ${partsYear.toFixed(2)}`).toBeLessThanOrEqual(0.01)
    expect([pc.books, pc.gap, pc.unpriced]).toEqual(['12701878.79', new Decimal('12701878.79').minus(pc.products).toFixed(2), []])
    expect(pc.said).toMatch(/it is shown, not spread/)
    // F9: each product's "As made" drawing adds up (bottom up: chips to steps, running totals to the steps, plus the share).
    for (const n of [P1, P2]) expect(drawingAddsUp(products[n], n), n).toBe(2)
    // The Recipe tab: a product built by clicks explodes (its parts are Library or bought items), legs left to Drivers.
    for (const [n, id] of [[P1, p1], [P2, p2]] as const) {
      const ex = ok(await call(ctx, 'GET', `/products/${id}`)).explosion
      expect(ex, `${n}: the recipe explodes`).not.toBeNull()
      expect(ex.rows.map((r: any) => r.name).sort(), n).toEqual(n === P1 ? ['Aluminium frame stock', 'Corrugated box'] : ['Corrugated box', 'Stainless 304 mesh stock'])
    }
    // Site: the bills tie to the cent and the gram once the steps' part is a line and the overhead (accounts, not bills)
    // is named apart.
    expect([site.reconciliation.tied, site.reconciliation.overhead, site.reconciliation.carried != null], JSON.stringify(site.reconciliation)).toEqual([true, '6033393.31', true])
    // The forecast's overhead is the spend placed at the site's rest, held at the reporting year.
    expect(forecast.production.overhead?.amount).toBe('6033393.31')
  })
})
