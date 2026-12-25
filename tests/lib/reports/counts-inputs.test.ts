/**
 * Found by the second closed file (T6-closed-file-2.md): "a; b; c; and 26 more" for 30 inputs, because two different parts
 * share a name and the sentence counted names. By hand here: 6 parts with no factor, two of them both called 3.3V, so
 * three names cover 4 inputs and 2 are left.
 */
import { expect, it } from 'vitest'
import type { Item, Model } from '@/lib/model/types'
import { evaluate } from '@/lib/model/engine'
import { boundaryWords } from '@/lib/workspace/reports'

const src = { label: 'board.csv', kind: 'record' as const }
const part = (id: string, name: string): Item => ({ id, name, category: 'part', prices: [], factors: [] })
const parts = [part('a', '3.3V'), part('b', '3.3V'), part('c', 'Header'), part('d', 'Socket'), part('e', 'Screw'), part('f', 'Spacer')]
const steel: Item = { id: 's', name: 'Steel', category: 'material', prices: [], factors: [{ value: '1.5', perUnit: 'kg', rule: 'industry', source: { label: 'made up for a test', kind: 'published' } }] }
const model: Model = {
  items: Object.fromEntries([...parts, steel, { id: 'board', name: 'Board', category: 'made', prices: [], factors: [], recipeId: 'r' } as Item].map((i) => [i.id, i])),
  recipes: { r: { id: 'r', itemId: 'board', version: '1', baseQuantity: '1', unallocated: [], operations: [{ id: 'o', seq: 10, name: 'Assemble', inputs: [
    ...parts.map((p) => ({ id: `i${p.id}`, itemId: p.id, label: p.name, kind: 'component' as const, quantity: '1', unit: 'piece', source: src })),
    { id: 'is', itemId: 's', label: 'Steel', kind: 'component' as const, quantity: '1', unit: 'kg', source: src },
  ] }] } },
}

it('counts the inputs, not their names: two parts with one name are two', () => {
  const said = boundaryWords('Board', model, evaluate(model, 'board', { asOf: '2026-12-25' }))
  expect(said).toContain('with no carbon counted yet (see the cut-off): materials and parts (3.3V, 2 inputs; Header; Socket; and 2 more).')
  expect(said).toContain('In the recipe, with their carbon: materials and parts (Steel).')
})
