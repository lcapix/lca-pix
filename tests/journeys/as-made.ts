/**
 * F9's check (2026-12-10): the bottom-up "As made" drawing adds up. On a product's saved answer from the engine, each
 * step's chips (what goes in) and its made parts give the step's own figure; the last running total is all the steps;
 * the steps, what no step carries and the site's share give the product's figure. A made part's own drawing is checked
 * the same way, per one of it.
 */
import Decimal from 'decimal.js'
import { expect } from 'vitest'
import { asMadeRows } from '@/lib/workspace/as-made'

const near = (a: Decimal.Value, b: Decimal.Value, what: string) =>
  expect(new Decimal(a).minus(b).abs().toNumber(), `${what}: ${new Decimal(a).toFixed()} vs ${new Decimal(b).toFixed()}`).toBeLessThanOrEqual(1e-6)
const sum = (xs: any[], k: 'cost' | 'kg') => xs.reduce((a: Decimal, i: any) => a.plus(i[k] ?? 0), new Decimal(0))

/** Returns how many step cards were checked (made parts' steps included). */
export function drawingAddsUp(r: any, label: string): number {
  const d = asMadeRows(r)
  const steps = d.frames.flatMap((f) => f.ops)
  let cards = 0
  for (const o of steps) {
    near(sum([...o.chips, ...o.rates, ...o.made], 'cost'), o.cost, `${label}, ${o.name}: its elemental tasks, cost factors and made parts, cost`)
    near(sum([...o.chips, ...o.rates, ...o.made], 'kg'), o.kg, `${label}, ${o.name}: its elemental tasks, cost factors and made parts, kg`)
    // A rate is a cost factor inside the step, never an elemental task.
    expect(o.chips.some((i: any) => i.kind === 'rate'), `${label}, ${o.name}`).toBe(false)
    for (const m of o.made) cards += drawingAddsUp(m.made, `${label} > ${m.label}`)
    cards++
  }
  if (steps.length) expect(steps[steps.length - 1].run, `${label}: the top step's running total`).toEqual(d.steps)
  near(new Decimal(d.steps.cost).plus(d.loose?.cost ?? 0).plus(d.share?.cost ?? 0), r.cost, `${label}: steps + not at a step + the share, cost`)
  near(new Decimal(d.steps.kg).plus(d.loose?.kg ?? 0).plus(d.share?.kg ?? 0), r.kg, `${label}: steps + not at a step + the share, kg`)
  // The share is beside the product, never a step card.
  expect(steps.some((o) => o.operationId === 'site-share'), label).toBe(false)
  return cards
}
