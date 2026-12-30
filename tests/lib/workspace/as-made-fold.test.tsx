/** The as-made picture of a product with very many made parts: the largest closed boxes first, the rest one box, nothing lost. */
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ProductInventory } from '@/components/lcapix/workspace/product-inventory'
import { AsMadeDrawing } from '@/components/lcapix/workspace/as-made-drawing'
import { FOLD_PAST, foldedParts, madeIn } from '@/lib/workspace/as-made'
import { evaluate } from '@/lib/model/engine'
import type { Item, Model } from '@/lib/model/types'

const src = { label: 'list.csv row 1', kind: 'record' as const }
/** A product of n made parts, part k costing k dollars; made part 1 has one more made part in it. */
function product(n: number): Model {
  const items: Record<string, Item> = { p: { id: 'p', name: 'Car', category: 'made', recipeId: 'rp', prices: [], factors: [] } as unknown as Item }, recipes: Record<string, unknown> = {}
  const line = (id: string, itemId: string, label: string) => ({ id, itemId, label, kind: 'component', quantity: '1', unit: 'piece', source: src })
  const made = (id: string, name: string, inputs: unknown[]) => {
    items[id] = { id, name, category: 'made', recipeId: `r${id}`, prices: [], factors: [] } as unknown as Item
    recipes[`r${id}`] = { id: `r${id}`, itemId: id, version: '1', baseQuantity: '1', unit: 'piece', unallocated: [], operations: [{ id: `o${id}`, seq: 10, name: `Make ${name}`, inputs }] }
  }
  for (let k = 1; k <= n; k++) {
    items[`b${k}`] = { id: `b${k}`, name: `Bought ${k}`, category: 'part', prices: [{ value: String(k), perUnit: 'piece', source: src }], factors: [] } as unknown as Item
    made(`m${k}`, `Part ${k}`, [line(`l${k}`, `b${k}`, `Bought ${k}`), ...(k === 1 ? [line('lx', 'mx', 'Inner')] : [])])
  }
  items.bx = { id: 'bx', name: 'Bought x', category: 'part', prices: [], factors: [] } as unknown as Item
  made('mx', 'Inner', [line('lbx', 'bx', 'Bought x')])
  recipes.rp = { id: 'rp', itemId: 'p', version: '1', baseQuantity: '1', unit: 'piece', unallocated: [], operations: [{ id: 'op', seq: 10, name: 'Assemble', inputs: Array.from({ length: n }, (_, k) => line(`i${k + 1}`, `m${k + 1}`, `Part ${k + 1}`)) }] }
  return { items, recipes } as unknown as Model
}
const drawn = (n: number, selected: string | null = null) => { const r = evaluate(product(n), 'p', { asOf: '2026-12-30' }); return { r, html: renderToStaticMarkup(<AsMadeDrawing name="Car" result={r} selected={selected} onSelect={() => {}} />) } }
const count = (html: string, id: string) => html.split(`data-testid="${id}"`).length - 1

describe('the as-made picture, folded', () => {
  it('a product of few made parts is drawn as before, every step in it', () => {
    const { r, html } = drawn(5)
    expect([madeIn(r), count(html, 'as-made-step'), count(html, 'as-made-shut'), count(html, 'as-made-rest')]).toEqual([6, 7, 0, 0])
  })
  it('one of many shows the 12 that cost most, closed, and the others together with what they come to', () => {
    const { r, html } = drawn(60)
    expect([madeIn(r) > FOLD_PAST, count(html, 'as-made-step'), count(html, 'as-made-shut'), count(html, 'as-made-rest')]).toEqual([true, 1, 12, 1])
    expect([/Part 60</.test(html), /Part 49</.test(html), /Part 48</.test(html)]).toEqual([true, true, false])
    expect(html).toContain('48 smaller made parts')
    // 1 + ... + 48 = 1176; no part has a carbon figure, so what they emit is not known, never 0.
    const { shown, rest, restIs } = foldedParts(r.operations[0].inputs, 'cost')
    expect([shown.length + rest.length, restIs]).toEqual([60, { cost: '1176', kg: null }])
  })
  it('a step chosen inside a closed part opens the parts it is in', () => {
    const { html } = drawn(60, 'p/op/i60/om60')
    expect([count(html, 'as-made-step'), count(html, 'as-made-shut'), html.includes('am-card--on')]).toEqual([2, 11, true])
  })
})

describe('a total the checks hold back', () => {
  const list = product(5); for (let k = 1; k <= 5; k++) list.items[`b${k}`].factors = [{ value: '10', perUnit: 'piece', rule: 'industry', source: src }] as never
  const r = evaluate(list, 'p', { asOf: '2026-12-30' }), held = { cost: false, kg: true }
  const picture = (h?: typeof held) => renderToStaticMarkup(<AsMadeDrawing name="Car" result={r} selected={null} onSelect={() => {}} held={h} />)
  const inventory = (h?: typeof held) => renderToStaticMarkup(<ProductInventory result={r} lines={new Map()} per="Car" busy={false} edit={() => {}} onOpenStep={() => {}} held={h} />)
  it('is drawn nowhere: not on the product, and not as the one step that is all of it; each part keeps its own figure', () => {
    expect(Number(r.kg)).toBe(50)
    expect([picture().includes('50 kg'), inventory().includes('50 kg CO2e')]).toEqual([true, true])
    expect([picture(held).includes('50 kg'), inventory(held).includes('50 kg CO2e')]).toEqual([false, false])
    expect([picture(held).includes('$15.00 · carbon not ready'), inventory(held).includes('$15.00 · carbon not ready'), inventory(held).includes('10 kg CO2e')]).toEqual([true, true, true])
  })
})
