/**
 * Material suggestions in the Library (doc 14, R1): for each bought item with no factor in force, the USLCI dataset its
 * spec sheet's stated material or its own name points to (lib/factors/materials.ts), with why; never from price (D2).
 * A suggestion is held until a person uses it (the dataset becomes the item's factor in every product using it) or says
 * "not this". An item the rules give no dataset says what is needed instead: which plastic, a supplier's EPD for a
 * material USLCI has no data for, or (fault 22) no material stated at all, so a dataset is chosen from the catalogue.
 */
import { isMatch, suggestFor, type MaterialMatch } from '@/lib/factors/materials'
import { PICKED } from '@/lib/factors/uslci-picked'
import type { SuggestionRecord, SuggestionStatus } from '@/lib/factors/catalogue'
import { inForce } from '@/lib/model/engine'
import type { Item } from '@/lib/model/types'
import { consumes, latestModel, today } from './products'
import type { Workspace } from './types'

/** What a material suggestion is for: things bought by mass or count. Energy has the site's grid and fuel factors. */
const SUGGESTED = new Set(['material', 'part', 'packaging', 'consumable'])

export const NO_MATERIAL = 'no material is stated on its record and its name names none: choose its dataset from the catalogue, or state a factor with its source'

export interface SuggestionRow {
  itemId: string
  name: string
  products: string[]
  /** What was read: its spec sheet's stated material, or its own name; null when neither names a material. */
  on: 'name' | 'spec_sheet' | null
  text: string | null
  dataset: { id: string; name: string; unit: string; location: string; year: number | null; carbon: string; note: string | null } | null
  why: string | null
  standIn: boolean
  /** No dataset: what is needed instead, in plain words. */
  answer: string | null
  status: SuggestionStatus
}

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

/** The suggestion for one item, as a record to keep (null: no dataset to suggest). */
export function recordOf(ws: Workspace, item: Item): (SuggestionRecord & { match: MaterialMatch }) | null {
  const s = suggestFor(item)
  if (!s || !isMatch(s)) return null
  return { keys: keysOf(ws, item.id), datasetId: PICKED[s.pick].id, on: s.on, text: s.text, why: s.why, standIn: !!s.standIn, match: s }
}

/** Every suggestion, with its state as kept (states by stock key and dataset; none kept: held). */
export function suggestionRows(ws: Workspace, states: Map<string, Map<string, SuggestionStatus>> = new Map(), asOf = today()): SuggestionRow[] {
  const rank: Record<SuggestionStatus, number> = { held: 0, used: 1, declined: 2 }
  return suggestionItems(ws, asOf).map(({ item, products }) => {
    const base = { itemId: item.id, name: item.name, products }
    const s = suggestFor(item)
    if (!s) return { ...base, on: null, text: null, dataset: null, why: null, standIn: false, answer: NO_MATERIAL, status: 'held' as const }
    if (!isMatch(s)) return { ...base, on: s.on, text: s.text, dataset: null, why: null, standIn: false, answer: s.answer, status: 'held' as const }
    const d = PICKED[s.pick]
    let status: SuggestionStatus = 'held'
    for (const k of keysOf(ws, item.id)) {
      const st = states.get(k)?.get(d.id)
      if (st && rank[st] > rank[status]) status = st
    }
    return {
      ...base, on: s.on, text: s.text, why: s.why, standIn: !!s.standIn, answer: null, status,
      dataset: { id: d.id, name: d.name, unit: d.unit, location: d.location, year: d.year, carbon: d.carbon, note: d.note },
    }
  })
}
