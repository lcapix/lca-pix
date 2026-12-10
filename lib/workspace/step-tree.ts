/**
 * The product's steps as the education V1 kept them (Shreya, 2026-12-10: "it only showed the drivers when it was clicked
 * on and i could edit them too"): each step is one process with what it uses attached to it, never drawn as boxes of
 * their own. The step panel, the Inventory tab and the drawing read this one list, so they cannot disagree.
 *
 * Per the patent (US 6,490,569, FIG. 6 and 7; col 7-8) and the settled model: the operation is the unit process; what
 * flows into it (parts, energy, transport) are its inputs, each a driver quantity times a factor; its time at its place
 * times the place's rate is its own cost; a made part is a subprocess whose own steps sit under the step that uses it.
 */
import { SHARE_OPERATION as SHARE } from '@/lib/workspace/canvas'
import type { InputResult, OperationResult, ProductResult } from '@/lib/model/types'

export interface StepEntry {
  /** The id the drawing selects it by: the product's item id, then each made part's step and input, then the operation. */
  key: string
  op: OperationResult
  /** The made part whose recipe holds it, or null for the product's own steps. */
  part: string | null
  depth: number
  /** What flows into it: its recipe lines and what its place gives it along its time (energy set on the plant map). */
  flows: InputResult[]
  /** Its own costs: its time at its place times the place's rates (a capacity rate from the pool, a typed hourly rate). */
  rates: InputResult[]
  /** Its time at its place per one made (the driver of its rates and of its place's energy). */
  time: InputResult | null
  /** The made parts it uses (each a subprocess with its own steps, listed before it). */
  made: InputResult[]
}

/** Every step of the product, a made part's own steps first (indented), then the step that uses the part. */
export function stepEntries(r: ProductResult, path: string = r.itemId, depth = 0, part: string | null = null): StepEntry[] {
  const out: StepEntry[] = []
  const ops = r.operations.filter((o) => o.operationId !== SHARE).sort((a, b) => a.seq - b.seq)
  for (const o of ops) {
    const key = `${path}/${o.operationId}`
    const made = o.inputs.filter((i) => i.made)
    for (const m of made) out.push(...stepEntries(m.made!, `${key}/${m.inputId}`, depth + 1, m.label))
    const time = o.inputs.find((i) => i.kind === 'time') ?? null
    // Every line but its time, its rates and its made parts is something it uses, a zero-cost one included (the drawing
    // leaves bare lines out; the panel and Inventory show them, so nothing the step holds is hidden).
    out.push({ key, op: o, part, depth, flows: o.inputs.filter((i) => !i.made && i.kind !== 'rate' && i !== time), rates: o.inputs.filter((i) => i.kind === 'rate'), time, made })
  }
  return out
}

/** Where a step is: its place by its path on the map, the site left out ("Filter line › Machining"). */
export function placeOf(o: OperationResult): string | null {
  if (!o.place) return null
  return [...o.place.path].reverse().slice(1).concat(o.place.name).join(' › ')
}

/** A factor's rule in words, for its tag. */
export const RULE_WORDS: Record<string, string> = { supplier: "supplier's own", industry: 'industry average', global: 'global average', proxy: 'stand-in material' }
