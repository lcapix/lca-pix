/**
 * The Stage 6 gate (finish-line answer 3): the retailer and CDP pack for two real plants, each from an empty company and
 * the plant's own files (corpus/itac/<plant>-annual-records.xlsx, Stage 4's gate file, and <plant>-recommendations.xlsx,
 * Stage 5's), every figure traced to a row. Expected figures are discovery's answer set, research/v2/redesign/
 * answer-sets/itac-tt0355-gt1003.md ("Answer 3", "Answer 2", "Decoded" and the rounding rule, as corrected 2026-12-03),
 * never figures worked out here:
 *   TT0355: scope 1 414.208 t CO2e (natural gas 346,305.236 kg, LPG 67,902.461 kg); scope 2 location-based 793.049 t
 *     CO2e; market-based 804.865 t CO2 (Green-e 2025 residual mix, SRVC, CO2 only); 1,207.257 t; projects: cut 8 alone
 *     88,152.714 kg = 88.153 t, cut 2 (R6) avoids no tonnes; scope 3 every category left out with its reason; one
 *     product, so a customer's share is what it bought x 1,207.257 t / 140,400 thousand feet and needs customer volumes.
 *   GT1003: scope 1 1,500.373 t CO2e; scope 2 716.305 t CO2e location-based, 726.977 t CO2 market-based; total
 *     2,216,677.439 kg (exact, rounded once) = 2,216.677 t; cut 9 87,324.891 kg (295,904.747 less on electricity,
 *     208,579.856 more on gas, shown); the unit is missing, so no allocation.
 *
 *   set -a && . ./.env.stage6.local && set +a && node_modules/.bin/vitest run -c vitest.journeys.config.ts tests/journeys/stage6-gate.test.ts
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import type { ApiResponse } from '@/lib/workspace/api'
import { company, request, type Company } from './support'

const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(process.cwd(), '..', 'corpus')
const AS_OF = '2026-12-03'
const VENDOR = 'Utility (the ITAC record does not name it)'
const records = (plant: string) => path.join(CORPUS, 'itac', `${plant}-annual-records.xlsx`)
const recommendations = (plant: string) => path.join(CORPUS, 'itac', `${plant}-recommendations.xlsx`)
const RESIDUAL = 'No certificates or supplier rate on record, so the residual mix applies (Green-e 2025, SERC Virginia/Carolina). CO2 only: Green-e publishes no CH4 or N2O residual rates.'
const THOUSAND_FEET = 'thousand feet (the records do not say linear or square)'

const call = async (ctx: Company, method: 'GET' | 'POST', p: string, body?: unknown) => {
  const [route, qs] = p.split('?')
  return request(ctx, { method, path: route.split('/').filter(Boolean), body, query: Object.fromEntries(new URLSearchParams(qs ?? '')) })
}
const ok = (res: ApiResponse) => { expect(res.status, JSON.stringify(res.json)).toBe(200); return res.json as any }
const drop = async (ctx: Company, file: string) => ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(file), name: path.basename(file) } })).file
const confirm = async (ctx: Company, id: string) => {
  const q = ok(await call(ctx, 'GET', `/files/${id}`)).result.asked.find((x: any) => x.code === 'confirm_columns')
  if (q) ok(await call(ctx, 'POST', `/files/${id}/answers`, { answers: { confirm_columns: q.proposed } }))
}
/** STAGE6_DUMP=dir writes what the gate read there, to look at the words whole. */
const dump = (name: string, x: unknown) => { if (process.env.STAGE6_DUMP) writeFileSync(path.join(process.env.STAGE6_DUMP, `${name}.json`), JSON.stringify(x, null, 1)) }

/** As Stages 4 and 5 gate it: an empty company, the year's records, the region, the product, the plant's cuts on Plan. */
async function plant(id: string) {
  const ctx = await company(`Stage 6 ${id}`)
  // Before anything is dropped, Home says where to start and the pack is not ready.
  expect(ok(await call(ctx, 'GET', '/home')).empty).toBe(true)
  expect(ok(await call(ctx, 'GET', '/reports/pack')).ready).toBe(false)
  const name = path.basename(records(id))
  await drop(ctx, records(id))
  const files = ok(await call(ctx, 'GET', '/files')).files
  const tab = (t: string) => files.find((f: any) => f.name === `${name} › ${t}.csv`).id
  for (const t of ['Energy', 'Production']) await confirm(ctx, tab(t))
  ok(await call(ctx, 'POST', `/files/${tab('Energy')}/post`, { vendor: VENDOR }))
  ok(await call(ctx, 'POST', '/site/facility', { region_code: 'SRVC' }))
  ok(await call(ctx, 'POST', '/products', { from: 'site' }))
  const recs = await drop(ctx, recommendations(id))
  await confirm(ctx, recs.id)
  ok(await call(ctx, 'POST', `/files/${recs.id}/post`, {}))
  return ctx
}
const approve = async (ctx: Company, numbers: number[]) => {
  const p = ok(await call(ctx, 'GET', `/plan?asOf=${AS_OF}`))
  for (const n of numbers) ok(await call(ctx, 'POST', `/plan/status?asOf=${AS_OF}`, { id: p.options.find((o: any) => o.number === n).id, status: 'approved' }))
}
const pack = async (ctx: Company) => ok(await call(ctx, 'GET', `/reports/pack?asOf=${AS_OF}`))

/** Every line of a scope names the workbook's Energy tab and its rows. */
const traced = (lines: any[]) => lines.length > 0 && lines.every((l) => /annual-records\.xlsx › Energy\.csv rows? \d/.test(l.from))

describe.skipIf(!existsSync(records('TT0355')) || !existsSync(recommendations('TT0355')))('Stage 6 gate: the pack for ITAC TT0355 (NC, carpet underlay)', () => {
  it("scope 1 414.208 t, scope 2 793.049 t CO2e and 804.865 t CO2, 1,207.257 t; cut 8 avoids 88.153 t, the R6 cut none; each line traced to the workbook's rows", async () => {
    const ctx = await plant('TT0355')
    const before = await pack(ctx)
    expect([before.year, before.ready, before.retailer.avoidedTPerYear]).toEqual([2026, true, null])
    await approve(ctx, [8, 2])
    const p = await pack(ctx)
    dump('gate-tt0355-pack', p)
    const [one, two, market] = p.scopes
    expect([one.t, two.t, market.t]).toEqual(['414.208', '793.049', '804.865'])
    expect([one.gas, two.gas, market.gas]).toEqual(['CO2e', 'CO2e', 'CO2'])
    expect(one.lines.map((l: any) => [l.what, l.t]).sort()).toEqual([['LPG (liquefied petroleum gas)', '67.902'], ['Natural gas', '346.305']])
    expect(two.lines.map((l: any) => [l.what, new Decimal(l.quantity).toFixed(0), l.unit, l.t])).toEqual([['Electricity from the grid', '2948091', 'kWh', '793.049']])
    expect(market.note).toBe(RESIDUAL)
    expect([traced(one.lines), traced(two.lines), traced(market.lines)]).toEqual([true, true, true])
    expect(p.checks.filter((c: any) => c.verdict === 'fails')).toEqual([])
    expect(p.retailer.scope1And2.t).toBe('1207.257')
    // Projects: cut 8 in ITAC's own words, 88.153 t; cut 2 (R6, one-time revenue) avoids no tonnes and is said so.
    expect(p.retailer.projects.map((x: any) => [x.number, x.name, x.tPerYear])).toEqual([[8, 'Use adjustable frequency drive or multiple speed motors on existing system', '88.153']])
    expect(p.retailer.projects[0].nameSource).toBe('https://itac.university/index/arc/2.4146')
    expect(p.retailer.avoidedTPerYear).toBe('88.153')
    expect(p.retailer.avoidedSaid).toMatch(/1 accepted cut saves money, not energy \(one-time revenue or avoided cost\), so it avoids no tonnes and is not counted/)
    // Scope 3: every category listed, left out with its reason; purchased goods have no invoices in this record.
    expect([p.scope3.length, p.scope3.filter((r: any) => r.counted).length]).toEqual([15, 0])
    expect(p.scope3.every((r: any) => /^not counted: /.test(r.said) && !/nothing/i.test(r.said))).toBe(true)
    expect(p.scope3[0].said).toMatch(/no purchase bills or invoices for 2026/)
    // One product: a customer's share is what it bought x the product's kg per thousand feet; it needs the volumes.
    expect(p.cdp.allocations.rows).toEqual([])
    expect(p.cdp.allocations.needs).toEqual([expect.stringMatching(/^what each customer bought/)])
    // R4: TT0355's steps carry no energy, so the whole per-unit figure is its share of the bills; the tie check adds it back up.
    expect(p.cdp.allocations.basis).toEqual([
      `each customer's scope 1 and 2 carbon from Carpet Underlay = what it bought x 8.598696 kg CO2e per ${THOUSAND_FEET}: 8.598696 kg its share of the bills no step carries (the 1,207.257 t of them over the 140,400 made)`,
      "check: these per-unit figures times the 140,400 made add to 1,207.257 t CO2e; the site's scope 1 and location-based scope 2 are 1,207.257 t, so they tie",
    ])
    for (const f of ['html', 'csv']) expect((await call(ctx, 'GET', `/reports/pack?format=${f}`)).status).toBe(200)

    // Home: the same year, spend and carbon, the product with its unit as decoded.
    const home = ok(await call(ctx, 'GET', '/home'))
    dump('gate-tt0355-home', home)
    expect([home.year, home.spend.energy, home.emissions.total]).toEqual([2026, '396500.00', '1207.257'])
    expect(home.products.rows.map((x: any) => [x.name, x.units, x.unit, x.yearT])).toEqual([['Carpet Underlay', '140400', THOUSAND_FEET, '1207.257']])
    // What is missing: the sales value, not the production (140,400 made are in); scope 3 said, never "nothing".
    expect(home.missing.map((m: any) => m.what)).toEqual(['Sales', 'Materials and purchases', 'Labour', 'Waste', 'Scope 3: 15 of 15 categories left out'])
    // Fault 4 (doc 14, R0): sales and production are two records; the units made are their own row, not a note on sales.
    expect(home.missing[0].why).toBe('energy as a share of sales')

    // TR-4 on Stage 4's rows: the product report counts the site's share with its carbon, per thousand feet as decoded.
    const id = home.products.rows[0].id
    const gs = ok(await call(ctx, 'GET', `/reports/product/${id}`)).goalAndScope
    dump('gate-tt0355-report', gs)
    expect(gs.declaredUnit).toBe(`1 ${THOUSAND_FEET}`)
    expect(gs.boundary).toMatch(/In the recipe, with their carbon: the site's energy bills, shared by units made \(Main site's bills, 2026/)
    expect(gs.boundary).not.toMatch(/Nothing in the recipe carries carbon|Not in the recipe, so not in this figure: [^.]*energy/)
    expect(gs.electricity).toBe("In the share of the site's bills: the site's electricity at the grid's average for SERC Virginia/Carolina (location-based).")
    expect(gs.method).toMatch(/1,207,256\.899 kg \/ 140,400 made/)
  }, 300000)
})

describe.skipIf(!existsSync(records('GT1003')) || !existsSync(recommendations('GT1003')))('Stage 6 gate: the pack for ITAC GT1003 (NC, truck and agriculture rubber mats)', () => {
  it('scope 1 1,500.373 t, scope 2 716.305 t CO2e and 726.977 t CO2, 2,216,677.439 kg exact; cut 9 shows its extra gas; the unit is missing, so no allocation', async () => {
    const ctx = await plant('GT1003')
    await approve(ctx, [9])
    const p = await pack(ctx)
    dump('gate-gt1003-pack', p)
    expect([p.year, p.ready]).toEqual([2026, true])
    const [one, two, market] = p.scopes
    expect([one.t, two.t, market.t, p.retailer.scope1And2.t]).toEqual(['1500.373', '716.305', '726.977', '2216.677'])
    // The rounding rule: the exact figures added, rounded once (the sum of the posted grams reads .438).
    expect(new Decimal(one.kg).plus(two.kg).toDecimalPlaces(3).toFixed(3)).toBe('2216677.439')
    expect([market.gas, market.note]).toEqual(['CO2', RESIDUAL])
    expect(one.lines.map((l: any) => [l.what, l.t])).toEqual([['Natural gas', '1500.373']])
    expect([traced(one.lines), traced(two.lines), traced(market.lines)]).toEqual([true, true, true])
    // Cut 9 saves electricity and burns more gas: both shown, the net counted.
    expect(p.retailer.projects.map((x: any) => [x.number, x.name, x.tPerYear])).toEqual([[9, 'Burn fossil fuel to produce steam to drive a steam turbine-generator and use steam exhaust for heat', '87.325']])
    expect(p.retailer.projects[0].how).toMatch(/^1,100,000 kWh a year less electricity used and 3,927 MMBtu a year more natural gas/)
    expect(p.scope3.filter((r: any) => r.counted)).toEqual([])
    expect(p.cdp.allocations.rows).toEqual([])
    expect(p.cdp.allocations.basis).toEqual([])
    expect(p.cdp.allocations.needs[0]).toMatch(/no unit for the 141,003 made, so its carbon cannot be split by what each customer bought/)
    const home = ok(await call(ctx, 'GET', '/home'))
    dump('gate-gt1003-home', home)
    expect([home.spend.energy, home.emissions.total]).toEqual(['443074.00', '2216.677'])
    expect(home.products.rows.map((x: any) => [x.name, x.kg, x.unit, x.yearT])).toEqual([['Truck and Agriculture Rubber Mats', null, 'unit not given', '2216.677']])
    // Its check names the missing unit, not "no carbon counted" beside the year's tonnes; only the sales are missing.
    expect([home.products.rows[0].verdict, home.products.rows[0].said]).toEqual(['warns', "No figure per unit: the records give no unit for the 141,003 made, so its share of the site's bills is not divided per unit. The year's figure is its whole share of the site."])
    expect(home.missing[0]).toMatchObject({ what: 'Sales', why: 'energy as a share of sales' })
    // The CDP figures read as the retailer's do: thousands grouped.
    expect(p.cdp.figures.find((f: any) => f.name === 'Gross scope 1 emissions').value).toBe('1,500.373 metric tons CO2e')
    // TR-4: no unit, so no per-unit report; it says why and where the year's whole share is.
    const r = await call(ctx, 'GET', `/reports/product/${home.products.rows[0].id}`)
    expect([r.status, String((r.json as any).error)]).toEqual([400, "No per-unit report: the records give no unit for the 141,003 made, so its share of the site's bills is not divided per unit. Its whole share for 2026, 2,216.677 t CO2e, is on Home and in the retailer and CDP pack"])
  }, 300000)
})
