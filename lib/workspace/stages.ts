/**
 * V2 sprint, R11: the stage of a product's life each input belongs to, for the ISO 14067 report and the EPD draft. What
 * the product is made of is A1; a transport leg is A2; the energy, consumables and packaging used to make it, and its
 * share of the site's bills, are A3. Made parts are opened, so a made part's own energy is A3 too.
 */
import { unitFamily } from '@/lib/units'
import { itemOf } from '@/lib/model/engine'
import type { Model } from '@/lib/model/types'

export type Stage = 'A1' | 'A2' | 'A3'
export const STAGES: Array<{ id: Stage; words: string; holds: string }> = [
  { id: 'A1', words: 'Materials and parts', holds: 'getting the raw materials and making the parts that go into it' },
  { id: 'A2', words: 'Bringing them in', holds: 'transport of the materials and parts to the plant' },
  { id: 'A3', words: 'Making it', holds: 'energy, consumables and packaging at the plant' },
]
export function stageOf(model: Model, i: { itemId: string; unit: string }): Stage {
  if (i.itemId === 'site-energy') return 'A3'
  if (unitFamily(i.unit) === 'transport') return 'A2'
  return ['energy', 'consumable', 'packaging'].includes(itemOf(model, i.itemId)?.category ?? '') ? 'A3' : 'A1'
}
