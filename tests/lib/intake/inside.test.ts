/**
 * Parts inside other parts, by the list's levels. The tables are made here, with every count and cost worked out by hand
 * beside them; the real lists they stand for are measured in docs/testing/v2-sprint/T3-parts-lists.md.
 */
import { describe, expect, it } from 'vitest'
import { answer, intake, type IntakeContext, type IntakeResult } from '@/lib/intake'
import { partsListModel } from '@/lib/intake/map'
import { evaluate } from '@/lib/model/engine'
import type { ProductResult } from '@/lib/model/types'

const table = (...rows: string[]) => Buffer.from(rows.join('\n'))
/** Read with the proposed columns confirmed, and the question about the amounts answered where an answer is given. */
async function read(buf: Buffer, said?: string): Promise<IntakeResult> {
  const mem = new Map<string, string>()
  const ctx: IntakeContext = { company: 'c', kept: new Set(), memory: { get: (c, l, q) => mem.get(`${c}|${l}|${q}`), set: (c, l, q, a) => void mem.set(`${c}|${l}|${q}`, a) } }
  const first = await intake(buf, 'a.csv', ctx)
  answer(ctx, first, { confirm_columns: first.asked.find((q) => q.code === 'confirm_columns')!.proposed })
  const r = await intake(buf, 'a.csv', { ...ctx, kept: new Set() })
  if (!said) return r
  answer(ctx, r, { inside_amounts: said })
  return intake(buf, 'a.csv', { ...ctx, kept: new Set() })
}
const product = (r: IntakeResult) => evaluate(partsListModel(r, { pack: 'pieces' }, { id: 'p', name: 'P' }), 'p', { asOf: '2026-12-28' })
/** What one product takes of each part, down through its assemblies. */
const counts = (r: IntakeResult) => {
  const out: Record<string, number> = {}
  const walk = (p: ProductResult, n: number) => { for (const i of p.operations.flatMap((o) => o.inputs)) { const q = n * Number(i.quantity); if (i.made) walk(i.made, q); else out[i.label] = (out[i.label] ?? 0) + q } }
  walk(product(r), 1)
  return out
}
const flags = (r: IntakeResult) => Object.fromEntries(r.read.flags.map((f) => [f.code, f.text]))
const asks = (r: IntakeResult) => r.asked.find((q) => q.code === 'inside_amounts')

/** A cart: 4 wheel sets, each with a tyre and 2 bearings; one frame, with a handle that is itself a tube and 2 grips. */
const H = 'Level,Part Number,Description,Qty,Unit Price'
const CART = [H, '0,C-1,Cart,1,', '1,W-1,Wheel set,4,', '2,W-2,Tyre,1,3.00', '2,W-3,Bearing,2,0.50', '1,F-1,Frame,1,', '2,F-2,Handle,1,', '3,F-3,Tube,1,5.00', '3,F-4,Grip,2,0.25', '2,F-5,Deck,1,9.00']

describe('parts inside other parts, by level', () => {
  it('an assembly inside an assembly is built that way, and each part is counted once', async () => {
    const r = await read(table(...CART), 'for one of it')
    expect(counts(r)).toEqual({ Tyre: 4, Bearing: 8, Tube: 1, Grip: 2, Deck: 1 })
    // 4 x 3.00 + 8 x 0.50 + 5.00 + 2 x 0.25 + 9.00 = 30.50
    expect([r.read.totals, Number(product(r).cost)]).toEqual([{ units: 16, amount: 30.5 }, 30.5])
    const top = product(r).operations[0].inputs
    expect(top.map((i) => [i.label, i.quantity])).toEqual([['Wheel set', '4'], ['Frame', '1']])
    expect(top[1].made!.operations[0].inputs.map((i) => i.label)).toEqual(['Deck', 'Handle'])
    expect(flags(r).made_of).toMatch(/on row 3 \(Wheel set\), row 6 \(Frame\), row 7 \(Handle\)$/)
  })
  it('levels printed as SAP prints them (.1, ..2) say the same', async () => {
    const r = await read(table('Level,Part Number,Description,Qty', '.1,W-1,Wheel set,4', '..2,W-2,Tyre,1', '..2,W-3,Bearing,2', '.1,F-5,Deck,1'), 'for one of it')
    expect(counts(r)).toEqual({ Deck: 1, Tyre: 4, Bearing: 8 })
  })
  it('nothing is asked when the product takes one of every assembly: both readings are the same', async () => {
    const r = await read(table('Level,Part Number,Description,Qty', '1,F-2,Handle,1', '2,F-3,Tube,1', '2,F-4,Grip,2', '1,F-5,Deck,1'))
    expect([r.asked, counts(r)]).toEqual([[], { Deck: 1, Tube: 1, Grip: 2 }])
  })
})

describe('what the amounts inside an assembly are for', () => {
  it('is asked, with both outcomes; an amount too small to be for all of them says it is for one', async () => {
    const q = asks(await read(table(...CART)))!
    expect(q.text).toBe('The product takes 4 of "Wheel set" (row 3), and row 4 inside it says 1 of "Tyre". Is an amount inside an assembly for one of it, or for all of them together?')
    expect([q.proposed, q.covers]).toEqual(['for one of it', ['a.csv row 3']])
    expect(q.reason).toBe('"for one of it" makes 4 in the product, and "for all of them" makes 1. Row 4 says 1 for 4 of "Wheel set", too few to be for all of them. The answer is kept for every file with these columns.')
  })
  const ALL = table('Level,Part Number,Description,Qty', '1,W-1,Wheel set,4', '2,W-2,Tyre,4', '2,W-3,Bearing,8', '1,F-5,Deck,1')
  it('amounts for all of them are taken as they stand, and one assembly gets its share', async () => {
    expect(asks(await read(ALL))!.proposed).toBe('for all of them')
    const r = await read(ALL, 'for all of them')
    expect([r.asked, counts(r)]).toEqual([[], { Deck: 1, Tyre: 4, Bearing: 8 }])
    expect(product(r).operations[0].inputs.find((i) => i.label === 'Wheel set')!.made!.operations[0].inputs.map((i) => i.quantity)).toEqual(['1', '2'])
    // The same list read the other way: 4 x 4 and 4 x 8.
    expect(counts(await read(ALL, 'for one of it'))).toEqual({ Deck: 1, Tyre: 16, Bearing: 32 })
  })
  it('an answer that says neither is asked again', async () => {
    const r = await read(ALL, 'yes')
    expect([asks(r)?.code, flags(r).inside_not_said]).toEqual(['inside_amounts', '"yes" does not say whether the amounts inside an assembly are "for one of it" or "for all of them", so it is asked again'])
  })
  it("the list's own column of totals settles it, and nothing is asked", async () => {
    const r = await read(table('Level,Part Number,Description,Qty,Total Qty', '1,W-1,Wheel set,4,4', '2,W-2,Tyre,1,4', '2,W-3,Bearing,2,8', '1,F-5,Deck,1,1'))
    expect([r.asked, counts(r)]).toEqual([[], { Deck: 1, Tyre: 4, Bearing: 8 }])
  })
  it('lines numbered 1, 1.1, 1.2 are asked about too', async () => {
    const r = await read(table('Number,Label,Qty', '1,Arm,2', '1.1,M3 screw,4', '1.2,Bracket,1', '2,Base,1', '2.1,M3 nut,4', '2.2,Foot,4'))
    expect(asks(r)?.text).toMatch(/^The product takes 2 of "Arm" \(row 2\), and row 4 inside it says 1 of "Bracket"/)
  })
})

describe('levels that do not say which part is inside which', () => {
  for (const [why, rows, words] of [
    ['a level is skipped', ['1,W-1,Wheel set,4', '3,W-2,Tyre,1', '1,F-5,Deck,1'], 'row 3 is at level 3 with no line at level 2 above it'],
    ['the lines are sorted by level', ['1,W-1,Wheel set,4', '1,F-1,Frame,1', '2,W-2,Tyre,1', '2,F-5,Deck,1'], 'the lines are sorted by it, so nothing says which part is inside which'],
  ] as Array<[string, string[], string]>) {
    it(`${why}: every line is counted as before, and the reading says why`, async () => {
      const r = await read(table('Level,Part Number,Description,Qty', ...rows))
      expect(flags(r).levels).toBe(`"Level" shows parts inside other parts, but ${words}. So every line is read as a part of the product itself, and a made part and its own parts are both counted`)
      expect([r.read.lines.length, r.read.assemblies]).toEqual([rows.length, undefined])
    })
  }
  it('the levels go against the column of parents: neither is taken over the other', async () => {
    const r = await read(table('Level,Part Number,Description,Qty,Parent part number', '1,W-1,Wheel set,4,', '2,W-2,Tyre,1,F-1', '1,F-1,Frame,1,', '2,F-5,Deck,1,F-1'))
    expect(flags(r).levels).toMatch(/but row 3 says it goes into "F-1", and its level puts it elsewhere\./)
  })
})

describe('an assembly with a price, or with none of it', () => {
  it('its own price is counted once where nothing inside it has one', async () => {
    const r = await read(table(H, '1,M-1,Motor set,2,40.00', '2,M-2,Motor,1,', '2,M-3,Plug,1,', '1,F-5,Deck,1,9.00'), 'for one of it')
    // 2 x 40.00 + 9.00
    expect([r.read.totals.amount, Number(product(r).cost), counts(r)]).toEqual([89, 89, { Deck: 1, Motor: 2, Plug: 2, 'Motor set, bought whole': 2 }])
    expect(flags(r).own_price).toBe("no line inside it has a price, so the assembly's own price is counted, once, on row 2 (Motor set)")
  })
  it('the prices of its parts are used where they have them, and a difference is said', async () => {
    const tied = await read(table(H, '1,M-1,Motor set,1,40.00', '2,M-2,Motor,1,38.00', '2,M-3,Plug,1,2.00', '1,F-5,Deck,1,9.00'))
    expect([tied.read.totals.amount, Number(product(tied).cost), flags(tied).price_left_out]).toEqual([49, 49, undefined])
    const off = await read(table(H, '1,M-1,Motor set,1,55.00', '2,M-2,Motor,1,38.00', '2,M-3,Plug,1,2.00', '1,F-5,Deck,1,9.00'))
    expect([Number(product(off).cost), flags(off).price_left_out]).toEqual([49, "the assembly's own price is not what its parts come to, and the prices of its parts are used: check it, on row 2 (Motor set: $55.00, its parts $40.00)"])
  })
  it('an assembly the product takes none of takes its parts with it', async () => {
    const r = await read(table('Level,Part Number,Description,Qty', '1,M-1,Motor set,0', '2,M-2,Motor,1', '2,M-3,Plug,1', '1,F-5,Deck,1'))
    expect([counts(r), flags(r).zero_quantity]).toEqual([{ Deck: 1 }, 'a quantity of 0, so not a part of this product, on row 2 (Motor set)'])
    expect(flags(r).not_fitted).toMatch(/row 3 \(Motor\), inside row 2, which is left out, row 4 \(Plug\), inside row 2, which is left out$/)
  })
  it('the same assembly in two places is one item, used twice', async () => {
    const r = await read(table('Level,Part Number,Description,Qty', '1,L-1,Left leg,1', '2,W-1,Wheel set,1', '3,W-2,Tyre,1', '1,R-1,Right leg,1', '2,W-1,Wheel set,1', '3,W-2,Tyre,1', '2,R-2,Brake,1'))
    const m = partsListModel(r, { pack: 'pieces' }, { id: 'p', name: 'P' })
    expect(Object.values(m.items).filter((i) => i.category === 'made').map((i) => [i.name, i.code]).sort()).toEqual([['Left leg', 'L-1'], ['P', undefined], ['Right leg', 'R-1'], ['Wheel set', 'W-1']])
    expect(counts(r)).toEqual({ Tyre: 2, Brake: 1 })
  })
})
