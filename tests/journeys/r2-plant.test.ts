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
import { company, query, request, type Company } from './support'
import type { ApiResponse } from '@/lib/workspace/api'
import { withBooks } from '@/lib/ledger/books'
import { afterPlantEdit, mapState } from '@/lib/agent/plant-map'
import { addPlace, setDriver } from '@/lib/plant/edit'
import { loadWorkspace } from '@/lib/workspace/sql'

const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(process.cwd(), '..', 'corpus')
const DIR = path.join(CORPUS, 'base-plant-cc0015')
const ok = (res: ApiResponse) => { expect(res.status, JSON.stringify(res.json)).toBe(200); return res.json as any }
const call = (ctx: Company, method: 'GET' | 'POST', p: string, body?: unknown) => request(ctx, { method, path: p.split('/').filter(Boolean), body })
const drop = async (ctx: Company, name: string) => ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(DIR, name)), name } }))

/** One map edit and the shares run after it, in one transaction, as the plant map's route makes it. */
const onMap = <T,>(ctx: Company, fn: (conn: any, library: any) => Promise<T>) => withBooks(ctx.userId, ctx.orgId, async (conn) => {
  const out = await fn(conn, (await loadWorkspace(conn, ctx.orgId)).ws.library)
  await afterPlantEdit(conn, ctx.orgId, ctx.userId)
  return out
})

const P1 = 'Aerospace filtration, product 1'
const P2 = 'Aerospace filtration, product 2'
const SIM = 'SIMULATED (doc 14 D1): no public record gives the routing; set for the R2 base plant, answer set r2-plant'

// The hand work (r2-hand.out.txt), per piece and for the year.
const HAND = {
  [P1]: { cost: '15.277734', kg: '13.818967', routed: '12.810369', routedKg: '3.985377' },
  [P2]: { cost: '21.682918', kg: '16.771071', routed: '19.215554', routedKg: '6.937482' },
  share: { cost: '2.467364', kg: '9.833589' },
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

    // 1. The record: energy (posted as the year's bills) and the simulated production log.
    for (const f of ['CC0015-energy-records.xlsx', 'CC0015-production-simulated.xlsx']) await drop(ctx, f)
    let files = ok(await call(ctx, 'GET', '/files')).files as any[]
    for (const f of files) {
      const one = ok(await call(ctx, 'GET', `/files/${f.id}`))
      if (one.result.asked.length) ok(await call(ctx, 'POST', `/files/${f.id}/answers`, { answers: Object.fromEntries(one.result.asked.map((q: any) => [q.code, q.proposed])) }))
    }
    files = ok(await call(ctx, 'GET', '/files')).files as any[]
    const energy = files.find((f) => f.name.startsWith('CC0015-energy-records.xlsx'))
    expect(energy, JSON.stringify(files.map((f) => f.name))).toBeTruthy()
    ok(await call(ctx, 'POST', `/files/${energy.id}/post`, { vendor: 'Utility (the ITAC record does not name it)' }))
    // NC (ITAC ASSESS row 2561, STATE): SERC Virginia/Carolina covers most of the state (inferred: the record gives no ZIP).
    ok(await call(ctx, 'POST', '/site/facility', { region_code: 'SRVC' }))

    // 2. The Library: prices from the record, natural gas with EPA's factor, three materials from the catalogue.
    ok(await call(ctx, 'POST', '/library/price', { itemId: 'electricity', value: '0.0727', perUnit: 'kWh', source: 'CC0015 FY2023 record: $140,048.17 / 1,925,687 kWh' }))
    const gasItem = ok(await call(ctx, 'POST', '/library/items', { name: 'Natural gas', category: 'energy' })).item
    ok(await call(ctx, 'POST', '/library/price', { itemId: gasItem.id, value: '12.26', perUnit: 'MMBtu', source: 'CC0015 FY2023 record: $102,130 / 8,327 MMBtu' }))
    ok(await call(ctx, 'POST', '/library/cited-factor', { itemId: gasItem.id, value: '53.1143', perUnit: 'MMBtu', source: 'EPA GHG Emission Factors Hub, Jan 2025, Table 1 natural gas, AR6', year: '2025', geography: 'US', kind: 'secondary' }))
    const material = async (name: string, category: string, words: string, dataset: string) => {
      const item = ok(await call(ctx, 'POST', '/library/items', { name, category })).item
      const found = ok(await request(ctx, { method: 'GET', path: ['library', 'catalogue'], query: { q: words } })).datasets as any[]
      const d = found.find((x) => x.name === dataset)
      expect(d, `${dataset} in ${JSON.stringify(found.map((x) => x.name))}`).toBeTruthy()
      ok(await call(ctx, 'POST', '/library/dataset', { itemId: item.id, datasetId: d.id }))
      return item.id as string
    }
    const al = await material('Aluminium frame stock', 'material', 'aluminum ingot', 'Aluminum ingot; production mix; at plant')
    const ss = await material('Stainless 304 mesh stock', 'material', 'stainless 304', 'Steel; stainless 304; flat rolled coil')
    const box = await material('Corrugated box', 'packaging', 'corrugated product', 'Corrugated product; average production; at mill')

    // 3. The map: the line, its two operations, their drivers; the site's standing load.
    const ids = await onMap(ctx, async (conn) => {
      const line = await addPlace(conn, ctx.orgId, ctx.userId, { name: 'Filter line', kind: 'line', note: SIM })
      const mach = await addPlace(conn, ctx.orgId, ctx.userId, { name: 'Machining', kind: 'operation', parentId: line, note: SIM })
      const asm = await addPlace(conn, ctx.orgId, ctx.userId, { name: 'Assembly and test', kind: 'operation', parentId: line, note: SIM })
      const [[site]] = await conn.query(`SELECT cost_center_id FROM cost_centers WHERE org_id = ? AND place_kind = 'site'`, [ctx.orgId])
      return { line, mach, asm, site: Number(site.cost_center_id) }
    })
    await onMap(ctx, async (conn, library) => {
      const d = (place: number, o: any) => setDriver(conn, ctx.orgId, ctx.userId, place, o, library)
      await d(ids.mach, { basis: 'hour', label: 'Machine power', itemId: 'electricity', quantity: '43.4', unit: 'kWh', source: 'SIMULATED: CC0015 FY2023 kWh x MECS 2018 NAICS 332 machine drive 51/124, over 18,240 machining hours', sourceKind: 'simulated' })
      await d(ids.mach, { basis: 'hour', label: 'Machinist', amount: '26.38', currency: 'USD', source: 'BLS OEWS May 2025, North Carolina, machinists (51-4041), mean hourly', sourceKind: 'published', sourceYear: 2025 })
      await d(ids.asm, { basis: 'hour', label: 'Assembler', amount: '20.71', currency: 'USD', source: 'BLS OEWS May 2025, North Carolina, assemblers and fabricators (51-2090), mean hourly', sourceKind: 'published', sourceYear: 2025 })
      await d(ids.site, { basis: 'year', label: 'Lighting', itemId: 'electricity', quantity: '201887', unit: 'kWh', source: 'SIMULATED: CC0015 FY2023 kWh x MECS 2018 NAICS 332 lighting 13/124', sourceKind: 'simulated' })
      await d(ids.site, { basis: 'year', label: 'Space heating', itemId: gasItem.id, quantity: '2081.75', unit: 'MMBtu', source: 'SIMULATED: CC0015 FY2023 MMBtu x MECS 2018 NAICS 332 HVAC 31/124', sourceKind: 'simulated' })
    })
    // The drivers show on the map before any product is built (the map reads the places themselves, not the products).
    const before = (await withBooks(ctx.userId, ctx.orgId, (conn) => mapState(conn, ctx.orgId)) as any).plant
    const labels = (id: number) => before.places.find((x: any) => x.id === String(id)).drivers.map((x: any) => x.label).sort()
    expect(labels(ids.mach)).toEqual(['Machine power', 'Machinist'])
    expect(labels(ids.site)).toEqual(['Lighting', 'Space heating'])
    expect(before.products).toEqual([])

    // 4. Two products, each routed through the line's two operations, its parts at the first.
    const build = async (name: string, mins: [string, string], parts: Array<[string, string]>) => {
      const pid = ok(await call(ctx, 'POST', '/products', { from: 'blank', name })).products[0].id
      const edit = (action: string, args: any) => call(ctx, 'POST', `/products/${pid}/edit`, { action, args })
      ok(await edit('addOperation', { name: 'Machining', seq: 10, workCentre: 'Machining' }))
      let d = ok(await edit('addOperation', { name: 'Assembly and test', seq: 20, workCentre: 'Assembly and test' }))
      const ops = Object.values(d.model.recipes as Record<string, any>).flatMap((r: any) => r.operations)
      const op = (n: string) => ops.find((o: any) => o.name === n).id
      ok(await edit('setStepTime', { operationId: op('Machining'), quantity: mins[0], unit: 'min', perOne: true, source: SIM }))
      ok(await edit('setStepTime', { operationId: op('Assembly and test'), quantity: mins[1], unit: 'min', perOne: true, source: SIM }))
      for (const [itemId, kg] of parts) ok(await edit('addFromLibrary', { itemId, operationId: op('Machining'), quantity: kg, unit: 'kg' }))
      ok(await call(ctx, 'POST', `/products/${pid}/save`, { note: 'the R2 base plant (simulated routing and parts, D1)' }))
      return pid as string
    }
    const p1 = await build(P1, ['12', '20'], [[al, '0.30'], [box, '0.12']])
    const p2 = await build(P2, ['18', '30'], [[ss, '0.40'], [box, '0.15']])

    // 5. The share run's own rows: what the steps carry, and the rest shared by units made.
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
    expect(year.minus(HAND.year).abs().lte('0.01')).toBe(true)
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
    // 3 h x 1.5 kWh = 4.5 kWh, at the Library's electricity ($0.0862 and 0.350 kg a kWh: no grid region set here).
    const assembly1 = Number(at('Assembly 1').id)
    await onMap(ctx, (conn, library) => setDriver(conn, ctx.orgId, ctx.userId, assembly1, { basis: 'hour', label: 'Bench power', itemId: 'electricity', quantity: '1.5', unit: 'kWh', source: 'SIMULATED (R2 gate, second company): a centre power no export gives', sourceKind: 'simulated' }, library))
    const after = await figures()
    expect(new Decimal(after.cost).minus(before.cost).toFixed(4)).toBe(new Decimal('4.5').times('0.0862').toFixed(4))
    expect(new Decimal(after.kg).minus(before.kg).toFixed(4)).toBe(new Decimal('4.5').times('0.350').toFixed(4))
  })
})
