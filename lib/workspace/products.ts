/**
 * Products (stage D, M1 and M2 of the finish plan): a product is built from confirmed files (a parts list with its
 * spec records, Odoo's exports, the site's ITAC record) or started blank and built in the editor. Its answer is the
 * engine's (cost, carbon, mass, what is not counted and why). The editor's actions collect in a draft shown before and
 * after; Save makes the next version (every save its own, S9), Discard drops it; nothing saves on
 * its own. A confirmed document's figure (an
 * EPD's GWP) becomes a Library item's supplier factor, and every product using the item gets a new version with it.
 */
import { clip } from '@/lib/text/clip'
import Decimal from 'decimal.js'
import { countsAs } from '@/lib/workspace/shares'
import { countsWhole, pricedWhole, wholeFactor } from '@/lib/model/whole'
import { factorOfStudy, STUDIES, type StudyKey } from '@/lib/factors/studies'
import { applyChanges, checkModel, currentFirst, evaluate, explode, factorOf, inForce, isPack, isPiece, isStepTimeBasis, itemsUsed, ModelError, modelOf } from '@/lib/model/engine'
import type { Change, DatedValue, FactorValue, Input, InputResult, Item, Model, Operation, ProductResult, Recipe, Source } from '@/lib/model/types'
import { IMPACT_CODES, type ImpactCode } from '@/lib/model/impacts'
import { applySpecs, odooModel, partsListModel, type MovedAnswer } from '@/lib/intake/map'
import { INSIDE } from '@/lib/intake/inside'
import type { IntakeResult } from '@/lib/intake'
import { addList } from '@/lib/intake/beside'
import { choicesOf, JoinError, joinParts, takers, type Choice, type OwnList, type Takes } from '@/lib/intake/join'
import { ODD_ROWS } from '@/lib/intake/odd'
import { LISTS, PART_NAME } from '@/lib/intake/read'
import { sapEntities, sapModel } from '@/lib/connectors/sap/model'
import { fileById, statedResult, WorkspaceError } from './files'
import type { ItacRecord } from './itac'
import { siteFactors } from './site'
import { unitFamily } from '@/lib/units'
import { unitWords } from '@/lib/intake/rules'
import { SOURCE_KINDS, grouped } from '@/lib/ui/format'
import { carbonWhy } from './leaves'
import type { Product, SiteShare, Workspace } from './types'

export const today = () => new Date().toISOString().slice(0, 10)
const now = () => new Date().toISOString()
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'product'

export const productById = (ws: Workspace, id: string): Product => {
  const p = ws.products.find((x) => x.id === id)
  if (!p) throw new WorkspaceError(`no product ${id} in this workspace`)
  return p
}
export const latestModel = (p: Product): Model => p.versions[p.versions.length - 1].model
const uniqueId = (ws: Workspace, want: string) => {
  let id = slug(want), n = 2
  while (ws.products.some((p) => p.id === id)) id = `${slug(want)}-${n++}`
  return id
}
function addProduct(ws: Workspace, p: Omit<Product, 'draft' | 'positions'>): Product {
  checkModel(latestModel(p as Product))
  const product: Product = { ...p, draft: [], positions: {} }
  ws.products.push(product)
  for (const fid of p.files) fileById(ws, fid).usedBy.push(product.id)
  return product
}

/** The product's answer as of a date: the saved version's, and with the open draft applied (before and after). */
export function productAnswer(p: Product, asOf = today()): { saved: ProductResult; draft: ProductResult | null; unitsPerYear?: string } {
  const model = latestModel(p)
  const saved = withSiteShare(evaluate(model, p.itemId, { asOf }), p.siteShare)
  const draft = p.draft.length ? withSiteShare(evaluate(model, p.itemId, { asOf, changes: p.draft }), p.siteShare) : null
  return { saved, draft, ...(p.unitsPerYear ? { unitsPerYear: p.unitsPerYear } : {}) }
}

/**
 * R5a: how a product's share of the site's rest was split, in words with its working: by units made, or by the key a
 * person chose on the map (cost by machine hours, carbon by kWh) with this product's quantity of the place's total, the
 * place named (a buyer reads it in a PACT file with no map beside it). One
 * wording for the product page, its report, its PACT file and the cost workbook.
 */
export function shareKey(k: NonNullable<SiteShare['keys']>['cost'] | undefined, what: string, place?: string): string {
  if (!k || k.kind === 'made' || k.quantity == null || k.total == null || new Decimal(k.total).isZero()) return `${what} by units made`
  return `${what} by ${k.kind === 'machine_h' ? 'machine hours' : 'kWh'}: this product's ${grouped(new Decimal(k.quantity).toDecimalPlaces(3).toFixed())} ${k.unit ?? (k.kind === 'machine_h' ? 'h' : 'kWh')} of ${place ? `${place}'s` : "the place's"} ${grouped(new Decimal(k.total).toDecimalPlaces(3).toFixed())} (${new Decimal(k.quantity).div(k.total).times(100).toDecimalPlaces(2).toFixed()}%)`
}

/**
 * LNK-1: a product made at the site carries its share of the site's bills for the year (the shares run, by units made),
 * per one of what it made: one operation, "Share of the site's energy", beside its own recipe. When the records give no
 * unit for what was made, the share is not divided: it is named as not counted per unit, with why, never a guess.
 */
export function withSiteShare(res: ProductResult, share: SiteShare | undefined): ProductResult {
  if (!share) return res
  const operationId = 'site-share'
  // Thousands grouped, as every other screen shows them ("$396,500.00 and 1,207,256.899 kg").
  const dollars = (x: string) => '$' + grouped(new Decimal(x).toFixed(2))
  const kgShown = grouped(new Decimal(share.kg).toFixed(3))
  const six = (x: string) => grouped(new Decimal(x).toFixed(6))
  // R2: when the steps carry part of the bills, the share is of the rest (standing load and what no driver explains).
  const carried = share.carriedCost != null && new Decimal(share.carriedCost).gt(0)
  // R5a: spend placed at the site's rest joins the shared cost (dollars only: no carbon is counted for spend), so the
  // card names it beside the bills; on a product per piece it can be most of the share.
  const spend = share.spendCost != null && new Decimal(share.spendCost).gt(0) ? new Decimal(share.spendCost) : null
  const andSpend = spend ? ' and overhead spend' : ''
  const spendPart = spend ? `the overhead spend placed at the site's rest (Plant map, Pools) ${dollars(spend.toFixed())}, dollars only: no carbon is counted for it` : ''
  const label = carried
    // R4: the carbon of the whole bills and of what the steps carry, beside their dollars, so the share can be rebuilt.
    ? `${share.place}'s bills no step carries${andSpend}, ${share.year}: ${dollars(share.cost)} and ${kgShown} kg CO2e for this product (the bills ${dollars(share.billsCost)} and ${grouped(new Decimal(share.billsKg).toFixed(3))} kg CO2e; every product's steps carry ${dollars(share.carriedCost!)}${share.carriedKg != null ? ` and ${grouped(new Decimal(share.carriedKg).toFixed(3))} kg` : ''} of them${spend ? `; ${spendPart}` : ''})`
    : `${share.place}'s bills${andSpend}, ${share.year}: ${dollars(share.cost)} and ${kgShown} kg CO2e${spend ? ` (${spendPart})` : ''}`
  const made = `${new Decimal(share.units).toNumber().toLocaleString('en-US')} made${share.unit ? ` (unit: ${unitWords(share.unit)})` : ''}`
  // R5a: the rest is shared by a key a person chose (cost by machine hours, carbon by kWh); its working, said once.
  const keysSaid = share.keys ? `Shared ${shareKey(share.keys.cost, 'cost', share.place)}; ${shareKey(share.keys.carbon, 'carbon', share.place)}. ` : ''
  const spendSaid = spend ? `The shared cost holds ${dollars(spend.toFixed())} of overhead spend placed at the site's rest (Plant map, Pools). ` : ''
  const input: InputResult = {
    inputId: operationId, itemId: 'site-energy', label, kind: 'driver', operationId,
    quantity: share.perUnitCost != null ? '1' : null, unit: share.unit ?? 'unit not given', cost: share.perUnitCost, kg: share.perUnitKg, massKg: null,
    price: null, factor: null, notCounted: share.why ? [share.why] : [], questions: [],
    // On screen each per-unit figure is rounded once, to 6 places, and the tie is said to be worked on the unrounded
    // figure; the product report (an export) cites the unrounded figures (traceExact).
    trace: share.perUnitCost != null
      ? `${keysSaid}${spendSaid}${dollars(share.cost)} / ${made} = $${six(share.perUnitCost)}; ${kgShown} kg / ${made} = ${six(share.perUnitKg ?? '0')} kg (each to 6 places; worked on the unrounded figures, times the ${grouped(new Decimal(share.units).toFixed())} made they give the site's share to the cent and the gram)`
      : `${dollars(share.cost)} and ${kgShown} kg for the ${made}, not divided: ${share.why}`,
    traceExact: share.perUnitCost != null
      ? `${dollars(share.cost)} / ${made} = $${share.perUnitCost}; ${kgShown} kg / ${made} = ${share.perUnitKg} kg`
      : undefined,
  }
  // Its seq only orders it after the recipe's own steps; it is never shown (unnumbered).
  // A card of its own on the canvas (lib/workspace/canvas.ts), on no line: the site is not a step (fault 13).
  const operation = { operationId, seq: 9999, unnumbered: true as const, name: carried ? `Share of ${share.place}'s bills no step carries${andSpend}, ${share.year}` : `Share of the site's energy${andSpend}, ${share.year}`, cost: share.perUnitCost ?? '0', kg: share.perUnitKg ?? '0', inputs: [input] }
  // Not divided: on the product as an input not counted, with why (as the engine marks any input it cannot count).
  if (share.perUnitCost == null) return { ...res, operations: [...res.operations, operation], notCounted: [...res.notCounted, input] }
  const add = (a: string, b: string) => new Decimal(a).plus(b).toFixed()
  const restCost = new Decimal(share.billsCost).minus(share.carriedCost ?? 0).plus(spend ?? 0)
  const overheadPerOne = spend && restCost.gt(0) ? new Decimal(share.perUnitCost).times(spend).div(restCost) : new Decimal(0)
  return {
    ...res,
    cost: add(res.cost, share.perUnitCost), kg: add(res.kg, share.perUnitKg!),
    // The site's own records, never a factor rule: its carbon is the bills' quantities at the site's factors.
    kgFromSiteRecords: add(res.kgFromSiteRecords ?? '0', share.perUnitKg!),
    // R5a: the part of the share that is overhead spend (not the bills) is its own category, in the rest's own proportion.
    costByCategory: { ...res.costByCategory, energy: add(res.costByCategory.energy ?? '0', new Decimal(share.perUnitCost).minus(overheadPerOne).toFixed()), ...(overheadPerOne.gt(0) ? { overhead: add(res.costByCategory.overhead ?? '0', overheadPerOne.toFixed()) } : {}) },
    operations: [...res.operations, operation],
  }
}

/**
 * The saved answer, or why the product cannot be computed (a recipe that makes itself, say): a list of products (ties,
 * coverage, the report catalogue) goes on without it and says why, as the products list does.
 */
export function savedOrWhy(p: Product, asOf = today()): { res: ProductResult; why: null } | { res: null; why: string } {
  try { return { res: productAnswer(p, asOf).saved, why: null } } catch (e) { if (e instanceof ModelError) return { res: null, why: e.message }; throw e }
}

/** How many of a made part one use of it stands for (the engine multiplies the part's own result by it). */
export function madeCount(i: { cost: string | null; kg: string | null; massKg: string | null; made?: ProductResult; madeQuantity?: string | null }): Decimal {
  // The engine states it (MOD-3: in the made part's own unit); the ratios below are for results saved before it did.
  if (i.madeQuantity != null) return new Decimal(i.madeQuantity)
  const m = i.made!
  for (const [a, b] of [[i.massKg, m.massKg], [i.cost, m.cost], [i.kg, m.kg]] as const) if (a != null && new Decimal(b).gt(0)) return new Decimal(a).div(b)
  return new Decimal(0)
}

/** Every input not counted, inside made components too (the rover's motors sit in its sub-assemblies), with its mass for one of the product. */
export function notCountedAll(res: ProductResult, under: string[] = [], scale = new Decimal(1), figure: 'any' | 'carbon' = 'any', paid = false): Array<{ label: string; why: string; under: string | null; massKg: string | null }> {
  const out: Array<{ label: string; why: string; under: string | null; massKg: string | null }> = []
  // R4: 'carbon' is the inputs whose carbon is not counted, with only their carbon reasons: a missing price is the cost's,
  // and a step's time carries no carbon of its own (the rates along it are priced, LANG-7).
  // Inside a part bought at one price for all of it, nothing's price is missing.
  const priced = paid || pricedWhole(res), counted = (i: ProductResult['unallocated'][number]) => (priced ? i.notCounted.filter((x) => !/^no price for /.test(x)) : i.notCounted)
  const why = (i: ProductResult['unallocated'][number]) => (figure === 'carbon' ? [carbonWhy(i)].filter(Boolean) : counted(i))
  const missing = (i: ProductResult['unallocated'][number]) => (isStepTimeBasis(i) ? false : figure === 'carbon' && i.kind !== 'time' ? i.kg == null : counted(i).length > 0)
  const add = (i: ProductResult['unallocated'][number]) => out.push({ label: i.label, why: why(i).join('; ') || 'no factor', under: under.length ? under.join(' > ') : null, massKg: i.massKg == null ? null : new Decimal(i.massKg).times(scale).toFixed() })
  for (const o of res.operations) for (const i of o.inputs) {
    // A made part its recipe cannot use (a premix made per kg, used by the litre with no density) is named whole.
    if (i.made && missing(i) && why(i).length) add(i)
    else if (i.made) out.push(...notCountedAll(i.made, [...under, i.label], scale.times(madeCount(i)), figure, priced))
    else if (missing(i)) add(i)
  }
  for (const i of res.unallocated) if (missing(i)) add(i)
  return out
}

/** Time, energy and charges are what making it takes, not what it is made of: the Recipe view leaves them out (LANG-7). */
const NOT_A_COMPONENT = new Set(['labour', 'energy', 'charge'])

/**
 * The Recipe view (LANG-7): the components one product explodes into, pieces and purchases counted only over what comes
 * in pieces or packs (never minutes added to pieces), and the BOM it comes from: its number, valid from, base quantity,
 * plant and levels. The rover's 792 pieces in 172 purchases.
 */
export function productExplosion(p: Product, asOf = today(), library: Record<string, { name: string; category: string; code?: string | null; perPurchase?: string | null }> = {}) {
  const model = latestModel(p)
  const ex = explode(model, p.itemId, asOf)
  let purchases = new Decimal(0), pieces = new Decimal(0)
  // 2026-12-10: a product built by clicks uses Library items its own model does not list (the page said "cannot be
  // exploded" for every such product); each is read from the Library. A transport leg is no component (it is on Drivers).
  const itemOf = (id: string) => model.items[id] ?? library[id] ?? null
  // A part whose amount no record gives is a component too: it is listed with none, and adds nothing to the pieces.
  const used = itemsUsed(model, p.itemId, asOf)
  const component = (id: string, unit: string) => !NOT_A_COMPONENT.has(itemOf(id)?.category as any) && unitFamily(unit) !== 'transport'
  const rows = Object.entries(ex.items).filter(([id, v]) => component(id, v.unit)).map(([id, v]) => {
    const it = itemOf(id) ?? { name: id, category: 'unknown', code: null, perPurchase: null }
    // Pieces however the records spell them (piece, pc, Units, each); a pack by its pieces per pack.
    const counted = isPack(v.unit) || isPiece(v.unit)
    const per = isPack(v.unit) ? it.perPurchase ?? null : isPiece(v.unit) ? '1' : null
    if (counted) purchases = purchases.plus(v.quantity)
    if (per) pieces = pieces.plus(new Decimal(v.quantity).times(per))
    return { itemId: id, name: it.name, code: it.code ?? null, quantity: String(v.quantity) as string | null, unit: v.unit, piecesPerPurchase: per, byQuantity: !counted, moreNotKnown: used.get(id)?.noAmount ?? false }
  })
  for (const [id, u] of used) if (!ex.items[id] && component(id, u.unit)) rows.push({ itemId: id, name: itemOf(id)?.name ?? id, code: itemOf(id)?.code ?? null, quantity: null, unit: u.unit, piecesPerPurchase: null, byQuantity: false, moreNotKnown: true })
  const recipe = model.recipes[model.items[p.itemId].recipeId ?? '']
  // Levels: the product's own BOM is one; each made part inside adds its own below it.
  const depth = (itemId: string, seen: string[]): number => {
    const r = model.recipes[model.items[itemId]?.recipeId ?? '']
    if (!r || seen.includes(r.id)) return 0
    const inner = [...r.operations.flatMap((o) => o.inputs), ...r.unallocated].filter((i) => model.items[i.itemId]?.recipeId).map((i) => depth(i.itemId, [...seen, r.id]))
    return 1 + Math.max(0, ...inner)
  }
  const plant = typeof p.answers?.sap_plant === 'string' ? p.answers.sap_plant : null
  return {
    rows, purchases: purchases.toFixed(), pieces: pieces.toFixed(), byQuantity: rows.filter((r) => r.byQuantity).length,
    bom: recipe ? { version: recipe.version, validFrom: recipe.validFrom ?? null, baseQuantity: recipe.baseQuantity, unit: recipe.unit ?? 'piece', plant, levels: depth(p.itemId, []) } : null,
  }
}

// ── Building a product ──────────────────────────────────────────────────────

/** A confirmed parts list with nothing left to ask that would change what is in it, and what its amounts count. */
function readyList(ws: Workspace, fileId: string, then = 'make the product'): { name: string; list: IntakeResult; pack: string } {
  const list = statedResult(ws, fileId), { name, answers } = fileById(ws, fileId)
  if (list.read.lines.length === 0) throw new WorkspaceError(`${name} has no lines read: confirm its columns first`)
  const packAsked = list.asked.some((q) => q.code === 'pack')
  const pack = answers.pack ?? (packAsked ? undefined : 'packs')
  if (!pack) throw new WorkspaceError(`${name} asks whether its quantities count packs or pieces: answer that first`)
  const unnamed = list.asked.filter((q) => q.code.startsWith(PART_NAME)).map((q) => /row (\d+)$/.exec(q.covers[0])?.[1] ?? q.covers[0])
  if (unnamed.length) throw new WorkspaceError(`${name} does not say what the part is on row${unnamed.length > 1 ? 's' : ''} ${unnamed.join(', ')}. Open it on Records and say what each one is called, then ${then}`)
  const odd = list.asked.find((q) => q.code.startsWith(ODD_ROWS))
  if (odd) throw new WorkspaceError(`${name} has ${odd.covers.length === 1 ? 'a row that does' : `${odd.covers.length} rows that do`} not look like the others. Open it on Records and say ${odd.covers.length === 1 ? 'whether it is a part' : 'which are parts'}, then ${then}`)
  if (list.asked.some((q) => q.code === INSIDE)) throw new WorkspaceError(`${name} takes more than one of an assembly. Open it on Records and say whether the amounts inside it are for one assembly or for all of them, then ${then}`)
  if (list.asked.some((q) => q.code.startsWith(LISTS))) throw new WorkspaceError(`${name} holds more than one list. Open it on Records and say whether they all go into one product, or which one to read, then ${then}`)
  if (list.read.lines.every((l) => l.fields.purchase_units !== undefined && Number(l.fields.purchase_units) === 0)) throw new WorkspaceError(`${name} gives 0 of every part: check which column says how many go into one, on Records`)
  return { name, list, pack }
}

/** A parts list (confirmed) and, if dropped, its spec records with the person's answers about pages that moved; and the parts whose own lists the person joined, then the lists that stand beside it. */
export function productFromPartsList(ws: Workspace, opts: { listFileId: string; specsFileId?: string; name: string; joins?: JoinAsked[]; lists?: ListAsked[] }): Product {
  if (!opts.listFileId) throw new WorkspaceError('choose the parts list first (a parts list whose columns are confirmed on Records)')
  const { list, pack } = readyList(ws, opts.listFileId)
  const id = uniqueId(ws, opts.name)
  let model = partsListModel(list, { pack }, { id, name: opts.name })
  const files = [opts.listFileId]
  const answers: Record<string, unknown> = { pack }
  if (opts.specsFileId) {
    const specsFile = fileById(ws, opts.specsFileId)
    const moved = specsFile.answers.moved_page ? (JSON.parse(specsFile.answers.moved_page) as Record<string, MovedAnswer>) : {}
    model = applySpecs(model, list, specsFile.result, { moved_page: moved })
    files.push(opts.specsFileId)
    answers.moved_page = moved
  }
  let note = `built from ${files.map((f) => fileById(ws, f).name).join(' and ')}`
  const done: string[] = []
  for (const j of opts.joins ?? []) {
    const r = joined(ws, model, id, j)
    model = r.model
    done.push(r.note)
    if (!files.includes(j.fileId)) files.push(j.fileId)
  }
  for (const l of opts.lists ?? []) {
    const r = listed(ws, model, id, l, files)
    model = r.model
    done.push(r.note)
    if (!files.includes(l.fileId)) files.push(l.fileId)
  }
  if (done.length) note = clip(`${note}; ${done.join('; ')}`, 1000)
  return addProduct(ws, { id, name: opts.name, itemId: id, versions: [{ version: 1, savedAt: now(), note, model }], files, answers })
}

// ── A part's own list, joined to the product that takes it (lib/intake/join.ts) ──

/** One match a person confirmed: this part's parts are on that list (all of it, or the made part on row `part`). */
export interface JoinAsked { itemId: string; fileId: string; part?: string; keep?: boolean }
export const joinAsked = (x: any): JoinAsked => ({ itemId: String(x?.itemId ?? ''), fileId: String(x?.fileId ?? ''), ...(x?.part ? { part: String(x.part) } : {}), ...(x?.keep === true || x?.keep === '1' ? { keep: true } : {}) })

function joined(ws: Workspace, model: Model, productItemId: string, j: JoinAsked) {
  const { name, list, pack } = readyList(ws, j.fileId, 'join it')
  try {
    const r = joinParts(model, productItemId, j.itemId, { list, pack, part: j.part }, { keep: j.keep, asOf: today() })
    return { ...r, note: `the parts of ${model.items[j.itemId].name} from ${name}` }
  } catch (e) {
    throw e instanceof JoinError ? new WorkspaceError(e.message) : e
  }
}

// ── A list that stands beside the product's own (lib/intake/beside.ts) ──

/** One list the person added: what it is a list of, and how many of it go into one product. */
export interface ListAsked { fileId: string; part?: string; name: string; amount: string }
export const listAsked = (x: any): ListAsked => ({ fileId: String(x?.fileId ?? ''), ...(x?.part ? { part: String(x.part) } : {}), name: String(x?.name ?? ''), amount: String(x?.amount ?? '1') })

function listed(ws: Workspace, model: Model, productItemId: string, l: ListAsked, files: string[]) {
  const { name, list, pack } = readyList(ws, l.fileId, 'add it')
  if (!l.part && files.includes(l.fileId)) throw new WorkspaceError(`${name} is in this product already`)
  try {
    const r = addList(model, productItemId, { list, pack, part: l.part }, { name: l.name, amount: l.amount, asOf: today() })
    return { ...r, note: `${l.amount.trim() === '1' ? '' : `${l.amount.trim()} of `}${r.model.items[r.itemId].name} from ${name}` }
  } catch (e) {
    throw e instanceof JoinError ? new WorkspaceError(e.message) : e
  }
}

/** What each list would add, one after another, with the matches the person ticked first: a list is weighed against the ones before it. */
export function listPreviews(ws: Workspace, o: { productId?: string; listFileId?: string; name?: string }, joins: JoinAsked[], lists: ListAsked[]): JoinPreview[] {
  const to = joinTo(ws, o), files = [...to.files]
  let model = to.model
  const step = <T extends { model: Model }>(fileId: string, run: () => T): T => { const r = run(); model = r.model; files.push(fileId); return r }
  for (const j of joins) try { step(j.fileId, () => joined(ws, model, to.itemId, j)) } catch (e) { if (!(e instanceof WorkspaceError || e instanceof ModelError)) throw e }
  return lists.map((l) => {
    try { const r = step(l.fileId, () => listed(ws, model, to.itemId, l, files)); return { lines: r.lines, pieces: r.pieces, said: r.said } } catch (e) {
      if (e instanceof WorkspaceError || e instanceof ModelError) return { lines: 0, pieces: 0, said: [], not: e.message }
      throw e
    }
  })
}

/** Add a list to a product that is already made: its next version. */
export function listToProduct(ws: Workspace, p: Product, l: ListAsked): { alsoSaved: string[] } {
  if (p.draft.length) throw new WorkspaceError(`${p.name} has an open draft: save or discard it first`)
  const before = latestModel(p), r = listed(ws, before, p.itemId, l, p.files)
  return saveWithFile(ws, p, before, r.model, `added ${r.note}`, l.fileId)
}

/** What the parts are looked for in: a product that is made, or the one a list would make. */
function joinTo(ws: Workspace, o: { productId?: string; listFileId?: string; name?: string }): { model: Model; itemId: string; files: string[]; product?: Product } {
  if (o.productId) { const p = productById(ws, o.productId); return { model: latestModel(p), itemId: p.itemId, files: p.files, product: p } }
  const { list, pack } = readyList(ws, o.listFileId ?? ''), id = uniqueId(ws, o.name || 'New product')
  return { model: partsListModel(list, { pack }, { id, name: o.name || 'New product' }), itemId: id, files: [o.listFileId!] }
}

/** What joining would do, before it is done; `not`: why it cannot be. */
export interface JoinPreview { lines: number; pieces: number; said: string[]; not?: string }
export interface JoinOffer extends Omit<Takes, 'by'> { by: Array<JoinPreview & { choice: Choice; on: 'number' | 'name' }> }
export interface JoinOffers { parts: JoinOffer[]; lists: Choice[]; others: Array<{ itemId: string; name: string; code: string | null; takes: string | null }>; waiting: Array<{ file: string; why: string }> }

export function joinPreview(ws: Workspace, o: { productId?: string; listFileId?: string; name?: string }, j: JoinAsked): JoinPreview {
  const to = joinTo(ws, o)
  return previewOf(ws, to, j)
}
function previewOf(ws: Workspace, to: { model: Model; itemId: string; product?: Product }, j: JoinAsked): JoinPreview {
  try {
    const r = joined(ws, to.model, to.itemId, j), also = to.product ? sharedBetween(ws, to.product, to.model, r.model).products : []
    return { lines: r.lines, pieces: r.pieces, said: [...r.said, ...(also.length ? [`${also.map((q) => q.name).join(', ')} ${also.length === 1 ? 'makes' : 'make'} this part too, and ${also.length === 1 ? 'gets' : 'each get'} the same parts as a new version`] : [])] }
  } catch (e) {
    if (e instanceof WorkspaceError || e instanceof ModelError) return { lines: 0, pieces: 0, said: [], not: e.message }
    throw e
  }
}

/**
 * The parts of a product that may have a list of their own, and the lists to choose from. A match on a number or a name is
 * put forward with what it would do; nothing is joined until the person says so.
 */
export function joinOffers(ws: Workspace, o: { productId?: string; listFileId?: string; name?: string }): JoinOffers {
  const to = joinTo(ws, o), lists: Choice[] = [], waiting: JoinOffers['waiting'] = [], own = new Map<string, OwnList>()
  for (const f of ws.files) {
    if (f.result.kind.value !== 'bom' || f.id === o.listFileId || f.result.read.values.sap_entity || Object.keys(f.result.read.products ?? {}).length) continue
    try {
      const { list, pack } = readyList(ws, f.id, 'join it')
      own.set(f.id, { list, pack })
      // A list in the product already brought its own assemblies with it; a sheet of made parts brought only the ones joined.
      const here = to.files.includes(f.id)
      for (const c of choicesOf(f.id, { list, pack })) if (!here || !c.part || list.read.apart) lists.push(here && !c.part ? { ...c, aside: 'in this product already' } : c)
    } catch (e) {
      if (!(e instanceof WorkspaceError)) throw e
      waiting.push({ file: f.name, why: e.message })
    }
  }
  const found = takers(to.model, to.itemId, lists), at = new Set(found.map((x) => x.itemId))
  const parts = found.map(({ by, ...x }) => ({ ...x, by: by.map((b) => ({ ...b, ...previewOf(ws, to, { itemId: x.itemId, fileId: b.choice.fileId, part: b.choice.part, ...(x.keep ? { keep: true } : {}) }) })) }))
  const others = usedPieces(to.model, to.itemId).filter((x) => !at.has(x.itemId))
  return { parts, lists, others, waiting }
}

/** Every part the product takes by the piece, with how many. */
function usedPieces(m: Model, productItemId: string): JoinOffers['others'] {
  const n = new Map<string, Decimal | null>()
  for (const r of Object.values(m.recipes)) for (const i of [...r.operations.flatMap((op) => op.inputs), ...r.unallocated]) {
    if (i.kind !== 'component' || i.leg || i.itemId === productItemId || !(isPiece(i.unit) || isPack(i.unit))) continue
    const had = n.get(i.itemId)
    n.set(i.itemId, had === null || i.quantity == null ? null : (had ?? new Decimal(0)).plus(i.quantity))
  }
  return [...n].flatMap(([itemId, takes]) => (m.items[itemId] ? [{ itemId, name: m.items[itemId].name, code: m.items[itemId].code ?? null, takes: takes?.toFixed() ?? null }] : [])).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
}

/** Join a part's own list to a product that is already made: its next version. */
export function joinToProduct(ws: Workspace, p: Product, j: JoinAsked): { alsoSaved: string[] } {
  if (p.draft.length) throw new WorkspaceError(`${p.name} has an open draft: save or discard it first`)
  const before = latestModel(p), r = joined(ws, before, p.itemId, j)
  return saveWithFile(ws, p, before, r.model, `added ${r.note}`, j.fileId)
}
/** The next version, with the list it came from kept as one of the product's files. */
function saveWithFile(ws: Workspace, p: Product, before: Model, model: Model, note: string, fileId: string): { alsoSaved: string[] } {
  const also = saveShared(ws, p, before, model, () => commitVersion(p, model, clip(note, 1000))), file = fileById(ws, fileId)
  if (!p.files.includes(fileId)) p.files.push(fileId)
  if (!file.usedBy.includes(p.id)) file.usedBy.push(p.id)
  return { alsoSaved: also }
}

/**
 * BOMs and their routing (Odoo's four exports, or a plant's own confirmed sheets: BOMs with a product column, and any of
 * operations, work-centre rates and item prices): one product per finished made item. Only the BOMs are needed.
 */
export function productsFromOdoo(ws: Workspace, opts: { boms: string; operations?: string; workCentres?: string; items?: string; allocate?: string }): Product[] {
  if (!opts.boms) throw new WorkspaceError('choose the BOMs file (a confirmed BOM with a product column)')
  const boms = statedResult(ws, opts.boms)
  if (boms.kind.value !== 'bom' || !boms.read.lines.some((l) => l.fields.product)) throw new WorkspaceError(`${fileById(ws, opts.boms).name} is not a BOM with a product column: confirm its columns (product, component, quantity) on Records`)
  const optional = (id?: string) => (id ? (statedResult(ws, id) as any) : undefined)
  const model = odooModel({ boms: boms as any, operations: optional(opts.operations), workCentres: optional(opts.workCentres), items: optional(opts.items) }, { allocate: opts.allocate ?? 'the first operation' })
  const made = Object.values(model.items).filter((i) => i.category === 'made')
  const usedAsInput = new Set(Object.values(model.recipes).flatMap((r) => r.operations.flatMap((o) => o.inputs.map((i) => i.itemId))))
  const finished = made.filter((i) => !usedAsInput.has(i.id))
  const files = [opts.boms, opts.operations, opts.workCentres, opts.items].filter((f): f is string => !!f)
  const note = `built from ${files.map((f) => fileById(ws, f).name).join(', ')}`.slice(0, 255)
  return finished.map((it) => addProduct(ws, { id: uniqueId(ws, it.id), name: it.name, itemId: it.id, versions: [{ version: 1, savedAt: now(), note, model: modelOf(model, it.id) }], files, answers: { allocate: opts.allocate ?? 'the first operation' } }))
}

/**
 * SAP's own entities (plan 08 P3; lib/connectors/sap): one product per finished made material. A work centre's time is
 * the company's Library item (its rate is the company's: SAP prices activities in cost accounting, not these entities);
 * a centre the Library already rates is taken at that rate.
 */
export function productsFromSap(ws: Workspace, opts: { files: string[] }): Product[] {
  // Oldest first (the order the files came in), so a later pull or extract replaces what it repeats.
  const order = (id: string) => ws.files.findIndex((x) => x.id === id)
  const results = [...new Set(opts.files ?? [])].sort((a, b) => order(a) - order(b)).map((f) => statedResult(ws, f)).filter((r) => r.read.values.sap_entity)
  if (!results.length) throw new WorkspaceError('choose the SAP files to build from (products, BOMs, routings, work centres)')
  const { model, notes, noteAbout, centres, plants } = sapModel(sapEntities(results))
  for (const c of centres) if (!ws.library[c.id]) ws.library[c.id] = structuredClone(c)
  for (const it of Object.values(model.items)) if (it.id.startsWith('wc-') && ws.library[it.id]) model.items[it.id] = structuredClone(ws.library[it.id])
  const usedAsInput = new Set(Object.values(model.recipes).flatMap((r) => r.operations.flatMap((o) => o.inputs.map((i) => i.itemId))))
  const finished = Object.values(model.items).filter((i) => i.category === 'made' && !usedAsInput.has(i.id))
  if (!finished.length) throw new WorkspaceError('the SAP files hold no finished material with a BOM')
  const files = [...new Set(opts.files.filter((f) => statedResult(ws, f).read.values.sap_entity))]
  // Each product keeps only its own tree, and the notes about its own items.
  return finished.map((it) => {
    const own = modelOf(model, it.id)
    const said = [...new Set(notes.filter((_, k) => own.items[noteAbout[k]]))]
    return addProduct(ws, {
      // The plant whose BOM makes it: the ties take SAP's standard price there.
      id: uniqueId(ws, it.name), name: it.name, itemId: it.id, files, answers: { ...(said.length ? { sap_notes: said } : {}), ...(plants[it.id] ? { sap_plant: plants[it.id] } : {}) },
      versions: [{ version: 1, savedAt: now(), note: `built from SAP's products, BOMs, routings and work centres (${files.length} files)`, model: own }],
    })
  })
}

/**
 * A Library item the person adds (a material, part or energy the company buys), priced and factored later; its unit is
 * each price's, factor's and input's own.
 */
export function addLibraryItem(ws: Workspace, o: { name: string; category?: string }): Item {
  const name = String(o.name ?? '').trim()
  if (!name) throw new WorkspaceError('a Library item has a name')
  if (name.length > 200) throw new WorkspaceError('a Library item name is at most 200 characters')
  const category = (['material', 'consumable', 'packaging', 'energy', 'labour', 'charge', 'part'] as const).find((c) => c === o.category)
  if (o.category && !category) throw new WorkspaceError('a Library item is a material, consumable, packaging, energy, labour, charge or part')
  if (Object.values(ws.library).some((i) => i.name.toLowerCase() === name.toLowerCase())) throw new WorkspaceError(`the Library has ${name} already`)
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'item'
  let id = base
  for (let k = 2; ws.library[id]; k++) id = `${base}-${k}`
  ws.library[id] = { id, name, category: category ?? 'part', prices: [], factors: [] }
  return ws.library[id]
}

/** The unit a product already uses the item in (a cable by the metre): a price or a factor per that unit needs no conversion. */
const usedPer = (ws: Workspace, itemId: string, unit: string) => ws.products.some((p) => Object.values(latestModel(p).recipes)
  .some((r) => [...r.operations.flatMap((o) => o.inputs), ...r.unallocated].some((i) => i.itemId === itemId && i.unit.trim().toLowerCase() === unit.trim().toLowerCase())))

/**
 * A Library item's rate (an hour at a work centre, say), as the person states it with where it comes from; every
 * product using the item takes it in a new version (as a document's factor does).
 */
export function setLibraryPrice(ws: Workspace, o: { itemId: string; value: string; perUnit: string; source: string; validFrom?: string; published?: { year: number; url?: string } }): { price: DatedValue; products: string[] } {
  // A Library item, or an item bought for the products (a material from a BOM, say): its price typed with its source.
  const lib = ws.library[o.itemId]
  const item = lib ?? ws.products.map((p) => latestModel(p).items[o.itemId]).find(Boolean)
  if (!item) throw new WorkspaceError(`no Library item or bought item ${o.itemId}`)
  let value: Decimal
  try { value = new Decimal(String(o.value)) } catch { throw new WorkspaceError('a rate is a number of zero or more') }
  if (!value.isFinite() || value.lt(0)) throw new WorkspaceError('a rate is a number of zero or more')
  if (!String(o.perUnit ?? '').trim()) throw new WorkspaceError('a rate says what it is per (h, min, kg, piece)')
  if (!String(o.source ?? '').trim()) throw new WorkspaceError('a rate needs where it comes from (a rate card, a contract, a payroll figure)')
  if (o.validFrom && !/^\d{4}-\d{2}-\d{2}$/.test(o.validFrom)) throw new WorkspaceError('a rate starts on a date as YYYY-MM-DD')
  // A rate dated before the one in force would erase it; the books keep both, so a new rate starts on or after it.
  const inForce = item.prices.find((p) => p.perUnit === o.perUnit.trim() && p.validFrom && (!o.validFrom || p.validFrom > o.validFrom))
  if (inForce && o.validFrom) throw new WorkspaceError(`${item.name}'s rate per ${inForce.perUnit} in force starts on ${inForce.validFrom}: a new rate starts on or after that day`)
  const perUnit = o.perUnit.trim()
  if (!isPiece(perUnit) && !unitFamily(perUnit) && !lib && !usedPer(ws, o.itemId, perUnit)) throw new WorkspaceError(`per ${perUnit}: a price is per a unit such as kg, t, L, m3, kWh or piece`)
  // F7: a published figure (Public prices' cited list) keeps its kind and year, so the product page says it is published.
  const price: DatedValue = { value: value.toFixed(), perUnit, ...(o.validFrom ? { validFrom: o.validFrom } : {}), source: o.published ? { label: clip(o.source.trim(), 255), kind: 'published', year: o.published.year, ...(o.published.url ? { url: o.published.url } : {}) } : { label: clip(o.source.trim(), 255), kind: 'typed' } }
  // Every product using the item is checked before anything is saved (none is left half-priced by a refusal).
  const using = ws.products.filter((p) => latestModel(p).items[o.itemId])
  const open = using.find((p) => p.draft.length)
  if (open) throw new WorkspaceError(`${open.name} has an open draft: save or discard it first`)
  // A Library item keeps its price; a bought item's lives in each product's model (its new version), never in old ones.
  if (lib) lib.prices = [price, ...lib.prices.filter((p) => p.perUnit !== price.perUnit)]
  const touched: string[] = []
  for (const p of using) {
    p.draft = [{ kind: 'item.price', itemId: o.itemId, price, note: `${item.name}: ${price.value} per ${price.perUnit} (${price.source.label})` }]
    saveDraft(p)
    touched.push(p.id)
  }
  return { price, products: touched }
}

/** Whether a product consumes an item, anywhere down its recipes, its amount known or not (a model may hold items it does not use). */
export function consumes(p: Product, itemId: string, asOf = today()): boolean {
  try { return itemsUsed(latestModel(p), p.itemId, asOf).has(itemId) } catch { return false }
}

/**
 * The items the company buys that its products hold but the Library does not (a material from SAP, say): where a
 * supplier's figure or a catalogue dataset can go, item by item, with the products that use each.
 */
export function boughtItems(ws: Workspace) {
  const out = new Map<string, { id: string; name: string; category: string; products: string[]; price: DatedValue | null; factor: FactorValue | null; densityKgPerL: string | null; densitySource: string | null; weightKg: string | null; weightSource: string | null }>()
  for (const p of ws.products) {
    const m = latestModel(p)
    for (const held of Object.values(m.items)) {
      const it = currentFirst(held, today())
      if (ws.library[it.id] || it.category === 'made' || it.category === 'labour' || it.id.startsWith('wc-') || !consumes(p, it.id)) continue
      const row = out.get(it.id) ?? { id: it.id, name: it.name, category: it.category, products: [], price: it.prices[0] ?? null, factor: it.factors[0] ?? null, densityKgPerL: it.densityKgPerL ?? null, densitySource: it.densitySource?.label ?? null, weightKg: it.weightKg ?? null, weightSource: it.weightSource?.label ?? null }
      if (!row.products.includes(p.name)) row.products.push(p.name)
      out.set(it.id, row)
    }
  }
  // Same-named items in the order of their ids, so the list reads the same however the products' items are ordered.
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/**
 * The made items the products hold (the products themselves and the parts made for them), with what one of each weighs
 * by its own record: the mass check (MOD-7) weighs a product against it, so a wrong or missing one is stated here.
 */
export function madeItems(ws: Workspace) {
  const out = new Map<string, { id: string; name: string; products: string[]; isProduct: boolean; densityKgPerL: string | null; densitySource: string | null; weightKg: string | null; weightSource: string | null }>()
  for (const p of ws.products) {
    const m = latestModel(p)
    for (const it of Object.values(m.items)) {
      if (it.category !== 'made') continue
      const row = out.get(it.id) ?? { id: it.id, name: it.name, products: [], isProduct: false, densityKgPerL: it.densityKgPerL ?? null, densitySource: it.densitySource?.label ?? null, weightKg: it.weightKg ?? null, weightSource: it.weightSource?.label ?? null }
      if (it.id === p.itemId) row.isProduct = true
      if (!row.products.includes(p.name)) row.products.push(p.name)
      out.set(it.id, row)
    }
  }
  return [...out.values()].sort((a, b) => Number(b.isProduct) - Number(a.isProduct) || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/** Geographies a source means as "anywhere" (ecoinvent's GLO, a "world" or "global" average): a global figure. */
const GLOBAL_GEOGRAPHY = /^(global|glo|world|row|rest of world)$/i

/**
 * A cited factor typed for any item (EXP-4, X-2 decided 2026-12-02): one value in kg CO2e per a unit the engine converts,
 * with where it comes from, its year and geography, and whether it is primary (the company's own records, its
 * supplier's EPD or PACT footprint) or secondary (an industry average, a database figure). Primary is the engine's
 * supplier rule; secondary is industry, or global when the geography is global. It replaces the item's figure of the
 * same rule and is saved at once: every product using the item takes it in a new version.
 */
export function setCitedFactor(ws: Workspace, o: { itemId: string; value: string; perUnit: string; source: string; year: string; geography: string; kind: string; url?: string }): { factor: FactorValue; products: string[]; outrankedBy: string | null } {
  const raw = String(o.value ?? '').trim()
  if (/\d\s*(to|-|–|—|\.\.)\s*\d/i.test(raw)) throw new WorkspaceError(`a factor is one value, and ${raw} is a range: which value does the source give for this item?`)
  let v: Decimal
  try { v = new Decimal(raw) } catch { throw new WorkspaceError('a factor is a number of kg CO2e, such as 2.4') }
  if (!v.isFinite() || v.lte(0)) throw new WorkspaceError('a factor is more than zero kg CO2e')
  const unit = String(o.perUnit ?? '').trim()
  const tonne = /^(t|tonne|tonnes|metric ton)$/i.test(unit)
  if (!unit || (!isPiece(unit) && !unitFamily(unit) && !usedPer(ws, o.itemId, unit))) throw new WorkspaceError(`per ${unit || '?'}: a factor is per a unit such as kg, t, L, m3, kWh, m2 or piece`)
  const kind = String(o.kind ?? '').trim().toLowerCase()
  if (kind !== 'primary' && kind !== 'secondary') throw new WorkspaceError('say whether the factor is primary (your own records, your supplier\'s EPD or footprint) or secondary (an industry average, a database)')
  const source = String(o.source ?? '').trim()
  if (!source) throw new WorkspaceError('a factor needs where it comes from (the EPD, the database and its version, the supplier\'s footprint)')
  const year = String(o.year ?? '').trim()
  if (!/^\d{4}$/.test(year) || Number(year) < 1990 || Number(year) > new Date().getUTCFullYear()) throw new WorkspaceError('a factor needs the year of its source, four digits, no later than this year')
  const geography = String(o.geography ?? '').trim()
  if (!geography) throw new WorkspaceError('a factor needs where it holds: a country (US), a region (Europe) or global')
  if (geography.length > 20) throw new WorkspaceError('the geography is a short name, up to 20 letters (US, US-NY, Europe, global)')
  const item = ws.library[o.itemId] ?? ws.products.map((p) => latestModel(p).items[o.itemId]).find(Boolean)
  if (!item) throw new WorkspaceError(`no Library item or bought item ${o.itemId}`)
  const rule = kind === 'primary' ? 'supplier' as const : GLOBAL_GEOGRAPHY.test(geography) ? 'global' as const : 'industry' as const
  const perUnit = tonne ? 'kg' : unit
  const value = tonne ? v.div(1000) : v
  const said = `${v.toFixed()} kg CO2e per ${unit}${tonne ? `, so ${value.toFixed()} per kg` : ''}, ${geography}, ${year}`
  const factor: FactorValue = {
    value: value.toFixed(), perUnit, rule, region: geography,
    source: { label: clip(`${source}: ${said}`, 255), kind: 'typed', year: Number(year), ...(o.url ? { url: String(o.url).slice(0, 500) } : {}) },
  }
  return putFactor(ws, o.itemId, factor, `${item.name}: ${kind} factor typed from ${source}`)
}

/**
 * A factor on an item and every product using it, each in a new version; a product with an open draft refuses it
 * before anything is saved. It replaces the item's figure of the same rule.
 */
export function putFactor(ws: Workspace, itemId: string, factor: FactorValue, note: string): { factor: FactorValue; products: string[]; outrankedBy: string | null } {
  const out = putFactors(ws, [{ itemId, factor, note }])
  return { factor, products: out.products, outrankedBy: out.outranked[0]?.by ?? null }
}

/**
 * Several items' factors at once (R1: a person uses every suggestion shown): each Library item takes its factor, and each
 * product using any of them takes them all in one new version, not one version per item. A factor kept but not used,
 * because a more specific one is in force on the item (supplier, then industry, then global), is said, never silent.
 */
export function putFactors(ws: Workspace, list: Array<{ itemId: string; factor: FactorValue; note: string }>): { products: string[]; outranked: Array<{ itemId: string; by: string }> } {
  const using = ws.products.filter((p) => list.some((x) => latestModel(p).items[x.itemId]))
  const open = using.find((p) => p.draft.length)
  if (open) throw new WorkspaceError(`${open.name} has an open draft: save or discard it first`)
  for (const x of list) {
    const lib = ws.library[x.itemId]
    if (lib) lib.factors = [x.factor, ...lib.factors.filter((f) => f.rule !== x.factor.rule)]
  }
  for (const p of using) {
    const items = latestModel(p).items
    p.draft = list.filter((x) => items[x.itemId]).map((x) => ({ kind: 'item.factor' as const, itemId: x.itemId, factor: x.factor, note: x.note }))
    saveDraft(p, p.draft.length > 3 ? `${p.draft.length} items' factors set at once (${p.draft.slice(0, 3).map((c) => c.note.split(':')[0]).join(', ')} and ${p.draft.length - 3} more)` : undefined)
  }
  const outranked: Array<{ itemId: string; by: string }> = []
  for (const x of list) {
    const item = ws.library[x.itemId] ?? using.map((p) => latestModel(p).items[x.itemId]).find(Boolean)
    const first = item && factorOf(item, today())
    if (first && first.rule !== x.factor.rule) outranked.push({ itemId: x.itemId, by: `${first.source.label} (${first.rule === 'supplier' ? "a supplier's own figure" : first.rule === 'industry' ? 'an industry or regional average' : 'a global average'}) comes first` })
  }
  return { products: using.map((p) => p.id), outranked }
}

/**
 * An assembly counted by one published figure for the whole of it (a study), or, with none, by its parts again. Its parts,
 * their cost and their own factors stay as they are; every product holding it takes the change in one new version.
 */
export function countWhole(ws: Workspace, o: { itemId: string; study: StudyKey | null }): { products: string[] } {
  const using = ws.products.filter((p) => latestModel(p).items[o.itemId]), item = using[0] && latestModel(using[0]).items[o.itemId]
  if (!item) throw new WorkspaceError(`no assembly ${o.itemId} in a product`)
  if (o.study) return { products: putFactors(ws, [{ itemId: o.itemId, factor: wholeFactor(factorOfStudy(o.study)), note: `${item.name}: counted whole at a published study's figure (${STUDIES[o.study].name}), in place of its parts' own` }]).products }
  const used = item.factors.find(countsWhole)
  if (!used) throw new WorkspaceError(`${item.name} is counted by its parts already`)
  const open = using.find((p) => p.draft.length)
  if (open) throw new WorkspaceError(`${open.name} has an open draft: save or discard it first`)
  const lib = ws.library[o.itemId]
  if (lib) lib.factors = lib.factors.filter((f) => f.rule !== used.rule)
  for (const p of using) {
    p.draft = [{ kind: 'item.factor.end', itemId: o.itemId, rule: used.rule, note: `${item.name}: counted by its parts again, not by one figure for the whole` }]
    saveDraft(p)
  }
  return { products: using.map((p) => p.id) }
}

/** lb per US gallon in kg per litre, exactly: 0.45359237 kg / 3.785411784 L. */
const LB_PER_GAL = new Decimal('0.45359237').div('3.785411784')
/** The densest material there is (osmium) is 22.59 kg/L: anything above 23 is a unit slip, not a density. */
const DENSEST = new Decimal(23)

/**
 * A density as a person states it, with where it comes from (MOD-2): kg per litre (g/mL and g/cm3 are the same), or lb
 * per US gallon converted exactly. A range (an SDS's "1.27 to 1.29") is refused with a question: which value does the
 * company use? It is never averaged. The item is a Library item or a bought item the products hold; every product using
 * it takes it in a new version (as a price or a factor does).
 */
export function setDensity(ws: Workspace, o: { itemId: string; value: string; unit?: string; source: string; year?: string; url?: string }): { densityKgPerL: string; products: string[] } {
  const raw = String(o.value ?? '').trim()
  if (/\d\s*(to|-|–|—|\.\.)\s*\d/i.test(raw)) throw new WorkspaceError(`a density is one value, and ${raw} is a range: which value does the company use? (an SDS often gives a range; it is never averaged here)`)
  let v: Decimal
  try { v = new Decimal(raw) } catch { throw new WorkspaceError('a density is a number, such as 1.28') }
  if (!v.isFinite() || v.lte(0)) throw new WorkspaceError('a density is more than zero')
  const unit = String(o.unit ?? 'kg/L').trim().toLowerCase()
  const perL = ['kg/l', 'g/ml', 'g/cm3'].includes(unit) ? v : unit === 'lb/gal' ? v.times(LB_PER_GAL) : null
  if (!perL) throw new WorkspaceError('a density is in kg/L (the same as g/mL and g/cm3) or lb/gal (US gallons)')
  if (perL.gt(DENSEST)) throw new WorkspaceError(`${perL.toDecimalPlaces(3).toFixed()} kg/L is denser than any material (osmium is 22.59): check the unit`)
  if (!String(o.source ?? '').trim()) throw new WorkspaceError('a density needs where it comes from (an SDS, a datasheet, the formula sheet)')
  if (o.year && !/^\d{4}$/.test(String(o.year).trim())) throw new WorkspaceError('the year is four digits')
  const lib = ws.library[o.itemId]
  const inProducts = ws.products.map((p) => latestModel(p).items[o.itemId]).find(Boolean)
  const item = lib ?? inProducts
  if (!item) throw new WorkspaceError(`no Library item or bought item ${o.itemId}`)
  const said = unit === 'lb/gal' ? `${v.toFixed()} lb/gal, so ${perL.toDecimalPlaces(6).toFixed()} kg/L` : `${v.toFixed()} kg/L`
  const source = { label: clip(`${o.source.trim()}: ${said}`, 255), kind: 'typed' as const, ...(o.url ? { url: String(o.url).slice(0, 500) } : {}), ...(o.year ? { year: Number(o.year) } : {}) }
  const densityKgPerL = perL.toDecimalPlaces(6).toFixed()
  // Every product using the item first: one with an open draft refuses it before anything is saved.
  const using = ws.products.filter((p) => latestModel(p).items[o.itemId])
  const open = using.find((p) => p.draft.length)
  if (open) throw new WorkspaceError(`${open.name} has an open draft: save or discard it first`)
  if (lib) Object.assign(lib, { densityKgPerL, densitySource: source })
  for (const p of using) {
    p.draft = [{ kind: 'item.density', itemId: o.itemId, densityKgPerL, source, note: `${item.name}: density ${said} (${o.source.trim()})` }]
    saveDraft(p)
  }
  return { densityKgPerL, products: using.map((p) => p.id) }
}

const KG_PER: Record<string, Decimal> = { kg: new Decimal(1), g: new Decimal('0.001'), lb: new Decimal('0.45359237') }

/**
 * What one piece of an item weighs, stated with where it comes from (a scale, a drawing, a datasheet), like a density:
 * the mass check (MOD-7) weighs pieces by it, and a wrong weight in the records (Odoo's demo puts 0.01 kg on everything)
 * is corrected here. Saved at once: every product using the item takes it in a new version.
 */
/** material: what the person said it is made of as they weighed it. Kept as its material only where nothing states one. */
type WeightSaid = { itemId: string; value: string; unit?: string; source: string; sourceKind?: string; year?: string; url?: string; material?: string }
export function setWeight(ws: Workspace, o: WeightSaid): { weightKg: string; products: string[] } {
  const r = setWeights(ws, [o])
  return { weightKg: r.weights[0], products: r.products }
}
/** Several items' weights at once, each product taking them in one new version. All are checked before any is kept. */
export function setWeights(ws: Workspace, list: WeightSaid[]): { weights: string[]; products: string[] } {
  const many = list.length > 1
  if (new Set(list.map((o) => o.itemId)).size !== list.length) throw new WorkspaceError('a part is named twice: give it one weight')
  const made = list.map((o) => {
    const lib = ws.library[o.itemId]
    const item = lib ?? ws.products.map((p) => latestModel(p).items[o.itemId]).find(Boolean)
    const no = (m: string) => new WorkspaceError(many && item ? `${item.name}: ${m}` : m)
    const raw = String(o.value ?? '').trim()
    if (/\d\s*(to|-|–|—|\.\.)\s*\d/i.test(raw)) throw no(`a weight is one value, and ${raw} is a range: which value does the company use?`)
    let v: Decimal
    try { v = new Decimal(raw) } catch { throw no('a weight is a number, such as 0.25') }
    if (!v.isFinite() || v.lte(0)) throw no('a weight is more than zero')
    const unit = String(o.unit ?? 'kg').trim().toLowerCase()
    const per = KG_PER[unit]
    if (!per) throw no('a weight is in kg, g or lb')
    if (!String(o.source ?? '').trim()) throw no('a weight needs where it comes from (weighed on a scale, a drawing, a datasheet)')
    // R4: what the weight's source is, as a place's driver says it (a simulated weight is kept as simulated, so every
    // file that rests on it says so); a person's typed weight by default.
    const kind = String(o.sourceKind ?? 'typed').trim().toLowerCase()
    if (!SOURCE_KINDS.some(([k]) => k === kind)) throw no(`where the weight comes from is one of: ${SOURCE_KINDS.map(([k]) => k).join(', ')}`)
    if (o.year && !/^\d{4}$/.test(String(o.year).trim())) throw no('the year is four digits')
    if (!item) throw new WorkspaceError(`no Library item or bought item ${o.itemId}`)
    const kg = v.times(per)
    const said = unit === 'kg' ? `${v.toFixed()} kg a piece` : `${v.toFixed()} ${unit} a piece, so ${kg.toDecimalPlaces(6).toFixed()} kg`
    const source: Source = { label: clip(`${o.source.trim()}: ${said}`, 255), kind: kind as Source['kind'], ...(o.url ? { url: String(o.url).slice(0, 500) } : {}), ...(o.year ? { year: Number(o.year) } : {}) }
    const weightKg = kg.toDecimalPlaces(6).toFixed()
    if (new Decimal(weightKg).lte(0)) throw no('it comes to less than a thousandth of a gram, too light to keep')
    return { itemId: o.itemId, lib, weightKg, source, material: o.material?.trim().slice(0, 120) || undefined, note: `${item.name}: weight ${said} (${o.source.trim()})` }
  })
  const using = ws.products.filter((p) => made.some((x) => latestModel(p).items[x.itemId]))
  const open = using.find((p) => p.draft.length)
  if (open) throw new WorkspaceError(`${open.name} has an open draft: save or discard it first`)
  for (const x of made) if (x.lib) Object.assign(x.lib, { weightKg: x.weightKg, weightSource: x.source, ...(x.material && !x.lib.material?.trim() ? { material: x.material } : {}) })
  for (const p of using) {
    const items = latestModel(p).items
    p.draft = made.filter((x) => items[x.itemId]).map((x) => ({ kind: 'item.weight' as const, itemId: x.itemId, weightKg: x.weightKg, source: x.source, note: x.note, ...(x.material ? { material: x.material } : {}) }))
    saveDraft(p, p.draft.length > 3 ? `${p.draft.length} parts' weights set at once (${p.draft.slice(0, 3).map((c) => c.note.split(':')[0]).join(', ')} and ${p.draft.length - 3} more)` : undefined)
  }
  return { weights: made.map((x) => x.weightKg), products: using.map((p) => p.id) }
}
/** Lines that are not part of the product (a tool on the list, a spare, one of two choices), taken off in one new version. */
export function notPart(p: Product, inputIds: string[]): void {
  if (!inputIds.length) throw new WorkspaceError('say which lines are not part of it')
  if (p.draft.length) throw new WorkspaceError(`${p.name} has an open draft: save or discard it first`)
  const names = inputIds.map((id) => Object.values(latestModel(p).recipes).flatMap((r) => [...r.operations.flatMap((o) => o.inputs), ...r.unallocated]).find((i) => i.id === id)?.label ?? null)
  if (names.some((n) => n == null)) throw new WorkspaceError('one of those lines is not in this product now: reload it')
  try { for (const id of inputIds) editor.removeInput(p, id) } catch (e) { p.draft = []; throw e }
  saveDraft(p, `Not part of it, taken off: ${names.slice(0, 3).join('; ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`)
}

/**
 * R2: the place on the map a product is made at (null: not said). Its bills' gap is shared to the products made there, and
 * the map lists the products made at each place. Saved at once as the product's next version, like a stated weight.
 */
export function setMadeAt(ws: Workspace, p: Product, placeId: string | null): { madeAt: string | null } {
  if (p.draft.length) throw new WorkspaceError(`${p.name} has an open draft: save or discard it first`)
  const model = latestModel(p)
  const recipeId = model.items[p.itemId]?.recipeId
  if (!recipeId || !model.recipes[recipeId]) throw new WorkspaceError(`${p.name} has no recipe to say where it is made`)
  const id = placeId == null || placeId === '' ? null : String(placeId)
  const place = id == null ? null : model.places?.[id]
  if (id != null && !place) throw new WorkspaceError('that place is not on the map')
  if (place?.retired) throw new WorkspaceError(`${place.name} is retired on the map: restore it first`)
  if ((model.recipes[recipeId].madeAt ?? null) === id) return { madeAt: id }
  p.draft = [{ kind: 'recipe.madeAt', recipeId, placeId: id, note: place ? `made at ${[...place.path].reverse().concat(place.name).join(' / ')}` : 'where it is made: not said' }]
  saveDraft(p)
  return { madeAt: id }
}

/** A product started blank: a made item and an empty first recipe, built in the editor. */
export function newProduct(ws: Workspace, opts: { name: string }): Product {
  const id = uniqueId(ws, opts.name)
  const model: Model = {
    items: { [id]: { id, name: opts.name, category: 'made', recipeId: `${id}-r1`, prices: [], factors: [] } },
    recipes: { [`${id}-r1`]: { id: `${id}-r1`, itemId: id, version: '1', validFrom: today(), baseQuantity: '1', operations: [], unallocated: [] } },
  }
  return addProduct(ws, { id, name: opts.name, itemId: id, versions: [{ version: 1, savedAt: now(), note: 'started blank', model }], files: [], answers: {} })
}

const itacSource = (rec: ItacRecord, what: string) => ({ label: `DOE ITAC ${rec.plant.id} FY${rec.plant.fiscalYear.value}, ${what}`, kind: 'record' as const, year: Number(rec.plant.fiscalYear.value) || undefined })

/**
 * The site's one product from its ITAC record: one operation drawing the year's energy, per unit of its production. The
 * FY record's recipe holds from the start of that year until a newer record replaces it (no end date).
 */
export function productFromSite(ws: Workspace): Product[] {
  // LNK-2: a site whose records say what it made builds those products; each takes its share of the site's bills
  // (the shares run, lib/workspace/shares.ts) once it exists. A product of that name already there is kept.
  const made = [...new Set((ws.site.made ?? []).map((m) => m.name))]
  if (made.length) {
    const have = new Set(ws.products.map((p) => p.name.toLowerCase()))
    const out = made.filter((n) => !have.has(n.toLowerCase())).map((n) => {
      const p = newProduct(ws, { name: n })
      p.versions[0].note = "built from the site's production records: its share of the site's energy comes from what it made"
      // What one of it is: the unit its production is counted in, or, when the records give none, that none is given.
      const units = new Set((ws.site.made ?? []).filter((m) => m.name === n).map((m) => m.unit ?? ''))
      const recipe = Object.values(p.versions[0].model.recipes)[0]
      recipe.unit = units.size === 1 && !units.has('') ? [...units][0] : 'unit not given'
      return p
    })
    if (!out.length) throw new WorkspaceError(`the products the site made are here already: ${made.join(', ')}`)
    return out
  }
  return [productFromItac(ws)]
}

function productFromItac(ws: Workspace): Product {
  const rec = ws.site.record
  if (!rec) throw new WorkspaceError('the site has no utility bills in the books yet: drop its bills or ITAC workbook on Records')
  if (!(Number(rec.plant.productionLevel.value) > 0)) throw new WorkspaceError('the site states no production level (units a year), so there is no unit to put its energy on')
  // The site's own factors as V2's run applied them, to the six places the cited factors keep.
  const f = siteFactors(ws)
  // R1: each says its year and region: the grid at eGRID2023 for the facility's subregion (RFC West, the cited factor,
  // before any run), natural gas at the EPA hub's January 2025 US factor (lib/carbon/factors.ts).
  const factor = (x: { value: Decimal | null; label: string }, perUnit: string, region: string | null, year: number) => (x.value ? [{ value: x.value.toDecimalPlaces(6).toFixed(), perUnit, region, source: { label: x.label, kind: 'published' as const, year }, rule: 'industry' as const }] : [])
  const gridRegion = ws.site.emissions ? ws.facility?.region ?? null : 'RFCW'
  const stream = (code: string) => rec.streams.find((s) => s.code === code)
  const paid = (code: string) => {
    const s = stream(code)!
    return new Decimal(s.costCents!).div(100).div(s.usage!).toDecimalPlaces(8).toFixed()
  }
  const units = String(rec.plant.productionLevel.value)
  const items: Record<string, Item> = {}
  const inputs: Input[] = []
  const ec = stream('EC'), ed = stream('ED'), e2 = stream('E2'), ef = stream('EF')
  if (ec?.usage) {
    items.electricity = { id: 'electricity', name: 'Electricity', category: 'energy', prices: [{ value: paid('EC'), perUnit: 'kWh', source: itacSource(rec, `electricity paid ($${ec.costCents! / 100} / ${ec.usage} kWh)`) }], factors: factor(f.grid, 'kWh', gridRegion, 2023) }
    inputs.push({ id: 'i-ec', itemId: 'electricity', label: 'Electricity', kind: 'driver', quantity: String(ec.usage), unit: 'kWh', source: itacSource(rec, `electricity used (${ec.usageCell})`) })
  }
  if (ed?.usage) {
    items.demand = { id: 'demand', name: 'Electricity demand', category: 'charge', prices: [{ value: paid('ED'), perUnit: 'kW-month', source: itacSource(rec, `demand paid ($${ed.costCents! / 100} / ${ed.usage} kW-months)`) }], factors: [] }
    inputs.push({ id: 'i-ed', itemId: 'demand', label: 'Electricity demand', kind: 'driver', quantity: String(ed.usage), unit: 'kW-month', source: itacSource(rec, `demand billed (${ed.usageCell})`) })
  }
  if (ef?.costCents) {
    items.fees = { id: 'fees', name: 'Electricity fees', category: 'charge', prices: [{ value: new Decimal(ef.costCents).div(100).toFixed(), perUnit: 'year', source: itacSource(rec, `electricity fees (${ef.costCell})`) }], factors: [] }
    inputs.push({ id: 'i-fee', itemId: 'fees', label: 'Electricity fees', kind: 'driver', quantity: '1', unit: 'year', source: itacSource(rec, 'one year of fees') })
  }
  if (e2?.usage) {
    items.gas = { id: 'gas', name: 'Natural gas', category: 'energy', prices: [{ value: paid('E2'), perUnit: 'MMBtu', source: itacSource(rec, `natural gas paid ($${e2.costCents! / 100} / ${e2.usage} MMBtu)`) }], factors: factor(f.gas, 'MMBtu', 'US', 2025) }
    inputs.push({ id: 'i-e2', itemId: 'gas', label: 'Natural gas', kind: 'driver', quantity: String(e2.usage), unit: 'MMBtu', source: itacSource(rec, `natural gas used (${e2.usageCell})`) })
  }
  const id = uniqueId(ws, `${rec.plant.id} unit`)
  items[id] = { id, name: `${rec.plant.id} unit (ITAC does not say what a unit is)`, category: 'made', recipeId: `${id}-fy`, prices: [], factors: [] }
  const fy = String(rec.plant.fiscalYear.value)
  const model: Model = {
    items,
    recipes: { [`${id}-fy`]: { id: `${id}-fy`, itemId: id, version: `FY${fy}`, validFrom: `${fy}-01-01`, baseQuantity: units, unallocated: [], operations: [{ id: 'site', seq: 10, name: `${rec.plant.products.value ?? 'Production'} (whole site energy, FY${fy} records)`, group: 'Site', inputs }] } },
  }
  return addProduct(ws, { id, name: `${rec.plant.id} unit`, itemId: id, versions: [{ version: 1, savedAt: now(), note: `built from the ITAC record (${rec.source.file})`, model }], files: ws.site.itacFile ? [ws.site.itacFile] : [], answers: {}, unitsPerYear: units })
}

// ── The editor: a draft of changes, Save makes a version ────────────────────

const recipeOf = (p: Product) => latestModel(p).items[p.itemId].recipeId!

/** An input as the open draft has it: its operation and recipe, for notes in words and quantities per one product. */
function inputAt(p: Product, inputId: string) {
  const model = applyChanges(latestModel(p), p.draft)
  for (const recipe of Object.values(model.recipes)) for (const op of recipe.operations) {
    const input = op.inputs.find((i) => i.id === inputId)
    if (input) return { model, recipe, op, input }
  }
  throw new WorkspaceError('that input is not in the product (it may have been removed in the draft)')
}

/**
 * Keep a model as the product's next version, with its own number and note (S9, MOD-8, Shreya 2026-12-02: every save its
 * own version). No save replaces another, so a shared part's recipe saved from one product never replaces what another
 * product saved earlier the same day.
 */
function commitVersion(p: Product, model: Model, note: string) {
  const last = p.versions[p.versions.length - 1]
  p.versions.push({ version: (last?.version ?? 0) + 1, savedAt: now(), note, model })
}
const nextId = (p: Product, prefix: string) => `${prefix}-${p.versions.length}-${p.draft.length + 1}-${Math.random().toString(36).slice(2, 6)}`

/** Add a change to the draft, after checking it applies to the latest version with the draft so far. */
function addChange(p: Product, ...changes: Change[]): Product {
  const model = applyChanges(latestModel(p), [...p.draft, ...changes])
  checkModel(model)
  // Each operation of a recipe has its own number (the operations table holds one per number).
  for (const r of Object.values(model.recipes)) {
    const seen = new Set<number>()
    for (const o of r.operations) {
      if (seen.has(o.seq)) throw new WorkspaceError(`two operations would both be number ${o.seq}: give each operation its own number`)
      seen.add(o.seq)
    }
  }
  p.draft.push(...changes)
  return p
}

export const editor = {
  addOperation(p: Product, o: { name: string; seq: number; group?: string; workCentre?: string }) {
    const op: Operation = { id: nextId(p, 'op'), seq: o.seq, name: o.name, ...(o.group ? { group: o.group } : {}), ...(o.workCentre ? { workCentre: o.workCentre } : {}), inputs: [] }
    return addChange(p, { kind: 'operation.add', recipeId: recipeOf(p), operation: op, note: `add operation ${o.seq} ${o.name}` })
  },
  updateOperation(p: Product, operationId: string, patch: { name?: string; seq?: number; group?: string; workCentre?: string; remark?: string }) {
    return addChange(p, { kind: 'operation.update', operationId, patch, note: `change operation ${operationId}` })
  },
  removeOperation(p: Product, operationId: string) {
    return addChange(p, { kind: 'operation.remove', operationId, note: `remove operation ${operationId}` })
  },
  addFromLibrary(ws: Workspace, p: Product, o: { itemId: string; operationId: string; quantity: string | null; unit: string; label?: string; kind?: Input['kind'] }) {
    const item = ws.library[o.itemId]
    if (!item) throw new WorkspaceError(`no Library item ${o.itemId}`)
    if (o.quantity != null && !(new Decimal(o.quantity).gte(0))) throw new WorkspaceError('a quantity is a number of zero or more')
    const model = applyChanges(latestModel(p), p.draft)
    const changes: Change[] = []
    if (!model.items[o.itemId]) changes.push({ kind: 'item.add', item, note: `bring ${item.name} from the Library` })
    const kind = o.kind ?? (['energy', 'labour', 'charge'].includes(item.category) ? 'driver' : 'component')
    const input: Input = { id: nextId(p, 'in'), itemId: o.itemId, label: o.label ?? item.name, kind, quantity: o.quantity, unit: o.unit, source: { label: 'entered in the editor', kind: 'typed' } }
    changes.push({ kind: 'input.add', operationId: o.operationId, input, note: `add ${o.quantity ?? '?'} ${o.unit} of ${item.name}` })
    return addChange(p, ...changes)
  },
  /**
   * R5a: a transport leg: a Library item counted in tonne-km (a USLCI truck dataset) carrying a part of this recipe a
   * distance. Its tonne-km are worked from the part's kg (lib/model/engine.ts), never typed.
   */
  addLeg(ws: Workspace, p: Product, o: { itemId: string; operationId: string; carries: string; distanceKm: string; label?: string }) {
    const item = ws.library[o.itemId]
    if (!item) throw new WorkspaceError(`no Library item ${o.itemId}`)
    const perTkm = [...item.factors, ...item.prices].some((v) => unitFamily(v.perUnit) === 'transport')
    if (!perTkm) throw new WorkspaceError(`${item.name} is not counted in tonne-km: a leg takes a transport dataset (per t*km), such as USLCI's combination truck`)
    let km: Decimal
    try { km = new Decimal(o.distanceKm) } catch { throw new WorkspaceError('the distance is a number of km, such as 800') }
    if (!km.isFinite() || km.lte(0)) throw new WorkspaceError('the distance is more than zero km')
    const model = applyChanges(latestModel(p), p.draft)
    const recipe = Object.values(model.recipes).find((r) => r.operations.some((x) => x.id === o.operationId))
    const carried = recipe && [...recipe.operations.flatMap((x) => x.inputs), ...recipe.unallocated].find((x) => x.itemId === o.carries && x.kind === 'component' && !x.leg)
    if (!carried) throw new WorkspaceError('a leg carries a part of this recipe: pick one of its parts')
    const changes: Change[] = []
    if (!model.items[o.itemId]) changes.push({ kind: 'item.add', item, note: `bring ${item.name} from the Library` })
    const part = model.items[o.carries]?.name ?? carried.label
    const input: Input = {
      id: nextId(p, 'in'), itemId: o.itemId, label: o.label?.trim() || `${part} carried ${km.toFixed()} km`, kind: 'component', quantity: null, unit: 'tkm',
      source: { label: 'entered in the editor', kind: 'typed' }, leg: { carries: o.carries, distanceKm: km.toFixed() },
    }
    changes.push({ kind: 'input.add', operationId: o.operationId, input, note: `carry ${part} ${km.toFixed()} km by ${item.name}` })
    return addChange(p, ...changes)
  },
  /** perOne (LANG-6): the quantity a person typed is for one product; it is stored for the recipe's base quantity. */
  setQuantity(p: Product, inputId: string, quantity: string | null, perOne = false) {
    let typed: Decimal | null = null
    try { typed = quantity == null ? null : new Decimal(quantity) } catch { throw new WorkspaceError('a quantity is a number of zero or more') }
    if (typed != null && !(typed.isFinite() && typed.gte(0))) throw new WorkspaceError('a quantity is a number of zero or more')
    const at = inputAt(p, inputId)
    const stored = typed == null ? null : perOne ? typed.times(at.recipe.baseQuantity || '1').toFixed() : typed.toFixed()
    // Per one of what the recipe makes, in its declared unit (MOD-2): "per L of Paint Purple", "per Bike R10".
    const makes = at.model.items[at.recipe.itemId]?.name ?? p.name
    const per = at.recipe.unit && !isPiece(at.recipe.unit) ? `${at.recipe.unit} of ${makes}` : makes
    return addChange(p, { kind: 'input.quantity', inputId, quantity: stored, note: `${at.input.label}: ${typed == null ? 'not known' : `${typed.toFixed()} ${at.input.unit}${perOne ? ` per ${per}` : ''}`}` })
  },
  moveInput(p: Product, inputId: string, operationId: string) {
    const at = inputAt(p, inputId)
    const to = Object.values(at.model.recipes).flatMap((r) => r.operations).find((o) => o.id === operationId)
    if (!to) throw new WorkspaceError('that operation is not in the product')
    return addChange(p, { kind: 'input.move', inputId, operationId, note: to.id === at.op.id ? `${at.input.label} stays at ${to.seq} ${to.name}` : `${at.input.label} moved to ${to.seq} ${to.name}` })
  },
  removeInput(p: Product, inputId: string) {
    return addChange(p, { kind: 'input.remove', inputId, note: `remove ${inputId}` })
  },
  /**
   * R2: a step's time at its place (h, min or s), per one product when perOne, else per the recipe's base quantity. The
   * place's hourly drivers ride on it. null: the time is not known yet (the step then asks for it). One time per step.
   */
  setStepTime(p: Product, operationId: string, o: { quantity: string | null; unit: string; perOne?: boolean; source?: string }) {
    const unit = String(o.unit ?? '').trim().toLowerCase()
    if (!['h', 'min', 's'].includes(unit)) throw new WorkspaceError('a step\'s time is in h, min or s')
    let typed: Decimal | null = null
    try { typed = o.quantity == null || o.quantity === '' ? null : new Decimal(o.quantity) } catch { throw new WorkspaceError('a time is a number of zero or more') }
    if (typed != null && !(typed.isFinite() && typed.gte(0))) throw new WorkspaceError('a time is a number of zero or more')
    const model = applyChanges(latestModel(p), p.draft)
    const recipe = Object.values(model.recipes).find((r) => r.operations.some((op) => op.id === operationId))
    const op = recipe?.operations.find((x) => x.id === operationId)
    if (!recipe || !op) throw new WorkspaceError('that step is not in the product (it may have been removed in the draft)')
    const stored = typed == null ? null : o.perOne ? typed.times(recipe.baseQuantity || '1').toFixed() : typed.toFixed()
    const said = `${op.seq} ${op.name}: ${typed == null ? 'time not known' : `${typed.toFixed()} ${unit}${o.perOne ? ' per one' : ''}`}`
    const had = op.inputs.find((i) => i.kind === 'time')
    const input: Input = { id: nextId(p, 'time'), itemId: '', label: 'Time at the step', kind: 'time', quantity: stored, unit, source: { label: o.source?.trim() || 'entered in the editor', kind: 'typed' } }
    if (had && had.unit === unit) return addChange(p, { kind: 'input.quantity', inputId: had.id, quantity: stored, note: said })
    return addChange(p, ...(had ? [{ kind: 'input.remove' as const, inputId: had.id, note: `${op.seq} ${op.name}: time in ${unit}` }] : []), { kind: 'input.add', operationId, input, note: said })
  },
  /** Group operations into a made sub-item: they move to its own recipe, and one operation consumes one of it. */
  groupIntoSubItem(p: Product, o: { operationIds: string[]; name: string }) {
    if (p.draft.length) throw new WorkspaceError('save or discard the open draft before grouping operations')
    const model = structuredClone(latestModel(p))
    const parent = model.recipes[recipeOf(p)]
    const picked = parent.operations.filter((op) => o.operationIds.includes(op.id))
    if (!picked.length || picked.length !== o.operationIds.length) throw new WorkspaceError('choose operations of this product to group')
    let subId = `${slug(o.name)}-${p.versions.length + 1}`, n = 2
    while (model.items[subId]) subId = `${slug(o.name)}-${p.versions.length + 1}-${n++}`
    model.items[subId] = { id: subId, name: o.name, category: 'made', recipeId: `${subId}-r1`, prices: [], factors: [] }
    model.recipes[`${subId}-r1`] = { id: `${subId}-r1`, itemId: subId, version: '1', validFrom: today(), baseQuantity: '1', operations: picked, unallocated: [] }
    parent.operations = parent.operations.filter((op) => !o.operationIds.includes(op.id))
    const seq = Math.min(...picked.map((op) => op.seq))
    parent.operations.push({ id: `${subId}-use`, seq, name: `Make ${o.name}`, inputs: [{ id: `${subId}-in`, itemId: subId, label: o.name, kind: 'component', quantity: '1', unit: 'piece', source: { label: 'grouped in the editor', kind: 'typed' } }] })
    parent.operations.sort((a, b) => a.seq - b.seq)
    checkModel(model)
    commitVersion(p, model, `grouped ${picked.map((op) => op.name).join(', ')} into ${o.name}`)
    return p
  },
}

/** Save the draft as the next version (explicit; nothing saves on its own). */
export function saveDraft(p: Product, note?: string): Product {
  if (!p.draft.length) throw new WorkspaceError('there is no draft to save')
  const model = applyChanges(latestModel(p), p.draft)
  checkModel(model)
  commitVersion(p, model, note?.trim() || p.draft.map((c) => c.note).join('; '))
  p.draft = []
  return p
}
export function discardDraft(p: Product): Product {
  p.draft = []
  return p
}

// ── S6, made parts: one recipe for every product that makes the part ────────

/** Two products hold the same recipe of a part when they read it from the company's one row: the same content. */
const sameRecipe = (a: Recipe | undefined, b: Recipe | undefined) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b)

/**
 * S6: what saving a product's draft changes besides the product. A part made for several products is one row with one
 * recipe, so a draft that changes the recipe of a part the product makes (not the product itself) changes it for every
 * product that makes the same part: they are named before anything saves.
 */
interface SharedChange { parts: Array<{ id: string; name: string }>; recipes: Recipe[]; products: Product[] }
export function sharedPartChanges(ws: Workspace, p: Product): SharedChange {
  if (!p.draft.length) return { parts: [], recipes: [], products: [] }
  const before = latestModel(p)
  try { return sharedBetween(ws, p, before, applyChanges(before, p.draft)) } catch { return { parts: [], recipes: [], products: [] } }
}
function sharedBetween(ws: Workspace, p: Product, before: Model, after: Model): SharedChange {
  const none = { parts: [], recipes: [], products: [] }
  const recipes = Object.values(before.recipes).filter((r) => r.itemId !== p.itemId && before.items[r.itemId]?.category === 'made' && !sameRecipe(r, after.recipes[r.id]))
  const products = ws.products.filter((q) => q !== p && recipes.some((r) => sameRecipe(latestModel(q).recipes[r.id], r)))
  if (!products.length) return none
  const parts = [...new Map(recipes.map((r) => [r.itemId, { id: r.itemId, name: before.items[r.itemId].name }])).values()]
  return { parts, recipes, products }
}

/** Items a model's recipes name that it does not hold yet, brought from another model (and a made one's recipes). */
function bringUsed(m: Model, from: Model) {
  for (let more = true; more;) {
    more = false
    for (const r of Object.values(m.recipes)) for (const i of [...r.operations.flatMap((o) => o.inputs), ...r.unallocated]) {
      if (m.items[i.itemId] || !from.items[i.itemId]) continue
      m.items[i.itemId] = structuredClone(from.items[i.itemId])
      for (const x of Object.values(from.recipes)) if (x.itemId === i.itemId && !m.recipes[x.id]) m.recipes[x.id] = structuredClone(x)
      more = true
    }
  }
}

/**
 * Save a product's draft, and with it every other product that makes a part whose recipe the draft changes (S6: the
 * part is one row, its recipe one recipe): each is saved with the part's new recipe as its next version (S9). Refused while one of them has an open draft, as an item-wide weight or density is, so nobody's unsaved
 * draft sits on a recipe that moved under it.
 */
export function saveProductDraft(ws: Workspace, p: Product, note?: string): { product: Product; alsoSaved: string[] } {
  if (!p.draft.length) throw new WorkspaceError('there is no draft to save')
  const before = latestModel(p)
  return { product: p, alsoSaved: saveShared(ws, p, before, applyChanges(before, p.draft), () => saveDraft(p, note), note) }
}
/** Save a product's changed model with `save`, and give every other product that makes a part it changes the same recipe. */
function saveShared(ws: Workspace, p: Product, before: Model, changed: Model, save: () => void, note?: string): string[] {
  const { parts, recipes, products } = sharedBetween(ws, p, before, changed)
  const names = parts.map((x) => x.name).join(', ')
  const open = products.find((q) => q.draft.length)
  if (open) throw new WorkspaceError(`${open.name} makes ${names} too and has an open draft: save or discard it first`)
  save()
  const after = latestModel(p)
  const said = `${names} changed in ${p.name}${note?.trim() ? `: ${note.trim()}` : ''}`.slice(0, 255)
  for (const q of products) {
    const m = structuredClone(latestModel(q))
    for (const r of recipes) if (after.recipes[r.id] && sameRecipe(m.recipes[r.id], r)) m.recipes[r.id] = structuredClone(after.recipes[r.id])
    bringUsed(m, after)
    checkModel(m)
    commitVersion(q, m, said)
  }
  return products.map((q) => q.name)
}

// ── A confirmed document's figure on a Library item ─────────────────────────

/**
 * Put a confirmed EPD's GWP figure on a Library item as its supplier factor (per the EPD's declared unit), and give
 * every product that uses the item a new version with it. A held document is refused: it is not stated yet.
 * R1: the factor says where it holds. The person's word wins; else the document's (an EPD's labelled region, a PACT
 * footprint's geography); a document that states none where it could be read is asked about, never guessed.
 */
export function attachDocumentFactor(ws: Workspace, o: { fileId: string; figure: string; itemId: string; geography?: string }): { factor: FactorValue; products: string[] } {
  const r = statedResult(ws, o.fileId)
  const f = fileById(ws, o.fileId)
  if (r.kind.value !== 'epd' && r.kind.value !== 'supplier_pcf') throw new WorkspaceError(`${f.name} is not an EPD or a supplier's footprint`)
  const value = r.read.values[o.figure]
  if (typeof value !== 'number' || !o.figure.startsWith('gwp_')) throw new WorkspaceError(`${f.name} has no stated figure ${o.figure}`)
  const said = String(o.geography ?? '').trim()
  if (said.length > 20) throw new WorkspaceError('the geography is a short name, up to 20 letters (US, US-NY, Europe, global)')
  const read = typeof r.read.values.geography === 'string' ? r.read.values.geography : ''
  const region = said || read
  if (!region) throw new WorkspaceError(`${f.name} does not say where its figures hold in a line that could be read: say where (a country such as US, a region such as North America, or global)`)
  const formula = f.answers.which_formula?.trim()
  const figureFormula = o.figure.includes(':') ? o.figure.slice(o.figure.indexOf(':') + 1) : null
  if (formula && figureFormula && figureFormula.toLowerCase() !== formula.toLowerCase()) throw new WorkspaceError(`${f.name}: you said the company buys ${formula}, and ${o.figure} is another formula's figure`)
  const unit = String(r.read.values.declared_unit ?? '')
  const m = /^(\d+(?:\.\d+)?)\s*(\S+)$/.exec(unit)
  if (!m) throw new WorkspaceError(`${f.name} has no stated declared unit, so its figure cannot be put per unit`)
  const per = new Decimal(value).div(m[1])
  // The item is the company's Library item, or a bought item its products hold (a material from SAP, say).
  const item = ws.library[o.itemId]
  const inProducts = ws.products.map((p) => latestModel(p).items[o.itemId]).find(Boolean)
  if (!item && !inProducts) throw new WorkspaceError(`no Library item or bought item ${o.itemId}`)
  const named = item ?? inProducts!
  const perUnit = m[2] === 't' ? 'kg' : m[2]
  const perValue = m[2] === 't' ? per.div(1000) : per
  const number = r.read.values.declaration_number ? `${r.read.values.declaration_number}, ` : ''
  // R1: the TRACI 2.1 categories the same table gives (the reader takes them only from a table that says TRACI 2.1, in
  // TRACI's units), per the declared unit as the GWP is. A category it does not give is the catalogue's (the engine's
  // withCategories), said so; an EN 15804+A2 EPD gives none in TRACI 2.1, so only its carbon overrides.
  const suffix = o.figure.includes(':') ? o.figure.slice(o.figure.indexOf(':')) : ''
  const impacts: Partial<Record<ImpactCode, string>> = {}
  for (const k of IMPACT_CODES) {
    const v = r.read.values[`traci_${k}_a1a3${suffix}`]
    if (typeof v !== 'number') continue
    const x = new Decimal(v).div(m[1])
    impacts[k] = (m[2] === 't' ? x.div(1000) : x).toFixed()
  }
  const factor: FactorValue = { value: perValue.toFixed(), perUnit, rule: 'supplier', region, ...(Object.keys(impacts).length ? { impacts } : {}), source: { label: `${number}${f.name}, ${o.figure}${r.read.refs?.[o.figure] ? ` (${r.read.refs[o.figure]})` : ''}, confirmed`, kind: 'record', ...(typeof r.read.values.issue_date === 'string' ? { year: Number(r.read.values.issue_date.slice(0, 4)) } : {}) } }
  const using = ws.products.filter((p) => latestModel(p).items[o.itemId])
  const open = using.find((p) => p.draft.length)
  if (open) throw new WorkspaceError(`${open.name} has an open draft: save or discard it first`)
  if (item) item.factors = [factor, ...item.factors.filter((x) => x.rule !== 'supplier')]
  const touched: string[] = []
  for (const p of using) {
    p.draft = [{ kind: 'item.factor', itemId: o.itemId, factor, note: `${named.name}: factor from ${f.name}` }]
    saveDraft(p)
    touched.push(p.id)
  }
  f.usedBy.push(...touched.filter((t) => !f.usedBy.includes(t)))
  return { factor, products: touched }
}

/** F6: a product's figure per one made (its saved version, its share of the site in it) and for the year's units. */
export interface ProductWhole { perOneKg: string | null; perOneCost: string | null; unit: string | null; units: string | null; yearKg: string | null; yearCost: string | null }

/**
 * F6 (2026-12-10 walkthrough): a product's card on the map read the share of the site's rest alone (373,676.4 kg for a
 * product whose year is 556,378 kg), so the map and Products disagreed. Here the card takes Products' own answer, per one
 * made and times the units made in the year (Home's rule: per unit x units made), and the share stays named under it.
 */
export function wholeOf(ws: Workspace, p: Product): ProductWhole | null {
  try {
    const a = productAnswer(p).saved
    const year = ws.site.year ?? null
    // Units made count only in a unit its per-one figures multiply (the shares run's rule): records with no unit, or in
    // another unit, give no year figure (never divided or multiplied across units).
    const made = (ws.site.made ?? []).filter((m) => year != null && m.year === year && m.name.trim().toLowerCase() === p.name.trim().toLowerCase() && countsAs(m.unit, a.unit))
    const units = p.unitsPerYear ?? (made.length ? made.reduce((x, m) => x.plus(m.quantity), new Decimal(0)).toFixed() : null)
    const times = (v: string | null | undefined, dp: number) => (v != null && units != null ? new Decimal(v).times(units).toDecimalPlaces(dp, Decimal.ROUND_HALF_UP).toFixed(dp) : null)
    return { perOneKg: a.kg ?? null, perOneCost: a.cost ?? null, unit: a.unit ?? null, units, yearKg: times(a.kg, 3), yearCost: times(a.cost, 2) }
  } catch {
    return null
  }
}
