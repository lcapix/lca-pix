/**
 * Whether a total stands on anything. A product, a step or a part whose every line lacks a price has no cost yet: the
 * screens say "not known", never $0 (a parts list with no price makes such a product). The same for carbon. A step
 * with some lines counted keeps its figure, and the page names what is left out.
 */
import type { InputResult, OperationResult, ProductResult } from '@/lib/model/types'

type Of = InputResult | OperationResult | ProductResult
type Figure = 'cost' | 'kg'

/** The lines a figure is made of, made parts opened up. A rate or a bare time carries no carbon of its own. */
function lines(x: Of, k: Figure): InputResult[] {
  const all = 'operations' in x ? [...x.operations.flatMap((o) => o.inputs), ...x.unallocated] : 'inputs' in x ? x.inputs : [x]
  return all.flatMap((i) => (i.made ? lines(i.made, k) : k === 'kg' && (i.kind === 'time' || i.kind === 'rate') ? [] : [i]))
}

/** A line that says something of the figure. Labour and fees carry no carbon by definition: their 0 kg counts nothing. */
const says = (i: InputResult, k: Figure): boolean => i[k] != null && (k === 'cost' || Number(i.kg) !== 0 || i.factor != null)

/** False when something should be in the figure and nothing of it is known. */
export function known(k: Figure, ...of: Of[]): boolean {
  const all = of.flatMap((x) => lines(x, k))
  return !all.some((i) => i[k] == null && i.notCounted.length) || all.some((i) => says(i, k)) || of.some((x) => Number(x[k] ?? 0) !== 0)
}
