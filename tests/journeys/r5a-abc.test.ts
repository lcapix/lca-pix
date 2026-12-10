/**
 * R5a gate (doc 14): true ABC on the base plant CC0015, from an empty company, against the hand work
 * (research/v2/redesign/answer-sets/r5a-abc, r5a-hand.py and its output).
 *
 * The person builds CC0015 as R2 did, drops the plant's profit and loss and payroll by department (SIMULATED, D1,
 * tagged), confirms them on Records, then on the map's Pools: confirms each file's proposals, confirms the practical
 * capacity proposed from the payroll (80% of hours paid), and leaves the rest's keys at cost by machine hours and
 * carbon by kWh. Every figure is read back through the same functions the map's route calls, the products' API and
 * Reports.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import * as XLSX from 'xlsx'
import { describe, expect, it } from 'vitest'
import { company, query, request } from './support'
import { withBooks } from '@/lib/ledger/books'
import { mapState } from '@/lib/agent/plant-map'
import { setDriver } from '@/lib/plant/edit'
import { confirmProposals, poolsState, setPlaceCapacity } from '@/lib/plant/pools-state'
import { buildCC0015, call, CORPUS, ok, onMap, P1, P2 } from './cc0015'
import { drawingAddsUp } from './as-made'

const DIR = path.join(CORPUS, 'base-plant-cc0015')
const PL = 'CC0015-profit-and-loss-simulated.xlsx'
const PAY = 'CC0015-payroll-simulated.xlsx'

// The hand work (r5a-hand.out.txt).
const HAND = {
  placed: {
    outside: ['Sales', 'Advertising'],
    parts: ['Materials, parts, containers and supplies', 'Goods bought for resale', 'Contract work done by others'],
    bills: ['Electricity', 'Natural gas'],
    file: ['Wages, production workers', 'Salaries, other staff', 'Employee benefits and payroll taxes'],
    Machining: ['Repairs, machinery', 'Depreciation'],
  } as Record<string, string[]>,
  pools: { Machining: '3648734.13', 'Assembly and test': '3506805.53', rest: '6033393.31' },
  capacity: { Machining: ['45697', '79.84625096', '18240', '1456395.62', '27457', '2192338.51'], 'Assembly and test': ['77684', '45.14192794', '30400', '1372314.61', '47284', '2134490.92'] },
  [P1]: { cost: '99.859361', kg: '12.180035' },
  [P2]: { cost: '149.789041', kg: '19.229468' },
  restCost: '6220913.00', year: '9107173.71', unused: '4326829.43',
}

describe('R5a gate: activity-based costing on CC0015 from its own spend files', () => {
  it('pools, capacity rates, unused capacity and the rest match the hand work; Reports shows the unused apart', { timeout: 300_000 }, async () => {
    const ctx = await company('R5a ABC CC0015')
    const { ids, p1, p2 } = await buildCC0015(ctx)

    // 1. Records: the two spend files, read and confirmed; each says it is simulated and for 2023.
    for (const name of [PL, PAY]) ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(DIR, name)), name } }))
    let files = ok(await call(ctx, 'GET', '/files')).files as any[]
    for (const name of [PL, PAY]) {
      const f = files.find((x) => x.name.startsWith(name))
      expect(f, `${name} in ${JSON.stringify(files.map((x) => x.name))}`).toBeTruthy()
      const one = ok(await call(ctx, 'GET', `/files/${f.id}`))
      // A layout the rules are not sure of is read once the person confirms its kind and columns (as proposed here).
      if (one.result.asked.length) ok(await call(ctx, 'POST', `/files/${f.id}/answers`, { answers: Object.fromEntries(one.result.asked.map((q: any) => [q.code, q.proposed])) }))
      const read = ok(await call(ctx, 'GET', `/files/${f.id}`)).result
      expect([read.kind.value, read.read.values.simulated, read.read.values.year], `${name} ${JSON.stringify(read.read.values)}`).toEqual([name === PL ? 'spend_by_account' : 'payroll_summary', 'yes', 2023])
    }
    files = ok(await call(ctx, 'GET', '/files')).files as any[]
    // Read only (D-8): Records sends the person to the map's Pools to place the lines.
    for (const name of [PL, PAY]) {
      const f = files.find((x) => x.name.startsWith(name))
      expect([f.stage, f.stageSaid], name).toEqual(['ready', expect.stringMatching(/^0 of \d+ lines placed: place them on the Plant map \(Pools\)$/)])
    }

    // 2. Pools: every line proposed where the hand work places it; the payroll proposes each place's capacity.
    const before = await withBooks(ctx.userId, ctx.orgId, (conn) => poolsState(conn, ctx.orgId))
    const pl = before.files.find((f) => f.name.startsWith(PL))!
    const pay = before.files.find((f) => f.name.startsWith(PAY))!
    expect([pl.kind, pay.kind, pl.simulated, pay.simulated]).toEqual(['spend_by_account', 'payroll_summary', true, true])
    const placedAs = (l: any) => (l.proposal.placed === 'place' ? before.places.find((p) => p.id === l.proposal.placeId)!.name : l.proposal.placed)
    for (const l of pl.lines) {
      const want = Object.entries(HAND.placed).find(([, names]) => names.includes(l.name))?.[0] ?? 'rest'
      expect(placedAs(l), `${l.name}: ${l.proposal.reason}`).toBe(want)
    }
    expect(pay.lines.map((l) => [l.name, placedAs(l)])).toEqual([['Machining', 'Machining'], ['Assembly and test', 'Assembly and test'], ['Salaried staff', 'rest']])
    expect(before.proposals.map((p) => [p.place, p.hours])).toEqual([['Machining', '45697'], ['Assembly and test', '77684']])

    // 3. The person confirms both files' proposals and both capacities (each one map edit, the shares run after it).
    for (const f of [pl, pay]) await onMap(ctx, (conn) => confirmProposals(conn, ctx.orgId, ctx.userId, f.documentId))
    for (const p of before.proposals) await onMap(ctx, (conn) => setPlaceCapacity(conn, ctx.orgId, ctx.userId, Number(p.placeId), p.hours, p.source))
    const after = await withBooks(ctx.userId, ctx.orgId, (conn) => poolsState(conn, ctx.orgId))
    for (const f of after.files) {
      // Placed + not placed = the file's total, to the cent; nothing is left.
      expect([f.notPlaced, new Decimal(f.placed).plus(f.notPlaced).toFixed(2)], f.name).toEqual(['0.00', new Decimal(f.total).toFixed(2)])
    }
    files = ok(await call(ctx, 'GET', '/files')).files as any[]
    for (const name of [PL, PAY]) {
      const f = files.find((x) => x.name.startsWith(name))
      expect([f.stage, f.usedBy], name).toEqual(['in the numbers', ['Plant map']])
    }

    // 4. The map: each place's pool, practical capacity, rate, used (charged) and unused (not charged).
    const plant = ((await withBooks(ctx.userId, ctx.orgId, (conn) => mapState(conn, ctx.orgId))) as any).plant
    for (const [name, [hours, rate, usedH, usedC, unusedH, unusedC]] of Object.entries(HAND.capacity)) {
      const c = plant.places.find((x: any) => x.name === name).capacity
      expect([c.pool, c.hours, c.rate, c.usedHours, c.usedCost, c.unusedHours, c.unusedCost, c.typed, c.simulated], name)
        .toEqual([HAND.pools[name as keyof typeof HAND.pools], hours, rate, usedH, usedC, unusedH, unusedC, false, true])
    }
    // The pool's rate ended the typed hourly rates (Machinist, Assembler); Machine power stays.
    const mach = plant.places.find((x: any) => x.name === 'Machining')
    expect(mach.drivers.map((d: any) => d.label).sort()).toEqual(['Capacity rate, from its pool', 'Machine power'])
    // The site's rest: the bills no step carries plus the spend placed there, by machine hours and kWh.
    const check = plant.bills.find((b: any) => b.placeId === String(ids.site))
    expect([check.spendCost, check.keys.cost.kind, check.keys.carbon.kind]).toEqual([HAND.pools.rest, 'machine_h', 'kWh'])
    // The shared rest holds the spend ("the rest, $6,220,913.00 (with $6,033,393.31 of spend placed at the site's rest)").
    expect(check.sharedCost).toBe(HAND.restCost)

    // 5. Each product per piece; carbon is R2's (the spend files carry dollars only).
    for (const [pid, name] of [[p1, P1], [p2, P2]] as const) {
      const saved = ok(await call(ctx, 'GET', `/products/${pid}`)).answer.saved
      expect([new Decimal(saved.cost).toFixed(6), new Decimal(saved.kg).toFixed(6)], name).toEqual([HAND[name].cost, HAND[name].kg])
      expect(saved.costByCategory.overhead, `${name} overhead`).toBeTruthy()
      const share = saved.operations.find((o: any) => o.operationId === 'site-share')
      expect(share.inputs[0].trace).toContain('of overhead spend placed at the site\'s rest')
    }
    // The year tied: units x per piece = both places' charged hours + machine power + the rest; the unused stays apart.
    const year = new Decimal(45600).times(HAND[P1].cost).plus(new Decimal(30400).times(HAND[P2].cost))
    expect(year.minus(HAND.year).abs().toNumber()).toBeLessThanOrEqual(76000 * 0.0000005)
    expect(new Decimal(HAND.capacity.Machining[3]).plus(HAND.capacity['Assembly and test'][3]).plus(check.carriedCost).plus(HAND.restCost).toFixed(2)).toBe(HAND.year)

    // 6. Reports: the capacity by place, and the cost workbook's Capacity sheet, with the unused apart.
    const reports = ok(await call(ctx, 'GET', '/reports'))
    expect(reports.capacity.map((c: any) => [c.place, c.unusedCost, c.year])).toEqual([['Machining', HAND.capacity.Machining[5], 2023], ['Assembly and test', HAND.capacity['Assembly and test'][5], 2023]])
    const xlsx = await request(ctx, { method: 'GET', path: ['reports', 'cost'] })
    expect(xlsx.status).toBe(200)
    const wb = XLSX.read(xlsx.body as Buffer)
    expect(wb.SheetNames).toContain('Capacity')
    const rows = XLSX.utils.sheet_to_json<any[]>(wb.Sheets.Capacity, { header: 1 })
    const at = (place: string) => rows.find((r) => r[0] === place)!
    expect([at('Machining')[10], at('Assembly and test')[10]]).toEqual([Number(HAND.capacity.Machining[5]), Number(HAND.capacity['Assembly and test'][5])])
    expect(new Decimal(at('Machining')[10]).plus(at('Assembly and test')[10]).toFixed(2)).toBe(HAND.unused)

    // 7. A transport leg (doc 14 R5a item 7; Shreya: "Linked to the part"), added and saved as a person does on the product
    // page: the aluminium carried 800 km (SIMULATED, D1: CC0015's records name no supplier) by USLCI's diesel combination
    // truck. Its t*km are worked from the part's kg, never typed: 0.3 kg x 800 km / 1000 = 0.24 t*km, x 0.0884993171 kg
    // CO2e a t*km (R1's USLCI solve, IPCC AR6) = 0.021239836104 kg a piece (r5a-hand.out.txt, section 7). The truck has no
    // price in the Library, so the cost stays and the leg is named as not costed. A delivery has no mass: the mass words stay.
    const unLegged = ok(await call(ctx, 'GET', `/products/${p1}`))
    const truck = ok(await call(ctx, 'POST', '/library/items', { name: 'Combination truck, diesel', category: 'material' })).item
    const trucks = ok(await request(ctx, { method: 'GET', path: ['library', 'catalogue'], query: { q: 'combination truck diesel' } })).datasets as any[]
    const td = trucks.find((x) => x.name === 'Transport, combination truck; diesel powered')
    expect(td, JSON.stringify(trucks.map((x) => x.name))).toBeTruthy()
    ok(await call(ctx, 'POST', '/library/dataset', { itemId: truck.id, datasetId: td.id }))
    const machining = (Object.values(unLegged.model.recipes)[0] as any).operations.find((o: any) => o.workCentre === 'Machining')
    const al = machining.inputs.find((i: any) => i.kind === 'component' && i.label === 'Aluminium frame stock')
    ok(await call(ctx, 'POST', `/products/${p1}/edit`, { action: 'addLeg', args: { itemId: truck.id, operationId: machining.id, carries: al.itemId, distanceKm: '800' } }))
    const legged = ok(await call(ctx, 'POST', `/products/${p1}/save`, { note: 'R5a gate: a transport leg, SIMULATED distance (D1)' }))
    const leg = legged.answer.saved.operations.flatMap((o: any) => o.inputs).find((i: any) => i.unit === 'tkm')
    expect([leg.label, leg.quantity, leg.cost, leg.kg]).toEqual(['Aluminium frame stock carried 800 km', '0.24', null, '0.02123984'])
    expect(leg.trace).toContain('carries 0.3 kg of Aluminium frame stock per one made 800 km = 0.24 t*km')
    // Each operation's figure is kept to 8 places (lib/model/engine.ts), so the product moves by the exact leg within 1e-8.
    expect(new Decimal(legged.answer.saved.kg).minus(unLegged.answer.saved.kg).minus('0.021239836104').abs().toNumber()).toBeLessThanOrEqual(1e-8)
    expect(legged.answer.saved.cost).toBe(unLegged.answer.saved.cost)
    const massWords = (d: any) => JSON.stringify(d.check).match(/of the [\d,.]+ (g|kg) its parts weigh/)?.[0]
    expect(massWords(legged)).toBe(massWords(unLegged))
    expect(JSON.stringify(legged.check)).not.toMatch(/unknown mass/)
  })
})

// The second company's hand work (r5a-odoo-hand.out.txt): Odoo's own journal, orders, routing and work centre rates.
const ODOO = {
  outside: ['Account Payable', 'Account Receivable', 'Bank', 'Bank Suspense Account', 'Product Sales', 'Tax Received'],
  rest: '622.27',
  // Setup per piece (30 min a run per operation at Assembly 1, SIMULATED, at Odoo's $33.56 an hour): Drawer 2 x 0.5 h x 3
  // runs / 13; the Table carries its Table Top's (0.5 h x 1 run / 1 made); the Desk Combination has no step there.
  setup: { Drawer: new Decimal(3).div(13).times('33.56'), Table: new Decimal('16.78'), 'Desk Combination': new Decimal(0) } as Record<string, Decimal>,
  // The rest by machine hours: Drawer 55 h, Table Top 1.5 h of 56.5 h; the Desk Combination has none; no Table made.
  shares: [['Drawer', '605.75'], ['Table Top', '16.52']],
  // Per piece as a product page reads it: its run line (to the cent) over units made ($605.75 / 13); the exact share
  // ($46.596120) is within half a cent over units made of it.
  share: { Drawer: '46.596154', Table: '0.000000', 'Desk Combination': '0.000000' } as Record<string, string>,
  exact: { Drawer: '46.596120' } as Record<string, string>,
}

describe('R5a gate, the second company: the Odoo demo from its own journal, orders and routing', () => {
  it("its journal is placed and ties to zero; a typed setup is priced at Odoo's own work centre rate; the rest goes by machine hours", { timeout: 300_000 }, async () => {
    const ctx = await company('R5a ABC Odoo')
    const dir = path.join(CORPUS, 'erp-odoo')
    const id: Record<string, string> = {}
    const drop = async (f: string) => {
      id[f] = ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(dir, f)), name: f } })).files?.[0]?.id ?? ok(await call(ctx, 'GET', '/files')).files.find((x: any) => x.name === f).id
      const one = ok(await call(ctx, 'GET', `/files/${id[f]}`))
      if (one.result.asked.length) ok(await call(ctx, 'POST', `/files/${id[f]}/answers`, { answers: Object.fromEntries(one.result.asked.map((q: any) => [q.code, q.proposed])) }))
    }
    for (const f of ['bills_of_materials.csv', 'operations.csv', 'work_centers.csv', 'products.csv', 'manufacturing_orders.csv']) await drop(f)
    ok(await call(ctx, 'POST', '/products', { from: 'odoo', boms: id['bills_of_materials.csv'], operations: id['operations.csv'], workCentres: id['work_centers.csv'], items: id['products.csv'] }))
    const products = ok(await call(ctx, 'GET', '/products')).products as any[]
    // The Table Top and the Wood Panel are made parts (inside the Table), so they are no products of their own.
    expect(products.map((p) => p.name).sort()).toEqual(['Desk Combination', 'Drawer', 'Plastic Laminate', 'Table', 'Table Kit'])
    const NAMES = ['Drawer', 'Table', 'Desk Combination']
    const saved = async () => Object.fromEntries(await Promise.all(NAMES.map(async (n) => [n, ok(await call(ctx, 'GET', `/products/${products.find((p) => p.name === n).id}`)).answer.saved])))
    const plantNow = async () => ((await withBooks(ctx.userId, ctx.orgId, (conn) => mapState(conn, ctx.orgId))) as any).plant
    const assembly1 = Number((await plantNow()).places.find((x: any) => x.name === 'Assembly 1').id)
    // Assembly 1's bench power, the R2 gate's simulated driver: it makes Assembly 1 a powered place (machine hours).
    await onMap(ctx, (conn, library) => setDriver(conn, ctx.orgId, ctx.userId, assembly1, { basis: 'hour', label: 'Bench power', itemId: 'electricity', quantity: '1.5', unit: 'kWh', source: 'SIMULATED (R2 gate, second company): a centre power no export gives', sourceKind: 'simulated' }, library))
    const before = await saved()

    // 1. A setup typed at Assembly 1 (SIMULATED: Odoo's export gives its work centres' setup as 0): 30 min a run. Assembly 1
    // has no rate on the map, so each setup is priced at the step's own rate, Odoo's cost per hour for Assembly 1.
    await onMap(ctx, (conn, library) => setDriver(conn, ctx.orgId, ctx.userId, assembly1, { basis: 'batch', label: 'Setup', minutes: '30', source: 'SIMULATED (R5a gate, second company): a setup per run no export gives', sourceKind: 'simulated' }, library))
    const mid = await saved()
    for (const n of NAMES) expect(new Decimal(mid[n].cost).minus(before[n].cost).toFixed(4), n).toBe(ODOO.setup[n].toFixed(4))
    const drawerSetup = mid.Drawer.operations.flatMap((o: any) => o.inputs).filter((i: any) => i.inputId.includes('~step-'))
    expect(drawerSetup.map((i: any) => [i.label, i.cost])).toEqual([["Setup (Assembly 1 time, the step's rate)", expect.any(String)], ["Setup (Assembly 1 time, the step's rate)", expect.any(String)]])
    // No order of the Table in 2026 (its one order is a draft): its own setup waits for its runs, and says so.
    expect(JSON.stringify(mid.Table)).toContain('runs:')

    // 2. Records: Odoo's journal, its own format, read as stated; Records sends the person to Pools.
    await drop('journal_items.csv')
    const journal = ok(await call(ctx, 'GET', `/files/${id['journal_items.csv']}`)).result
    expect([journal.kind.value, journal.read.values.simulated ?? null]).toEqual(['spend_by_account', null])
    const listed = (ok(await call(ctx, 'GET', '/files')).files as any[]).find((x) => x.name === 'journal_items.csv')
    expect([listed.stage, listed.stageSaid]).toEqual(['ready', '0 of 7 lines placed: place them on the Plant map (Pools)'])

    // 3. Pools: Expenses to the site's rest, every other account outside; no payroll, so no capacity is proposed.
    const pools = await withBooks(ctx.userId, ctx.orgId, (conn) => poolsState(conn, ctx.orgId))
    const jf = pools.files.find((f) => f.name === 'journal_items.csv')!
    expect(jf.simulated).toBe(false)
    expect(Object.fromEntries(jf.lines.map((l) => [l.name, l.proposal.placed]))).toEqual({ Expenses: 'rest', ...Object.fromEntries(ODOO.outside.map((n) => [n, 'outside'])) })
    expect(pools.proposals).toEqual([])
    await onMap(ctx, (conn) => confirmProposals(conn, ctx.orgId, ctx.userId, jf.documentId))
    const tied = (await withBooks(ctx.userId, ctx.orgId, (conn) => poolsState(conn, ctx.orgId))).files.find((f) => f.name === 'journal_items.csv')!
    expect([tied.total, tied.notPlaced, new Decimal(tied.placed).plus(tied.notPlaced).toFixed(2)].map((x) => new Decimal(x).toFixed(2))).toEqual(['0.00', '0.00', '0.00'])

    // 4. The site's rest is the spend alone (no bills here), shared by machine hours.
    const plant = await plantNow()
    const site = plant.places.find((x: any) => x.kind === 'site')
    const check = plant.bills.find((b: any) => b.placeId === String(site.id))
    expect([check.spendCost, check.sharedCost, check.keys.cost.kind]).toEqual([ODOO.rest, ODOO.rest, 'machine_h'])
    // The run's lines: the made part takes its share by its own orders, as a product does; together they are the rest.
    const lines = await query(ctx, `SELECT made_name, sum(cost)::text AS cost FROM allocation_run_lines WHERE org_id = ? AND run_id = (SELECT max(run_id) FROM allocation_runs WHERE org_id = ?) AND cost <> 0 GROUP BY made_name ORDER BY made_name`, [ctx.orgId, ctx.orgId])
    expect(lines.map((l: any) => [l.made_name, new Decimal(l.cost).toFixed(2)])).toEqual(ODOO.shares)
    const after = await saved()
    for (const n of NAMES) expect(new Decimal(after[n].cost).minus(mid[n].cost).toFixed(6), n).toBe(ODOO.share[n])
    expect(new Decimal(ODOO.share.Drawer).minus(ODOO.exact.Drawer).abs().toNumber()).toBeLessThanOrEqual(0.005 / 13)

    // 5. Reports: no pool at a place, so no capacity rows.
    expect(ok(await call(ctx, 'GET', '/reports')).capacity).toEqual([])

    // 6. F9: each product's "As made" drawing adds up, the Table's made Table Top drawn as a branch into its step.
    const cards = Object.fromEntries(NAMES.map((n) => [n, drawingAddsUp(after[n], n)]))
    expect(after.Table.operations.some((o: any) => o.inputs.some((i: any) => i.made)), 'the Table has a made part').toBe(true)
    expect(Object.values(cards).every((c) => c > 0), JSON.stringify(cards)).toBe(true)
  })
})
