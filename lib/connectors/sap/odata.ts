/**
 * SAP S/4HANA by its public OData APIs (plan 08, P3): which entities we read, what each becomes, and how a document of
 * them is read. Field names are SAP's own, as SAP's Cloud SDK client packages declare them (@sap/cloud-sdk-vdm-*,
 * 2.1.0, generated from the services' metadata; checked 2026-11-18):
 *
 *   service (OData)                 entity                         becomes (intake kind)      fields read
 *   API_PRODUCT_SRV (v2)            A_Product                      item_master                Product, ProductType, BaseUnit, GrossWeight, NetWeight, WeightUnit, ProductGroup
 *                                   A_ProductDescription           item_master                Product, Language, ProductDescription
 *                                   A_ProductValuation             item_master                Product, ValuationArea, StandardPrice, PriceUnitQty, MovingAveragePrice, InventoryValuationProcedure, Currency
 *                                   A_ProductPlantCosting          item_master                Product, Plant, CostingLotSize, BaseUnit (the lot SAP's standard cost spreads a setup over; read from the sandbox 2026-11-19)
 *   API_BILL_OF_MATERIAL_SRV (v2)   A_BillOfMaterial               bom                        BillOfMaterial, BillOfMaterialVariant, Material, Plant, BOMHeaderQuantityInBaseUnit, BOMHeaderBaseUnit, HeaderValidityStartDate, HeaderValidityEndDate
 *                                   A_BillOfMaterialItem           bom                        BillOfMaterial, BillOfMaterialVariant, BillOfMaterialItemNodeNumber, BillOfMaterialComponent, ComponentDescription, BillOfMaterialItemQuantity, BillOfMaterialItemUnit, ComponentScrapInPercent
 *   API_PRODUCTION_ROUTING (v2)     ProductionRoutingHeader        routing                    ProductionRoutingGroup, ProductionRouting, Plant, BillOfOperationsDesc
 *                                   ProductionRoutingMatlAssgmt    routing                    Product, Plant, ProductionRoutingGroup, ProductionRouting
 *                                   ProductionRoutingOperation     routing                    ProductionRoutingGroup, ProductionRouting, ProductionRoutingOpIntID, Operation, OperationText, WorkCenterInternalID, OperationReferenceQuantity, StandardWorkQuantity1-6, StandardWorkQuantityUnit1-6
 *                                   ProductionRoutingOpCompAlloc   routing                    ProductionRoutingGroup, ProductionRouting, ProductionRoutingOpIntID, BillOfMaterial, BillOfMaterialVariant, BillOfMaterialItemNodeNumber
 *   work center API (v4)            WorkCenterHeader               work_centers               WorkCenterInternalID, WorkCenter, WorkCenterDesc, Plant
 *   API_PRODUCTION_ORDER_2_SRV (v2) A_ProductionOrder_2            production_orders          ManufacturingOrder, Material, TotalQuantity, ProductionUnit, MfgOrderPlannedStartDate, OrderIsReleased, OrderIsTechnicallyCompleted
 *
 * A document is trusted: SAP's own service names its records' types, so nothing is guessed and nothing is held.
 * Activity prices (what an hour at a work centre costs) are SAP's cost accounting, not these entities: they are the
 * company's Library rates in LCAPIX, and time at a centre with no rate is shown as not priced.
 */
import type { Kind } from '@/lib/intake/rules'

export const SAP_ENTITIES: Record<string, { service: string; kind: Kind }> = {
  A_Product: { service: 'API_PRODUCT_SRV', kind: 'item_master' },
  A_ProductDescription: { service: 'API_PRODUCT_SRV', kind: 'item_master' },
  A_ProductValuation: { service: 'API_PRODUCT_SRV', kind: 'item_master' },
  A_ProductPlantCosting: { service: 'API_PRODUCT_SRV', kind: 'item_master' },
  A_BillOfMaterial: { service: 'API_BILL_OF_MATERIAL_SRV', kind: 'bom' },
  A_BillOfMaterialItem: { service: 'API_BILL_OF_MATERIAL_SRV', kind: 'bom' },
  ProductionRoutingHeader: { service: 'API_PRODUCTION_ROUTING', kind: 'routing' },
  ProductionRoutingMatlAssgmt: { service: 'API_PRODUCTION_ROUTING', kind: 'routing' },
  ProductionRoutingOperation: { service: 'API_PRODUCTION_ROUTING', kind: 'routing' },
  ProductionRoutingOpCompAlloc: { service: 'API_PRODUCTION_ROUTING', kind: 'routing' },
  WorkCenterHeader: { service: 'api_work_center', kind: 'work_centers' },
  A_ProductionOrder_2: { service: 'API_PRODUCTION_ORDER_2_SRV', kind: 'production_orders' },
}

/**
 * Each entity's key, as SAP's Cloud SDK 2.1.0 declares it (BOMs by UUID; an extract without the UUID by its business
 * key). A record seen again (a changed-since pull, a refreshed extract dropped again) replaces the one before.
 */
export const SAP_KEYS: Record<string, string[][]> = {
  A_Product: [['Product']],
  A_ProductDescription: [['Product', 'Language']],
  A_ProductValuation: [['Product', 'ValuationArea', 'ValuationType']],
  A_ProductPlantCosting: [['Product', 'Plant']],
  A_BillOfMaterial: [['BillOfMaterialHeaderUUID'], ['BillOfMaterial', 'BillOfMaterialCategory', 'BillOfMaterialVariant', 'Material', 'Plant']],
  A_BillOfMaterialItem: [['BillOfMaterialItemUUID'], ['BillOfMaterial', 'BillOfMaterialCategory', 'BillOfMaterialVariant', 'Material', 'Plant', 'BillOfMaterialItemNodeNumber']],
  ProductionRoutingHeader: [['ProductionRoutingGroup', 'ProductionRouting', 'ProductionRoutingInternalVers']],
  ProductionRoutingMatlAssgmt: [['Product', 'Plant', 'ProductionRoutingGroup', 'ProductionRouting', 'ProductionRoutingMatlAssgmt', 'ProductionRtgMatlAssgmtIntVers']],
  ProductionRoutingOperation: [['ProductionRoutingGroup', 'ProductionRouting', 'ProductionRoutingSequence', 'ProductionRoutingOpIntID', 'ProductionRoutingOpIntVersion']],
  ProductionRoutingOpCompAlloc: [['ProductionRoutingGroup', 'ProductionRouting', 'ProductionRoutingSequence', 'ProductionRoutingOpIntID', 'ProdnRtgOpBOMItemInternalID', 'ProdnRtgOpBOMItemIntVersion']],
  WorkCenterHeader: [['WorkCenterInternalID', 'WorkCenterTypeCode']],
  A_ProductionOrder_2: [['ManufacturingOrder']],
}

/** A record's key: the first of its entity's keys it carries (the fields it has of it); null when it carries none. */
export function sapKey(entity: string, r: Record<string, unknown>): string | null {
  for (const k of SAP_KEYS[entity] ?? []) {
    const have = k.filter((f) => r[f] != null && r[f] !== '')
    if (have.length && (have.length === k.length || k === SAP_KEYS[entity].at(-1))) return have.map((f) => `${f}=${String(r[f]).trim()}`).join('|')
  }
  return null
}

export interface SapDocument { service: string; entity: string; records: Array<Record<string, unknown>> }

/** An OData document of one SAP entity we read: v2 ({d: {results}} with __metadata.type) or v4 ({value} with @odata.context). */
/**
 * An OData answer as JSON. Some SAP gateways write a field that has no value as nothing at all ("FixedQuantity":,),
 * which is not JSON: seen on the S/4HANA Cloud sandbox's A_BillOfMaterialItem (2026-11-19, Stage Z). Only an OData
 * answer is repaired, and only that: each value-less field outside a string is read as null (no value) and counted by
 * field, so the person is told. Anything else that is not JSON stays unread.
 */
export function parseOData(text: string): { doc: any; empties: Record<string, number> } | null {
  try { return { doc: JSON.parse(text), empties: {} } } catch { /* repaired below when it is an OData answer */ }
  if (!/^\s*\{\s*"(d|@odata\.context)"/.test(text.slice(0, 200))) return null
  const empties: Record<string, number> = {}
  const out: string[] = []
  let inStr = false, esc = false, key = '', cur = '', prev = '', from = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inStr) {
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') { inStr = false; key = cur; prev = '"' }
      else cur += c
      continue
    }
    if (c === '"') { inStr = true; cur = ''; continue }
    if ((c === ',' || c === '}') && prev === ':') { out.push(text.slice(from, i), 'null'); from = i; empties[key] = (empties[key] ?? 0) + 1 }
    if (c !== ' ' && c !== '\n' && c !== '\r' && c !== '\t') prev = c
  }
  out.push(text.slice(from))
  try { return { doc: JSON.parse(out.join('')), empties } } catch { return null }
}

/** What a repair read as no value, in words: "FixedQuantity 2,140". */
export const emptiesSaid = (e: Record<string, number>) => Object.entries(e).map(([k, n]) => `${k} ${n.toLocaleString('en-US')}`).join(', ')

export function sapDocument(doc: any): SapDocument | null {
  const v2 = Array.isArray(doc?.d?.results) ? doc.d.results : Array.isArray(doc?.d) ? doc.d : null
  if (v2 && v2.length) {
    const m = /^([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)Type$/.exec(String(v2[0]?.__metadata?.type ?? ''))
    if (!m || !SAP_ENTITIES[m[2]]) return null
    if (!v2.every((r: any) => r?.__metadata?.type === v2[0].__metadata.type)) return null
    return { service: m[1], entity: m[2], records: v2.map(({ __metadata, ...r }: any) => r) }
  }
  if (Array.isArray(doc?.value) && typeof doc['@odata.context'] === 'string') {
    const m = /#([A-Za-z0-9_]+)/.exec(doc['@odata.context'])
    if (!m || !SAP_ENTITIES[m[1]]) return null
    return { service: SAP_ENTITIES[m[1]].service, entity: m[1], records: doc.value }
  }
  return null
}

/** An OData v2 Edm.DateTime ("/Date(ms)/") or an ISO date, as YYYY-MM-DD. */
export function sapDate(v: unknown): string | null {
  const s = String(v ?? '')
  const ms = /^\/Date\((-?\d+)(?:[+-]\d{4})?\)\/$/.exec(s)
  if (ms) return new Date(Number(ms[1])).toISOString().slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null
}

/** SAP's unit codes, internal (PC, KG, MIN, H) or ISO (PCE, KGM, MIN, HUR; UN/ECE Rec. 20), as the engine writes units. */
export function sapUnit(u: unknown): string {
  const s = String(u ?? '').trim().toUpperCase()
  return ({
    PC: 'piece', ST: 'piece', EA: 'piece', PCE: 'piece', C62: 'piece', KG: 'kg', KGM: 'kg', G: 'g', GRM: 'g', T: 't', TO: 't', TNE: 't',
    M: 'm', MTR: 'm', L: 'L', LTR: 'L', ML: 'mL', MLT: 'mL', CCM: 'cm3', GAL: 'gal', LB: 'lb', MIN: 'min', H: 'h', HR: 'h', HUR: 'h', KWH: 'kWh', KWT: 'kW',
  } as Record<string, string>)[s] ?? (s.toLowerCase() || 'piece')
}

/** Every record of the document as a reading's line, SAP's own fields kept; an order also as the fields orders read as. */
export function readSapDocument(d: SapDocument, file: string) {
  const lines = d.records.map((r, i) => {
    const fields: Record<string, unknown> = { ...r }
    if (d.entity === 'A_ProductionOrder_2') {
      const done = String(r.OrderIsTechnicallyCompleted ?? '') === 'X', released = String(r.OrderIsReleased ?? '') === 'X'
      Object.assign(fields, {
        reference: r.ManufacturingOrder, product: r.Material, quantity: Number(r.TotalQuantity), start: sapDate(r.MfgOrderPlannedStartDate),
        state: done ? 'Done' : released ? 'Confirmed' : 'Draft',
      })
    }
    return { ref: `${file} ${d.entity}[${i}]`, fields }
  })
  return {
    lines, totals: { records: lines.length }, values: { sap_service: d.service, sap_entity: d.entity } as Record<string, unknown>,
    questions: [] as any[], flags: [] as any[],
  }
}
