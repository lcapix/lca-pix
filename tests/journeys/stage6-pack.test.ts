/**
 * Stage 6 (finish-line answer 3): the retailer and CDP pack and the Home, from an empty company and real files. Each
 * figure is checked against an answer set written before this code (discovery's: 10-requirements-checklist.md and
 * research/v2/redesign/answer-sets), never against figures worked out by the code under test.
 *
 *   node --env-file=.env.stage6.local node_modules/.bin/vitest run -c vitest.journeys.config.ts tests/journeys/stage6-pack.test.ts
 */
import { describe, expect, it } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { ApiResponse } from '@/lib/workspace/api'
import { company, request, type Company } from './support'

const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(process.cwd(), '..', 'corpus')
const call = async (ctx: Company, method: 'GET' | 'POST', p: string, body?: unknown) => {
  const [route, qs] = p.split('?')
  return request(ctx, { method, path: route.split('/').filter(Boolean), body, query: Object.fromEntries(new URLSearchParams(qs ?? '')) })
}
const ok = (res: ApiResponse) => { expect(res.status, JSON.stringify(res.json)).toBe(200); return res.json as any }
const drop = async (ctx: Company, file: string) => {
  const res = await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(file), name: path.basename(file) } })
  return ok(res).file.id as string
}

describe('stage 6: the pack and the Home on the NYCHA bill log', () => {
  it("an empty company's Home says where to start; after the log and its region, the pack's scope 2 is the answer set's 700.012 t, traced to the log's rows", async () => {
    const ctx = await company('Stage 6 NYCHA')
    const empty = ok(await call(ctx, 'GET', '/home'))
    expect(empty.empty).toBe(true)
    expect(empty.start[0].place).toBe('Records')
    const pack0 = ok(await call(ctx, 'GET', '/reports/pack'))
    expect(pack0.ready).toBe(false)

    const id = await drop(ctx, path.join(CORPUS, 'bills', 'nycha-electric-bills-holmes-towers-2024.csv'))
    const f = ok(await call(ctx, 'GET', `/files/${id}`))
    const q = f.result.asked.find((x: any) => x.code === 'confirm_columns')
    ok(await call(ctx, 'POST', `/files/${id}/answers`, { answers: { confirm_columns: q.proposed } }))
    ok(await call(ctx, 'POST', `/files/${id}/post`, { meter: { service_kind: 'electricity', unit: 'kWh' } }))
    ok(await call(ctx, 'POST', '/site/facility', { region_code: 'NYCW' }))

    const pack = ok(await call(ctx, 'GET', '/reports/pack'))
    const home = ok(await call(ctx, 'GET', '/home'))
    if (process.env.STAGE6_DUMP) writeFileSync(process.env.STAGE6_DUMP, JSON.stringify({ pack, home }, null, 1))
    // The Stage 3 gate's answer set (10-requirements-checklist.md; the J2 run): 2024 by service period, 1,580,896.412 kWh,
    // $259,032.91; scope 2 at NYCW 700.012 t location-based and 620.810 t market-based; no fuel bills, so no scope 1.
    expect([pack.year, pack.ready, pack.verdict]).toEqual([2024, true, 'warns'])
    expect(pack.checks.map((c: any) => c.said)).toEqual(["The electricity bills' service periods cover 344 of 366 days of 2024: none for 1 to 22 Jan."])
    const [one, two, market] = pack.scopes
    expect([one.counted, one.t, one.note]).toEqual([false, null, 'not counted: no fuel bills for 2024 in the records (natural gas, propane, oil)'])
    expect([two.t, market.t, pack.retailer.scope1And2.t]).toEqual(['700.012', '620.810', '700.012'])
    // Every figure traces to its rows: one line, the log's 12 bills, rows 2 to 13 (the header is row 1).
    expect(two.lines.map((l: any) => [l.what, Number(l.quantity).toFixed(3), l.unit, l.t, l.from])).toEqual([
      ['Electricity from the grid', '1580896.412', 'kWh', '700.012', '12 bills: nycha-electric-bills-holmes-towers-2024.csv rows 2 to 13'],
    ])
    expect(two.lines[0].source).toMatch(/eGRID2023.*NYC\/Westchester/)
    expect(market.lines.map((l: any) => [l.what, l.t, l.gas])).toEqual([['Electricity, at the residual mix', '620.810', 'CO2']])
    // Discovery, 2026-12-03: with no certificates or supplier rate the residual mix applies, said plainly, and it is CO2 only.
    expect(market.gas).toBe('CO2')
    expect(market.note).toBe('No certificates or supplier rate on record, so the residual mix applies (Green-e 2025, NPCC NYC/Westchester). CO2 only: Green-e publishes no CH4 or N2O residual rates.')
    expect(pack.cdp.figures.find((f: any) => f.name === 'Gross scope 2 emissions, market-based').value).toBe('620.810 metric tons CO2')
    expect(pack.cdp.figures.find((f: any) => f.name === 'Emission factor sources').value).toMatch(/^EPA eGRID2023 .*; Green-e 2025 Residual Mix/)
    expect(pack.cdp.figures.find((f: any) => f.name === 'Gases and warming potentials').value).toMatch(/\. Market-based scope 2 at the residual mix is CO2 only$/)
    // TR-9: all 15 categories, none counted, each with a reason; never "nothing".
    expect([pack.scope3.length, pack.scope3.filter((c: any) => c.counted).length, pack.scope3.every((c: any) => c.said.length > 0 && !/nothing/i.test(c.said))]).toEqual([15, 0, true])
    // No accepted cut, no product, no sales: said, not zeroed into silence.
    expect([pack.retailer.projects, pack.retailer.avoidedTPerYear, pack.retailer.avoidedSaid]).toEqual([[], null, 'no accepted cut avoids tonnes yet: approve one on Plan to report it'])
    expect(pack.cdp.allocations.needs.length).toBe(2)
    // The files: HTML and CSV of the same figures.
    const html = await call(ctx, 'GET', '/reports/pack?format=html')
    expect([html.status, String(html.body).includes('700.012 t CO2e')]).toEqual([200, true])
    const csv = String((await call(ctx, 'GET', '/reports/pack?format=csv')).body).split('\n')
    expect(csv.find((l) => l.startsWith('scope,Scope 2, location-based') || l.includes('Electricity from the grid'))).toMatch(/700\.012/)
    // HOME-1: the same year's spend and emissions, nothing missing hidden.
    expect([home.year, home.spend.energy, home.spend.total, home.emissions.scope2.t, home.emissions.total]).toEqual([2024, '259032.91', '259032.91', '700.012', '700.012'])
    expect(home.missing.map((m: any) => m.what)).toEqual(expect.arrayContaining(['electricity bills cover 344 of 366 days', 'Materials and purchases', 'Labour', 'Waste', 'Scope 3: 15 of 15 categories left out']))
  })
})
