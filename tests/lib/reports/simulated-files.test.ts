/**
 * V2 sprint, T6: a line read from a file that says it is simulated, by its name or by its own first words, is named in
 * every report that carries the figure, though the line's own source is a record of that file.
 *
 * Worked by hand, per one Top made at Mill: steel 2 kg x 1.5 = 3; aluminium 0.5 kg x 4 = 2; 12 minutes at 10 kWh an hour is
 * 2 kWh x 0.4 = 0.8; the truck 2 kg x 100 km = 0.2 t*km x 0.5 = 0.1; the share of the site's bills 1.2. Together 7.1. The
 * steel, the minutes and the units made come from files that say they are simulated, so the steel, its truck, the power of
 * those minutes and the share rest on them: 3 + 0.1 + 0.8 + 1.2 = 5.1 of 7.1, 71.8%.
 */
import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import type { Item, Model } from '@/lib/model/types'
import { costWorkbook } from '@/lib/reports/cost-xlsx'
import { readTable } from '@/lib/intake'
import { isoReport } from '@/lib/workspace/iso14067'
import { methodView } from '@/lib/workspace/method-view'
import { productAnswer } from '@/lib/workspace/products'
import { qualityReport } from '@/lib/workspace/quality-report'
import { pactFootprint, productReport, simulatedIn, simulatedSaid } from '@/lib/workspace/reports'
import type { Workspace } from '@/lib/workspace/types'

const asOf = '2026-12-25'
const typed = { label: 'the plant office', kind: 'typed' as const }, record = (label: string) => ({ label, kind: 'record' as const })
const item = (o: Partial<Item> & { id: string; name: string; category: Item['category'] }): Item => ({ prices: [], factors: [], ...o })
const factor = (value: string, perUnit: string, label = 'USLCI: made up for a test') => [{ value, perUnit, rule: 'industry' as const, source: { label, kind: 'published' as const, year: 2020 } }]
const electricity = item({ id: 'electricity', name: 'Electricity', category: 'energy', factors: factor('0.4', 'kWh') })

const model = (minutes: string, steel: string): Model => ({
  items: {
    electricity, steel: item({ id: 'steel', name: 'Steel', category: 'material', factors: factor('1.5', 'kg') }),
    // A published source whose name holds the word is not a file that says it is simulated.
    alu: item({ id: 'alu', name: 'Aluminium', category: 'material', factors: factor('4', 'kg', 'USLCI: Simulated moving bed, aluminium') }),
    truck: item({ id: 'truck', name: 'Truck', category: 'material', factors: factor('0.5', 'tkm') }),
    top: item({ id: 'top', name: 'Top', category: 'made', recipeId: 'v1' }),
  },
  recipes: { v1: { id: 'v1', itemId: 'top', version: '1', baseQuantity: '1', unit: 'piece', unallocated: [], operations: [{ id: 'mill', seq: 10, name: 'Mill', workCentre: 'Machining', placeId: '7', inputs: [
    { id: 't', itemId: '', label: 'Time at the step', kind: 'time', quantity: '12', unit: 'min', source: record(minutes) },
    { id: 's', itemId: 'steel', label: 'Steel', kind: 'component', quantity: '2', unit: 'kg', source: record(steel) },
    { id: 'a', itemId: 'alu', label: 'Aluminium', kind: 'component', quantity: '0.5', unit: 'kg', source: record('weighed.csv row 4') },
    { id: 'l', itemId: 'truck', label: 'Steel by truck', kind: 'component', quantity: null, unit: 'tkm', source: typed, leg: { carries: 'steel', distanceKm: '100' } },
  ] }] } },
  places: { '7': { id: '7', name: 'Machining', kind: 'operation', parentId: null, path: ['Plant'], drivers: [{ id: 'd1', basis: 'hour', label: 'Machine power', item: electricity, quantity: '10', unit: 'kWh', source: typed }] } },
} as unknown as Model)

const file = (id: string, name: string, simulated = false) => ({ id, name, result: { kind: { value: 'bom' }, read: { lines: [], totals: {}, values: simulated ? { simulated: 'yes' } : {}, questions: [], flags: [] } }, answers: {}, usedBy: [] })
const share = { year: 2026, place: 'Plant', cost: '100', kg: '120', units: '100', unit: 'pieces', perUnitCost: '1', perUnitKg: '1.2', why: null, billsCost: '100', billsKg: '120' }
const ws = (o: { minutes?: string; steel?: string; made?: string; bills?: number } = {}): Workspace => ({
  version: 1, company: { name: 'Test' }, library: {}, plan: { status: {} }, forecast: { years: 1, outlook: 'reference' }, memory: {},
  files: [file('d1', 'routing-simulated.xlsx › Routing.csv'), file('d2', 'list.xlsx › Parts.csv', true), file('d3', 'weighed.csv'), file('d4', 'meter.csv', true), file('d5', 'made-simulated.xlsx')],
  site: { year: 2026, made: [{ name: 'Top', quantity: '100', unit: 'pieces', year: 2026, row: o.made ?? 'made-simulated.xlsx row 4' }], periodBills: [{ id: 1, documentId: o.bills ?? 3 }] },
  products: [{ id: 'p', name: 'Top', itemId: 'top', versions: [{ version: 1, savedAt: '2026-12-01T00:00:00Z', note: 'made', model: model(o.minutes ?? 'routing-simulated.xlsx › Routing.csv row 2, minutes', o.steel ?? 'list.xlsx › Parts.csv row 3') }], draft: [], positions: {}, files: [], answers: {}, siteShare: share }],
} as unknown as Workspace)
const res = (w: Workspace) => productAnswer(w.products[0], asOf).saved
const SAID = "SIMULATED, not from the company's records: the time at Mill (read from routing-simulated.xlsx, which says it is simulated); the quantity of Steel (read from list.xlsx, which says it is simulated); the share of the site's bills (read from made-simulated.xlsx, which says it is simulated); the lines resting on them carry 5.100 of the 7.100 kg CO2e (71.8%). A figure resting on them is a demonstration, not a declaration."

describe('a file that says it is simulated', () => {
  it('names each line read from it, by its name or by its first words, and how much of the carbon rests on them', () => {
    const w = ws()
    expect(simulatedIn(res(w), w)).toEqual(['the time at Mill', 'the quantity of Steel', "the share of the site's bills"])
    expect(simulatedSaid(res(w), w)).toBe(SAID)
  })

  it('says so in the product report, the PACT file, the ISO report, the ratings and the cost workbook alike', () => {
    const w = ws()
    const report = productReport(w, 'p', asOf)
    expect(report.simulated).toBe(SAID)
    expect(report.interpretation.dataQuality).toContain(SAID)
    const pact = pactFootprint(w, 'p', { fossilCarbonContent: '0', ipccCharacterizationFactors: ['AR6'], crossSectoralStandards: ['ISO14067'], productCode: 'T' }, { asOf })
    expect(pact.assumptions[0]).toBe(SAID)
    const said = (d: { blocks: any[] }) => d.blocks.filter((b) => b.kind === 'p').map((b) => b.text)
    expect(said(isoReport(w, 'p', { en: methodView(res(w), 'EN 15804+A2', new Map()), asOf }).document)).toContain(SAID)
    expect(said(qualityReport(w, 'p', { asOf }).document)).toContain(SAID)
    const book = XLSX.read(costWorkbook(w, asOf)), sheet = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[book.SheetNames[1]], { header: 1, defval: null })
    expect(sheet[2][0]).toBe(SAID)
  })

  it('names the bills when their own file says so, both files together', () => {
    const w = ws({ bills: 4 })
    expect(simulatedSaid(res(w), w)).toContain("the share of the site's bills (read from meter.csv and made-simulated.xlsx, which say they are simulated)")
  })

  it('names the file of the overhead placed at the site too, when some is in the share', () => {
    const w = ws({ bills: 4 }) as any
    w.files.push(file('d6', 'accounts-simulated.xlsx')); w.site.booksYear = { files: ['accounts-simulated.xlsx'], simulated: true }
    expect(simulatedSaid(res(w), w)).not.toContain('accounts-simulated.xlsx')
    w.products[0].siteShare = { ...share, spendCost: '40' }
    expect(simulatedSaid(res(w), w)).toContain('(read from meter.csv, made-simulated.xlsx and accounts-simulated.xlsx, which say they are simulated)')
  })

  it('a made part counted by such a file carries its own inputs with it, though they are records', () => {
    // One Lid is 3 Plates of 2 kg steel: 3 x 2 x 1.5 = 9 kg CO2e, all of it by the count the file gives.
    const part = (id: string, label: string, itemId: string, quantity: string, unit: string, source: any) => ({ id, itemId, label, kind: 'component' as const, quantity, unit, source })
    const m = { items: { steel: model('', '').items.steel, plate: item({ id: 'plate', name: 'Plate', category: 'made', recipeId: 'vp' }), lid: item({ id: 'lid', name: 'Lid', category: 'made', recipeId: 'vl' }) },
      recipes: { vl: { id: 'vl', itemId: 'lid', version: '1', baseQuantity: '1', unit: 'piece', unallocated: [], operations: [{ id: 'fit', seq: 10, name: 'Fit', inputs: [part('x', 'Plate', 'plate', '3', 'piece', record('counts-simulated.csv row 2'))] }] },
        vp: { id: 'vp', itemId: 'plate', version: '1', baseQuantity: '1', unit: 'piece', unallocated: [], operations: [{ id: 'cut', seq: 10, name: 'Cut', inputs: [part('y', 'Steel', 'steel', '2', 'kg', record('weighed.csv row 2'))] }] } } } as unknown as Model
    const w = ws(); w.products = [{ ...w.products[0], itemId: 'lid', siteShare: undefined, versions: [{ version: 1, savedAt: '2026-12-01T00:00:00Z', note: 'made', model: m }] }]
    expect(simulatedSaid(res(w), w)).toBe("SIMULATED, not from the company's records: the quantity of Plate (read from counts-simulated.csv, which says it is simulated); the lines resting on them carry 9.000 of the 9.000 kg CO2e (100.0%). A figure resting on them is a demonstration, not a declaration.")
  })

  it('says nothing of a record that does not, though a published source has the word in its name', () => {
    const w = ws({ minutes: 'times.csv row 2', steel: 'weighed.csv row 3', made: 'made.csv row 4' })
    expect(simulatedIn(res(w), w)).toEqual([])
    expect(simulatedSaid(res(w), w)).toBeNull()
  })

  it('a file\'s name inside another\'s is not that file', () => {
    const w = ws({ minutes: 'times.csv row 2', steel: 'my-meter.csv row 3', made: 'made.csv row 4' })
    expect(simulatedIn(res(w), w)).toEqual([])
  })
})

describe('a file whose first words say it is simulated', () => {
  const at = (header: string[], row: string[], kind: string, roles: Record<string, string>, preamble?: string[]) =>
    readTable({ sheet: 'S', headerRow: 3, headers: header, rows: [{ row: 4, cells: Object.fromEntries(header.map((h, i) => [h, row[i]])) }], ...(preamble ? { preamble } : {}) } as any, kind as any, Object.fromEntries(Object.entries(roles).map(([h, value]) => [h, { value, reason: '', sure: true }])) as any, 'a.csv')
  const words = ['SIMULATED: no public record gives these.']

  it('is read as simulated whatever it holds: a parts list, operations, production; and not when it does not say so', () => {
    const parts = [['Part', 'Quantity'], ['Bolt', '2'], 'bom', { Part: 'name', Quantity: 'quantity' }] as const
    expect(at([...parts[0]], [...parts[1]], parts[2], parts[3], words).values.simulated).toBe('yes')
    expect(at([...parts[0]], [...parts[1]], parts[2], parts[3]).values.simulated).toBeUndefined()
    expect(at([...parts[0]], [...parts[1]], parts[2], parts[3], ['Simulated leather chair, revision 2']).values.simulated).toBeUndefined()
    expect(at(['Operation', 'Minutes'], ['Mill', '12'], 'routing', { Operation: 'operation', Minutes: 'minutes' }, words).values.simulated).toBe('yes')
    expect(at(['Product', 'Made'], ['Top', '100'], 'production_log', { Product: 'product', Made: 'quantity' }, words).values.simulated).toBe('yes')
  })
})
