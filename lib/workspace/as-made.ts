/**
 * F9 (2026-12-10 walkthrough): the arithmetic of the bottom-up "As made" drawing (components/lcapix/workspace/
 * as-made-drawing.tsx), pure so tests/journeys/as-made.ts ties it to the engine's answers.
 */
import Decimal from 'decimal.js'
import { unitFamily } from '@/lib/units'
import type { InputResult, OperationResult, ProductResult } from '@/lib/model/types'
import { SHARE_OPERATION as SHARE } from '@/lib/workspace/canvas'
import { known } from '@/lib/workspace/known'

/** A figure to draw: null when nothing under it is known, so the drawing says "not known" and never $0. */
export interface Drawn { cost: string | null; kg: string | null }

/** The elemental tasks of a step: what flows into it (its parts, energy, transport legs), where impact starts. Not the
 *  rate its time is charged at: that is a cost factor of the step and its machine, no task (her correction 2026-12-10,
 *  "all cost factors are being added separately and it's not a process or task", as V1 kept the machine and its inputs
 *  in the process step). A step's bare time is left out too: the rate line shows it. */
export function goesIn(i: InputResult): boolean {
  if (i.made || i.kind === 'rate') return false
  const bare = i.cost == null && (i.kg == null || Number(i.kg) === 0)
  return !(bare && unitFamily(i.unit) === 'time')
}

/** A step's cost factors: the rates its time at its machine is charged at (a capacity rate from the place's pool, a typed
 *  hourly rate), shown inside the step. */
export const costFactors = (o: OperationResult) => o.inputs.filter((i) => i.kind === 'rate')

export interface AsMadeFrame { line: string | null; ops: Array<OperationResult & { run: { cost: string; kg: string }; draw: { own: Drawn; run: Drawn }; chips: InputResult[]; rates: InputResult[]; made: InputResult[] }> }

/** Past this many made parts a product is drawn folded: a car has 367, and all of them open is a wall of empty frames. */
export const FOLD_PAST = 40
/** How many of a step's made parts a folded drawing shows by name, the largest first; the others are one box. */
export const FOLD_SHOWS = 12
/** Made parts in a product, those inside others too. */
export const madeIn = (r: ProductResult): number => r.operations.reduce((n, o) => n + o.inputs.reduce((k, i) => k + (i.made ? 1 + madeIn(i.made) : 0), 0), 0)
/** A step's made parts as a folded drawing shows them: the largest by the figure shown, then the rest and what they come to. */
export function foldedParts(made: InputResult[], by: 'cost' | 'kg', all = false): { shown: InputResult[]; rest: InputResult[]; restIs: Drawn } {
  const size = (i: InputResult) => Number(i[by] ?? 0), sorted = [...made].sort((a, b) => size(b) - size(a))
  const shown = all || made.length <= FOLD_SHOWS + 1 ? sorted : sorted.slice(0, FOLD_SHOWS), rest = sorted.slice(shown.length)
  const sum = (k: 'cost' | 'kg') => rest.reduce((a, i) => a.plus(i[k] ?? 0), new Decimal(0)).toFixed()
  return { shown, rest, restIs: { cost: known('cost', ...rest) ? sum('cost') : null, kg: known('kg', ...rest) ? sum('kg') : null } }
}

/** The drawing's arithmetic, pure (tests/journeys/cross-screen.test.ts ties it to the engine): the steps in order, framed by
 *  line, each with its running total from the first step up; its cost factors (rates), its chips (the elemental tasks:
 *  what flows in) and its made parts; what no step
 *  carries; and the site's share, which is beside the product and never a step. */
export function asMadeRows(r: ProductResult) {
  const ops = r.operations.filter((o) => o.operationId !== SHARE).sort((a, b) => a.seq - b.seq)
  // Lines: consecutive steps on the same line share one frame (a step at a place sits in its line, as the map has it).
  const lineOf = (o: OperationResult) => (o.place ? (o.place.path.length >= 2 ? o.place.path[0] : o.place.name) : o.group ?? null)
  const frames: AsMadeFrame[] = []
  const drawn = (x: { cost: string; kg: string }, ...of: Parameters<typeof known>[1][]): Drawn => ({ cost: known('cost', ...of) ? x.cost : null, kg: known('kg', ...of) ? x.kg : null })
  const sofar: OperationResult[] = []
  let cost = new Decimal(0)
  let kg = new Decimal(0)
  for (const o of ops) {
    cost = cost.plus(o.cost)
    kg = kg.plus(o.kg)
    sofar.push(o)
    const step = { ...o, run: { cost: cost.toFixed(), kg: kg.toFixed() }, draw: { own: drawn(o, o), run: drawn({ cost: cost.toFixed(), kg: kg.toFixed() }, ...sofar) }, chips: o.inputs.filter(goesIn), rates: costFactors(o), made: o.inputs.filter((i) => i.made) }
    const l = lineOf(o)
    const last = frames[frames.length - 1]
    if (last && last.line === l) last.ops.push(step)
    else frames.push({ line: l, ops: [step] })
  }
  const loose = r.unallocated.reduce((a, i) => ({ cost: a.cost.plus(i.cost ?? 0), kg: a.kg.plus(i.kg ?? 0) }), { cost: new Decimal(0), kg: new Decimal(0) })
  return {
    frames,
    steps: { cost: cost.toFixed(), kg: kg.toFixed() },
    loose: r.unallocated.length ? { cost: loose.cost.toFixed(), kg: loose.kg.toFixed() } : null,
    draw: {
      whole: drawn(r, r),
      steps: drawn({ cost: cost.toFixed(), kg: kg.toFixed() }, ...ops),
      loose: r.unallocated.length ? drawn({ cost: loose.cost.toFixed(), kg: loose.kg.toFixed() }, ...r.unallocated) : null,
    },
    share: r.operations.find((o) => o.operationId === SHARE) ?? null,
  }
}

