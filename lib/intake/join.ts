/**
 * A part's own list, joined to the product that takes the part. A plant keeps a board, a harness or a kit on a list of its
 * own, and the product's list shows it as one line. Here that line becomes a made part with its own parts inside, each
 * amount being for one of it, so the product takes them as many times as it takes the part.
 *
 * Two sorts of line take a list. A bought part becomes a made one. An assembly that is already there (its bare board
 * under it, say) takes the list's parts beside what it holds. Nothing is joined here on its own: a person confirms each.
 */
import Decimal from 'decimal.js'
import { checkModel, evaluate, isPack, isPiece, modelOf, recipeFor } from '@/lib/model/engine'
import type { Input, Item, Model, Recipe } from '@/lib/model/types'
import { unitFamily } from '@/lib/units'
import type { IntakeResult } from './index'
import { one } from './across'
import { assemblyId, partsListModel } from './map'

/** What cannot be joined, in words for the person. */
export class JoinError extends Error {
  constructor(message: string) { super(message); this.name = 'JoinError' }
}
/** A list a part's own parts are on: all of it, or one made part on it (`part`: the row that names that part). */
export interface OwnList { list: IntakeResult; pack: string; part?: string }
export interface Joined {
  model: Model
  /** The made part, as the product now holds it. */
  itemId: string
  /** Lines and pieces the list brought, for one of the part. */
  lines: number; pieces: number
  /** What the person should know before confirming. */
  said: string[]
  /** Of the list's lines: how many the assembly held already, and how many stand beside it on the product's own list. */
  held: number; beside: number; of: number
}

export const ROOT = 'joined-list'
export const key = (s: unknown) => String(s ?? '').trim().toLowerCase()
export const usd = (n: Decimal) => `$${n.toDecimalPlaces(n.abs().lt(1) ? 4 : 2).toNumber().toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`
export const few = (xs: string[]) => (xs.length > 3 ? `${xs.slice(0, 3).join(', ')} and ${xs.length - 3} more` : xs.join(', '))
export const inputsOf = (r: Recipe) => [...r.operations.flatMap((o) => o.inputs), ...r.unallocated]
const every = (n: number) => (n === 1 ? 'the one part' : `all ${n} parts`)
export const component = (i: Input) => i.kind === 'component' && !i.leg
export const recipesOf = (m: Model, id: string) => Object.values(m.recipes).filter((r) => r.itemId === id)
export const made = (m: Model, id: string) => recipesOf(m, id).length > 0
const priceOf = (i: Item) => i.prices.find((p) => Number(p.value) > 0)
/** Pieces and packs count together; a length stays apart from a weight. */
const sort = (unit: string) => (isPiece(unit) || isPack(unit) ? 'piece' : unitFamily(unit) ?? key(unit))
const sortsOf = (m: Model, id: string) => new Set(Object.values(m.recipes).flatMap(inputsOf).filter((i) => i.itemId === id).map((i) => sort(i.unit)))

/** What a list says one of the part is made of: a model of its own, and the item in it that is the part. */
export function contentOf({ list, pack, part }: OwnList): { model: Model; root: string; inputs: Input[] } {
  const all = partsListModel(list, { pack }, { id: ROOT, name: list.file }), of = (root: string) => ({ model: modelOf(all, root), root, inputs: recipesOf(all, root).flatMap(inputsOf) })
  if (part) {
    const use = Object.values(all.recipes).flatMap(inputsOf).find((i) => i.id === `use-${part.slice(-180)}`)
    if (!use) throw new JoinError(`${list.file} no longer has a made part on ${part}: choose the list again`)
    return of(use.itemId)
  }
  // The part itself as the list's one line, with everything inside it: what is inside is the list.
  const top = recipesOf(all, ROOT).flatMap(inputsOf), only = top.length === 1 ? top[0] : null
  return of(only && made(all, only.itemId) && Number(only.quantity) === 1 ? only.itemId : ROOT)
}

/** Lines and pieces for one of an item, all the way down. */
export function countOf(m: Model, id: string): { lines: number; pieces: number } {
  let lines = 0, pieces = new Decimal(0)
  const walk = (item: string, times: Decimal) => {
    for (const i of recipesOf(m, item).slice(0, 1).flatMap(inputsOf).filter(component)) {
      const n = i.quantity == null ? null : times.times(i.quantity)
      if (made(m, i.itemId)) { walk(i.itemId, n ?? times); continue }
      lines++
      if (n && sort(i.unit) === 'piece') pieces = pieces.plus(n.times(isPack(i.unit) ? m.items[i.itemId].perPurchase ?? '1' : '1'))
    }
  }
  walk(id, new Decimal(1))
  return { lines, pieces: pieces.toDecimalPlaces(6).toNumber() }
}

/** Of the parts under some lines, all the way down: how many there are, and the ones with no price. */
export function pricedOf(m: Model, inputs: Input[]): { parts: number; none: string[]; any: boolean } {
  const none: string[] = []
  let parts = 0
  const walk = (xs: Input[]) => {
    for (const i of xs.filter(component)) {
      if (made(m, i.itemId)) { walk(recipesOf(m, i.itemId).slice(0, 1).flatMap(inputsOf)); continue }
      parts++
      if (!priceOf(m.items[i.itemId])) none.push(i.label)
    }
  }
  walk(inputs)
  return { parts, none, any: none.length < parts }
}

/** Carries a list's items into a product's model: what each one is there, and which the product's own list prices another way. */
export function carrier(m: Model, from: Model) {
  const taken = new Set(Object.values(m.recipes).flatMap(inputsOf).map((i) => i.id)), dearer: string[] = [], brought = new Map<string, string>()
  const fresh = (id: string) => { let k = id; for (let n = 2; taken.has(k); n++) k = `${id.slice(0, 190)}~${n}`; taken.add(k); return k }
  const free = (id: string) => { let k = id; for (let n = 2; m.items[k]; n++) k = `${id}-${n}`; return k }
  /** An item of the list as the product holds it: one number is one part, unless the two lists count it in ways that do not add. */
  const bring = (id: string): string => {
    const had = brought.get(id)
    if (had) return had
    const item = from.items[id], here = m.items[id], put = (as: string) => { brought.set(id, as); return as }
    if (!made(from, id)) {
      const sorts = here ? sortsOf(m, id) : new Set<string>(), a = here ? priceOf(here) : undefined, b = priceOf(item)
      const differ = !!a && !!b && a.perUnit === b.perUnit && new Decimal(a.value).minus(b.value).abs().gt(new Decimal(a.value).times(0.005))
      if (here && !made(m, id) && String(here.perPurchase ?? '1') === String(item.perPurchase ?? '1') && (!sorts.size || [...sortsOf(from, id)].every((s) => sorts.has(s))) && !(differ && item.category === 'charge')) {
        if (differ) dearer.push(here.name)
        if (!a && b) here.prices = [...here.prices, ...structuredClone(item.prices)]
        if (!here.material && item.material) here.material = item.material
        return put(id)
      }
      const as = free(id)
      m.items[as] = { ...structuredClone(item), id: as }
      return put(as)
    }
    const r = recipesOf(from, id)[0], inside = inputsOf(r).map((i) => ({ ...i, itemId: bring(i.itemId) }))
    const says = (xs: Input[]) => JSON.stringify(xs.map((i) => [i.itemId, i.quantity, i.unit]))
    if (here && recipesOf(m, id).length === 1 && says(inputsOf(recipesOf(m, id)[0])) === says(inside)) return put(id)
    const as = free(id)
    m.items[as] = { ...structuredClone(item), id: as }
    m.recipes[`${as}-v1`] = { ...structuredClone(r), id: `${as}-v1`, itemId: as, operations: [{ ...structuredClone(r.operations[0]), id: `${as}-op`, inputs: inside.map((i) => ({ ...i, id: fresh(i.id) })) }] }
    return put(as)
  }
  return { bring, fresh, free, dearer }
}

/**
 * Put a list's parts inside one of the product's. `keep`: the part is itself one of the pieces (a bare board that the rest
 * is put on), so it stays, once, beside them. The model given is not changed.
 */
export function joinParts(model: Model, productId: string, itemId: string, own: OwnList, opts: { keep?: boolean; asOf: string }): Joined {
  const m = structuredClone(model), x = m.items[itemId], said: string[] = []
  if (!x || itemId === productId) throw new JoinError('choose a part of the product: that one is not in it')
  const uses = Object.values(m.recipes).flatMap((r) => inputsOf(r).filter((i) => i.itemId === itemId && component(i)).map((input) => ({ r, input })))
  if (!uses.length) throw new JoinError(`${x.name} is not used in this product`)
  // A list is for one of the part: a part taken by the metre has no such list.
  const notPieces = uses.find((u) => sort(u.input.unit) !== 'piece')
  if (notPieces) throw new JoinError(`the product takes ${x.name} by the ${notPieces.input.unit}, and a list of parts is for one piece`)
  const same = (i: Item) => (x.code && i.code ? key(i.code) === key(x.code) : one(i.name) === one(x.name))
  const over = (id: string, seen: Set<string>): boolean => Object.values(m.recipes).some((r) => {
    if (seen.has(r.itemId) || !inputsOf(r).some((i) => i.itemId === id)) return false
    seen.add(r.itemId)
    return r.itemId !== productId && (same(m.items[r.itemId]) || over(r.itemId, seen))
  })
  if (over(itemId, new Set([itemId]))) throw new JoinError(`${x.name} is already inside ${x.name}: joining its list again would go round in a circle`)

  const from = contentOf(own), all = countOf(from.model, from.root)
  if (!from.inputs.length) throw new JoinError(own.part ? `no part is read under ${own.list.read.assemblies?.find((a) => a.ref === own.part)?.name ?? 'it'} on ${own.list.file}: open the list on Records and say which of its rows are parts` : `${own.list.file} has no line to add`)
  const { bring, fresh, free, dearer } = carrier(m, from.model)
  const lines = from.inputs.map((i) => ({ ...i, itemId: bring(i.itemId) })), cost = pricedOf(m, lines)
  const near = new Set(uses.flatMap((u) => inputsOf(u.r)).filter((i) => component(i) && i.itemId !== itemId).map((i) => i.itemId)), beside = lines.filter((i) => near.has(i.itemId))
  // A flat list that shows a board and then the board's own parts: with every one of them there in the same amount, they are counted already.
  const shown = uses.length === 1 && lines.length >= 3 && beside.length === lines.length && lines.every((i) => inputsOf(uses[0].r).some((h) => h.itemId === i.itemId && h.quantity != null && i.quantity != null && [new Decimal(i.quantity), new Decimal(i.quantity).times(uses[0].input.quantity ?? 1)].some((n) => n.eq(h.quantity!))))
  if (shown) throw new JoinError(`the product's own list already shows ${every(lines.length)} beside ${x.name}, so joining ${own.list.file} would count them twice`)

  let id = itemId, held = 0, added = lines.length
  if (made(m, itemId)) {
    const r = recipeFor(m, itemId, opts.asOf)
    if (r.unit && !isPiece(r.unit)) throw new JoinError(`${x.name} is made by the ${r.unit}, and a list of parts is for one piece`)
    const has = new Map(inputsOf(r).filter(component).map((i) => [i.itemId, i])), other: string[] = [], add: Input[] = []
    for (const i of lines) {
      const h = has.get(i.itemId)
      if (!h) { add.push(i); continue }
      held++
      if (h.quantity == null || i.quantity == null || !new Decimal(h.quantity).eq(new Decimal(i.quantity).times(r.baseQuantity)) || sort(h.unit) !== sort(i.unit)) other.push(i.label)
    }
    if (!add.length) throw new JoinError(`${every(lines.length)} on ${own.list.file} ${lines.length === 1 ? 'is' : 'are'} already inside ${x.name}, so joining it would count them twice`)
    added = add.length
    if (held) said.push(`${held} of its ${lines.length} parts are inside it already, and are not added again${other.length ? `. The amounts differ on ${few(other)}, and the product's own list is used` : ''}`)
    const op = [...r.operations].sort((a, b) => a.seq - b.seq)[0]
    if (!op) throw new JoinError(`${x.name} has no step to put its parts on: add one first`)
    const whole = op.inputs.findIndex((i) => i.itemId === `${itemId}-price`)
    if (whole >= 0 && cost.any) { op.inputs.splice(whole, 1); said.push(`its parts have prices, so the price it is bought at whole is no longer counted`) }
    op.inputs.push(...add.map((i) => ({ ...i, id: fresh(i.id), quantity: i.quantity == null ? null : new Decimal(i.quantity).times(r.baseQuantity).toFixed(), ...(r.operations.length > 1 ? { placed: 'first-operation' as const } : {}) })))
  } else {
    id = free(assemblyId(x.code || x.name))
    m.items[id] = { id, name: x.name, category: 'made', ...(x.code ? { code: x.code } : {}), perPurchase: '1', prices: [], factors: [] }
    const p = priceOf(x), each = p && (isPiece(p.perUnit) ? new Decimal(p.value) : isPack(p.perUnit) && x.perPurchase ? new Decimal(p.value).div(x.perPurchase) : null), inputs = lines.map((i) => ({ ...i, id: fresh(i.id) }))
    // The part can be on its own list (a bare board under the number the product takes it by): it is one of the pieces already.
    const itself = lines.some((i) => i.itemId === itemId)
    if (itself) said.push(`its own list has ${x.name} on it as one of the parts, so it stays one of them, with its own price`)
    else if (opts.keep) inputs.unshift({ id: fresh(`in-${id}-itself`), itemId, label: x.name, kind: 'component', quantity: '1', unit: 'piece', source: uses[0].input.source })
    else if (each && !cost.any) {
      // Bought whole at its own price, with no price on what is inside: the price is a cost of its own, and no part.
      m.items[`${id}-price`] = { id: `${id}-price`, name: `${x.name}, bought whole`, category: 'charge', prices: [{ ...p!, value: each.toFixed(), perUnit: 'piece' }], factors: [] }
      inputs.push({ id: fresh(`${id}-price`), itemId: `${id}-price`, label: `${x.name}, bought whole`, kind: 'driver', quantity: '1', unit: 'piece', source: p!.source })
      said.push(`none of its parts has a price, so its own ${usd(each)} is still counted, once`)
    }
    const stays = itself || !!opts.keep, single = each && cost.any && !stays ? each : null
    if (!stays && (x.factors.length || x.weightKg)) said.push(`its own ${[x.factors.length ? 'carbon figure' : '', x.weightKg ? 'weight' : ''].filter(Boolean).join(' and ')} is no longer used: its parts are counted by theirs`)
    m.recipes[`${id}-v1`] = { id: `${id}-v1`, itemId: id, version: own.list.file, baseQuantity: '1', unallocated: [], operations: [{ id: `${id}-op`, seq: 10, name: `Assemble ${x.name}`, group: x.name, inputs }] }
    if (single) said.unshift(`its parts come to ${usd(new Decimal(evaluate(m, id, { asOf: opts.asOf }).cost ?? 0))}, counted in place of its own ${usd(single)}`)
    for (const { input } of uses) {
      if (isPack(input.unit)) {
        if (!x.perPurchase) throw new JoinError(`the product takes ${x.name} by the pack, and how many are in one is not known: say it first`)
        input.quantity = input.quantity == null ? null : new Decimal(input.quantity).times(x.perPurchase).toFixed()
      }
      input.itemId = id; input.unit = 'piece'
    }
    // What carries the part carries the made part.
    for (const i of Object.values(m.recipes).flatMap(inputsOf)) if (i.leg?.carries === itemId) i.leg = { ...i.leg, carries: id }
  }
  if (cost.any && cost.none.length) said.push(`${cost.none.length} of its ${cost.parts} parts ${cost.none.length === 1 ? 'has' : 'have'} no price, so its cost is short of ${cost.none.length === 1 ? 'that one' : 'those'}`)
  if (beside.length) said.push(`${beside.length} of its parts ${beside.length === 1 ? 'is' : 'are'} also on the product's list beside it (${few(beside.map((i) => i.label))}): check they are not counted twice`)
  if (dearer.length) said.push(`${dearer.length} of its parts ${dearer.length === 1 ? 'has' : 'have'} another price on the product's own list, which is used: ${few(dearer)}`)
  checkModel(m)
  return { model: modelOf(m, productId), itemId: id, lines: held ? added : all.lines, pieces: all.pieces, said, held, beside: beside.length, of: lines.length }
}

// ── Which parts take a list, and which list each may be on ──────────────────

/** Why a tab is seldom a part's list, by its own name. */
export function asideOf(name: string): string | null {
  const tab = name.split(' › ').pop()!.replace(/\.(csv|xlsx?|tsv|ods)$/i, '')
  if (/(?<![\p{L}\p{N}])(nm|dnp|dni|dnf|do[ _-]?not[ _-]?(mount|populate|install|fit|place)|(no|not|un)[ _-]?(mount|fit|populat|install|plac)(t?ed)?)(?![\p{L}\p{N}])/iu.test(tab)) return 'not fitted, by its name'
  if (/(change|revision|rev)[ _-]?(log|history|record)|(?<!\p{L})history(?!\p{L})/iu.test(tab)) return 'a record of changes, by its name'
  return null
}
/** A list to choose from: a file's whole list, or one made part on it. */
export interface Choice {
  fileId: string; part?: string; file: string; name: string; number?: string; lines: number; pieces: number; aside?: string
  /** It may stand in the product as an assembly of its own (lib/intake/beside.ts), and what it is called there unless the person says. */
  called?: string
}

/** What a list is of, as its file is called: "BOM_control-board.csv" is of a control board, and "Sheet1" says nothing, so its workbook does. */
export function calledBy(file: string): string {
  const [book, tab] = file.split(' › '), words = (x: string) => x.replace(/\.(csv|xlsx?|xlsm|tsv|ods)$/i, '').replace(/[_\s]+/g, ' ').replace(/(?<=\p{L})-(?=\p{L})/gu, ' ').trim()
  const bare = (x: string) => words(x).replace(/(?<![\p{L}\p{N}])(m?boms?|bill of materials?|parts? ?lists?|st(ü|ue)cklisten?)(?![\p{L}\p{N}])/giu, ' ').replace(/\s+/g, ' ').replace(/^[ .,-]+|[ .,-]+$/g, '')
  const name = [tab && !/^(sheet|tabelle|feuil|hoja|foglio|blad|plan|parts?)? ?\d*$/i.test(bare(tab)) ? bare(tab) : '', bare(book), words(book)].find((x) => x)!
  return name[0].toUpperCase() + name.slice(1)
}
/** What of a file can be a part's own list. */
export function choicesOf(fileId: string, own: OwnList): Choice[] {
  const { read, file } = own.list, all = partsListModel(own.list, { pack: own.pack }, { id: ROOT, name: file }), aside = asideOf(file), tail = aside ? { aside } : {}, out: Choice[] = []
  if (!read.apart) out.push({ fileId, file, name: read.whole?.name ?? '', called: read.whole?.name || calledBy(file), ...(read.whole?.number ? { number: read.whole.number } : {}), ...countOf(all, ROOT), ...tail })
  const uses = new Map(Object.values(all.recipes).flatMap(inputsOf).map((i) => [i.id, i.itemId]))
  for (const a of read.assemblies ?? []) { const id = uses.get(`use-${a.ref.slice(-180)}`); if (id) out.push({ fileId, part: a.ref, file, name: a.name, ...(read.apart ? { called: a.name } : {}), ...(a.code ? { number: a.code } : {}), ...countOf(all, id), ...tail }) }
  return out
}

/** A number as a file's name gives it, whole: "232-000036" in "232-000036 GBC rev 3.xlsx". */
const inName = (file: string, number: string) => number.length >= 5 && /\d/.test(number) && new RegExp(`(?<![\\p{L}\\p{N}])${number.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu').test(file.replace(/_/g, ' '))
/** How a list may be a part's own: it gives the part's number, or it has its name. */
export function matchOf(x: Item, c: Choice): 'number' | 'name' | null {
  if (c.aside) return null
  if (x.code && (key(c.number) === key(x.code) || (!c.part && !c.number && inName(c.file, x.code)))) return 'number'
  if (x.code && c.number) return null
  const tab = c.part ? '' : c.file.split(' › ').pop()!.replace(/\.(csv|xlsx?|tsv|ods)$/i, '')
  return [c.name, tab].some((n) => one(n).length >= 4 && one(n) === one(x.name)) ? 'name' : null
}

export interface Takes {
  itemId: string; name: string; code: string | null
  /** How many the product takes where it is used, and how many lines are inside it already. */
  takes: string | null; inside: number
  by: Array<{ choice: Choice; on: 'number' | 'name' }>
  /** Named as something put together from parts, with none or one of them here. */
  looks: boolean
  /** Its name says it may be a bare board the parts go on; `keep`: it says so plainly. */
  board: boolean; keep: boolean
}
/** The product's parts that may have a list of their own: by number, by name, or by being called an assembly with nothing in it. */
/**
 * Named as something put together from parts, by what it is and not by what it goes with: "CB Power Harness" and "Foam
 * kit", and not "M3 Set Screw", "Heat-Set Insert", "Motor, not including wire harness" or "Wires from RAMBo Kit". It is
 * only put forward; a part it passes over can still be chosen by hand.
 */
const PUT = /(?<![\p{L}\p{N}])(sub-?)?(assembl(y|ies)|ass(y|ies|'y)|asm|pcba|harness(es)?|kits?|sets?|baugruppen?|conjuntos?|ensembles?|montagem)(?![\p{L}\p{N}])/iu
const NOT_PUT = /heat[- ]?set|set[- ]?screws?|(assembl(y|ies)|assy) (labou?r|guide|manual|drawing|instruction)s?|post[- ]assembl|kit bag/giu
export const putTogether = (name: string) => PUT.test(name.replace(/\([^)]*\)/g, ' ').split(/(?<![\p{L}\p{N}])(?:w\/|with|from|for|not incl\w*|excl\w*)(?![\p{L}\p{N}])/iu)[0].replace(NOT_PUT, ' '))

export function takers(model: Model, productId: string, choices: Choice[]): Takes[] {
  const uses = new Map<string, Input[]>()
  for (const r of Object.values(model.recipes)) for (const i of inputsOf(r)) if (component(i) && sort(i.unit) === 'piece') uses.set(i.itemId, [...(uses.get(i.itemId) ?? []), i])
  const found = [...uses].flatMap(([id, ins]) => {
    const x = model.items[id]
    if (!x || id === productId || ['energy', 'labour', 'charge'].includes(x.category)) return []
    const isMade = made(model, id), inside = isMade ? recipesOf(model, id).slice(0, 1).flatMap(inputsOf).filter(component).length : 0
    const by = choices.flatMap((choice) => { const on = matchOf(x, choice); return on ? [{ choice, on }] : [] }), put = putTogether(x.name), looks = put && inside <= 1
    if (!by.length && !looks) return []
    const n = ins.reduce<Decimal | null>((a, i) => (a && i.quantity != null ? a.plus(i.quantity) : null), new Decimal(0)), board = !isMade && /(?<!\p{L})(pcbs?|pwbs?|boards?|bare|blank)(?!\p{L})/iu.test(x.name)
    return [{ itemId: id, name: x.name, code: x.code ?? null, takes: n?.toFixed() ?? null, inside, by, looks, board, keep: board && !put && /(?<!\p{L})(pcbs?|pwbs?|bare|blank)(?!\p{L})/iu.test(x.name) }]
  })
  // What matched comes first, by number before by name; then the ones only named like an assembly, in the list's order.
  const rank = (x: Takes) => (x.by.some((b) => b.on === 'number') ? 0 : x.by.length ? 1 : 2)
  return found.sort((a, b) => rank(a) - rank(b))
}
