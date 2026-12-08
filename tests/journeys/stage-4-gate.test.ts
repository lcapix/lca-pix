/**
 * The Stage 4 gate (checklist, "The gate"): answers 1 and 4 for two real plants, each from an empty company, from the
 * one workbook it drops: the plant's DOE ITAC record as an annual energy tab (one row per stream) and a production tab
 * (corpus/itac/<plant>-annual-records.xlsx, scripts/corpus/itac-annual.mjs, values unchanged). The record gives ITAC's
 * fiscal year and no dates, so each row is counted over that calendar year.
 *
 * The answer set is the checklist's (Claude, from the code's factors: SRVC 593.053 lb CO2e/MWh; natural gas 53.1143 and
 * LPG 61.9548 kg CO2e/MMBtu at AR6). Region SRVC is the checklist's inference (ITAC gives only the state, NC).
 *   TT0355: scope 2 2,948,091 kWh = 793,049.202 kg; natural gas 6,520 MMBtu = 346,305.236 kg; LPG 1,096 MMBtu =
 *     67,902.461 kg; total 1,207.257 t; $396,500. One product (Carpet Underlay, 140,400 at ITAC unit code 6, thousand
 *     feet, linear or square not stated): its share is the whole site and the remainder is 0; answer 4 is 8.598696 kg
 *     and $2.824074 per thousand feet (answer-sets/itac-tt0355-gt1003.md, "Answer 4").
 *   GT1003: electricity 2,662,800 kWh ($306,919) = 716,304.692 kg; gas 28,248 MMBtu ($136,155) = 1,500,372.746 kg;
 *     total 2,216.677 t, $443,074; to the gram 2,216,677.439 kg: the exact figures added, 2,216,677.4385..., rounded once
 *     (never the gram-rounded fuels added, .438). Production 141,003 with no unit: answer 4 says the unit is missing.
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import type { ApiResponse } from '@/lib/workspace/api'
import { company, query, request, type Company } from './support'

const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(process.cwd(), '..', 'corpus')
const VENDOR = 'Utility (the ITAC record does not name it)'
const file = (plant: string) => path.join(CORPUS, 'itac', `${plant}-annual-records.xlsx`)

const call = async (ctx: Company, method: 'GET' | 'POST', p: string, body?: unknown) => {
  const [route, qs] = p.split('?')
  return request(ctx, { method, path: route.split('/').filter(Boolean), body, query: Object.fromEntries(new URLSearchParams(qs ?? '')) })
}
const ok = (res: ApiResponse) => { expect(res.status, JSON.stringify(res.json)).toBe(200); return res.json as any }

/** An empty company drops the plant's workbook, confirms both tabs' columns, posts the energy tab and names the region. */
async function plant(id: string) {
  const ctx = await company(`Stage 4 ${id}`)
  const name = `${id}-annual-records.xlsx`
  const book = ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(file(id)), name } })).file
  expect(book.kind).toBe('workbook')
  const files = ok(await call(ctx, 'GET', '/files')).files
  const tab = (t: string) => files.find((f: any) => f.name === `${name} › ${t}.csv`)
  const confirm = async (t: string) => {
    const f = ok(await call(ctx, 'GET', `/files/${tab(t).id}`))
    const q = f.result.asked.find((x: any) => x.code === 'confirm_columns')
    if (q) ok(await call(ctx, 'POST', `/files/${tab(t).id}/answers`, { answers: { confirm_columns: q.proposed } }))
    // With what Records showed before it was confirmed: the reading in words.
    return { ...ok(await call(ctx, 'GET', `/files/${tab(t).id}`)), shown: f.reading }
  }
  const energy = await confirm('Energy')
  const production = await confirm('Production')
  const posted = ok(await call(ctx, 'POST', `/files/${tab('Energy').id}/post`, { vendor: VENDOR }))
  ok(await call(ctx, 'POST', '/site/facility', { region_code: 'SRVC' }))
  return { ctx, energy, production, posted }
}

/** The kg each activity posted for the year, to the gram (V2's emission postings, live ones). */
async function postedKg(ctx: Company, year: number) {
  const rows = await query(ctx, `SELECT activity, scope, sum(kg_co2e)::text AS kg FROM emission_postings WHERE org_id = ? AND reversed_by_run_id IS NULL AND period_month BETWEEN ?::date AND ?::date GROUP BY 1, 2 ORDER BY 2, 1`, [ctx.orgId, `${year}-01-01`, `${year}-12-31`])
  return Object.fromEntries(rows.map((r: any) => [`${r.scope} ${r.activity}`, new Decimal(r.kg).toFixed(3)]))
}

describe.skipIf(!existsSync(file('TT0355')))('Stage 4 gate, company C: ITAC TT0355 (NC, carpet underlay)', () => {
  it('answer 1: scope 1 by fuel and scope 2 to the gram, $396,500; answer 4: Carpet Underlay, 8.598696 kg and $2.824074 per thousand feet, and it ties', async () => {
    const { ctx, energy, production, posted } = await plant('TT0355')
    expect([energy.result.kind.value, production.result.kind.value]).toEqual(['utility_bill', 'production_log'])
    // The file says what it does not have: the year has no dates, and the unit is ITAC's code.
    expect(energy.result.read.flags.map((f: any) => f.code)).toEqual(['year_no_dates'])
    expect(production.result.read.flags.map((f: any) => f.code)).toEqual(['year_no_dates', 'unit_decoded'])
    // Records reads the production column as how much was made, in the unit the records give: never energy used.
    expect(production.shown.columns.filter((c: any) => ['how much was made', 'the unit it was counted in'].includes(c.as)).map((c: any) => [c.as, c.row1]))
      .toEqual([['how much was made', '140,400 thousand feet (the records do not say linear or square)'], ['the unit it was counted in', "6: ITAC's code for thousand feet (the records do not say linear or square)"]])
    expect(JSON.stringify(production.shown)).not.toMatch(/energy used/)
    expect(posted.posted.refused).toEqual([])

    // Answer 1, the site.
    const s = ok(await call(ctx, 'GET', '/site'))
    expect(s.cost.energy).toBe('396500.00')
    expect(await postedKg(ctx, 2026)).toEqual({ '1 lpg': '67902.461', '1 naturalGas': '346305.236', '2 electricity': '793049.202' })
    expect(s.emissions.totalLocationT).toBe('1207.26')
    expect(s.energy.fuels.map((x: any) => [x.name, x.mmbtu])).toEqual([['LPG', '1096.000']])

    // The production row is a job: what it made, how many, the code as its unit, the row it came from.
    const jobs = await query(ctx, `SELECT made_name, quantity::float AS q, unit, source_row FROM jobs WHERE org_id = ?`, [ctx.orgId])
    expect(jobs).toEqual([{ made_name: 'Carpet Underlay', q: 140400, unit: 'thousand feet', source_row: 'TT0355-annual-records.xlsx › Production.csv row 4' }])

    // Answer 4: the product built from the site's production carries its share.
    const made = ok(await call(ctx, 'POST', '/products', { from: 'site' })).products
    expect(made.map((p: any) => p.name)).toEqual(['Carpet Underlay'])
    const p = ok(await call(ctx, 'GET', '/products')).products.find((x: any) => x.name === 'Carpet Underlay')
    const perUnit = new Decimal('396500').div(140400).toDecimalPlaces(10).toFixed()
    // The exact share divided, rounded once (answer set, corrected 2026-12-03): 1,207,256.89918774 / 140,400 = 8.5986958632.
    const perUnitKg = new Decimal('1207256.89918774').div(140400).toDecimalPlaces(10).toFixed()
    expect([p.cost, p.kg, p.unit]).toEqual([perUnit, perUnitKg, 'thousand feet'])
    // The answer set's figures, to its six places.
    expect([new Decimal(p.kg).toFixed(6), new Decimal(p.cost).toFixed(6)]).toEqual(['8.598696', '2.824074'])
    const d = ok(await call(ctx, 'GET', `/products/${p.id}`))
    const share = d.answer.saved.operations.find((o: any) => o.operationId === 'site-share')
    expect([share.name, share.inputs[0].unit]).toEqual(["Share of the site's energy, 2026", 'thousand feet'])
    // On the canvas: the share is named, never numbered (no internal sequence), and its figures are grouped.
    expect(share.inputs[0].label).toMatch(/: \$396,500\.00 and 1,207,256\.899 kg CO2e$/)
    // R2 (fault 13): a card of its own, on no line: the canvas invents no "Site" line or step for it.
    expect(d.canvas.flat.filter((n: any) => n.type === 'Task').map((n: any) => n.label)).toContain("Share of the site's energy, 2026")
    expect(d.canvas.flat.some((n: any) => n.type === 'Machine' && n.label === 'Site')).toBe(false)
    expect(d.canvas.flat.some((n: any) => /\b9999\b/.test(n.label))).toBe(false)
    // It says thousand feet and that the records do not say linear or square; never square feet.
    expect(share.inputs[0].label + share.inputs[0].trace).toMatch(/thousand feet \(the records do not say linear or square\)/)
    expect(JSON.stringify(d.answer.saved)).not.toMatch(/sq\.? ?ft|square feet/i)

    // The tie: per unit x units made + the remainder = the site's bills, to the cent and the gram.
    const t = ok(await call(ctx, 'GET', '/site')).reconciliation
    expect([t.by, t.records, t.kg.records, t.allocated, t.kg.allocated, t.notAllocated, t.kg.notAllocated, t.tied]).toEqual(['units made', '396500.00', '1207256.899', '396500.00', '1207256.899', '0.00', '0.000', true])
    expect(t.lines.map((l: any) => [l.product, l.unit, l.unitWords, l.units])).toEqual([['Carpet Underlay', 'thousand feet', 'thousand feet (the records do not say linear or square)', '140400']])
    expect(t.remainder.map((r: any) => r.reason)).toEqual([expect.stringMatching(/^nothing left: Carpet Underlay is the one product made/)])

    // The volume what-if scales from the 140,400 made (the record states no production level, the production log does):
    // twice the units, twice the energy, and it says where the 140,400 comes from.
    const v = ok(await call(ctx, 'POST', '/site/what-if', { unitsPerYear: '280800' }))
    expect([v.before.units, v.after.units]).toEqual(['140400', '280800'])
    expect(Math.abs(Number(v.after.kwh) - 2 * Number(v.before.kwh))).toBeLessThanOrEqual(1)
    expect(v.changes[0]).toMatch(/^280,800 units a year \(the 140,400 made in \d{4} \(Carpet Underlay, in thousand feet\), from the site's production records\)/)
  })
})

describe.skipIf(!existsSync(file('GT1003')))('Stage 4 gate, company D: ITAC GT1003 (NC, truck and agriculture rubber mats)', () => {
  it('answer 1: 716,304.692 + 1,500,372.746 kg, $443,074; answer 4: the unit is missing, so the share is carried whole and not divided', async () => {
    const { ctx, production, posted } = await plant('GT1003')
    expect(production.result.read.flags.map((f: any) => f.code)).toEqual(['year_no_dates', 'unit_missing'])
    expect(production.shown.columns.filter((c: any) => c.as === 'how much was made').map((c: any) => c.row1)).toEqual(['141,003 (no unit given)'])
    expect(JSON.stringify(production.shown)).not.toMatch(/energy used/)
    expect(posted.posted.refused).toEqual([])
    const s = ok(await call(ctx, 'GET', '/site'))
    expect(s.cost.energy).toBe('443074.00')
    expect(await postedKg(ctx, 2026)).toEqual({ '1 naturalGas': '1500372.746', '2 electricity': '716304.692' })
    expect(s.emissions.totalLocationT).toBe('2216.68')

    const made = ok(await call(ctx, 'POST', '/products', { from: 'site' })).products
    expect(made.map((p: any) => p.name)).toEqual(['Truck and Agriculture Rubber Mats'])
    const p = ok(await call(ctx, 'GET', '/products')).products.find((x: any) => x.name === 'Truck and Agriculture Rubber Mats')
    const d = ok(await call(ctx, 'GET', `/products/${p.id}`))
    // Not divided: the share is named as not counted per unit, and why.
    const share = d.answer.saved.operations.find((o: any) => o.operationId === 'site-share')
    expect([share.cost, share.inputs[0].cost, share.inputs[0].kg]).toEqual(['0', null, null])
    expect(share.inputs[0].notCounted).toEqual([expect.stringMatching(/the records give no unit for the 141,003 made, so its share of the site's bills is not divided per unit/)])
    expect(d.notCounted.map((x: any) => x.label)).toEqual([expect.stringMatching(/bills, 2026: \$443,074\.00 and 2,216,677\.439 kg CO2e$/i)])
    // The list shows no figure for it, and its unit is said to be missing, never "piece".
    expect([p.cost, p.kg, p.unit]).toEqual([null, null, 'unit not given'])
    // The headline's reason for no number is the missing unit, never a missing price or factor.
    const heldSaid = (k: string) => d.check.findings.find((f: any) => f.verdict === 'fails' && f.withholds?.includes(k))?.said
    expect([heldSaid('cost'), heldSaid('carbon')]).toEqual([
      expect.stringMatching(/^No cost counted: the records give no unit for the 141,003 made, so its share of the site's bills is not divided per unit\.$/),
      expect.stringMatching(/^No carbon counted: the records give no unit for the 141,003 made/),
    ])

    const t = ok(await call(ctx, 'GET', '/site')).reconciliation
    expect([t.records, t.kg.records, t.allocated, t.kg.allocated, t.notAllocated, t.tied]).toEqual(['443074.00', '2216677.439', '443074.00', '2216677.439', '0.00', true])
    expect(t.lines.map((l: any) => [l.product, l.perUnit, l.unit, l.why])).toEqual([['Truck and Agriculture Rubber Mats', null, null, expect.stringMatching(/no unit/)]])

    // The volume what-if scales the count the production log gives; with no unit, it shows no cost per unit.
    const v = ok(await call(ctx, 'POST', '/site/what-if', { unitsPerYear: '282006' }))
    expect([v.before.units, v.after.units, v.before.perUnit, v.after.perUnit]).toEqual(['141003', '282006', null, null])
    expect(v.changes[0]).toMatch(/^282,006 units a year \(the 141,003 made in \d{4} \(Truck and Agriculture Rubber Mats, unit not given\), from the site's production records\)/)
  })
})
