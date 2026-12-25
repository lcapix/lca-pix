/**
 * Every bought input that counts in a product's result, made parts opened by their quantity (a step's time is the basis,
 * not an input). `scale` is how much of the line one of the product carries: how many of the made part it uses, and, where
 * a step also makes something else (R9e), only the product's own part of everything up to that step, as in its total.
 * The by-product's own lines ("Carried by ...") are that sharing, not inputs, so they are not listed.
 */
import Decimal from 'decimal.js'
import type { InputResult, ProductResult } from '@/lib/model/types'

/** through: the made parts' own lines it was reached by, outermost first; its amount rests on each of theirs. */
export interface Leaf { i: InputResult; scale: Decimal; path: string[]; through: InputResult[] }

/**
 * A product's answer for a report that goes outside: the share of the site's bills is called that. Its own label carries
 * the company's spending, which is nobody else's to read.
 */
export function withoutMoney(res: ProductResult): ProductResult {
  const plain = (i: ProductResult['unallocated'][number]) => ({ ...i, ...(i.itemId === 'site-energy' ? { label: "the share of the site's bills" } : {}), ...(i.made ? { made: withoutMoney(i.made) } : {}) })
  return { ...res, operations: res.operations.map((o) => ({ ...o, inputs: o.inputs.map(plain) })), unallocated: res.unallocated.map(plain) }
}

export function leaves(res: ProductResult, scale = new Decimal(1), path: string[] = [], through: InputResult[] = []): Leaf[] {
  const out: Leaf[] = []
  for (const o of res.operations) {
    for (const i of o.inputs) {
      if (i.kind === 'time' || i.coProduct) continue
      if (i.made && i.madeQuantity != null) out.push(...leaves(i.made, scale.times(i.madeQuantity), [...path, i.label], [...through, i]))
      else out.push({ i, scale, path, through })
    }
    if (o.coProducts) for (const l of out) l.scale = l.scale.times(o.coProducts.kept)
  }
  return out
}
/** Why a line's carbon is not counted: only its carbon's reasons. That it has no price is about the cost. */
export const carbonWhy = (i: Pick<InputResult, 'notCounted'>): string => i.notCounted.filter((r) => !/^(no price for |cost: )/.test(r)).join('; ')
/** The inputs whose carbon is in the figure (not zero by nature, as a rate or labour line is). */
export const carrying = (res: ProductResult) => leaves(res).filter(({ i }) => i.kg != null && !new Decimal(i.kg).isZero())
/** R4: a line's name with the made parts it sits in ("Bench power (in Table Top)"), so two lines of one name read apart. */
export const named = (label: string, path: string[]) => (path.length ? `${label} (in ${path.join(' > ')})` : label)
