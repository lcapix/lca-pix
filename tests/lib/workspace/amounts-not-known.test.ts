/**
 * Found by rehearsing the third closed file on the corrected reader (T6-closed-file-3.md): a part kept with no amount was on the
 * product, but not among the items the Library lists, so nobody could say what one weighs or what it is made of. The table is
 * made up. By hand: glue has no amount, tape has none on one row and 2 on another, and the strip is 300 mm on one and 1 piece on another.
 */
import { describe, expect, it } from 'vitest'
import { boughtItems, consumes, productExplosion } from '@/lib/workspace/products'

const src = { label: 'made up for a test', kind: 'record' as const }
const input = (id: string, itemId: string, quantity: string | null, unit = 'piece') => ({ id, itemId, label: itemId, kind: 'component' as const, quantity, unit, source: src })
function ws(...inputs: any[]) {
  const item = (id: string, category = 'part') => [id, { id, name: id, category, prices: [], factors: [] }]
  const model: any = {
    items: Object.fromEntries([item('bolt'), item('glue'), item('tape'), item('strip'), item('unused'), ['box', { id: 'box', name: 'Box', category: 'made', recipeId: 'r', prices: [], factors: [] }]]),
    recipes: { r: { id: 'r', itemId: 'box', version: '1', validFrom: null, baseQuantity: '1', unit: 'piece', operations: [{ id: 'o', seq: 10, name: 'Assembly', inputs }], unallocated: [] } },
  }
  const w: any = { version: 1, company: { name: 'Test' }, files: [], library: {}, memory: {}, site: {}, products: [{ id: 'box', name: 'Box', itemId: 'box', versions: [{ version: 1, savedAt: '2026-12-01T00:00:00.000Z', note: '', model }], draft: [], files: [], answers: {} }] }
  return w
}

describe('a part with no amount can still be weighed and given a material', () => {
  const w = ws(input('1', 'bolt', '4'), input('2', 'glue', null), input('3', 'tape', '2'), input('4', 'tape', null))
  it('is among the items the Library lists, and one no recipe uses is not', () => {
    expect(boughtItems(w).map((i) => i.id)).toEqual(['bolt', 'glue', 'tape'])
    expect(consumes(w.products[0], 'glue')).toBe(true)
  })
  it('is on the product\'s own list of components, with no amount, and adds nothing to the pieces', () => {
    const ex = productExplosion(w.products[0])
    expect(ex.rows.map((r) => [r.name, r.quantity, r.moreNotKnown])).toEqual([['bolt', '4', false], ['tape', '2', true], ['glue', null, true]])
    expect([ex.pieces, ex.purchases]).toEqual(['6', '6'])
  })
  it('a part in two units that do not add up does not hide every other part from the Library', () => {
    const two = ws(input('1', 'bolt', '4'), input('2', 'strip', '300', 'mm'), input('3', 'strip', '1'))
    expect(boughtItems(two).map((i) => i.id)).toEqual(['bolt', 'strip'])
  })
})
