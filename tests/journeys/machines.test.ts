/**
 * Plan item 2 gate (2026-12-10): machines inside their places on the base plant CC0015, from an empty company, against
 * the hand work (research/v2/redesign/answer-sets/machines, machines-hand.py and its output).
 *
 * The person builds CC0015 as R2 did, drops the plant's profit and loss, payroll and fixed-asset list (SIMULATED, D1,
 * tagged), confirms them on Records, then on the map's Pools confirms each file's proposals (each machine to the place
 * its Location names; the P&L's depreciation split in the asset list; its machinery repairs split by the machines'
 * maintenance plans) and the practical capacities, and takes Machining's power from its machines. Every figure is read
 * back through the functions the map's route calls, the products' API and the forecast's.
 *
 * Since 2026-12-10 (Shreya: "yes store machines in assets", then migrate-293) each machine is a row of `assets`, written
 * by the list's confirm with its power and plan, and its Pub 946 years are 'tax' rows of asset_depreciation, never posted.
 * The map, Pools, the rates, its power and the forecast read it from there, and the books leave it out (tax book only).
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { company, query, request } from './support'
import { withBooks } from '@/lib/ledger/books'
import { mapState } from '@/lib/agent/plant-map'
import { confirmProposals, placeSpendLine, poolsState, setPlaceCapacity } from '@/lib/plant/pools-state'
import { setMachinePower } from '@/lib/plant/machines'
import { syncListAssets } from '@/lib/plant/asset-rows'
import { forecast as booksForecast } from '@/lib/forecast/project'
import { listAssets, runDepreciation } from '@/lib/costing/assets'
import { loadWorkspace } from '@/lib/workspace/sql'
import { buildCC0015, call, CORPUS, ok, onMap, P1, P2 } from './cc0015'

const DIR = path.join(CORPUS, 'base-plant-cc0015')
const PL = 'CC0015-profit-and-loss-simulated.xlsx'
const PAY = 'CC0015-payroll-simulated.xlsx'
const ASSETS = 'CC0015-asset-list-simulated.xlsx'
const AS_OF = { asOf: '2026-12-08' }
// As R3: the clock on the forecast's day, so the products' recipes are in force on it.
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-08T17:00:00Z') }) })
afterAll(() => { vi.useRealTimers() })

// The hand work (machines-hand.out.txt).
const HAND = {
  tie: '1092869.88',
  repairs: '451780.93', plans: '42290.00',
  pools: { Machining: '2998273.69', 'Assembly and test': '3532711.65', rest: '6657947.63' },
  rates: { Machining: '65.61204652', 'Assembly and test': '45.47540871' },
  machineDep: { Machining: '442409.44', 'Assembly and test': '25906.12', rest: '624554.32' },
  power: '13.5153',
  [P1]: { cost: '103.971863', kg: '12.180035' },
  [P2]: { cost: '155.957795', kg: '19.229468' },
  // UMC-1: placed 1 July 2023, basis $242,075.11 (FA527022F0055's $221,404.04 moved from 2022 to 2023 by WPU1141),
  // 14.29% in 2023, 12.49% in 2026; one HFO PM inspection a year $2,795; 22.4 kW x 0.66 x 1/22 = 0.672 kWh an hour of Machining's work.
  umc1: { name: 'UMC-1 Haas UMC-750 5-axis machining centre', dep: '34592.53', plan: '2795.00', kwh: '0.672', in2026: '30235.18' },
  // Since 2026-12-10 each machine's schedule is its row's (macrs(): the last year takes what rounding left), so a machine
  // in its last year moves by a cent or two from the per-year rounding before (2019's machines in 2026, 2020's in 2027).
  forecast: {
    2026: { dep: '221551.50', maint: '42290.00', rate: '51.81794910', asm: '45.29238389', rates: '2322047.86', overhead: '6352711.29' },
    2027: { dep: '166518.37', maint: '42290.00', rate: '50.61364400', asm: '45.25814827', rates: '2299040.57', overhead: '6351428.71' },
    2030: { dep: '28349.25', maint: '42290.00', rate: '47.59005121', asm: '45.15619626', rates: '2240790.90', overhead: '6034091.67' },
  } as Record<number, { dep: string; maint: string; rate: string; asm: string; rates: string; overhead: string }>,
}

describe('Plan item 2 gate: machines inside their places on CC0015', () => {
  it("a machine's depreciation, maintenance and energy reach its place's pool and the step's rate; the list ties; the forecast uses the plan", { timeout: 300_000 }, async () => {
    const ctx = await company('Machines CC0015')
    const { ids, p1, p2 } = await buildCC0015(ctx)

    // 1. Records: the three spend files, read and confirmed; each says it is simulated.
    for (const name of [PL, PAY, ASSETS]) ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(DIR, name)), name } }))
    let files = ok(await call(ctx, 'GET', '/files')).files as any[]
    for (const name of [PL, PAY, ASSETS]) {
      const f = files.find((x) => x.name.startsWith(name))
      expect(f, `${name} in ${JSON.stringify(files.map((x) => x.name))}`).toBeTruthy()
      const one = ok(await call(ctx, 'GET', `/files/${f.id}`))
      if (one.result.asked.length) ok(await call(ctx, 'POST', `/files/${f.id}/answers`, { answers: Object.fromEntries(one.result.asked.map((q: any) => [q.code, q.proposed])) }))
      const read = ok(await call(ctx, 'GET', `/files/${f.id}`)).result
      expect([read.kind.value, read.read.values.simulated], `${name} ${JSON.stringify(read.read.values)}`).toEqual([name === PL ? 'spend_by_account' : name === PAY ? 'payroll_summary' : 'asset_list', 'yes'])
    }

    // 1b. The confirm wrote the list's 44 lines to `assets` (nothing has read the map yet): each at the place its Location
    //     names, with its power and plan, the tax book only; its Pub 946 years as tax rows, the 2023 ones tying to the
    //     P&L's 6200 to the cent; nothing posted.
    const assetDoc = Number(files.find((x) => x.name.startsWith(ASSETS)).id.replace(/^d/, ''))
    const ROWS = `SELECT a.asset_id, a.tag, a.asset_name, c.center_name, c.place_kind, a.cost::text AS cost, a.salvage::text AS salvage, a.method, a.life_months,
                         a.macrs_class, a.placed_in_service::text AS pis, a.acquired_on::text AS acq, a.rated_kw::text AS kw, a.load_factor::text AS lf,
                         a.hours_share::text AS share, a.maintenance_plan AS plan, a.maintenance_per_year::text AS plan_year, a.document_id, a.source
                    FROM assets a JOIN cost_centers c ON c.cost_center_id = a.cost_center_id AND c.org_id = a.org_id WHERE a.org_id = ? ORDER BY a.asset_id`
    const listed = await query(ctx, ROWS, [ctx.orgId])
    expect(listed).toHaveLength(44)
    expect(listed.every((r) => r.tag.startsWith(`list:d${assetDoc}:r`))).toBe(true)
    const at0 = (w: string) => listed.filter((r) => (r.place_kind === 'site' ? 'rest' : r.center_name) === w).length
    expect([at0('Machining'), at0('Assembly and test'), at0('rest')]).toEqual([25, 16, 3])
    const u = listed.find((r) => r.asset_name === HAND.umc1.name)
    expect([u.tag, u.cost, u.salvage, u.method, u.life_months, u.macrs_class, u.pis, u.acq, u.kw, u.lf, u.share, u.plan_year, u.document_id, u.source])
      .toEqual([`list:d${assetDoc}:r4`, '242075.11', '0.00', 'macrs', null, '7-year', '2023-07-01', '2023-07-01', '22.4000', '0.6600', '0.045454545454545455', '2795.00', assetDoc, `${ASSETS} row 4`])
    expect(u.plan).toMatch(/^Haas VMC maintenance schedule RD0080/)
    // As the file has them (openpyxl count): 38 lines with a rated kW, 22 with a share of hours and a plan's cost.
    expect([listed.filter((r) => r.kw != null).length, listed.filter((r) => r.share != null).length, listed.filter((r) => r.plan_year != null).length]).toEqual([38, 22, 22])
    const tax = async () => (await query(ctx, `SELECT count(*)::int AS n, count(*) FILTER (WHERE entry_id IS NOT NULL)::int AS posted,
        COALESCE(SUM(amount) FILTER (WHERE period_start = '2023-01-01'), 0)::text AS y2023 FROM asset_depreciation WHERE org_id = ? AND book = 'tax'`, [ctx.orgId]))[0]
    // 44 seven-year assets, eight tax years each; none posted; 2023's are the P&L's 6200.
    expect(await tax()).toEqual({ n: 352, posted: 0, y2023: HAND.tie })
    const nothingPosted = async () => (await query(ctx, `SELECT (SELECT count(*)::int FROM asset_depreciation WHERE org_id = ? AND book = 'book') AS dep, (SELECT count(*)::int FROM journal_entries WHERE org_id = ?) AS entries`, [ctx.orgId, ctx.orgId]))[0]
    const posted0 = await nothingPosted()
    expect(posted0.dep).toBe(0)
    // Confirmed again (twice): the same 44 rows and 352 tax years, updated in place, never added twice.
    for (let i = 0; i < 2; i++) await withBooks(ctx.userId, ctx.orgId, async (conn) => { const { ws } = await loadWorkspace(conn, ctx.orgId, { lines: { kinds: ['asset_list'] } }); return syncListAssets(conn, ctx.orgId, ctx.userId, ws) })
    expect((await query(ctx, ROWS, [ctx.orgId])).map((r) => r.asset_id)).toEqual(listed.map((r) => r.asset_id))
    expect(await tax()).toEqual({ n: 352, posted: 0, y2023: HAND.tie })
    // Rows kept before migrate-293 (no fields, no tax years): they get them on the first read (here, the Pools panel).
    await query(ctx, `DELETE FROM asset_depreciation WHERE org_id = ? AND book = 'tax'`, [ctx.orgId])
    await query(ctx, `UPDATE assets SET rated_kw = NULL, load_factor = NULL, hours_share = NULL, maintenance_plan = NULL, maintenance_per_year = NULL, document_id = NULL, source = NULL WHERE org_id = ?`, [ctx.orgId])

    // 2. Pools: each machine proposed to the place its Location names; the P&L's depreciation to the asset list; its
    //    machinery repairs split by the machines' plans (only Machining's machines have a priced plan: all of it there).
    const before = await withBooks(ctx.userId, ctx.orgId, (conn) => poolsState(conn, ctx.orgId))
    expect(await query(ctx, ROWS, [ctx.orgId])).toEqual(listed)
    expect(await tax()).toEqual({ n: 352, posted: 0, y2023: HAND.tie })
    const pl = before.files.find((f) => f.name.startsWith(PL))!
    const pay = before.files.find((f) => f.name.startsWith(PAY))!
    const assets = before.files.find((f) => f.name.startsWith(ASSETS))!
    expect([assets.kind, assets.simulated, assets.total]).toEqual(['asset_list', true, HAND.tie])
    const placeName = (id: string | null) => before.places.find((p) => p.id === id)?.name
    const proposedAt = (l: any) => (l.proposal.placed === 'place' ? placeName(l.proposal.placeId) : l.proposal.placed)
    const byWhere = (w: string) => assets.lines.filter((l) => proposedAt(l) === w).length
    expect([byWhere('Machining'), byWhere('Assembly and test'), byWhere('rest')]).toEqual([25, 16, 3])
    expect(assets.lines.find((l) => l.name === HAND.umc1.name)!.proposal.reason).toBe('its row in the asset register puts it at Machining')
    const dep = pl.lines.find((l) => l.name === 'Depreciation')!
    expect([dep.proposal.placed, dep.proposal.reason]).toEqual(['file', expect.stringContaining(ASSETS)])
    const rep = pl.lines.find((l) => l.name === 'Repairs, machinery')!
    expect([rep.proposal.placed, placeName(rep.proposal.placeId), rep.proposal.reason]).toEqual(['place', 'Machining', expect.stringContaining("split by the machines' maintenance plans")])
    expect(rep.proposal.parts).toEqual([{ placed: 'place', placeId: String(ids.mach), amount: HAND.repairs }])
    // The tie: the list's depreciation is the accounts' depreciation line, to the cent.
    expect(before.machines?.tie).toEqual({ list: HAND.tie, accounts: HAND.tie, gap: '0.00', lines: ['Depreciation'] })
    expect(before.machines?.repairs).toEqual({ line: 'Repairs, machinery', amount: HAND.repairs, plan: HAND.plans })

    // 3. The person confirms the three files' proposals and both capacities.
    for (const f of [pl, pay, assets]) await onMap(ctx, (conn) => confirmProposals(conn, ctx.orgId, ctx.userId, f.documentId))
    for (const p of before.proposals) await onMap(ctx, (conn) => setPlaceCapacity(conn, ctx.orgId, ctx.userId, Number(p.placeId), p.hours, p.source))
    const after = await withBooks(ctx.userId, ctx.orgId, (conn) => poolsState(conn, ctx.orgId))
    for (const f of after.files) expect([f.notPlaced, new Decimal(f.placed).plus(f.notPlaced).toFixed(2)], f.name).toEqual(['0.00', new Decimal(f.total).toFixed(2)])

    // 3b. A machine's row moves with its line on Pools, and back.
    const rowAt = async () => (await query(ctx, `SELECT c.center_name FROM assets a JOIN cost_centers c ON c.cost_center_id = a.cost_center_id AND c.org_id = a.org_id WHERE a.org_id = ? AND a.asset_name = ?`, [ctx.orgId, HAND.umc1.name])).map((r) => r.center_name)
    for (const [to, name] of [[ids.asm, 'Assembly and test'], [ids.mach, 'Machining']] as const) {
      await onMap(ctx, (conn) => placeSpendLine(conn, ctx.orgId, ctx.userId, assets.documentId, HAND.umc1.name, [{ amount: HAND.umc1.dep, placed: 'place', placeId: String(to) }]))
      expect(await rowAt()).toEqual([name])
    }

    // 4. A named machine: its depreciation is a line of its place's pool; its plan and its power are on the map.
    const umcLine = await query(ctx, `SELECT l.amount::text AS amount, l.placed, l.cost_center_id FROM pool_lines l WHERE l.org_id = ? AND l.line_ref = ? AND l.ended_at IS NULL`, [ctx.orgId, HAND.umc1.name])
    expect(umcLine.map((r) => [r.amount, r.placed, Number(r.cost_center_id)])).toEqual([[HAND.umc1.dep, 'place', ids.mach]])
    let plant = ((await withBooks(ctx.userId, ctx.orgId, (conn) => mapState(conn, ctx.orgId))) as any).plant
    let mach = plant.places.find((x: any) => x.name === 'Machining')
    const umc = mach.machines.machines.find((m: any) => m.name === HAND.umc1.name)
    expect([umc.where, umc.depreciation, umc.matchesTable, umc.table, umc.planPerYear, umc.kwhPerHour, umc.schedule.find((s: any) => s.year === 2026).amount])
      .toEqual(['placed', HAND.umc1.dep, true, 'Table A-1, 7-year', HAND.umc1.plan, HAND.umc1.kwh, HAND.umc1.in2026])
    // Read from its row, the tax book only.
    expect([umc.from, typeof umc.assetId, umc.book]).toEqual(['row', 'number', 'Tax book only: MACRS 7-year by IRS Publication 946 Table A-1 (half-year). No book life: the list states none'])
    expect(plant.places.flatMap((x: any) => x.machines?.machines ?? []).filter((m: any) => m.from !== 'row')).toEqual([])
    // From the columns, not the file: a change to its row is what the map shows (and back).
    for (const kw of ['44.8', '22.4']) {
      await query(ctx, `UPDATE assets SET rated_kw = ? WHERE org_id = ? AND asset_name = ?`, [kw, ctx.orgId, HAND.umc1.name])
      const p = ((await withBooks(ctx.userId, ctx.orgId, (conn) => mapState(conn, ctx.orgId))) as any).plant
      expect(p.places.find((x: any) => x.name === 'Machining').machines.machines.find((m: any) => m.name === HAND.umc1.name).kw).toBe(kw)
    }
    expect([mach.machines.machines.length, mach.machines.depreciation, mach.machines.repairs, mach.machines.planPerYear, mach.machines.power.kwhPerHour, mach.machines.powerNow])
      .toEqual([25, HAND.machineDep.Machining, HAND.repairs, HAND.plans, HAND.power, '43.4'])

    // 5. The pools and rates: the machines' depreciation and the repairs are in Machining's pool; its rate is the pool
    //    over its practical capacity. The rest holds the not-itemised line, the compressor and the forklift.
    for (const name of ['Machining', 'Assembly and test'] as const) {
      const c = plant.places.find((x: any) => x.name === name).capacity
      expect([c.pool, c.rate], name).toEqual([HAND.pools[name], HAND.rates[name]])
    }
    const check = plant.bills.find((b: any) => b.placeId === String(ids.site))
    expect(check.spendCost).toBe(HAND.pools.rest)
    expect(plant.machines.others.find((o: any) => o.placeId == null && o.place.endsWith("'s rest")).depreciation).toBe(HAND.machineDep.rest)

    // 6. Energy: the person takes Machining's power from its machines (one click on the map); its step takes it.
    await onMap(ctx, async (conn) => { const { ws } = await loadWorkspace(conn, ctx.orgId); return setMachinePower(conn, ctx.orgId, ctx.userId, ids.mach, ws, ws.library) })
    plant = ((await withBooks(ctx.userId, ctx.orgId, (conn) => mapState(conn, ctx.orgId))) as any).plant
    mach = plant.places.find((x: any) => x.name === 'Machining')
    const power = mach.drivers.find((d: any) => d.label === 'Machine power')
    expect([power.quantity, power.unit, power.source.kind]).toEqual([HAND.power, 'kWh', 'simulated'])
    expect(power.source.label).toMatch(/^From its 22 machines on CC0015-asset-list-simulated\.xlsx/)
    expect(mach.machines.powerNow).toBe(HAND.power)

    // 7. Each product per piece: the rates from the pools, the machine power, the rest by machine hours. Carbon is R5a's:
    //    the machines move energy from the steps to the rest, shared by the same kWh key.
    for (const [pid, name] of [[p1, P1], [p2, P2]] as const) {
      const saved = ok(await call(ctx, 'GET', `/products/${pid}`)).answer.saved
      expect([new Decimal(saved.cost).toFixed(6), new Decimal(saved.kg).toFixed(6)], name).toEqual([HAND[name].cost, HAND[name].kg])
    }

    // 8. The forecast: each year after 2023 takes the plan, never 2023's actuals as well.
    const fc = ok(await call(ctx, 'GET', '/forecast', undefined, AS_OF))
    expect(fc.mode, fc.notFromProduction).toBe('production')
    const m = fc.production.machines
    expect(m.said).toMatch(/^After 2023 the machines cost what their plan says, never 2023's actuals as well/)
    const at = (place: string) => m.places.find((x: any) => x.place === place)
    expect(at('Machining').actual).toEqual({ depreciation: HAND.machineDep.Machining, repairs: HAND.repairs })
    for (const [y, h] of Object.entries(HAND.forecast)) {
      const mm = at('Machining').years.find((x: any) => x.year === Number(y))
      const aa = at('Assembly and test').years.find((x: any) => x.year === Number(y))
      const rr = m.places.find((x: any) => x.placeId == null).years.find((x: any) => x.year === Number(y))
      expect([mm.depreciation, mm.maintenance, mm.rate, aa.rate, rr.overhead], `${y}`).toEqual([h.dep, h.maint, h.rate, h.asm, h.overhead])
      const py = fc.production.years.find((x: any) => x.year === Number(y))
      expect([py.all.rates, py.all.overhead], `${y} the products`).toEqual([h.rates, h.overhead])
    }
    const named = fc.production.products.find((x: any) => x.id === p1)
    expect(named.rates).toContain(`Machining, Capacity rate, from its pool: $${new Decimal(HAND.rates.Machining).times('0.2').toDecimalPlaces(6).toString()} a piece, after 2023 moved by its machines' plan`)

    // 9. Depreciation lands once. The rows keep the tax book only, so the books' readers leave them out wherever the books
    //    are kept: no schedule in the books forecast, nothing for a depreciation run to post, nothing posted at all.
    for (const kept of ['elsewhere', 'lcapix']) {
      await query(ctx, `UPDATE org_settings SET books_kept_in = ? WHERE org_id = ?`, [kept, ctx.orgId])
      const books = await withBooks(ctx.userId, ctx.orgId, (conn) => booksForecast(conn, ctx.orgId, { as_of: '2026-12-08' } as any))
      expect(JSON.stringify(books), kept).not.toContain("the asset's depreciation schedule")
      const run = await withBooks(ctx.userId, ctx.orgId, (conn) => runDepreciation(conn, ctx.orgId, { through: '2026-12-31' }))
      expect([run.entries, run.waiting], kept).toEqual([[], []])
      expect(await nothingPosted(), kept).toEqual(posted0)
    }
    await query(ctx, `UPDATE org_settings SET books_kept_in = 'elsewhere' WHERE org_id = ?`, [ctx.orgId])
    expect(await tax()).toEqual({ n: 352, posted: 0, y2023: HAND.tie })
    // The register lists them (tax book only) and sets none of them against the ledger's 1500 or 1510.
    const reg = await withBooks(ctx.userId, ctx.orgId, (conn) => listAssets(conn, ctx.orgId, '2026-12-08'))
    expect([reg.assets.filter((a) => a.method === 'macrs').length, reg.reconciliation]).toEqual([44, []])
  })
})
