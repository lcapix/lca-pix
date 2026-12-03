/**
 * The Stage 5 gate: answers 2 and 5 for two real plants, each from an empty company, from the files a plant would drop:
 * its year of records (corpus/itac/<plant>-annual-records.xlsx, Stage 4's path: energy and production tabs) and its
 * assessment's recommendations (corpus/itac/<plant>-recommendations.xlsx). One cut, accepted, must lower the site's year,
 * the forecast's year and the product by the same kg.
 *
 * Every expected figure is discovery's answer set (research/v2/redesign/answer-sets/itac-tt0355-gt1003.md), worked from
 * the files by scripts that use none of the app's code:
 *   TT0355: the site's year 1,207,256.899 kg; cut 8 (ARC 2.4146) 88,152.714 kg; one product, Carpet Underlay, 140,400
 *     thousand feet: 8.598696 kg each, and cut 8 lowers it by 88,152.714289498 / 140,400 = 0.62786834 kg per thousand feet;
 *     the twelve cuts 287,974.191 kg in all.
 *   GT1003: the site's year 2,216,677.439 kg (2,216,677.438527178 exact); cut 2 210,049.611 kg (210,049.611367332);
 *     ten cuts 679,586.679 kg in all; production 141,003 with no unit, so no per-unit figure: the cut lowers the product's
 *     share whole, 2,006,627.827 after (2,006,627.827159846: the exact figures less each other, rounded once).
 * The forecast from NYCHA's monthly bill log (answer 5 month by month) is tests/journeys/stage5.test.ts.
 *
 *   pnpm test:journeys tests/journeys/stage-5-gate.test.ts   (needs ../corpus and the local Postgres)
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import type { ApiResponse } from '@/lib/workspace/api'
import { company, request, type Company } from './support'

const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(process.cwd(), '..', 'corpus')
const AS_OF = '2026-12-03'
const VENDOR = 'Utility (the ITAC record does not name it)'
const records = (plant: string) => path.join(CORPUS, 'itac', `${plant}-annual-records.xlsx`)
const recommendations = (plant: string) => path.join(CORPUS, 'itac', `${plant}-recommendations.xlsx`)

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
const kg3 = (x: Decimal.Value) => new Decimal(x).toDecimalPlaces(3).toFixed(3)
const fall = (e: { before: string; after: string }) => kg3(new Decimal(e.before).minus(e.after))

/**
 * An empty company, as a person meets it: Plan and Forecast say what to drop; then the plant's year of records (both
 * tabs confirmed, the energy posted, the grid region named), its product built from the site, and its recommendations
 * file read, confirmed and put in the plan from Plan's own offer.
 */
async function plant(id: string, cuts: number) {
  const ctx = await company(`Stage 5 gate ${id}`)
  expect(ok(await call(ctx, 'GET', `/plan?asOf=${AS_OF}`)).empty).toMatch(/drop an energy assessment's recommendations on Records, or add a cut here in plain units/)
  expect(ok(await call(ctx, 'GET', `/forecast?asOf=${AS_OF}`)).empty).toMatch(/made from the site's utility bills/)

  const book = await drop(ctx, records(id))
  expect(book.kind).toBe('workbook')
  const files = ok(await call(ctx, 'GET', '/files')).files
  const tab = (t: string) => files.find((f: any) => f.name === `${id}-annual-records.xlsx › ${t}.csv`).id
  await confirm(ctx, tab('Energy'))
  await confirm(ctx, tab('Production'))
  expect(ok(await call(ctx, 'POST', `/files/${tab('Energy')}/post`, { vendor: VENDOR })).posted.refused).toEqual([])
  ok(await call(ctx, 'POST', '/site/facility', { region_code: 'SRVC' }))
  ok(await call(ctx, 'POST', '/products', { from: 'site' }))

  const recs = await drop(ctx, recommendations(id))
  expect(recs.kind).toBe('recommendations')
  await confirm(ctx, recs.id)
  const offer = ok(await call(ctx, 'GET', `/plan?asOf=${AS_OF}`))
  expect(offer.waiting.map((w: any) => [w.name, w.cuts])).toEqual([[`${id}-recommendations.xlsx`, cuts]])
  expect(ok(await call(ctx, 'POST', `/files/${recs.id}/post`, {})).posted.posted).toBe(cuts)
  return ctx
}

describe.skipIf(!existsSync(records('TT0355')) || !existsSync(recommendations('TT0355')))('Stage 5 gate, ITAC TT0355 (NC, carpet underlay)', () => {
  it('answer 2: twelve cuts, 287,974.191 kg; cut 8 accepted lowers the site, the forecast and Carpet Underlay by 88,152.714 kg (0.62786834 kg per thousand feet)', async () => {
    const ctx = await plant('TT0355', 12)
    const p = ok(await call(ctx, 'GET', `/plan?asOf=${AS_OF}`))
    expect(p.options.map((o: any) => [o.number, o.cost, o.savesPerYear, kg3(o.avoidsKgPerYear)])).toEqual([
      [1, '285.00', '272.30', '977.911'], [2, '480.00', '0.00', '0.000'], [3, '390.00', '3101.00', '11137.586'],
      [4, '10000.00', '1904.00', '6839.435'], [5, '1520.00', '6773.80', '24328.481'], [6, '60.00', '2380.50', '8549.603'],
      [7, '150.00', '697.32', '2504.452'], [8, '80240.00', '24547.00', '88152.714'], [9, '335000.00', '39727.00', '142679.889'],
      [10, '1800.00', '630.50', '2264.478'], [11, '399.00', '121.00', '539.641'], [12, '6000.00', '0.00', '0.000'],
    ])
    expect(kg3(p.options.reduce((a: Decimal, o: any) => a.plus(o.avoidsKgPerYear), new Decimal(0)))).toBe('287974.191')
    expect(p.productNote).toBeUndefined()

    // One cut, three places, the same kg. The site's year is the answer set's 1,207,256.899 kg.
    const eight = p.options.find((o: any) => o.number === 8)
    expect([eight.name, eight.row]).toEqual(['Use adjustable frequency drive or multiple speed motors on existing system', 'TT0355-recommendations.xlsx row 9'])
    expect([eight.effect.site.before, eight.effect.site.after, fall(eight.effect.site)]).toEqual(['1207256.899', '1119104.185', '88152.714'])
    expect(fall(eight.effect.forecast)).toBe('88152.714')
    const [prod] = eight.effect.product
    expect([prod.product, prod.unit, prod.unitWords, prod.units, kg3(prod.kg)]).toEqual(['Carpet Underlay', 'thousand feet', 'thousand feet (the records do not say linear or square)', '140400', '88152.714'])
    expect([new Decimal(prod.perUnit.before).toFixed(6), new Decimal(prod.perUnit.drop).toDecimalPlaces(8).toFixed(8)]).toEqual(['8.598696', '0.62786834'])
    // The product's per unit on Plan is the figure the product itself carries (Products), less the drop.
    const carpet = ok(await call(ctx, 'GET', '/products')).products.find((x: any) => x.name === 'Carpet Underlay')
    expect(prod.perUnit.before).toBe(carpet.kg)
    expect(new Decimal(prod.perUnit.before).minus(prod.perUnit.after).toDecimalPlaces(8).toFixed(8)).toBe('0.62786834')

    // Accepted: the forecast's year with the plan falls by the same kg (in service all of 2026: no date given).
    ok(await call(ctx, 'POST', `/plan/status?asOf=${AS_OF}`, { id: eight.id, status: 'approved' }))
    const f = ok(await call(ctx, 'GET', `/forecast?asOf=${AS_OF}`))
    expect(f.year).toBe(2026)
    expect(kg3(new Decimal(f.total.kg).minus(f.total.withPlan.kg))).toBe('88152.714')
    expect(f.cuts.accepted.map((c: any) => [c.name, c.kg])).toEqual([['#8 Use adjustable frequency drive or multiple speed motors on existing system', '88152.714']])
  }, 300000)
})

describe.skipIf(!existsSync(records('GT1003')) || !existsSync(recommendations('GT1003')))('Stage 5 gate, ITAC GT1003 (NC, truck and agriculture rubber mats)', () => {
  it('answer 2: ten cuts, 679,586.679 kg; cut 2 lowers the site and the forecast by 210,049.611 kg, and the product\'s share whole (no unit, never divided)', async () => {
    const ctx = await plant('GT1003', 10)
    const p = ok(await call(ctx, 'GET', `/plan?asOf=${AS_OF}`))
    expect(p.options.map((o: any) => [o.number, o.cost, kg3(o.avoidsKgPerYear)])).toEqual([
      [1, '400.00', '2910.627'], [2, '6600.00', '210049.611'], [3, '2400.00', '13458.555'], [4, '600.00', '2613.108'], [5, '1850.00', '11871.967'],
      [6, '1495.00', '3250.917'], [7, '1850.00', '31709.237'], [8, '61212.00', '44230.766'], [9, '414000.00', '87324.891'], [10, '694521.00', '272167.000'],
    ])
    expect(kg3(p.options.reduce((a: Decimal, o: any) => a.plus(o.avoidsKgPerYear), new Decimal(0)))).toBe('679586.679')

    const two = p.options.find((o: any) => o.number === 2)
    // Rounded once from the exact figures (answer set, the rounding rule): the site falls from .439 to .827, so the two
    // shown figures are .612 apart while the cut shows .611; the answer set's figures are the before and the after.
    expect([two.effect.site.before, two.effect.site.after]).toEqual(['2216677.439', '2006627.827'])
    expect(new Decimal(two.effect.forecast.before).minus(two.effect.forecast.after).minus('210049.611').abs().lte('0.001')).toBe(true)
    const [prod] = two.effect.product
    expect([prod.product, prod.unit, prod.perUnit]).toEqual(['Truck and Agriculture Rubber Mats', null, null])
    expect([prod.whole.before, prod.whole.after]).toEqual(['2216677.439', '2006627.827'])
    expect(prod.why).toMatch(/the records give no unit for the 141,003 made: the cut lowers its share whole, not per unit/)

    ok(await call(ctx, 'POST', `/plan/status?asOf=${AS_OF}`, { id: two.id, status: 'approved' }))
    const f = ok(await call(ctx, 'GET', `/forecast?asOf=${AS_OF}`))
    // The year with the plan is the exact year less the exact cut, rounded once, so the two years shown can be a gram off
    // the cut shown (the answer set's rule); the cut itself shows .611.
    expect(f.cuts.accepted.map((c: any) => c.kg)).toEqual(['210049.611'])
    expect(new Decimal(f.total.kg).minus(f.total.withPlan.kg).minus('210049.611').abs().lte('0.001')).toBe(true)
  }, 300000)
})
