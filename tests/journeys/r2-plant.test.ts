/**
 * R2 gate (doc 14): the base plant CC0015 built on the map from an empty company, as a person would, and its cost,
 * impact and bills check against the hand work (research/v2/redesign/answer-sets/r2-plant, r2-hand.py and its output).
 *
 * The person drops the plant's energy record and the simulated two-product production log (D1, tagged), posts the
 * energy, sets the grid region, types two Library prices from the record, adds natural gas with EPA's factor and three
 * materials from the USLCI catalogue, builds the line and its two operations on the map with their drivers, and builds
 * the two products with their routing. Every figure is then read back through the API and the share run's own rows.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import { describe, expect, it } from 'vitest'
import { company, query, request } from './support'
import { withBooks } from '@/lib/ledger/books'
import { mapState } from '@/lib/agent/plant-map'
import { setDriver } from '@/lib/plant/edit'
import { buildCC0015, call, CORPUS, ok, onMap, P1, P2 } from './cc0015'

// The hand work (r2-hand.out.txt), per piece and for the year.
const HAND = {
  // R5a: the rest is shared by machine hours (cost) and kWh (carbon), 9,120 h and 395,808 kWh each: half each.
  [P1]: { cost: '14.866506', kg: '12.180035', routed: '12.810369', routedKg: '3.985377', share: ['2.056137', '8.194658'], keyed: "this product's 9,120 h of {place}'s 18,240 (50%)" },
  [P2]: { cost: '22.299759', kg: '19.229468', routed: '19.215554', routedKg: '6.937482', share: ['3.084205', '12.291986'], keyed: "this product's 9,120 h of {place}'s 18,240 (50%)" },
  bills: { cost: '245070.17', kg: '960300.890' },
  carried: { cost: '57550.48', kg: '212948.120', kwh: '791616' },
  // Each place's rates in the year, and the year tied (r2-hand.out.txt section 9).
  machinist: '481171.20', assembler: '629584.00', year: '1355825.37',
  electricity: { metered: ['1925687', '142940.17', '518018.114'], carried: ['791616', '57550.48', '212948.120'], standing: ['201887', '14677.18', '54308.474'], gap: ['932184', '70712.51', '250761.520'] },
  gas: { metered: ['8327', '102130.00', '442282.776'], carried: [null, '0.00', '0.000'], standing: ['2081.75', '25522.26', '110570.694'], gap: ['6245.25', '76607.74', '331712.082'] },
}

describe('R2 gate: the base plant CC0015 on the map from empty', () => {
  it('builds the plant and two products; cost, impact and the bills check match the hand work', { timeout: 300_000 }, async () => {
    const ctx = await company('R2 base plant CC0015')

    // 1-4. The plant from empty (tests/journeys/cc0015.ts). The drivers show on the map before any product is built
    // (the map reads the places themselves, not the products).
    const { ids, p1, p2 } = await buildCC0015(ctx, async (ids) => {
      const before = (await withBooks(ctx.userId, ctx.orgId, (conn) => mapState(conn, ctx.orgId)) as any).plant
      const labels = (id: number) => before.places.find((x: any) => x.id === String(id)).drivers.map((x: any) => x.label).sort()
      expect(labels(ids.mach)).toEqual(['Machine power', 'Machinist'])
      expect(labels(ids.site)).toEqual(['Lighting', 'Space heating'])
      expect(before.products).toEqual([])
    })

    // 5. The share run's own rows: what the steps carry, and the rest shared by the keys (cost by machine hours, carbon by kWh).
    const [run] = await query(ctx, `SELECT bills_cost::text AS bills_cost, bills_kg::text AS bills_kg, carried_cost::text AS carried_cost, carried_kg::text AS carried_kg FROM allocation_runs WHERE org_id = ? ORDER BY run_id DESC LIMIT 1`, [ctx.orgId])
    expect(new Decimal(run.bills_cost).toFixed(2)).toBe(HAND.bills.cost)
    expect(new Decimal(run.bills_kg).toFixed(3)).toBe(HAND.bills.kg)
    expect(new Decimal(run.carried_cost).toFixed(2)).toBe(HAND.carried.cost)
    expect(new Decimal(run.carried_kg).toFixed(3)).toBe(HAND.carried.kg)

    // 6. Each product per piece: routing (rates and resources), parts, and the share.
    for (const [pid, name] of [[p1, P1], [p2, P2]] as const) {
      const d = ok(await call(ctx, 'GET', `/products/${pid}`))
      const saved = d.answer.saved
      expect(new Decimal(saved.cost).toFixed(6), `${name} cost`).toBe(HAND[name].cost)
      expect(new Decimal(saved.kg).toFixed(6), `${name} kg`).toBe(HAND[name].kg)
      // R5a: the share says its keys and their working, and its per-piece figures are the hand work's.
      const share = saved.operations.find((o: any) => o.operationId === 'site-share')
      expect([new Decimal(share.cost).toFixed(6), new Decimal(share.kg).toFixed(6)], `${name} share`).toEqual(HAND[name].share)
      expect(share.inputs[0].trace, `${name} share working`).toContain(`Shared cost by machine hours: ${HAND[name].keyed.replace('{place}', share.inputs[0].label.split("'s bills")[0])}`)
      expect(share.inputs[0].trace).toContain('carbon by kWh')
    }

    // 7. The map: the steps at their places, the drivers' figures, and the bills check at the site.
    const map = await withBooks(ctx.userId, ctx.orgId, (conn) => mapState(conn, ctx.orgId))
    const plant = (map as any).plant
    const mach = plant.places.find((x: any) => x.name === 'Machining')
    expect(mach.steps.map((s: any) => `${s.product}|${s.time}|${s.timeUnit}`).sort()).toEqual([`${P1}|12|min`, `${P2}|18|min`])
    // Each place's work in the year (ABC): its resources, and its rates (money no bill meters: no kg, outside the bills check).
    expect(mach.figures.map((f: any) => [f.label, f.quantity, f.cost, f.kg, !!f.rate])).toEqual([['Machine power', HAND.carried.kwh, HAND.carried.cost, HAND.carried.kg, false], ['Machinist', '18240', HAND.machinist, '0.000', true]])
    const asm = plant.places.find((x: any) => x.name === 'Assembly and test')
    expect(asm.figures.map((f: any) => [f.label, f.quantity, f.cost, f.kg, !!f.rate])).toEqual([['Assembler', '30400', HAND.assembler, '0.000', true]])
    expect(plant.unplaced).toEqual([])
    const check = plant.bills.find((b: any) => b.placeId === String(ids.site))
    // Every product, through its steps' places, with its share; the shares add up to what the steps do not carry.
    expect(plant.products.map((x: any) => [x.product, x.places])).toEqual([[P1, [String(ids.mach), String(ids.asm)]], [P2, [String(ids.mach), String(ids.asm)]]])
    expect(plant.products.reduce((a: Decimal, x: any) => a.plus(x.share.cost), new Decimal(0)).toFixed(2)).toBe(check.sharedCost)
    expect(plant.products.reduce((a: Decimal, x: any) => a.plus(x.share.kg), new Decimal(0)).toFixed(3)).toBe(check.sharedKg)
    // The year tied: units made x cost per piece = every place's rates + what the steps carry + the shared rest.
    const year = new Decimal(45600).times(HAND[P1].cost).plus(new Decimal(30400).times(HAND[P2].cost))
    expect(new Decimal(HAND.machinist).plus(HAND.assembler).plus(check.carriedCost).plus(check.sharedCost).toFixed(2)).toBe(HAND.year)
    // Each per-piece figure is the hand work's to 6 places: 76,000 pieces x half a unit in the 6th place bounds the drift ($0.038).
    expect(year.minus(HAND.year).abs().toNumber(), 'year from the rounded per-piece figures').toBeLessThanOrEqual(76000 * 0.0000005)
    const row = (w: string) => check.rows.find((r: any) => r.service === w)
    for (const [svc, hand] of [['electricity', HAND.electricity], ['naturalGas', HAND.gas]] as const) {
      const r = row(svc)
      expect(r, `${svc} in ${JSON.stringify(check.rows.map((x: any) => x.service))}`).toBeTruthy()
      for (const k of ['metered', 'carried', 'standing', 'gap'] as const) {
        const [q, c, kg] = hand[k]
        if (q != null) expect(r[k].quantity == null ? null : new Decimal(r[k].quantity).toFixed(), `${svc} ${k} quantity`).toBe(new Decimal(q).toFixed())
        expect(r[k].cost, `${svc} ${k} cost`).toBe(c)
        expect(r[k].kg, `${svc} ${k} kg`).toBe(kg)
      }
    }
    // R5: Records names what uses the production log, both products by their share of the site's energy, on a list
    // request, which loads no file's lines (linesFor). Before, it read "used by nothing yet".
    const log = ok(await call(ctx, 'GET', '/files')).files.find((f: any) => f.kind === 'production_log')
    expect([log.stage, log.usedBy]).toEqual(['in the numbers', [P1, P2]])
  })

  it('the second company (the Odoo demo): its routing reaches the map, its cost holds, a driver on a work centre carries along its time', { timeout: 300_000 }, async () => {
    const ctx = await company('R2 second company Odoo')
    const dir = path.join(CORPUS, 'erp-odoo')
    const id: Record<string, string> = {}
    for (const f of ['bills_of_materials.csv', 'operations.csv', 'work_centers.csv', 'products.csv']) {
      id[f] = ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(dir, f)), name: f } })).files?.[0]?.id ?? ok(await call(ctx, 'GET', '/files')).files.find((x: any) => x.name === f).id
      const one = ok(await call(ctx, 'GET', `/files/${id[f]}`))
      if (one.result.asked.length) ok(await call(ctx, 'POST', `/files/${id[f]}/answers`, { answers: Object.fromEntries(one.result.asked.map((q: any) => [q.code, q.proposed])) }))
    }
    ok(await call(ctx, 'POST', '/products', { from: 'odoo', boms: id['bills_of_materials.csv'], operations: id['operations.csv'], workCentres: id['work_centers.csv'], items: id['products.csv'] }))
    const table = ok(await call(ctx, 'GET', '/products')).products.find((p: any) => p.name === 'Table')
    const figures = async () => ok(await call(ctx, 'GET', `/products/${table.id}`)).answer.saved
    const before = await figures()
    // Its cost as before R2 (happy path 7, B2's roll): the work centres' rates stay the company's own Library items.
    expect(new Decimal(before.cost).toFixed(2)).toBe('223.68')

    // The map: the work centres are places, and the Table's steps sit at them with the routing's own minutes.
    const plant = (await withBooks(ctx.userId, ctx.orgId, (conn) => mapState(conn, ctx.orgId)) as any).plant
    const at = (name: string) => plant.places.find((x: any) => x.name === name)
    expect(['Assembly 1', 'Drill 1'].every((n) => at(n))).toBe(true)
    const tableAt = (name: string) => at(name).steps.filter((s: any) => s.product === 'Table')
    expect(tableAt('Assembly 1').length).toBeGreaterThan(0)
    expect(tableAt('Assembly 1').every((s: any) => s.time != null && s.timeUnit === 'min')).toBe(true)

    // A per-hour driver on Assembly 1 (simulated: no Odoo export gives a centre's power) carries along the routing's time.
    // The Table's explosion has 180 min at Assembly 1 (tests/answers/intake.test.ts, 'wc-assembly-1': '180 min'), so
    // 3 h x 1.5 kWh = 4.5 kWh, at the Library's electricity ($0.0862, and eGRID's US average as CO2e, 0.35163523784851 a kWh since R4 (it was 0.350, the CO2 alone): no grid region set here).
    const assembly1 = Number(at('Assembly 1').id)
    await onMap(ctx, (conn, library) => setDriver(conn, ctx.orgId, ctx.userId, assembly1, { basis: 'hour', label: 'Bench power', itemId: 'electricity', quantity: '1.5', unit: 'kWh', source: 'SIMULATED (R2 gate, second company): a centre power no export gives', sourceKind: 'simulated' }, library))
    const after = await figures()
    expect(new Decimal(after.cost).minus(before.cost).toFixed(4)).toBe(new Decimal('4.5').times('0.0862').toFixed(4))
    expect(new Decimal(after.kg).minus(before.kg).toFixed(4)).toBe(new Decimal('4.5').times('0.35163523784851').toFixed(4))
  })
})
