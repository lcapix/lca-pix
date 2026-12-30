/**
 * Stage 6, TR-4: the product report states only what the model holds (boundary, method, cut-off) and follows ISO 14067
 * for a partial footprint. Two products from the happy paths: the bracket, built on As made from the Library (it holds
 * materials, electricity at each operation, labour and packaging tape), and the Open Source Rover from its real parts
 * list and spec records (parts only: no energy, labour, consumables or packaging), whose old boundary claimed
 * "materials, energy, consumables and labour" all the same.
 *
 *   set -a && . ./.env.stage6.local && set +a && node_modules/.bin/vitest run -c vitest.journeys.config.ts tests/journeys/stage6-product-report.test.ts
 */
import { describe, expect, it } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import { bracketModel } from '../acceptance/cases/bracket'
import type { ApiResponse } from '@/lib/workspace/api'
import { PICKED } from '@/lib/factors/uslci-picked'
import { company, request, type Company } from './support'

const ROOT = process.cwd()
const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(ROOT, '..', 'corpus')
/** The six 25-pack pages that moved, as 03b records them read from their parent pages on 2026-11-11 (happy path 1). */
const MOVED_03B: Record<string, string> = { '2801-0004-0008': '0.29', '2812-0004-0007': '0.78', '2800-0004-0008': '1.7', '2800-0004-0010': '1.8', '2800-0004-0012': '2.0', '2800-0004-0016': '2.3' }

const call = async (ctx: Company, method: 'GET' | 'POST', p: string, body?: unknown) => {
  const [route, qs] = p.split('?')
  return request(ctx, { method, path: route.split('/').filter(Boolean), body, query: Object.fromEntries(new URLSearchParams(qs ?? '')) })
}
const ok = (res: ApiResponse) => { expect(res.status, JSON.stringify(res.json)).toBe(200); return res.json as any }
const drop = async (ctx: Company, file: string) => ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(file), name: path.basename(file) } })).file.id as string
/** STAGE6_DUMP=dir writes each report's goal and scope there, to read the words whole. */
const dump = (name: string, x: unknown) => { if (process.env.STAGE6_DUMP) writeFileSync(path.join(process.env.STAGE6_DUMP, `${name}.json`), JSON.stringify(x, null, 1)) }
const html = async (ctx: Company, id: string, said: string) => {
  const res = await call(ctx, 'GET', `/reports/product/${id}?format=html&${said}`)
  expect(res.status).toBe(200)
  return String(res.body)
}

describe('stage 6, TR-4: the product report says only what the recipe holds', () => {
  it('the bracket: materials and electricity with their carbon, labour for its cost only, the tape with no carbon yet; energy is not said to be missing', async () => {
    const ctx = await company('Bracket report company')
    const id = ok(await call(ctx, 'POST', '/products', { from: 'blank', name: 'Painted steel bracket' })).products[0].id
    const recipe = bracketModel().recipes['bracket-v1']
    const ops: Record<string, string> = {}
    for (const op of recipe.operations) {
      const d = ok(await call(ctx, 'POST', `/products/${id}/edit`, { action: 'addOperation', args: { name: op.name, seq: op.seq, group: op.group, workCentre: op.workCentre } }))
      ops[op.id] = d.model.recipes[d.recipeId].operations.find((o: any) => o.seq === op.seq).id
    }
    for (const op of recipe.operations) for (const i of op.inputs) ok(await call(ctx, 'POST', `/products/${id}/edit`, { action: 'addFromLibrary', args: { itemId: i.itemId, operationId: ops[op.id], quantity: i.quantity, unit: i.unit, label: i.label } }))
    ok(await call(ctx, 'POST', `/products/${id}/save`, { note: 'built from the bracket study' }))

    // The company's statement, as happy path 6 makes it (illustrative, as the bracket study's quantities are).
    const said = 'leftOut=0.5&why=' + encodeURIComponent('no supplier figure yet; both under 1% of the mass')
    // Nothing can be stated past a coverage that is not known: the bracket is weighed first (0.85 kg counted of 0.86).
    expect((await call(ctx, 'GET', `/reports/product/${id}?${said}`)).json).toMatchObject({ error: expect.stringMatching(/^Not ready: 1 part of 4 is not counted/) })
    ok(await call(ctx, 'POST', '/library/weights', { source: 'a scale', rows: [{ itemId: ok(await call(ctx, 'GET', `/products/${id}/gaps`)).itemId, value: '0.86', unit: 'kg' }] }))
    const gs = ok(await call(ctx, 'GET', `/reports/product/${id}?${said}`)).goalAndScope
    dump('bracket', gs)
    // R4: no claim it cannot back (ISO 14067 asks for fossil and biogenic carbon apart, and a critical review).
    expect(gs.standard).toBe('Laid out in the order of ISO 14040 and 14044 (cradle to gate, partial). A screening LCA, not critically reviewed or verified by a third party; its carbon figure is a screening product carbon footprint, not one that meets ISO 14067 in full (fossil and biogenic carbon are not split).')
    expect(gs.boundary).toMatch(/^Cradle to gate, and partial: from making the inputs to one Painted steel bracket leaving the plant, counting only what the saved recipe holds\. /)
    expect(gs.boundary).toMatch(/In the recipe, with their carbon: materials and parts \(Steel sheet, 2 mm cold-rolled; Polyester powder coating\), consumables \(Argon\), energy \(Electricity\)\./)
    expect(gs.boundary).toMatch(/In the recipe, with no carbon counted yet \(see the cut-off\): materials and parts \(Tab \(steel\)\), packaging \(Packaging tape\)\./)
    expect(gs.boundary).toMatch(/In the recipe for their cost only, as they carry no carbon of their own: labour \(/)
    expect(gs.boundary).not.toMatch(/Not in the recipe, so not in this figure: [^.]*energy/)
    // Both can be put on record, so neither is said to be what LCAPIX cannot count (T6-closed-file-3.md).
    expect(gs.boundary).toMatch(/Not in the recipe, so not in this figure: transport of the inputs to the plant, waste from the operations\. .*Use, end of life and transport to the customer are outside\.$/)
    expect(gs.electricity).toMatch(/^At \S/)
    expect(gs.method).toMatch(/^Each input's quantity per \S+ times its emission factor \(kg CO2e per unit of the input\), added up over the operations; a part made in-house counts by its own recipe\. Of the \d+ factors: /)
    expect(gs.cutOff).toMatch(/^2 inputs are not counted \(listed under interpretation\); .+ states they leave out 0\.5% of the footprint/)
    expect(gs.dataPeriod).toMatch(/^The recipe as saved on \d{4}-\d{2}-\d{2} \(version \S+\), figures as of \d{4}-\d{2}-\d{2}; factors from \d{4}/)
    const page = await html(ctx, id, said)
    for (const row of ['Standard', 'System boundary', 'Method', 'Cut-off', 'Electricity', 'Data period']) expect(page).toContain(`<td>${row}</td>`)
  }, 300000)

  it('the rover, from its parts list: parts with their carbon, and energy, consumables and packaging named as not in the figure; no labour claimed', async () => {
    const ctx = await company('Rover report company')
    const listId = await drop(ctx, path.join(ROOT, 'tests/fixtures/import/nasa-jpl-osr/parts_list.csv'))
    const list = ok(await call(ctx, 'GET', `/files/${listId}`)).result
    const read = ok(await call(ctx, 'POST', `/files/${listId}/answers`, { answers: { confirm_columns: list.asked[0].proposed, pack: 'packs' } })).result
    const specsId = await drop(ctx, path.join(CORPUS, 'bom/nasa-jpl-osr-gobilda/gobilda-specs-2026-11-11.jsonl'))
    const urlOf = new Map<string, string>(read.read.lines.map((l: any) => [String(l.fields.part_number), String(l.fields.url)]))
    const moved = Object.fromEntries(Object.entries(MOVED_03B).map(([sku, g]) => [urlOf.get(sku)!, { weight_g: g, material: 'Steel', source: 'read from the parent product page on 2026-11-11' }]))
    ok(await call(ctx, 'POST', `/files/${specsId}/answers`, { answers: { moved_page: JSON.stringify(moved) } }))
    const id = ok(await call(ctx, 'POST', '/products', { from: 'parts-list', listFileId: listId, specsFileId: specsId, name: 'Open Source Rover' })).products[0].id
    // R1: no carbon until the person uses the Library's suggested datasets; before then there is no report to give.
    const none = await call(ctx, 'GET', `/reports/product/${id}`)
    expect([none.status, String((none.json as any).error)]).toEqual([400, expect.stringMatching(/^No carbon counted/)])
    const open = ok(await call(ctx, 'GET', '/library')).suggestions.filter((x: any) => x.dataset && x.status === 'held').map((x: any) => x.itemId)
    ok(await call(ctx, 'POST', '/library/suggestion', { itemIds: open, use: true }))

    // 43.6% of its weight is counted: no report, whatever share is stated. Its motors, servo and wheels are counted by the
    // published studies its Weight tab offers, and the ServoBlock (goBILDA's own word: aluminum) by the dataset picked.
    expect((await call(ctx, 'GET', `/reports/product/${id}?leftOut=1&why=small`)).json).toMatchObject({ error: expect.stringMatching(/^Not ready: 43\.6% of the weight counted/) })
    const gaps = ok(await call(ctx, 'GET', `/products/${id}/gaps`)), named = (re: RegExp) => gaps.parts.find((x: any) => x.state === 'missing' && re.test(x.name))
    ok(await call(ctx, 'POST', '/library/fill', { items: [
      ...[/Gear Motor/, /Mode Servo/, /Wasteland Wheel/].map((re) => ({ itemId: named(re).itemId, study: named(re).fills[0].id })),
      { itemId: named(/^ServoBlock/).itemId, datasetId: PICKED.al_extrusion.id },
    ] }))

    // Its report waits on the share its uncounted parts leave out (TR-1). The share stated is the app's own estimate by
    // mass (FB-3: the uncounted parts' kg over the rover's kg, both from the product's page), never a typed number.
    const refused = await call(ctx, 'GET', `/reports/product/${id}`)
    expect([refused.status, String((refused.json as any).error)]).toEqual([400, expect.stringMatching(/state the share of the footprint they leave out and why/)])
    const detail = ok(await call(ctx, 'GET', `/products/${id}`))
    const share = new Decimal(detail.howSure.notCounted.massKg).div(detail.answer.saved.massKg).times(100).toDecimalPlaces(2).toFixed()
    const said = `leftOut=${share}&why=` + encodeURIComponent('estimated by mass: the motors and other parts with no carbon factor yet')
    const gs = ok(await call(ctx, 'GET', `/reports/product/${id}?${said}`)).goalAndScope
    dump('rover', gs)
    expect(gs.boundary).toMatch(/^Cradle to gate, and partial: from making the inputs to one Open Source Rover leaving the plant, counting only what the saved recipe holds\. In the recipe, with their carbon: materials and parts \(/)
    expect(gs.boundary).toContain("Not in the recipe, so not in this figure: transport of the inputs to the plant, waste from the operations, consumables, packaging, energy (no operation records the electricity or fuel it uses, so the plant's energy bills are not in this figure).")
    expect(gs.boundary).not.toMatch(/labour/i)
    expect(gs.electricity).toBe('No electricity in the recipe.')
    // Its carbon is all in its assemblies' recipes: the method and the factors read them there.
    expect(gs.method).toMatch(/Of the \d+ factors: \d+ [^;]+ \((primary|secondary)\); each is listed with its source and year under impact assessment\.$/)
    expect(gs.dataPeriod).toMatch(/; factors from \d{4}/)
    expect(gs.cutOff).toMatch(new RegExp(`states they leave out ${share.replace('.', '\\.')}% of the footprint, estimated by mass`))
    const page = await html(ctx, id, said)
    expect(page).toContain('not one that meets ISO 14067 in full')
    expect(page).not.toContain('the materials, energy, consumables and labour each operation uses')
  }, 300000)
})
