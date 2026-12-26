/** A figure nothing is known of is "not known" on every drawing and table, never $0 or 0 kg; a part-known one keeps its figure. */
import { describe, expect, it } from 'vitest'
import { asMadeRows } from '@/lib/workspace/as-made'
import { hotspots } from '@/lib/workspace/insight'
import { known, moreRows, withoutAFigure } from '@/lib/workspace/known'
import type { InputResult, OperationResult, ProductResult } from '@/lib/model/types'

const line = (label: string, cost: string | null, kg: string | null, over: Partial<InputResult> = {}): InputResult => ({
  inputId: label, itemId: label, label, kind: 'component', operationId: 's', quantity: '1', unit: 'piece', cost, kg, massKg: null, price: null, factor: null,
  notCounted: [...(cost == null ? [`no price for ${label}`] : []), ...(kg == null ? [`no factor for ${label}`] : [])], questions: [], trace: '', ...over,
})
const sum = (xs: InputResult[], k: 'cost' | 'kg') => String(xs.reduce((a, i) => a + Number(i[k] ?? 0), 0))
const step = (id: string, seq: number, inputs: InputResult[]): OperationResult => ({ operationId: id, seq, name: id, cost: sum(inputs, 'cost'), kg: sum(inputs, 'kg'), inputs })
const product = (...ops: OperationResult[]) => {
  const all = ops.flatMap((o) => o.inputs)
  return { itemId: 'p', recipeId: 'r', asOf: '2026-12-25', cost: sum(all, 'cost'), kg: sum(all, 'kg'), operations: ops, unallocated: [] } as unknown as ProductResult
}

describe('a product whose parts have no price and no carbon figure', () => {
  const p = product(step('fit', 10, [line('cable', null, null), line('plug', null, null)]))
  it('is not known, in the drawing and in what drives it', () => {
    expect([known('cost', p), known('kg', p)]).toEqual([false, false])
    const d = asMadeRows(p)
    expect(d.draw).toEqual({ whole: { cost: null, kg: null }, steps: { cost: null, kg: null }, loose: null })
    expect(d.frames[0].ops[0].draw).toEqual({ own: { cost: null, kg: null }, run: { cost: null, kg: null } })
    expect(hotspots(p).byItems.map((x) => [x.name, x.costKnown, x.kgKnown])).toEqual([['cable', false, false], ['plug', false, false]])
  })
  it('stays not known inside the product that uses it', () => {
    const whole = product(step('pack', 20, [line('lead', '0', '0', { made: p, notCounted: [] })]))
    expect([known('cost', whole), known('kg', whole)]).toEqual([false, false])
  })
})

describe('one with some of them', () => {
  const p = product(step('fit', 10, [line('cable', null, null)]), step('pack', 20, [line('box', '0.40', null), line('packing', null, null, { kind: 'time', unit: 'min', notCounted: [] })]))
  it('shows a figure from the first step that has one', () => {
    const [a, b] = asMadeRows(p).frames.flatMap((f) => f.ops)
    expect([a.draw.run.cost, a.draw.own.cost, b.draw.run.cost, b.draw.own.cost]).toEqual([null, null, '0.4', '0.4'])
    expect([known('cost', p), known('kg', p)]).toEqual([true, false])
  })
  it('a price of nothing is a known price, and a step that uses nothing costs nothing', () => {
    expect(known('cost', step('x', 1, [line('sample', '0', null)]))).toBe(true)
    expect([known('cost', step('look', 1, [])), known('kg', step('look', 1, []))]).toEqual([true, true])
  })
  // Odoo's demo Table read "$223.68 · 0 kg" with none of its parts counted: its hours of labour stood at 0 kg.
  it('labour at 0 kg beside parts with no factor leaves the carbon not known; a part whose factor is nothing is known', () => {
    const labour = line('assembly', '33.56', '0', { kind: 'driver', unit: 'hour' })
    expect([known('kg', product(step('fit', 10, [labour, line('bolt', '2', null)]))), known('cost', product(step('fit', 10, [labour, line('bolt', '2', null)])))]).toEqual([false, true])
    expect(known('kg', step('fit', 10, [labour]))).toBe(true)
    expect(known('kg', step('fit', 10, [line('gift', '0', '0', { factor: { value: '0' } as any }), line('bolt', '2', null)]))).toBe(true)
  })
  it('a step of labour alone has no carbon to miss', () => {
    expect(known('kg', step('pack', 1, [line('packing', '2', null, { kind: 'rate', notCounted: ['time not known yet'] })]))).toBe(true)
  })
})

// The seventh closed file (T6-closed-file-7.md): under 15 rows stood "30 more, each smaller", and none of the 30 had a figure.
describe('what stands below the rows shown', () => {
  const rows = (...kg: Array<string | null>) => hotspots(product(step('fit', 10, kg.map((k, n) => line(`part ${n + 1}`, '1', k))))).byItems
  it('a part with no carbon figure is not called smaller', () => {
    expect(moreRows(rows('3', '2', null, null).slice(2))).toBe('2 more, with no carbon figure.')
    expect(moreRows(rows('3', '2', '1', null, null).slice(2))).toBe('3 more: 1 with no more carbon than these, and 2 with no carbon figure.')
  })
  it('those with a figure have no more carbon than the rows above', () => {
    expect(moreRows(rows('1', '3', '2', '2').slice(2))).toBe('2 more, none with more carbon than these.')
  })
  it('inputs that lack one figure or the other are said as that', () => {
    expect([withoutAFigure(1), withoutAFigure(44)]).toEqual(['1 input is missing a cost or a carbon figure', '44 inputs are missing a cost or a carbon figure'])
  })
})
