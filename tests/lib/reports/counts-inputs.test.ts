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

it('counts one part on two lines twice, and one electricity on two steps once', () => {
  const kwh: Item = { id: 'e', name: 'Electricity', category: 'energy', prices: [], factors: [{ value: '0.4', perUnit: 'kWh', rule: 'industry', source: { label: 'made up for a test', kind: 'published' } }] }
  const screws = ['Bolt', 'Plate', 'Rail', 'Clip'].map((name): Item => ({ ...steel, id: name, name }))
  const use = (id: string, item: Item, unit = 'kg') => ({ id, itemId: item.id, label: item.name, kind: 'component' as const, quantity: '1', unit, source: src })
  const two: Model = {
    items: Object.fromEntries([...screws, kwh, { id: 'board', name: 'Board', category: 'made', prices: [], factors: [], recipeId: 'r' } as Item].map((i) => [i.id, i])),
    recipes: { r: { id: 'r', itemId: 'board', version: '1', baseQuantity: '1', unallocated: [], operations: [
      { id: 'o', seq: 10, name: 'Assemble', inputs: [...screws.map((s) => use(`i${s.id}`, s)), use('again', screws[3]), use('e1', kwh, 'kWh')] },
      { id: 'o2', seq: 20, name: 'Test', inputs: [use('e2', kwh, 'kWh')] },
    ] } },
  }
  // Five lines carry carbon: Bolt, Plate, Rail and the clip twice. Three are named, so two are left.
  expect(boundaryWords('Board', two, evaluate(two, 'board', { asOf: '2026-12-25' }))).toContain('materials and parts (Bolt; Plate; Rail; and 2 more), energy (Electricity).')
})

it("calls a bought part as the product's own list does, and a material by its Library name", () => {
  // The open list that showed it: "249 Ohm resistor" in every table, and "RES SMD 249 OHM 1% 1/4W 0805" in this one sentence.
  const factor = steel.factors
  const long: Item = { id: 'r1', name: 'RES SMD 249 OHM 1% 1/4W 0805', category: 'part', prices: [], factors: factor.map((f) => ({ ...f, perUnit: 'piece' })) }
  const one: Model = {
    items: { r1: long, s: steel, board: { id: 'board', name: 'Board', category: 'made', prices: [], factors: [], recipeId: 'r' } as Item },
    recipes: { r: { id: 'r', itemId: 'board', version: '1', baseQuantity: '1', unallocated: [], operations: [{ id: 'o', seq: 10, name: 'Assemble', inputs: [
      { id: 'i1', itemId: 'r1', label: '249 Ohm resistor', kind: 'component' as const, quantity: '2', unit: 'piece', source: src },
      { id: 'i2', itemId: 's', label: 'Sheet for the lid', kind: 'component' as const, quantity: '1', unit: 'kg', source: src },
    ] }] } },
  }
  expect(boundaryWords('Board', one, evaluate(one, 'board', { asOf: '2026-12-25' }))).toContain('In the recipe, with their carbon: materials and parts (249 Ohm resistor; Steel).')
})
