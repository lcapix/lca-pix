/**
 * A figure the product's checks hold back (its mass does not add up; under 95% of its weight is counted) shows no total
 * anywhere: not in the header, and not lower down the page as the sum of its steps, or as the one step that is all of it.
 * What each part and step comes to stays: that is what a person fills the gaps by.
 */
import type { OperationResult, ProductResult } from '@/lib/model/types'

export interface Held { cost: boolean; kg: boolean }
export const NOT_HELD: Held = { cost: false, kg: false }

/** What a verdict (lib/checks/verdict.ts) holds back. */
export const heldOf = (check: { shows?: { cost: boolean; carbon: boolean } } | null | undefined): Held =>
  (check?.shows ? { cost: !check.shows.cost, kg: !check.shows.carbon } : NOT_HELD)

/** Whether this step's figure is the held total itself: every dollar, or every kg, of the product is in it. */
export const isHeldTotal = (held: Held, r: ProductResult, o: OperationResult, k: 'cost' | 'kg'): boolean =>
  held[k] && r.operations.some((x) => x.operationId === o.operationId) && Number(o[k]) !== 0 && Number(o[k]) === Number(r[k])
