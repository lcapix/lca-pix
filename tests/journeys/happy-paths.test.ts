/**
 * The finish plan's happy paths (06, 2026-11-17), each end to end through the API's own function: a company starts
 * empty, drops real files, answers what it is asked, and gets the answers 03b worked by hand. Since plan 08's P1 every
 * path runs on the database (V2's tables, one throwaway lcapix_t_* database per run, one company per path, one
 * transaction per request), so every number here is read back from what was stored.
 *
 *   pnpm test:journeys   (needs ../corpus, the local Postgres and the local services for documents)
 */
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import { bracketModel } from '../acceptance/cases/bracket'
import type { ProductResult } from '@/lib/model/types'
import type { ApiResponse } from '@/lib/workspace/api'
import { validatePact } from '@/lib/workspace/reports'
import aeo from '@/lib/workspace/aeo2026-industrial.json'
import { pullSap } from '@/lib/connectors/sap/pull'
import { company, query, request, type Company } from './support'
import { drawingAddsUp } from './as-made'
import { withBooks } from '@/lib/ledger/books'
import { addInitiative } from '@/lib/projects/initiatives'
import { listOriginals } from '@/lib/books/document-store'
import { readiness } from '@/lib/checks/readiness'
import { facilityInventory } from '@/lib/carbon/emissions'
import { filePulled, pulledSaid } from '@/lib/workspace/sap-pull'
import { daysInYear } from '@/lib/forecast/changes'

const ROOT = process.cwd()
const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(ROOT, '..', 'corpus')
const r = (x: string | Decimal, dp: number) => new Decimal(x).toDecimalPlaces(dp).toFixed(dp)
const AS_OF = '2026-11-13'
/** The six 25-pack pages that moved, as 03b records them read from their parent pages on 2026-11-11 (all steel). */
const MOVED_03B: Record<string, string> = { '2801-0004-0008': '0.29', '2812-0004-0007': '0.78', '2800-0004-0008': '1.7', '2800-0004-0010': '1.8', '2800-0004-0012': '2.0', '2800-0004-0016': '2.3' }

function uncounted(res: ProductResult, times = new Decimal(1)): Decimal {
  let m = new Decimal(0)
  for (const o of res.operations) for (const i of o.inputs) {
    if (i.made) m = m.plus(uncounted(i.made, times.times(i.quantity!)))
    else if (!i.factor && i.massKg) m = m.plus(new Decimal(i.massKg).times(times))
  }
  return m
}

const call = async (ctx: Company, method: 'GET' | 'POST', p: string, body?: unknown) => {
  const [route, qs] = p.split('?')
  return request(ctx, { method, path: route.split('/').filter(Boolean), body, query: Object.fromEntries(new URLSearchParams(qs ?? '')) })
}
const drop = async (ctx: Company, file: string, name = path.basename(file)) => {
  const res = await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(file), name } })
  expect(res.status, JSON.stringify(res.json)).toBe(200)
  return (res.json as any).file.id as string
}
const ok = (res: ApiResponse) => { expect(res.status, JSON.stringify(res.json)).toBe(200); return res.json as any }

/** The bracket built through the API as a person builds it on As made: operations, then each input from the Library. */
async function bracketThroughApi(ctx: Company): Promise<string> {
  const id = ok(await call(ctx, 'POST', '/products', { from: 'blank', name: 'Painted steel bracket' })).products[0].id
  const caseRecipe = bracketModel().recipes['bracket-v1']
  const opIds: Record<string, string> = {}
  for (const op of caseRecipe.operations) {
    const d = ok(await call(ctx, 'POST', `/products/${id}/edit`, { action: 'addOperation', args: { name: op.name, seq: op.seq, group: op.group, workCentre: op.workCentre } }))
    opIds[op.id] = d.model.recipes[d.recipeId].operations.find((o: any) => o.seq === op.seq).id
  }
  for (const op of caseRecipe.operations) for (const i of op.inputs) ok(await call(ctx, 'POST', `/products/${id}/edit`, { action: 'addFromLibrary', args: { itemId: i.itemId, operationId: opIds[op.id], quantity: i.quantity, unit: i.unit, label: i.label } }))
  ok(await call(ctx, 'POST', `/products/${id}/save`, { note: 'built from the bracket study' }))
  return id
}

/** Her rule of 2026-12-30: no carbon total until 95% of what one weighs is counted. The bracket's tab has no quantity
 *  and no weight (its tape is packaging, left out of the weight), so it is not ready until what one weighs is stated; then
 *  the tab is what is left of it (illustrative). */
const NOT_READY = 'Not ready: 1 part of 4 is not counted, and how much of the weight that is cannot be said (1 part has no weight). Say what one weighs.'
const weighBracket = async (ctx: Company, id: string, kg = '0.86') => ok(await call(ctx, 'POST', '/library/weights', { source: 'a scale', rows: [{ itemId: ok(await call(ctx, 'GET', `/products/${id}/gaps`)).itemId, value: kg, unit: 'kg' }] }))

describe('happy path 1: the rover from its parts list and spec records', () => {
  it('drop, confirm the columns, answer packs and the moved pages: 9.284 kg; nothing counted until the suggested USLCI datasets are used, then 15.35 to 15.96 kg CO2e; motors, nylon and the unnamed plastics uncounted', async () => {
    const ctx = await company('Rover company')
    const listId = await drop(ctx, path.join(ROOT, 'tests/fixtures/import/nasa-jpl-osr/parts_list.csv'))
    let list = ok(await call(ctx, 'GET', `/files/${listId}`)).result
    // A layout new to the company: held, its columns asked once, with the pack question it raises.
    expect([list.status, list.asked.map((q: any) => q.code)]).toEqual(['held', ['confirm_columns', 'pack']])
    list = ok(await call(ctx, 'POST', `/files/${listId}/answers`, { answers: { confirm_columns: list.asked[0].proposed, pack: 'packs' } })).result
    expect([list.status, list.asked.length, list.read.lines.length]).toEqual(['stated', 0, 60])

    const specsId = await drop(ctx, path.join(CORPUS, 'bom/nasa-jpl-osr-gobilda/gobilda-specs-2026-11-11.jsonl'))
    expect(ok(await call(ctx, 'GET', `/files/${specsId}`)).result.asked.map((q: any) => q.code)).toEqual(['moved_page'])
    const urlOf = new Map<string, string>(list.read.lines.map((l: any) => [String(l.fields.part_number), String(l.fields.url)]))
    const moved = Object.fromEntries(Object.entries(MOVED_03B).map(([sku, g]) => [urlOf.get(sku)!, { weight_g: g, material: 'Steel', source: 'read from the parent product page on 2026-11-11' }]))
    ok(await call(ctx, 'POST', `/files/${specsId}/answers`, { answers: { moved_page: JSON.stringify(moved) } }))

    const id = ok(await call(ctx, 'POST', '/products', { from: 'parts-list', listFileId: listId, specsFileId: specsId, name: 'Open Source Rover' })).products[0].id
    // R1 (doc 14, D2): no factor from a class table or a price. Before anyone uses a suggestion, nothing is counted.
    const first = ok(await call(ctx, 'GET', `/products/${id}?asOf=${AS_OF}`)).answer.saved as ProductResult
    expect([r(first.massKg, 3), r(first.kg, 3)]).toEqual(['9.284', '0.000'])
    // The Library suggests a USLCI dataset per stated material, held until a person uses it; what it cannot place says why.
    const lib = ok(await call(ctx, 'GET', '/library'))
    const sug = new Map<string, any>(lib.suggestions.map((x: any) => [x.itemId, x]))
    expect([sug.get('3616-0014-0144')?.answer, sug.get('2911-0014-0001')?.answer, sug.get('5203-2402-0027')?.answer]).toEqual([
      expect.stringMatching(/plastic is not named/), expect.stringMatching(/no nylon/), expect.stringMatching(/no material is stated/),
    ])
    const open = lib.suggestions.filter((x: any) => x.dataset && x.status === 'held')
    expect(open.every((x: any) => x.products.includes('Open Source Rover'))).toBe(true)
    const [{ n: held }] = await query(ctx, `SELECT count(*) AS n FROM item_factor_suggestions WHERE org_id = ? AND status = 'held'`, [ctx.orgId])
    expect(Number(held)).toBeGreaterThanOrEqual(open.length)
    // Every suggestion used at once: one new version of the rover, each decision kept with who and when.
    const used = ok(await call(ctx, 'POST', '/library/suggestion', { itemIds: open.map((x: any) => x.itemId), use: true }))
    expect(used.products).toEqual([id])
    const [{ n: usedRows, by }] = await query(ctx, `SELECT count(*) AS n, count(decided_by) AS by FROM item_factor_suggestions WHERE org_id = ? AND status = 'used'`, [ctx.orgId])
    expect([Number(usedRows) >= open.length, Number(by)]).toEqual([true, Number(usedRows)])
    expect(ok(await call(ctx, 'GET', '/library')).suggestions.filter((x: any) => x.dataset && x.status === 'held')).toEqual([])
    const detail = ok(await call(ctx, 'GET', `/products/${id}?asOf=${AS_OF}`))
    const saved: ProductResult = detail.answer.saved
    // The as-made drawing at its widest real product (R6.14): five made parts branching in, every card adding up.
    expect(saved.operations.flatMap((o) => o.inputs).filter((i) => i.made).length).toBeGreaterThanOrEqual(5)
    expect(drawingAddsUp(saved, 'rover')).toBeGreaterThan(5)
    // By hand (research/v2/redesign/answer-sets/r1-factors/rover-hand.py, from the raw files and the migration's AR6
    // rows): 15.352152 kg direct, 15.960772 with the three stand-ins, 5.22844 kg uncounted (motors 3.130, the wheel's
    // unnamed plastic 2.088, nylon 0.0101, a plastic part 0.0004).
    expect(r(saved.massKg, 3)).toBe('9.284')
    expect(r(new Decimal(saved.kgByRule.supplier).plus(saved.kgByRule.industry).plus(saved.kgByRule.global), 6)).toBe('15.352152')
    expect(r(saved.kg, 6)).toBe('15.960772')
    expect(r(uncounted(saved), 5)).toBe('5.22844')
    // P3: the motors, uncounted, are still the largest unknown and the input to improve first (05).
    const sure = detail.howSure
    expect([sure.improveFirst?.input, sure.improveFirst?.under, sure.notCounted.massKg]).toEqual(['motor', 'drive wheel assembly', '5.228'])
    expect(sure.improveFirst?.why).toMatch(/2\.622 kg of it in each product, the largest unknown/)
    // P2: the items, steps and lines each add back to the product's own cost and carbon.
    const h = detail.hotspots
    for (const rows of [h.byItems, h.bySteps, h.byCentres] as any[][]) {
      expect(r(rows.reduce((a, x) => a.plus(x.kg), new Decimal(0)), 3)).toBe(r(saved.kg, 3))
      expect(r(rows.reduce((a, x) => a.plus(x.cost), new Decimal(0)), 2)).toBe(r(saved.cost, 2))
    }
    expect(new Decimal(h.byItems[0].kg).gte(h.byItems[1].kg)).toBe(true)
    // Kept as rows in V2's tables (no document): the items its recipes name (its own, or the company's one row of a
    // material, S6), its recipe lines, its files and its version.
    const [kept] = await query(ctx, `SELECT (SELECT count(DISTINCT i.item_id) FROM recipe_inputs i WHERE i.org_id = ?) AS items,
                                            (SELECT count(*) FROM recipe_inputs WHERE org_id = ?) AS inputs,
                                            (SELECT count(*) FROM product_documents WHERE org_id = ?) AS files,
                                            (SELECT count(*) FROM product_versions WHERE org_id = ?) AS versions`, [ctx.orgId, ctx.orgId, ctx.orgId, ctx.orgId])
    expect([Number(kept.items) > 60, Number(kept.inputs) > 60, Number(kept.files), Number(kept.versions)]).toEqual([true, true, 2, 2])
    const again = ok(await call(ctx, 'GET', `/products/${id}`))
    expect(again.model.items[again.product.itemId].name).toBe('Open Source Rover')
  }, 300000)
})

describe('happy path 2: the bracket built in the editor from the Library, then changed', () => {
  // R1 (doc 14): the steel is USLCI's cold-rolled coil, 1.97347326 kg CO2e/kg (was worldsteel's global 1.92). By hand:
  // the bracket's 0.80 kg of steel adds 0.80 x (1.97347326 - 1.92) = 0.042778608, so 1.907955 becomes 1.950733608; the
  // 0.05 kg gusset adds 0.05 x 1.97347326 = 0.098673663, so 2.049407271. R4: electricity at eGRID's US average as CO2e
  // (0.35163523784851, was 0.350) adds 0.5713 kWh x 0.00163523784851 = 0.000934211, so 1.951667819 and 2.050341482.
  it('built operation by operation: $2.5367 and 1.952 kg; adding 0.05 kg of steel at welding adds 0.099 kg and $0.0639; every save its own version', async () => {
    const ctx = await company('Bracket company')
    const id = ok(await call(ctx, 'POST', '/products', { from: 'blank', name: 'Painted steel bracket' })).products[0].id
    const caseRecipe = bracketModel().recipes['bracket-v1']
    const ids: Record<string, string> = {}
    for (const op of caseRecipe.operations) {
      const d = ok(await call(ctx, 'POST', `/products/${id}/edit`, { action: 'addOperation', args: { name: op.name, seq: op.seq, group: op.group, workCentre: op.workCentre } }))
      ids[op.id] = d.model.recipes[d.recipeId].operations.find((o: any) => o.seq === op.seq).id
    }
    for (const op of caseRecipe.operations) for (const i of op.inputs) ok(await call(ctx, 'POST', `/products/${id}/edit`, { action: 'addFromLibrary', args: { itemId: i.itemId, operationId: ids[op.id], quantity: i.quantity, unit: i.unit, label: i.label } }))
    // The draft is kept between requests (typed changes): before Save, the saved version is still blank.
    const before = ok(await call(ctx, 'GET', `/products/${id}`)).answer
    expect([r(before.saved.cost, 4), r(before.draft.cost, 4), r(before.draft.kg, 6)]).toEqual(['0.0000', '2.5367', '1.951668'])
    const [{ n: changes }] = await query(ctx, `SELECT count(*) AS n FROM scenario_changes WHERE org_id = ?`, [ctx.orgId])
    expect(Number(changes)).toBeGreaterThan(caseRecipe.operations.length)
    const v = ok(await call(ctx, 'POST', `/products/${id}/save`, { note: 'built from the bracket study' }))
    // S9, every save its own version: the blank version made this morning stays v1 and the study is v2; nothing replaced.
    expect([v.versions.length, r(v.answer.saved.cost, 4), r(v.answer.saved.kg, 3)]).toEqual([2, '2.5367', '1.952'])
    expect(v.answer.saved.notCounted.map((i: any) => i.label).sort()).toEqual(['Packaging tape', 'Tab (steel)'])
    expect((await query(ctx, `SELECT 1 FROM books_events WHERE org_id = ? AND action = 'product.version_replaced'`, [ctx.orgId])).length).toBe(0)

    const d = ok(await call(ctx, 'POST', `/products/${id}/edit`, { action: 'addFromLibrary', args: { itemId: 'steel', operationId: ids.op20, quantity: '0.05', unit: 'kg', label: 'Steel, gusset' } }))
    // The answer gives kg to 8 places, so the difference is read to 8: 0.098673663 by hand.
    expect([r(new Decimal(d.answer.draft.kg).minus(d.answer.saved.kg), 8), r(new Decimal(d.answer.draft.cost).minus(d.answer.saved.cost), 4)]).toEqual(['0.09867366', '0.0639'])
    const s = ok(await call(ctx, 'POST', `/products/${id}/save`, {}))
    expect([s.versions.length, s.product.draft.length, r(s.answer.saved.kg, 6)]).toEqual([3, 0, '2.050341'])
    expect(s.model.items.steel.factors[0].source.label).toBe('USLCI: Steel; cold rolled coil; at plant (Northern America, 2018 data), FLCAC 1.2026-11.0')
    // History, read back from the rows: three saves on one day, each with its number and note. The recipe, prices and
    // factors are kept one a day, so the two earlier saves show the figures kept when each was saved (migrate-281), and
    // say so; the day's last is worked out as before.
    const hist = ok(await call(ctx, 'GET', `/products/${id}`)).versions
    expect(hist.map((x: any) => [x.version, x.note])).toEqual([[1, 'started blank'], [2, 'built from the bracket study'], [3, 'add 0.05 kg of Steel sheet, 2 mm cold-rolled']])
    expect([r(hist[1].cost, 4), hist[1].kg, hist[2].kg]).toEqual(['2.5367', null, null]) // not ready: History shows no carbon either
    expect(hist[0].said).toMatch(/^As worked out when it was saved \(v2 was saved later the same day\)\./)
    expect(hist[1].said).toBe(`As worked out when it was saved (v3 was saved later the same day). ${NOT_READY}`)
    // The figures are kept on the version's own row.
    const kept = await query(ctx, `SELECT version_no, cost::text AS cost, kg_co2e::text AS kg, figures_kept FROM product_versions WHERE org_id = ? ORDER BY version_no`, [ctx.orgId])
    expect(kept.map((k: any) => [Number(k.version_no), Boolean(k.figures_kept), k.cost == null ? null : r(k.cost, 4)])).toEqual([[1, true, '0.0000'], [2, true, '2.5367'], [3, true, r(s.answer.saved.cost, 4)]])
    // What one weighs is stated: 0.90 of 0.91 kg is counted, so the carbon shows, on a version of its own.
    await weighBracket(ctx, id, '0.91')
    const now = ok(await call(ctx, 'GET', `/products/${id}`))
    expect([now.versions.length, r(now.versions[3].kg, 3), now.check.shows.carbon, now.check.covers.carbon]).toEqual([4, '2.050', true, 'covers 900 g of the 910 g one weighs (98.9%)'])
  }, 300000)
})

describe('forced red (plan 08 P1): a change made from an older revision is refused', () => {
  it('two tabs on one product: the second edit, sent with the revision it read, answers 409 and keeps nothing', async () => {
    const ctx = await company('Two tabs company')
    const id = ok(await call(ctx, 'POST', '/products', { from: 'blank', name: 'Two tab part' })).products[0].id
    const read = ok(await call(ctx, 'GET', `/products/${id}`)).product.revision
    const tab1 = ok(await call(ctx, 'POST', `/products/${id}/edit`, { rev: read, action: 'addOperation', args: { name: 'Cut', seq: 10 } }))
    expect(tab1.product.revision).toBe(read + 1)
    const tab2 = await call(ctx, 'POST', `/products/${id}/edit`, { rev: read, action: 'addOperation', args: { name: 'Weld', seq: 20 } })
    expect([tab2.status, (tab2.json as any).error]).toEqual([409, expect.stringMatching(/changed since you opened it/)])
    const now = ok(await call(ctx, 'GET', `/products/${id}`))
    expect([now.product.revision, now.product.draft]).toEqual([read + 1, ['add operation 10 Cut']])
  })
})

describe('happy path 3: an EPD confirmed, its figure on the powder, the bracket gets a new version', () => {
  it('held until confirmed; the formula the company buys; 0.03 kg x (5.33 - 4.90) = +0.0129 kg on the bracket', async () => {
    const ctx = await company('Bracket company')
    const bracket = await bracketThroughApi(ctx)
    const before = ok(await call(ctx, 'GET', `/products/${bracket}`))
    expect([r(before.answer.saved.kg, 3), before.versions.length]).toEqual(['1.952', 2])

    const epd = await drop(ctx, path.join(CORPUS, 'epd-heldout/sherwin_williams_powdura_3000_epd11149.pdf'))
    let f = ok(await call(ctx, 'GET', `/files/${epd}`))
    expect([f.result.status, f.result.asked.map((q: any) => q.code)]).toEqual(['held', ['confirm_reading', 'which_formula']])
    // Not usable while held.
    expect((await call(ctx, 'POST', '/library/factor', { fileId: epd, figure: 'gwp_a1a3_kg:RBS8-00002', itemId: 'powder' })).status).toBe(400)

    ok(await call(ctx, 'POST', `/files/${epd}/answers`, { answers: { which_formula: 'RBS8-00002' } }))
    f = ok(await call(ctx, 'POST', `/files/${epd}/answers`, { answers: { confirm_reading: 'confirm' } }))
    expect([f.result.status, f.result.asked.length]).toEqual(['stated', 0])
    // The other formula's figure is refused: the company said it buys Jet Black.
    expect((await call(ctx, 'POST', '/library/factor', { fileId: epd, figure: 'gwp_a1a3_kg:RWS8-00005', itemId: 'powder' })).status).toBe(400)
    // R1: the EPD prints where it holds in no line the reader takes, so the figure waits for the person to say it.
    const unsaid = await call(ctx, 'POST', '/library/factor', { fileId: epd, figure: 'gwp_a1a3_kg:RBS8-00002', itemId: 'powder' })
    expect([unsaid.status, (unsaid.json as any).error]).toEqual([400, expect.stringMatching(/does not say where its figures hold .*: say where/)])
    // The person's word (One Click LCA's listing of EPD11149 gives "Country of production: United States", Ohio).
    const set = ok(await call(ctx, 'POST', '/library/factor', { fileId: epd, figure: 'gwp_a1a3_kg:RBS8-00002', itemId: 'powder', geography: 'US' }))
    expect([set.factor.value, set.factor.rule, set.factor.region, set.products]).toEqual(['5.33', 'supplier', 'US', [bracket]])

    const after = ok(await call(ctx, 'GET', `/products/${bracket}`))
    // S9: the factor gives the bracket its next version (a third), with its own note; the two before it stay.
    expect(after.versions.length).toBe(3)
    expect(r(new Decimal(after.answer.saved.kg).minus(before.answer.saved.kg), 4)).toBe('0.0129')
    const powder = after.answer.saved.operations.flatMap((o: any) => o.inputs).find((i: any) => i.itemId === 'powder')
    expect(powder.factor.source.label).toMatch(/EPD11149.*confirmed/)
  })
})

describe('happy path 4: the site from its DOE ITAC record', () => {
  it('drop the workbook, say which plant: scope 1 204.2 t, scope 2 194.0 / 194.4 t, 1,593.7 MWh, $101,150 (5.06%), the three costs per unit', async () => {
    // The plan and the forecast (happy paths 5 and 6) are a company that keeps its books in LCAPIX: the forecast's months are the books'.
    const ctx = await company('WV company', { books: 'lcapix' })
    const id = await drop(ctx, path.join(CORPUS, 'itac/ITAC_Database_20260830.xlsx'))
    expect(ok(await call(ctx, 'GET', `/files/${id}`)).result.asked.map((q: any) => q.code)).toEqual(['plant'])
    expect(ok(await call(ctx, 'GET', '/site')).empty).toBeTruthy()
    ok(await call(ctx, 'POST', `/files/${id}/answers`, { answers: { plant: 'WV0661' } }))
    // The grid region is the person's to say (eGRID follows the utility, not the state): until then the kWh are not counted.
    const unset = ok(await call(ctx, 'GET', '/site'))
    expect([unset.emissions.scope2LocationKg, unset.emissions.uncounted.length > 0]).toEqual(['0.0', true])
    expect((await call(ctx, 'POST', '/site/facility', { region_code: 'NOPE' })).status).toBe(400)
    ok(await call(ctx, 'POST', '/site/facility', { region_code: 'RFCW' }))
    // ITAC is one importer (plan 08 P2): the year's energy is in Books as V2's utility bills on the facility's meters,
    // $101,150 in all, linked to the workbook; the eleven recommendations are initiatives, the seven implemented completed.
    const [books] = await query(ctx, `SELECT (SELECT count(*) FROM bills WHERE org_id = ? AND document_id IS NOT NULL) AS bills,
                                             (SELECT sum(total) FROM bills WHERE org_id = ?) AS total,
                                             (SELECT count(*) FROM meters WHERE org_id = ?) AS meters,
                                             (SELECT count(*) FROM initiatives WHERE org_id = ?) AS initiatives,
                                             (SELECT count(*) FROM initiatives WHERE org_id = ? AND status = 'completed') AS done`, Array(5).fill(ctx.orgId))
    expect([Number(books.bills), Number(books.total).toFixed(2), Number(books.meters), Number(books.initiatives), Number(books.done)]).toEqual([2, '101150.00', 2, 11, 7])
    const s = ok(await call(ctx, 'GET', '/site'))
    expect([r(new Decimal(s.emissions.scope1Kg).div(1000), 1), r(new Decimal(s.emissions.scope2LocationKg).div(1000), 1), r(new Decimal(s.emissions.scope2MarketKg).div(1000), 1)]).toEqual(['204.2', '194.0', '194.4'])
    expect([s.energy.totalMWh, s.cost.energy, s.cost.shareOfSales]).toEqual(['1593.7', '101150.00', '5.06'])
    expect([s.perUnit.paid.value, s.perUnit.shouldCost.value, s.perUnit.charged.value]).toEqual(['19.4519', '11.4721', '10.8122'])
    // Peers by V2's benchmark, and the company view: one facility, its year's bills.
    expect(s.peers.metrics.some((m: any) => m.beside.some((b: any) => b.plants > 0))).toBe(true)
    expect(s.facilities.map((x: any) => [x.bills, x.cost])).toEqual([[2, '101150.00']])
    // L3, site what-ifs by hand. Electricity at EIA's industrial $0.0862/kWh: 466,871 x 0.0862 = 40,244.28, plus demand
    // 21,279, gas 23,097 and fees 8,580 = 93,200.28. Twice the units: energy doubles, fees stay: 2 x 92,570 + 8,580 =
    // 193,720, or 18.6269 a unit over 10,400. A supplier at 0 kg/kWh: market-based scope 2 is 0, location-based stays.
    const tariff = ok(await call(ctx, 'POST', '/site/what-if', { electricityPerKwh: '0.0862' }))
    expect([tariff.before.cost, tariff.after.cost]).toEqual(['101150.00', '93200.28'])
    const volume = ok(await call(ctx, 'POST', '/site/what-if', { unitsPerYear: '10400' }))
    expect([volume.after.cost, volume.after.perUnit, volume.after.scope1T]).toEqual(['193720.00', '18.6269', r(new Decimal(s.emissions.scope1Kg).times(2).div(1000), 2)])
    const green = ok(await call(ctx, 'POST', '/site/what-if', { electricityFactor: { value: '0', source: 'a renewable supply contract (what-if)' } }))
    expect([green.after.scope2MarketT, green.after.scope2LocationT]).toEqual(['0.00', green.before.scope2LocationT])
    expect((await call(ctx, 'POST', '/site/what-if', { electricityFactor: { value: '0', source: '' } })).status).toBe(400)
    // The site's product carries the records' energy: nothing left unallocated.
    ok(await call(ctx, 'POST', '/products', { from: 'site' }))
    const s2 = ok(await call(ctx, 'GET', '/site'))
    expect([s2.reconciliation.allocated, s2.reconciliation.notAllocated]).toEqual(['101150.00', '0.00'])
    ;(globalThis as any).__wv = ctx
  }, 300000)
})

// Stage 5: the forecast is made from the bills for every company, books kept here or elsewhere (NYCHA's log, in a
// company that keeps them elsewhere, is tests/journeys/stage5.test.ts). With no bills it says what it waits for, on the
// screen and on its export, never an empty forecast.
describe('the forecast with no bills yet', () => {
  it('says it is made from the site\'s utility bills, and where to drop them', async () => {
    const ctx = await company('Books elsewhere forecast company')
    const f = ok(await call(ctx, 'GET', '/forecast'))
    expect(f.empty).toBe("The forecast is made from the site's utility bills, month by month: drop them (or an energy assessment) on Records and put them in the numbers.")
    const csv = await call(ctx, 'GET', '/reports/forecast?format=csv')
    expect(csv.status).toBe(400)
  })
})

describe('happy path 5: the plan and the forecast from the site record', () => {
  it('33.8 t open; within $20k by money #2+#3 (saves $9,714), by carbon #1+#6 (20.28 t); 7 done; the forecast from the record\'s year, by the rule', async () => {
    const ctx: Company = (globalThis as any).__wv
    expect(ctx, 'happy path 4 runs first').toBeTruthy()
    const p = ok(await call(ctx, 'GET', '/plan?budget=20000'))
    expect(r(new Decimal(p.open.avoidsKgPerYear).div(1000), 1)).toBe('33.8')
    const num = (ids: string[]) => ids.map((i) => p.options.find((o: any) => o.id === i).number).sort((a: number, b: number) => a - b)
    // 03b, L2: by money #2 + #3 cost $19,444, save $9,714 a year, avoid 13.48 t; by carbon #1 + #6 cost $19,614, save $7,633, avoid 20.28 t.
    expect([num(p.byMoney.best.ids), r(p.byMoney.best.cost, 0), r(p.byMoney.best.savesPerYear, 0), r(new Decimal(p.byMoney.best.avoidsKgPerYear).div(1000), 2)]).toEqual([[2, 3], '19444', '9714', '13.48'])
    expect([num(p.byCarbon.best.ids), r(p.byCarbon.best.cost, 0), r(p.byCarbon.best.savesPerYear, 0), r(new Decimal(p.byCarbon.best.avoidsKgPerYear).div(1000), 2)]).toEqual([[1, 6], '19614', '7633', '20.28'])
    expect([p.done.count, r(p.done.savesPerYear, 0), r(new Decimal(p.done.avoidsKgPerYear).div(1000), 2), r(p.money.spent, 0)]).toEqual([7, '5769', '35.27', '16677'])
    // A person approves #2: it is committed money, and it leaves the open set the chooser searches only when done.
    const p2 = ok(await call(ctx, 'POST', '/plan/status?budget=20000', { id: p.byMoney.best.ids[0], status: 'approved' }))
    expect(p2.options.find((o: any) => o.id === p.byMoney.best.ids[0]).status).toBe('approved')
    expect((await call(ctx, 'POST', '/plan/status', { id: 'itac-999', status: 'completed' })).status).toBe(400)

    // Stage 5: the forecast is made from the bills by discovery's rule, starting this calendar year. The ITAC record is a
    // fiscal year with no dates, so it gives the year and no months (never months spread from it).
    const f = ok(await call(ctx, 'GET', `/forecast?asOf=${AS_OF}`))
    expect([f.year, f.months, f.cuts.done.length]).toEqual([2026, null, 7])
    expect(f.prices).toMatch(/Annual Energy Outlook 2026/)
    // By hand from Site and Plan: the record's kWh over its days, times 2026's 365, less the seven done (none has an
    // in-service date, so each comes off the whole year).
    const site = ok(await call(ctx, 'GET', '/site'))
    const fy = Number(site.plant.fiscalYear.value)
    const kwhRecord = site.cost.byKind.find((y: any) => y.code === 'electricity:energy').usage
    const doneKwh = p.options.filter((o: any) => o.status === 'completed').reduce((a: Decimal, o: any) => a.plus(o.saved.kwh), new Decimal(0))
    expect(f.rows[0].kwh).toBe(new Decimal(kwhRecord).times(365).div(daysInYear(fy)).minus(doneKwh).toFixed(2))
    // Year 2 (2027) by the outlook: each carrier's dollars moved by its AEO2026 Table 3 case over 2026's reference price.
    const t = (c: 'reference' | 'low' | 'high', kind: 'electricity' | 'gas', y: number) => new Decimal((aeo as any)[c][kind][String(y)]).div((aeo as any).reference[kind]['2026'])
    for (const c of ['reference', 'low', 'high'] as const) {
      const byHand = new Decimal(f.rows[1].dollars.electricity).times(t(c, 'electricity', 2027)).plus(new Decimal(f.rows[1].dollars.rest).times(t(c, 'gas', 2027)))
      expect(byHand.minus(f.rows[1].cost[c]).abs().lte('0.01'), `${c}: by hand ${byHand.toFixed(4)} against ${f.rows[1].cost[c]}`).toBe(true)
    }
    // Cuts tried on the forecast (by carbon, #1 and #6) and the one accepted (#2) make the second line, lower.
    const f2 = ok(await call(ctx, 'GET', `/forecast?asOf=${AS_OF}&chosen=${p.byCarbon.best.ids.join(',')}`))
    expect(new Decimal(f2.rows[1].withPlan.carbonT).lt(f2.rows[1].carbonT)).toBe(true)
  })
})

describe('happy path 6: reports from what the workspace holds', () => {
  it('the bracket report in five formats; its PACT v3.0.3 footprint waits on the quantities its share left out needs (FB-3); the site unit is refused for its mass', async () => {
    const ctx = await company('Bracket company')
    const bracket = await bracketThroughApi(ctx)
    const answer = ok(await call(ctx, 'GET', `/products/${bracket}`)).answer.saved
    // Under her rule it is not ready, and nothing stated gets past that: no report, no footprint.
    const early = ok(await call(ctx, 'GET', '/reports')).reports.filter((x: any) => x.productId === bracket && /^(product|pact):/.test(x.id))
    expect(early.map((x: any) => [x.id.split(':')[0], x.ready, !!x.stateable])).toEqual([['product', false, false], ['pact', false, false]])
    const past = await call(ctx, 'GET', `/reports/product/${bracket}?leftOut=0.5&why=small`)
    expect([past.status, (past.json as any).error]).toEqual([400, expect.stringContaining(NOT_READY)])
    // The tab has no mass either, so what one bracket weighs is not known: a sum of the other parts would understate it.
    const unweighed = ok(await call(ctx, 'POST', `/reports/pact/${bracket}`, { stated: {} })).needs
    expect(unweighed.find((n: any) => n.field === 'plausibility').why).toBe(NOT_READY)
    expect(unweighed.find((n: any) => n.field === 'productMassPerDeclaredUnit').why).toBe("needs product mass: no record states what one Painted steel bracket weighs, and its parts' mass is not complete (Tab (steel) has no mass); state its weight on the Library")
    await weighBracket(ctx, bracket)
    // TR-1: two inputs carry no carbon (Packaging tape, Tab (steel)), so neither the report nor the PACT footprint is
    // ready; both wait on what only the company can state (the share they leave out and why), and can be exported then.
    const cat = ok(await call(ctx, 'GET', '/reports')).reports
    // FB-3: the PACT footprint's share left out is worked out from the product, never typed; the bracket's two uncounted
    // inputs have no quantity recorded, so it cannot be, and the footprint is not something the company can state.
    expect([`product:${bracket}`, `pact:${bracket}`, 'site'].map((id) => { const x = cat.find((y: any) => y.id === id); return [x.ready, !!x.stateable] })).toEqual([[false, true], [false, false], [false, false]])
    expect(cat.find((x: any) => x.id === `product:${bracket}`).needs[0]).toMatch(/^2 inputs are not counted \(Tab \(steel\), Packaging tape|^2 inputs are not counted \(Packaging tape, Tab \(steel\)/)
    const refused = await call(ctx, 'GET', `/reports/product/${bracket}?format=html`)
    expect([refused.status, (refused.json as any).error]).toEqual([400, expect.stringMatching(/state the share of the footprint they leave out and why/)])
    // The company's statement (illustrative, as the bracket study's quantities are) goes into the cut-off.
    const said = 'leftOut=0.5&why=' + encodeURIComponent('no supplier figure yet; both under 1% of the mass')
    const json = ok(await call(ctx, 'GET', `/reports/product/${bracket}?${said}`))
    expect([json.impact.kg, json.inventory.length, json.interpretation.notCounted.map((n: any) => n.input).sort()]).toEqual([answer.kg, bracketModel().recipes['bracket-v1'].operations.flatMap((o) => o.inputs).length, ['Packaging tape', 'Tab (steel)']])
    expect(json.goalAndScope.cutOff).toMatch(/^2 inputs are not counted \(listed under interpretation\); .+ states they leave out 0\.5% of the footprint, no supplier figure yet; both under 1% of the mass$/)
    for (const [format, type, starts] of [['html', 'text/html', '<!doctype html>'], ['csv', 'text/csv', 'operation,input'], ['pdf', 'application/pdf', '%PDF'], ['pptx', 'application/vnd.openxmlformats', 'PK']] as const) {
      const res = await call(ctx, 'GET', `/reports/product/${bracket}?format=${format}&${said}`)
      expect([res.status, String(res.type).startsWith(type), String(res.body!.slice(0, 16)).startsWith(starts)]).toEqual([200, true, true])
    }

    // Nothing stated: the export names what is missing and makes nothing; the bracket, built in the editor, has no code in
    // any record (TR-5: asked for this export, not saved). FB-3: the share left out is the app's to work out (by mass, else
    // by cost), the company states only why; the study measured neither the tab nor the tape, so neither the share by
    // mass nor by cost is known, and the footprint waits on their quantities (worked exports: plausibility.test.ts).
    const asked = ok(await call(ctx, 'POST', `/reports/pact/${bracket}`, { stated: {} }))
    expect([asked.doc, asked.needs.map((n: any) => n.field).sort()]).toEqual([null, ['crossSectoralStandards', 'exemptedEmissionsPercent', 'exemptedWhy', 'fossilCarbonContent', 'ipccCharacterizationFactors', 'productCode']])
    expect(asked.needs.find((n: any) => n.field === 'exemptedEmissionsPercent').why).toBe('the share left out cannot be worked out: Tab (steel), Packaging tape have no quantity recorded, so neither their weight nor their cost is known; record how much goes in')
    // Everything else stated, and a share sent anyway: it is not taken, and still nothing is exported.
    const stated = { fossilCarbonContent: '0', ipccCharacterizationFactors: ['AR6'], crossSectoralStandards: ['ISO14067'], exemptedWhy: 'no supplier figure yet', productCode: 'BRK-100', exemptedEmissionsPercent: '0.5' }
    const out = ok(await call(ctx, 'POST', `/reports/pact/${bracket}`, { stated }))
    expect([out.doc, out.needs.map((n: any) => n.field)]).toEqual([null, ['exemptedEmissionsPercent']])

    // The site's unit has no mass (ITAC does not say what a unit is): refused, with the reason.
    const wv: Company = (globalThis as any).__wv
    const unit = ok(await call(wv, 'GET', '/products')).products[0].id
    const site = ok(await call(wv, 'POST', `/reports/pact/${unit}`, { stated: { fossilCarbonContent: '0', ipccCharacterizationFactors: ['AR6'], crossSectoralStandards: ['ISO14067'], productCode: 'WV0661-UNIT' } }))
    expect([site.doc, site.needs.map((n: any) => n.why)]).toEqual([null, [expect.stringMatching(/^needs product mass/)]])
    expect(ok(await call(wv, 'GET', '/reports')).reports.find((x: any) => x.id === 'site').ready).toBe(true)
    const csv = await call(wv, 'GET', '/reports/forecast?format=csv')
    expect(String(csv.body).split('\n')[0]).toBe('year,kwh,mmbtu,cost,costLow,costHigh,carbonT,withPlanCost,withPlanCarbonT')
  })
})

describe('happy path 7: the Odoo company, its records against the model by centre, item and plant, and by month', () => {
  it('six Odoo exports: Assembly 1 needs 13 x 240 = 3,120 min, logged 4,320, 1,200 min ($671.20) not explained; Drill 1 13 x 30 = 390 against 2,880, 2,490 min ($1,300.61)', async () => {
    const ctx = await company('Odoo demo company')
    const dir = path.join(CORPUS, 'erp-odoo')
    const id: Record<string, string> = {}
    for (const f of ['bills_of_materials.csv', 'operations.csv', 'work_centers.csv', 'products.csv', 'manufacturing_orders.csv', 'work_center_time_logs.csv']) id[f] = await drop(ctx, path.join(dir, f))
    expect(ok(await call(ctx, 'GET', `/files/${id['work_center_time_logs.csv']}`)).result.kind.value).toBe('work_center_time')
    ok(await call(ctx, 'POST', '/products', { from: 'odoo', boms: id['bills_of_materials.csv'], operations: id['operations.csv'], workCentres: id['work_centers.csv'], items: id['products.csv'] }))
    // Records into Books (plan 08 P2): Odoo's five confirmed and done orders are V2's jobs (the draft one is not a job yet).
    const jobs = await query(ctx, `SELECT job_number FROM jobs WHERE org_id = ? ORDER BY job_number`, [ctx.orgId])
    expect(jobs.map((j: any) => j.job_number)).toHaveLength(5)
    // A second company the store was not built on (plan 08 P1 gate): an ERP's made items, routings and work centres,
    // stored as rows and read back; the Table rolls to B2's $223.68 (Wood Panels $40.00 into a $113.56 Table Top).
    const table = ok(await call(ctx, 'GET', '/products')).products.find((p: any) => p.name === 'Table')
    expect(table && r(table.cost, 2)).toBe('223.68')
    const t = ok(await call(ctx, 'GET', '/ties'))
    const c = (name: string) => t.centres.find((x: any) => x.centre === name)
    expect([c('Assembly 1').modelMinutes, c('Assembly 1').loggedMinutes, c('Assembly 1').notExplainedMinutes, c('Assembly 1').notExplained]).toEqual(['3120', '4320', '1200', '671.20'])
    expect([c('Drill 1').modelMinutes, c('Drill 1').loggedMinutes, c('Drill 1').notExplainedMinutes, c('Drill 1').notExplained, c('Drill 1').lostMinutes]).toEqual(['390', '2880', '2490', '1300.61', '19.22'])
    // Plant: 4,320 / 60 x 33.56 + 2,880 / 60 x 31.34 = 2,416.32 + 1,504.32 = 3,920.64 logged; the model 1,745.12 + 203.71.
    expect(t.plant.find((p: any) => p.what === 'Work-centre time')).toMatchObject({ records: '3920.64', model: '1948.83', notExplained: '1971.81' })
    // Item: the Drawer's roll against Odoo's stored (demo) cost.
    expect(t.items.find((i: any) => i.item === 'Drawer')).toMatchObject({ recorded: '100.0000' })
    // S6: October has production on both centres but no time logged; Assembly 2 has no record; no energy at all.
    const g = ok(await call(ctx, 'GET', '/coverage'))
    expect(g.months).toEqual(['2026-10', '2026-11'])
    expect(g.gaps.map((x: any) => `${x.centre}|${x.month}|${x.what}`).sort()).toEqual(['Assembly 1|2026-10|time logged', 'Assembly 2|null|any record', 'Drill 1|2026-10|time logged', 'Whole site|null|energy'])
  })
})

describe('S6, made parts: a part made for two products is one row with one recipe', () => {
  it("Odoo's Wood Panel is made for the Table (in its Table Top) and the Table Kit: one row; a change to its recipe names the Table before it saves, waits on the Table's draft, and saves both", async () => {
    const ctx = await company('Odoo shared part company')
    const dir = path.join(CORPUS, 'erp-odoo')
    const id: Record<string, string> = {}
    for (const f of ['bills_of_materials.csv', 'operations.csv', 'work_centers.csv', 'products.csv']) id[f] = await drop(ctx, path.join(dir, f))
    ok(await call(ctx, 'POST', '/products', { from: 'odoo', boms: id['bills_of_materials.csv'], operations: id['operations.csv'], workCentres: id['work_centers.csv'], items: id['products.csv'] }))
    const panelRows = () => query(ctx, `SELECT s.item_key, (SELECT count(*) FROM recipes r WHERE r.org_id = s.org_id AND r.item_id = s.item_id) AS recipes,
      (SELECT string_agg(i.label || ' ' || trim_scale(i.quantity)::text, ', ' ORDER BY i.label) FROM recipes r JOIN recipe_inputs i ON i.recipe_id = r.recipe_id AND i.org_id = r.org_id WHERE r.org_id = s.org_id AND r.item_id = s.item_id) AS lines
      FROM stock_items s WHERE s.org_id = ? AND s.item_name = 'Wood Panel'`, [ctx.orgId])
    // One row and one recipe, though five products were built from the file and two of them make it.
    expect((await panelRows()).map((x: any) => [x.item_key, Number(x.recipes), x.lines])).toEqual([['wood-panel', 1, 'Ply Layer 3, Wear Layer 1']])
    const list = ok(await call(ctx, 'GET', '/products')).products
    const table = list.find((p: any) => p.name === 'Table'), kit = list.find((p: any) => p.name === 'Table Kit')
    const cost = async (pid: string) => r(ok(await call(ctx, 'GET', `/products/${pid}`)).answer.saved.cost, 2)
    expect([await cost(table.id), await cost(kit.id)]).toEqual(['223.68', '42.00'])
    // The kit: one Wood Panel ($40.00: 3 Ply Layers and 1 Wear Layer at $10.00) and 4 Bolts at $0.50. Its draft: four Ply Layers a panel. Before it saves, the kit says the Table changes too.
    const kitModel = ok(await call(ctx, 'GET', `/products/${kit.id}`)).model
    const panel: any = Object.values(kitModel.recipes).find((x: any) => x.itemId === 'wood-panel')
    const ply = [...panel.operations.flatMap((o: any) => o.inputs), ...panel.unallocated].find((i: any) => i.label === 'Ply Layer')
    ok(await call(ctx, 'POST', `/products/${kit.id}/edit`, { action: 'setQuantity', args: { inputId: ply.id, quantity: '4' } }))
    expect(ok(await call(ctx, 'GET', `/products/${kit.id}`)).alsoChanges).toEqual({ parts: ['Wood Panel'], products: ['Table'], open: null })
    // While the Table has a draft of its own, the kit's save is refused and says why.
    const tableModel = ok(await call(ctx, 'GET', `/products/${table.id}`)).model
    const screw = Object.values(tableModel.recipes).flatMap((x: any) => [...x.operations.flatMap((o: any) => o.inputs), ...x.unallocated]).find((i: any) => i.label === 'Screw')
    ok(await call(ctx, 'POST', `/products/${table.id}/edit`, { action: 'setQuantity', args: { inputId: screw.id, quantity: '11' } }))
    expect(ok(await call(ctx, 'GET', `/products/${kit.id}`)).alsoChanges.open).toBe('Table')
    const refused = await call(ctx, 'POST', `/products/${kit.id}/save`, { note: 'four ply layers a panel' })
    expect([refused.status, (refused.json as any).error]).toEqual([400, 'Table makes Wood Panel too and has an open draft: save or discard it first'])
    ok(await call(ctx, 'POST', `/products/${table.id}/discard`, {}))
    // Saved: the one recipe holds four, and both products read it: the kit $10 more (one panel), the Table $20 (two).
    ok(await call(ctx, 'POST', `/products/${kit.id}/save`, { note: 'four ply layers a panel' }))
    expect((await panelRows()).map((x: any) => [x.item_key, Number(x.recipes), x.lines])).toEqual([['wood-panel', 1, 'Ply Layer 4, Wear Layer 1']])
    expect([await cost(table.id), await cost(kit.id)]).toEqual(['243.68', '52.00'])
    const history = ok(await call(ctx, 'GET', `/products/${table.id}`)).versions
    expect(history[history.length - 1].note).toBe('Wood Panel changed in Table Kit: four ply layers a panel')
    // S9 (FB-4): the Wood Panel saved a second time the same day, now from the Table: five Ply Layers a panel. Each
    // product keeps both saves as versions of their own, each with its note; the first is not replaced. By hand: one
    // more $10.00 Ply Layer a panel, the kit $10 more (one panel), the Table $20 (two).
    const tableModel2 = ok(await call(ctx, 'GET', `/products/${table.id}`)).model
    const panel2: any = Object.values(tableModel2.recipes).find((x: any) => x.itemId === 'wood-panel')
    const ply2 = [...panel2.operations.flatMap((o: any) => o.inputs), ...panel2.unallocated].find((i: any) => i.label === 'Ply Layer')
    ok(await call(ctx, 'POST', `/products/${table.id}/edit`, { action: 'setQuantity', args: { inputId: ply2.id, quantity: '5' } }))
    ok(await call(ctx, 'POST', `/products/${table.id}/save`, { note: 'five ply layers a panel' }))
    expect([await cost(table.id), await cost(kit.id)]).toEqual(['263.68', '62.00'])
    const saves = async (pid: string) => ok(await call(ctx, 'GET', `/products/${pid}`)).versions.slice(1).map((x: any) => [x.version, x.note])
    expect(await saves(kit.id)).toEqual([[2, 'four ply layers a panel'], [3, 'Wood Panel changed in Table: five ply layers a panel']])
    expect(await saves(table.id)).toEqual([[2, 'Wood Panel changed in Table Kit: four ply layers a panel'], [3, 'five ply layers a panel']])
    const kept = await query(ctx, `SELECT s.item_name, v.version_no, v.note, v.replaced FROM product_versions v JOIN stock_items s ON s.item_id = v.item_id AND s.org_id = v.org_id
                                   WHERE v.org_id = ? AND s.item_name IN ('Table', 'Table Kit') AND v.version_no > 1 ORDER BY 1, 2`, [ctx.orgId])
    expect(kept.map((x: any) => [x.item_name, Number(x.version_no), Number(x.replaced)])).toEqual([['Table', 2, 0], ['Table', 3, 0], ['Table Kit', 2, 0], ['Table Kit', 3, 0]])
    expect((await query(ctx, `SELECT 1 FROM books_events WHERE org_id = ? AND action = 'product.version_replaced'`, [ctx.orgId])).length).toBe(0)
    // The same files built again name a Wood Panel of 3 Ply Layers: it disagrees with the company's row, so the new
    // products keep their own, one each (as a bought item that disagrees), and no product's cost moves because of the other.
    ok(await call(ctx, 'POST', '/products', { from: 'odoo', boms: id['bills_of_materials.csv'], operations: id['operations.csv'], workCentres: id['work_centers.csv'], items: id['products.csv'] }))
    const again = ok(await call(ctx, 'GET', '/products')).products.filter((p: any) => !list.some((q: any) => q.id === p.id))
    const table2 = again.find((p: any) => p.name === 'Table'), kit2 = again.find((p: any) => p.name === 'Table Kit')
    expect([await cost(table2.id), await cost(kit2.id), await cost(table.id), await cost(kit.id)]).toEqual(['223.68', '42.00', '263.68', '62.00'])
    expect((await panelRows()).map((x: any) => [x.item_key.includes('/'), Number(x.recipes), x.lines]).sort()).toEqual([[false, 1, 'Ply Layer 5, Wear Layer 1'], [true, 1, 'Ply Layer 3, Wear Layer 1'], [true, 1, 'Ply Layer 3, Wear Layer 1']])
  })
})

describe('happy path 8: the stage Z EPD, read whole and confirmed as read, puts its cold-rolled figure on the steel', () => {
  // R1: the steel it replaces is USLCI's cold-rolled coil (1.97347326), so by hand 0.80 x (1.97347326 - 1.40) = 0.458778608.
  it('Steel Dynamics EPD 644: 22 figures kept, the company buys Table 5-9 (1,400 kg a tonne); the bracket falls 0.80 x (1.97347326 - 1.40) = 0.459 kg', async () => {
    const ctx = await company('Bracket company')
    const bracket = await bracketThroughApi(ctx)
    const before = ok(await call(ctx, 'GET', `/products/${bracket}`)).answer.saved
    const epd = await drop(ctx, path.join(CORPUS, 'epd-stage-z/steel-dynamics-butler-epd-11-products.pdf'))
    const held = ok(await call(ctx, 'GET', `/files/${epd}`)).result
    expect([held.status, held.asked.map((q: any) => q.code)]).toEqual(['held', ['confirm_reading', 'which_formula']])
    expect(Object.keys(held.read.values).filter((k) => k.startsWith('gwp_a1a3_kg:')).length).toBe(22)
    expect([held.read.values['gwp_a1a3_kg:Table 5-9'], held.read.flags.map((f: any) => f.code)]).toEqual([1400, ['validity_disagrees']])
    ok(await call(ctx, 'POST', `/files/${epd}/answers`, { answers: { which_formula: 'Table 5-9' } }))
    expect(ok(await call(ctx, 'POST', `/files/${epd}/answers`, { answers: { confirm_reading: 'confirm' } })).result.status).toBe('stated')
    const set = ok(await call(ctx, 'POST', '/library/factor', { fileId: epd, figure: 'gwp_a1a3_kg:Table 5-9', itemId: 'steel' }))
    // R1: the factor says where it holds, as the EPD labels it (page 8, "3.3 Geographical coverage": Butler, Indiana, United States).
    expect([set.factor.value, set.factor.perUnit, set.factor.rule, set.factor.region]).toEqual(['1.4', 'kg', 'supplier', 'US'])
    const after = ok(await call(ctx, 'GET', `/products/${bracket}`)).answer.saved
    // The answer gives kg to 8 places, so the difference is read to 8: 0.458778608 by hand.
    expect([r(new Decimal(before.kg).minus(after.kg), 8), after.cost]).toEqual(['0.45877861', before.cost])
  })
})

describe('happy path 9 (plan 08 P2): a company with no ITAC record, its site from its bills', () => {
  it("the Green Button bill is held as V2's utility-bill draft, posted on approval to the meter the person names: $68.27 for 347 kWh", async () => {
    const ctx = await company('Bills only company')
    const id = await drop(ctx, path.join(ROOT, 'tests/fixtures/standards/green-button-usage-summary-example.xml'))
    const held = ok(await call(ctx, 'GET', `/files/${id}`)).file
    expect([held.kind, held.books]).toEqual(['utility_bill', { becomes: 'utility_bill', status: 'held', postedId: null }])
    // V2's approve wants the meter the bill is for; nothing is posted until the person says.
    expect((await call(ctx, 'POST', `/files/${id}/post`, {})).status).toBe(400)
    const posted = ok(await call(ctx, 'POST', `/files/${id}/post`, { vendor: 'Green Button example utility', meter: { service_kind: 'electricity', unit: 'kWh' } }))
    expect(posted.file.books.status).toBe('approved')
    const [bill] = await query(ctx, `SELECT b.total, (SELECT sum(quantity) FROM bill_lines l WHERE l.bill_id = b.bill_id AND l.unit = 'kWh') AS kwh FROM bills b WHERE b.org_id = ?`, [ctx.orgId])
    expect([Number(bill.total).toFixed(2), Number(bill.kwh)]).toEqual(['68.27', 347])
    // The bill is the books' document, on their Documents inbox as V2 lists it.
    const inbox = await withBooks(ctx.userId, ctx.orgId, (conn) => listOriginals(conn as any, ctx.orgId))
    expect(inbox.map((d) => [d.file_name, d.becomes, d.status])).toEqual([['green-button-usage-summary-example.xml', 'utility_bill', 'approved']])
    // Site from the bill alone (no ITAC record): energy and cost from Books, emissions from V2's run.
    const s = ok(await call(ctx, 'GET', '/site'))
    // Each charge its own row, named by its type (SITE-4): the $11.75 once shown as "fees" is $6.70 of fees and $5.05 of tax.
    expect([s.cost.energy, s.energy.electricityMWh, s.cost.byKind.map((k: any) => `${k.label} ${k.cost}`)]).toEqual(['68.27', '0.3', ['Electricity used 56.52', 'Electricity fees 6.70', 'Electricity taxes 5.05']])
    // The site has no grid region yet, so V2's run leaves its kWh uncounted, and Site says so: never a silent zero.
    expect(s.emissions.uncounted.length).toBeGreaterThan(0)
    expect(s.coverage.find((c: any) => /^Carbon of/.test(c.what))?.status).toBe('missing')
    // Plan without an ITAC record (found by Stage Z on SAP): empty until the company names a change, and the message
    // says where; then the company's own initiatives (V2's, added under Plan, Projects) are the plan.
    const none = ok(await call(ctx, 'GET', '/plan'))
    expect(none.empty).toMatch(/add a cut here in plain units/)
    await withBooks(ctx.userId, ctx.orgId, (conn) => addInitiative(conn as any, ctx.orgId, ctx.userId, { initiative_name: 'Compressed air leak survey', source: 'the plant engineer', kind: 'improvement' }))
    const plan = ok(await call(ctx, 'GET', '/plan'))
    // Fault 5 (doc 14, R0): no cost stated is not $0: it is null ("not given"), out of the budget choice and NPV.
    expect([plan.empty, plan.options.map((o: any) => [o.name, o.status, o.cost, o.savesPerYear])]).toEqual([undefined, [['Compressed air leak survey', 'candidate', null, '0.00']]])
    // Its report downloads too (the catalogue said ready; the route asked for an ITAC record until 2026-11-30).
    expect(ok(await call(ctx, 'GET', '/reports')).reports.find((x: any) => x.id === 'plan').ready).toBe(true)
    expect((await call(ctx, 'GET', '/reports/plan?format=csv')).status).toBe(200)
    // A waste manifest is V2's manifest once it has shipped. EPA's scheduled example has its tracking number but no
    // shipped date: posting it is refused with that reason, and nothing is put in the books.
    const manifest = await drop(ctx, path.join(CORPUS, 'e-manifest/Scenario-1-emanifest-update-valid-Full-Electronic-example.json'))
    const refused = await call(ctx, 'POST', `/files/${manifest}/post`, {})
    expect([refused.status, (refused.json as any).error]).toEqual([400, expect.stringMatching(/scheduled, not shipped/)])
    expect((await query(ctx, `SELECT 1 FROM waste_manifests WHERE org_id = ?`, [ctx.orgId])).length).toBe(0)
  })
})

describe('happy path 10 (plan 08 P2): a scanned supplier invoice into the books', () => {
  it('the Grainger scan, read by the intake, is held as a V2 bill on its own review row and posts once the vendor and account are named: $439.55; its line waits to be matched to an item, then names the new one', async () => {
    const ctx = await company('Scanned bills company')
    const id = await drop(ctx, path.join(CORPUS, 'bills/hingham-grainger/3H-Beals-Cove-Road---Grainger-Invoice.pdf'))
    let f = ok(await call(ctx, 'GET', `/files/${id}`))
    if (f.result.status === 'held') ok(await call(ctx, 'POST', `/files/${id}/answers`, { answers: { confirm_reading: 'confirm' } }))
    // The bill is held when the reading is stated (on the request that confirms it); the next read shows it.
    f = ok(await call(ctx, 'GET', `/files/${id}`))
    expect([f.file.kind, f.file.books]).toEqual(['invoice', { becomes: 'bill', status: 'held', postedId: null }])
    const [held] = await query(ctx, `SELECT d.becomes, d.bill_number, d.bill_date::text AS bill_date, d.stated_total, (SELECT count(*) FROM document_draft_lines l WHERE l.draft_id = d.draft_id) AS lines
                                       FROM document_drafts d WHERE d.org_id = ? AND d.reading IS NOT NULL`, [ctx.orgId])
    expect([held.becomes, held.bill_number, held.bill_date, Number(held.stated_total).toFixed(2), Number(held.lines)]).toEqual(['bill', '9485733381', '2025-04-24', '439.55', 1])
    // Nothing is posted until the person names who it is from and the account its line goes to.
    expect((await call(ctx, 'POST', `/files/${id}/post`, { vendor: 'Grainger' })).status).toBe(400)
    const posted = ok(await call(ctx, 'POST', `/files/${id}/post`, { vendor: 'Grainger', account: '5700' }))
    expect(posted.file.books.status).toBe('approved')
    const [bill] = await query(ctx, `SELECT total, bill_number, entry_id FROM bills WHERE org_id = ?`, [ctx.orgId])
    // A new company keeps its books elsewhere (ACT-1): the bill is a purchase in the numbers, with no journal entry.
    expect([Number(bill.total).toFixed(2), bill.bill_number, bill.entry_id]).toEqual(['439.55', '9485733381', null])
    // S8, LNK-6: the invoice's ITEM# column is read on its own (802Z52, Grainger's code), its text the description. The
    // one line names no item the company has (no supplier code or name in common), so it waits for the person as one
    // question, its code with it, with where it came from; no starter Library item shares a word with it.
    const line = 'DEHUMIDIFIER,50 PT,12" D,23-1/4" H,15"'
    expect([posted.file.stage, posted.file.stageSaid]).toEqual(['needs you', 'in the numbers by its spend; 1 line to match to an item: say which item it is'])
    const waiting = ok(await call(ctx, 'GET', '/names')).waiting
    expect(waiting.length).toBe(1)
    const [w] = waiting
    expect([w.name, w.kindWords, w.supplier, w.foundAt, w.lines, w.amount, w.candidates, w.code]).toEqual([line, 'text on an invoice line', 'Grainger', 'line 1', 1, '439.55', [], '802Z52'])
    // The person makes it a new item: kept as theirs, the line names it, and the file is in the numbers.
    const said = ok(await call(ctx, 'POST', `/names/${w.id}`, { newItem: { name: 'Dehumidifier, 50 pint', category: 'part' } }))
    expect([said.confirmed.bills, said.waiting]).toEqual([1, []])
    const named = await query(ctx, `SELECT s.item_name, s.item_key, i.kind, i.name, i.matched_by, i.confirmed_by FROM bill_lines bl JOIN stock_items s ON s.item_id = bl.item_id
                                      JOIN item_identities i ON i.item_id = s.item_id AND i.kind IN ('invoice_text', 'supplier_code') WHERE bl.org_id = ? ORDER BY i.kind`, [ctx.orgId])
    expect(named.map((n: any) => [n.item_name, n.item_key, n.kind, n.name, n.matched_by, Number(n.confirmed_by)])).toEqual([
      ['Dehumidifier, 50 pint', 'dehumidifier-50-pint', 'invoice_text', line, 'person', ctx.userId],
      ['Dehumidifier, 50 pint', 'dehumidifier-50-pint', 'supplier_code', '802Z52', 'person', ctx.userId],
    ])
    // Its price is the invoice's: $439.55 a piece (1 bought at $439.55), dated 2025-04-24, citing the invoice.
    const [price] = await query(ctx, `SELECT p.price::text AS price, p.per_unit, p.valid_from::text AS day, p.source FROM item_prices p JOIN stock_items s ON s.item_id = p.item_id AND s.org_id = p.org_id WHERE p.org_id = ? AND s.item_key = 'dehumidifier-50-pint'`, [ctx.orgId])
    expect([Number(price.price).toFixed(2), price.per_unit, price.day, price.source]).toEqual(['439.55', 'piece', '2025-04-24', 'Grainger invoice 9485733381, line 1: 1 piece for 439.55'])
    const after = ok(await call(ctx, 'GET', `/files/${id}`)).file
    expect([after.stage, after.stageSaid]).toEqual(['in the numbers', 'in the numbers: its lines are purchases'])
    // The new item is the Library's, as any item made there.
    expect(ok(await call(ctx, 'GET', '/library')).items.some((i: any) => i.name === 'Dehumidifier, 50 pint')).toBe(true)
  }, 300000)
})

describe('happy path 12 (plan 08 P3): a company on SAP, from its OData entities', () => {
  it("eleven SAP entity files (Odoo's demo in SAP's layout): products from BOMs and routings, the centres rated by the person, the Table at $223.68 against SAP's $290 standard price, five released orders as jobs", async () => {
    const ctx = await company('SAP layout company')
    const dir = path.join(CORPUS, 'sap-converted')
    const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort()
    expect(files).toHaveLength(11)
    const ids: string[] = []
    for (const f of files) ids.push(await drop(ctx, path.join(dir, f)))
    // Each is SAP's own document: its service names the entity, so it is stated with nothing asked.
    const linesRead: Record<string, number> = {}
    for (const [i, id] of ids.entries()) {
      const file = ok(await call(ctx, 'GET', `/files/${id}`))
      linesRead[id] = file.result.read.lines.length
      expect(file.result.read.values.sap_entity, files[i]).toBe(files[i].split('.')[1])
      expect(file.result.questions ?? [], files[i]).toEqual([])
    }
    const built = ok(await call(ctx, 'POST', '/products', { from: 'sap', files: ids })).products
    // Finished materials (made, used in no other BOM) are the products.
    expect(built.map((p: any) => p.name).sort()).toEqual(['Desk Combination', 'Drawer', 'Plastic Laminate', 'Table', 'Table Kit'])
    // The as-made drawing at its deepest real product (R6.14): made parts inside made parts, every card adding up.
    const levels = (x: ProductResult): number => 1 + Math.max(0, ...x.operations.flatMap((o) => o.inputs).filter((i) => i.made).map((i) => levels(i.made!)))
    const deep: Record<string, [number, number]> = {}
    for (const p of built) { const a = ok(await call(ctx, 'GET', `/products/${p.id}`)).answer.saved as ProductResult; deep[p.name] = [levels(a), drawingAddsUp(a, p.name)] }
    expect(Math.max(...Object.values(deep).map(([l]) => l)), JSON.stringify(deep)).toBeGreaterThanOrEqual(3)
    // Fault 22 (doc 14, R1): Odoo's demo gives every product a weight of 0.01 kg (a placeholder, carried into SAP's
    // NetWeight), 39 of SAP's 41 materials at 0 or 0.01 kg. No weight is taken from it: the mass check is not done (it
    // no longer fails on a made-up weight), the product says why, and its cost shows: materials only before any rate.
    const tableRow = built.find((p: any) => p.name === 'Table')
    expect([tableRow.cost, tableRow.kg, tableRow.check.verdict, tableRow.check.mass.status]).toEqual(['123', null, 'fails', 'not checked'])
    expect(tableRow.check.said).toMatch(/^No carbon counted: none of its 5 inputs besides labour and fees has a factor/)
    const t0 = ok(await call(ctx, 'GET', `/products/${tableRow.id}`))
    expect(r(t0.answer.saved.cost, 2)).toBe('123.00')
    expect(t0.product.notes).toEqual([expect.stringMatching(/^SAP's product master gives 39 of 41 materials a weight of 0 or 0\.01 kg: placeholders, not weights, so no weight is taken from it/)])
    expect(t0.check.findings.find((f: any) => f.check === 'mass').said).toBe('Mass check not done: no record says what one Table weighs (state a weight for it on the Library).')
    const lib = ok(await call(ctx, 'GET', '/library')).items.filter((i: any) => i.id.startsWith('wc-'))
    expect(lib.map((i: any) => [i.name, i.prices.length])).toEqual([['Assembly 1 time', 0], ['Drill 1 time', 0], ['Assembly 2 time', 0]])
    // The centres' time has no price until the person rates it: SAP prices activities in cost accounting, not these APIs.
    const rate = (itemId: string, value: string) => call(ctx, 'POST', '/library/price', { itemId, value, perUnit: 'h', source: "the company's rate card (Odoo work_centers.csv, Cost per hour)" })
    ok(await rate('wc-00000001', '33.56')); ok(await rate('wc-00000002', '31.34')); ok(await rate('wc-00000003', '33.56'))
    const table = ok(await call(ctx, 'GET', '/products')).products.find((p: any) => p.name === 'Table')
    expect([table.cost, table.check.verdict]).toEqual(['223.68', 'fails'])
    // LANG-7: the Recipe view holds what one Table is made of (no minutes added to pieces) and the BOM it comes from.
    const td = ok(await call(ctx, 'GET', `/products/${table.id}`))
    expect([r(td.answer.saved.cost, 2), td.check.mass.status]).toEqual(['223.68', 'not checked'])
    expect([td.explosion.bom, td.explosion.pieces, td.explosion.purchases, td.explosion.rows.map((x: any) => `${x.name} ${x.quantity} ${x.unit}`)]).toEqual([
      { version: 'BOM 00000008/1', validFrom: null, baseQuantity: '1', unit: 'piece', plant: 'ODOO', levels: 3 }, '26', '26', ['Ply Layer 6 piece', 'Wear Layer 2 piece', 'Table Leg 4 piece', 'Bolt 4 piece', 'Screw 10 piece'],
    ])
    // LANG-2: a line SAP placed at no operation is a question about that input, answered by choosing its operation;
    // keeping it where it is answers it too, and the draft says so in words (no ids).
    const asked = td.answer.saved.questions.filter((q: string) => q.startsWith('allocate:'))
    expect(asked).toHaveLength(4)
    const bolt = td.answer.saved.operations[0].inputs.find((i: any) => i.label === 'Bolt')
    expect(asked).toContain(`allocate:${bolt.inputId}`)
    const kept = ok(await call(ctx, 'POST', `/products/${table.id}/edit`, { action: 'moveInput', args: { inputId: bolt.inputId, operationId: bolt.operationId } }))
    expect([kept.answer.draft.questions.length, kept.product.draft]).toEqual([3, [`Bolt stays at 10 ${td.answer.saved.operations[0].name}`]])
    ok(await call(ctx, 'POST', `/products/${table.id}/discard`, {}))
    const t = ok(await call(ctx, 'GET', '/ties'))
    // CHK-1: with no placeholder weight to fail on (fault 22), nothing holds the Table's cost back: Ties sets the model's
    // $223.68 beside SAP's $290 standard price, $66.32 not explained (by hand: 290 - 223.68).
    expect(t.items.find((i: any) => i.item === 'Table')).toMatchObject({ model: '223.6800', recorded: '290.0000', notExplained: '66.3200', basis: expect.stringMatching(/^the item's stored cost/) })
    // The centres from SAP's done orders (5 + 3 + 5 Drawers), at the person's rates: the same model as the Odoo company's.
    const c = (name: string) => t.centres.find((x: any) => x.centre === name)
    expect([c('Assembly 1').modelMinutes, c('Assembly 1').model, c('Drill 1').modelMinutes, c('Drill 1').model]).toEqual(['3120', '1745.12', '390', '203.71'])
    // No confirmations were read, so the time logged is the gap, by centre and month; Assembly 2 has nothing at all.
    const g = ok(await call(ctx, 'GET', '/coverage'))
    expect(g.gaps.map((x: any) => `${x.centre}|${x.month}|${x.what}`).sort()).toEqual(['Assembly 1|2026-10|time logged', 'Assembly 1|2026-11|time logged', 'Assembly 2|null|any record', 'Drill 1|2026-10|time logged', 'Drill 1|2026-11|time logged', 'Whole site|null|energy'])
    // UI-4: orders by product and month, never a line per order.
    const lines = g.rows.flatMap((x: any) => Object.values(x.cells).flat()) as string[]
    expect(lines.filter((x) => x.startsWith('production')).every((x) => /^production: (1 order|\d[\d,]* orders) of .+ \([\d,.]+ made\)/.test(x))).toBe(true)
    expect(lines.some((x) => /WH\/MO\//.test(x))).toBe(false)
    const jobs = await query(ctx, `SELECT job_number FROM jobs WHERE org_id = ? ORDER BY job_number`, [ctx.orgId])
    expect(jobs.map((j: any) => j.job_number)).toEqual(['WH/MO/00001', 'WH/MO/00003', 'WH/MO/00004', 'WH/MO/00005', 'WH/MO/00006'])
    // Carbon (R1, D2, fault 22): SAP's materials carry no footprint, state no material, and their names name none, so
    // nothing is suggested: each of the Table's five bought items says to choose its dataset. No factor comes from a price.
    const lib1 = ok(await call(ctx, 'GET', '/library'))
    const bought = lib1.bought
    expect(bought.filter((b: any) => b.products.includes('Table')).map((b: any) => b.name).sort()).toEqual(['Bolt', 'Ply Layer', 'Screw', 'Table Leg', 'Wear Layer'])
    expect(lib1.suggestions.filter((x: any) => x.products.includes('Table')).map((x: any) => [x.name, x.dataset, x.answer]).sort()).toEqual(
      ['Bolt', 'Ply Layer', 'Screw', 'Table Leg', 'Wear Layer'].map((n) => [n, null, expect.stringMatching(/^no material is stated on its record and its name names none: choose its dataset from the catalogue/)]))
    const screw = bought.find((b: any) => b.name === 'Screw'), bolts = bought.find((b: any) => b.name === 'Bolt')
    const none = await call(ctx, 'POST', '/library/suggestion', { itemId: screw.id, use: true })
    expect([none.status, (none.json as any).error]).toEqual([400, 'Screw has no dataset suggested: choose one from the catalogue'])
    // The spend route is gone (D2): no NAICS code is taken.
    expect((await call(ctx, 'POST', '/library/spend', { itemId: screw.id, naics: '332722' })).status).toBe(404)
    // The catalogue, searched by name: each dataset says its unit, region and year. The person chooses one for the
    // screws (this exercises the route; a screw's own dataset would be wire rod, which this catalogue does not hold).
    const found = ok(await call(ctx, 'GET', '/library/catalogue?q=steel%20cold%20rolled')).datasets
    const crc = found.find((d: any) => d.name === 'Steel; cold rolled coil; at plant')
    expect([crc.unit, crc.location, crc.year, crc.carbon]).toEqual(['kg', 'Northern America', 2018, '1.97347326'])
    const set = ok(await call(ctx, 'POST', '/library/dataset', { itemId: screw.id, datasetId: crc.id }))
    expect([set.factor.value, set.factor.rule, set.factor.region, set.factor.dataset, set.factor.source.year, set.products]).toEqual(['1.97347326', 'industry', 'RNA', crc.id, 2018, [table.id]])
    // Kept as rows: the factor names its dataset, and its eight other categories are kept beside it (TRACI 2.1).
    const [kept1] = await query(ctx, `SELECT g.lci_dataset_id, (SELECT count(*) FROM factor_impacts x WHERE x.org_id = g.org_id AND x.factor_id = g.factor_id AND x.method = 'TRACI 2.1') AS n
                                        FROM ghg_factors g JOIN item_factors f ON f.factor_id = g.factor_id AND f.org_id = g.org_id JOIN stock_items s ON s.item_id = f.item_id AND s.org_id = f.org_id
                                       WHERE g.org_id = ? AND s.item_key = ? ORDER BY g.factor_id DESC LIMIT 1`, [ctx.orgId, screw.id])
    expect([kept1.lci_dataset_id, Number(kept1.n)]).toEqual([crc.id, 8])
    // Per kg, on screws bought by the piece with no weight (SAP's is a placeholder): their carbon waits, said, not guessed.
    const carbon = ok(await call(ctx, 'GET', `/products/${table.id}`)).answer.saved
    const screws = carbon.operations.flatMap((o: any) => o.inputs).find((i: any) => i.label === 'Screw')
    expect([screws.factor?.value, screws.kg, r(carbon.cost, 2)]).toEqual(['1.97347326', null, '223.68'])
    expect(screws.notCounted.join(' ')).toMatch(/weigh/)
    // A transport dataset is per a distance a part is carried (t*km). Since R5a it is taken by an item that carries a part
    // as a leg (r5a-abc.test.ts); on bolts the Table buys and uses by the piece it is refused, naming the Table.
    const truck = await call(ctx, 'POST', '/library/dataset', { itemId: bolts.id, datasetId: '1060609d-5399-31d3-ae65-76bc3141d232' })
    expect([truck.status, (truck.json as any).error]).toEqual([400, expect.stringMatching(/is per t\*km, a distance a part is carried: Bolt is bought and used as itself in .*Table/)])
    // The SAP files are Records' readings, not the books' documents: the books' Documents inbox does not list them.
    expect((await withBooks(ctx.userId, ctx.orgId, (conn) => listOriginals(conn as any, ctx.orgId))).map((d) => d.file_name)).toEqual([])
    // A request loads a file's lines only when it reads them (linesFor, lib/workspace/sql.ts): the listing counts them
    // without loading them, and none of the writes above (products built, rates, a dataset chosen) lost any.
    const stored = await query(ctx, `SELECT document_id, jsonb_array_length(reading #> '{result,read,lines}') AS n FROM document_drafts WHERE org_id = ? AND reading IS NOT NULL`, [ctx.orgId])
    const listed = ok(await call(ctx, 'GET', '/files')).files
    for (const id of ids) {
      expect(Number(stored.find((x: any) => `d${x.document_id}` === id).n), id).toBe(linesRead[id])
      expect(listed.find((f: any) => f.id === id).lines, id).toBe(linesRead[id])
    }
    expect(Object.values(linesRead).every((n) => n > 0)).toBe(true)
  })

  it('the same eleven entities by the OData pull (a stand-in SAP server paging them 7 at a time): the same five products, each file stated', async () => {
    const ctx = await company('SAP pull company')
    const dir = path.join(CORPUS, 'sap-converted')
    const docs = new Map(readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => [f.split('.')[1], JSON.parse(readFileSync(path.join(dir, f), 'utf8'))]))
    // The stand-in answers each entity's path with that entity's records, a page at a time ($top/$skip), as SAP's gateway does.
    // The converted company has no costing records (Odoo keeps no costing lot size): that entity answers an empty list.
    docs.set('A_ProductPlantCosting', { d: { results: [] } })
    const sapServer = (async (u: string) => {
      const url = new URL(u), entity = url.pathname.split('/').at(-1)!, d = docs.get(entity)
      const skip = Number(url.searchParams.get('$skip') ?? 0), top = Number(url.searchParams.get('$top'))
      const body = !d ? { error: { message: { value: `no ${entity}` } } } : d.d ? { d: { results: d.d.results.slice(skip, skip + top) } } : { ...d, value: d.value.slice(skip, skip + top) }
      return { ok: !!d, status: d ? 200 : 404, text: async () => JSON.stringify(body) }
    }) as unknown as typeof fetch
    const pulled = await pullSap({ baseUrl: 'https://sap.example.test', auth: { kind: 'basic', user: 'COMM', password: 'x' }, paths: { WorkCenterHeader: '/sap/opu/odata4/WorkCenterHeader' } }, { pageSize: 7, fetch: sapServer })
    expect(pulled).toHaveLength(12)
    for (const p of pulled) expect(p.records, p.entity).toBe((docs.get(p.entity).d?.results ?? docs.get(p.entity).value).length)
    expect(pulled.find((p) => p.entity === 'A_Product')!.pages).toBe(Math.floor(42 / 7) + 1)
    // Filed as the route files them: each entity a file, in one go.
    const refused = (res: ApiResponse): never => { throw new Error(JSON.stringify(res.json)) }
    const first = await filePulled((q) => request(ctx, q), pulled, refused)
    expect(first.map((f) => f.state)).toEqual(Array(12).fill('new'))
    const ids = first.map((f) => (f.file as any).id as string)
    const built = ok(await call(ctx, 'POST', '/products', { from: 'sap', files: ids })).products
    expect(built.map((p: any) => p.name).sort()).toEqual(['Desk Combination', 'Drawer', 'Plastic Laminate', 'Table', 'Table Kit'])
    // Fault 22: Odoo's 0.01 kg placeholder weights are not taken (see the file-drop test above): the cost is listed, the
    // carbon waits for a dataset and a weight.
    const tableRow = built.find((p: any) => p.name === 'Table')
    expect([tableRow.cost, tableRow.check.verdict, tableRow.check.mass.status]).toEqual(['123', 'fails', 'not checked'])
    expect(r(ok(await call(ctx, 'GET', `/products/${tableRow.id}`)).answer.saved.cost, 2)).toBe('123.00')
    // ID-6: the same pull again takes nothing twice and refuses nothing; it says every entity is unchanged.
    const again = await filePulled((q) => request(ctx, q), await pullSap({ baseUrl: 'https://sap.example.test', auth: { kind: 'basic', user: 'COMM', password: 'x' }, paths: { WorkCenterHeader: '/sap/opu/odata4/WorkCenterHeader' } }, { pageSize: 7, fetch: sapServer }), refused)
    expect([again.map((f) => f.state), again.map((f) => (f.file as any).id)]).toEqual([Array(12).fill('unchanged'), ids])
    expect(pulledSaid(again)).toMatch(/^12 SAP entities pulled, .* records; 12 unchanged since the last pull, not read again: /)
    // One entity SAP now sends differently (its last order no longer planned in range): only it comes in, as a new file.
    const orders = docs.get('A_ProductionOrder_2')
    docs.set('A_ProductionOrder_2', { d: { results: orders.d.results.slice(0, -1) } })
    const changed = await filePulled((q) => request(ctx, q), await pullSap({ baseUrl: 'https://sap.example.test', auth: { kind: 'basic', user: 'COMM', password: 'x' }, paths: { WorkCenterHeader: '/sap/opu/odata4/WorkCenterHeader' } }, { pageSize: 7, fetch: sapServer }), refused)
    expect(changed.filter((f) => f.state === 'new').map((f) => f.entity)).toEqual(['A_ProductionOrder_2'])
    expect(ok(await call(ctx, 'GET', '/files')).files.length).toBe(13)
  })
})

describe('happy path 13 (plan 08 P5): a supplier footprint in PACT, onto the item the company buys', () => {
  it("PACT's published example (bioethanol, 0.384 kg CO2e per kg excluding biogenic uptake) is stated as read, goes on the company's bioethanol, and 2 kg of it in a product is 0.768 kg CO2e", async () => {
    const ctx = await company('PACT supplier company')
    const item = ok(await call(ctx, 'POST', '/library/items', { name: 'Bioethanol 98%, sugar beet feedstock', category: 'material' })).item
    const id = await drop(ctx, path.join(ROOT, 'lib/workspace/pact/example-1.json'), 'supplier-footprint.json')
    const f = ok(await call(ctx, 'GET', `/files/${id}`))
    expect([f.result.kind.value, f.result.read.questions, f.result.read.values.gwp_excl_biogenic, f.result.read.values.declared_unit]).toEqual(['supplier_pcf', [], 0.384, '1 kg'])
    expect([f.result.read.values.gwp_incl_biogenic, f.result.read.values.gwp_fossil, f.result.read.values.gwp_luluc]).toEqual([-1.23, 0.35, 0])
    const put = ok(await call(ctx, 'POST', '/library/factor', { fileId: id, figure: 'gwp_excl_biogenic', itemId: item.id }))
    // R1: where it holds, from the footprint's own geographyCountrySubdivision.
    expect([put.factor.value, put.factor.perUnit, put.factor.rule, put.factor.region]).toEqual(['0.384', 'kg', 'supplier', 'US-TX'])
    expect(put.factor.source.label).toContain('PACT 12345678-9abc-def0-1234-567812345678')
    const pid = ok(await call(ctx, 'POST', '/products', { from: 'blank', name: 'Fuel blend' })).products[0].id
    const op = ok(await call(ctx, 'POST', `/products/${pid}/edit`, { action: 'addOperation', args: { name: 'Blending', seq: 10 } }))
    const opId = op.model.recipes[op.recipeId].operations[0].id
    ok(await call(ctx, 'POST', `/products/${pid}/edit`, { action: 'addFromLibrary', args: { itemId: item.id, operationId: opId, quantity: '2', unit: 'kg', label: 'Bioethanol' } }))
    const saved = ok(await call(ctx, 'POST', `/products/${pid}/save`, { note: 'two kilograms of the supplier\'s bioethanol' }))
    expect(r(saved.answer.saved.kg, 3)).toBe('0.768')
  })

  it('forced red: a footprint its supplier marks Deprecated is held and asked about; its figure goes on nothing until the person answers', async () => {
    const ctx = await company('PACT deprecated company')
    const item = ok(await call(ctx, 'POST', '/library/items', { name: 'Bioethanol 98%, sugar beet feedstock', category: 'material' })).item
    const doc = JSON.parse(readFileSync(path.join(ROOT, 'lib/workspace/pact/example-1.json'), 'utf8'))
    const res = await request(ctx, { method: 'POST', path: ['files'], file: { buf: Buffer.from(JSON.stringify({ ...doc, status: 'Deprecated' })), name: 'old-footprint.json' } })
    const id = (res.json as any).file.id
    const f = ok(await call(ctx, 'GET', `/files/${id}`))
    expect(f.result.read.questions.map((q: any) => q.code)).toEqual(['pact_status'])
    const put = await call(ctx, 'POST', '/library/factor', { fileId: id, figure: 'gwp_excl_biogenic', itemId: item.id })
    expect([put.status, (put.json as any).error]).toEqual([400, 'old-footprint.json is waiting for its confirmation; nothing from it is used until then'])
    // The person answers (use it anyway): the file is stated, and the figure goes on.
    expect(ok(await call(ctx, 'POST', `/files/${id}/answers`, { answers: { pact_status: 'yes' } })).result.status).toBe('stated')
    expect(ok(await call(ctx, 'POST', '/library/factor', { fileId: id, figure: 'gwp_excl_biogenic', itemId: item.id })).factor.value).toBe('0.384')
  })
})

describe('happy path 14 (Excel fixes): a plant that keeps its records in Excel', () => {
  // The Odoo demo company's six real exports saved as the tabs of one workbook (corpus/erp-odoo, made by
  // scripts/corpus/odoo-tabs.mjs: numbers as numbers, dates as Excel dates): the same records as happy path 7.
  const TABS = ['bills_of_materials', 'operations', 'work_centers', 'products', 'manufacturing_orders', 'work_center_time_logs']

  it("one workbook of six tabs: each tab its own record, read as happy path 7's files are; the same Table, ties, jobs and months", async () => {
    const ctx = await company('Excel plant')
    const name = 'odoo-demo-exports-as-tabs.xlsx'
    const bytes = readFileSync(path.join(CORPUS, 'erp-odoo', name))
    const book = ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: bytes, name } })).file
    expect([book.kind, book.state]).toEqual(['workbook', 'stated'])
    const files = ok(await call(ctx, 'GET', '/files')).files
    const tab = (t: string) => files.find((f: any) => f.name === `${name} › ${t}.csv`)
    // The BOMs ask what the Odoo export itself asks (the Drawer's two BOMs: which is in force? lines that name no
    // operation: consumed at the first one?): the tab reads exactly as the CSV does (8 BOMs, 17 lines).
    expect(TABS.map((t) => [t, tab(t)?.kind, tab(t)?.state])).toEqual([
      ['bills_of_materials', 'bom', 'needs you'], ['operations', 'routing', 'stated'], ['work_centers', 'work_centers', 'stated'],
      ['products', 'item_master', 'stated'], ['manufacturing_orders', 'production_orders', 'stated'], ['work_center_time_logs', 'work_center_time', 'stated'],
    ])
    expect(tab('bills_of_materials').asked.map((q: any) => q.code)).toEqual(['bom_version', 'allocate'])
    expect([tab('bills_of_materials').lines, tab('operations').lines, tab('manufacturing_orders').lines]).toEqual([17, 5, 6])
    // A line keeps the row a person sees in the workbook's tab.
    const orders = ok(await call(ctx, 'GET', `/files/${tab('manufacturing_orders').id}`)).result.read.lines
    expect(orders[0].ref).toBe(`${name} › manufacturing_orders.csv row 2`)
    // Dates as dates (Excel keeps 28 Oct 2026 09:19:18 as 46323.39 with a date format).
    expect(orders.find((l: any) => l.fields.reference === 'WH/MO/00005').fields.start).toBe('2026-10-28 09:19:18')
    ok(await call(ctx, 'POST', '/products', { from: 'odoo', boms: tab('bills_of_materials').id, operations: tab('operations').id, workCentres: tab('work_centers').id, items: tab('products').id }))
    const table = ok(await call(ctx, 'GET', '/products')).products.find((p: any) => p.name === 'Table')
    expect(table && r(table.cost, 2)).toBe('223.68')
    // ID-4: each product carries the company's own code, read from the item master's Internal Reference, and stores it as
    // the item's sku; an item the records give no code for keeps none (never the model's slug).
    expect(ok(await call(ctx, 'GET', '/products')).products.map((p: any) => [p.name, p.code]).sort()).toEqual([['Desk Combination', 'FURN_7800'], ['Drawer', 'FURN_8855'], ['Plastic Laminate', 'FURN_8621'], ['Table Kit', 'FURN_78236'], ['Table', 'FURN_9666']])
    const skus = Object.fromEntries((await query(ctx, `SELECT item_name, sku FROM stock_items WHERE org_id = ? AND item_key IS NOT NULL AND item_name IN ('Table', 'Assembly 1 time')`, [ctx.orgId])).map((x: any) => [x.item_name, x.sku]))
    expect(skus).toEqual({ Table: 'FURN_9666', 'Assembly 1 time': null })
    expect((await query(ctx, `SELECT job_number FROM jobs WHERE org_id = ?`, [ctx.orgId])).length).toBe(5)
    const t = ok(await call(ctx, 'GET', '/ties'))
    const c = (n: string) => t.centres.find((x: any) => x.centre === n)
    expect([c('Assembly 1').modelMinutes, c('Assembly 1').loggedMinutes, c('Assembly 1').notExplained, c('Drill 1').notExplained]).toEqual(['3120', '4320', '671.20', '1300.61'])
    const g = ok(await call(ctx, 'GET', '/coverage'))
    expect(g.months).toEqual(['2026-10', '2026-11'])
    // The same workbook again is refused: nothing is counted twice.
    expect((await request(ctx, { method: 'POST', path: ['files'], file: { buf: bytes, name } })).status).toBe(400)
  })

  it('a BOM kept by hand repeats its product on every row: still one BOM a product, read as Odoo writes it', async () => {
    // Odoo writes the product on a BOM's first row; a sheet kept by hand fills it down. The same lines, the same BOMs.
    const { intake, answer } = await import('@/lib/intake')
    const csv = readFileSync(path.join(CORPUS, 'erp-odoo', 'bills_of_materials.csv'), 'utf8').trim().split('\n')
    let product = '', reference = ''
    const filled = [csv[0], ...csv.slice(1).map((l) => {
      const cells = l.split(',')
      if (cells[0]) { product = cells[0]; reference = cells[1] } else { cells[0] = product; cells[1] = reference }
      return cells.join(',')
    })].join('\n')
    const mem = new Map<string, string>()
    const ctx = { company: 'c', kept: new Set<string>(), memory: { get: (a: string, b: string, q: string) => mem.get(`${a}|${b}|${q}`), set: (a: string, b: string, q: string, v: string) => void mem.set(`${a}|${b}|${q}`, v) } }
    const odoo = await intake(readFileSync(path.join(CORPUS, 'erp-odoo', 'bills_of_materials.csv')), 'boms.csv', ctx)
    const byHand = await intake(Buffer.from(filled), 'boms-filled.csv', { ...ctx, kept: new Set() })
    const q = byHand.asked.find((x) => x.code === 'confirm_columns')
    if (q) answer(ctx, byHand, { confirm_columns: q.proposed })
    const read = q ? await intake(Buffer.from(filled), 'boms-filled.csv', { ...ctx, kept: new Set() }) : byHand
    expect(read.read.values.boms).toBe(odoo.read.values.boms)
    expect(read.read.lines.map((l) => [l.fields.product, l.fields.component, l.fields.quantity])).toEqual(odoo.read.lines.map((l) => [l.fields.product, l.fields.component, l.fields.quantity]))
  })

  it("a log of bills (NYCHA's 12 electricity bills, 2024): confirmed once, posted as twelve V2 utility bills; the site's year is 2024 and its scope 2 at NYCW", async () => {
    const ctx = await company('Bill log company')
    const id = await drop(ctx, path.join(CORPUS, 'bills', 'nycha-electric-bills-holmes-towers-2024.csv'))
    const f = ok(await call(ctx, 'GET', `/files/${id}`))
    expect([f.result.kind.value, f.result.status]).toEqual(['utility_bill', 'held'])
    const q = f.result.asked.find((x: any) => x.code === 'confirm_columns')
    ok(await call(ctx, 'POST', `/files/${id}/answers`, { answers: { confirm_columns: q.proposed } }))
    // The log is not held as one bill: nothing is in the books until the person names its meter.
    expect((await query(ctx, `SELECT 1 FROM document_drafts WHERE org_id = ? AND becomes <> 'reading'`, [ctx.orgId])).length).toBe(0)
    expect((await call(ctx, 'POST', `/files/${id}/post`, {})).status).toBe(400)
    const posted = ok(await call(ctx, 'POST', `/files/${id}/post`, { meter: { service_kind: 'electricity', unit: 'kWh' } }))
    expect([posted.posted.posted, posted.posted.refused, posted.file.books.status]).toEqual([12, [], 'approved'])
    const [b] = await query(ctx, `SELECT count(*)::int AS n, sum(total)::text AS total FROM bills WHERE org_id = ?`, [ctx.orgId])
    const [k] = await query(ctx, `SELECT sum(l.quantity)::float AS kwh FROM bill_lines l WHERE l.org_id = ? AND l.unit = 'kWh'`, [ctx.orgId])
    expect([b.n, Number(b.total).toFixed(2), k.kwh]).toEqual([12, '272765.48', 1669416])
    expect((await call(ctx, 'POST', `/files/${id}/post`, { meter: { service_kind: 'electricity', unit: 'kWh' } })).status).toBe(400)
    // PER-2, the Stage 3 gate's answer set (10-requirements-checklist.md, worked by hand from the CSV before the screens
    // were read): the site's year is 2024, counted by service period, a bill's days being end minus start. The eleven
    // bills inside it whole (1,532,613 kWh, $251,542.42) and 12 of the last bill's 34 days (20 to 31 Dec: 48,283.412
    // kWh and $7,490.49 of its $21,223.06), rounded only at the end: 1,580,896.412 kWh and $259,032.91.
    let s = ok(await call(ctx, 'GET', '/site'))
    expect([s.plant.fiscalYear.value, s.cost.energy]).toEqual([2024, '259032.91'])
    expect(Number(s.cost.byKind.find((k: any) => k.code === 'electricity:energy').usage).toFixed(3)).toBe('1580896.412')
    // Company A keeps its books elsewhere (a new company's default): the bills are in the numbers with no journal entry.
    expect((await query(ctx, `SELECT count(*)::int AS n FROM journal_entries WHERE org_id = ?`, [ctx.orgId]))[0].n).toBe(0)
    // SITE-3: demand as each month's peak and the year's highest, by hand from consumption_kw. Each bill's peak is read
    // whole in the month most of its days fall in: Feb to Dec 2024 (the last bill's is January 2025), the highest
    // 384.16 kW on the 20 Jun to 22 Jul bill (21 of its 32 days in July); never their 2,954.72 sum.
    expect([s.demand.unit, s.demand.months.length, s.demand.peakKw, s.demand.peakMonth]).toEqual(['kW', 11, '384.16', '2024-07'])
    expect(s.cost.byKind.find((k: any) => k.code === 'electricity:demand').usage).toBeNull()
    // SITE-4: each charge named by its own type and traced to the log's own column.
    expect(s.cost.byKind.map((k: any) => k.label)).toEqual(['Electricity demand', 'Electricity used', 'Electricity other charges'])
    expect(s.cost.byKind.find((k: any) => k.code === 'electricity:other').cell).toMatch(/column "other_charges"/)
    // SITE-6: what we have and what is missing, from the records: no bill is dated January; no purchases, labour or waste.
    const cov = Object.fromEntries(s.coverage.map((c: any) => [c.what, c]))
    // CHK-1: by service period, not bill date: the bills share boundary days and run 23 Jan 2024 to 23 Jan 2025, so 344
    // of 2024's 366 days, none for 1 to 22 Jan (the same count the check service gives Readiness and the ledger checks).
    const days = cov['Electricity bills, day by day']
    expect([days.status, days.from]).toEqual(['partial', 'service periods cover 344 of 366 days of 2024'])
    expect(days.blocks).toMatch(/^none for 1 to 22 Jan: /)
    expect([cov['Materials and purchases'].status, cov.Labour.status, cov.Waste.status]).toEqual(['missing', 'missing', 'missing'])
    // TR-2: never a silent zero. No fuel bills: scope 1 not counted; no grid region yet: scope 2 not counted; scope 3 says why.
    expect([s.emissions.status.scope1.counted, s.emissions.status.scope2Location.counted, s.emissions.status.scope3.counted]).toEqual([false, false, false])
    expect(s.emissions.status.scope1.note).toMatch(/no fuel bills for 2024/)
    expect(s.emissions.scope3).toBe('not counted: no purchase, waste or travel records for 2024')
    // SITE-5: one verdict on the grid region for Site, Readiness and Reports. None: not counted, and the site report waits.
    const verdicts = async (ctx: Company) => {
      const site = ok(await call(ctx, 'GET', '/site'))
      const report = ok(await call(ctx, 'GET', '/reports')).reports.find((x: any) => x.id === 'site')
      const field = await withBooks(ctx.userId, ctx.orgId, async (conn) => (await readiness(conn as any, ctx.orgId, { from: '2024-01-01', to: '2024-12-31' })).fields.find((f: any) => f.field === 'facility.region_code'))
      return { site, report, field }
    }
    let v = await verdicts(ctx)
    expect([v.site.grid.status, v.report.ready, v.report.needs.join(' ')]).toEqual(['none', false, expect.stringMatching(/No grid subregion is set/)])
    // NYCW (New York City): eGRID2023's NYCW rate as EPA's Hub 2025 Table 6 gives it (974.656 lb CO2, 0.025 CH4, 0.003
    // N2O per MWh; AR6 27.0 and 273), which the app keeps as 974.7 lb CO2: 976.194 lb CO2e a MWh, 0.442794 kg a kWh. The
    // answer set: 2024's 1,580,896.412 kWh at that rate is 700.012 t. (The old 678.6 t was the 11 bills dated in 2024,
    // 1,532,613 kWh, at the same rate: the factor chain is unchanged, only the counting by service period.)
    ok(await call(ctx, 'POST', '/site/facility', { region_code: 'NYCW' }))
    s = ok(await call(ctx, 'GET', '/site'))
    expect((Number(s.emissions.scope2LocationKg) / 1000).toFixed(3)).toBe('700.012')
    // The subregion: counted, no warning anywhere, usable in Readiness.
    v = await verdicts(ctx)
    // CHK-1: the site report is ready; its one warning is the days no bill covers (1 to 22 Jan), as Site gives it.
    expect([v.site.grid.warning, v.report.ready, v.report.warnings, v.field?.verdict]).toEqual([null, true, ["The electricity bills' service periods cover 344 of 366 days of 2024: none for 1 to 22 Jan."], 'usable'])
    // The US average (a second company with the same log): counted, with the same warning on Site and Reports, and
    // partial in Readiness.
    const us = await company('US average company')
    const log = await drop(us, path.join(CORPUS, 'bills', 'nycha-electric-bills-holmes-towers-2024.csv'))
    const qq = ok(await call(us, 'GET', `/files/${log}`)).result.asked.find((x: any) => x.code === 'confirm_columns')
    ok(await call(us, 'POST', `/files/${log}/answers`, { answers: { confirm_columns: qq.proposed } }))
    ok(await call(us, 'POST', `/files/${log}/post`, { meter: { service_kind: 'electricity', unit: 'kWh' } }))
    ok(await call(us, 'POST', '/site/facility', { region_code: 'US' }))
    v = await verdicts(us)
    expect([v.site.grid.status, v.site.emissions.status.scope2Location.counted, v.report.ready, v.field?.verdict]).toEqual(['national', true, true, 'partial'])
    expect([v.site.grid.warning, v.report.warnings[0], v.site.emissions.status.scope2Location.note].every((w: string) => /US national average/.test(w))).toBe(true)
    // FB-1: the region changed after its lines were posted re-posts them. The US company at NYCW is the first company's
    // 700.0 t; each line's month has one live posting, the US one kept and marked reversed by the run; History has it.
    const atUs = Number(v.site.emissions.scope2LocationKg)
    const postings = async () => (await query(us, `SELECT count(*) FILTER (WHERE reversed_by_run_id IS NULL)::int AS live, count(*) FILTER (WHERE reversed_by_run_id IS NOT NULL)::int AS reversed FROM emission_postings WHERE org_id = ?`, [us.orgId]))[0]
    const first = await postings()
    const [{ last }] = await query(us, `SELECT max(run_id)::int AS last FROM emission_runs WHERE org_id = ?`, [us.orgId])
    ok(await call(us, 'POST', '/site/facility', { region_code: 'NYCW' }))
    const nyc = ok(await call(us, 'GET', '/site'))
    expect([Number(nyc.emissions.scope2LocationKg) / 1000, nyc.emissions.scope2LocationKg]).toEqual([expect.closeTo(700.0, 1), s.emissions.scope2LocationKg])
    expect(atUs).not.toBe(Number(nyc.emissions.scope2LocationKg))
    const after = await postings()
    expect([after.live, after.reversed]).toEqual([first.live, first.reversed + first.live])
    // The switch ran each year the site has bills in (2024, and the log's last bill in January 2025); each run's result
    // says how many line-months it re-posted, all of them in all. ACT-1: the company keeps its books elsewhere (a new
    // company's default), so no run makes a journal entry.
    const runs = await query(us, `SELECT r.period_from::text AS y, jsonb_array_length(r.result::jsonb->'reposted')::int AS n, r.entry_id FROM emission_runs r WHERE r.org_id = ? AND r.run_id > ? ORDER BY r.run_id`, [us.orgId, last])
    expect([runs.map((r: any) => r.y), runs.reduce((t: number, r: any) => t + r.n, 0), runs.map((r: any) => r.entry_id)]).toEqual([['2024-01-01', '2025-01-01'], first.live, [null, null]])
    expect((await query(us, `SELECT count(*)::int AS n FROM journal_entries WHERE org_id = ?`, [us.orgId]))[0].n).toBe(0)
    // A site's change names the site (subject); the company's own settings changes name none.
    const events = await query(us, `SELECT details FROM books_events WHERE org_id = ? AND action = 'settings.changed' AND subject_id IS NOT NULL ORDER BY event_id`, [us.orgId])
    expect(events.map((e: any) => Object.values(e.details.changed))).toEqual([[[null, 'US']], [['US', 'NYCW']]])
    expect(Object.keys(events[1].details.changed)[0]).toMatch(/^grid region of /)
    // The same region again changes nothing: no event, nothing re-posted.
    ok(await call(us, 'POST', '/site/facility', { region_code: 'NYCW' }))
    expect([await postings(), (await query(us, `SELECT count(*)::int AS n FROM books_events WHERE org_id = ? AND action = 'settings.changed' AND subject_id IS NOT NULL`, [us.orgId]))[0].n]).toEqual([after, 2])
  })
})

// Stage 2c (PER-1): one reporting period, a calendar year, chosen in one place (the shell's bar, POST /period) and used by
// every screen. Before: Site took the year the bills cover (2024) and Carbon the year of the newest posting (2025).
describe('stage 2c (PER-1): one reporting year, chosen in one place', () => {
  it("NYCHA's log: Site and Carbon show 2024 until 2025 is picked, then both 2025; a year the records do not cover is refused; the pick is in History", async () => {
    const ctx = await company('Reporting year company')
    const id = await drop(ctx, path.join(CORPUS, 'bills', 'nycha-electric-bills-holmes-towers-2024.csv'))
    const qq = ok(await call(ctx, 'GET', `/files/${id}`)).result.asked.find((x: any) => x.code === 'confirm_columns')
    ok(await call(ctx, 'POST', `/files/${id}/answers`, { answers: { confirm_columns: qq.proposed } }))
    ok(await call(ctx, 'POST', `/files/${id}/post`, { meter: { service_kind: 'electricity', unit: 'kWh' } }))
    ok(await call(ctx, 'POST', '/site/facility', { region_code: 'NYCW' }))
    // Carbon, inside the shell, reads the shell's year: the facility inventory for that calendar year.
    const carbon = async (y: number) => withBooks(ctx.userId, ctx.orgId, async (conn) => facilityInventory(conn as any, ctx.orgId, { from: `${y}-01-01`, to: `${y}-12-31` }))
    const both = async () => {
      const shell = ok(await call(ctx, 'GET', ''))
      const site = ok(await call(ctx, 'GET', '/site'))
      const inv: any = await carbon(shell.period.year)
      return { period: shell.period, siteYear: site.plant.fiscalYear.value, site: site.emissions.scope2LocationKg, carbon: String(inv.scope_2_location_based.kg_co2e) }
    }
    let v = await both()
    expect(v.period).toEqual({ chosen: null, year: 2024, years: [2025, 2024] })
    // Site shows kg to one place (700,011.7), the inventory to three (700,011.681): the same figure.
    expect(v.siteYear).toBe(2024)
    expect(Number(v.site)).toBeCloseTo(Number(v.carbon), 1)
    expect((Number(v.site) / 1000).toFixed(3)).toBe('700.012')
    expect((await call(ctx, 'POST', '/period', { year: 2023 })).status).toBe(400)
    ok(await call(ctx, 'POST', '/period', { year: 2025 }))
    v = await both()
    expect([v.period.chosen, v.period.year, v.siteYear]).toEqual([2025, 2025, 2025])
    expect(Number(v.site)).toBeCloseTo(Number(v.carbon), 1)
    // 2025 is 22 of the last bill's 34 days (1 to 22 Jan): 136,803 x 22/34 = 88,519.588235 kWh, at the app's NYCW rate
    // (0.442794 kg a kWh) 39,196.0 kg by hand.
    expect(Number(v.site) / 1000).toBeCloseTo(39.2, 1)
    // History has the pick, as it has any setting changed.
    const picks = await query(ctx, `SELECT details FROM books_events WHERE org_id = ? AND action = 'settings.changed' AND subject_id IS NULL AND details->'changed'->'reporting_year' IS NOT NULL ORDER BY event_id`, [ctx.orgId])
    expect(picks.map((e: any) => e.details.changed.reporting_year)).toEqual([[null, 2025]])
    // Back to the year the bills cover.
    ok(await call(ctx, 'POST', '/period', { year: null }))
    expect((await both()).period).toEqual({ chosen: null, year: 2024, years: [2025, 2024] })
  })
})

// The Stage 2 check (option 2, Shreya 2026-12-02): Evonik's two PERFECOAT guide formulations, transcribed from the
// webinar's slides (tests/fixtures/paint-formulas/SOURCE.md), built from the BOM sheet.
describe('stage 2 check: two real paint formulations', () => {
  it("Evonik's matt and trim paints: built per kg, the 'adjust' thickener named; priced at USGS unit values, the counted share costs $0.4772 and $0.6485 a kg, as worked by hand", async () => {
    const ctx = await company('Paint formulations company')
    const id = await drop(ctx, path.join(ROOT, 'tests', 'fixtures', 'paint-formulas', 'evonik-perfecoat-2024-guide-formulas.csv'))
    const f = ok(await call(ctx, 'GET', `/files/${id}`))
    // Read as Odoo's BOM export with nothing to ask; the matt paint's TEGO Viscoplus 3030 ("adjust") is named, not dropped.
    expect([f.result.kind.value, f.result.status, f.result.asked]).toEqual(['bom', 'stated', []])
    expect(f.result.read.flags.map((x: any) => x.text)).toEqual(['no quantity stated, so not counted: evonik-perfecoat-2024-guide-formulas.csv row 17: TEGO Viscoplus 3030 ("adjust")'])
    const built = ok(await call(ctx, 'POST', '/products', { from: 'odoo', boms: id })).products
    const matt = built.find((p: any) => p.name.startsWith('Interior matt')), trim = built.find((p: any) => p.name.startsWith('Semi-gloss trim'))
    // S6, S7: 30 lines name 24 items. The matt says "ACTICIDE MV" (row 16), the trim "Acticide MV" (row 30): one item by
    // the name rule, both spellings kept, each with its row.
    expect((await query(ctx, `SELECT count(DISTINCT item_id)::int AS n FROM item_identities WHERE org_id = ? AND kind = 'formula_name'`, [ctx.orgId]))[0].n).toBe(24)
    const acticide = await query(ctx, `SELECT i.name, i.found_at, i.matched_by, i.rule FROM item_identities i JOIN stock_items s ON s.item_id = i.item_id
                                        WHERE i.org_id = ? AND s.item_key = 'acticide-mv' AND i.kind = 'formula_name' ORDER BY i.identity_id`, [ctx.orgId])
    expect(acticide.map((n: any) => [n.name, n.found_at, n.matched_by, n.rule])).toEqual([
      ['ACTICIDE MV', 'evonik-perfecoat-2024-guide-formulas.csv row 16', 'own', null],
      ['Acticide MV', 'evonik-perfecoat-2024-guide-formulas.csv row 30', 'rule', 'name'],
    ])
    // Both batches are 1.0 kg, so each is made per kg, and 1 kg weighs 1 kg.
    expect([matt.unit, matt.massKg, trim.unit, trim.massKg]).toEqual(['kg', '1', 'kg', '1'])
    // G3-1: every line is in grams, so the 24 ingredients are kept in kg, and so are the two paints, each made per kg:
    // none in pieces.
    const kept = await query(ctx, `SELECT s.stock_unit, count(*)::int AS n FROM stock_items s
                                    WHERE s.org_id = ? AND (s.item_id IN (SELECT item_id FROM item_identities WHERE org_id = ? AND kind = 'formula_name')
                                                            OR s.item_name COLLATE "C" LIKE '%(Evonik guide formulation)')
                                    GROUP BY 1`, [ctx.orgId, ctx.orgId])
    expect(kept.map((r: any) => [r.stock_unit, r.n])).toEqual([['kg', 26]])
    // The trim's parts sum to 1,000.0 g: it passes. The matt's listed parts also sum to 1,000.0 g, but the thickener has
    // no quantity, so its check is not done and says why.
    expect(trim.check.mass.said).toBe('Mass check passes: the parts weigh 1 kg for 1 kg of Semi-gloss trim paint (Evonik guide formulation) at 1 kg (within 5%).')
    expect(matt.check.mass.said).toBe('Mass check not done: 1 part has no quantity stated (TEGO Viscoplus 3030): record how much goes in.')
    // US Geological Survey, Mineral Commodity Summaries 2026 (doi:10.5066/P1WKQ63T), US, 2025 estimates. KRONOS 2310 is a
    // rutile TiO2 grade, priced at the US average for TiO2 pigment.
    const usgs = 'USGS Mineral Commodity Summaries 2026 (doi:10.5066/P1WKQ63T), US, 2025 estimate'
    const priced: string[][] = []
    for (const [itemId, value, what] of [['kronos-2310', '3200', 'titanium dioxide pigment, landed duty-paid value of imports'], ['talc', '330', 'talc, average milled price, ex-works'], ['kaolin', '170', 'kaolin, average unit value, ex-works']]) {
      priced.push(ok(await call(ctx, 'POST', '/library/price', { itemId, value, perUnit: 't', source: `${usgs}: ${what}` })).products.sort())
    }
    expect(priced).toEqual([[matt.id, trim.id].sort(), [matt.id], [trim.id]])
    // By hand, per kg of paint: matt 145 g x $3.20/kg = $0.4640 + talc 40 g x $0.33/kg = $0.0132, $0.4772; trim 200 g x
    // $3.20/kg = $0.6400 + kaolin 50 g x $0.17/kg = $0.0085, $0.6485. Nothing else has a price: binders, additives,
    // water, the calcium carbonates and the thickener are not counted.
    const m = ok(await call(ctx, 'GET', `/products/${matt.id}`)), t = ok(await call(ctx, 'GET', `/products/${trim.id}`))
    expect([m.answer.saved.cost, t.answer.saved.cost]).toEqual(['0.4772', '0.6485'])
    const counted = (d: any) => d.answer.saved.operations.flatMap((o: any) => o.inputs).filter((i: any) => i.cost != null).map((i: any) => [i.itemId, i.massKg, i.cost])
    expect(counted(m)).toEqual([['kronos-2310', '0.145', '0.464'], ['talc', '0.04', '0.0132']])
    expect(counted(t)).toEqual([['kronos-2310', '0.2', '0.64'], ['kaolin', '0.05', '0.0085']])
    // The rest is named as not counted: 13 matt lines and the thickener, 12 trim lines; no carbon on either.
    const names = (d: any) => d.notCounted.map((n: any) => n.label)
    expect(names(m)).toEqual(expect.arrayContaining(['TEGO Viscoplus 3030', 'ORGAL P 036V (50% s.c.)', 'OMYACARB 2µ', 'OMYACARB 5µ', 'Water']))
    expect(m.notCounted.find((n: any) => n.label === 'TEGO Viscoplus 3030').why).toBe('quantity not known yet')
    expect(names(t)).toEqual(expect.arrayContaining(['ORGAL P 838W (46% s.c.)', 'Viscoplus 3030 : Water : PG (1:1:1)', 'Water']))
    expect([m.answer.saved.kg, t.answer.saved.kg, m.howSure.sharesSaid]).toEqual(['0', '0', 'no carbon counted yet'])
    // CHK-1: beside each cost, the share of the paint's mass it covers, by hand from the sheet: matt 145 g + 40 g = 185 g
    // of the 1,000 g its listed parts weigh (18.5%), the thickener's mass unknown; trim 200 g + 50 g = 250 g of 1,000 g
    // (25.0%). Matt has 16 inputs (15 lines and the thickener), trim 14; two of each have a price, none a factor.
    expect([m.check.covers.cost, m.check.coverage.inputs, m.check.coverage.costed]).toEqual(['covers 185 g of the 1 kg its parts weigh (18.5%)', 16, 2])
    expect([t.check.covers.cost, t.check.coverage.inputs, t.check.coverage.costed]).toEqual(['covers 250 g of the 1 kg its parts weigh (25.0%)', 14, 2])
    expect(m.check.findings.find((x: any) => x.check === 'cost_coverage').said).toMatch(/^The cost counts 185 g of the 1 kg its parts weigh \(18\.5%\), 1 part of unknown mass aside: 2 of 16 inputs have a price\. Not counted: /)
    const rows = ok(await call(ctx, 'GET', '/products')).products
    // G3-3: no factor on either paint's ingredients, so the carbon fails with no number and its reason; the cost warns
    // and is shown. The badge names each figure's verdict.
    expect(rows.filter((r: any) => [matt.id, trim.id].includes(r.id)).map((r: any) => [r.name.split(' ')[0], r.cost, r.kg, r.check.verdict, r.check.figures.cost.verdict, r.check.figures.carbon.verdict, r.check.coversShort.cost]).sort()).toEqual([
      ['Interior', '0.4772', null, 'fails', 'warns', 'fails', '18.5% of its mass'], ['Semi-gloss', '0.6485', null, 'fails', 'warns', 'fails', '25.0% of its mass'],
    ])
    expect([m.check.said, t.check.said]).toEqual(['No carbon counted: none of its 16 inputs has a factor, so no carbon is shown.', 'No carbon counted: none of its 14 inputs has a factor, so no carbon is shown.'])
    // G3-6: the formula sheet records no steps.
    expect(m.check.findings.find((x: any) => x.check === 'routing').said).toBe('No steps recorded for Interior matt wall paint (Evonik guide formulation), so energy and labour are not counted, only what goes into it.')
    // History follows the same verdict (G3-3): the latest save shows its cost, and for carbon no number with the reason, never 0.
    const lastSave = m.versions[m.versions.length - 1]
    expect([r(lastSave.cost, 4), lastSave.kg, lastSave.said]).toEqual(['0.4772', null, 'No carbon counted: none of its 16 inputs has a factor, so no carbon is shown.'])
    // A price per a unit the engine does not know is refused for a bought item, and nothing is saved.
    expect((await call(ctx, 'POST', '/library/price', { itemId: 'talc', value: '330', perUnit: 'bag', source: usgs })).status).toBe(400)
    expect(ok(await call(ctx, 'GET', `/products/${matt.id}`)).answer.saved.cost).toBe('0.4772')
  })
})

// Stage 3 (UI-8): the site and its grid region come first. A new company's site has no region, so the shell asks for
// it before any screen; a region the factor library does not hold is refused and nothing is saved.
describe('stage 3 (UI-8): the site and its grid region come first', () => {
  it('a new company: its site has no region until the person names the site and picks New York City and Westchester', async () => {
    const ctx = await company('Site first company')
    const first = ok(await call(ctx, 'GET', '')).facility
    expect([first.name, first.region, first.regionWords]).toEqual(['Main site', null, null])
    expect((await call(ctx, 'POST', '/site/facility', { facility_name: 'Holmes Towers', region_code: 'NOPE' })).status).toBe(400)
    expect(ok(await call(ctx, 'GET', '')).facility.name).toBe('Main site')
    const saved = ok(await call(ctx, 'POST', '/site/facility', { facility_name: 'Holmes Towers', region_code: 'NYCW' }))
    expect([saved.facility.name, saved.facility.region]).toEqual(['Holmes Towers', 'NYCW'])
    const after = ok(await call(ctx, 'GET', '')).facility
    expect([after.id, after.name, after.regionWords]).toEqual([first.id, 'Holmes Towers', 'New York City and Westchester (NYCW)'])
    // History has the site's name and region, as it has any setting changed.
    const ev = await query(ctx, `SELECT details FROM books_events WHERE org_id = ? AND action = 'settings.changed' AND subject_id IS NOT NULL ORDER BY event_id`, [ctx.orgId])
    expect(ev.map((e: any) => Object.keys(e.details.changed).sort())).toEqual([['grid region of Holmes Towers', 'name of site Main site']])
  })
})

// Stage 3 (INT-1): every file one state in words; a log of bills goes one guided path, its reading in plain words, and
// the post says what changed. The answer set, by hand from NYCHA's log before the screens were read: 12 bills,
// 1,669,416 kWh, 23 Jan 2024 to 23 Jan 2025; at NYCW scope 2 for 2024 is 700.012 t (the Stage 3 gate's answer set) and
// for 2025 39.2 t (22 of the last bill's 34 days; PER-2 counts by service period).
describe('stage 3 (INT-1): one state per file, the guided bill-log path, the plain-words reading', () => {
  it("NYCHA's log at Holmes Towers (NYCW): needs you, then ready, then in the numbers; Site says where the file waits; the post's effect", async () => {
    const ctx = await company('Bill log path company')
    ok(await call(ctx, 'POST', '/site/facility', { facility_name: 'Holmes Towers', region_code: 'NYCW' }))
    const id = await drop(ctx, path.join(CORPUS, 'bills', 'nycha-electric-bills-holmes-towers-2024.csv'))
    const state = async () => { const s = ok(await call(ctx, 'GET', '')); const f = s.files.find((x: any) => x.id === id); return [f.stage, f.stageSaid, s.needsYou] }
    // Step 1: the reading in words, from the kept file: 12 columns used, 15 not, the totals tie on all 12 rows.
    expect(await state()).toEqual(['needs you', '1 of 3: check how we read your file', 1])
    const f = ok(await call(ctx, 'GET', `/files/${id}`))
    expect([f.reading.kind, f.reading.row, f.reading.columns.length, f.reading.unused.length]).toEqual(['utility_bill', 2, 12, 15])
    expect(f.reading.columns.find((c: any) => c.column === 'consumption_kwh')).toEqual({ column: 'consumption_kwh', as: 'energy used, in kWh', row1: '116927' })
    expect(f.reading.sure).toMatch(/^On all 12 rows "current_charges" is .* added up \(\$272,765\.48 in all\)/)
    expect(f.reading.choices.find((c: any) => c.role === 'amount').words).toBe('the bill total')
    // While it waits, Site sends the person to the step, not to drop the file again.
    expect(ok(await call(ctx, 'GET', '/site')).empty).toBe(`${f.file.name} is on Records, waiting on you: 1 of 3: check how we read your file. The bills show here once they are posted.`)
    // Confirmed as proposed, as the screen's button sends it: step 2, and Site says so.
    ok(await call(ctx, 'POST', `/files/${id}/answers`, { answers: { confirm_columns: JSON.stringify({ kind: f.reading.kind, roles: f.reading.roles }) } }))
    expect(await state()).toEqual(['ready', '2 of 3: say what the bills are for, then post them', 0])
    expect(ok(await call(ctx, 'GET', '/site')).empty).toMatch(/waiting on you: 2 of 3: say what the bills are for, then post them\./)
    // Step 3: posted; what changed, every figure from the books and the emission run.
    const posted = ok(await call(ctx, 'POST', `/files/${id}/post`, { meter: { service_kind: 'electricity', unit: 'kWh' } }))
    const e = posted.posted.effect
    expect([e.bills, Number(e.quantity), e.from, e.to, e.site, e.region, e.scope, e.byYear.map((y: any) => y.year)]).toEqual([12, 1669416, '2024-01-23', '2025-01-23', 'Holmes Towers', 'NYCW', 2, [2024, 2025]])
    expect([(Number(e.byYear[0].kg) / 1000).toFixed(3), Number(e.byYear[1].kg) / 1000]).toEqual(['700.012', expect.closeTo(39.2, 1)])
    expect(e.said).toBe('12 bills, 1,669,416 kWh of electricity, 23 Jan 2024 to 23 Jan 2025, at Holmes Towers. Scope 2 (location-based) for 2024 is now 700.0 t CO2e; for 2025, 39.2 t.')
    // The effect's figure is the one Site shows.
    expect(Number(ok(await call(ctx, 'GET', '/site')).emissions.scope2LocationKg) / 1000).toBeCloseTo(Number(e.byYear[0].kg) / 1000, 1)
    expect(await state()).toEqual(['in the numbers', 'posted: the bills are on Site', 0])
    // CHK-1 on Records' month-by-month view: the same days missing as Site gives (1 to 22 Jan), not "nothing missing",
    // and no "FY2024 total only" (that is the ITAC workbook's, a year with no months).
    const grid = ok(await call(ctx, 'GET', '/coverage'))
    expect(grid.gaps.filter((g: any) => g.centre === 'Whole site').map((g: any) => [g.month, g.what, g.fix])).toEqual([['1 to 22 Jan 2024', 'Electricity bills', 'the bill before the first the books hold']])
    expect(JSON.stringify(grid.rows)).not.toMatch(/total only/)
  })
})

// Stage 2a (MOD-2): SAP's own sandbox, as pulled on 2026-11-19 (SAP_SANDBOX_FILES=<folder>, not in the corpus): a product
// made per L is costed per L, and a density SAP's material master states is kept, with its source, through a reload.
const SANDBOX = process.env.SAP_SANDBOX_FILES ?? ''
describe.skipIf(!SANDBOX)('stage 2a: products made per L, from the SAP sandbox', () => {
  it('Paint Purple is 215.10 EUR per L and PRIMAR500 1.6375 per L, read back from the database; NMP keeps SAP\'s 3 kg/L', async () => {
    const ctx = await company('SAP sandbox units company')
    const ids: string[] = []
    for (const f of readdirSync(SANDBOX).filter((x) => x.endsWith('.json')).sort()) ids.push(await drop(ctx, path.join(SANDBOX, f)))
    ok(await call(ctx, 'POST', '/products', { from: 'sap', files: ids }))
    // Every request loads the workspace from the database, so this reads what was stored.
    const listed = ok(await call(ctx, 'GET', '/products')).products
    const paint = listed.find((p: any) => p.code === 'CH_C_001'), primer = listed.find((p: any) => p.code === 'PRIMAR500')
    expect([paint.unit, r(paint.cost, 2), primer.unit, r(primer.cost, 4)]).toEqual(['L', '215.10', 'L', '1.6375'])
    const [rec] = await query(ctx, `SELECT DISTINCT base_unit FROM recipes r JOIN stock_items s ON s.org_id = r.org_id AND s.item_id = r.item_id WHERE r.org_id = ? AND s.item_key COLLATE "C" LIKE '%/CH_C_001'`, [ctx.orgId])
    expect(rec.base_unit).toBe('L')
    // NMP: SAP's master states 3.000 KG per 1 L (its demo value, not NMP's real 1.03): kept as stated, with the record.
    const nmp = ok(await call(ctx, 'GET', '/library')).bought.find((i: any) => i.id === 'NMP')
    expect([nmp.densityKgPerL, nmp.densitySource]).toEqual(['3', expect.stringMatching(/material NMP: net weight 3.000 KG per 1 L/)])
    // The same value restated on the Library by a person (the form's route): PRIMAR500 takes it (its next version, S9),
    // and after a reload NMP carries the person's words as its source.
    const set = ok(await call(ctx, 'POST', '/library/density', { itemId: 'NMP', value: '3.000', unit: 'kg/L', source: 'SAP material master NMP' }))
    expect(set.products).toContain(primer.id)
    const again = ok(await call(ctx, 'GET', '/library')).bought.find((i: any) => i.id === 'NMP')
    expect([again.densityKgPerL, again.densitySource]).toEqual(['3', 'SAP material master NMP: 3 kg/L'])
    expect(r(ok(await call(ctx, 'GET', '/products')).products.find((p: any) => p.code === 'PRIMAR500').cost, 4)).toBe('1.6375')
  })
})

describe('stage 2c (EXP-4): every factor says primary or secondary, its year and where; a product its primary share', () => {
  it("the painted bracket: its powder coat on Sherwin-Williams' own EPD (primary), the rest on averages: 7.5% primary; a cited factor typed for the steel is kept, and said to be outranked", async () => {
    const ctx = await company('Bracket company, cited factors')
    const bracket = await bracketThroughApi(ctx)
    // Counted per bracket, by hand: powder 0.03 kg x 4.90 = 0.147 (primary); steel 0.80 kg x 1.97347326 = 1.578778608
    // (USLCI cold-rolled coil, an industry average, R1); argon 0.02 kg x 1.25 = 0.025 (industry); electricity (0.0513 +
    // 0.12 + 0.40) kWh x 0.35163523784851 = 0.20088921138 (eGRID's US average, a regional average since R1, as CO2e
    // since R4). 1.95166781938 kg CO2e in all: 0.147 primary (7.532%, said 7.5%), 1.80466781938 industry (92.468%, said
    // 92.5%); the tab and tape are not counted. The engine keeps each line to 8 places and adds the lines (steel
    // 1.57877861, electricity 0.01803889 + 0.04219623 + 0.1406541), so the product reads 1.95166783.
    await weighBracket(ctx, bracket)
    const d = ok(await call(ctx, 'GET', `/products/${bracket}`))
    expect([r(d.answer.saved.kg, 8), d.howSure.primaryShare]).toEqual(['1.95166783', '7.5'])
    expect(d.howSure.sharesSaid).toBe("7.5% of the counted carbon on primary figures (the company's own records, its suppliers' EPDs or footprints), 92.5% on industry averages")
    expect(ok(await call(ctx, 'GET', '/products')).products.find((p: any) => p.id === bracket).primaryShare).toBe('7.5')
    // The Library's seed figures carry the geography their source states (USLCI's Northern America, eGRID's US, BAFA's
    // Germany; R1: the powder's US from its listing's country of production, the tape's North America from ACC's study).
    const lib = ok(await call(ctx, 'GET', '/library')).items
    const f = (id: string) => lib.find((i: any) => i.id === id).factors[0]
    expect([f('steel').region, f('electricity').region, f('argon').region, f('powder').region, f('tape').region]).toEqual(['RNA', 'US', 'Germany', 'US', 'North America'])
    expect([f('steel').source.year, f('steel').source.label]).toEqual([2018, 'USLCI: Steel; cold rolled coil; at plant (Northern America, 2018 data), FLCAC 1.2026-11.0'])
    // A cited factor typed for the steel: worldsteel's 2025 indicators, secondary, global, 2024 data year. It is kept with
    // its year and geography (a new version), but USLCI's North American average comes first (industry before global),
    // so the footprint does not move, and the answer says so rather than leaving the person to wonder.
    const typed = ok(await call(ctx, 'POST', '/library/cited-factor', { itemId: 'steel', value: '1.92', perUnit: 'kg', kind: 'secondary', geography: 'global', year: '2024', source: 'worldsteel Sustainability Indicators 2025' }))
    expect([typed.factor.rule, typed.factor.region, typed.factor.source.year, typed.products]).toEqual(['global', 'global', 2024, [bracket]])
    expect(typed.outrankedBy).toBe('USLCI: Steel; cold rolled coil; at plant (Northern America, 2018 data), FLCAC 1.2026-11.0 (an industry or regional average) comes first')
    const after = ok(await call(ctx, 'GET', `/products/${bracket}`))
    expect([r(after.answer.saved.kg, 8), after.howSure.primaryShare, after.versions.length]).toEqual(['1.95166783', '7.5', 4]) // one more: what one weighs
    expect(after.model.items.steel.factors.map((x: any) => [x.rule, x.region, x.source.year]).sort()).toEqual([['global', 'global', 2024], ['industry', 'RNA', 2018]])
    // Refused with the reason, nothing saved: a factor with no year, or no word on whether it is primary.
    expect((await call(ctx, 'POST', '/library/cited-factor', { itemId: 'steel', value: '1.92', perUnit: 'kg', kind: 'secondary', geography: 'global', year: '', source: 'worldsteel' })).status).toBe(400)
    expect((await call(ctx, 'POST', '/library/cited-factor', { itemId: 'steel', value: '1.92', perUnit: 'kg', kind: '', geography: 'global', year: '2024', source: 'worldsteel' })).status).toBe(400)
  })
})
