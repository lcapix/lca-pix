/**
 * Material suggestions in the Library (doc 14, R1): for each bought item with no factor in force, the USLCI dataset its
 * spec sheet's stated material or its own name points to (lib/factors/materials.ts), with why; never from price (D2).
 * A suggestion is held until a person uses it (the dataset becomes the item's factor in every product using it) or says
 * "not this". An item the rules give no dataset says what is needed instead: which plastic, a supplier's EPD for a
 * material USLCI has no data for, or (fault 22) no material stated at all, so a dataset is chosen from the catalogue.
 */
import Decimal from 'decimal.js'
import type { MaterialMatch } from '@/lib/factors/materials'
import { offersFor, type Offer, type Offered } from '@/lib/factors/offers'
import { PICKED } from '@/lib/factors/uslci-picked'
import { STUDIES, type StudyKey } from '@/lib/factors/studies'
import { studyFill, type Fill } from './weights'
import type { SuggestionRecord, SuggestionStatus } from '@/lib/factors/catalogue'
import { partsListed } from '@/lib/intake/map'
import { inForce } from '@/lib/model/engine'
import type { Item, ProductResult } from '@/lib/model/types'
import { consumes, latestModel, madeCount, productAnswer, today, wholeOf } from './products'
import type { Workspace } from './types'

/** What a material suggestion is for: things bought by mass or count. Energy has the site's grid and fuel factors. */
const SUGGESTED = new Set(['material', 'part', 'packaging', 'consumable'])

export const NO_MATERIAL = 'no material is stated on its record and its name names none: choose its dataset from the catalogue, or state a factor with its source'

export const PARTS_LISTED = 'its own parts are listed in the same product, so their factors cover it: one here would count them twice'

type DatasetSaid = { id: string; name: string; unit: string; location: string; year: number | null; carbon: string; note: string | null }

/** One of up to three datasets offered for an item (S5), and why. */
export interface OfferRow {
  dataset: DatasetSaid
  why: string
  /** material: what it is made of is stated. kind: only the sort of part is, so this is a guess and used as a stand-in. */
  basis: Offer['basis']
  on: 'name' | 'spec_sheet'
  standIn: boolean
  status: SuggestionStatus
}

export interface SuggestionRow {
  itemId: string
  name: string
  products: string[]
  /** What was read: its spec sheet's stated material, or its own name; null when neither names a material. */
  on: 'name' | 'spec_sheet' | null
  text: string | null
  dataset: DatasetSaid | null
  why: string | null
  standIn: boolean
  /** No dataset: what is needed instead, in plain words. */
  answer: string | null
  status: SuggestionStatus
  /** Its own parts are listed in a product that uses it, so nothing is offered (PARTS_LISTED). */
  partsListed: boolean
  /** Every dataset offered, best first, three at most (S5). `dataset` above is the first, when a material is stated. */
  offers: OfferRow[]
  /** Where USLCI has nothing: a published study's estimate, with its range. */
  study: Fill | null
}

/** Every study's figure, for a person to pick one for anything. */
export const allStudies = (): Fill[] => (Object.keys(STUDIES) as StudyKey[]).map((k) => studyFill(k, '', false)).sort((a, b) => a.name.localeCompare(b.name))

/** The items a suggestion is for: bought, no factor in force, in the Library or held by a product that uses it. */
export function suggestionItems(ws: Workspace, asOf = today()): Array<{ item: Item; products: string[] }> {
  const out = new Map<string, { item: Item; products: string[] }>()
  const open = (it: Item) => SUGGESTED.has(it.category) && !inForce(it.factors, asOf).length
  for (const it of Object.values(ws.library)) if (open(it)) out.set(it.id, { item: it, products: [] })
  for (const p of ws.products) {
    for (const it of Object.values(latestModel(p).items)) {
      if (!open(it) || (ws.library[it.id] && !out.has(it.id)) || !consumes(p, it.id, asOf)) continue
      const row = out.get(it.id) ?? { item: it, products: [] }
      if (!row.products.includes(p.name)) row.products.push(p.name)
      out.set(it.id, row)
    }
  }
  return [...out.values()].sort((a, b) => a.item.name.localeCompare(b.item.name) || (a.item.id < b.item.id ? -1 : 1))
}

/** The stock keys an item goes by: its own id, and each product's own copy of it ('<product>/<id>', S6). */
export const keysOf = (ws: Workspace, itemId: string) => [itemId, ...ws.products.map((p) => `${p.id}/${itemId}`)]

/** What is offered for an item: nothing when a product that uses it lists the parts that go into it. */
const offered = (ws: Workspace, item: Item): Offered & { twice: boolean } => {
  const twice = ws.products.some((p) => { const m = latestModel(p); return !!m.items[item.id] && partsListed(m, m.items[item.id]) })
  return twice ? { offers: [], none: null, study: null, twice } : { ...offersFor(item), twice }
}

type Rec = SuggestionRecord & { match: MaterialMatch; basis: Offer['basis'] }

/** Every dataset offered for one item, as records to keep (S5). A guess from the sort of part is a stand-in if used. */
export function offerRecords(ws: Workspace, item: Item): Rec[] {
  const keys = keysOf(ws, item.id)
  return offered(ws, item).offers.map((o) => {
    const standIn = !!o.standIn || o.basis === 'kind'
    return { keys, datasetId: PICKED[o.pick].id, on: o.on, text: o.text, why: o.why, standIn, basis: o.basis, match: { pick: o.pick, why: o.why, standIn } }
  })
}

/** The one suggestion read from a stated material, as a record to keep (null: nothing states one USLCI has). */
export function recordOf(ws: Workspace, item: Item): Rec | null {
  const [first] = offerRecords(ws, item)
  return first?.basis === 'material' ? first : null
}

/** Every suggestion, with its state as kept (states by stock key and dataset; none kept: held). */
export function suggestionRows(ws: Workspace, states: Map<string, Map<string, SuggestionStatus>> = new Map(), asOf = today()): SuggestionRow[] {
  const rank: Record<SuggestionStatus, number> = { held: 0, used: 1, declined: 2 }
  return suggestionItems(ws, asOf).map(({ item, products }) => {
    const { offers: list, none, study, twice } = offered(ws, item)
    const recs = offerRecords(ws, item)
    const offers = list.map((o, i): OfferRow => {
      const d = PICKED[o.pick]
      let status: SuggestionStatus = 'held'
      for (const k of recs[i].keys) {
        const st = states.get(k)?.get(d.id)
        if (st && rank[st] > rank[status]) status = st
      }
      return {
        why: o.why, basis: o.basis, on: o.on, standIn: recs[i].standIn, status,
        dataset: { id: d.id, name: d.name, unit: d.unit, location: d.location, year: d.year, carbon: d.carbon, note: d.note },
      }
    })
    const first = offers[0]?.basis === 'material' ? offers[0] : null
    return {
      itemId: item.id, name: item.name, products, offers, partsListed: twice,
      on: first?.on ?? none?.on ?? null, text: first ? list[0].text : none?.text ?? null,
      dataset: first?.dataset ?? null, why: first?.why ?? null, standIn: first?.standIn ?? false,
      answer: twice ? PARTS_LISTED : first ? null : none?.answer ?? NO_MATERIAL,
      status: offers[0]?.status ?? 'held',
      study: study ? studyFill(study.study, study.why, study.on === 'spec_sheet') : null,
    }
  })
}

export interface WeightCovered {
  /** Of the weight known, the share whose carbon a factor counts, in per cent to one place; null: no weight known. */
  percent: string | null
  coveredKg: string
  kg: string
  /** Bought parts and materials with no weight on record: in neither figure, so said beside it. */
  noWeight: string[]
  /** year: each product's units a year times its weights. one: one of each product, when any has no units a year. */
  basis: 'year' | 'one'
}

/** How much of the weight the company buys has a factor (S5): what its products' saved recipes consume, made parts opened. */
export function weightCovered(ws: Workspace, asOf = today()): WeightCovered {
  const rows: Array<{ res: ProductResult; units: string | null }> = []
  for (const p of ws.products) {
    try { rows.push({ res: productAnswer(p, asOf).saved, units: wholeOf(ws, p)?.units ?? null }) } catch { /* a product that cannot be worked out has no weights to read */ }
  }
  const basis = rows.length > 0 && rows.every((r) => r.units != null) ? 'year' : 'one'
  let kg = new Decimal(0)
  let covered = new Decimal(0)
  const noWeight = new Set<string>()
  const walk = (res: ProductResult, times: Decimal) => {
    for (const i of [...res.operations.flatMap((o) => o.inputs), ...res.unallocated]) {
      if (i.made) { walk(i.made, times.times(madeCount(i))); continue }
      if (i.kind !== 'component') continue
      if (i.massKg == null) { noWeight.add(i.label); continue }
      const m = new Decimal(i.massKg).times(times)
      kg = kg.plus(m)
      if (i.factor && i.kg != null) covered = covered.plus(m)
    }
  }
  for (const r of rows) walk(r.res, basis === 'year' ? new Decimal(r.units!) : new Decimal(1))
  return {
    percent: kg.gt(0) ? covered.div(kg).times(100).toDecimalPlaces(1, Decimal.ROUND_DOWN).toFixed() : null,
    coveredKg: covered.toDecimalPlaces(6).toFixed(), kg: kg.toDecimalPlaces(6).toFixed(), noWeight: [...noWeight].sort(), basis,
  }
}
