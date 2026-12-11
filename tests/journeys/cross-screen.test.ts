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
import { setDriver } from '@/lib/plant/edit'
import { stepEntries } from '@/lib/workspace/step-tree'
import { loadWorkspace } from '@/lib/workspace/sql'
import { placeWaste, wasteState } from '@/lib/plant/waste'

const DIR = path.join(CORPUS, 'base-plant-cc0015')
const PL = 'CC0015-profit-and-loss-simulated.xlsx'
const PAY = 'CC0015-payroll-simulated.xlsx'
const UNITS: Record<string, number> = { [P1]: 45600, [P2]: 30400 }
// The profit and loss's cost of making (r5a-hand.out.txt): every line but sales, advertising and the income lines.
const MAKING = '26135881.93'

/** Every screen that shows a product, read as each serves it. */
async function screens(ctx: any, p1: string, p2: string) {
  const products: Record<string, any> = { [P1]: ok(await call(ctx, 'GET', `/products/${p1}`)).answer.saved, [P2]: ok(await call(ctx, 'GET', `/products/${p2}`)).answer.saved }
  const plant = ((await withBooks(ctx.userId, ctx.orgId, (conn) => mapState(conn, ctx.orgId))) as any).plant
  const forecast = ok(await call(ctx, 'GET', '/forecast'))
  const plan = ok(await call(ctx, 'GET', '/plan'))
  const site = ok(await call(ctx, 'GET', '/site'))
  const pack = ok(await call(ctx, 'GET', '/reports/pack'))
  return { products, plant, forecast, plan, site, pack }
}

/** One product, one cost and one carbon: the map, Forecast, Plan and the pack each hold what Products holds. */
function agree(s: Awaited<ReturnType<typeof screens>>, when: string) {
  const first = s.forecast.production.years[0]
  const cut = s.plan.options.find((o: any) => o.name === 'Cross-screen cut')
  for (const n of [P1, P2]) {
    const at = `${n}, ${when}`
    const pr = s.products[n]
    const whole = s.plant.products.find((x: any) => x.product === n).whole
    expect([whole.perOneCost, whole.perOneKg, whole.units], at).toEqual([pr.cost, pr.kg, String(UNITS[n])])
    expect(whole.yearKg, at).toBe(new Decimal(pr.kg).times(UNITS[n]).toFixed(3))
    expect(whole.yearCost, at).toBe(new Decimal(pr.cost).times(UNITS[n]).toFixed(2))
    const fc = first.products.find((x: any) => x.name === n)
    expect(new Decimal(fc.kg).minus(pr.kg).abs().toNumber(), `${at}: forecast kg ${fc.kg} vs ${pr.kg}`).toBeLessThanOrEqual(0.0000005)
    expect(new Decimal(fc.cost).minus(pr.cost).abs().toNumber(), `${at}: forecast cost ${fc.cost} vs ${pr.cost}`).toBeLessThanOrEqual(0.005)
    const pe = cut.effect.product.find((x: any) => x.product === n)
    expect(pe?.perUnit?.before, `${at}: ${pe?.why}`).toBe(new Decimal(pr.kg).toFixed())
    expect((s.pack.cdp?.allocations?.basis ?? []).join('\n'), at).toContain(`its whole footprint on Products is ${new Decimal(pr.kg).toFixed(6)} kg CO2e a piece`)
    expect(drawingAddsUp(pr, n), at).toBe(2)
  }
  expect(s.site.reconciliation.tied, `${when}: ${JSON.stringify(s.site.reconciliation)}`).toBe(true)
}

/** A step of a product's answer, as the step panel shows it (its inputs, its own costs, its time). */
const stepOf = (answer: any, name: string) => stepEntries(answer).find((e) => e.op.name === name)!

describe('cross-screen: one product, one cost and one carbon on every screen', () => {
  it('Products, the map, Forecast, Plan, Home and the pack agree on CC0015 with its accounts', { timeout: 300_000 }, async () => {
    const ctx = await company('Cross-screen CC0015')
    const built = await buildCC0015(ctx)
    const { p1, p2 } = built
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
    const published = new Map<string, Decimal>()
    for (const [name, id] of [['Aluminium frame stock', 'aluminium-extrusions-2023'], ['Stainless 304 mesh stock', 'stainless-woven-cloth-2023'], ['Corrugated box', 'corrugated-boxes-2023'], ['Combination truck, diesel', 'truck-freight-2022']]) {
      const target = [...lib.items, ...lib.bought].find((x: any) => x.name === name)
      const p = PURCHASES.prices.find((x) => x.id === id)!
      expect(target, name).toBeTruthy()
      ok(await call(ctx, 'POST', '/library/price', { itemId: target.id, value: p.value, perUnit: p.perUnit, source: p.source, sourceKind: 'published', year: p.year, url: p.url }))
      priced.set(target.id, new Decimal(p.value))
      published.set(name, new Decimal(p.value))
    }
    const homePublished = ok(await call(ctx, 'GET', '/home')).spend.books.partsCheck
    // R6.14 item 1: then the plant's own purchases (CC0015-purchases-2023-simulated.xlsx, SIMULATED, D1) dropped on
    // Records and confirmed. The three parts it buys by the kg take its prices in place of the published ones (a
    // published price stays only where no purchase matches): the truck keeps its published price.
    const BUY = 'CC0015-purchases-2023-simulated.xlsx'
    ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(DIR, BUY)), name: BUY } }))
    const buyFile = (ok(await call(ctx, 'GET', '/files')).files as any[]).find((x) => x.name.startsWith(BUY))
    const buyOne = ok(await call(ctx, 'GET', `/files/${buyFile.id}`))
    if (buyOne.result.asked.length) ok(await call(ctx, 'POST', `/files/${buyFile.id}/answers`, { answers: Object.fromEntries(buyOne.result.asked.map((q: any) => [q.code, q.proposed])) }))

    const products: Record<string, any> = { [P1]: ok(await call(ctx, 'GET', `/products/${p1}`)).answer.saved, [P2]: ok(await call(ctx, 'GET', `/products/${p2}`)).answer.saved }
    const plant = ((await withBooks(ctx.userId, ctx.orgId, (conn) => mapState(conn, ctx.orgId))) as any).plant
    const forecast = ok(await call(ctx, 'GET', '/forecast'))
    const plan = ok(await call(ctx, 'GET', '/plan'))
    const home = ok(await call(ctx, 'GET', '/home'))
    const site = ok(await call(ctx, 'GET', '/site'))
    const pack = ok(await call(ctx, 'GET', '/reports/pack'))

    // The links both ways (R6.14): every step a place lists opens that step on its product (?step=<operationId>), and
    // every step's place on a product is a place on the map (?place=<id>).
    const byName: Record<string, string> = { [P1]: p1, [P2]: p2 }
    let linked = 0
    for (const pl of plant.places) for (const st of pl.steps) {
      if (!byName[st.product]) continue
      const hit = stepEntries(products[st.product]).find((e) => e.op.operationId === st.operationId)
      expect(hit, `${pl.name} lists ${st.product} ${st.seq} ${st.name}; its link must open that step`).toBeTruthy()
      expect(hit!.op.place?.id, `${st.product} ${st.name} is at ${pl.name}`).toBe(pl.id)
      linked++
    }
    expect(linked).toBeGreaterThan(0)
    for (const name of [P1, P2]) for (const e of stepEntries(products[name])) if (e.op.place) {
      expect(plant.places.some((x: any) => x.id === e.op.place!.id), `${name} ${e.op.name}: its place is on the map`).toBe(true)
    }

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
    const record = { table, home: { total: home.spend.total, making: home.spend.books?.making, groups: home.spend.books?.groups, partsCheck: home.spend.books?.partsCheck, partsCheckPublished: homePublished }, forecastOverhead: forecast.production.overhead, basis: pack.cdp?.allocations?.basis ?? null, coverage: site.coverage ?? null }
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
    // F7, the parts check: what the parts' prices give them in the year (each input's quantity a piece x its price x units
    // made, worked here from the inputs), against the accounts' materials; the gap is shown, never spread. The three
    // parts are priced from the purchases (record, 2023), the truck from its published price (2022).
    let partsYear = new Decimal(0)
    for (const n of [P1, P2]) {
      const ins = [...products[n].operations.flatMap((o: any) => o.inputs), ...products[n].unallocated].filter((i: any) => priced.has(i.itemId))
      for (const i of ins) expect([i.price?.source?.kind, i.price?.source?.year, i.unit === 'tkm' || i.price?.source?.label.startsWith(`${BUY}: ${i.label}, `)], `${n} ${i.label}`).toEqual(i.unit === 'tkm' ? ['published', 2022, true] : ['record', 2023, true])
      partsYear = partsYear.plus(ins.reduce((a: Decimal, i: any) => a.plus(new Decimal(i.quantity).times(i.price.value)), new Decimal(0)).times(UNITS[n]))
    }
    const pc = home.spend.books.partsCheck
    expect(new Decimal(pc.products).minus(partsYear).abs().toNumber(), `${pc.products} vs ${partsYear.toFixed(2)}`).toBeLessThanOrEqual(0.01)
    expect([pc.books, pc.gap, pc.unpriced]).toEqual(['12701878.79', new Decimal('12701878.79').minus(pc.products).toFixed(2), []])
    expect(pc.said).toMatch(/it is shown, not spread/)
    // From the published prices to the purchases' own: the parts check moves by each part's price change x its quantity a
    // piece x units made, and by nothing else (the truck keeps its published price).
    let moved = new Decimal(0)
    for (const n of [P1, P2]) for (const i of [...products[n].operations.flatMap((o: any) => o.inputs), ...products[n].unallocated].filter((x: any) => x.price?.source?.kind === 'record' && published.has(x.label))) {
      moved = moved.plus(new Decimal(i.quantity).times(new Decimal(i.price.value).minus(published.get(i.label)!)).times(UNITS[n]))
    }
    expect(new Decimal(pc.products).minus(homePublished.products).minus(moved).abs().toNumber(), `${homePublished.products} -> ${pc.products}, moved ${moved.toFixed(2)}`).toBeLessThanOrEqual(0.01)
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

    // The step panel (2026-12-10 port): Machining shows what it uses with the engine's own working, its place's energy
    // with where it comes from, and its rate under its own costs.
    const before = await screens(ctx, p1, p2)
    agree(before, 'as built')
    const m0 = stepOf(before.products[P1], 'Machining')
    const power0 = m0.flows.find((i) => i.label === 'Machine power')!
    expect([m0.flows.map((i) => i.label).sort(), m0.rates.length, m0.time?.quantity, m0.time?.unit]).toEqual([['Aluminium frame stock', 'Aluminium frame stock carried 800 km', 'Corrugated box', 'Machine power'], 1, '12', 'min'])
    expect([power0.quantity, !!power0.math?.kg, !!power0.math?.cost, /^Machining, 43\.4 kWh/.test(power0.math?.place ?? '')], JSON.stringify(power0.math)).toEqual(['8.68', true, true, true])
    expect(m0.rates[0].math?.cost, 'the rate shows its working').toMatch(/^0\.2 h x \$[\d.]+\/h = \$[\d.]+$/)

    // Edit 1, on the product, as the step panel does it: Machining takes 15 minutes, not 12. Until Save every other
    // screen keeps the saved figures; after Save each moves to the same new figure.
    ok(await call(ctx, 'POST', `/products/${p1}/edit`, { action: 'setStepTime', args: { operationId: machining.id, quantity: '15', unit: 'min', perOne: true } }))
    const drafted = await screens(ctx, p1, p2)
    expect([drafted.products[P1].cost, drafted.products[P1].kg], 'a draft changes nothing until Save').toEqual([before.products[P1].cost, before.products[P1].kg])
    agree(drafted, 'with a draft open')
    ok(await call(ctx, 'POST', `/products/${p1}/save`, { note: 'cross-screen: Machining takes 15 minutes (SIMULATED, D1)' }))
    const timed = await screens(ctx, p1, p2)
    agree(timed, 'after the time edit')
    const m1 = stepOf(timed.products[P1], 'Machining')
    const power1 = m1.flows.find((i) => i.label === 'Machine power')!
    // The step's time drives its rate and its place's energy: both move by 15/12, nothing else on the step moves.
    expect([m1.time?.quantity, power1.quantity]).toEqual(['15', '10.85'])
    expect(new Decimal(m1.rates[0].cost!).div(m0.rates[0].cost!).toDecimalPlaces(9).toFixed(), 'the rate moves with the time').toBe('1.25')
    expect(new Decimal(power1.kg!).div(power0.kg!).toDecimalPlaces(6).toFixed(), 'the energy moves with the time (each kg is stored rounded)').toBe('1.25')
    for (const label of ['Aluminium frame stock', 'Aluminium frame stock carried 800 km', 'Corrugated box']) expect(m1.flows.find((i) => i.label === label)!.kg, label).toBe(m0.flows.find((i) => i.label === label)!.kg)
    expect(new Decimal(timed.products[P1].cost).gt(before.products[P1].cost), 'product 1 costs more').toBe(true)
    // Product 2's own steps are untouched by product 1's edit.
    expect(stepOf(timed.products[P2], 'Machining').op.cost).toBe(stepOf(before.products[P2], 'Machining').op.cost)

    // Edit 2, on the plant map: Machining's machine power, 43.4 kWh an hour, becomes 50. Both products' Machining
    // steps carry the new figure on every screen, with no save on the products (the map is the place's own record).
    const { ids } = built
    await onMap(ctx, (conn, library) => setDriver(conn, ctx.orgId, ctx.userId, ids.mach, { basis: 'hour', label: 'Machine power', itemId: 'electricity', quantity: '50', unit: 'kWh', source: 'typed for the cross-screen check (SIMULATED, D1)', sourceKind: 'simulated' }, library))
    const mapped = await screens(ctx, p1, p2)
    agree(mapped, 'after the map edit')
    expect(stepOf(mapped.products[P1], 'Machining').flows.find((i) => i.label === 'Machine power')!.quantity, 'product 1: 50 kWh x 0.25 h').toBe('12.5')
    expect(stepOf(mapped.products[P2], 'Machining').flows.find((i) => i.label === 'Machine power')!.math?.place, 'product 2 reads the new driver').toMatch(/^Machining, 50 kWh/)

    // Edit 3 (R6.14 item 3): the plant's waste. The four e-Manifests and the hauler's four invoices (SIMULATED, D1) through
    // Records, the density answered (NIOSH, Stoddard solvent, 0.78 kg/L), and the waste placed at Machining as proposed.
    // Both products' Machining steps carry it per hour, every screen agrees, and the bills still tie (waste is no utility).
    // Shreya, 2026-12-10: steps carry waste carbon only; the hauler's dollars stay in the P&L's 6130 Refuse removal, which
    // Pools spreads over the products with the rest (edit 1's P&L), so nothing is counted twice.
    for (const q of [1, 2, 3, 4]) {
      for (const name of [`CC0015-waste-manifest-2023-Q${q}-simulated.json`, `CC0015-waste-invoice-2023-Q${q}-simulated.pdf`]) {
        ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(DIR, name)), name } }))
        const f = (ok(await call(ctx, 'GET', '/files')).files as any[]).find((x) => x.name.startsWith(name))
        const asked = ok(await call(ctx, 'GET', `/files/${f.id}`)).result.asked.map((x: any) => x.code) as string[]
        if (asked.length) ok(await call(ctx, 'POST', `/files/${f.id}/answers`, { answers: Object.fromEntries(asked.map((c) => [c, c === 'confirm_reading' ? 'confirm' : '0.78'])) }))
        ok(await call(ctx, 'POST', `/files/${f.id}/post`, name.endsWith('.pdf') ? { vendor: 'Hazardous waste hauler (simulated)', account: '5500' } : {}))
      }
    }
    const waste = () => withBooks(ctx.userId, ctx.orgId, async (conn) => {
      const { ws, meta } = await loadWorkspace(conn, ctx.orgId)
      return (await wasteState(conn, ctx.orgId, 2023, ws.products, { rowOf: (p) => meta.products.get(p.id)?.itemId, partRowOf: (p, id) => meta.products.get(p.id)?.items.get(id)?.itemId }))!
    })
    const w0 = (await waste()).streams[0]
    // Product 1's Machining is 15 minutes by edit 1: 45,600 x 0.25 h + 30,400 x 0.3 h = 20,520 h (waste-hand.out.txt).
    expect([w0.key, w0.kg, w0.cost, w0.proposal?.place, w0.proposal?.perBasis]).toEqual(['UN1268', '5521.4016281424', '51030.00', 'Machining', '0.269074153'])
    await onMap(ctx, (conn) => placeWaste(conn, ctx.orgId, ctx.userId, 'UN1268', { placeId: w0.proposal!.placeId }))
    const checked = (await waste()).check
    const HELD = "the hauler's dollars sit in the site's overhead, P&L 6130 Refuse removal ($109,370.14), which Pools spreads over the products"
    expect([checked.tiesKg, checked.tiesCost, checked.carriedCost, checked.heldBy], checked.said).toEqual([true, null, '0.00', HELD])
    const wasted = await screens(ctx, p1, p2)
    agree(wasted, 'with the waste placed')
    for (const n of [P1, P2]) {
      const line = stepOf(wasted.products[n], 'Machining').flows.find((i) => i.label === 'Waste UN1268, Spent degreasing solvent from parts cleaning')
      expect(line?.math?.place, n).toBe(`Machining, 0.269074153 kg per hour there x ${n === P1 ? '0.25' : '0.3'} h per one made`)
      expect([line?.cost, line?.math?.cost], n).toEqual(['0', `$0 on the step: ${HELD}`])
      // Each product's carbon moved by its waste and nothing else; its cost did not move.
      expect(wasted.products[n].cost, n).toBe(mapped.products[n].cost)
      expect(new Decimal(wasted.products[n].kg).minus(mapped.products[n].kg).minus(line!.kg!).abs().toNumber(), n).toBeLessThanOrEqual(0.00000001)
    }
  })
})
