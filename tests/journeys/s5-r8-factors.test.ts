/**
 * S5 and R8 on the database: a company's bought items get up to three datasets offered and nothing is taken without a
 * person saying so; then its product is read by each impact method the catalogue carries.
 *
 * Worked by hand: a housing of 2 kg steel sheet, 1 kg ABS and 1 kg of a gear motor. Weight covered by factors, with a
 * plate of 3 kg of the same steel beside it, 0 of 7 kg, then 5/7 = 71.4%, then 6/7 = 85.7%. In any method, one housing is 2 x steel's figure + 1 x ABS's, the motor left out.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import { beforeAll, describe, expect, it } from 'vitest'
import { PICKED } from '@/lib/factors/uslci-picked'
import { CATALOGUE_METHODS } from '@/lib/factors/impact-methods'
import type { ApiResponse } from '@/lib/workspace/api'
import { VIEW_METHODS } from '@/lib/workspace/method-view'
import { company, query, request, type Company } from './support'

const call = async (ctx: Company, method: 'GET' | 'POST', p: string, body?: unknown) => {
  const [route, qs] = p.split('?')
  return request(ctx, { method, path: route.split('/').filter(Boolean), body, query: Object.fromEntries(new URLSearchParams(qs ?? '')) })
}
const ok = (res: ApiResponse) => { expect(res.status, JSON.stringify(res.json)).toBe(200); return res.json as any }
const refused = async (p: Promise<ApiResponse>) => { const r = await p; return [r.status, String((r.json as any).error)] as const }
const read = (m: string) => `m=${encodeURIComponent(m)}`

let ctx: Company, id: string, other: string
const item: Record<string, string> = {}
async function product(name: string, parts: Array<[string, string]>) {
  const pid = ok(await call(ctx, 'POST', '/products', { from: 'blank', name })).products[0].id
  const d = ok(await call(ctx, 'POST', `/products/${pid}/edit`, { action: 'addOperation', args: { name: 'Assembly', seq: 10 } }))
  const op = d.model.recipes[d.recipeId].operations.find((o: any) => o.name === 'Assembly').id
  for (const [n, kg] of parts) {
    item[n] ??= ok(await call(ctx, 'POST', '/library/items', { name: n, category: 'material' })).item.id
    ok(await call(ctx, 'POST', `/products/${pid}/edit`, { action: 'addFromLibrary', args: { itemId: item[n], operationId: op, quantity: kg, unit: 'kg' } }))
  }
  ok(await call(ctx, 'POST', `/products/${pid}/save`, { note: 'first' }))
  return pid as string
}
const library = async () => ok(await call(ctx, 'GET', '/library'))
const valueOf = async (method: string, dataset: string, category: string) =>
  String((await query<any>(ctx, `SELECT value::text AS v FROM lci_dataset_impacts WHERE method = ? AND dataset_id = ? AND category = ?`, [method, dataset, category]))[0].v)

beforeAll(async () => {
  ctx = await company('Methods company')
  id = await product('Housing', [['Cold rolled steel sheet', '2'], ['ABS cover', '1'], ['Gear motor', '1']])
  for (const n of ['Cold rolled steel sheet', 'ABS cover', 'Gear motor']) ok(await call(ctx, 'POST', '/library/price', { itemId: item[n], value: '2', perUnit: 'kg', source: 'a price typed for this test' }))
  other = await product('Plate', [['Cold rolled steel sheet', '3']])
}, 120000)

describe('S5: what is offered, and what a click does', () => {
  it('offers at most three, each with why, and none for the motor; nothing is set by showing them', async () => {
    const l = await library()
    const row = (n: string) => l.suggestions.find((s: any) => s.itemId === item[n])
    expect(row('Cold rolled steel sheet').offers[0].dataset.id).toBe(PICKED.steel_crc.id)
    for (const s of l.suggestions) { expect(s.offers.length).toBeLessThanOrEqual(3); for (const o of s.offers) expect(o.why).toBeTruthy() }
    expect(row('Gear motor')?.offers ?? []).toEqual([])
    // 7 kg over one of each product (the housing's 4 and the plate's 3).
    expect(l.weightCovered).toMatchObject({ percent: '0', coveredKg: '0', kg: '7', basis: 'one' })
  })
  it('a dataset that was not offered is refused; the one clicked is used, and the weight covered follows', async () => {
    expect(await refused(call(ctx, 'POST', '/library/suggestion', { itemId: item['ABS cover'], datasetId: PICKED.cement.id, use: true }))).toEqual([400, expect.stringMatching(/not one offered/)])
    ok(await call(ctx, 'POST', '/library/suggestion', { itemId: item['Cold rolled steel sheet'], datasetId: PICKED.steel_crc.id, use: true }))
    expect((await library()).weightCovered).toMatchObject({ percent: '71.4', coveredKg: '5', kg: '7' })
    ok(await call(ctx, 'POST', '/library/suggestion', { itemId: item['ABS cover'], datasetId: PICKED.abs.id, use: true }))
    expect((await library()).weightCovered).toMatchObject({ percent: '85.7', coveredKg: '6' })
    const kept = await query<any>(ctx, `SELECT status, count(*)::int AS n FROM item_factor_suggestions WHERE org_id = ? GROUP BY 1 ORDER BY 1`, [ctx.orgId])
    expect(kept.find((k) => k.status === 'used')?.n).toBeGreaterThanOrEqual(2)
  })
  it('"none of these" declines every one offered and sets no factor', async () => {
    await product('Lid', [['Polypropylene lid', '1']])
    const before = (await library()).suggestions.find((s: any) => s.itemId === item['Polypropylene lid'])
    expect(before.offers.length).toBeGreaterThan(0)
    ok(await call(ctx, 'POST', '/library/suggestion', { itemId: item['Polypropylene lid'], use: false }))
    const after = (await library()).suggestions.find((s: any) => s.itemId === item['Polypropylene lid'])
    expect(after.status).toBe('declined')
    const lid = (await library()).bought.find((x: any) => x.id === item['Polypropylene lid'] || x.itemId === item['Polypropylene lid'])
    expect(ok(await call(ctx, 'GET', '/library')).items.find((x: any) => x.id === item['Polypropylene lid']).factors).toEqual([])
    expect(lid?.factor ?? null).toBeNull()
  })
})

describe('S5 on a second company, the Odoo demo: thin names, no material and no weight on any record', () => {
  const dir = path.join(process.env.ANSWERS_CORPUS_DIR ?? path.resolve(process.cwd(), '..', 'corpus'), 'erp-odoo')
  it('8 of its 10 bought items get no match; Bolt and Screw get a guess by kind; none has carbon, before or after a click', async () => {
    const co = await company('Odoo thin names company')
    const id: Record<string, string> = {}
    for (const f of ['bills_of_materials.csv', 'operations.csv', 'work_centers.csv', 'products.csv']) id[f] = ok(await request(co, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(dir, f)), name: f } })).file.id
    ok(await call(co, 'POST', '/products', { from: 'odoo', boms: id['bills_of_materials.csv'], operations: id['operations.csv'], workCentres: id['work_centers.csv'], items: id['products.csv'] }))
    // Factors kept against the bought items (a new company's starting Library has a few of its own, for other items).
    const bought = new Set<string>()
    const set = async () => (await query<any>(co, `SELECT s.item_name AS name FROM item_factors f JOIN stock_items s ON s.item_id = f.item_id AND s.org_id = f.org_id WHERE f.org_id = ? ORDER BY 1`, [co.orgId])).map((r) => r.name).filter((n: string) => bought.has(n))
    const carbon = async () => ok(await call(co, 'GET', '/products')).products.map((p: any) => p.kg)
    const l = ok(await call(co, 'GET', '/library'))
    expect(l.bought.length).toBe(10)
    for (const b of l.bought) bought.add(b.name)
    const offered = l.suggestions.filter((s: any) => s.offers.length)
    expect(offered.map((s: any) => s.name)).toEqual(['Bolt', 'Screw'])
    for (const s of offered) for (const o of s.offers) { expect(o.basis).toBe('kind'); expect(o.why).toMatch(/no material is stated|if it is|right if/) }
    expect([await set(), await carbon()]).toEqual([[], [null, null, null, null, null]])
    // A guess by kind is never taken with the rest: only a click on that one dataset takes it.
    for (const s of offered) expect((await refused(call(co, 'POST', '/library/suggestion', { itemIds: [s.itemId], use: true })))[0]).toBe(400)
    expect(await set()).toEqual([])
    // Taken by a click, it still counts nothing: a piece with no weight has no kg to multiply.
    ok(await call(co, 'POST', '/library/suggestion', { itemId: offered[0].itemId, datasetId: offered[0].offers[0].dataset.id, use: true }))
    expect(await set()).toEqual(['Bolt'])
    expect(await carbon()).toEqual([null, null, null, null, null])
  }, 120000)
})

describe('R8: one product by each method', () => {
  it('opens on the usual figures, unchanged: TRACI 2.1 with IPCC AR6, as the product page has them', async () => {
    const page = ok(await call(ctx, 'GET', `/products/${id}`)).answer.saved
    const { view, methods } = ok(await call(ctx, 'GET', `/products/${id}/method`))
    expect(methods).toEqual([...VIEW_METHODS])
    expect(view.method).toBe('TRACI 2.1 with IPCC AR6')
    expect(view.categories[0].value).toBe(page.kg)
    for (const c of view.categories.slice(1)) expect(c.value).toBe(page.impacts[c.code])
  })
  it.each(VIEW_METHODS.slice(1))('%s: every category is 2 x steel + 1 x ABS; the motor has no carbon and is not counted', async (m) => {
    const { view } = ok(await call(ctx, 'GET', `/products/${id}/method?${read(m)}`))
    expect(view.version).toBe((CATALOGUE_METHODS as any)[m].version)
    expect(view.counted).toBe(2)
    expect(view.categories.length).toBe((CATALOGUE_METHODS as any)[m].categories.length)
    for (const c of view.categories) {
      // Not one emission has a factor in it: not known, never 0.
      if (c.noFactor === view.emissions) { expect(c.value, c.label).toBeNull(); continue }
      const hand = new Decimal(await valueOf(m, PICKED.steel_crc.id, c.code)).times(2).plus(await valueOf(m, PICKED.abs.id, c.code))
      expect(new Decimal(c.value).minus(hand).abs().lte(hand.abs().times('1e-8')), `${m} ${c.label} ${c.value} ${hand}`).toBe(true)
    }
  })
  it('counts and names the emissions with no factor: the count on the row is the length of the list', async () => {
    for (const m of VIEW_METHODS) {
      const { view } = ok(await call(ctx, 'GET', `/products/${id}/method?${read(m)}`))
      expect(view.emissions, m).toBeGreaterThan(100)
      for (const c of view.categories) expect(ok(await call(ctx, 'GET', `/products/${id}/method?${read(m)}&missing=${encodeURIComponent(c.code)}`)).names.length, `${m} ${c.label}`).toBe(c.noFactor)
      expect(ok(await call(ctx, 'GET', `/products/${id}/method?${read(m)}&missing=all`)).names.length).toBe(view.inNone)
    }
  })
  it('two products by one method compare; by two methods, refused for every pair', async () => {
    const both = ok(await call(ctx, 'GET', `/products/${id}/method?${read('EF 3.1')}&with=${other}&withMethod=${encodeURIComponent('EF 3.1')}`))
    expect(both.with.view.method).toBe('EF 3.1')
    for (const a of VIEW_METHODS) for (const b of VIEW_METHODS) {
      if (a === b) continue
      expect(await refused(call(ctx, 'GET', `/products/${id}/method?${read(a)}&with=${other}&withMethod=${encodeURIComponent(b)}`)), `${a} against ${b}`).toEqual([400, expect.stringMatching(/cannot be compared/)])
    }
    expect((await refused(call(ctx, 'GET', `/products/${id}/method?${read('CML-IA')}`)))[0]).toBe(400)
  })
  it('a report adds the method as its own section and keeps its usual figures; looking changes no version', async () => {
    // 1 kg of its 4 kg, the motor, is not counted: no report, whatever is stated (her rule of 2026-12-30). A published
    // study's figure for a motor counts it, by one click.
    const said = `leftOut=1&why=${encodeURIComponent('no supplier figure for the motor yet')}`
    expect(await refused(call(ctx, 'GET', `/reports/product/${id}?${said}`))).toEqual([400, expect.stringMatching(/^Not ready: 75% of the weight counted/)])
    ok(await call(ctx, 'POST', '/library/fill', { items: [{ itemId: item['Gear motor'], study: 'motor' }] }))
    const plain = ok(await call(ctx, 'GET', `/reports/product/${id}?${said}`)), by = ok(await call(ctx, 'GET', `/reports/product/${id}?${said}&method=${encodeURIComponent('ReCiPe 2016 (H)')}`))
    expect(by.categories).toEqual(plain.categories)
    expect([plain.alsoBy, by.alsoBy.method]).toEqual([null, 'ReCiPe 2016 (H)'])
    const html = String((await call(ctx, 'GET', `/reports/product/${id}?${said}&format=html&method=${encodeURIComponent('ReCiPe 2016 (H)')}`)).body)
    expect(html).toContain('<h2>Also by ReCiPe 2016 (H)</h2>')
    expect(html).toContain('RIVM')
    for (const f of ['pdf', 'pptx']) expect((await call(ctx, 'GET', `/reports/product/${id}?${said}&format=${f}&method=${encodeURIComponent('EF 3.1')}`)).status).toBe(200)
    const [v] = await query<any>(ctx, `SELECT count(*)::int AS n FROM lcia_methods`)
    expect(v.n).toBe(6)
    expect(ok(await call(ctx, 'GET', `/products/${id}`)).versions.length).toBe(plain.product.version)
  })
})
