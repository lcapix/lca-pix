/**
 * R4 (doc 14): a PACT footprint is checked against WBCSD's published schema (ajv, JSON Schema 2020-12, the bundled
 * openapi.yaml as schemas.json) and against its rules (the x-rule SHALL fields, the PCF sums its x-comment writes down,
 * packaging, CCS, secondary sources, AR6, the Methodology's 3% exemption); the primary data share is worked out as
 * Methodology 4.2.2 says. The report files (the product report PDF, the PACT PDF, the cost workbook) are made and open.
 * The model is a small paint per litre, as tests/lib/workspace/plausibility.test.ts builds it.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import yaml from 'js-yaml'
import * as XLSX from 'xlsx'
import schemas from '@/lib/workspace/pact/schemas.json'
import type { Item, Model } from '@/lib/model/types'
import type { Workspace } from '@/lib/workspace/types'
import { pactFootprint, pactRules, primaryDataShare, productReport, validatePact } from '@/lib/workspace/reports'
import { savedOrWhy } from '@/lib/workspace/products'
import { productReportPdf } from '@/lib/workspace/report-files'
import { pactPdf } from '@/lib/reports/pact-pdf'
import { costWorkbook } from '@/lib/reports/cost-xlsx'

const DIR = path.join(process.cwd(), 'lib', 'workspace', 'pact')
const src = { label: 'test record', kind: 'typed' as const }
const item = (over: Partial<Item>): Item => ({ id: 'x', name: 'X', category: 'material', prices: [], factors: [], ...over })

/** Paint per L, made 100 L at a time: binder (1 kg CO2e/L), pigment (3/kg), a can (0.5/piece, packaging), mixer time. */
const paint = (): Model => ({
  items: {
    paint: item({ id: 'paint', name: 'Paint', category: 'made', recipeId: 'r', densityKgPerL: '1.3', densitySource: src }),
    binder: item({ id: 'binder', name: 'Binder', prices: [{ value: '2', perUnit: 'L', source: src }], factors: [{ value: '1', perUnit: 'L', rule: 'industry', source: src }], densityKgPerL: '1.1', densitySource: src }),
    pigment: item({ id: 'pigment', name: 'Pigment', prices: [{ value: '5', perUnit: 'kg', source: src }], factors: [{ value: '3', perUnit: 'kg', rule: 'industry', source: src }] }),
    can: item({ id: 'can', name: 'Can', category: 'packaging', weightKg: '0.2', weightSource: src, prices: [{ value: '1', perUnit: 'piece', source: src }], factors: [{ value: '0.5', perUnit: 'piece', rule: 'industry', source: src }] }),
    mixer: item({ id: 'mixer', name: 'Mixer time', category: 'labour', prices: [{ value: '60', perUnit: 'h', source: src }] }),
  },
  recipes: {
    r: { id: 'r', itemId: 'paint', version: '1', baseQuantity: '100', unit: 'L', unallocated: [], operations: [
      { id: 'o', seq: 10, name: 'Mix', inputs: [
        { id: 'b', itemId: 'binder', label: 'Binder', kind: 'component', quantity: '60', unit: 'L', source: src },
        { id: 'p', itemId: 'pigment', label: 'Pigment', kind: 'component', quantity: '62', unit: 'kg', source: src },
        { id: 'c', itemId: 'can', label: 'Can', kind: 'component', quantity: '100', unit: 'piece', source: src },
        { id: 'm', itemId: 'mixer', label: 'Mixer time', kind: 'driver', quantity: '60', unit: 'min', source: src },
      ] },
    ] },
  },
})
const ws = (): Workspace => ({
  version: 1, company: { name: 'Test' }, files: [], library: {}, plan: { status: {} }, forecast: { years: 1, outlook: 'reference' }, memory: {}, site: {},
  products: [{ id: 'p', name: 'Paint', itemId: 'paint', versions: [{ version: 1, savedAt: '2026-12-01T00:00:00Z', note: '', model: paint() }], draft: [], positions: {}, files: [], answers: {} }],
})
const said = { fossilCarbonContent: '0', crossSectoralStandards: ['ISO14067'], ipccCharacterizationFactors: ['AR6'], productCode: 'P-1' }
const AT = { asOf: '2026-12-01', created: '2026-12-02T00:00:00Z' }

describe('the PACT schema LCAPIX checks against', () => {
  it("is the published openapi.yaml's components.schemas, unchanged (schemas.json is generated from it)", () => {
    const doc = yaml.load(readFileSync(path.join(DIR, 'openapi.yaml'), 'utf8')) as any
    expect((schemas as any).schemas).toEqual(doc.components.schemas)
    expect([(schemas as any).version, doc.info.version]).toEqual(['3.0.3', '3.0.3'])
  })
  it('is the same file the export oracle reads (tests/fixtures/standards)', () => {
    expect(readFileSync(path.join(DIR, 'openapi.yaml'), 'utf8')).toBe(readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'standards', 'pact-openapi-3.0.3.yaml'), 'utf8'))
  })
  it("passes WBCSD's own example, and says in words what breaks one", () => {
    const ex = JSON.parse(readFileSync(path.join(DIR, 'example-1.json'), 'utf8'))
    expect(validatePact(ex)).toEqual([])
    const bad = structuredClone(ex)
    delete bad.pcf.pcfExcludingBiogenicUptake
    bad.id = 'nope'
    expect(validatePact(bad)).toEqual(['ProductFootprint.id: "nope" is not a uuid', 'ProductFootprint.pcf: pcfExcludingBiogenicUptake is required'])
  })
  it("the rules catch what the schema does not: WBCSD's example (specVersion 3.0.0) states 0.384 but its parts add to 0.356", () => {
    const ex = JSON.parse(readFileSync(path.join(DIR, 'example-1.json'), 'utf8'))
    const failed = pactRules(ex).filter((c) => !c.pass).map((c) => c.name)
    expect(failed).toEqual(['SHALL ccsTechnologicalCO2CaptureIncluded', 'sum pcfExcludingBiogenicUptake', 'sum pcfIncludingBiogenicUptake', 'packaging'])
    expect(pactRules(ex).find((c) => c.name === 'sum pcfExcludingBiogenicUptake')?.said).toMatch(/is 0\.384, but its stated parts .* add to 0\.356$/)
  })
})

describe("a footprint LCAPIX makes", () => {
  it('is valid and passes every rule: 2.96 kg CO2e a litre, packaging 0.5 of it, sources listed, 0% primary data', () => {
    const out = pactFootprint(ws(), 'p', said, AT)
    expect([out.needs, out.errors]).toEqual([[], []])
    expect(out.checks.filter((c) => !c.pass)).toEqual([])
    const pcf = (out.doc as any).pcf
    // For 100 L: 60 L binder x 1 + 62 kg pigment x 3 + 100 cans x 0.5 = 296 kg CO2e, so 2.96 a litre; the cans 50, so 0.5.
    expect([pcf.pcfExcludingBiogenicUptake, pcf.pcfIncludingBiogenicUptake, pcf.fossilGhgEmissions, pcf.packagingEmissionsIncluded, pcf.packagingGhgEmissions]).toEqual(['2.96', '2.96', '2.96', true, '0.5'])
    expect([pcf.exemptedEmissionsPercent, pcf.ccsTechnologicalCO2CaptureIncluded, pcf.primaryDataShare]).toEqual(['0', false, '0'])
    expect(pcf.secondaryEmissionFactorSources).toEqual([{ name: 'test record', version: expect.any(String) }])
  })
  it('primary data share (4.2.2): each component 0%, as a published or industry factor is secondary (Table 9), weighted by its kg', () => {
    const res = savedOrWhy(ws().products[0], '2026-12-01').res!
    const pds = primaryDataShare(res)
    expect(pds.percent).toBe('0')
    expect(pds.components.map((c) => [c.label, c.kg, c.pds])).toEqual([['Binder', '0.6', '0'], ['Pigment', '1.86', '0'], ['Can', '0.5', '0']])
    expect(pds.components.every((c) => c.why.length > 0)).toBe(true)
  })
  it("where: none without a grid region; the United States from an eGRID subregion (the site keeps no state)", () => {
    expect(pactFootprint(ws(), 'p', said, AT).doc as any).not.toHaveProperty('pcf.geographyCountry')
    const w = ws()
    w.site.region = 'SRVC'
    const out = pactFootprint(w, 'p', said, AT)
    expect([(out.doc as any).pcf.geographyCountry, out.errors]).toEqual(['US', []])
    expect((out.doc as any).comment).toMatch(/where: the United States, from the site's grid region \(SRVC, an eGRID subregion\)/)
  })
  it('a figure changed by hand breaks the sum; packaging said not included with a figure breaks the packaging rule', () => {
    const doc = structuredClone(pactFootprint(ws(), 'p', said, AT).doc) as any
    doc.pcf.pcfExcludingBiogenicUptake = '3'
    expect(validatePact(doc)).toEqual([])
    expect(pactRules(doc).filter((c) => !c.pass).map((c) => c.name)).toEqual(['sum pcfExcludingBiogenicUptake'])
    const pack = structuredClone(pactFootprint(ws(), 'p', said, AT).doc) as any
    pack.pcf.packagingEmissionsIncluded = false
    expect(pactRules(pack).find((c) => c.name === 'packaging')).toMatchObject({ pass: false, said: expect.stringMatching(/MUST be undefined/) })
    expect(pactRules(pack, { secondaryUsed: false }).find((c) => c.name === 'secondary sources')?.pass).toBe(false)
  })
})

describe('the report files', () => {
  it('the product report and the PACT footprint as PDFs (Geist embedded), and the cost workbook with numbers stored as numbers', async () => {
    const w = ws()
    const report = await productReportPdf(productReport(w, 'p', '2026-12-01'), 'Test')
    const pact = await pactPdf(pactFootprint(w, 'p', said, AT))
    for (const b of [report, pact]) {
      expect(b.subarray(0, 5).toString()).toBe('%PDF-')
      expect(b.includes(Buffer.from('Geist'))).toBe(true)
    }
    const book = XLSX.read(costWorkbook(w, '2026-12-01'), { type: 'buffer' })
    expect(book.SheetNames).toEqual(['Summary', 'Paint'])
    const sum = XLSX.utils.sheet_to_json<any[]>(book.Sheets.Summary, { header: 1, blankrows: true })
    // Per litre: 60 L x $2 + 62 kg x $5 + 100 x $1 + 60 min at $60/h = $590 for 100 L, so $5.90; 2.96 kg CO2e.
    expect(sum[4].slice(0, 5)).toEqual(['Paint', 1, 'L', 5.9, 2.96])
    const rows = XLSX.utils.sheet_to_json<any[]>(book.Sheets.Paint, { header: 1 })
    expect(rows.find((r) => r[0] === 'Per one')?.slice(9, 11)).toEqual([5.9, 2.96])
    expect(rows.filter((r) => r[2] === 'Pigment').map((r) => [r[6], r[9], r[10]])).toEqual([[5, 3.1, 1.86]])
  })
})
