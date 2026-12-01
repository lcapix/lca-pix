/**
 * The product editor's words and units (stage 1): a time typed for one product is stored for the recipe's base
 * quantity (LANG-6), the draft says what changed in words, never ids, and a moved input's "which operation?" question
 * is answered, even when it stays where it was (LANG-2).
 */
import { describe, expect, it } from 'vitest'
import { applyChanges, evaluate } from '@/lib/model/engine'
import type { Model } from '@/lib/model/types'
import { editor } from '@/lib/workspace/products'
import type { Product } from '@/lib/workspace/types'

const src = { label: 'SAP routing of FG, operation 0010 at Assembly: machine time 60 MIN per 100 PC', kind: 'record' as const }
// Bike R10's shape: a routing per 100 pieces, 60 minutes of machine time for the 100; a bolt the record places nowhere.
const model = (): Model => ({
  items: {
    FG: { id: 'FG', name: 'Bike', category: 'made', recipeId: 'r', prices: [], factors: [] },
    wc: { id: 'wc', name: 'Assembly time', category: 'labour', prices: [{ value: '30', perUnit: 'h', source: src }], factors: [] },
    bolt: { id: 'bolt', name: 'Bolt', category: 'part', perPurchase: '1', prices: [{ value: '0.5', perUnit: 'piece', source: src }], factors: [] },
  },
  recipes: {
    r: { id: 'r', itemId: 'FG', version: 'BOM 1/1', baseQuantity: '100', unallocated: [], operations: [
      { id: 'op10', seq: 10, name: 'Assembly', inputs: [
        { id: 'mach', itemId: 'wc', label: 'Assembly machine time', kind: 'driver', quantity: '60', unit: 'min', source: src },
        { id: 'b', itemId: 'bolt', label: 'Bolt', kind: 'component', quantity: '400', unit: 'piece', source: src, placed: 'first-operation' },
      ] },
      { id: 'op20', seq: 20, name: 'Paint', inputs: [] },
    ] },
  },
})
const product = (): Product => ({ id: 'bike', name: 'Bike', itemId: 'FG', versions: [{ version: 1, savedAt: '2026-12-01T00:00:00Z', note: '', model: model() }], draft: [], positions: {}, files: [], answers: {} })

describe('the product editor (stage 1)', () => {
  it('a time typed per one product is stored per the base quantity, and the result reads it back per one (LANG-6)', () => {
    const p = product()
    // The editor shows 0.6 min a bike (60 / 100); the person types 0.9: 90 minutes for the 100 are stored.
    expect(evaluate(model(), 'FG', { asOf: '2026-12-01' }).operations[0].inputs[0].quantity).toBe('0.6')
    editor.setQuantity(p, 'mach', '0.9', true)
    expect(p.draft.map((c: any) => [c.quantity, c.note])).toEqual([['90', 'Assembly machine time: 0.9 min per Bike']])
    expect(evaluate(applyChanges(model(), p.draft), 'FG', { asOf: '2026-12-01' }).operations[0].inputs[0].quantity).toBe('0.9')
    // Without perOne the figure is the stored one, as before.
    editor.setQuantity(p, 'mach', '45')
    expect((p.draft.at(-1) as any).quantity).toBe('45')
  })

  it("moving an input answers its question, kept where it was or moved, in words (LANG-2; forced red: the move kept 'first-operation')", () => {
    expect(evaluate(model(), 'FG', { asOf: '2026-12-01' }).questions).toEqual(['allocate:b'])
    const stay = product()
    editor.moveInput(stay, 'b', 'op10')
    expect([evaluate(applyChanges(model(), stay.draft), 'FG', { asOf: '2026-12-01' }).questions, stay.draft[0].note]).toEqual([[], 'Bolt stays at 10 Assembly'])
    const moved = product()
    editor.moveInput(moved, 'b', 'op20')
    expect([evaluate(applyChanges(model(), moved.draft), 'FG', { asOf: '2026-12-01' }).questions, moved.draft[0].note]).toEqual([[], 'Bolt moved to 20 Paint'])
  })
})
