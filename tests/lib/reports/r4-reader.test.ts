/**
 * R4 (doc 14), the buyer's second read: every file says what rests on a simulated source, lists the weights and place
 * rates the quantities rest on and the parts made in-house by their own recipes, names a line by the made part it sits
 * in, and leaves a figure the product page withholds as no number (never 0). A weight's source keeps its kind.
 */
import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { evaluate } from '@/lib/model/engine'
import type { Item, Model } from '@/lib/model/types'
import { madeParts, pactFootprint, primaryDataShare, productReport, restsOn, simulatedIn } from '@/lib/workspace/reports'
import { costWorkbook } from '@/lib/reports/cost-xlsx'
import { latestModel, setWeight } from '@/lib/workspace/products'
import { sourceWords } from '@/lib/ui/format'
import type { Workspace } from '@/lib/workspace/types'

const rec = { label: 'bom.csv row 2', kind: 'record' as const }
const sim = { label: 'SIMULATED (test): a guess from a catalogue', kind: 'simulated' as const }
const steel = [{ value: '2', perUnit: 'kg', rule: 'industry' as const, source: { label: 'USLCI: steel', kind: 'published' as const } }]
const item = (over: Partial<Item>): Item => ({ id: 'x', name: 'X', category: 'material', prices: [], factors: [], ...over })

/** A table: one Top made here (3 Ply, each 0.5 kg, simulated) and 4 Legs bought (1.36 kg each, simulated); a bare bolt with no factor. */
const table: Model = {
  items: {
    table: item({ id: 'table', name: 'Table', category: 'made', recipeId: 'rt' }),
    top: item({ id: 'top', name: 'Top', category: 'made', recipeId: 'rtop' }),
    leg: item({ id: 'leg', name: 'Leg', weightKg: '1.36', weightSource: sim, prices: [{ value: '10', perUnit: 'piece', source: rec }], factors: steel }),
    ply: item({ id: 'ply', name: 'Ply', weightKg: '0.5', weightSource: sim, prices: [{ value: '4', perUnit: 'piece', source: rec }], factors: steel }),
    power: item({ id: 'power', name: 'Electricity', category: 'energy', factors: [{ value: '0.4', perUnit: 'kWh', rule: 'industry', source: { label: 'grid', kind: 'published' } }] }),
  },
  recipes: {
    rt: { id: 'rt', itemId: 'table', version: '1', baseQuantity: '1', unit: 'piece', unallocated: [], operations: [
      { id: 'o1', seq: 10, name: 'Assembly', inputs: [
        { id: 'i1', itemId: 'top', label: 'Top', kind: 'component', quantity: '1', unit: 'piece', source: rec },
        { id: 'i2', itemId: 'leg', label: 'Leg', kind: 'component', quantity: '4', unit: 'piece', source: rec },
        { id: 'i5', itemId: 'power', label: 'Bench power', kind: 'driver', quantity: '2', unit: 'kWh', source: rec },
      ] },
    ] },
    rtop: { id: 'rtop', itemId: 'top', version: '1', baseQuantity: '1', unit: 'piece', unallocated: [], operations: [
      { id: 'o2', seq: 10, name: 'Press', inputs: [{ id: 'i3', itemId: 'ply', label: 'Ply', kind: 'component', quantity: '3', unit: 'piece', source: rec }] },
    ] },
  },
}
const bare: Model = {
  items: {
    bare: item({ id: 'bare', name: 'Bare', category: 'made', recipeId: 'rb' }),
    bolt: item({ id: 'bolt', name: 'Bolt', prices: [{ value: '0.5', perUnit: 'piece', source: rec }] }),
  },
  recipes: {
    rb: { id: 'rb', itemId: 'bare', version: '1', baseQuantity: '1', unit: 'piece', unallocated: [], operations: [
      { id: 'o3', seq: 10, name: 'Fit', inputs: [{ id: 'i4', itemId: 'bolt', label: 'Bolt', kind: 'component', quantity: '2', unit: 'piece', source: rec }] },
    ] },
  },
}
const product = (id: string, name: string, itemId: string, model: Model) =>
  ({ id, name, itemId, versions: [{ version: 1, savedAt: '2026-12-01T00:00:00Z', note: 'Leg: weight 1.36 kg a piece (a change note)', model }], draft: [], positions: {}, files: [], answers: {} })
const ws = (): Workspace => ({
  version: 1, company: { name: 'Test' }, files: [], library: {}, plan: { status: {} }, forecast: { years: 1, outlook: 'reference' }, memory: {}, site: {},
  products: [product('t', 'Table', 'table', table), product('b', 'Bare', 'bare', bare)],
} as unknown as Workspace)
const ASOF = '2026-12-01'
const said = { fossilCarbonContent: '0', crossSectoralStandards: ['ISO14067'], ipccCharacterizationFactors: ['AR6'], productCode: 'T-1' }

describe('what the figure rests on (R4, the buyer read)', () => {
  const res = evaluate(table, 'table', { asOf: ASOF })
  const lines = res.operations[0].inputs

  it('a line counted in pieces carries the weight its kg rests on, with that weight\'s source and kind, and its quantity\'s source', () => {
    const leg = lines.find((i) => i.label === 'Leg')!
    expect(leg.weight).toEqual({ kgEach: '1.36', source: sim })
    expect(leg.quantitySource).toEqual(rec)
    expect(leg.kg).toBe('10.88')
    expect(lines.find((i) => i.label === 'Bench power')!.weight).toBeUndefined()
  })

  it('names every simulated source, a made part\'s own lines included by where they sit', () => {
    expect(simulatedIn(res)).toEqual(['the weight of Ply (in Top)', 'the weight of Leg'])
    expect(restsOn(res).map((r) => [r.input, r.rests, r.simulated])).toEqual([['Ply (in Top)', '0.5 kg each', true], ['Leg', '1.36 kg each', true]])
    expect(madeParts(res)).toEqual([{ part: 'Top', per: 'per piece', inputs: '3 piece Ply ($12.0000, 3.0000 kg CO2e)', cost: '12.0000', kg: '3.0000' }])
    expect(primaryDataShare(res).components.map((c) => c.label)).toEqual(['Ply (in Top)', 'Leg', 'Bench power'])
  })

  it('names a simulated weight once for a part on two lines under two names, and a simulated quantity once for each line', () => {
    // The sixth closed file: C04H020006 is "Bearing MF105zz (5x10x4)" on one row and "MF105zz (5x10x4) Bearing" on another.
    const line = (id: string, itemId: string, label: string, quantity: string, source: typeof rec | typeof sim = rec) => ({ id, itemId, label, kind: 'component' as const, quantity, unit: 'piece', source })
    const two: Model = {
      items: {
        box: item({ id: 'box', name: 'Box', category: 'made', recipeId: 'rx' }),
        bearing: item({ id: 'bearing', name: 'Bearing MF105zz', category: 'part', weightKg: '0.02', weightSource: sim, prices: [{ value: '1', perUnit: 'piece', source: sim }], factors: steel }),
        plate: item({ id: 'plate', name: 'Plate', category: 'part', weightKg: '0.1', weightSource: sim, prices: [], factors: steel }),
        plate2: item({ id: 'plate2', name: 'Plate, thin', category: 'part', weightKg: '0.1', weightSource: sim, prices: [], factors: steel }),
      },
      recipes: { rx: { id: 'rx', itemId: 'box', version: '1', baseQuantity: '1', unit: 'piece', unallocated: [], operations: [{ id: 'o1', seq: 10, name: 'Fit', inputs: [
        line('a', 'bearing', 'Bearing MF105zz', '8'), line('b', 'plate', 'Plate', '1'), line('c', 'plate2', 'Plate, thin', '1'),
        line('d', 'bearing', 'MF105zz Bearing', '1', sim), line('e', 'bearing', 'Bearing MF105zz', '2', sim), line('f', 'bearing', 'MF105zz Bearing', '1'),
      ] }] } },
    }
    const out = evaluate(two, 'box', { asOf: ASOF })
    // By hand: three parts have a simulated weight, one of them a simulated price, and two lines a simulated quantity. Two parts of one weight are two.
    expect(simulatedIn(out)).toEqual([
      'the weight of Bearing MF105zz (also listed as MF105zz Bearing)', 'the price of Bearing MF105zz (also listed as MF105zz Bearing)', 'the weight of Plate',
      'the weight of Plate, thin', 'the quantity of MF105zz Bearing', 'the quantity of Bearing MF105zz',
    ])
  })

  it('the PACT footprint says it first, describes the product (not a change note) and names what is not in the figure', () => {
    const out = pactFootprint(ws(), 't', said, { asOf: ASOF })
    expect(out.assumptions[0]).toMatch(/^SIMULATED, not from the company's records: the weight of Ply \(in Top\), the weight of Leg/)
    expect(out.doc!.comment.split('\n')[0]).toBe(out.assumptions[0])
    // How much rests on them: Ply 3 kg and Legs 10.88 kg of 14.68 (Bench power, 2 kWh at 0.4, is a record).
    expect(out.assumptions[0]).toContain('the lines resting on them carry 13.880 of the 14.680 kg CO2e (94.6%)')
    expect(out.doc!.pcf.exemptedEmissionsDescription).toContain("Not in this figure: the site's own energy bills (the energy no step records), as this product carries no share of them.")
    expect(out.doc!.productDescription).toBe('Table, per piece, from version 1 of its saved recipe in LCAPIX')
    // With energy in a step and no share of the site's bills, the bills are named as not in the figure (once).
    expect(out.doc!.pcf.boundaryProcessesDescription).toMatch(/Not in this figure: the site's own energy bills \(the energy no step records\), as this product carries no share of them\./)
    // With no energy anywhere, the boundary's own wording names the bills (and the new sentence does not repeat it).
    const b = pactFootprint(ws(), 'b', { ...said, productCode: 'B-1' }, { asOf: ASOF }).assumptions
    expect(b.join(' ')).not.toMatch(/Not in this figure: the site's own energy bills/)
    expect(out.doc!.pcf.exemptedEmissionsDescription).toMatch(/^Every input in the saved recipe is counted\. Not in the recipe, so neither in the figure nor estimated: transport of the inputs to the plant, waste from the operations, .*consumables.*packaging.*\./)
    expect(out.doc!.comment).not.toMatch(/site's bills are characterised/)
  })

  it('the product report says it and lists the made part\'s recipe and the weights', () => {
    const r = productReport(ws(), 't', ASOF)
    expect(r.simulated).toMatch(/^SIMULATED/)
    expect(r.madeParts).toHaveLength(1)
    expect(r.restsOn).toHaveLength(2)
    expect(r.inventory.find((i) => i.input === 'Top')!.factorSource).toBe('made here by its own recipe (under Made parts): 12.0000 $ and 3.0000 kg CO2e per piece')
    expect(r.interpretation.dataQuality).toMatch(/SIMULATED, not from the company's records/)
  })
})

describe('the cost workbook keeps the product page\'s verdict (R4)', () => {
  const book = XLSX.read(costWorkbook(ws(), ASOF))
  const summary = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets.Summary, { header: 1, defval: null })

  it('a product whose carbon the page withholds has no number for it, with the reason, never 0', () => {
    const row = summary.find((r) => r[0] === 'Bare')!
    expect(row[4]).toBeNull()
    expect(String(row[12])).toMatch(/no number for carbon: No carbon counted: its one input has no factor/)
    expect(row[3]).toBe(1)
    // Its sheet: the step totals and the per-one row give no number either, the reason in the Note column.
    const sheet = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[String(row[11])], { header: 1, defval: null })
    expect(sheet.find((r) => r[0] === '10 Fit' || (r[0] !== null && String(r[0]).endsWith('Fit') && r[9] != null))![10]).toBeNull()
    const per = sheet.find((r) => r[0] === 'Per one')!
    expect([per[9], per[10], String(per[14])]).toEqual([1, null, expect.stringMatching(/no number for carbon/)])
  })

  it('says which products rest on simulated sources, and each sheet\'s line says the weight it rests on', () => {
    expect(String(summary[2][0])).toMatch(/^SIMULATED, not from the company's records: inputs of Table rest on simulated sources/)
    const sheet = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[book.SheetNames[1]], { header: 1, defval: null })
    const leg = sheet.find((r) => r[2] === 'Leg')!
    // A label that already says SIMULATED is not prefixed again.
    expect(String(leg[14])).toContain('weight 1.36 kg each (SIMULATED (test): a guess from a catalogue)')
  })
})

describe('a stated weight keeps its kind (R4)', () => {
  it('a simulated weight is stored as simulated; a person\'s typed one by default; an unknown kind is refused', () => {
    const w = ws()
    setWeight(w, { itemId: 'leg', value: '1.4', unit: 'kg', source: 'SIMULATED (test)', sourceKind: 'simulated' })
    // A stated weight is saved at once as the product's next version.
    expect(latestModel(w.products[0]).items.leg.weightSource?.kind).toBe('simulated')
    const w2 = ws()
    setWeight(w2, { itemId: 'leg', value: '1.4', unit: 'kg', source: 'weighed' })
    expect(latestModel(w2.products[0]).items.leg.weightSource?.kind).toBe('typed')
    expect(() => setWeight(ws(), { itemId: 'leg', value: '1.4', unit: 'kg', source: 'x', sourceKind: 'guess' })).toThrow(/one of: typed, record, published, proxy, simulated/)
  })

  it('a source prints its year when its label does not say it', () => {
    expect(sourceWords({ label: 'EIA Electric Power Monthly, industrial average', year: 2025 })).toBe('EIA Electric Power Monthly, industrial average, 2025')
    expect(sourceWords({ label: 'EPA eGRID 2023, US average', year: 2023 })).toBe('EPA eGRID 2023, US average')
  })
})
