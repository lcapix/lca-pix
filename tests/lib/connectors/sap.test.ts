/**
 * SAP (plan 08 P3): the OData pull against a stand-in for SAP's server (paging, changed since, the auth headers, SAP's
 * own error), the merge of repeated records by SAP's keys, and the plan's forced red on the SAP-layout corpus: drop one
 * routing operation and the product's cost falls by exactly that operation's quantity x rate.
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import { pullEntity, sapConnectionFromEnv, SapPullError, type SapConnection } from '@/lib/connectors/sap/pull'
import { readSapDocument, sapDocument, sapKey } from '@/lib/connectors/sap/odata'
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
    return { ok: (a.status ?? 200) < 400, status: a.status ?? 200, text: async () => JSON.stringify(a.body) }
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

  it('the connection comes from the company\'s secrets, or not at all', () => {
    expect(sapConnectionFromEnv({})).toBeNull()
    expect(sapConnectionFromEnv({ SAP_BASE_URL: 'https://x' })).toBeNull()
    expect(sapConnectionFromEnv({ SAP_BASE_URL: 'https://x/', SAP_USER: 'U', SAP_PASSWORD: 'P', SAP_CLIENT: '100', SAP_PATH_WorkCenterHeader: '/wc' }))
      .toEqual({ baseUrl: 'https://x', auth: { kind: 'basic', user: 'U', password: 'P' }, client: '100', paths: { WorkCenterHeader: '/wc' } })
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
