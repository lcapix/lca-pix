/**
 * Parts inside other parts, by the list's levels. The tables are made here, with every count and cost worked out by hand
 * beside them; the real lists they stand for are measured in docs/testing/v2-sprint/T3-parts-lists.md.
 */
import { describe, expect, it } from 'vitest'
import { answer, intake, type IntakeContext, type IntakeResult } from '@/lib/intake'
import { partsListModel } from '@/lib/intake/map'
import { outlineColumn } from '@/lib/intake/parts-list'
import { toTable } from '@/lib/intake/table'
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

/** The shape of a base station's list as its maker published it: one heading over a stair of columns, and an amount of 0. */
describe('one heading over a column for each level', () => {
  const S = 'BOM Level,,,Description,Part No,Quantity'
  const row = (n: number, name: string, code: string, q: string | number) => `${n === 0 ? 0 : ''},${n === 1 ? 1 : ''},${n === 2 ? 2 : ''},${name},${code},${q}`
  it('each level is read from the column it stands in, and the 0 is the product itself', async () => {
    const r = await read(table(S, row(0, 'Radio', 'R-0', ''), row(1, 'Cover assembly', 'C-1', 2), row(2, 'Cast cover', 'C-2', 1), row(2, 'Screw M3', 'S-3', 6), row(1, 'Label', 'L-1', 1)), 'for one of it')
    expect(counts(r)).toEqual({ Label: 1, 'Cast cover': 2, 'Screw M3': 12 })
  })
})

describe('a note that parts went to another list', () => {
  it('is proposed as no part', async () => {
    const line = (n: number, name: string, q: number | string) => `${n === 1 ? 1 : ''},${n === 2 ? 2 : ''},${name},Standard,Acme,N-${name.length}${q},M-${name.length}${q},${q},`
    const note = (name: string) => `,,${name},,,,,,`
    const r = await read(table('BOM Level,,Description,Sort,Maker,Part No,Maker Part No,Quantity,Remarks', line(1, 'Fan assembly', 1), line(2, 'Fan', 1), line(2, 'Screw M3', 4), line(1, 'Case', 1), line(1, 'Foot', 6), line(1, 'Gasket', 2), ',,,,,,,,', note('DO NOT PURCHASE'), ',,,,,,,,', note('Moved to Board Level BOM')))
    expect(Object.entries(r.asked.find((q) => q.code.startsWith('odd_rows'))?.proposals ?? {}).map(([k, v]) => [k, v.value])).toContainEqual(['a.csv row 11', 'not a part'])
  })
})

describe('a line that is a part, with others listed inside it', () => {
  // Three assemblies called so, and a cast cover with its pins listed under it.
  const COVER = ['Level,Part Number,Description,Qty', '1,A-1,Fan assembly,1', '2,A-2,Fan,1', '2,A-3,Cable,1', '1,B-1,Board assembly,1', '2,B-2,Board,1', '2,B-3,Chip,4', '1,D-1,Door assy,2', '2,D-2,Aluminum cast cover,1', '3,D-3,Location pin,2', '2,D-4,Hinge,2']
  const odd = (r: IntakeResult) => r.asked.find((q) => q.code.startsWith('odd_rows'))
  it('is counted with them, and the person is asked, where the others are called assemblies', async () => {
    const r = await read(table(...COVER), 'for one of it')
    // 2 doors, each with 1 cover, 2 pins and 2 hinges.
    expect(counts(r)).toEqual({ Fan: 1, Cable: 1, Board: 1, Chip: 4, 'Aluminum cast cover': 2, 'Location pin': 4, Hinge: 4 })
    expect(Object.entries(odd(r)!.proposals!).map(([k, v]) => [k, v.value])).toEqual([['a.csv row 9', 'a part']])
    expect(odd(r)!.proposals!['a.csv row 9'].reason).toBe('Aluminum cast cover, amount 1: it is not called an assembly as the others are, and row 10 (Location pin) is listed inside it. "a part" counts it and those lines, and "not a part" counts only those lines')
  })
  it('nothing is asked where the list calls nothing an assembly', async () => {
    const r = await read(table('Level,Part Number,Description,Qty', '1,A-1,Fan holder,1', '2,A-2,Fan,1', '1,B-1,Panel,1', '2,B-2,Steel sheet,1', '1,D-1,Door,1', '2,D-2,Hinge,2'))
    expect([r.asked, counts(r)]).toEqual([[], { Fan: 1, 'Steel sheet': 1, Hinge: 2 }])
  })
  it('with an amount of 0 and lines inside it that have one, the person says whether those stay', async () => {
    const r = await read(table('Level,Part Number,Description,Qty', '1,M-1,Motor set,0', '2,M-2,Motor,1', '1,F-5,Deck,1'))
    expect(odd(r)!.proposals!['a.csv row 2']).toEqual({ value: 'not a part', reason: 'Motor set, amount 0: the product takes none of it, and row 3 (Motor) is listed inside it with an amount. "a part" keeps those lines in the product, and "not a part" leaves them out with it' })
  })
  it('an assembly with one line inside it is named, as the rest may be on another list', async () => {
    const r = await read(table('Level,Part Number,Description,Qty', '1,P-1,Main PCBA,1', '2,P-2,Bare board,1', '1,F-5,Deck,1'))
    expect(flags(r).one_inside).toBe('called an assembly with only one line inside it, so the rest of it may be on another list: check it, on row 2 (Main PCBA)')
  })
})

describe('levels that do not say which part is inside which', () => {
  it('a few lines that skip a level are parts of the product itself, and named', async () => {
    const r = await read(table('Level,Part Number,Description,Qty', '1,A-1,Fan,1', '2,A-2,Blade,3', '2,A-3,Hub,1', '1,B-1,Case,1', '3,B-2,Tape,1', '1,C-1,Foot,4', '1,C-2,Lid,1', '1,C-3,Knob,1', '1,C-4,Plug,1', '1,C-5,Fuse,1', '1,C-6,Lamp,1'))
    expect(counts(r)).toEqual({ Case: 1, Tape: 1, Foot: 4, Lid: 1, Knob: 1, Plug: 1, Fuse: 1, Lamp: 1, Blade: 3, Hub: 1 })
    expect(flags(r).no_level_above).toBe('at a level with nothing one level up above it, so counted as a part of the product itself: check where it goes, on row 6 (Tape)')
  })
  it('one assembly at the end of the list is no sorted list', async () => {
    const r = await read(table('Level,Part Number,Description,Qty', '1,A-1,Plate,1', '1,A-2,Screw,4', '1,A-3,Connector assy,1', '2,A-4,Connector,1'))
    expect(counts(r)).toEqual({ Plate: 1, Screw: 4, Connector: 1 })
  })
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

/** Odoo's BoM Structure export, in the columns and marks its own code writes (OCA, mrp_bom_structure_xlsx). */
const ODOO = 'BoM Name,Level,Product Reference,Product Name,Quantity,Unit of Measure,BoM Reference'
describe("Odoo's BoM Structure export", () => {
  it('is read whole: arrows are levels, and each line is called by its own name', async () => {
    const r = await read(table(ODOO, 'Printer,,KT-1,Printer,1,PCE,', ',>,AS-1,[AS-1] Fan harness,2,PCE,', ',> >,FN-1,[FN-1] Fan,1,PCE,', ',> >,WR-1,[WR-1] Wire,16,cm,', ',>,AS-2,[AS-2] Printed leg,4,PCE,', ',> >,RM-1,[RM-1] Filament,1.5,g,', ',>,SC-1,[SC-1] Screw,8,PCE,'))
    // 2 fans; 2 x 16 cm of wire; 4 x 1.5 g of filament; 8 screws.
    expect(counts(r)).toEqual({ Fan: 2, Wire: 32, Filament: 6, Screw: 8 })
    expect(r.read.lines.map((l) => [l.fields.part_number, l.fields.name])).toEqual([['FN-1', 'Fan'], ['WR-1', 'Wire'], ['RM-1', 'Filament'], ['SC-1', 'Screw']])
    // The format settles what the amounts inside an assembly are for, and that a line with others inside it is made of them.
    expect([asks(r), r.asked.filter((q) => q.code.startsWith('odd_rows'))]).toEqual([undefined, []])
    expect(r.read.notes!.join(' ')).toMatch(/row 2 is the whole product, by its level.*as its own bill has them in Odoo's BoM Structure export\. The export does not say where a bill makes several at once/)
  })
  it('one level only: the product is still no part of itself', async () => {
    expect(counts(await read(table(ODOO, 'Printer,,KT-1,Printer,1,PCE,', ',>,FN-1,[FN-1] Fan,2,PCE,', ',>,SC-1,[SC-1] Screw,8,PCE,', ',>,LG-1,[LG-1] Leg,4,PCE,')))).toEqual({ Fan: 2, Screw: 8, Leg: 4 })
  })
  it('a bill for ten products is read for one', async () => {
    const r = await read(table(ODOO, 'Printer,,KT-1,Printer,10,PCE,', ',>,AS-1,[AS-1] Fan harness,20,PCE,', ',> >,FN-1,[FN-1] Fan,1,PCE,', ',> >,WR-1,[WR-1] Plug,3,PCE,', ',>,SC-1,[SC-1] Screw,80,PCE,'))
    // 20 harnesses for ten printers are 2 for one, each with 1 fan and 3 plugs.
    expect(counts(r)).toEqual({ Fan: 2, Plug: 6, Screw: 8 })
    expect([r.read.notes!.some((n) => n === 'row 2 says the bill makes 10 of the product, so the amounts straight under it are divided by 10'), flags(r).product_amount]).toEqual([true, undefined])
  })
  it("another product's list printed under the first is not mixed into it", async () => {
    const r = await read(table(ODOO, 'Printer,,KT-1,Printer,1,PCE,', ',>,FN-1,[FN-1] Fan,2,PCE,', ',>,SC-1,[SC-1] Screw,8,PCE,', ',>,LG-1,[LG-1] Leg,4,PCE,', 'Lamp,,KT-2,Lamp,1,PCE,', ',>,BU-1,[BU-1] Bulb,1,PCE,'))
    expect([counts(r), flags(r).other_products]).toEqual([{ Fan: 2, Screw: 8, Leg: 4 }, "another product's list begins on row 6, so only the first is read, down to row 5: export each product on its own"])
  })
})

describe('parts inside other parts, by outline numbers', () => {
  const N = 'Item,Qty,Part Number,Description,U/M'
  it('"1.01.00" heads 1.01.01, a failed look-up says nothing, and one of several in a place is a line of its own', async () => {
    const r = await read(table(N, '0,,"Printer, packaged",#N/A,#N/A', '1.01.00,1,"Printer, complete",#N/A,#N/A', '1.01.01,2,Leg assembly,#N/A,#N/A', '1.01.01.01,1,LG-1,Leg,PCE', '1.01.01.02,3,SC-1,Screw,PCE', '1.02.00,1,Packaging,#N/A,#N/A', '1.02.01,1,BX-1,Box,PCE', '1.02.02-1,1,CB-1,Cord US,PCE', '1.02.02-2,1,CB-2,Cord UK,PCE'), 'for one of it')
    expect(counts(r)).toEqual({ Leg: 2, Screw: 6, Box: 1, 'Cord US': 1, 'Cord UK': 1 })
    // An assembly whose name was not found is called by what stands under its number, never "1.01.01" and never "#N/A".
    expect(r.read.assemblies!.map((a) => a.name)).toEqual(['Printer, complete', 'Leg assembly', 'Packaging'])
    expect(r.read.lines.filter((l) => String(l.fields.unit ?? '').includes('#'))).toEqual([])
  })
  it('a number that stands on two lines: a part goes into the nearest one above it', async () => {
    const r = await read(table(N, '1,1,LG-0,Leg assembly,', '1.1,2,BT-1,Bolt,', '1.1,1,PL-0,Pulley assembly,', '1.1.1,1,PL-1,Wheel,', '1.1.2,2,PL-2,Bearing,', '2,1,DK-1,Deck,'), 'for one of it')
    expect(counts(r)).toEqual({ Bolt: 2, Wheel: 1, Bearing: 2, Deck: 1 })
  })
  it('amounts under "Number" are no outline, and numbers that go on down the list are one', () => {
    const by = (...ns: string[]) => outlineColumn(toTable(table('Number,Description,Qty', ...ns.map((n, i) => `${n},Part ${'abcdef'[i]},1`)), 'a.csv'))
    expect([by('1.5', '0.25', '8', '2.5', '1.25', '0.5'), by('1', '1.1', '1.2', '2', '2.1', '2.2')]).toEqual([null, 'Number'])
  })
  it('what the list says is made is not asked about, whatever it is called', async () => {
    const M = 'Item,Qty,Part Number,Description,Item Type'
    const rows = ['1,1,A-1,Fan assembly,Make', '1.1,1,A-2,Fan,Buy', '1.2,1,A-3,Guard,Buy', '2,1,B-1,Leg assembly,Make', '2.1,1,B-2,Foot,Buy', '2.2,1,B-3,Tube,Buy', '3,1,C-1,Lid assembly,Make', '3.1,1,C-2,Pin,Buy', '3.2,1,C-3,Knob,Buy', '4,1,D-1,Spool hinge,Make', '4.1,1,D-2,Bracket,Buy', '4.2,1,D-3,Nut,Buy']
    const odd = async (rs: string[]) => (await read(table(M, ...rs))).asked.filter((q) => q.code.startsWith('odd_rows')).length
    expect([await odd(rows), await odd(rows.map((x) => x.replace(/,(Make|Buy)$/, ',')))]).toEqual([0, 1])
  })
  it('a plate, then the same plate engraved, is one plate', async () => {
    const M = 'Item,Qty,Part Number,Description,Mass Total (kg),Notes'
    const rows = ['1,1,A-1,Fan assembly,0.1,', '1.1,1,A-2,Fan,0.1,', '1.2,1,A-3,Guard,0.1,', '2,1,B-1,Leg assembly,0.1,', '2.1,1,B-2,Foot,0.1,', '2.2,1,B-3,Tube,0.1,', '3,1,C-1,Lid assembly,0.1,', '3.1,1,C-2,Pin,0.1,"stock on hand to cover this build, do not order"', '3.2,1,C-3,Knob,0.1,', '4,1,PP-F80,Laser etched bed plate v5 PP-M145,0.1,', '4.1,1,PP-M145,300mm plate revC,0.1,', '5-,1,CB-1,Cord US,0.1,', '5-,1,CB-2,Cord UK,0.1,']
    const r = await read(table(M, ...rows), 'for one of it')
    expect(counts(r)).toEqual({ Fan: 1, Guard: 1, Foot: 1, Tube: 1, Pin: 1, Knob: 1, '300mm plate revC': 1, 'Cord US': 1, 'Cord UK': 1 })
    // Nothing to ask: what is in stock is still in the product, and a mass is no price that has to tie.
    expect([r.asked.filter((q) => q.code.startsWith('odd_rows')), Object.keys(flags(r))]).toEqual([[], ['made_of']])
  })
  it('tape measured in mm is no number of packs, though its name says "10 Pack"', async () => {
    const pack = async (unit: string) => (await read(table('Part Number,Description,Qty,U/M,Unit Price', `TP-1,"Gummed tape with printed logo, 10 Pack",144,${unit},0.10`, 'SC-1,Screw,8,PCE,0.10', 'PL-1,Plate,1,PCE,4.00'))).asked.filter((q) => q.code === 'pack').length
    expect([await pack('mm'), await pack('PCE')]).toEqual([0, 1])
  })
})
