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
    // The knob is not counted and nothing says how much of the lever it is: none is made, and each says where to put it right.
    for (const k of ['quality', 'iso14067', 'epd']) {
      const e = await entry(co, `${k}:${id}`)
      expect([e.ready, e.fix]).toEqual([false, { label: 'Fill the gaps', href: `/w/products/${id}?tab=weight` }])
      expect((await call(co, 'GET', `/reports/${k}/${id}`)).json).toMatchObject({ error: expect.stringMatching(/^Not ready: 1 part of 2 is not counted/) })
    }
    // Weighed: 2 kg of steel in a lever of 2.04 kg is 98%.
    ok(await call(co, 'POST', '/library/weights', { source: 'a scale', rows: [{ itemId: ok(await call(co, 'GET', `/products/${id}/gaps`)).itemId, value: '2.04', unit: 'kg' }] }))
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

  it('the contact and the purpose are saved with the product, and one report can be made with others (R11b)', async () => {
    const iso = async (q: Record<string, string> = {}) => ok(await call(co, 'GET', `/reports/iso14067/${id}`, undefined, { asOf, ...q }))
    const rows = (r: any) => r.document.blocks.filter((b: any) => b.kind === 'table').flatMap((b: any) => b.rows)
    const said = (r: any) => ['Who to ask about it', 'Why it was made and who it is for'].map((item) => rows(r).find((x: string[]) => x[0] === item)?.[1])
    const save = (body: unknown, who = co) => call(who, 'POST', `/products/${id}/report-words`, body)
    const stored = async () => (await query(co, `SELECT report_contact, report_purpose FROM products WHERE org_id = ? AND product_name = 'Lever'`, [co.orgId]) as any[])[0]
    const before = await iso()
    expect(before.words).toMatchObject({ contact: '', purpose: '' })
    expect(await stored()).toMatchObject({ report_contact: null, report_purpose: null })
    // Saved once, in columns, and every later report states both.
    const { words } = ok(await save({ contact: '  Plant office, extension 12 ', purpose: 'A customer asked', rev: before.words.rev }))
    expect(await stored()).toMatchObject({ report_contact: 'Plant office, extension 12', report_purpose: 'A customer asked' })
    const after = await iso()
    expect(after.words).toEqual(words)
    expect(after.stated).toBe(before.stated + 2)
    expect(said(after)).toEqual(['Plant office, extension 12, as saved with the product.', 'A customer asked. As saved with the product.'])
    const page = await call(co, 'GET', `/reports/iso14067/${id}`, undefined, { format: 'html', asOf })
    expect(String(page.body)).toContain('Plant office, extension 12, as saved with the product.')
    // Other words for one report are not saved.
    expect(said(await iso({ contact: 'The sales desk', purpose: '' }))[0]).toBe('The sales desk, as typed when this report was made.')
    expect(await stored()).toMatchObject({ report_contact: 'Plant office, extension 12', report_purpose: 'A customer asked' })
    // A change from an older page, one with no revision, one too long and one from another company are refused, and nothing moves.
    expect((await save({ contact: 'Someone else', rev: before.words.rev })).status).toBe(409)
    expect((await save({ contact: 'Someone else' })).status).toBe(400)
    expect((await save({ contact: 'x'.repeat(501), rev: words.rev })).status).toBe(400)
    expect((await save({ contact: 'Someone else', rev: words.rev }, other)).status).toBeGreaterThanOrEqual(400)
    expect(await stored()).toMatchObject({ report_contact: 'Plant office, extension 12', report_purpose: 'A customer asked' })
    // An edit to the recipe keeps both; a blank empties the one it is given for. The figure never moved.
    const m = ok(await call(co, 'GET', `/products/${id}`)), knob = m.model.recipes[m.recipeId].operations[0].inputs.find((x: any) => m.model.items[x.itemId].name === 'Lever knob')
    ok(await call(co, 'POST', `/products/${id}/edit`, { action: 'setQuantity', args: { inputId: knob.id, quantity: '2' } }))
    ok(await call(co, 'POST', `/products/${id}/save`, { note: 'two knobs' }))
    const now = await iso()
    expect([now.words.contact, now.words.purpose]).toEqual(['Plant office, extension 12', 'A customer asked'])
    ok(await save({ contact: ' ', rev: now.words.rev }))
    expect(await stored()).toMatchObject({ report_contact: null, report_purpose: 'A customer asked' })
    const stat = (r: any) => r.document.blocks.find((b: any) => b.kind === 'stats').items[0].value
    expect(stat(await iso())).toBe(stat(before))
    // A name or a phone number stays on this report: the ratings, the EPD draft and the product's own page do not carry it.
    ok(await save({ contact: 'Plant office, extension 12', rev: (await iso()).words.rev }))
    for (const p of [`/reports/quality/${id}`, `/reports/epd/${id}`, `/products/${id}`, '/reports', '/home']) expect(JSON.stringify((await call(co, 'GET', p, undefined, { asOf })).json)).not.toContain('extension 12')
  })

  it('another company cannot read them', async () => {
    for (const k of ['quality', 'iso14067', 'epd']) expect((await call(other, 'GET', `/reports/${k}/${id}`)).status).toBeGreaterThanOrEqual(400)
  })
})
