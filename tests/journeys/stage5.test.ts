/**
 * Stage 5 (answers 2 and 5, one change mechanism), end to end through the API's own function on the database, each
 * company starting empty with real files. Every expected figure is discovery's answer sets
 * (research/v2/redesign/answer-sets/forecast-nycha-holmes-2024.md and itac-tt0355-gt1003.md), worked from the files by
 * scripts that use none of the app's code; nothing here is worked out by the builder.
 *
 *   pnpm test:journeys tests/journeys/stage5.test.ts   (needs ../corpus and the local Postgres)
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import type { ApiResponse } from '@/lib/workspace/api'
import { company, request, type Company } from './support'

const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(process.cwd(), '..', 'corpus')
const AS_OF = '2026-12-03'
const call = async (ctx: Company, method: 'GET' | 'POST', p: string, body?: unknown) => {
  const [route, qs] = p.split('?')
  return request(ctx, { method, path: route.split('/').filter(Boolean), body, query: Object.fromEntries(new URLSearchParams(qs ?? '')) })
}
const drop = async (ctx: Company, file: string) => {
  const res = await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(file), name: path.basename(file) } })
  expect(res.status, JSON.stringify(res.json)).toBe(200)
  return (res.json as any).file.id as string
}
const ok = (res: ApiResponse) => { expect(res.status, JSON.stringify(res.json)).toBe(200); return res.json as any }
const confirm = async (ctx: Company, id: string) => {
  const q = ok(await call(ctx, 'GET', `/files/${id}`)).result.asked.find((x: any) => x.code === 'confirm_columns')
  ok(await call(ctx, 'POST', `/files/${id}/answers`, { answers: { confirm_columns: q.proposed } }))
}
const kg = (o: any) => new Decimal(o.avoidsKgPerYear).toDecimalPlaces(3).toFixed(3)

describe("answer 5: the 12-month forecast from NYCHA's bill log (a company that keeps its books elsewhere)", () => {
  // S2 (2026-12-24): each month is last year's same month, not every year's together. January is 2025's 22 days alone, worked
  // by hand from the file: 88,519.59 kWh and $13,732.57 over 22 days x 31; the other eleven months are as they were.
  it('each month last year\'s same month at its days in 2026: 1,666,652.42 kWh, $272,321.55, 737,983.942 kg', async () => {
    const ctx = await company('Stage 5 forecast company')
    expect(ok(await call(ctx, 'GET', `/forecast?asOf=${AS_OF}`)).empty).toMatch(/made from the site's utility bills/)
    const id = await drop(ctx, path.join(CORPUS, 'bills', 'nycha-electric-bills-holmes-towers-2024.csv'))
    await confirm(ctx, id)
    ok(await call(ctx, 'POST', `/files/${id}/post`, { meter: { service_kind: 'electricity', unit: 'kWh' } }))
    ok(await call(ctx, 'POST', '/site/facility', { region_code: 'NYCW' }))
    const f = ok(await call(ctx, 'GET', `/forecast?asOf=${AS_OF}`))
    expect([f.year, f.rests]).toEqual([2026, 'From bills of 2024-01-23 to 2025-01-23; none since (12 bills).'])
    // The answer set's step 2 table, month by month (kWh, $, kg CO2e), each rounded once.
    expect(f.months.map((m: any) => [m.month, m.kwh, m.cost, m.kg])).toEqual([
      ['Jan', '124732.15', '19350.44', '55230.665'], ['Feb', '109145.07', '17365.27', '48328.798'], ['Mar', '121289.95', '19816.43', '53706.482'],
      ['Apr', '118971.18', '19289.26', '52679.744'], ['May', '136883.72', '24712.50', '60611.311'], ['Jun', '171183.90', '28936.27', '75799.230'],
      ['Jul', '202987.79', '33851.13', '89881.806'], ['Aug', '177214.04', '29093.32', '78469.341'], ['Sep', '135785.65', '22149.20', '60125.091'],
      ['Oct', '123672.86', '18574.43', '54761.621'], ['Nov', '120973.40', '18848.12', '53566.313'], ['Dec', '123812.70', '20335.18', '54823.540'],
    ])
    expect(f.months[0].from).toBe('22 bill days (22 in 2025)')
    expect([f.total.kwh, f.total.cost, f.total.kg, f.total.carbonT, f.missing]).toEqual(['1666652.42', '272321.55', '737983.942', '737.984', []])
    // The forecast's first year is the same figure on its years table, and its export.
    expect([f.rows[0].year, f.rows[0].kwh, f.rows[0].cost.reference, f.rows[0].kg]).toEqual([2026, '1666652.42', '272321.55', '737983.942'])
    const csv = await call(ctx, 'GET', `/reports/forecast?format=csv&asOf=${AS_OF}`)
    expect(csv.status).toBe(200)
    expect(String(csv.body).split('\n')[0]).toBe('year,kwh,mmbtu,cost,costLow,costHigh,carbonT,withPlanCost,withPlanCarbonT')
  }, 120000)
})

describe('answer 2: the cuts from the two plants\' recommendations files, each alone', () => {
  it("TT0355: twelve cuts with ITAC's cost and $ saved; tonnes from kWh and MMBtu at SRVC and the gas factor; 287,974.191 kg in all", async () => {
    const ctx = await company('Stage 5 TT0355 plan')
    ok(await call(ctx, 'POST', '/site/facility', { region_code: 'SRVC' }))
    const id = await drop(ctx, path.join(CORPUS, 'itac', 'TT0355-recommendations.xlsx'))
    expect(ok(await call(ctx, 'GET', `/files/${id}`)).file.stage).toBe('needs you')
    await confirm(ctx, id)
    const before = ok(await call(ctx, 'GET', `/plan?asOf=${AS_OF}`))
    expect([before.options.length, before.waiting.map((w: any) => [w.name, w.cuts])]).toEqual([0, [['TT0355-recommendations.xlsx', 12]]])
    const put = ok(await call(ctx, 'POST', `/files/${id}/post`, {}))
    expect([put.posted.posted, put.posted.already, put.file.stage]).toEqual([12, [], 'in the numbers'])
    expect((await call(ctx, 'POST', `/files/${id}/post`, {})).status).toBe(400)
    const p = ok(await call(ctx, 'GET', `/plan?asOf=${AS_OF}`))
    expect(p.waiting).toEqual([])
    expect(p.options.map((o: any) => [o.number, o.cost, o.savesPerYear, kg(o)])).toEqual([
      [1, '285.00', '272.30', '977.911'], [2, '480.00', '0.00', '0.000'], [3, '390.00', '3101.00', '11137.586'],
      [4, '10000.00', '1904.00', '6839.435'], [5, '1520.00', '6773.80', '24328.481'], [6, '60.00', '2380.50', '8549.603'],
      [7, '150.00', '697.32', '2504.452'], [8, '80240.00', '24547.00', '88152.714'], [9, '335000.00', '39727.00', '142679.889'],
      [10, '1800.00', '630.50', '2264.478'], [11, '399.00', '121.00', '539.641'], [12, '6000.00', '0.00', '0.000'],
    ])
    const all = p.options.reduce((a: Decimal, o: any) => a.plus(o.avoidsKgPerYear), new Decimal(0))
    expect(all.toDecimalPlaces(3).toFixed(3)).toBe('287974.191')
    // Every figure traced: the row it was read from, and the factor each kWh was counted at.
    const eight = p.options.find((o: any) => o.number === 8)
    expect([eight.name, eight.row, eight.lines[0].trace]).toEqual(['Use adjustable frequency drive or multiple speed motors on existing system', 'TT0355-recommendations.xlsx row 9', expect.stringMatching(/^327,700 kWh x 0\.269004 kg a kWh \(.*SRVC\)$/)])
    // The label is ITAC's own wording, linked to the page it is from (the answer set's "Decoded 2026-12-03").
    expect([eight.arc, eight.nameSource]).toEqual(['2.4146', 'https://itac.university/index/arc/2.4146'])
    expect(p.options.map((o: any) => o.name)).not.toContainEqual(expect.stringMatching(/^ITAC recommendation /))
    // R6 is one-time revenue or avoided cost: dollars once, never a year, and no carbon.
    const two = p.options.find((o: any) => o.number === 2)
    expect(two.lines[0]).toMatchObject({ code: 'R6', words: 'one-time revenue or avoided cost', quantity: null, saved: '35295', kg: null })
    expect([two.savesPerYear, two.oneTime, two.payback]).toEqual(['0.00', '35295.00', null])
    expect(p.options.find((o: any) => o.number === 12).oneTime).toBe('2703.00')
  }, 120000)

  it('GT1003: ten cuts; cut 2 saves gas as well (210,049.611 kg); cut 9 uses more gas, shown as an increase (87,324.891 kg net); 679,586.679 kg in all', async () => {
    const ctx = await company('Stage 5 GT1003 plan')
    ok(await call(ctx, 'POST', '/site/facility', { region_code: 'SRVC' }))
    const id = await drop(ctx, path.join(CORPUS, 'itac', 'GT1003-recommendations.xlsx'))
    await confirm(ctx, id)
    ok(await call(ctx, 'POST', `/files/${id}/post`, {}))
    const p = ok(await call(ctx, 'GET', `/plan?asOf=${AS_OF}`))
    expect(p.options.map((o: any) => [o.number, o.cost, kg(o)])).toEqual([
      [1, '400.00', '2910.627'], [2, '6600.00', '210049.611'], [3, '2400.00', '13458.555'], [4, '600.00', '2613.108'], [5, '1850.00', '11871.967'],
      [6, '1495.00', '3250.917'], [7, '1850.00', '31709.237'], [8, '61212.00', '44230.766'], [9, '414000.00', '87324.891'], [10, '694521.00', '272167.000'],
    ])
    const nine = p.options.find((o: any) => o.number === 9)
    expect(nine.lines.map((l: any) => [l.code, l.saved, new Decimal(l.kg).toDecimalPlaces(3).toFixed(3)])).toEqual([['EC', '126500', '295904.747'], ['E2', '-18926', '-208579.856']])
    // ITAC's $ saved as given, the R1 personnel cost increases included: cut 5 saves 5,075 - 2,900 a year, cut 7 2,877 - 1,220.
    const five = p.options.find((o: any) => o.number === 5)
    expect([five.savesPerYear, five.oneTime, five.lines[1]]).toEqual(['2175.00', null, expect.objectContaining({ code: 'R1', words: 'personnel changes', saved: '-2900', kg: null })])
    expect(p.options.find((o: any) => o.number === 7).savesPerYear).toBe('1657.00')
    // Every GT1003 code has ITAC's wording (2.9114 in ITAC's own spelling).
    expect(p.options.find((o: any) => o.number === 10).name).toBe('Use solar heat to make electricty')
    const all = p.options.reduce((a: Decimal, o: any) => a.plus(o.avoidsKgPerYear), new Decimal(0))
    expect(all.toDecimalPlaces(3).toFixed(3)).toBe('679586.679')
  }, 120000)
})

describe('one change mechanism: TT0355 cut 8 accepted moves the site and the forecast by the same kg', () => {
  it('from the ITAC workbook: the site\'s year falls by 88,152.714 kg, and the 12 months by the same once in service all year', async () => {
    const ctx = await company('Stage 5 one change')
    const id = await drop(ctx, path.join(CORPUS, 'itac', 'ITAC_Database_20260830.xlsx'))
    ok(await call(ctx, 'POST', `/files/${id}/answers`, { answers: { plant: 'TT0355' } }))
    ok(await call(ctx, 'POST', '/site/facility', { region_code: 'SRVC' }))
    // The workbook's import made the twelve cuts; the plant's recommendations file adds none of them twice.
    const recs = await drop(ctx, path.join(CORPUS, 'itac', 'TT0355-recommendations.xlsx'))
    await confirm(ctx, recs)
    const again = await call(ctx, 'POST', `/files/${recs}/post`, {})
    expect([again.status, (again.json as any).error]).toEqual([400, 'every cut in TT0355-recommendations.xlsx is in the plan already'])
    let p = ok(await call(ctx, 'GET', `/plan?asOf=${AS_OF}`))
    const eight = p.options.find((o: any) => o.number === 8)
    const drop8 = (e: any) => new Decimal(e.before).minus(e.after).toFixed(3)
    expect([kg(eight), drop8(eight.effect.site), drop8(eight.effect.forecast)]).toEqual(['88152.714', '88152.714', '88152.714'])
    // The ITAC record is a fiscal year with no dates: the forecast gives the year, with no months spread from it.
    const f0 = ok(await call(ctx, 'GET', `/forecast?asOf=${AS_OF}`))
    expect([f0.months, f0.rule]).toEqual([null, expect.stringMatching(/covers a whole year .* the forecast has no months/)])
    p = ok(await call(ctx, 'POST', `/plan/status?asOf=${AS_OF}`, { id: eight.id, status: 'approved' }))
    const f = ok(await call(ctx, 'GET', `/forecast?asOf=${AS_OF}`))
    expect(new Decimal(f.total.kg).minus(f.total.withPlan.kg).toFixed(3)).toBe('88152.714')
    expect(f.cuts.accepted.map((c: any) => [c.name, c.from, c.kg])).toEqual([['#8 Use adjustable frequency drive or multiple speed motors on existing system', '1 Jan 2026 (no in-service date given)', '88152.714']])
    // In service from 1 July: the forecast takes 184 of 2026's 365 days of it; the site's year, a whole one, is unchanged.
    ok(await call(ctx, 'POST', `/plan/in-service?asOf=${AS_OF}`, { id: eight.id, date: '2026-07-01' }))
    const half = ok(await call(ctx, 'GET', `/forecast?asOf=${AS_OF}`))
    // 327,700 kWh x 184/365 at the answer set's SRVC factor ((590.2 + 0.045 x 27.0 + 0.006 x 273) lb/MWh x 0.45359237 / 1000),
    // rounded once.
    const srvc = new Decimal('590.2').plus(new Decimal('0.045').times('27.0')).plus(new Decimal('0.006').times(273)).times('0.45359237').div(1000)
    const halfCut = new Decimal(327700).times(srvc).times(184).div(365)
    expect(half.cuts.accepted.map((c: any) => c.kg)).toEqual([halfCut.toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toFixed(3)])
    // The year with the plan is the exact year less the exact cut, rounded once (the answer set's rule, 2026-12-03), so
    // the two years shown can be a gram off the cut shown.
    expect(new Decimal(half.total.kg).minus(half.total.withPlan.kg).minus(halfCut).abs().lte('0.001')).toBe(true)
    // PLAN-1: the same cut typed by hand in plain units counts the same kg; with no $ given it is priced at the site's own
    // paid rate for electricity used (ITAC's EC: $220,714 for 2,948,091 kWh, the answer set's), and says so.
    p = ok(await call(ctx, 'POST', `/plan/cuts?asOf=${AS_OF}`, { name: 'Recommendation 8 typed by hand', source: 'TT0355-recommendations.xlsx row 9, typed', cost: '80240', saves: [{ resource: 'electricity', quantity: '327700', unit: 'kWh' }] }))
    const typed = p.options.find((o: any) => o.name === 'Recommendation 8 typed by hand')
    expect([kg(typed), typed.cost, typed.savesPerYear]).toEqual(['88152.714', '80240.00', new Decimal(327700).times(220714).div(2948091).toFixed(2)])
    expect(typed.lines[0].method).toMatch(/^priced at the site's own 2026 rate for electricity used: \$220714(\.00)? for 2948091/)
    expect((await call(ctx, 'POST', '/plan/cuts', { name: 'No source', source: '', cost: '1', saves: [{ resource: 'electricity', quantity: '1', unit: 'kWh' }] })).status).toBe(400)
  }, 300000)
})
