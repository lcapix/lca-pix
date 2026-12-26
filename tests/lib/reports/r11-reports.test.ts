/**
 * V2 sprint, R11b and R11c: the ISO 14067 report states or marks every item of the list written first
 * (docs/testing/v2-sprint/T6-iso14067-items.csv), and the EPD draft lists every EN 15804+A2 indicator for each stage,
 * never a 0 for what is not worked out. The figures are the bracket's (tests/lib/modelling/bracket.ts, made up for the
 * arithmetic), with a truck leg added; every category of a dataset is given the same value, so each is one sum by hand.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CATALOGUE_METHODS } from '@/lib/factors/impact-methods'
import { PICKED } from '@/lib/factors/uslci-picked'
import { extractPdfText } from './pdf-text'
import { documentHtml, documentPdf } from '@/lib/reports/document'
import { EPD_INDICATORS, epdDraft, NOT_DECLARED } from '@/lib/workspace/epd-draft'
import { ISO_ITEMS, isoReport } from '@/lib/workspace/iso14067'
import { methodView } from '@/lib/workspace/method-view'
import { productAnswer } from '@/lib/workspace/products'
import { qualityReport } from '@/lib/workspace/quality-report'
import { reportCatalogue } from '@/lib/workspace/reports'
import { bracketModel } from '../modelling/bracket'

const asOf = '2026-12-25'
const flat = (n: string) => Object.fromEntries(CATALOGUE_METHODS['EN 15804+A2'].categories.map((c) => [c.code, n]))
const src = { label: 'made up for a test', kind: 'typed' as const }

/**
 * Per one bracket: steel 1.5 kg x 2.1 = 3.15 and power 0.8 kWh x 0.35 = 0.28 at Cut, of which 80% stays (offcuts leave with
 * the rest); paint 0.05 x 3.2 = 0.16; carton 0.2 x 0.9 = 0.18; a truck leg 0.15 t*km x 0.2 = 0.03.
 * A1 2.52 + 0.16 + 0.18 = 2.86. A2 0.03. A3 0.224. Together 3.114.
 */
function bracketWs(change: (m: any) => void = () => {}, name = 'Painted bracket') {
  const m: any = bracketModel(), values = new Map<string, Record<string, string>>(), ids = Object.values(PICKED).map((x) => x.id)
  m.items.truck = { id: 'truck', name: 'Truck', category: 'material', prices: [], factors: [{ value: '0.2', perUnit: 'tkm', source: src, rule: 'industry' }] }
  m.recipes.r.operations[0].inputs.push({ id: 'l-leg', itemId: 'truck', label: 'Steel by truck', kind: 'component', quantity: '0.15', unit: 'tkm', source: src })
  m.recipes.r.operations[2].inputs.push(m.recipes.r.operations[0].inputs.pop())
  m.recipes.r.operations[0].coProducts = { basis: 'mass', reason: 'offcuts are the same steel', outputs: [{ label: 'Painted bracket', massKg: '1.2' }, { label: 'Offcuts', massKg: '0.3' }] }
  change(m)
  Object.values(m.items).forEach((x: any) => x.factors.forEach((f: any) => { f.dataset = ids[values.size]; values.set(f.dataset, flat(f.value)) }))
  const ws: any = { version: 1, company: { name: 'Test' }, files: [], library: {}, plan: { status: {} }, forecast: { years: 1, outlook: 'reference' }, memory: {}, site: {}, products: [{ id: 'p', name, itemId: 'BR', versions: [{ version: 1, savedAt: '2026-12-01T00:00:00Z', note: '', model: m }], draft: [], positions: {}, files: [], answers: {} }] }
  const res = productAnswer(ws.products[0], asOf).saved
  return { ws, values, res, en: methodView(res, 'EN 15804+A2', values) }
}
const cells = (html: string) => [...html.matchAll(/<tr>(.*?)<\/tr>/g)].map((r) => [...r[1].matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((c) => c[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"')))

describe('the ISO 14067 report', () => {
  const list = readFileSync(path.join(__dirname, '../../../docs/testing/v2-sprint/T6-iso14067-items.csv'), 'utf8').trim().split('\n').slice(1).map((l) => l.split(','))
  it('holds the 43 items written first, with their sources', () => {
    expect(ISO_ITEMS.map((x) => [x.id, x.group, x.item, x.sources])).toEqual(list.map((r) => r.slice(0, 4)))
    expect(ISO_ITEMS).toHaveLength(43)
  })
  it('states every one of them, or marks it not stated with why: 0 missing from the exported page', () => {
    const { ws, en } = bracketWs(), out = isoReport(ws, 'p', { en, asOf })
    const rows = cells(documentHtml(out.document)).filter((r) => r.length === 3)
    const missing = list.filter((l) => { const r = rows.find((x) => x[0] === l[2]); return !r || r[1].length < 4 || (r[1].startsWith('Not stated') && r[1].length < 20) || !r[2] })
    expect(missing).toEqual([])
    expect(out.items.filter((x) => !x.stated).map((x) => x.id)).toEqual(['contact', 'purpose', 'rules', 'place', 'use', 'end', 'landuse', 'content', 'sensitivity'])
  })
  it("says the total as the product page does, its stages by hand, and what a person typed", () => {
    const { ws, en, res } = bracketWs(), out = isoReport(ws, 'p', { en, asOf, stated: { contact: 'The plant office', purpose: 'For a customer who asked' }, beside: { scenarios: [{ name: 'Lighter sheet', carbon: '2.6' }] } })
    expect(res.kg).toBe('3.114')
    const said = Object.fromEntries(out.items.map((x) => [x.id, x.said]))
    expect(said.total).toContain('3.114 kg CO2e')
    expect(said.bystage).toBe('Materials and parts: 2.860 kg, 91.8%. Bringing them in: 0.030 kg, 1%. Making it: 0.224 kg, 7.2%.')
    expect([said.contact, said.purpose].join(' ')).toMatch(/The plant office.*For a customer who asked/)
    expect(said.sensitivity).toMatch(/Lighter sheet, 2\.600 kg; against|Lighter sheet, 2\.600 kg, against/)
    expect(said.aircraft).toBe('The one transport leg on record is not by air.')
    expect(said.allocation).toContain('80% of the carbon up to there stays with this product')
  })
  it('reads the contact and the purpose saved with the product, and what is typed for one report wins (R11b)', () => {
    const { ws, en } = bracketWs(), said = (stated?: { contact?: string; purpose?: string }) => Object.fromEntries(isoReport(ws, 'p', { en, asOf, stated }).items.map((x) => [x.id, [x.stated, x.said]]))
    ws.products.find((p: { id: string }) => p.id === 'p')!.reportWords = { contact: 'The plant office', purpose: 'A customer asked' }
    expect([said().contact, said().purpose]).toEqual([[true, 'The plant office, as saved with the product.'], [true, 'A customer asked. As saved with the product.']])
    expect(said({ purpose: 'For a tender' })).toMatchObject({ contact: [true, 'The plant office, as saved with the product.'], purpose: [true, 'For a tender. As typed when this report was made.'] })
    // A blank typed for one report leaves it out of that report, whatever is saved.
    expect(said({ contact: '  ' }).contact).toEqual([false, 'No contact was given when this report was made.'])
  })
  it('says what share is not counted when an input has no factor', () => {
    const { ws, en } = bracketWs((m) => { m.items.paint.factors = [] })
    const said = Object.fromEntries(isoReport(ws, 'p', { en, asOf }).items.map((x) => [x.id, x.said]))
    // 80% of the 1.5 kg of steel stays with the bracket, so its parts weigh 1.2 + 0.05 + 0.2 = 1.45 kg: 0.05 / 1.45.
    expect(said.cutoff).toMatch(/1 input could not be counted.*3\.45%, estimated by mass/)
    expect(said.excluded).toContain('Paint (')
    expect(said.limits).toContain('likely higher')
  })
})

describe('the EPD draft', () => {
  it('lists the 39 indicators of EN 15804+A2, each for each stage', () => {
    const { ws, values } = bracketWs(), out = epdDraft(ws, 'p', { values, asOf })
    expect(EPD_INDICATORS.map((x) => x.code)).toHaveLength(39)
    const rows = cells(documentHtml(out.document)).filter((r) => r.length === 7)
    expect(rows.map((r) => r[0])).toEqual(EPD_INDICATORS.map((x) => x.code))
    for (const r of rows) for (const c of r.slice(3)) expect(c).toMatch(/^(not declared|-?\d[\d.]*(e[+-]\d+)?)$/)
  })
  it('each stage by hand, and together the figure of the product page', () => {
    const { ws, values, en } = bracketWs(), out = epdDraft(ws, 'p', { values, asOf })
    const acid = out.rows.find((x) => x.code === 'AP')!
    expect([acid.values, acid.total]).toEqual([{ A1: '2.86', A2: '0.03', A3: '0.224' }, '3.114'])
    for (const x of out.rows) expect(x.total).toBe(x.from ? en.categories.find((c) => c.code === x.from)!.value : null)
  })
  it('what is not worked out reads "not declared", never 0', () => {
    const { ws, values } = bracketWs((m) => { m.recipes.r.operations[2].inputs.pop() }), out = epdDraft(ws, 'p', { values, asOf })
    const rows = cells(documentHtml(out.document)).filter((r) => r.length === 7), not = EPD_INDICATORS.filter((x) => !x.from).map((x) => x.code)
    expect(not).toHaveLength(21)
    for (const r of rows) {
      if (not.includes(r[0]) || r[0] === 'GWP-luluc') expect(r.slice(3)).toEqual([NOT_DECLARED, NOT_DECLARED, NOT_DECLARED, NOT_DECLARED])
      expect(r[4]).toBe(NOT_DECLARED)
    }
    const text = documentHtml(out.document)
    expect(text).toContain('Not declared: nothing is on record.')
    for (const m of ['A4', 'B1', 'B7', 'C1', 'C4', 'D']) expect(text).toContain(`<td>${m}</td>`)
  })
  it('says "Draft, not verified" on every page of the PDF, and nothing that makes it look issued', async () => {
    const { ws, values } = bracketWs(undefined, `Painted bracket for the left and the right side of the long frame, zinc plated, ${'extra long name '.repeat(12)}`.trim())
    const pages = await extractPdfText(await documentPdf(epdDraft(ws, 'p', { values, asOf }).document))
    expect(pages.length).toBeGreaterThan(2)
    pages.forEach((p, n) => { expect(p).toContain('Draft, not verified. This is not an environmental product declaration.'); expect(p).toContain('Draft, not verified. Test'); expect(p).toContain(`page ${n + 1} of ${pages.length}`) })
    expect(pages.join(' ')).not.toMatch(/registration (number|no)|programme operator|valid until|verified by|EPD-[A-Z]{2,}-/i)
  })
})

describe('in Every report', () => {
  const entries = (ws: any) => Object.fromEntries(reportCatalogue(ws).filter((e) => /^(quality|iso14067|epd):/.test(e.id)).map((e) => [e.id.split(':')[0], e]))
  it('ready with something counted', () => {
    const e = entries(bracketWs().ws)
    expect([e.quality.ready, e.iso14067.ready, e.epd.ready]).toEqual([true, true, true])
    expect(e.epd.fix).toBeUndefined()
  })
  it('a product with nothing counted, or with no catalogue factor, says what it needs and where to put it right', () => {
    const none = entries(bracketWs((m) => { for (const k in m.items) m.items[k].factors = [] }).ws)
    for (const k of ['quality', 'iso14067', 'epd']) { expect(none[k].ready).toBe(false); expect(none[k].needs[0].length).toBeGreaterThan(10); expect(none[k].fix).toEqual({ label: 'Find factors in Library', href: '/w/library' }) }
    const { ws } = bracketWs()
    for (const i of Object.values(ws.products[0].versions[0].model.items) as any[]) for (const f of i.factors) delete f.dataset
    const typed = entries(ws)
    expect([typed.iso14067.ready, typed.epd.ready]).toEqual([true, false])
    expect(typed.epd.needs[0]).toContain('catalogue factor')
    expect(typed.epd.fix).toEqual({ label: 'Open the product', href: '/w/products/p' })
  })
  it("the ratings' report holds every input and says what is not rated", () => {
    const { ws } = bracketWs(), out = qualityReport(ws, 'p', { asOf }), text = documentHtml(out.document)
    for (const x of ['Steel sheet', 'Electricity', 'Paint', 'Carton', 'Steel by truck']) expect(text).toContain(x)
    expect(text).toContain('Not rated.')
  })
})

describe('what the reading by eye found', () => {
  it('a part with no price and no factor is not counted for its factor alone: the price is about the cost', () => {
    const { ws, en, values } = bracketWs((m) => { m.items.paint.prices = []; m.items.paint.factors = [] })
    const said = [qualityReport(ws, 'p', { asOf }).document, isoReport(ws, 'p', { en, asOf }).document, epdDraft(ws, 'p', { values, asOf }).document].map(documentHtml)
    for (const html of said) expect(html).not.toContain('no price for')
    expect(said[0]).toContain('no factor for')
    expect(said[1]).toContain('no factor for')
  })
  it("the share of the site's bills is not counted as a step", () => {
    const { ws, en } = bracketWs(), said = () => isoReport(ws, 'p', { en, asOf }).items.find((x) => x.id === 'steps')!.said
    expect(said()).toMatch(/^3 steps and 5 counted inputs/)
    ws.products[0].siteShare = { place: 'Plant', year: 2023, cost: '1000', kg: '750', billsCost: '1000', billsKg: '750', units: '100', unit: 'piece', perUnitCost: '10', perUnitKg: '7.5', why: null }
    expect(said()).toMatch(/^3 steps and 6 counted inputs/)
  })
  it('after use speaks of the parts with a weight, and says none where nothing goes', () => {
    const { ws, en } = bracketWs(), afterUse = { total: '8.872', kg: { recycling: '5.3232', landfill: '3.5488', burning: '0' }, carbon: null, why: 'no weight for M4 washers', parts: [{ goes: [{}] }] }
    expect(isoReport(ws, 'p', { en, asOf, beside: { afterUse } }).items.find((x) => x.id === 'end')!.said).toBe("Not in the total. Of the 8.872 kg on record for its parts, 5.323 kg is taken to be recycled, 3.549 kg to go to landfill and none to be burned, as set on the product's page. What treating it gives off is not known: no weight for M4 washers.")
  })
  it('a stage with a little carbon says "under 0.001", never 0.000', () => {
    // The truck leg at 0.002 kg CO2e per t*km: 0.15 x 0.002 = 0.0003 kg.
    const { ws, en } = bracketWs((m) => { m.items.truck.factors[0].value = '0.002' }), out = isoReport(ws, 'p', { en, asOf })
    expect(out.items.find((x) => x.id === 'bystage')!.said).toContain('Bringing them in: under 0.001 kg, under 0.1%.')
    expect(cells(documentHtml(out.document))).toContainEqual(['Bringing them in', 'under 0.001', 'under 0.1'])
  })
  it('what a by-product carries away is not named as something in the recipe', () => {
    const { ws, en, values } = bracketWs()
    for (const d of [isoReport(ws, 'p', { en, asOf }).document, epdDraft(ws, 'p', { values, asOf }).document]) expect(documentHtml(d)).not.toContain('Carried by')
  })
  it('the lines a simulated weight carries include the truck that brings the part', () => {
    // 4 parts at 0.5 kg, a weight made up for a test: 2 kg x 2 = 4 kg CO2e; 100 km by truck: 0.2 t*km x 0.5 = 0.1. All of it rests on that weight.
    const { ws } = bracketWs((m) => {
      m.items.nut = { id: 'nut', name: 'Nut', category: 'part', weightKg: '0.5', weightSource: { label: 'made up for a test', kind: 'simulated' }, prices: [], factors: [{ value: '2', perUnit: 'kg', source: src, rule: 'industry' }] }
      m.items.truck.factors = [{ value: '0.5', perUnit: 'tkm', source: src, rule: 'industry' }]
      m.recipes.r.operations = [{ ...m.recipes.r.operations[0], coProducts: undefined, inputs: [
        { id: 'n', itemId: 'nut', label: 'Nut', kind: 'component', quantity: '4', unit: 'piece', source: src },
        { id: 'leg', itemId: 'truck', label: 'Nut carried 100 km', kind: 'component', quantity: null, unit: 'tkm', leg: { carries: 'nut', distanceKm: '100' }, source: src }] }]
    })
    expect(documentHtml(qualityReport(ws, 'p', { asOf }).document)).toContain('the lines resting on them carry 4.100 of the 4.100 kg CO2e (100.0%)')
  })
})
