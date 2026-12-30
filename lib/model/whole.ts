/**
 * An assembly counted by one figure for the whole of it, in place of its parts' own: a battery pack at a published study's
 * figure per kilogram, where the parts list names its housing and its bolts and leaves out what its cells are made of. The
 * assembly keeps its parts and their cost; its carbon is what one of it weighs times that figure.
 *
 * The factor says so itself, at the end of its source line, as an estimate says its range at the start of it. Without those
 * words a factor on an assembly counts nothing, as before: its parts do.
 */
import Decimal from 'decimal.js'
import { IMPACT_CODES } from './impacts'
import type { FactorRule, FactorValue, InputResult, Item, ProductResult } from './types'

const SAID = ', for the whole of it in place of its parts'
export const wholeFactor = (f: FactorValue): FactorValue => ({ ...f, source: { ...f.source, label: `${f.source.label.slice(0, 255 - SAID.length)}${SAID}` } })
export const countsWhole = (f: Pick<FactorValue, 'source'> | null | undefined): boolean => !!f?.source.label.endsWith(SAID)

/** What one of it weighs by its parts, when every one of them has a weight; null when any has none. */
export function partsWeigh(r: ProductResult): Decimal | null {
  const all = (x: ProductResult): boolean => !x.unallocated.length && x.operations.every((o) => o.inputs.every((i) => i.kind !== 'component' || (i.massKg != null && (!i.made || all(i.made)))))
  return all(r) && new Decimal(r.massKg).gt(0) ? new Decimal(r.massKg) : null
}

/** A line's reasons that are about its cost: its carbon's no longer matter once the whole is counted. */
const ofCost = (r: string) => /^(no price for |cost: |quantity not known)/.test(r)

/**
 * The assembly's own result with its carbon taken from the figure for the whole: one line carries all of it, and its weight,
 * and every part's own line keeps its cost and says its carbon is in that one. `kgEach` is what one of it weighs.
 */
export function countedWhole(sub: ProductResult, item: Item, f: FactorValue, kgEach: Decimal): ProductResult {
  const kg = kgEach.times(f.value), none = { supplier: '0', industry: '0', global: '0', proxy: '0' } as Record<FactorRule, string>
  const noImpacts = Object.fromEntries(IMPACT_CODES.map((k) => [k, '0'])) as ProductResult['impacts']
  const line = (i: InputResult): InputResult => {
    const { impacts: _i, factorQuantity: _q, math, ...rest } = i, why = i.notCounted.filter(ofCost)
    return {
      ...rest, kg: '0', massKg: i.kind === 'component' ? '0' : null, factor: null, notCounted: why, questions: why.length ? i.questions : [], inWhole: item.name,
      ...(math?.cost ? { math: { cost: math.cost } } : {}), trace: `${i.trace.split(/; (?=[^;]* kg\b)/)[0]}; its carbon is in the whole ${item.name}`, ...(i.made ? { made: bare(i.made) } : {}),
    }
  }
  const bare = (r: ProductResult): ProductResult => {
    const operations = r.operations.map((o) => ({ ...o, kg: '0', inputs: o.inputs.map(line) })), unallocated = r.unallocated.map(line)
    const all = [...operations.flatMap((o) => o.inputs), ...unallocated]
    return {
      ...r, kg: '0', kgByRule: { ...none }, impacts: { ...noImpacts }, carbonOnly: [], massKg: '0', operations, unallocated,
      notCounted: all.filter((i) => i.notCounted.length), questions: [...new Set(all.flatMap((i) => [...i.questions, ...(i.made?.questions ?? [])]))],
    }
  }
  const out = bare(sub), first = out.operations[0]
  const said = `${kgEach.toDecimalPlaces(6).toFixed()} kg x ${f.value} kg/kg = ${kg.toDecimalPlaces(4).toFixed()} kg`
  first.inputs = [{
    inputId: `whole-${item.id}`, itemId: item.id, label: `${item.name}, counted whole`, kind: 'component', operationId: first.operationId, quantity: kgEach.toFixed(), unit: 'kg', cost: '0', kg: kg.toFixed(), massKg: kgEach.toFixed(),
    price: null, factor: f, factorQuantity: kgEach.toFixed(), notCounted: [], questions: [], quantitySource: item.weightSource, math: { kg: said }, whole: true,
    trace: `${item.name}, counted whole: ${said} (${f.source.label}); its cost is its parts' own`,
  }, ...first.inputs]
  first.kg = kg.toFixed()
  return { ...out, kg: kg.toFixed(), kgByRule: { ...none, [f.rule]: kg.toFixed() }, carbonOnly: ['the figure for the whole'], massKg: kgEach.toFixed() }
}

/**
 * A part bought at one price for all of it ("Bumper, bought whole", as a parts list that prices the part and not what is in it
 * gives it: lib/intake/map.ts). The materials and parts inside have no price of their own, and none is missing: it is in that one.
 */
export const pricedWhole = (r: ProductResult): boolean =>
  [...r.operations.flatMap((o) => o.inputs), ...r.unallocated].some((i) => i.itemId === `${r.itemId}-price` && Number(i.cost ?? 0) > 0 && /, bought whole$/.test(i.label))
