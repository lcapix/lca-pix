/**
 * A list that stands beside the product's own. Some products come as several lists (a rover's frame, its control board,
 * the cables) and the main one never names the others, so there is no line for them to go inside. The person says which
 * list belongs, what it is and how many go into one product; it becomes an assembly of its own with its parts inside.
 *
 * The danger is counting twice: a board's whole list beside the lists of its two faces, or two versions of one list. What
 * is on the lists already in the product is compared, part by part, with what is on the new one:
 *  - every part of one is on the other, in the same amounts or more: refused, or said when it is a list of a few parts, as
 *    two cables of one machine can be made of the same three;
 *  - half of the smaller list or more is on both in the same amount: it looks like another version, and that is said;
 *  - fewer: the parts on both are named, as two lists of one product often take the same screws.
 * Half is where the known makers' lists part (T6-reader-batch.md): two versions of a list share more, and two boards of
 * one maker less.
 */
import Decimal from 'decimal.js'
import { checkModel, evaluate, isPiece, modelOf, recipeFor } from '@/lib/model/engine'
import type { Input, Model } from '@/lib/model/types'
import { one } from './across'
import { carrier, component, contentOf, countOf, few, inputsOf, JoinError, key, made, pricedOf, recipesOf, ROOT, usd, type Joined, type OwnList } from './join'
import { assemblyId } from './map'

/** Fewer parts than this say too little to refuse on, and fewer than three on both say nothing of a version. */
const FEW = 5, ALIKE = 3
const VERSION = 0.5

interface Flat { called: string; id?: string; parts: Map<string, { label: string; n: Decimal | null }> }
/** Every part under an item, all the way down, with how many of it one takes; null where no record says. */
function flat(m: Model, id: string, called: string, deep = true): Flat {
  const parts: Flat['parts'] = new Map()
  const walk = (item: string, times: Decimal, path: string[]) => {
    for (const i of recipesOf(m, item).slice(0, 1).flatMap(inputsOf).filter(component)) {
      const n = i.quantity == null ? null : times.times(i.quantity), x = m.items[i.itemId]
      if (made(m, i.itemId)) { if (deep && !path.includes(i.itemId)) walk(i.itemId, n ?? times, [...path, i.itemId]); continue }
      // One number is one part, and a number cut to several lengths is one for each; a part with no number goes by its name.
      const code = key(x.code), k = !code ? `name ${one(x.name)}` : key(x.id).startsWith(`${code}, `) ? `cut ${key(x.id)}` : `number ${code}`, had = parts.get(k)
      parts.set(k, { label: i.label, n: had ? (had.n && n ? had.n.plus(n) : null) : n })
    }
  }
  walk(id, new Decimal(1), [id])
  return { called, ...(deep ? { id } : {}), parts }
}
const enough = (need: Decimal | null, has: Decimal | null) => !need || !has || has.gte(need)
/** Every part of `a` is on `b`, in the same amount or more. */
const within = (a: Flat, b: Flat) => [...a.parts].every(([k, x]) => b.parts.has(k) && enough(x.n, b.parts.get(k)!.n))

/** What the product holds, list by list: its own loose parts, each assembly in it, and all of it together. */
function groupsOf(m: Model, productId: string): Flat[] {
  const at = (id: string) => recipesOf(m, id).slice(0, 1).flatMap(inputsOf).filter(component).map((i) => i.itemId).filter((x) => made(m, x)), under = new Set<string>()
  const walk = (id: string) => { for (const x of at(id)) if (!under.has(x)) { under.add(x); walk(x) } }
  walk(productId)
  return [...[...under].map((id) => flat(m, id, m.items[id].name)), flat(m, productId, "the product's own list", false), flat(m, productId, 'the product')].filter((g) => g.parts.size)
}

/** Put a list in the product as an assembly of its own. The model given is not changed. */
export function addList(model: Model, productId: string, own: OwnList, opts: { name: string; amount: string; asOf: string }): Joined {
  const m = structuredClone(model), name = opts.name.trim().replace(/\s+/g, ' '), amount = opts.amount.trim(), file = own.list.file, said: string[] = []
  if (!name) throw new JoinError(`say what ${file} is a list of`)
  if (name.length > 200) throw new JoinError(`give ${file} a shorter name`)
  if (!/^[1-9]\d{0,6}$/.test(amount)) throw new JoinError(`say how many of ${name} go into one product, as a whole number`)
  const from = contentOf(own), all = countOf(from.model, from.root)
  if (!from.inputs.length) throw new JoinError(`${file} has no line to add`)
  const used = new Set(Object.values(m.recipes).flatMap(inputsOf).filter(component).map((i) => i.itemId)), twin = [...used].map((id) => m.items[id]).find((x) => x && one(x.name) === one(name))
  if (twin) throw new JoinError(made(m, twin.id)
    ? `the product has an assembly called ${twin.name} already: give this one another name`
    : `the product has a part called ${twin.name} already. If this is its list, put it inside that part; if it is not, give it another name`)

  const mine = flat(from.model, from.root, file), here = groupsOf(m, productId)
  // One list that holds all of it. Parts that are here and there about the product are no such list: every lid takes screws the frame takes.
  const covers = here.slice(0, -1).find((g) => within(mine, g))
  if (mine.parts.size >= FEW && covers) throw new JoinError(`all ${mine.parts.size} parts on ${file} are in ${covers.called} already, in the same amounts or more, so adding it would count them twice${covers.id && within(covers, mine) ? `. If one product holds more than one of it, change how many of ${covers.called} it takes` : ''}`)
  const inside = here.find((g) => g.parts.size >= FEW && within(g, mine))
  if (inside) throw new JoinError(`all ${inside.parts.size} parts of ${inside.called} are on ${file} too, so having both would count them twice: keep one or the other`)
  const both = (g: Flat) => [...g.parts].filter(([k]) => mine.parts.has(k)), same = (g: Flat) => both(g).filter(([k, x]) => { const n = mine.parts.get(k)!.n; return !n || !x.n || n.eq(x.n) }).length
  const alike = here.map((g) => ({ g, same: same(g), of: Math.min(g.parts.size, mine.parts.size) })).filter((x) => x.same >= ALIKE && x.same / x.of >= VERSION).sort((a, b) => b.same - a.same)[0]
  const shared = both(here[here.length - 1] ?? { called: '', parts: new Map() })
  if (covers && mine.parts.size > 1) said.push(`all ${mine.parts.size} of its parts are in ${covers.called} already, in the same amounts or more: add it only if it is another one`)
  else if (alike) said.push(`${alike.same} of its ${mine.parts.size} parts are also in ${alike.g.called}, in the same amount: it looks like another version of that list, so add it only if one product holds both`)
  else if (shared.length) said.push(`${shared.length} of its ${mine.parts.size} parts ${shared.length === 1 ? 'is' : 'are'} also elsewhere in the product (${few(shared.map(([, x]) => x.label))}): check they are not the same ones`)

  const { bring, fresh, free, dearer } = carrier(m, from.model), number = from.root === ROOT ? own.list.read.whole?.number : from.model.items[from.root].code
  const code = number && !Object.values(m.items).some((x) => key(x.code) === key(number)) ? number : undefined
  const inputs = from.inputs.map((i) => ({ ...i, itemId: bring(i.itemId), id: fresh(i.id) })), cost = pricedOf(m, inputs), id = free(assemblyId(name)), r = recipeFor(m, productId, opts.asOf)
  m.items[id] = { id, name, category: 'made', ...(code ? { code } : {}), perPurchase: '1', prices: [], factors: [] }
  m.recipes[`${id}-v1`] = { id: `${id}-v1`, itemId: id, version: file, baseQuantity: '1', unallocated: [], operations: [{ id: `${id}-op`, seq: 10, name: `Assemble ${name}`, group: name, inputs }] }
  const op = [...r.operations].sort((a, b) => a.seq - b.seq)[0]
  if (!op) throw new JoinError('the product has no step to put it on: add one first')
  op.inputs.push({ id: fresh(`list-${id}`), itemId: id, label: name, kind: 'component', quantity: new Decimal(amount).times(r.baseQuantity).toFixed(), unit: 'piece', source: { label: file, kind: 'record', url: `/w/records?file=${encodeURIComponent(file.split(' › ')[0])}` }, ...(r.operations.length > 1 ? { placed: 'first-operation' as const } : {}) })
  checkModel(m)

  if (cost.any) said.push(`its parts come to ${usd(new Decimal(evaluate(m, id, { asOf: opts.asOf }).cost ?? 0))} for one`)
  if (!cost.any) said.push(`none of its parts has a price, so it adds nothing to the cost until they do`)
  else if (cost.none.length) said.push(`${cost.none.length} of its ${cost.parts} parts ${cost.none.length === 1 ? 'has' : 'have'} no price, so its cost is short of ${cost.none.length === 1 ? 'that one' : 'those'}`)
  const unknown = [...mine.parts.values()].filter((x) => !x.n)
  if (unknown.length) said.push(`${unknown.length} of its parts ${unknown.length === 1 ? 'has' : 'have'} no amount in the file, and ${unknown.length === 1 ? 'is' : 'are'} not counted: ${few(unknown.map((x) => x.label))}`)
  if (dearer.length) said.push(`${dearer.length} of its parts ${dearer.length === 1 ? 'has' : 'have'} another price on the product's own list, which is used: ${few(dearer)}`)
  return { model: modelOf(m, productId), itemId: id, lines: all.lines, pieces: all.pieces, said, held: 0, beside: shared.length, of: from.inputs.length }
}
