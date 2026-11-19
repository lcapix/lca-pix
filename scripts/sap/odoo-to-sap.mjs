#!/usr/bin/env node
/**
 * SAP-layout test files from real records (plan 08, P3; Shreya approved the method 2026-11-18): the Odoo 19 demo
 * company's own export (corpus/erp-odoo, Odoo's export_data, LGPL demo data) written as SAP S/4HANA's public OData APIs
 * return it, entity by entity, with the field names SAP's own Cloud SDK client packages declare (@sap/cloud-sdk-vdm-*,
 * generated from SAP's service metadata: API_PRODUCT_SRV, API_BILL_OF_MATERIAL_SRV, API_PRODUCTION_ROUTING,
 * API_PRODUCTION_ORDER_2_SRV; the work-centre API is OData v4).
 *
 * Nothing is invented: every value is Odoo's. What SAP needs and Odoo does not hold follows a stated rule, the same
 * for every row: a product with no internal reference keeps its name as its number; Odoo's "Units" is SAP's PC; the
 * plant is ODOO; BOMs, routings and work centres are numbered in file order; an operation's number is Odoo's sequence
 * (padded to four digits); a BOM item's number steps by 10. Each record carries __converted_from (its Odoo file and
 * row), a field SAP does not have, so no reader can take these for SAP's own data. Odoo's cost per hour is not an SAP
 * work-centre field (SAP prices activities in cost accounting), so it is not written here.
 *
 *   node scripts/sap/odoo-to-sap.mjs [odoo-dir] [out-dir]   (defaults ../corpus/erp-odoo and ../corpus/sap-converted)
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const ODOO = path.resolve(process.argv[2] ?? path.join(ROOT, '../corpus/erp-odoo'))
const OUT = path.resolve(process.argv[3] ?? path.join(ROOT, '../corpus/sap-converted'))
const PLANT = 'ODOO'

/** RFC 4180 rows (quoted fields, commas and quotes inside quotes). */
function csv(file) {
  const text = readFileSync(path.join(ODOO, file), 'utf8').replace(/^﻿/, '')
  const rows = []
  let row = [], field = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++ } else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(field); rows.push(row); row = []; field = '' }
    else field += c
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  const [header, ...body] = rows.filter((r) => r.some((x) => x !== ''))
  return body.map((r, i) => ({ row: i + 2, file: `erp-odoo/${file}`, get: (k) => (r[header.indexOf(k)] ?? '').trim() }))
}

const UNIT = { Units: 'PC', Unit: 'PC', kg: 'KG', g: 'G', m: 'M', L: 'L', Hours: 'H', Minutes: 'MIN' }
const unit = (u) => UNIT[u] ?? (u ? u.toUpperCase().slice(0, 3) : 'PC')
const pad = (n, w) => String(n).padStart(w, '0')
const num = (v) => (v === '' || v == null ? null : String(Number(v)))
/** OData v2's date literal, as SAP's services return Edm.DateTime. */
const odataDate = (d) => (d ? `/Date(${Date.parse(`${d.slice(0, 10)}T00:00:00Z`)})/` : null)
const from = (r) => `${r.file} row ${r.row}`
const v2 = (service, entity, results) => ({ d: { results: results.map((x) => ({ __metadata: { type: `${service}.${entity}Type` }, ...x })) } })

mkdirSync(OUT, { recursive: true })
const write = (name, doc) => writeFileSync(path.join(OUT, name), `${JSON.stringify(doc, null, 1)}\n`)

// Products and their valuation.
const products = csv('products.csv')
const keyOf = new Map()
for (const p of products) keyOf.set(p.get('Name'), (p.get('Internal Reference') || p.get('Name')).slice(0, 40))
write('API_PRODUCT_SRV.A_Product.json', v2('API_PRODUCT_SRV', 'A_Product', products.map((p) => ({
  Product: keyOf.get(p.get('Name')), ProductType: p.get('Product Type'), BaseUnit: unit(p.get('Unit/Unit Name')),
  GrossWeight: num(p.get('Weight')), NetWeight: num(p.get('Weight')), WeightUnit: p.get('Weight') ? 'KG' : null,
  ProductGroup: p.get('Product Category/Name') || null, __converted_from: from(p),
}))))
// A product's name is its own entity in SAP (A_ProductDescription: product, language, text).
write('API_PRODUCT_SRV.A_ProductDescription.json', v2('API_PRODUCT_SRV', 'A_ProductDescription', products.map((p) => ({
  Product: keyOf.get(p.get('Name')), Language: 'EN', ProductDescription: p.get('Name'), __converted_from: `${from(p)}, Name`,
}))))
write('API_PRODUCT_SRV.A_ProductValuation.json', v2('API_PRODUCT_SRV', 'A_ProductValuation', products.filter((p) => p.get('Cost') !== '').map((p) => ({
  Product: keyOf.get(p.get('Name')), ValuationArea: PLANT, ValuationType: '', StandardPrice: num(p.get('Cost')), PriceUnitQty: '1',
  InventoryValuationProcedure: 'S', Currency: 'USD', __converted_from: `${from(p)}, Cost`,
}))))

// BOMs (Odoo's continuation rows are a BOM's further lines) and their items.
const heads = [], items = []
let current = null, variantOf = new Map(), node = 0
for (const r of csv('bills_of_materials.csv')) {
  if (r.get('Product/Name')) {
    const material = keyOf.get(r.get('Product/Name')) ?? r.get('Product/Name')
    const variant = (variantOf.get(material) ?? 0) + 1
    variantOf.set(material, variant)
    current = { BillOfMaterial: pad(heads.length + 1, 8), BillOfMaterialCategory: 'M', BillOfMaterialVariant: String(variant), Material: material, Plant: PLANT,
      BillOfMaterialVariantUsage: '1', BOMHeaderQuantityInBaseUnit: num(r.get('Quantity')) ?? '1', BOMHeaderBaseUnit: unit(r.get('Unit/Unit Name')),
      BOMHeaderText: r.get('Reference') || null, __converted_from: from(r) }
    heads.push(current)
    node = 0
  }
  if (!current || !r.get('BoM Lines/Component/Name')) continue
  node++
  items.push({
    BillOfMaterial: current.BillOfMaterial, BillOfMaterialCategory: 'M', BillOfMaterialVariant: current.BillOfMaterialVariant, Material: current.Material, Plant: PLANT,
    BillOfMaterialItemNodeNumber: String(node), BillOfMaterialItemNumber: pad(node * 10, 4), BillOfMaterialItemCategory: 'L',
    BillOfMaterialComponent: r.get('BoM Lines/Component/Internal Reference') || keyOf.get(r.get('BoM Lines/Component/Name')) || r.get('BoM Lines/Component/Name'),
    ComponentDescription: r.get('BoM Lines/Component/Name'), BillOfMaterialItemQuantity: num(r.get('BoM Lines/Quantity')), BillOfMaterialItemUnit: unit(r.get('BoM Lines/Unit/Unit Name')),
    ComponentScrapInPercent: '0', __operation: r.get('BoM Lines/Consumed in Operation/Operation') || null, __converted_from: from(r),
  })
}
write('API_BILL_OF_MATERIAL_SRV.A_BillOfMaterial.json', v2('API_BILL_OF_MATERIAL_SRV', 'A_BillOfMaterial', heads))

// Work centres (OData v4, as SAP's work-centre API returns them).
const centres = csv('work_centers.csv').map((w, i) => ({ WorkCenterInternalID: pad(i + 1, 8), WorkCenterTypeCode: 'A', WorkCenter: (w.get('Code') || w.get('Work Center')).slice(0, 8), WorkCenterDesc: w.get('Work Center'), Plant: PLANT, __converted_from: from(w) }))
write('api_work_center.WorkCenterHeader.json', { '@odata.context': '$metadata#WorkCenterHeader', value: centres })
const centreOf = (name) => centres.find((c) => c.WorkCenterDesc === name)

// Routings: one per made product with operations (on its first BOM), its operations and component allocations.
const ops = csv('operations.csv')
const rheads = [], assign = [], rops = [], alloc = []
for (const product of [...new Set(ops.map((o) => o.get('Bill of Material/Product/Name')))]) {
  const material = keyOf.get(product) ?? product
  const group = pad(50000000 + rheads.length + 1, 8)
  const mine = ops.filter((o) => o.get('Bill of Material/Product/Name') === product)
  rheads.push({ ProductionRoutingGroup: group, ProductionRouting: '1', Plant: PLANT, BillOfOperationsDesc: `${product} routing`, BillOfOperationsUsage: '1', BillOfOperationsUnit: 'PC', __converted_from: from(mine[0]) })
  assign.push({ Product: material, Plant: PLANT, ProductionRoutingGroup: group, ProductionRouting: '1', __converted_from: from(mine[0]) })
  mine.forEach((o, i) => {
    const intId = pad(i + 1, 8)
    rops.push({
      ProductionRoutingGroup: group, ProductionRouting: '1', ProductionRoutingSequence: '0', ProductionRoutingOpIntID: intId, Operation: pad(o.get('Sequence'), 4),
      OperationText: o.get('Operation'), WorkCenterInternalID: centreOf(o.get('Work Center/Work Center'))?.WorkCenterInternalID ?? null, WorkCenterTypeCode: 'A',
      OperationReferenceQuantity: '1', OperationUnit: 'PC', StandardWorkQuantity1: num(o.get('Manual Duration')), StandardWorkQuantityUnit1: 'MIN', __converted_from: from(o),
    })
    const bom = heads.find((h) => h.Material === material && h.BillOfMaterialVariant === '1')
    for (const it of items.filter((x) => bom && x.BillOfMaterial === bom.BillOfMaterial && x.__operation === o.get('Operation'))) {
      alloc.push({ ProductionRoutingGroup: group, ProductionRouting: '1', ProductionRoutingSequence: '0', ProductionRoutingOpIntID: intId, BillOfMaterialCategory: 'M',
        BillOfMaterial: it.BillOfMaterial, BillOfMaterialVariant: it.BillOfMaterialVariant, BillOfMaterialItemNodeNumber: it.BillOfMaterialItemNodeNumber, Material: material, Plant: PLANT,
        __converted_from: it.__converted_from })
    }
  })
}
write('API_BILL_OF_MATERIAL_SRV.A_BillOfMaterialItem.json', v2('API_BILL_OF_MATERIAL_SRV', 'A_BillOfMaterialItem', items.map(({ __operation, ...x }) => x)))
write('API_PRODUCTION_ROUTING.ProductionRoutingHeader.json', v2('API_PRODUCTION_ROUTING', 'ProductionRoutingHeader', rheads))
write('API_PRODUCTION_ROUTING.ProductionRoutingMatlAssgmt.json', v2('API_PRODUCTION_ROUTING', 'ProductionRoutingMatlAssgmt', assign))
write('API_PRODUCTION_ROUTING.ProductionRoutingOperation.json', v2('API_PRODUCTION_ROUTING', 'ProductionRoutingOperation', rops))
write('API_PRODUCTION_ROUTING.ProductionRoutingOpCompAlloc.json', v2('API_PRODUCTION_ROUTING', 'ProductionRoutingOpCompAlloc', alloc))

// Production orders.
const STATE = { Done: { OrderIsReleased: 'X', OrderIsTechnicallyCompleted: 'X' }, Confirmed: { OrderIsReleased: 'X', OrderIsTechnicallyCompleted: '' }, Draft: { OrderIsReleased: '', OrderIsTechnicallyCompleted: '' } }
write('API_PRODUCTION_ORDER_2_SRV.A_ProductionOrder_2.json', v2('API_PRODUCTION_ORDER_2_SRV', 'A_ProductionOrder_2', csv('manufacturing_orders.csv').map((m) => ({
  ManufacturingOrder: m.get('Reference'), Material: m.get('Product/Internal Reference') || keyOf.get(m.get('Product/Name')), ProductionPlant: PLANT,
  TotalQuantity: num(m.get('Quantity To Produce')), ProductionUnit: unit(m.get('Unit/Unit Name')), MfgOrderPlannedStartDate: odataDate(m.get('Start')),
  ...(STATE[m.get('State')] ?? { OrderIsReleased: '', OrderIsTechnicallyCompleted: '' }), __converted_from: from(m),
}))))

console.log(`wrote ${OUT}: ${products.length} products, ${heads.length} BOMs (${items.length} items), ${rheads.length} routings (${rops.length} operations, ${alloc.length} allocations), ${centres.length} work centres`)
