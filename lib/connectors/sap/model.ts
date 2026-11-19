/**
 * A product model from SAP's own entities (plan 08, P3), as odooModel builds one from Odoo's exports: the patent's
 * driver x factor on SAP's structure.
 *   items      A_Product (base unit, net weight in kg), named by A_ProductDescription; a bought item priced at its
 *              A_ProductValuation standard price per price unit (a made item's standard price is SAP's figure to tie
 *              against, not an input: the model rolls it up)
 *   recipes    A_BillOfMaterial (its first alternative; the others are named in the notes) per its base quantity;
 *              A_BillOfMaterialItem quantities with component scrap (quantity x (1 + scrap %))
 *   operations ProductionRoutingOperation of the routing ProductionRoutingMatlAssgmt assigns to the material, in
 *              operation order; each standard value (StandardWorkQuantity1-6, per OperationReferenceQuantity) is a
 *              driver on its work centre's time
 *   placement  a component on the operation ProductionRoutingOpCompAlloc names; else the first operation, the ERP
 *              convention (placed 'first-operation', counted and asked about)
 *   rates      a work centre's time is a Library item ("<centre> time") the company rates; with no rate it is not priced
 * Nothing is guessed: what SAP does not state is not counted, and says so.
 */
import Decimal from 'decimal.js'
import type { IntakeResult } from '@/lib/intake'
import type { Input, Item, Model, Operation, Recipe, Source } from '@/lib/model/types'
import { sapDate, sapKey, sapUnit } from './odata'

type Lines = IntakeResult['read']['lines']
const D = (x: Decimal.Value) => new Decimal(x)

/**
 * The stated SAP documents of a company, by entity, oldest first: several files of one entity are read together, and a
 * record seen again by its SAP key (a changed-since pull, a refreshed extract) replaces the earlier one in place.
 */
export function sapEntities(results: IntakeResult[]): Record<string, Lines> {
  const out: Record<string, Lines> = {}
  const at = new Map<string, number>()
  for (const r of results) {
    const e = String(r.read.values.sap_entity ?? '')
    if (!e) continue
    const lines = (out[e] ??= [])
    for (const l of r.read.lines) {
      const k = sapKey(e, l.fields)
      const seen = k == null ? undefined : at.get(`${e}#${k}`)
      if (seen != null) { lines[seen] = l; continue }
      if (k != null) at.set(`${e}#${k}`, lines.length)
      lines.push(l)
    }
  }
  return out
}

const rec = (l: Lines[number], what: string): Source => ({
  label: `SAP ${l.ref}, ${what}${l.fields.__converted_from ? ` (converted from ${l.fields.__converted_from})` : ''}`, kind: 'record',
})
const str = (v: unknown) => (v == null ? '' : String(v).trim())
const kg = (w: unknown, unit: unknown) => {
  const u = str(unit).toUpperCase(), n = Number(w)
  if (!(n > 0)) return null
  return u === 'KG' ? D(n) : u === 'G' ? D(n).div(1000) : u === 'LB' ? D(n).times('0.45359237') : null
}

export function sapModel(e: Record<string, Lines>): { model: Model; notes: string[]; centres: Item[]; standardPrices: Record<string, { value: string; per: string; currency: string; ref: string }> } {
  const items: Record<string, Item> = {}
  const recipes: Record<string, Recipe> = {}
  const notes: string[] = []
  const name = new Map<string, string>()
  for (const l of e.A_ProductDescription ?? []) if (!name.has(str(l.fields.Product)) || str(l.fields.Language).toUpperCase() === 'EN') name.set(str(l.fields.Product), str(l.fields.ProductDescription))
  const valuation = new Map<string, Lines[number]>()
  for (const l of e.A_ProductValuation ?? []) valuation.set(str(l.fields.Product), l)
  const products = new Map((e.A_Product ?? []).map((l) => [str(l.fields.Product), l]))
  const madeBy = new Set((e.A_BillOfMaterial ?? []).map((l) => str(l.fields.Material)))
  const standardPrices: Record<string, { value: string; per: string; currency: string; ref: string }> = {}

  const itemFor = (id: string, fallbackName?: string): Item => {
    if (items[id]) return items[id]
    const p = products.get(id), v = valuation.get(id)
    const w = p ? kg(p.fields.NetWeight ?? p.fields.GrossWeight, p.fields.WeightUnit) : null
    const base = sapUnit(p?.fields.BaseUnit)
    const price = v && Number(v.fields.StandardPrice) >= 0 && Number(v.fields.PriceUnitQty) > 0 ? D(String(v.fields.StandardPrice)).div(String(v.fields.PriceUnitQty)) : null
    if (v && price) standardPrices[id] = { value: price.toFixed(), per: base, currency: str(v.fields.Currency) || 'USD', ref: v.ref }
    items[id] = {
      id, name: name.get(id) || fallbackName || id, category: madeBy.has(id) ? 'made' : 'part', perPurchase: '1',
      ...(w ? { weightKg: w.toFixed(), weightSource: rec(p!, `net weight ${p!.fields.NetWeight ?? p!.fields.GrossWeight} ${p!.fields.WeightUnit}`) } : {}),
      prices: price && !madeBy.has(id) ? [{ value: price.toFixed(), perUnit: base, source: rec(v!, `standard price ${v!.fields.StandardPrice} ${str(v!.fields.Currency)} per ${v!.fields.PriceUnitQty} ${str(p?.fields.BaseUnit) || 'unit'}`) }] : [],
      factors: [],
    }
    if (!p) notes.push(`${id} is used in a BOM but not in the product master read: kept by its BOM text, unpriced`)
    return items[id]
  }

  const centre = new Map((e.WorkCenterHeader ?? []).map((l) => [str(l.fields.WorkCenterInternalID), l]))
  const centreItem = (internalId: string): { item: Item; label: string } => {
    const c = centre.get(internalId)
    const label = c ? str(c.fields.WorkCenterDesc) || str(c.fields.WorkCenter) : `work centre ${internalId}`
    const id = `wc-${internalId}`
    items[id] ??= { id, name: `${label} time`, category: 'labour', prices: [], factors: [] }
    return { item: items[id], label }
  }

  const opsUse = (k: string) => (e.ProductionRoutingOperation ?? []).some((o) => str(o.fields.WorkCenterInternalID) === k)
  const heads = (e.A_BillOfMaterial ?? []).filter((h) => str(h.fields.BillOfMaterialVariant || '1') === '1' || !(e.A_BillOfMaterial ?? []).some((x) => str(x.fields.Material) === str(h.fields.Material) && str(x.fields.BillOfMaterialVariant || '1') === '1'))
  for (const h of e.A_BillOfMaterial ?? []) if (!heads.includes(h)) notes.push(`${str(h.fields.Material)} has an alternative BOM ${str(h.fields.BillOfMaterial)}/${str(h.fields.BillOfMaterialVariant)}: the first alternative is modelled`)
  for (const h of heads) {
    const material = str(h.fields.Material), bom = str(h.fields.BillOfMaterial), variant = str(h.fields.BillOfMaterialVariant || '1')
    const made = itemFor(material)
    made.category = 'made'
    const rid = `${material}-bom${bom}`
    made.recipeId = rid
    const base = D(String(h.fields.BOMHeaderQuantityInBaseUnit ?? '1') || '1')
    const assigned = (e.ProductionRoutingMatlAssgmt ?? []).find((a) => str(a.fields.Product) === material)
    const group = assigned ? str(assigned.fields.ProductionRoutingGroup) : null, counter = assigned ? str(assigned.fields.ProductionRouting) : null
    const opRows = (e.ProductionRoutingOperation ?? []).filter((o) => group && str(o.fields.ProductionRoutingGroup) === group && str(o.fields.ProductionRouting) === counter)
      .sort((a, b) => Number(a.fields.Operation) - Number(b.fields.Operation))
    const operations: Operation[] = opRows.map((o) => {
      const { item, label } = centreItem(str(o.fields.WorkCenterInternalID))
      const ref = D(String(o.fields.OperationReferenceQuantity ?? '1') || '1')
      const drivers: Input[] = []
      for (let n = 1; n <= 6; n++) {
        const q = Number(o.fields[`StandardWorkQuantity${n}`])
        if (!(q > 0)) continue
        drivers.push({
          id: `${rid}-op${str(o.fields.Operation)}-sv${n}`, itemId: item.id, label: `${label} time`, kind: 'driver',
          quantity: D(q).times(base).div(ref.gt(0) ? ref : 1).toFixed(), unit: sapUnit(o.fields[`StandardWorkQuantityUnit${n}`]),
          source: rec(o, `standard value ${n}: ${q} ${str(o.fields[`StandardWorkQuantityUnit${n}`])} per ${ref} ${str(o.fields.OperationUnit) || 'unit'}`),
        })
      }
      return { id: `${rid}-op${str(o.fields.Operation)}`, seq: Number(o.fields.Operation), name: str(o.fields.OperationText) || `Operation ${str(o.fields.Operation)}`, workCentre: label, group: label, inputs: drivers }
    })
    const routed = operations.length > 0
    if (!routed) operations.push({ id: `${rid}-no-routing`, seq: 10, name: 'No routing in the record', remark: 'no routing is assigned to this material', inputs: [] })
    const first = operations[0]
    for (const it of (e.A_BillOfMaterialItem ?? []).filter((x) => str(x.fields.BillOfMaterial) === bom && str(x.fields.BillOfMaterialVariant || '1') === variant)) {
      // Text and document items (categories T and D) carry no quantity to make with: named, not counted.
      if (['T', 'D'].includes(str(it.fields.BillOfMaterialItemCategory).toUpperCase())) { notes.push(`${material} BOM ${bom} item ${str(it.fields.BillOfMaterialItemNumber) || str(it.fields.BillOfMaterialItemNodeNumber)} is a ${str(it.fields.BillOfMaterialItemCategory).toUpperCase() === 'T' ? 'text' : 'document'} item: not a quantity`); continue }
      const scrap = D(String(it.fields.ComponentScrapInPercent ?? '0') || '0')
      const qty = D(String(it.fields.BillOfMaterialItemQuantity ?? '0') || '0').times(D(1).plus(scrap.div(100)))
      const alloc = (e.ProductionRoutingOpCompAlloc ?? []).find((a) => str(a.fields.BillOfMaterial) === bom && str(a.fields.BillOfMaterialVariant || '1') === variant && str(a.fields.BillOfMaterialItemNodeNumber) === str(it.fields.BillOfMaterialItemNodeNumber))
      const at = alloc ? operations[opRows.findIndex((o) => str(o.fields.ProductionRoutingOpIntID) === str(alloc.fields.ProductionRoutingOpIntID) && str(o.fields.ProductionRoutingGroup) === str(alloc.fields.ProductionRoutingGroup))] : undefined
      const component = str(it.fields.BillOfMaterialComponent)
      const input: Input = {
        id: `${rid}-item${str(it.fields.BillOfMaterialItemNodeNumber)}`, itemId: itemFor(component, str(it.fields.ComponentDescription)).id, label: str(it.fields.ComponentDescription) || name.get(component) || component,
        kind: 'component', quantity: qty.toFixed(), unit: sapUnit(it.fields.BillOfMaterialItemUnit),
        source: rec(it, `quantity ${it.fields.BillOfMaterialItemQuantity} ${str(it.fields.BillOfMaterialItemUnit)}${scrap.gt(0) ? ` with ${scrap}% component scrap` : ''} per ${base} ${str(h.fields.BOMHeaderBaseUnit)}`),
        placed: at || !routed ? 'named' : 'first-operation',
      }
      ;(at ?? first).inputs.push(input)
    }
    // The header's validity is the recipe version's (SAP's open end, 9999-12-31, is no end).
    const from = sapDate(h.fields.HeaderValidityStartDate), to = sapDate(h.fields.HeaderValidityEndDate)
    recipes[rid] = { id: rid, itemId: material, version: `BOM ${bom}/${variant}`, ...(from ? { validFrom: from } : {}), ...(to && to < '9999-12-31' ? { validTo: to } : {}), baseQuantity: base.toFixed(), operations, unallocated: [] }
  }
  // Every work centre is the company's to rate, routed or not (a centre no routing uses yet is still in the Library).
  const centres = [...centre.keys()].map((k) => structuredClone(items[`wc-${k}`] ?? centreItem(k).item))
  for (const k of centre.keys()) if (!opsUse(k)) delete items[`wc-${k}`]
  return { model: { items, recipes }, notes, centres, standardPrices }
}
