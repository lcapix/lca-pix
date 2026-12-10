/**
 * SAP (plan 08 P3): the OData pull against a stand-in for SAP's server (paging, changed since, the auth headers, SAP's
 * own error), the merge of repeated records by SAP's keys, and the plan's forced red on the SAP-layout corpus: drop one
 * routing operation and the product's cost falls by exactly that operation's quantity x rate.
 */
import { describe, expect, it, vi } from 'vitest'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import { pullEntity, sapConnectionFor, sapConnectionFromEnv, SapPullError, type SapConnection } from '@/lib/connectors/sap/pull'
import { parseOData, readSapDocument, sapDocument, sapKey } from '@/lib/connectors/sap/odata'
import { sapEntities, sapModel } from '@/lib/connectors/sap/model'
import { evaluate } from '@/lib/model/engine'

const SANDBOX: SapConnection = { baseUrl: 'https://sap.example.test/s4', auth: { kind: 'apiKey', key: 'k' }, client: '100' }

/** A server answering from pages it holds; it records every request it got. */
function server(answer: (url: URL) => { status?: number; body: unknown }) {
  const calls: Array<{ url: URL; headers: Record<string, string> }> = []
  const f = (async (u: string, init?: { headers?: Record<string, string> }) => {
    const url = new URL(u)
    calls.push({ url, headers: init?.headers ?? {} })
    const a = answer(url)
    return { ok: (a.status ?? 200) < 400, status: a.status ?? 200, text: async () => (typeof a.body === 'string' ? a.body : JSON.stringify(a.body)) }
  }) as unknown as typeof fetch
  return { f, calls }
}
const product = (n: number) => ({ __metadata: { type: 'API_PRODUCT_SRV.A_ProductType' }, Product: `M-${n}`, BaseUnit: 'PC' })

describe('the SAP pull', () => {
  it('pages by $top/$skip until a short page, changed since by the entity\'s own field, with the API key and client', async () => {
    const all = [1, 2, 3, 4, 5].map(product)
    const s = server((u) => { const skip = Number(u.searchParams.get('$skip') ?? 0), top = Number(u.searchParams.get('$top')); return { body: { d: { results: all.slice(skip, skip + top) } } } })
    const got = await pullEntity(SANDBOX, 'A_Product', { since: '2026-11-01', pageSize: 2, fetch: s.f })
    expect([got.records, got.pages, got.fileName]).toEqual([5, 3, 'API_PRODUCT_SRV.A_Product.changed-since-2026-11-01.json'])
    expect(s.calls[0].url.pathname).toBe('/s4/sap/opu/odata/sap/API_PRODUCT_SRV/A_Product')
    expect(Object.fromEntries(s.calls[0].url.searchParams)).toEqual({ $format: 'json', $top: '2', $filter: "LastChangeDateTime ge datetimeoffset'2026-11-01T00:00:00Z'", 'sap-client': '100' })
    expect(s.calls.map((c) => c.url.searchParams.get('$skip'))).toEqual([null, '2', '4'])
    expect(s.calls[0].headers.APIKey).toBe('k')
    // What it writes is the document a person could drop: the reader states it like an extract.
    const doc = sapDocument(got.document)!
    expect([doc.entity, doc.records.length]).toEqual(['A_Product', 5])
  })

  it('follows a server\'s own next link, and an Edm.DateTime field gets a datetime literal', async () => {
    const s = server((u) => u.searchParams.get('$skiptoken')
      ? { body: { d: { results: [{ __metadata: { type: 'API_BILL_OF_MATERIAL_SRV.A_BillOfMaterialItemType' }, BillOfMaterialItemUUID: 'b' }] } } }
      : { body: { d: { results: [{ BillOfMaterialItemUUID: 'a' }], __next: 'https://sap.example.test/s4/sap/opu/odata/sap/API_BILL_OF_MATERIAL_SRV/A_BillOfMaterialItem?$skiptoken=1' } } })
    const got = await pullEntity({ ...SANDBOX, auth: { kind: 'basic', user: 'COMM_USER', password: 'p' } }, 'A_BillOfMaterialItem', { since: '2026-10-01', fetch: s.f })
    expect([got.records, got.pages]).toEqual([2, 2])
    expect(s.calls[0].url.searchParams.get('$filter')).toBe("BOMItemLastChangeDate ge datetime'2026-10-01T00:00:00'")
    expect(s.calls[0].headers.Authorization).toBe(`Basic ${Buffer.from('COMM_USER:p').toString('base64')}`)
    // A record the server sent without its type gets it, so the reader knows it.
    expect(sapDocument(got.document)?.records.map((r) => r.BillOfMaterialItemUUID)).toEqual(['a', 'b'])
  })

  it('the v4 work-centre service needs its path; with it, v4 paging and an unquoted date', async () => {
    await expect(pullEntity(SANDBOX, 'WorkCenterHeader', { fetch: server(() => ({ body: {} })).f })).rejects.toThrow(/SAP_PATH_WorkCenterHeader/)
    const s = server((u) => u.searchParams.get('$skiptoken')
      ? { body: { '@odata.context': '$metadata#WorkCenterHeader', value: [{ WorkCenterInternalID: '2' }] } }
      : { body: { '@odata.context': '$metadata#WorkCenterHeader', value: [{ WorkCenterInternalID: '1' }], '@odata.nextLink': 'WorkCenterHeader?$skiptoken=x' } })
    const got = await pullEntity({ ...SANDBOX, paths: { WorkCenterHeader: '/sap/opu/odata4/sap/api_workcenter/srvd_a2x/sap/workcenter/0001/WorkCenterHeader' } }, 'WorkCenterHeader', { since: '2026-11-01', fetch: s.f })
    expect([got.records, got.pages]).toEqual([2, 2])
    expect(s.calls[0].url.searchParams.get('$filter')).toBe('WorkCenterLastChangeDateTime ge 2026-11-01T00:00:00Z')
    expect(s.calls[0].url.searchParams.has('$format')).toBe(false)
    expect(sapDocument(got.document)?.entity).toBe('WorkCenterHeader')
  })

  it('an entity with no change field is pulled whole; SAP\'s own refusal comes back in its words', async () => {
    const s = server(() => ({ body: { d: { results: [] } } }))
    const got = await pullEntity(SANDBOX, 'A_ProductDescription', { since: '2026-11-01', fetch: s.f })
    expect([got.since, s.calls[0].url.searchParams.has('$filter'), got.fileName]).toEqual([null, false, 'API_PRODUCT_SRV.A_ProductDescription.json'])
    const no = server(() => ({ status: 403, body: { error: { code: 'X', message: { lang: 'en', value: 'No authorization for API_PRODUCT_SRV' } } } }))
    const e = await pullEntity(SANDBOX, 'A_Product', { fetch: no.f }).catch((x) => x)
    expect(e).toBeInstanceOf(SapPullError)
    expect([e.status, e.message]).toEqual([403, 'A_Product: SAP answered 403: No authorization for API_PRODUCT_SRV'])
    await expect(pullEntity(SANDBOX, 'MARA', { fetch: s.f })).rejects.toThrow(/not an SAP entity/)
  })

  it('orders come from a date on their planned start; master data ignores it and is pulled whole', async () => {
    const s = server(() => ({ body: { d: { results: [] } } }))
    const orders = await pullEntity(SANDBOX, 'A_ProductionOrder_2', { from: '2025-11-19', since: '2026-11-01', fetch: s.f })
    // Orders have no usable change field, so only the window applies.
    expect(s.calls[0].url.searchParams.get('$filter')).toBe("MfgOrderPlannedStartDate ge datetime'2025-11-19T00:00:00'")
    expect([orders.from, orders.since, orders.fileName]).toEqual(['2025-11-19', null, 'API_PRODUCTION_ORDER_2_SRV.A_ProductionOrder_2.from-2025-11-19.json'])
    const bom = await pullEntity(SANDBOX, 'A_BillOfMaterial', { from: '2025-11-19', fetch: s.f })
    expect([s.calls[1].url.searchParams.has('$filter'), bom.from, bom.fileName]).toEqual([false, null, 'API_BILL_OF_MATERIAL_SRV.A_BillOfMaterial.json'])
    // Both on one entity are joined: a product changed since a date (no window on products, so the change field only).
    await pullEntity(SANDBOX, 'A_Product', { from: '2025-11-19', since: '2026-11-01', fetch: s.f })
    expect(s.calls[2].url.searchParams.get('$filter')).toBe("LastChangeDateTime ge datetimeoffset'2026-11-01T00:00:00Z'")
    await expect(pullEntity(SANDBOX, 'A_ProductionOrder_2', { from: '19/11/2025', fetch: s.f })).rejects.toThrow(/YYYY-MM-DD/)
  })

  it('the connection comes from the company\'s secrets, or not at all', () => {
    expect(sapConnectionFromEnv({})).toBeNull()
    expect(sapConnectionFromEnv({ SAP_BASE_URL: 'https://x' })).toBeNull()
    expect(sapConnectionFromEnv({ SAP_BASE_URL: 'https://x/', SAP_USER: 'U', SAP_PASSWORD: 'P', SAP_CLIENT: '100', SAP_PATH_WorkCenterHeader: '/wc' }))
      .toEqual({ baseUrl: 'https://x', auth: { kind: 'basic', user: 'U', password: 'P' }, client: '100', paths: { WorkCenterHeader: '/wc' } })
  })

  // R6.9 (doc 15 gap 1): the deployment's one connection belongs to the one company SAP_ORG_ID names.
  it('the connection serves only the company SAP_ORG_ID names; in production, unnamed, it serves none', () => {
    const sap = { SAP_BASE_URL: 'https://x', SAP_API_KEY: 'k' }
    expect(sapConnectionFor(7, { ...sap, SAP_ORG_ID: '7' })?.baseUrl).toBe('https://x')
    expect(sapConnectionFor(8, { ...sap, SAP_ORG_ID: '7' })).toBeNull()
    expect(sapConnectionFor(7, { ...sap, SAP_ORG_ID: '7', NODE_ENV: 'production' })?.baseUrl).toBe('https://x')
    for (const bad of ['07', '7a', '-7', '0']) expect(sapConnectionFor(7, { ...sap, SAP_ORG_ID: bad })).toBeNull()
    // An empty SAP_ORG_ID= line is no setting at all (as an env file writes it).
    expect(sapConnectionFor(7, { ...sap, SAP_ORG_ID: ' ', NODE_ENV: 'development' })?.baseUrl).toBe('https://x')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(sapConnectionFor(7, { ...sap, NODE_ENV: 'production' })).toBeNull()
    expect(sapConnectionFor(8, { ...sap, NODE_ENV: 'production' })).toBeNull()
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
    // Outside production, unnamed, it serves every company (local demos against the API sandbox).
    expect(sapConnectionFor(9, { ...sap, NODE_ENV: 'development' })?.baseUrl).toBe('https://x')
    expect(sapConnectionFor(9, { SAP_ORG_ID: '9' })).toBeNull()
  })
})

describe("SAP's value-less fields", () => {
  // As the S/4HANA Cloud sandbox answered A_BillOfMaterialItem (Stage Z, 2026-11-19): a field with nothing after its colon.
  const raw = (n: number) => `{"d":{"results":[${Array.from({ length: n }, (_, i) => `{"__metadata":{"type":"API_BILL_OF_MATERIAL_SRV.A_BillOfMaterialItemType"},"BillOfMaterialItemUUID":"u${i}","ComponentDescription":"Bolt, M8: zinc","FixedQuantity":,"IsSubItem":false,"Note":}`).join(',')}]}}`

  it('are read as no value, counted by field, in a pull; text inside a string is left as it is', async () => {
    const s = server(() => ({ body: raw(3) }))
    const got = await pullEntity(SANDBOX, 'A_BillOfMaterialItem', { fetch: s.f })
    expect([got.records, got.empties]).toEqual([3, { FixedQuantity: 3, Note: 3 }])
    const rec = (got.document as any).d.results[1]
    expect([rec.FixedQuantity, rec.Note, rec.ComponentDescription, rec.IsSubItem]).toEqual([null, null, 'Bolt, M8: zinc', false])
    // What the pull writes is JSON again, and reads as SAP's entity.
    expect(sapDocument(JSON.parse(JSON.stringify(got.document)))?.records.length).toBe(3)
  })

  it('only an OData answer is repaired, and only its value-less fields (forced red: anything else stays unread)', () => {
    expect(parseOData(raw(1))?.empties).toEqual({ FixedQuantity: 1, Note: 1 })
    expect(parseOData('{"d":{"results":[{"A":1,,"B":2}]}}')).toBeNull()
    expect(parseOData('{"rows":[{"A":,"B":2}]}')).toBeNull()
    expect(parseOData('{"d":{"results":[]}}')).toEqual({ doc: { d: { results: [] } }, empties: {} })
  })
})

describe('records seen again', () => {
  const result = (entity: string, records: Array<Record<string, unknown>>, file: string) => ({ read: readSapDocument({ service: 'S', entity, records }, file) }) as any
  it('replace the earlier ones by SAP\'s key, in place; a BOM item without its UUID is keyed by its business key', () => {
    const e = sapEntities([
      result('A_Product', [{ Product: 'M-1', NetWeight: '1' }, { Product: 'M-2', NetWeight: '2' }], 'full.json'),
      result('A_Product', [{ Product: 'M-1', NetWeight: '1.5' }], 'changed.json'),
      result('A_BillOfMaterialItem', [{ BillOfMaterial: '1', BillOfMaterialVariant: '1', Material: 'T', Plant: 'P', BillOfMaterialItemNodeNumber: '1', BillOfMaterialItemQuantity: '2' }], 'bom.json'),
      result('A_BillOfMaterialItem', [{ BillOfMaterial: '1', BillOfMaterialVariant: '1', Material: 'T', Plant: 'P', BillOfMaterialItemNodeNumber: '1', BillOfMaterialItemQuantity: '3' }], 'bom-again.json'),
    ])
    expect(e.A_Product.map((l) => [l.fields.Product, l.fields.NetWeight])).toEqual([['M-1', '1.5'], ['M-2', '2']])
    expect(e.A_BillOfMaterialItem.map((l) => l.fields.BillOfMaterialItemQuantity)).toEqual(['3'])
    expect(sapKey('A_BillOfMaterialItem', { BillOfMaterialItemUUID: 'u', BillOfMaterial: '1' })).toBe('BillOfMaterialItemUUID=u')
    expect(sapKey('A_Product', {})).toBeNull()
  })
})

describe('which BOM makes a product', () => {
  // As SAP keeps them (the sandbox's shape, Stage Z 2026-11-19): a BOM per plant and usage, and a BOM number that is
  // unique only within its category, so an equipment BOM can carry the same number as a material BOM.
  const result = (entity: string, records: Array<Record<string, unknown>>) => ({ read: readSapDocument({ service: 'S', entity, records }, `${entity}.json`) }) as any
  const head = (bom: string, plant: string, usage: string) => ({ BillOfMaterial: bom, BillOfMaterialCategory: 'M', BillOfMaterialVariant: '1', BillOfMaterialVersion: '', Material: 'FG', Plant: plant, BillOfMaterialVariantUsage: usage, BOMHeaderQuantityInBaseUnit: '1', BOMHeaderBaseUnit: 'PC' })
  const item = (cat: string, bom: string, node: string, comp: string, end = '/Date(253402214400000)/', qty = '2') => ({ BillOfMaterialItemUUID: `${cat}${bom}${node}`, BillOfMaterialCategory: cat, BillOfMaterial: bom, BillOfMaterialVariant: '1', BillOfMaterialVersion: '', BillOfMaterialItemNodeNumber: node, BillOfMaterialComponent: comp, BillOfMaterialItemQuantity: qty, BillOfMaterialItemUnit: 'PC', BillOfMaterialItemCategory: 'L', ValidityStartDate: '/Date(1136073600000)/', ValidityEndDate: end })
  const build = (assigned: string) => sapModel(sapEntities([
    result('A_BillOfMaterial', [head('00000076', '', '2'), head('00000001', '1010', '1'), head('00000010', '1710', '1')]),
    result('A_BillOfMaterialItem', [
      item('M', '00000001', '1', 'RM1'), item('E', '00000001', '1', 'SPARE'), item('M', '00000001', '2', 'OLD', '/Date(1262217600000)/'),
      item('M', '00000010', '1', 'RM2'), item('M', '00000010', '2', 'BYPRODUCT', undefined, '-0.5'), item('M', '00000010', '3', 'FG'), item('M', '00000076', '1', 'DESIGN'),
    ]),
    result('ProductionRoutingMatlAssgmt', [{ Product: 'FG', Plant: assigned, ProductionRoutingGroup: 'G', ProductionRouting: '1' }]),
    // As the sandbox values Bike R10's first part: at its plant, and at a company-level area at another price.
    result('A_ProductValuation', [
      { Product: 'RM2', ValuationArea: '1710', StandardPrice: '0.10', PriceUnitQty: '1', Currency: 'USD' },
      { Product: 'RM2', ValuationArea: 'US10', StandardPrice: '1.00', PriceUnitQty: '1', Currency: 'USD' },
      { Product: 'RM1', ValuationArea: 'US10', StandardPrice: '2.00', PriceUnitQty: '1', Currency: 'USD' },
      { Product: 'FG', ValuationArea: '1010', StandardPrice: '9.00', PriceUnitQty: '1', Currency: 'USD' },
      { Product: 'FG', ValuationArea: '1710', StandardPrice: '7.00', PriceUnitQty: '1', Currency: 'USD' },
    ]),
  ]))
  const inputs = (m: ReturnType<typeof build>) => Object.values(m.model.recipes).flatMap((r: any) => r.operations.flatMap((o: any) => o.inputs.map((i: any) => i.itemId)))

  it('one production BOM, in the plant whose routing makes it; an equipment BOM of the same number and an ended item stay out', () => {
    const m = build('1710')
    expect([Object.keys(m.model.recipes), inputs(m)]).toEqual([['FG-bom00000010'], ['RM2']])
    // A negative quantity is given back (a by-product): named, never an input (the books refuse a negative input).
    expect(m.notes.join(' | ')).toMatch(/FG BOM 00000010 item 2 \(BYPRODUCT\) is -0.5 PC: given back by the process, not counted as an input/)
    // Priced at the plant whose BOM uses it, whatever order SAP lists the valuations in; the other price is named.
    expect([m.model.items.RM2.prices[0].value, m.standardPrices.FG.value, m.plants.FG]).toEqual(['0.1', '7', '1710'])
    expect(m.notes.join(' | ')).toMatch(/RM2 is priced at valuation area 1710 \(0.1\); its other standard prices: US10 1/)
    // A recursive item (FG in FG's own BOM) is named, not opened into itself.
    expect(m.notes.join(' | ')).toMatch(/FG BOM 00000010 item 3 is FG itself \(a recursive item\): named, not counted/)
    const at1010 = build('1010')
    // Forced red: before the BOM key had its category, the equipment BOM's item 1 was this BOM's item 1 too ("counted twice").
    expect([Object.keys(at1010.model.recipes), inputs(at1010)]).toEqual([['FG-bom00000001'], ['RM1']])
    expect(at1010.notes.join(' | ')).toMatch(/FG: BOM 00000001\/1 plant 1010 usage 1 is modelled; its other BOMs are named, not counted: 00000076\/1 usage 2; 00000010\/1 plant 1710 usage 1/)
    expect(at1010.notes.join(' | ')).toMatch(/FG BOM 00000001 item 2 is valid 2006-01-01 to 2009-12-31: not in the BOM today/)
    // No valuation at the BOM's plant: the material's own is used, and said.
    expect([at1010.model.items.RM1.prices[0].value, at1010.standardPrices.FG.value]).toEqual(['2', '9'])
    expect(at1010.notes.join(' | ')).toMatch(/RM1 has no standard price at plant 1010, where its BOMs use it: valuation area US10's \(2\) is used/)
  })
})

describe('a BOM number SAP shares across materials and plants (MOD-1)', () => {
  // As the sandbox keeps FIN228's BOM: one BOM number assigned to several materials and plants, each item line naming
  // the material and plant whose BOM it belongs to. Each line counts once, in its own material's BOM.
  const result = (entity: string, records: Array<Record<string, unknown>>) => ({ read: readSapDocument({ service: 'S', entity, records }, `${entity}.json`) }) as any
  const head = (material: string, plant: string) => ({ BillOfMaterial: '00000099', BillOfMaterialCategory: 'M', BillOfMaterialVariant: '1', BillOfMaterialVersion: '', Material: material, Plant: plant, BillOfMaterialVariantUsage: '1', BOMHeaderQuantityInBaseUnit: '1', BOMHeaderBaseUnit: 'PC' })
  const item = (material: string, plant: string, node: string, comp: string) => ({ BillOfMaterialItemUUID: `${material}${plant}${node}`, BillOfMaterialCategory: 'M', BillOfMaterial: '00000099', BillOfMaterialVariant: '1', BillOfMaterialVersion: '', BillOfMaterialItemNodeNumber: node, BillOfMaterialComponent: comp, BillOfMaterialItemQuantity: '1', BillOfMaterialItemUnit: 'PC', BillOfMaterialItemCategory: 'L', Material: material, Plant: plant, ValidityStartDate: '/Date(1136073600000)/', ValidityEndDate: '/Date(253402214400000)/' })
  const m = sapModel(sapEntities([
    result('A_BillOfMaterial', [head('FIN-A', '1710'), head('FIN-B', '1710'), head('FIN-C', '1010')]),
    result('A_BillOfMaterialItem', [item('FIN-A', '1710', '1', 'PART-1'), item('FIN-A', '1710', '2', 'PART-2'), item('FIN-B', '1710', '1', 'PART-3'), item('FIN-C', '1010', '1', 'PART-4')]),
  ]))
  const parts = (material: string) => Object.values(m.model.recipes).filter((r: any) => r.id.startsWith(`${material}-`)).flatMap((r: any) => r.operations.flatMap((o: any) => o.inputs.map((i: any) => i.itemId)))

  it("each item line counts once, in its own material and plant's BOM (forced red: by BOM number alone, FIN-A took all four)", () => {
    expect([parts('FIN-A'), parts('FIN-B'), parts('FIN-C')]).toEqual([['PART-1', 'PART-2'], ['PART-3'], ['PART-4']])
  })

  // As the sandbox keeps FG228's BOM 00000265 at plant 1010 (pulled 2026-12-01): no material or plant on the lines, and
  // SG21 under item 0010 three of its nine times, identical but for node number, UUID, creation date and change count.
  const sandboxLine = (node: string, created: string, over: Record<string, unknown> = {}) => ({
    BillOfMaterialItemUUID: `uuid-${node}`, BillOfMaterialCategory: 'M', BillOfMaterial: '00000265', BillOfMaterialVariant: '1', BillOfMaterialVersion: '', BillOfMaterialItemNodeNumber: node,
    BillOfMaterialItemNumber: '0010', BillOfMaterialComponent: 'SG21', BillOfMaterialItemQuantity: '100', BillOfMaterialItemUnit: 'PC', BillOfMaterialItemCategory: 'L', EngineeringChangeDocument: '',
    ValidityStartDate: '/Date(1167609600000)/', ValidityEndDate: '/Date(253402214400000)/', BOMItemRecordCreationDate: `/Date(${created})/`, BOMItemInternalChangeCount: node, ...over,
  })
  const fg228 = (lines: Array<Record<string, unknown>>) => sapModel(sapEntities([
    result('A_BillOfMaterial', [{ BillOfMaterial: '00000265', BillOfMaterialCategory: 'M', BillOfMaterialVariant: '1', BillOfMaterialVersion: '', Material: 'FG228', Plant: '1010', BillOfMaterialVariantUsage: '1', BOMHeaderQuantityInBaseUnit: '100', BOMHeaderBaseUnit: 'PC' }]),
    result('A_BillOfMaterialItem', lines),
  ]))
  const sg21 = (m: ReturnType<typeof fg228>) => Object.values(m.model.recipes).flatMap((r: any) => r.operations.flatMap((o: any) => o.inputs)).filter((i: any) => i.itemId === 'SG21')

  it("SAP's exact copies of a line count once, the latest created kept and said in the notes (forced red: three times)", () => {
    const m = fg228([sandboxLine('1', '1533513600000'), sandboxLine('28', '1535068800000'), sandboxLine('10', '1533600000000')])
    expect(sg21(m).map((i: any) => [i.id, i.quantity])).toEqual([['FG228-bom00000265-item28', '100']])
    expect(m.notes).toContain("FG228 BOM 00000265: SAP lists SG21 3 times under item 0010 with identical quantity (100 PC); counted once, as SAP's own standard cost does")
  })

  it('lines sharing an item number that differ in any business field are all kept, and the BOM is flagged: nothing is guessed', () => {
    const m = fg228([sandboxLine('1', '1533513600000'), sandboxLine('28', '1535068800000', { BillOfMaterialItemQuantity: '200' })])
    expect(sg21(m).map((i: any) => i.quantity)).toEqual(['100', '200'])
    expect(m.notes).toContain('FG228 BOM 00000265 is flagged: item 0010 appears 2 times with different quantities; every line is counted, so check the BOM in SAP')
  })
})

const DIR = path.join(process.env.ANSWERS_CORPUS_DIR ?? path.resolve(process.cwd(), '..', 'corpus'), 'sap-converted')
describe.skipIf(!existsSync(DIR))('forced red (plan 08 P3): one routing operation dropped from the extract', () => {
  const load = (drop?: (entity: string, r: Record<string, unknown>) => boolean) => {
    const results = readdirSync(DIR).filter((f) => f.endsWith('.json')).sort().map((f) => {
      const d = sapDocument(JSON.parse(readFileSync(path.join(DIR, f), 'utf8')))!
      return { read: readSapDocument({ ...d, records: d.records.filter((r) => !drop?.(d.entity, r)) }, f) } as any
    })
    const { model } = sapModel(sapEntities(results))
    // The person's rates (as HP12 sets them from Odoo's work_centers.csv).
    for (const [id, v] of [['wc-00000001', '33.56'], ['wc-00000002', '31.34']]) model.items[id].prices = [{ value: v, perUnit: 'h', source: { label: 'rate card', kind: 'typed' } }]
    return model
  }
  it("the Table's cost falls by exactly that operation's minutes / 60 x its centre's rate", () => {
    const table = 'FURN_9666'
    const before = new Decimal(evaluate(load(), table, { asOf: '2026-11-18' }).cost)
    expect(before.toFixed(2)).toBe('223.68')
    // The Table's own routing (its material assignment), and its first operation with a standard value, from the raw records.
    const raw = (f: string) => sapDocument(JSON.parse(readFileSync(path.join(DIR, f), 'utf8')))!.records
    const a = raw('API_PRODUCTION_ROUTING.ProductionRoutingMatlAssgmt.json').find((r) => r.Product === table)!
    const op = raw('API_PRODUCTION_ROUTING.ProductionRoutingOperation.json')
      .find((r) => r.ProductionRoutingGroup === a.ProductionRoutingGroup && r.ProductionRouting === a.ProductionRouting && Number(r.StandardWorkQuantity1) > 0)!
    const same = (r: Record<string, unknown>) => (['ProductionRoutingGroup', 'ProductionRouting', 'ProductionRoutingOpIntID'] as const).every((k) => r[k] === op[k])
    const after = new Decimal(evaluate(load((entity, r) => entity === 'ProductionRoutingOperation' && same(r)), table, { asOf: '2026-11-18' }).cost)
    const rate = { '00000001': '33.56', '00000002': '31.34' }[String(op.WorkCenterInternalID)]!
    expect(op.StandardWorkQuantityUnit1).toBe('MIN')
    expect(before.minus(after).toFixed(4)).toBe(new Decimal(String(op.StandardWorkQuantity1)).div(String(op.OperationReferenceQuantity)).div(60).times(rate).toFixed(4))
    expect(after.lt(before)).toBe(true)
  })
})

describe('setup, once per production lot', () => {
  // Bike R10's routing as the sandbox holds it (Stage Z, 2026-11-19): per 100 PC, standard values 30 MIN setup, 60 MIN
  // machine and 30 MIN labour, at a centre on SAP's key SAP1 (setup formula SAP001). SAP costs the bike at a lot of 100.
  const result = (entity: string, records: Array<Record<string, unknown>>) => ({ read: readSapDocument({ service: 'S', entity, records }, `${entity}.json`) }) as any
  const build = (o: { key?: string; lot?: string }) => sapModel(sapEntities([
    result('A_BillOfMaterial', [{ BillOfMaterial: '00000037', BillOfMaterialCategory: 'M', BillOfMaterialVariant: '1', Material: 'FG', Plant: '1710', BillOfMaterialVariantUsage: '1', BOMHeaderQuantityInBaseUnit: '1', BOMHeaderBaseUnit: 'PC' }]),
    result('ProductionRoutingMatlAssgmt', [{ Product: 'FG', Plant: '1710', ProductionRoutingGroup: 'G', ProductionRouting: '1' }]),
    result('ProductionRoutingOperation', [{ ProductionRoutingGroup: 'G', ProductionRouting: '1', ProductionRoutingOpIntID: '1', Operation: '0010', OperationText: 'Assembly', WorkCenterInternalID: 'W1', OperationReferenceQuantity: '100', OperationUnit: 'PC',
      StandardWorkQuantity1: '30', StandardWorkQuantityUnit1: 'MIN', StandardWorkQuantity2: '60', StandardWorkQuantityUnit2: 'MIN', StandardWorkQuantity3: '30', StandardWorkQuantityUnit3: 'MIN' }]),
    result('WorkCenterHeader', [{ WorkCenterInternalID: 'W1', WorkCenterTypeCode: 'A', WorkCenter: 'ASM', WorkCenterDesc: 'Assembly (R10)', Plant: '1710', StandardWorkFormulaParamGroup: o.key ?? 'SAP1', WrkCtrSetupSchedgFmla: 'SAP001' }]),
    ...(o.lot ? [result('A_ProductPlantCosting', [{ Product: 'FG', Plant: '1710', CostingLotSize: o.lot, BaseUnit: 'PC' }, { Product: 'FG', Plant: '1010', CostingLotSize: '7', BaseUnit: 'PC' }])] : []),
  ]))
  const minutes = (m: ReturnType<typeof build>) => m.model.recipes['FG-bom00000037'].operations[0].inputs.map((i: any) => `${i.id.split('-').at(-1)}:${i.quantity}`)

  it('is spread over the costing lot size at the BOM\'s plant; machine and labour stay per the reference quantity', () => {
    // 30 / 50 = 0.6 min of setup a piece; 60 / 100 = 0.6 machine; 30 / 100 = 0.3 labour: 1.5 min a piece.
    expect(minutes(build({ lot: '50' }))).toEqual(['sv1:0.6', 'sv2:0.6', 'sv3:0.3'])
    // At a lot of 100 (Bike R10's), the setup a piece is what the reference quantity gave: 0.3, the bike's cost unchanged.
    expect(minutes(build({ lot: '100' }))).toEqual(['sv1:0.3', 'sv2:0.6', 'sv3:0.3'])
    const inputs = build({ lot: '50' }).model.recipes['FG-bom00000037'].operations[0].inputs
    // LANG-6: each row named by what SAP1 says the value is, not three rows of one name.
    expect(inputs.map((i: any) => i.label)).toEqual(['Assembly (R10) setup', 'Assembly (R10) machine time', 'Assembly (R10) labour time'])
    // LANG-1: the source in plain words; the file and the record's place in it are behind the link, never in the words.
    expect(inputs[0].source.label).toBe('SAP routing of FG, operation 0010 at Assembly (R10): setup 30 MIN per production lot, spread over the costing lot size of 50 at plant 1710')
    expect(inputs[0].source.url).toBe(`/w/records?file=${encodeURIComponent('ProductionRoutingOperation.json')}&record=${encodeURIComponent('ProductionRoutingOperation.json ProductionRoutingOperation[0]')}`)
    expect(inputs.every((i: any) => !/\[\d+\]/.test(i.source.label))).toBe(true)
  })

  it('is named, not counted, where SAP states no lot size; a company\'s own key is counted per the reference quantity and named', () => {
    const none = build({})
    expect(minutes(none)).toEqual(['sv2:0.6', 'sv3:0.3'])
    expect(none.notes.join(' | ')).toMatch(/FG operation 0010 at Assembly \(R10\): its setup, 30 MIN per production lot \(standard value key SAP1\), is not counted: SAP states no costing lot size for FG at plant 1710/)
    const own = build({ key: 'YBP1', lot: '50' })
    expect(minutes(own)).toEqual(['sv1:0.3', 'sv2:0.6', 'sv3:0.3'])
    // A company's own key: SAP does not say which value is setup, so each is named by its number.
    expect(own.model.recipes['FG-bom00000037'].operations[0].inputs.map((i: any) => i.label)).toEqual(['Assembly (R10) time (standard value 1)', 'Assembly (R10) time (standard value 2)', 'Assembly (R10) time (standard value 3)'])
    expect(own.notes.join(' | ')).toMatch(/standard value key YBP1 is the company's own, so each standard value is counted per 100 PC/)
  })
})

describe('a product that cannot be computed', () => {
  // Two recipes that make each other (a loop no single BOM shows): the lists go on without the product and say why.
  it('is named with why in the ties and the report catalogue, and the other products still answer', async () => {
    const { ties } = await import('@/lib/workspace/records')
    const { reportCatalogue } = await import('@/lib/workspace/reports')
    const src = { label: 'test', kind: 'record' as const }
    const item = (id: string, recipeId?: string) => ({ id, name: id, category: recipeId ? 'made' as const : 'part' as const, ...(recipeId ? { recipeId } : {}), prices: recipeId ? [] : [{ value: '2', perUnit: 'piece', source: src }], factors: [] })
    const recipe = (id: string, itemId: string, comp: string) => ({ id, itemId, version: id, baseQuantity: '1', operations: [{ id: `${id}-op`, seq: 10, name: 'op', inputs: [{ id: `${id}-i`, itemId: comp, label: comp, kind: 'component' as const, quantity: '1', unit: 'piece', source: src }] }], unallocated: [] })
    const product = (id: string, model: any) => ({ id, name: id, itemId: id, files: [], positions: {}, draft: [], answers: {}, versions: [{ version: 1, savedAt: '2026-11-19', note: 'test', model }] })
    const loop = { items: { X: item('X', 'rX'), Y: item('Y', 'rY') }, recipes: { rX: recipe('rX', 'X', 'Y'), rY: recipe('rY', 'Y', 'X') } }
    const fine = { items: { OK: item('OK', 'rOK'), P: item('P') }, recipes: { rOK: recipe('rOK', 'OK', 'P') } }
    const ws: any = { company: { name: 'Test' }, files: [], library: {}, site: {}, plan: {}, forecast: {}, products: [product('X', loop), product('OK', fine)] }
    const t = ties(ws)
    expect(t.items.map((i: any) => [i.item, i.model, i.basis.slice(0, 22)])).toEqual([['X', null, 'cannot be computed: re'], ['OK', '2.0000', 'no separate record of ']])
    const cat = reportCatalogue(ws).filter((e) => e.id.startsWith('product:'))
    // OK answers its cost; its one part P carries no carbon, so nothing is counted for carbon: that figure fails and is
    // not shown (CHK-1, G3-3), and its report waits on a factor rather than stating a share left out at export.
    expect(cat.map((e) => [e.id, e.ready, !!e.stateable])).toEqual([['product:X', false, false], ['product:OK', false, false]])
    expect(cat[1].needs[0]).toBe('No carbon counted: its one input has no factor, so no carbon is shown.')
    expect(cat[0].needs[0]).toMatch(/^it cannot be computed: recipe r[XY] makes itself/)
  })
})
