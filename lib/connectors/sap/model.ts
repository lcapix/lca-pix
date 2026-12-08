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
 *              driver on its work centre's time. At a centre on SAP's delivered standard value key SAP1 (normal
 *              production: 1 setup, 2 machine, 3 labour; its setup formula SAP001 reads parameter 1), the setup is one
 *              per production lot: spread over the material's costing lot size at the plant (A_ProductPlantCosting),
 *              as SAP's standard cost spreads it, and named, not counted, where SAP states no lot size
 *   placement  a component on the operation ProductionRoutingOpCompAlloc names; else the first operation, the ERP
 *              convention (placed 'first-operation', counted and asked about)
 *   rates      a work centre's time is a Library item ("<centre> time") the company rates; with no rate it is not priced
 * Nothing is guessed: what SAP does not state is not counted, and says so.
 */
import Decimal from 'decimal.js'
import type { IntakeResult } from '@/lib/intake'
import type { Input, Item, Model, Operation, Recipe, Source } from '@/lib/model/types'
import { sapDate, sapKey, sapUnit } from './odata'
import { convertQuantity, unitFamily } from '@/lib/units'
import { isPiece } from '@/lib/model/engine'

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

/**
 * Where a SAP value was read, in plain words (LANG-1): "SAP standard price, material RM120, plant 1010: 1.25 EUR per 1 PC".
 * The technical record (the file and the record's place in it) is behind the link, never in the words.
 */
const rec = (l: Lines[number], what: string): Source => {
  const file = l.ref.includes(' ') ? l.ref.slice(0, l.ref.lastIndexOf(' ')) : l.ref
  return {
    label: `SAP ${what}${l.fields.__converted_from ? ` (converted from ${l.fields.__converted_from})` : ''}`,
    url: `/w/records?file=${encodeURIComponent(file)}&record=${encodeURIComponent(l.ref)}`,
    kind: 'record',
  }
}
/** What SAP's standard value key SAP1 (normal production) calls its first three values (LANG-6). */
const SAP1_VALUES: Record<number, string> = { 1: 'setup', 2: 'machine time', 3: 'labour time' }
const str = (v: unknown) => (v == null ? '' : String(v).trim())
const kg = (w: unknown, unit: unknown) => {
  const u = str(unit).toUpperCase(), n = Number(w)
  if (!(n > 0)) return null
  return u === 'KG' ? D(n) : u === 'G' ? D(n).div(1000) : u === 'LB' ? D(n).times('0.45359237') : null
}

/**
 * One BOM's item lines with SAP's exact copies counted once (MOD-1, decided 2026-12-01): two lines are one only when
 * every business field matches (the item number, component, quantity, unit, item category, valid from and to, and change
 * number; the BOM header is the same by then). Node number, UUID, creation date and change count do not count; the latest
 * created copy is kept. When lines share an item number but any business field differs, every line is kept and the BOM
 * is flagged: nothing is guessed. Lines with no item number are each their own.
 */
export function bomLinesOnce(lines: Lines): { kept: Lines; collapsed: Array<{ item: string; component: string; copies: number; quantity: string; unit: string }>; flagged: Array<{ item: string; lines: number; differ: string[] }> } {
  const FIELDS = ['BillOfMaterialComponent', 'BillOfMaterialItemQuantity', 'BillOfMaterialItemUnit', 'BillOfMaterialItemCategory', 'ValidityStartDate', 'ValidityEndDate', 'EngineeringChangeDocument'] as const
  const created = (l: Lines[number]) => Number(/\((-?\d+)/.exec(String(l.fields.BOMItemRecordCreationDate ?? ''))?.[1] ?? 0)
  const byItem = new Map<string, Lines>()
  const kept: Lines = []
  for (const l of lines) {
    const n = str(l.fields.BillOfMaterialItemNumber)
    if (!n) { kept.push(l); continue }
    byItem.set(n, [...(byItem.get(n) ?? []), l])
  }
  const collapsed: Array<{ item: string; component: string; copies: number; quantity: string; unit: string }> = []
  const flagged: Array<{ item: string; lines: number; differ: string[] }> = []
  for (const [item, group] of byItem) {
    if (group.length === 1) { kept.push(group[0]); continue }
    const differ = FIELDS.filter((f) => new Set(group.map((l) => str(l.fields[f]))).size > 1)
    if (differ.length) { kept.push(...group); flagged.push({ item, lines: group.length, differ: [...differ] }); continue }
    const latest = [...group].sort((a, b) => created(b) - created(a) || Number(str(b.fields.BillOfMaterialItemNodeNumber)) - Number(str(a.fields.BillOfMaterialItemNodeNumber)))[0]
    kept.push(latest)
    collapsed.push({ item, component: str(latest.fields.BillOfMaterialComponent), copies: group.length, quantity: str(latest.fields.BillOfMaterialItemQuantity), unit: str(latest.fields.BillOfMaterialItemUnit) })
  }
  // In the order SAP sent them, as before.
  const keep = new Set(kept)
  return { kept: lines.filter((l) => keep.has(l)), collapsed, flagged }
}

const FIELD_WORDS: Record<string, string> = { BillOfMaterialComponent: 'parts', BillOfMaterialItemQuantity: 'quantities', BillOfMaterialItemUnit: 'units', BillOfMaterialItemCategory: 'item categories', ValidityStartDate: 'valid-from dates', ValidityEndDate: 'valid-to dates', EngineeringChangeDocument: 'change numbers' }

export function sapModel(e: Record<string, Lines>, opts: { exactCopiesOnce?: boolean } = {}): { model: Model; notes: string[]; noteAbout: string[]; centres: Item[]; plants: Record<string, string>; standardPrices: Record<string, { value: string; per: string; currency: string; ref: string }> } {
  const items: Record<string, Item> = {}
  const recipes: Record<string, Recipe> = {}
  const notes: string[] = [], noteAbout: string[] = []
  const note = (about: string, text: string) => { notes.push(text); noteAbout.push(about) }
  const name = new Map<string, string>()
  for (const l of e.A_ProductDescription ?? []) if (!name.has(str(l.fields.Product)) || str(l.fields.Language).toUpperCase() === 'EN') name.set(str(l.fields.Product), str(l.fields.ProductDescription))
  // SAP values stock per valuation area (a plant, or a company code): every valuation of a material is kept, and a
  // part is priced at the plant whose BOMs use it (below), once all BOMs are read.
  const valuations = new Map<string, Lines>()
  for (const l of e.A_ProductValuation ?? []) valuations.set(str(l.fields.Product), [...(valuations.get(str(l.fields.Product)) ?? []), l])
  const unitPrice = (v: Lines[number]) => (Number(v.fields.StandardPrice) >= 0 && Number(v.fields.PriceUnitQty) > 0 ? D(String(v.fields.StandardPrice)).div(String(v.fields.PriceUnitQty)) : null)
  const products = new Map((e.A_Product ?? []).map((l) => [str(l.fields.Product), l]))
  // SAP numbers a BOM within its category (M material, E equipment, ...): only material BOMs make products.
  const cat = (l: Lines[number]) => str(l.fields.BillOfMaterialCategory || 'M').toUpperCase()
  const materialBoms = (e.A_BillOfMaterial ?? []).filter((l) => cat(l) === 'M')
  const madeBy = new Set(materialBoms.map((l) => str(l.fields.Material)))
  const standardPrices: Record<string, { value: string; per: string; currency: string; ref: string }> = {}
  // Fault 22 (doc 14): a product master where most materials weigh 0 or 0.01 kg holds placeholders, not weights (Odoo's
  // demo data, and SAP converted from it), the rule the Odoo reader applies: none of its weights is taken, and each
  // product says so. Mass, and carbon by weight, wait for a weight a person states.
  const statedKg = [...products.values()]
    .filter((p) => p.fields.NetWeight != null || p.fields.GrossWeight != null)
    .map((p) => (Number(p.fields.NetWeight ?? p.fields.GrossWeight) > 0 ? kg(p.fields.NetWeight ?? p.fields.GrossWeight, p.fields.WeightUnit) : D(0)))
    .filter((w): w is Decimal => w != null)
  const tiny = statedKg.filter((w) => w.lte('0.01')).length
  const placeholderWeights = statedKg.length > 1 && tiny / statedKg.length > 0.5
  if (placeholderWeights) {
    for (const m of madeBy) note(m, `SAP's product master gives ${tiny} of ${statedKg.length} materials a weight of 0 or 0.01 kg: placeholders, not weights, so no weight is taken from it; mass and carbon by weight wait for each weight to be stated`)
  }

  const itemFor = (id: string, fallbackName?: string): Item => {
    if (items[id]) return items[id]
    const p = products.get(id)
    const w = p && !placeholderWeights ? kg(p.fields.NetWeight ?? p.fields.GrossWeight, p.fields.WeightUnit) : null
    // SAP states a material's weight per one of its base unit (MOD-2): per piece for a counted material, per litre (a
    // density) for one kept in litres or millilitres. A material kept in kg weighs a kg a kg, whatever it states.
    const baseUnit = p ? sapUnit(p.fields.BaseUnit) : 'piece', fam = unitFamily(baseUnit)
    const perL = w && fam === 'volume' ? (() => { const c = convertQuantity(1, baseUnit, 'L'); return c ? w.div(D(String(c.factor))) : null })() : null
    const said = p ? `material ${id}: net weight ${p.fields.NetWeight ?? p.fields.GrossWeight} ${p.fields.WeightUnit} per 1 ${str(p.fields.BaseUnit)}` : ''
    items[id] = {
      id, name: name.get(id) || fallbackName || id, code: id, category: madeBy.has(id) ? 'made' : 'part', perPurchase: '1',
      ...(w && fam !== 'volume' && fam !== 'mass' ? { weightKg: w.toFixed(), weightSource: rec(p!, said) } : {}),
      ...(perL ? { densityKgPerL: perL.toFixed(), densitySource: rec(p!, said) } : {}),
      prices: [],
      factors: [],
    }
    if (!p) note(id, `${id} is used in a BOM but not in the product master read: kept by its BOM text, unpriced`)
    return items[id]
  }

  const centre = new Map((e.WorkCenterHeader ?? []).map((l) => [str(l.fields.WorkCenterInternalID), l]))
  // The lot SAP's own standard cost spreads a setup over: the material's costing lot size at a plant.
  const costingLot = new Map<string, Decimal>()
  for (const l of e.A_ProductPlantCosting ?? []) if (Number(l.fields.CostingLotSize) > 0) costingLot.set(`${str(l.fields.Product)}@${str(l.fields.Plant)}`, D(String(l.fields.CostingLotSize)))
  const lotOf = (material: string, plant: string): Decimal | null =>
    costingLot.get(`${material}@${plant}`) ?? (plant ? null : [...costingLot].find(([k]) => k.startsWith(`${material}@`))?.[1] ?? null)
  const keyOf = (internalId: string) => str(centre.get(internalId)?.fields.StandardWorkFormulaParamGroup).toUpperCase()
  const centreItem = (internalId: string): { item: Item; label: string } => {
    const c = centre.get(internalId)
    const label = c ? str(c.fields.WorkCenterDesc) || str(c.fields.WorkCenter) : `work centre ${internalId}`
    const id = `wc-${internalId}`
    items[id] ??= { id, name: `${label} time`, category: 'labour', prices: [], factors: [] }
    return { item: items[id], label }
  }

  const opsUse = (k: string) => (e.ProductionRoutingOperation ?? []).some((o) => str(o.fields.WorkCenterInternalID) === k)
  // A material has a BOM per plant and per usage, and alternatives within them. One is modelled, by SAP's own fields:
  // the first alternative; a production BOM before a universal one, then a costing one, then any other usage; in a plant
  // whose routing makes the material; else the lowest plant. Every other BOM of the material is named in the notes.
  const variantOf = (l: Lines[number]) => str(l.fields.BillOfMaterialVariant || '1')
  const plantOf = (l: Lines[number]) => str(l.fields.Plant)
  const USAGE = ['1', '3', '6']
  const usageRank = (h: Lines[number]) => { const i = USAGE.indexOf(str(h.fields.BillOfMaterialVariantUsage || '1')); return i < 0 ? USAGE.length : i }
  const routedIn = (m: string, plant: string) => (e.ProductionRoutingMatlAssgmt ?? []).some((a) => str(a.fields.Product) === m && (!plant || !plantOf(a) || plantOf(a) === plant))
  const byMaterial = new Map<string, Lines>()
  for (const h of materialBoms) byMaterial.set(str(h.fields.Material), [...(byMaterial.get(str(h.fields.Material)) ?? []), h])
  const heads: Lines = []
  for (const [m, hs] of byMaterial) {
    const order = (h: Lines[number]) => [variantOf(h) === '1' ? 0 : 1, usageRank(h), routedIn(m, plantOf(h)) ? 0 : 1] as const
    const pick = [...hs].sort((a, b) => { const x = order(a), y = order(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || plantOf(a).localeCompare(plantOf(b)) || str(a.fields.BillOfMaterial).localeCompare(str(b.fields.BillOfMaterial)) })[0]
    heads.push(pick)
    const others = hs.filter((h) => h !== pick)
    const said = (h: Lines[number]) => `${str(h.fields.BillOfMaterial)}/${variantOf(h)}${plantOf(h) ? ` plant ${plantOf(h)}` : ''}${h.fields.BillOfMaterialVariantUsage ? ` usage ${str(h.fields.BillOfMaterialVariantUsage)}` : ''}`
    if (others.length) note(m, `${m}: BOM ${said(pick)} is modelled; its other BOMs are named, not counted: ${others.map(said).join('; ')}`)
  }
  const ITEM_KEY = ['BillOfMaterialCategory', 'BillOfMaterial', 'BillOfMaterialVariant', 'BillOfMaterialVersion'] as const
  // SAP shares one BOM number across the materials and plants it is assigned to (MOD-1: FIN228's 9 parts came in once
  // for each of 9 headers of its number, 81 lines). An item line that names its material and plant joins only the BOM
  // of that material and plant; a line that names neither joins by the BOM key alone, as before.
  const sameBom = (x: Lines[number], h: Lines[number]) =>
    ITEM_KEY.every((k) => (k === 'BillOfMaterialCategory' ? cat(x) === cat(h) : k === 'BillOfMaterialVariant' ? variantOf(x) === variantOf(h) : str(x.fields[k]) === str(h.fields[k])))
    && (!str(x.fields.Material) || str(x.fields.Material) === str(h.fields.Material))
    && (!plantOf(x) || !plantOf(h) || plantOf(x) === plantOf(h))
  const today = new Date().toISOString().slice(0, 10)
  for (const h of heads) {
    const material = str(h.fields.Material), bom = str(h.fields.BillOfMaterial), variant = variantOf(h), plant = plantOf(h)
    const made = itemFor(material)
    made.category = 'made'
    const rid = `${material}-bom${bom}`
    made.recipeId = rid
    const base = D(String(h.fields.BOMHeaderQuantityInBaseUnit ?? '1') || '1')
    const assigned = (e.ProductionRoutingMatlAssgmt ?? []).find((a) => str(a.fields.Product) === material && (!plant || !plantOf(a) || plantOf(a) === plant))
    const group = assigned ? str(assigned.fields.ProductionRoutingGroup) : null, counter = assigned ? str(assigned.fields.ProductionRouting) : null
    const opRows = (e.ProductionRoutingOperation ?? []).filter((o) => group && str(o.fields.ProductionRoutingGroup) === group && str(o.fields.ProductionRouting) === counter)
      .sort((a, b) => Number(a.fields.Operation) - Number(b.fields.Operation))
    const operations: Operation[] = opRows.map((o) => {
      const { item, label } = centreItem(str(o.fields.WorkCenterInternalID))
      const ref = D(String(o.fields.OperationReferenceQuantity ?? '1') || '1')
      const key = keyOf(str(o.fields.WorkCenterInternalID))
      const drivers: Input[] = []
      for (let n = 1; n <= 6; n++) {
        const q = Number(o.fields[`StandardWorkQuantity${n}`])
        if (!(q > 0)) continue
        const unit = str(o.fields[`StandardWorkQuantityUnit${n}`])
        if (n === 1 && key === 'SAP1') {
          // Setup: one per production lot, whatever its size (SAP001), so per the lot SAP costs the material at.
          const lot = lotOf(material, plant ?? '')
          if (!lot) { note(material, `${material} operation ${str(o.fields.Operation)} at ${label}: its setup, ${q} ${unit} per production lot (standard value key SAP1), is not counted: SAP states no costing lot size for ${material}${plant ? ` at plant ${plant}` : ''} (A_ProductPlantCosting)`); continue }
          drivers.push({
            id: `${rid}-op${str(o.fields.Operation)}-sv${n}`, itemId: item.id, label: `${label} setup`, kind: 'driver',
            quantity: D(q).times(base).div(lot).toFixed(), unit: sapUnit(o.fields[`StandardWorkQuantityUnit${n}`]),
            source: rec(o, `routing of ${material}, operation ${str(o.fields.Operation)} at ${label}: setup ${q} ${unit} per production lot, spread over the costing lot size of ${lot}${plant ? ` at plant ${plant}` : ''}`),
          })
          continue
        }
        // Named by what SAP's key says the value is: setup, machine or labour under SAP1; the company's own key by its number.
        const what = key === 'SAP1' && SAP1_VALUES[n] ? SAP1_VALUES[n] : `time (standard value ${n})`
        drivers.push({
          id: `${rid}-op${str(o.fields.Operation)}-sv${n}`, itemId: item.id, label: `${label} ${what}`, kind: 'driver',
          quantity: D(q).times(base).div(ref.gt(0) ? ref : 1).toFixed(), unit: sapUnit(o.fields[`StandardWorkQuantityUnit${n}`]),
          source: rec(o, `routing of ${material}, operation ${str(o.fields.Operation)} at ${label}: ${what} ${q} ${str(o.fields[`StandardWorkQuantityUnit${n}`])} per ${ref} ${str(o.fields.OperationUnit) || 'unit'}`),
        })
      }
      if (key && key !== 'SAP1' && drivers.length) note(material, `${material} operation ${str(o.fields.Operation)} at ${label}: standard value key ${key} is the company's own, so each standard value is counted per ${ref} ${str(o.fields.OperationUnit) || 'unit'} (a setup in it is not told apart)`)
      return { id: `${rid}-op${str(o.fields.Operation)}`, seq: Number(o.fields.Operation), name: str(o.fields.OperationText) || `Operation ${str(o.fields.Operation)}`, workCentre: label, group: label, inputs: drivers }
    })
    const routed = operations.length > 0
    if (!routed) operations.push({ id: `${rid}-no-routing`, seq: 10, name: 'No routing in the record', remark: 'no routing is assigned to this material', inputs: [] })
    const first = operations[0]
    // MOD-1: SAP's exact copies of a line counted once, said in the product's notes; a BOM whose repeated item numbers
    // differ in any business field keeps every line and is flagged.
    const lines = (e.A_BillOfMaterialItem ?? []).filter((x) => sameBom(x, h))
    // exactCopiesOnce: false reads every line as SAP lists it (only for measuring what the rule changes).
    const once = opts.exactCopiesOnce === false ? { kept: lines, collapsed: [], flagged: [] } : bomLinesOnce(lines)
    for (const c of once.collapsed) note(material, `${material} BOM ${bom}: SAP lists ${c.component} ${c.copies} times under item ${c.item} with identical quantity (${c.quantity} ${c.unit}); counted once, as SAP's own standard cost does`)
    for (const f of once.flagged) note(material, `${material} BOM ${bom} is flagged: item ${f.item} appears ${f.lines} times with different ${f.differ.map((d) => FIELD_WORDS[d] ?? d).join(', ')}; every line is counted, so check the BOM in SAP`)
    for (const it of once.kept) {
      // An item whose validity has ended, or not begun, is not in the BOM today (SAP keeps its change states).
      const vFrom = sapDate(it.fields.ValidityStartDate), vTo = sapDate(it.fields.ValidityEndDate)
      if ((vTo && vTo < today) || (vFrom && vFrom > today)) { note(material, `${material} BOM ${bom} item ${str(it.fields.BillOfMaterialItemNumber) || str(it.fields.BillOfMaterialItemNodeNumber)} is valid ${vFrom ?? ''} to ${vTo ?? ''}: not in the BOM today`); continue }
      // Text and document items (categories T and D) carry no quantity to make with: named, not counted.
      if (['T', 'D'].includes(str(it.fields.BillOfMaterialItemCategory).toUpperCase())) { note(material, `${material} BOM ${bom} item ${str(it.fields.BillOfMaterialItemNumber) || str(it.fields.BillOfMaterialItemNodeNumber)} is a ${str(it.fields.BillOfMaterialItemCategory).toUpperCase() === 'T' ? 'text' : 'document'} item: not a quantity`); continue }
      // A recursive item (the material in its own BOM, which SAP allows with its recursive indicator) cannot be opened
      // into itself: named, not counted.
      if (str(it.fields.BillOfMaterialComponent) === material) { note(material, `${material} BOM ${bom} item ${str(it.fields.BillOfMaterialItemNumber) || str(it.fields.BillOfMaterialItemNodeNumber)} is ${material} itself (a recursive item): named, not counted`); continue }
      // A negative quantity is something the process gives back (a by-product, a return): named, not counted as an
      // input, and no credit taken for it (crediting it is an allocation choice, not the BOM's).
      if (D(String(it.fields.BillOfMaterialItemQuantity ?? '0') || '0').lt(0)) { note(material, `${material} BOM ${bom} item ${str(it.fields.BillOfMaterialItemNumber) || str(it.fields.BillOfMaterialItemNodeNumber)} (${str(it.fields.BillOfMaterialComponent)}) is ${it.fields.BillOfMaterialItemQuantity} ${str(it.fields.BillOfMaterialItemUnit)}: given back by the process, not counted as an input`); continue }
      const scrap = D(String(it.fields.ComponentScrapInPercent ?? '0') || '0')
      const qty = D(String(it.fields.BillOfMaterialItemQuantity ?? '0') || '0').times(D(1).plus(scrap.div(100)))
      const alloc = (e.ProductionRoutingOpCompAlloc ?? []).find((a) => str(a.fields.BillOfMaterial) === bom && (!a.fields.BillOfMaterialCategory || cat(a) === cat(h)) && variantOf(a) === variant && str(a.fields.BillOfMaterialItemNodeNumber) === str(it.fields.BillOfMaterialItemNodeNumber))
      const at = alloc ? operations[opRows.findIndex((o) => str(o.fields.ProductionRoutingOpIntID) === str(alloc.fields.ProductionRoutingOpIntID) && str(o.fields.ProductionRoutingGroup) === str(alloc.fields.ProductionRoutingGroup))] : undefined
      const component = str(it.fields.BillOfMaterialComponent)
      const input: Input = {
        id: `${rid}-item${str(it.fields.BillOfMaterialItemNodeNumber)}`, itemId: itemFor(component, str(it.fields.ComponentDescription)).id, label: str(it.fields.ComponentDescription) || name.get(component) || component,
        kind: 'component', quantity: qty.toFixed(), unit: sapUnit(it.fields.BillOfMaterialItemUnit),
        source: rec(it, `BOM ${bom} of ${material}${plant ? ` at plant ${plant}` : ''}, item ${str(it.fields.BillOfMaterialItemNumber) || str(it.fields.BillOfMaterialItemNodeNumber)} (${component}): ${it.fields.BillOfMaterialItemQuantity} ${str(it.fields.BillOfMaterialItemUnit)}${scrap.gt(0) ? ` with ${scrap}% component scrap` : ''} per ${base} ${str(h.fields.BOMHeaderBaseUnit)}`),
        placed: at || !routed ? 'named' : 'first-operation',
      }
      ;(at ?? first).inputs.push(input)
    }
    // The header's validity is the recipe version's (SAP's open end, 9999-12-31, is no end).
    const from = sapDate(h.fields.HeaderValidityStartDate), to = sapDate(h.fields.HeaderValidityEndDate)
    // MOD-2: the BOM header's unit is the product's declared unit (Paint Purple: 200 L, so per L).
    const headerUnit = sapUnit(h.fields.BOMHeaderBaseUnit)
    recipes[rid] = { id: rid, itemId: material, version: `BOM ${bom}/${variant}`, ...(from ? { validFrom: from } : {}), ...(to && to < '9999-12-31' ? { validTo: to } : {}), baseQuantity: base.toFixed(), ...(isPiece(headerUnit) ? {} : { unit: headerUnit }), operations, unallocated: [] }
  }
  // Prices, now every modelled BOM is known. A part takes the standard price of the plant whose modelled BOMs use it
  // (the plant using it most when several do; the other plants' prices are named); with no valuation at that plant,
  // the material's first valuation, said. A made item carries no price of its own (its BOM is its cost); its standard
  // price, at its BOM's plant, is kept for the ties.
  const plantOfRecipe = new Map(heads.map((h) => [`${str(h.fields.Material)}-bom${str(h.fields.BillOfMaterial)}`, plantOf(h)]))
  const usedAt = new Map<string, Map<string, number>>()
  for (const r of Object.values(recipes)) {
    const plant = plantOfRecipe.get(r.id) ?? ''
    for (const o of r.operations) for (const i of o.inputs) {
      const m = usedAt.get(i.itemId) ?? usedAt.set(i.itemId, new Map()).get(i.itemId)!
      m.set(plant, (m.get(plant) ?? 0) + 1)
    }
  }
  const plants: Record<string, string> = {}
  for (const h of heads) plants[str(h.fields.Material)] = plantOf(h)
  for (const it of Object.values(items)) {
    const vs = valuations.get(it.id)
    if (!vs?.length || it.id.startsWith('wc-')) continue
    const made = it.category === 'made'
    const order = made ? [plants[it.id] ?? ''] : [...(usedAt.get(it.id) ?? new Map()).entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([pl]) => pl)
    const at = order.find((pl) => pl && vs.some((v) => str(v.fields.ValuationArea) === pl && unitPrice(v)))
    const v = (at ? vs.find((x) => str(x.fields.ValuationArea) === at && unitPrice(x)) : vs.find((x) => unitPrice(x)))!
    if (!v) continue
    const price = unitPrice(v)!, base = sapUnit(products.get(it.id)?.fields.BaseUnit)
    standardPrices[it.id] = { value: price.toFixed(), per: base, currency: str(v.fields.Currency) || 'USD', ref: v.ref }
    if (made) continue
    it.prices = [{ value: price.toFixed(), perUnit: base, source: rec(v, `standard price, material ${it.id}, plant ${str(v.fields.ValuationArea)}: ${v.fields.StandardPrice} ${str(v.fields.Currency)} per ${v.fields.PriceUnitQty} ${str(products.get(it.id)?.fields.BaseUnit) || 'unit'}`) }]
    const others = vs.filter((x) => x !== v && unitPrice(x) && !unitPrice(x)!.eq(price))
    if (!at && order.some(Boolean)) note(it.id, `${it.id} has no standard price at plant ${order.filter(Boolean).join(', ')}, where its BOMs use it: valuation area ${str(v.fields.ValuationArea)}'s (${price.toFixed()}) is used`)
    if (others.length) note(it.id, `${it.id} is priced at valuation area ${str(v.fields.ValuationArea)} (${price.toFixed()}); its other standard prices: ${others.map((x) => `${str(x.fields.ValuationArea)} ${unitPrice(x)!.toFixed()}`).join(', ')}`)
  }
  // Every work centre is the company's to rate, routed or not (a centre no routing uses yet is still in the Library).
  const centres = [...centre.keys()].map((k) => structuredClone(items[`wc-${k}`] ?? centreItem(k).item))
  for (const k of centre.keys()) if (!opsUse(k)) delete items[`wc-${k}`]
  return { model: { items, recipes }, notes, noteAbout, centres, standardPrices, plants }
}
