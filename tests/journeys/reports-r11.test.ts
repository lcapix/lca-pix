/**
 * V2 sprint, R11: the ratings' report, the ISO 14067 report and the EPD draft on the database, through the API a page
 * uses. A lever of 2 kg steel and 3 kWh of the site's grid power, with one part that has no factor. Steel is USLCI's hot
 * rolled coil, so every EN 15804+A2 figure is the catalogue's own number times 2, plus eGRID's times 3.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { company, query, request, type Company } from './support'
import { PICKED } from '@/lib/factors/uslci-picked'

const call = (ctx: Company, method: 'GET' | 'POST', p: string, body?: unknown, q: Record<string, string> = {}): Promise<any> => request(ctx, { method, path: p.split('/').filter(Boolean), body, query: q } as any)
const ok = (res: any) => { expect(res.status, JSON.stringify(res.json)).toBe(200); return res.json as any }
const entry = async (ctx: Company, id: string) => ok(await call(ctx, 'GET', '/reports')).reports.find((r: any) => r.id === id)
const table = (d: any, head: string) => d.blocks.find((b: any) => b.kind === 'table' && b.head[0] === head)

let co: Company, other: Company, id: string, steel: string
/** The day the test runs: the product is made on it, and has no recipe before it. */
const asOf = new Date().toISOString().slice(0, 10)

describe('the three reports on the database (R11)', () => {
  beforeAll(async () => {
    co = await company('Reports'); other = await company('Reports other')
    steel = ok(await call(co, 'POST', '/library/items', { name: 'Lever steel', category: 'material' })).item.id
    id = ok(await call(co, 'POST', '/products', { from: 'blank', name: 'Lever' })).products[0].id
    const d = ok(await call(co, 'POST', `/products/${id}/edit`, { action: 'addOperation', args: { name: 'Forge', seq: 10 } }))
    const op = d.model.recipes[d.recipeId].operations[0].id
    const knob = ok(await call(co, 'POST', '/library/items', { name: 'Lever knob', category: 'part' })).item.id
    for (const [itemId, quantity, unit] of [[steel, '2', 'kg'], [knob, '1', 'piece']]) ok(await call(co, 'POST', `/products/${id}/edit`, { action: 'addFromLibrary', args: { operationId: op, itemId, quantity, unit } }))
    ok(await call(co, 'POST', `/products/${id}/save`, { note: 'the lever' }))
  })

  it('with nothing counted, each says what it needs and where, and none is made', async () => {
    for (const k of ['quality', 'iso14067', 'epd']) {
      const e = await entry(co, `${k}:${id}`)
      expect([e.ready, e.fix]).toEqual([false, { label: 'Find factors in Library', href: '/w/library' }])
      expect((await call(co, 'GET', `/reports/${k}/${id}`)).status).toBe(400)
    }
  })

  it('with a factor from the catalogue, all three are ready and preview', async () => {
    ok(await call(co, 'POST', '/library/suggestion', { itemId: steel, datasetId: PICKED.steel_hrc.id, use: true }))
    for (const k of ['quality', 'iso14067', 'epd']) expect((await entry(co, `${k}:${id}`)).ready).toBe(true)
    const iso = ok(await call(co, 'GET', `/reports/iso14067/${id}`, undefined, { asOf, contact: 'The plant office', purpose: 'A customer asked' }))
    const kg = ok(await call(co, 'GET', `/products/${id}`, undefined, { asOf })).answer.saved.kg
    expect(iso.document.blocks.find((b: any) => b.kind === 'stats').items[0].value).toBe(`${Number(kg).toFixed(3)} kg CO2e`)
    expect(iso.of).toBe(43)
    expect(iso.stated + iso.notStated.length).toBe(43)
    expect(iso.notStated.map((x: any) => x.id)).not.toContain('contact')
    expect(JSON.stringify(iso.document)).toContain('Lever knob')
  })

  it("the EPD draft's figures are the catalogue's times the steel, and the product page's own", async () => {
    const epd = ok(await call(co, 'GET', `/reports/epd/${id}`, undefined, { asOf })).document
    const own = ok(await call(co, 'GET', `/products/${id}/method`, undefined, { m: 'EN 15804+A2', asOf })).view
    const [acid] = await query(co, `SELECT value FROM lci_dataset_impacts WHERE method = 'EN 15804+A2' AND category = 'acid' AND dataset_id = ?`, [PICKED.steel_hrc.id]) as any[]
    const row = table(epd, 'Indicator').rows.find((r: string[]) => r[0] === 'AP')
    expect(row.slice(3)).toEqual([String(Number((Number(acid.value) * 2).toPrecision(4))), 'not declared', 'not declared', String(Number(Number(own.categories.find((c: any) => c.code === 'acid').value).toPrecision(4)))])
    expect(row[3]).toBe(row[6])
    expect(JSON.stringify(epd)).toContain('1 input has no factor: Lever knob')
  })

  it('the web page and the PDF download, and nothing is saved by looking', async () => {
    const rev = ok(await call(co, 'GET', `/products/${id}`)).product.revision
    for (const [k, name] of [['quality', 'data-quality'], ['iso14067', 'footprint-iso14067'], ['epd', 'epd-draft']]) {
      const html = await call(co, 'GET', `/reports/${k}/${id}`, undefined, { format: 'html' }), pdf = await call(co, 'GET', `/reports/${k}/${id}`, undefined, { format: 'pdf' })
      expect([html.status, pdf.status, html.filename, pdf.filename]).toEqual([200, 200, `lever-${name}.html`, `lever-${name}.pdf`])
      expect(Buffer.from(pdf.body).subarray(0, 5).toString()).toBe('%PDF-')
    }
    expect(ok(await call(co, 'GET', `/products/${id}`)).product.revision).toBe(rev)
  })

  it('another company cannot read them', async () => {
    for (const k of ['quality', 'iso14067', 'epd']) expect((await call(other, 'GET', `/reports/${k}/${id}`)).status).toBeGreaterThanOrEqual(400)
  })
})
