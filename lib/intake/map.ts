/**
 * Layer 5 of the intake: readings to the product model (lib/model), with the
 * person's answers. A parts list becomes a product made of its groups (each an
 * assembly made from its lines); Odoo's exports together become items, work
 * centres priced per hour, recipes and operations. Every input keeps the row it
 * came from.
 */
import Decimal from 'decimal.js'
import type { Input, Item, Model, Operation, Recipe, Source } from '@/lib/model/types'
import type { IntakeResult } from './index'
import type { Assembly } from './inside'
import { isPiece } from '@/lib/model/engine'
import { offersFor } from '@/lib/factors/offers'
import { matchMaterial } from '@/lib/factors/materials'
import { codeOf, fewMarks, partName, sameName, told } from './parts-list'

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
/** What the assembly a group of lines goes into is called and known by: two whose letters come down to the same get "-2". */
const assemblyName = (group: string) => `${group} assembly`
export const assemblyId = (group: string) => `asm-${slug(group) || 'group'}`.slice(0, 100)
/**
 * Whether what goes into a bought line is on the same list: other lines say they go into it, by its name or its code. The
 * list then holds it twice, as itself and as its parts. A line inside a group that only shares its name is not that group.
 */
export function partsListed(model: Model, item: Item): boolean {
  return [item.name, item.code].some((group) => {
    if (!group) return false
    for (let id = assemblyId(group), n = 2; model.items[id]; id = `${assemblyId(group)}-${n++}`) {
      const made = model.items[id]
      if (made.category !== 'made' || made.name.toLowerCase() !== assemblyName(group).toLowerCase()) continue
      return !Object.values(model.recipes).some((r) => r.itemId === id && r.operations.some((o) => o.inputs.some((i) => i.itemId === item.id)))
    }
    return false
  })
}

/** A row's source, with a link that opens its file on Records and names the row (doc 17 P1: an amount read from a
 *  file opens that file). The ref is "<file> › <sheet> row <n>", "<file> row <n>" or "<file>: <what>", and may end
 *  in ", <column>". */
const rec = (ref: string): Source => {
  const file = ref.split(' › ')[0].split(' row ')[0].split(': ')[0].split(', ')[0].trim()
  const row = ref.replace(/, [^,›]*$/, '')
  return { label: ref, kind: 'record', ...(file ? { url: `/w/records?file=${encodeURIComponent(file)}&record=${encodeURIComponent(row)}` } : {}) }
}

/**
 * A parts list as a product. answers.pack: 'packs' (the quantity counts packs: each pack line is bought by the
 * pack of the size its name gives) or 'pieces' (the quantity counts pieces of a pack-priced part).
 */
/** A held reading (C2.11: a new layout, not yet confirmed) is never built into a model. */
export class HeldReadingError extends Error {
  constructor(file: string) {
    super(`${file}: its layout is new and its reading has not been confirmed, so nothing from it is used yet`)
    this.name = 'HeldReadingError'
  }
}
function usable(r: IntakeResult): void {
  if (r.status === 'held') throw new HeldReadingError(r.file)
}

export function partsListModel(r: IntakeResult, answers: { pack?: string }, product = { id: 'product', name: `Product of ${r.file}` }): Model {
  usable(r)
  const items: Record<string, Item> = {}
  const recipes: Record<string, Recipe> = {}
  const groups = new Map<string, Array<(typeof r.read.lines)[number]>>()
  const inAssembly = new Map<string, Array<(typeof r.read.lines)[number]>>()
  for (const l of r.read.lines) {
    // A part with 0 of it is not in this product (a list for several models gives a 0 for each part a model has none of).
    if (l.fields.purchase_units !== undefined && Number(l.fields.purchase_units) === 0) continue
    if (l.fields.into) { inAssembly.set(String(l.fields.into), [...(inAssembly.get(String(l.fields.into)) ?? []), l]); continue }
    const g = String(l.fields.group ?? '')
    if (!groups.has(g)) groups.set(g, [])
    groups.get(g)!.push(l)
  }
  // Codes are kept without telling capitals apart: "ab-1" and "AB-1" are one part. A code that is the product's own, or
  // too long to be a code, says nothing of which part it is, so the line goes by its row.
  const ids = new Map<string, string>()
  const idOf = (code: string): string => {
    const k = code.toLowerCase()
    if (!code || code.length > 100 || k === product.id.toLowerCase()) return ''
    if (!ids.has(k)) ids.set(k, code)
    return ids.get(k)!
  }
  const twins = new Set(sameName(r.read.lines))
  /** What tells a line's part from the others: its number, and the length it is cut to where one number is cut to several. */
  const keyOf = (l: (typeof r.read.lines)[number]) => { const c = codeOf(l.fields.part_number); return c && l.fields.cut_length ? `${c}, ${l.fields.cut_length}` : c }
  for (const l of r.read.lines) idOf(keyOf(l))
  /** A group's own id: two groups whose names come down to the same letters (or to none, as 部品 does) stay two. */
  const groupId = (g: string): string => {
    const base = assemblyId(g)
    let id = base
    for (let n = 2; ids.has(id) || id === product.id; n++) id = `${base}-${n}`
    ids.set(id, id)
    return id
  }
  /** A material's own id, apart from any part's or group's of the same name. */
  const materials = new Map<string, string>()
  const materialId = (name: string): string => {
    const k = name.toLowerCase()
    if (!materials.has(k)) materials.set(k, groupId(`material ${name}`))
    return materials.get(k)!
  }
  const inputOf = (l: (typeof r.read.lines)[number], perGroup: Decimal | null): Input => {
    // A row that says nothing of the part in one cell says it in another (partName); only a row with no word at all, which
    // Records asks about first, is called by its row.
    const code = codeOf(l.fields.part_number), id = idOf(keyOf(l)) || l.ref.slice(-100), cut = l.fields.cut_length ? `, ${l.fields.cut_length}` : ''
    const alone = partName(l.fields) || l.ref, called = twins.has(l) ? `${alone} (${fewMarks(l.fields.reference_designators) || l.ref.match(/row \d+$/)?.[0]})` : `${alone}${cut}`
    const size = l.fields.pack_size ? String(l.fields.pack_size) : null
    const byPack = !!size && answers.pack === 'packs'
    // T3: the line's own unit, when it is not pieces (0.8 m of cable): its price is then per one of that unit.
    const unit = l.fields.quantity_unit ? String(l.fields.quantity_unit) : 'piece'
    const fresh = !items[id]
    if (fresh) {
      // What the list says beside the part's name ("6061 aluminium, anodised") is its material where it names one and the name
      // does not: it is the words a dataset is offered on, and the part is still called by its name.
      // A column of its own for the material is taken as it stands, whatever the name says.
      const beside = told(l.fields.details), material = told(l.fields.material) || (beside && !offersFor({ name: called }).offers.length && matchMaterial(beside) ? beside : null)
      items[id] = {
        id, name: called, category: 'part',
        ...(code ? { code } : {}), ...(material ? { material } : {}),
        perPurchase: size ?? '1',
        prices: l.fields.unit_price !== undefined ? [{ value: String(l.fields.unit_price), perUnit: size ? 'pack' : unit, source: rec(`${l.ref}, price per purchase unit`) }] : [],
        factors: [],
      }
    }
    // One part on several lines: what the first does not say of it, a later one may.
    const it = items[id]
    // Made of several materials: the part is what it is made of, a kilogram share of each, and each material is one item wherever it is used.
    if (l.mix && fresh && l.fields.weighs_kg !== undefined) {
      const inputs: Input[] = l.mix.map((x, i) => {
        const of = materialId(x.material)
        items[of] ??= { id: of, name: x.material, category: 'material', material: x.material, perPurchase: '1', prices: [], factors: [] }
        return { id: `${id}-m${i + 1}`, itemId: of, label: x.material, kind: 'component', quantity: new Decimal(String(l.fields.weighs_kg)).times(x.share).toDecimalPlaces(9).toFixed(), unit: 'kg', source: rec(`${l.ref}, its share of the weight`) }
      })
      if (it.prices.length) { items[`${id}-price`] = { id: `${id}-price`, name: `${it.name}, bought whole`, category: 'charge', prices: it.prices, factors: [] }; inputs.push({ id: `${id}-price`, itemId: `${id}-price`, label: `${it.name}, bought whole`, kind: 'driver', quantity: '1', unit: 'piece', source: rec(l.ref) }) }
      Object.assign(it, { category: 'made', prices: [] })
      recipes[`${id}-v1`] = { id: `${id}-v1`, itemId: id, version: r.file, baseQuantity: '1', unallocated: [], operations: [{ id: `${id}-op`, seq: 10, name: `Make ${it.name}`, group: it.name, inputs }] }
      Object.assign(it, { weightKg: String(l.fields.weighs_kg), weightSource: rec(`${l.ref}, weight of one`) })
    }
    if (it.category === 'part' && !it.material && told(l.fields.material)) it.material = told(l.fields.material)
    if (it.category === 'part' && !it.weightKg && l.fields.weighs_kg !== undefined) Object.assign(it, { weightKg: String(l.fields.weighs_kg), weightSource: rec(`${l.ref}, weight of one`) })
    return {
      id: `in-${l.ref.slice(-180)}`, itemId: id, label: twins.has(l) || cut ? called : told(l.fields.name) || called, kind: 'component',
      quantity: perGroup?.toFixed() ?? null, unit: size ? (byPack ? 'pack' : 'piece') : unit, source: rec(l.ref),
    }
  }
  /** How many the product takes; null when its list does not say. */
  const amount = (l: (typeof r.read.lines)[number]) => (l.fields.purchase_units === undefined ? null : new Decimal(String(l.fields.purchase_units)))
  const top: Input[] = []
  for (const [g, lines] of groups) {
    if (!g) {
      for (const l of lines) top.push(inputOf(l, amount(l)))
      continue
    }
    // The group's multiplier: the one most of its lines carry; a line with another one keeps its total.
    const counts = new Map<number, number>()
    for (const l of lines) counts.set(Number(l.fields.multiplier), (counts.get(Number(l.fields.multiplier)) ?? 0) + 1)
    const mult = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0]
    const id = groupId(g)
    items[id] = { id, name: assemblyName(g), category: 'made', perPurchase: '1', prices: [], factors: [] }
    recipes[`${id}-v1`] = {
      id: `${id}-v1`, itemId: id, version: r.file, baseQuantity: '1', unallocated: [],
      operations: [{ id: `${id}-op`, seq: 10, name: `Assemble ${g}`, group: g, inputs: lines.map((l) => inputOf(l, amount(l)?.div(mult) ?? null)) }],
    }
    top.push({ id: `use-${id}`, itemId: id, label: assemblyName(g), kind: 'component', quantity: String(mult), unit: 'piece', source: rec(`${r.file}: ${g} multiplier`) })
  }
  // Parts the list shows inside other parts: each such line is a made item with its own parts, inside the one it goes into.
  // The innermost come first. One number, or one name, with the same parts each time is one item, used more than once.
  const assemblies = r.read.assemblies ?? [], same = new Map<string, string>(), names = new Map<string, string>()
  const build = (a: Assembly): Input => {
    const each = (n: Decimal | null) => n?.div(a.times) ?? null
    const inputs = [
      ...(inAssembly.get(a.ref) ?? []).map((l) => inputOf(l, each(amount(l)))),
      ...assemblies.filter((x) => x.into === a.ref).map((x) => ({ ...build(x), quantity: new Decimal(x.times).div(a.times).toFixed() })),
    ]
    const key = JSON.stringify([(a.code || a.name).toLowerCase(), a.unit ?? '', a.price ?? '', inputs.map((i) => [i.itemId, i.quantity, i.unit])])
    let id = same.get(key)
    if (!id) {
      id = groupId(a.code || a.name)
      same.set(key, id)
      const taken = names.has(a.name.toLowerCase()), name = taken ? `${a.name} (${a.code || a.ref.match(/row \d+$/)?.[0]})` : a.name
      names.set(a.name.toLowerCase(), id)
      items[id] = { id, name, category: 'made', ...(a.code ? { code: a.code } : {}), perPurchase: '1', prices: [], factors: [], ...(a.weighs ? { weightKg: String(a.weighs), weightSource: rec(`${a.ref}, weight of one`) } : {}) }
      // What putting it together costs, on top of its parts, is a cost of its own too.
      const whole = a.onTop ? `${name}, putting it together` : `${name}, bought whole`
      // Bought whole at its own price, with no price on what is inside: the price is a cost of its own, and no part.
      if (a.price !== undefined) {
        items[`${id}-price`] = { id: `${id}-price`, name: whole, category: 'charge', prices: [{ value: String(a.price), perUnit: a.unit ?? 'piece', source: rec(`${a.ref}, price of the assembly`) }], factors: [] }
        inputs.push({ id: `${id}-price`, itemId: `${id}-price`, label: whole, kind: 'driver', quantity: '1', unit: a.unit ?? 'piece', source: rec(a.ref) })
      }
      recipes[`${id}-v1`] = { id: `${id}-v1`, itemId: id, version: r.file, baseQuantity: '1', ...(a.unit ? { unit: a.unit } : {}), unallocated: [], operations: [{ id: `${id}-op`, seq: 10, name: `Assemble ${name}`, group: name, inputs }] }
    }
    return { id: `use-${a.ref.slice(-180)}`, itemId: id, label: items[id].name, kind: 'component', quantity: String(a.times), unit: a.unit ?? 'piece', source: rec(a.ref) }
  }
  for (const a of assemblies.filter((x) => !x.into)) top.push(build(a))
  const own = r.read.whole
  items[product.id] = { id: product.id, name: product.name, category: 'made', prices: [], factors: [], ...(own?.weighs_kg ? { weightKg: String(own.weighs_kg), weightSource: rec(`${r.file} row ${own.row}, weight of the whole product`) } : {}) }
  recipes[`${product.id}-v1`] = {
    id: `${product.id}-v1`, itemId: product.id, version: r.file, baseQuantity: '1', unallocated: [],
    operations: [{ id: `${product.id}-final`, seq: 10, name: 'Final assembly (no times in the file)', inputs: top }],
  }
  return { items, recipes }
}

/**
 * BOMs and their routing from an ERP's exports or a plant's own sheets (Odoo's four exports, or any confirmed BOM,
 * operations, work-centre and item-price tables: the readers give the same fields): products (items and their cost),
 * work centres (an hour of each, priced), BOMs (recipes; the first BOM of a product unless answers.bom_version says
 * otherwise) and operations. Only the BOMs are needed: with no operations the time is not counted; a step whose work
 * centre no rate prices keeps its time as the step's own, priced by its place's drivers on the map (R5); with no item
 * prices the parts are not priced, each named as not counted. A BOM line's unit and an
 * item's price unit are kept (2.5 kg of steel at $1.20 a kg), and an item's weight unless the reader flagged the weights
 * as placeholders. answers.allocate: a line naming no operation on a routed BOM is consumed at the first operation
 * when it is 'the first operation', else held.
 */
export function odooModel(set: { boms: IntakeResult; operations?: IntakeResult; workCentres?: IntakeResult; items?: IntakeResult }, answers: { allocate?: string }): Model {
  for (const r of Object.values(set)) if (r) usable(r)
  const items: Record<string, Item> = {}
  const recipes: Record<string, Recipe> = {}
  const itemLines = set.items?.read.lines ?? []
  const placeholderWeights = (set.items?.read.flags ?? []).some((f) => f.code === 'implausible_weights')
  const itemFor = (name: string): Item => {
    const id = slug(name)
    if (!items[id]) {
      const p = itemLines.find((l) => l.fields.name === name)
      const kg = p && !placeholderWeights && Number(p.fields.weight_kg) > 0 ? String(p.fields.weight_kg) : null
      items[id] = {
        id, name, category: 'part', perPurchase: '1',
        // The company's own code: the item master's reference (Odoo's Internal Reference), when it gives one.
        ...(p?.fields.part_number ? { code: String(p.fields.part_number) } : {}),
        prices: p ? [{ value: String(p.fields.unit_cost), perUnit: p.fields.unit ? String(p.fields.unit) : 'piece', source: rec(`${p.ref}, Cost`) }] : [],
        factors: [],
        ...(kg ? { weightKg: kg, weightSource: rec(`${p!.ref}, weight`) } : {}),
      }
    }
    return items[id]
  }
  for (const w of set.workCentres?.read.lines ?? []) {
    const id = `wc-${slug(String(w.fields.work_centre))}`
    items[id] = { id, name: `${w.fields.work_centre} time`, category: 'labour', prices: [{ value: String(w.fields.rate_per_hour), perUnit: 'h', source: rec(`${w.ref}, Cost per hour`) }], factors: [] }
  }
  const bomsOf = new Map<string, Array<{ ref: string; base: string; baseUnit: string; lines: (typeof set.boms.read.lines) }>>()
  for (const l of set.boms.read.lines) {
    const product = String(l.fields.product), ref = String(l.fields.bom)
    const list = bomsOf.get(product) ?? []
    let bom = list.find((b) => b.ref === ref)
    if (!bom) { bom = { ref, base: String(l.fields.base || '1'), baseUnit: String(l.fields.base_unit ?? '').trim(), lines: [] }; list.push(bom) }
    bom.lines.push(l)
    bomsOf.set(product, list)
  }
  for (const [product, list] of bomsOf) {
    const bom = list[0]
    const made = itemFor(product)
    made.category = 'made'
    const rid = `${made.id}-v1`
    const operations: Operation[] = (set.operations?.read.lines ?? [])
      .filter((o) => o.fields.product === product)
      .map((o) => {
        const id = `${rid}-${slug(String(o.fields.operation))}`, centre = `wc-${slug(String(o.fields.work_centre))}`
        // R5: a work centre the rates price takes the time as its labour (R2: that time is also the step's at its place).
        // One no rate prices (a plant's own routing with no rate sheet) gives the step its own time at its place, as a
        // step built on the map has: the place's drivers price it. Before, the time named a rate item never made.
        const time: Input = items[centre]
          ? { id: `${id}-time`, itemId: centre, label: `${o.fields.work_centre} time`, kind: 'driver', quantity: String(o.fields.minutes), unit: 'min', source: rec(`${o.ref}, Manual Duration`) }
          : { id: `${id}-time`, itemId: '', label: 'Time at the step', kind: 'time', quantity: String(o.fields.minutes), unit: 'min', source: rec(`${o.ref}, minutes`) }
        return { id, seq: Number(o.fields.sequence ?? 0), name: String(o.fields.operation), workCentre: String(o.fields.work_centre ?? ''), group: String(o.fields.work_centre ?? ''), inputs: [time] }
      })
    const routed = operations.length > 0
    if (!routed) operations.push({ id: `${rid}-no-routing`, seq: 10, name: 'No routing in the record', remark: 'the export holds no operation for this BOM', inputs: [] })
    const first = [...operations].sort((a, b) => a.seq - b.seq)[0]
    const unallocated: Input[] = []
    for (const l of bom.lines) {
      if (l.fields.quantity !== undefined && Number(l.fields.quantity) === 0) continue // none of it is in this product
      const named = l.fields.operation ? operations.find((o) => o.name === l.fields.operation) : undefined
      const input: Input = {
        id: `${rid}-${l.ref}`, itemId: itemFor(String(l.fields.component)).id, label: String(l.fields.component), kind: 'component',
        quantity: l.fields.quantity == null ? null : String(l.fields.quantity), unit: l.fields.unit ? String(l.fields.unit) : 'piece', source: rec(l.ref), placed: named || !routed ? 'named' : 'first-operation',
      }
      if (named || !routed) (named ?? first).inputs.push(input)
      else if (answers.allocate === 'the first operation') first.inputs.push(input)
      else unallocated.push(input)
    }
    // MOD-2: the BOM's own unit is the product's declared unit (Odoo's "Units" is a piece).
    recipes[rid] = { id: rid, itemId: made.id, version: bom.ref, baseQuantity: bom.base, ...(bom.baseUnit && !isPiece(bom.baseUnit) ? { unit: bom.baseUnit } : {}), operations, unallocated }
  }
  return { items, recipes }
}

/** A person's answer for a part whose spec page has moved: the weight of one piece and the material, and where from. */
export interface MovedAnswer { weight_g: string; material: string | null; source: string }

/**
 * Spec records onto a parts list's model (layer 5): each part's page by its exact part number, a moved page by the
 * list's own link to it; the weight of one piece and the stated material onto the item. No factor is set here (doc 14,
 * R1): the stated material is read for a USLCI suggestion (lib/factors/materials.ts) that waits until a person uses it.
 * A part whose page states no material gets no suggestion: it stays uncounted, never guessed.
 */
export function applySpecs(model: Model, list: IntakeResult, specs: IntakeResult, answers: { moved_page?: Record<string, MovedAnswer> }): Model {
  usable(list)
  usable(specs)
  const urlOf = new Map<string, string>()
  for (const l of list.read.lines) if (l.fields.part_number && l.fields.url) urlOf.set(String(l.fields.part_number), String(l.fields.url))
  const bySku = new Map<string, (typeof specs.read.lines)[number]>()
  const byUrl = new Map<string, (typeof specs.read.lines)[number]>()
  for (const l of specs.read.lines) {
    if (l.fields.sku) bySku.set(String(l.fields.sku), l)
    byUrl.set(String(l.fields.url), l)
  }
  const items: Record<string, Item> = {}
  for (const [id, item] of Object.entries(model.items)) {
    if (item.category !== 'part') { items[id] = item; continue }
    const url = urlOf.get(id)
    const page = bySku.get(id) ?? (url ? byUrl.get(url) : undefined)
    const moved = page?.fields.moved === 'yes' && url ? answers.moved_page?.[url] : undefined
    let weightG: string | null = null
    let weightSource: Source | undefined
    let material: string | null = null
    if (page && page.fields.weight_g !== undefined) {
      weightG = String(page.fields.weight_g)
      weightSource = { label: `${page.ref}: weight of one piece`, url: String(page.fields.url), kind: 'published' }
      material = page.fields.material ? String(page.fields.material) : null
    } else if (moved) {
      weightG = moved.weight_g
      weightSource = { label: `answer to "moved_page": ${moved.source}`, url, kind: 'answer' }
      material = moved.material
    }
    items[id] = {
      ...item,
      weightKg: weightG == null ? item.weightKg ?? null : new Decimal(weightG).div(1000).toFixed(),
      ...(weightSource ? { weightSource } : {}),
      material: material ?? item.material ?? null,
    }
  }
  return { ...model, items }
}

