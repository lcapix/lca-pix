/**
 * Found by the third closed file (T6-closed-file-3.md). The bracket of r11-reports, by hand: 3 parts more, all called "Clip": one
 * of 2 pieces with no factor, one with no amount on record, and one with a factor and a weight whose amount is not known either.
 * So of its inputs 3 are not counted: 1 with no factor and 2 with no amount.
 */
import { describe, expect, it } from 'vitest'
import { CATALOGUE_METHODS } from '@/lib/factors/impact-methods'
import { PICKED } from '@/lib/factors/uslci-picked'
import { documentHtml, documentPdf, type Block } from '@/lib/reports/document'
import { epdDraft } from '@/lib/workspace/epd-draft'
import { isoReport } from '@/lib/workspace/iso14067'
import { methodView } from '@/lib/workspace/method-view'
import { productAnswer } from '@/lib/workspace/products'
import { boundaryWords, madeParts } from '@/lib/workspace/reports'
import { bracketModel } from '../modelling/bracket'
import { extractPdfText } from './pdf-text'

const asOf = '2026-12-25', src = { label: 'made up for a test', kind: 'typed' as const }
function ws(change: (m: any) => void) {
  const m: any = bracketModel(), values = new Map<string, Record<string, string>>(), ids = Object.values(PICKED).map((x) => x.id)
  change(m)
  Object.values(m.items).forEach((x: any) => x.factors.forEach((f: any) => { f.dataset = ids[values.size]; values.set(f.dataset, Object.fromEntries(CATALOGUE_METHODS['EN 15804+A2'].categories.map((c) => [c.code, f.value]))) }))
  const w: any = { version: 1, company: { name: 'Test' }, files: [], library: {}, plan: { status: {} }, forecast: { years: 1, outlook: 'reference' }, memory: {}, site: {}, products: [{ id: 'p', name: 'Bracket', itemId: 'BR', versions: [{ version: 1, savedAt: '2026-12-01T00:00:00.000Z', note: '', model: m }], draft: [], files: [], answers: {} }] }
  const res = productAnswer(w.products[0], asOf).saved
  return { w, m, values, res, en: methodView(res, 'EN 15804+A2', values) }
}
const part = (m: any, id: string, quantity: string | null, more: object = {}) => {
  m.items[id] = { id, name: 'Clip', category: 'part', prices: [], factors: [], ...more }
  m.recipes.r.operations[0].inputs.push({ id: `i-${id}`, itemId: id, label: 'Clip', kind: 'component', quantity, unit: 'piece', source: src })
}
const clips = (m: any) => { part(m, 'c1', '2'); part(m, 'c2', null); part(m, 'c3', null, { weightKg: '0.1', weightSource: src, factors: [{ value: '1', perUnit: 'kg', source: src, rule: 'industry' }] }) }
/** The three clips, a strip of 300 mm whose weight and factor are for one piece and a kg, and a truck that carries a clip with no amount. */
const more = (m: any) => {
  clips(m)
  part(m, 'strip', '300', { weightKg: '0.1', weightSource: src, factors: [{ value: '1', perUnit: 'kg', source: src, rule: 'industry' }] })
  m.recipes.r.operations[0].inputs.at(-1).unit = 'mm'
  m.items.truck = { id: 'truck', name: 'Truck', category: 'material', prices: [], factors: [{ value: '0.2', perUnit: 'tkm', source: src, rule: 'industry' }] }
  m.recipes.r.operations[0].inputs.push({ id: 'leg', itemId: 'truck', label: 'Clip by truck', kind: 'component', quantity: null, unit: 'tkm', source: src, leg: { carries: 'c2', distanceKm: '500' } })
}
const text = (d: any) => documentHtml(d).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('a part with no amount in the reports', () => {
  it('EPD draft: says how many have no factor and how many no amount, by inputs and not by names', () => {
    const { w, values } = ws(clips), said = text(epdDraft(w, 'p', { values, asOf }).document)
    expect(said).toContain('3 inputs are not counted (1 with no factor, 2 with no amount on record): Clip, Clip, Clip.')
    expect(said).toMatch(/A1 Materials and parts Declared\. \d inputs counted, 3 not counted \(1 with no factor, 2 with no amount on record\)\./)
    expect(said).not.toContain('3 inputs have no factor')
  })
  it('EPD draft: two counted inputs that share a name are two', () => {
    const f = { factors: [{ value: '1', perUnit: 'piece', source: src, rule: 'industry' }] }
    const n = (change: (m: any) => void) => { const { w, values } = ws(change); return Number(/A1 Materials and parts Declared\. (\d+) input/.exec(text(epdDraft(w, 'p', { values, asOf }).document))![1]) }
    expect(n((m) => { part(m, 'c1', '1', f); part(m, 'c2', '1', f) }) - n(() => {})).toBe(2)
  })
  it('ISO report: each is named with why, and what has no amount is not said to have no weight', () => {
    const { w, en } = ws(clips), out = isoReport(w, 'p', { en, asOf }), said = text(out.document)
    expect(said.match(/Clip quantity not known yet/g)).toHaveLength(2)
    expect(out.items.find((x) => x.id === 'flow')!.said).toMatch(/What it weighs is not known: .*2 parts have no amount on record/)
  })
})

describe('what cannot be worked out is said as it is', () => {
  it('EPD draft: each reason in its own words, never "another reason"', () => {
    const { w, values } = ws(more), said = text(epdDraft(w, 'p', { values, asOf }).document)
    expect(said).toContain('5 inputs are not counted (1 with no factor, 2 with no amount on record, 1 with an amount its factor cannot use, 1 carrying a load whose weight is not known): Clip')
    expect(said).toContain('A2 Bringing them in Not declared: none of its inputs is counted (1 carrying a load whose weight is not known).')
  })
  it('ISO report: a truck that is on record and not counted is not "nothing on record"', () => {
    const { w, en } = ws(more), out = isoReport(w, 'p', { en, asOf })
    expect(out.items.find((x) => x.id === 'bystage')!.said).toMatch(/Bringing them in: not known, as its one input is not counted\./)
    expect(text(out.document)).toMatch(/Bringing them in not known/)
    const none = ws(() => {}), plain = isoReport(none.w, 'p', { en: none.en, asOf })
    expect(plain.items.find((x) => x.id === 'bystage')!.said).toContain('Bringing them in: nothing on record.')
  })
  it('ISO report: a part with a weight for one and an amount in mm is not one with no weight on record', () => {
    const { w, en } = ws(more), said = isoReport(w, 'p', { en, asOf }).items.find((x) => x.id === 'flow')!.said
    // the clip with a count has no weight, two have no amount, and the strip has a weight for one piece and 300 mm; the bracket's own parts are in kg
    expect(said).toContain('What it weighs is not known: 1 part has no weight on record, 2 parts have no amount on record, and 1 part has a weight for one and an amount in another unit.')
  })
  it('ISO report: the list of sources stands after the tables that name them, and before the long lists', () => {
    const { w, en } = ws(more), heads = isoReport(w, 'p', { en, asOf }).document.blocks.flatMap((b) => (b.kind === 'h' ? [b.text] : []))
    expect(heads.slice(-5)).toEqual(['Where the list of items was read', 'By stage', 'Fossil, plant and land carbon', 'Every input counted', 'Every input not counted'])
  })
})

describe('a part made in-house', () => {
  it('names a part of its own that has no amount, and does not leave it out', () => {
    const { res } = ws((m) => {
      m.items.sub = { id: 'sub', name: 'Handle', category: 'made', recipeId: 'sr', prices: [], factors: [] }
      m.items.pin = { id: 'pin', name: 'Pin', category: 'part', prices: [], factors: [] }
      m.items.wax = { id: 'wax', name: 'Wax', category: 'part', prices: [], factors: [] }
      const line = (id: string, quantity: string | null) => ({ id: `s-${id}`, itemId: id, label: m.items[id].name, kind: 'component', quantity, unit: 'piece', source: src })
      m.recipes.sr = { id: 'sr', itemId: 'sub', version: '1', validFrom: null, baseQuantity: '1', unit: 'piece', operations: [{ id: 'so', seq: 10, name: 'Fit', inputs: [line('pin', '2'), line('wax', null)] }], unallocated: [] }
      m.recipes.r.operations[0].inputs.push(line('sub', '1'))
    })
    expect(madeParts(res)[0].inputs).toBe('2 piece Pin, Wax (amount not on record)')
  })
})

describe('what a report says of transport', () => {
  it('a product with no transport on record says so, and never that the app cannot count it; the same of waste, which a step can carry', () => {
    const { w, m, res, en } = ws(() => {})
    expect(boundaryWords('Bracket', m, res)).toMatch(/Not in the recipe, so not in this figure: transport of the inputs to the plant, waste from the operations[,.]/)
    const all = boundaryWords('Bracket', m, res) + text(isoReport(w, 'p', { en, asOf }).document)
    expect(all).not.toMatch(/(Not modelled|Not worked out) by LCAPIX/)
  })
  it('a waste a step carries is named as waste, and not as missing', () => {
    const { m, res } = ws((x) => { x.items['waste-stream-un1993'] = { id: 'waste-stream-un1993', name: 'Waste solvent', category: 'consumable', prices: [], factors: [{ value: '0.7', perUnit: 'kg', source: src, rule: 'industry' }] }; x.recipes.r.operations[0].inputs.push({ id: 'w', itemId: 'waste-stream-un1993', label: 'Waste solvent', kind: 'component', quantity: '0.02', unit: 'kg', source: src }) })
    expect(boundaryWords('Bracket', m, res)).toContain('waste from the operations (Waste solvent)')
    expect(boundaryWords('Bracket', m, res)).toMatch(/Not in the recipe, so not in this figure: transport of the inputs to the plant, consumables/)
  })
  it('one with a truck on record names it, and not as missing', () => {
    const { m, res } = ws((x) => { x.items.truck = { id: 'truck', name: 'Truck', category: 'material', prices: [], factors: [{ value: '0.2', perUnit: 'tkm', source: src, rule: 'industry' }] }; x.recipes.r.operations[0].inputs.push({ id: 'leg', itemId: 'truck', label: 'Steel by truck', kind: 'component', quantity: '0.15', unit: 'tkm', source: src }) })
    expect(boundaryWords('Bracket', m, res)).toContain('transport (Truck)')
    expect(boundaryWords('Bracket', m, res)).not.toContain('transport of the inputs to the plant')
  })
})

describe('no page holds the last line or two of what stands on the page before', () => {
  const doc = (blocks: Block[]) => documentPdf({ title: 'T', eyebrow: 'E', lede: 'L', company: 'C', footer: 'F', mark: null, blocks })
  const filler = (n: number) => Array.from({ length: n }, (): Block => ({ kind: 'p', text: 'One line.' }))
  it('a heading and its few paragraphs stay together', async () => {
    const split: number[] = []
    for (let n = 32; n <= 54; n++) {
      const pages = await extractPdfText(await doc([...filler(n), { kind: 'h', text: 'Sources' }, ...['First', 'Second', 'Third'].map((t): Block => ({ kind: 'p', text: `${t} source.` }))]))
      if (pages.findIndex((p) => p.includes('Sources')) !== pages.findIndex((p) => p.includes('Third source'))) split.push(n)
    }
    expect(split).toEqual([])
  })
  it('a short last section goes to a new page only when it does not fit', async () => {
    const two = `${'Words that run over the end of the line. '.repeat(4)}`, last = (n: number): Block[] => [...filler(n), { kind: 'h', text: 'Sources' }, { kind: 'p', text: two }]
    const pagesOf = async (blocks: Block[]) => (await extractPdfText(await doc(blocks))).length
    const first = async (blocks: (n: number) => Block[]) => { for (let n = 34; n <= 60; n++) if (await pagesOf(blocks(n)) > 1) return n; return NaN }
    // By hand: a line takes 14.9 points and the section 32 + 23.4, under four lines. So it needs a second page four lines before the lines alone do, and no sooner.
    expect(await first(filler) - await first(last)).toBeLessThanOrEqual(4)
  })
  it('a heading never stands alone above a table on the next page', async () => {
    const alone: number[] = []
    for (let n = 30; n <= 56; n++) {
      const pages = await extractPdfText(await doc([...filler(n), { kind: 'h', text: 'Three tall rows' }, { kind: 'table', head: ['Part'], widths: [500], rows: [1, 2, 3].map((x) => [`Row ${x}. ${'A long cell that wraps over several lines. '.repeat(9)}`]) }]))
      if (pages.findIndex((p) => p.includes('Three tall rows')) !== pages.findIndex((p) => p.includes('Row 1.'))) alone.push(n)
    }
    expect(alone).toEqual([])
  })
  it('a table takes at least three of its rows to its last page', async () => {
    const short: number[] = []
    for (let rows = 34; rows <= 60; rows++) {
      const pages = await extractPdfText(await doc([{ kind: 'h', text: 'Parts' }, { kind: 'table', head: ['Part'], widths: [500], rows: Array.from({ length: rows }, (_, i) => [`Part number ${i + 1}.`]) }]))
      if (pages.length > 1 && (pages[pages.length - 1].match(/Part number/g) ?? []).length < 3) short.push(rows)
    }
    expect(short).toEqual([])
  })
})

// The seventh closed file (T6-closed-file-7.md): "25 earlier versions:" stood before the last four of them, with no word of the rest.
describe('the earlier versions in the ISO report', () => {
  const said = (n: number) => {
    const { w, en } = ws(() => {}), v = w.products[0].versions[0]
    w.products[0].versions = Array.from({ length: n }, (_, k) => ({ ...v, version: k + 1 }))
    return isoReport(w, 'p', { en, asOf }).items.find((x) => x.id === 'earlier')!.said!
  }
  it('says when only the last four are described', () => {
    expect(said(26)).toMatch(/^25 earlier versions, of which the last four: version 22, .*; version 25, /)
    expect(said(26).match(/version \d+, 2026/g)).toHaveLength(4)
  })
  it('describes them all when there are four or fewer', () => {
    expect(said(5)).toMatch(/^4 earlier versions: version 1, /)
    expect(said(2)).toMatch(/^1 earlier version: version 1, /)
    expect(said(1)).toBe('This is the first version, so nothing has changed.')
  })
})
