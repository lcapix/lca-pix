/**
 * R9e: a step that makes more than one thing. Everything made up to and with the step is shared between what it makes, by
 * one figure a person picks: mass, energy or value. The shares shown add up to exactly 100%.
 */
import Decimal from 'decimal.js'
import type { CoProducts, StepOutput } from './types'

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP })
type Dec = Decimal

export const BASIS_FIELD = { mass: 'massKg', energy: 'energyMj', value: 'valueUsd' } as const
export const BASIS_UNIT = { mass: 'kg', energy: 'MJ', value: '$' } as const

/** Each output's figure on the chosen basis; null where it is not given. */
export const basisOf = (c: CoProducts, o: StepOutput): string | null => o[BASIS_FIELD[c.basis]] ?? null

/** Why the split cannot be worked out, in words; null when it can. */
export function splitProblem(c: CoProducts): string | null {
  if (c.outputs.length < 2) return 'name at least one more thing this step makes'
  if (!c.reason.trim()) return `say why ${c.basis} is the fair way to split it`
  let sum = new D(0)
  for (const o of c.outputs) {
    if (!o.label.trim()) return 'give each thing it makes a name'
    const v = basisOf(c, o)
    if (v == null || !/^\d+(\.\d+)?$/.test(v)) return `give the ${c.basis} of ${o.label}, in ${c.basis === 'value' ? 'dollars' : BASIS_UNIT[c.basis]}`
    sum = sum.plus(v)
  }
  if (new D(basisOf(c, c.outputs[0])!).lte(0)) return `the ${c.basis} of ${c.outputs[0].label} is zero: it would carry nothing. Pick another way to split`
  return sum.lte(0) ? 'the figures add up to zero' : null
}

/** Each output's exact part of one (a fraction). */
export function fractions(c: CoProducts): Dec[] {
  const w = c.outputs.map((o) => new D(basisOf(c, o)!))
  const sum = w.reduce((a, x) => a.plus(x), new D(0))
  return w.map((x) => x.div(sum))
}

/** The shares as shown, in percent: rounded so that they add up to exactly 100 (largest remainder). */
export function sharesShown(c: CoProducts, places = 4): string[] {
  const unit = new D(10).pow(-places)
  const exact = fractions(c).map((f) => f.times(100))
  const parts = exact.map((x) => x.toDecimalPlaces(places, Decimal.ROUND_DOWN))
  let left = new D(100).minus(parts.reduce((a, x) => a.plus(x), new D(0))).div(unit).round().toNumber()
  const order = exact.map((x, i) => ({ i, rest: x.minus(parts[i]) })).sort((a, b) => b.rest.cmp(a.rest) || a.i - b.i)
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) parts[order[k].i] = parts[order[k].i].plus(unit)
  return parts.map((x) => x.toFixed(places))
}

/** The part of the kilograms made up to the step that stays in the product; null when a mass is not given. */
export function massKept(c: CoProducts): string | null {
  if (c.outputs.some((o) => o.massKg == null)) return null
  const sum = c.outputs.reduce((a, o) => a.plus(o.massKg!), new D(0))
  return sum.lte(0) ? null : new D(c.outputs[0].massKg!).div(sum).toFixed(20)
}
