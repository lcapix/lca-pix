/**
 * A list that stands beside the product's own (lib/intake/beside.ts). The small tables are made here, with every count and
 * cost worked out by hand beside them. The last group reads three makers' real lists from the local corpus against counts
 * made by hand from their raw rows, and is skipped where the corpus is not.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { answer, intake, type IntakeContext, type IntakeResult } from '@/lib/intake'
import { addList } from '@/lib/intake/beside'
import { calledBy, choicesOf, countOf, joinParts, takers } from '@/lib/intake/join'
import { partsListModel } from '@/lib/intake/map'
import { workbookTabs } from '@/lib/intake/table'
import { evaluate } from '@/lib/model/engine'
import type { Model } from '@/lib/model/types'

async function settle(buf: Buffer, name: string, say: Record<string, string> = {}): Promise<IntakeResult> {
  const mem = new Map<string, string>()
  const ctx: IntakeContext = { company: 'c', kept: new Set(), memory: { get: (c, l, q) => mem.get(`${c}|${l}|${q}`), set: (c, l, q, a) => void mem.set(`${c}|${l}|${q}`, a) } }
  let r = await intake(buf, name, ctx)
  for (let i = 0; i < 6 && r.asked.length; i++) {
    answer(ctx, r, Object.fromEntries(r.asked.map((q) => [q.code, say[q.code.split(':')[0]] ?? (q.proposed || 'not a part')])))
    r = await intake(buf, name, { ...ctx, kept: new Set() })
  }
  return r
}
const HEAD = 'Part Number,Description,Qty,Unit Price'
const list = (name: string, ...rows: string[]) => settle(Buffer.from([HEAD, ...rows].join('\n')), name)
const product = (r: IntakeResult) => partsListModel(r, { pack: 'packs' }, { id: 'p', name: 'P' })
const own = (r: IntakeResult) => ({ list: r, pack: 'packs' })
const as = (name: string, amount = '1') => ({ name, amount, asOf: '2026-12-29' })
const cost = (m: Model) => Number(evaluate(m, 'p', { asOf: '2026-12-29' }).cost)

const frame = () => list('frame.csv', 'FR-1,Steel frame,1,40.00', 'WL-1,Wheel,4,5.00', 'M3-8,Screw M3x8,12,0.10')
const FACES = ['C-1,Capacitor 100nF,6,0.02', 'R-1,Resistor 10k,4,0.01', 'U-1,Driver chip,1,2.00', 'J-1,Header 5 pin,2,0.30', 'Q-1,Mosfet,6,0.50', 'L-1,Inductor,1,0.40']
const board = () => list('BOM_control-board.csv', ...FACES)

describe('a list the product never names', () => {
  it('goes in as an assembly of its own, as many times as the person says, and is priced by its parts', async () => {
    const m = product(await frame()), one = addList(m, 'p', own(await board()), as('Control board'))
    // 0.12 + 0.04 + 2.00 + 0.60 + 3.00 + 0.40 = 6.16 for one; the frame is 40 + 20 + 1.20 = 61.20.
    expect([one.lines, one.pieces, one.said, one.model.items[one.itemId].name]).toEqual([6, 20, ['its parts come to $6.16 for one'], 'Control board'])
    expect([cost(m), cost(one.model), countOf(one.model, 'p')]).toEqual([61.2, 67.36, { lines: 9, pieces: 37 }])
    const three = addList(m, 'p', own(await board()), as('Control board', '3'))
    expect([cost(three.model), countOf(three.model, 'p').pieces]).toEqual([79.68, 77])
    // The model given is as it was.
    expect(countOf(m, 'p')).toEqual({ lines: 3, pieces: 17 })
  })

  it('asks what it is and how many, and never puts two things under one name', async () => {
    const m = product(await frame()), b = own(await board())
    expect(() => addList(m, 'p', b, as('  '))).toThrow('say what BOM_control-board.csv is a list of')
    for (const n of ['', '0', '-1', '1.5', 'two']) expect(() => addList(m, 'p', b, as('Control board', n))).toThrow('say how many of Control board go into one product, as a whole number')
    expect(() => addList(m, 'p', b, as('wheel'))).toThrow('the product has a part called Wheel already. If this is its list, put it inside that part')
    const lid = own(await list('lid.csv', 'LD-1,Lid plate,1,3.00', 'HG-1,Hinge,2,1.00'))
    expect(() => addList(addList(m, 'p', b, as('Control board')).model, 'p', lid, as('Control Board'))).toThrow('the product has an assembly called Control board already: give this one another name')
  })

  it('no price on its parts, or no amount on some: said, and nothing is made up', async () => {
    const m = product(await frame()), bare = await settle(Buffer.from('Part Number,Description,Qty\nC-1,Cable red,2\nC-2,Cable blue,3\nC-3,Cable tie,'), 'cables.csv', { odd_rows: 'a part: 4' })
    const j = addList(m, 'p', own(bare), as('Cables'))
    expect([j.lines, j.pieces, cost(j.model)]).toEqual([3, 5, 61.2])
    expect(j.said).toEqual(['none of its parts has a price, so it adds nothing to the cost until they do', '1 of its parts has no amount in the file, and is not counted: Cable tie'])
  })

  it('names what it is called by its file, and by its workbook where the tab says nothing', () => {
    expect(['BOM_control-board.csv', 'electronic-cabinet.csv', 'printer.xlsx › Sheet1.csv', 'printer.xlsx › Hot end BOM.csv', 'BOM.csv', 'BOM_v3.3_top.csv', 'Stückliste Rahmen.xlsx'].map(calledBy)).toEqual(['Control board', 'Electronic cabinet', 'Printer', 'Hot end', 'BOM', 'V3.3 top', 'Rahmen'])
  })
})

describe('nothing is counted twice', () => {
  const top = () => list('board top.csv', 'C-1,Capacitor 100nF,2,0.02', 'U-1,Driver chip,1,2.00', 'J-1,Header 5 pin,2,0.30', 'Q-1,Mosfet,3,0.50', 'L-1,Inductor,1,0.40')
  const bottom = () => list('board bottom.csv', 'C-1,Capacitor 100nF,4,0.02', 'R-1,Resistor 10k,4,0.01', 'Q-1,Mosfet,3,0.50')

  it('a whole list and the lists of its two faces: the halves go together, and the whole never beside them, in any order', async () => {
    const whole = own(await board()), t = own(await top()), b = own(await bottom()), m = product(await frame())
    const halves = addList(addList(m, 'p', t, as('Top')).model, 'p', b, as('Bottom'))
    expect(countOf(halves.model, 'p').pieces).toBe(17 + 20)
    expect(halves.said[0]).toBe('2 of its 3 parts are also elsewhere in the product (Capacitor 100nF, Mosfet): check they are not the same ones')
    expect(() => addList(halves.model, 'p', whole, as('Whole'))).toThrow('all 5 parts of Top are on BOM_control-board.csv too, so having both would count them twice: keep one or the other')
    const all = addList(m, 'p', whole, as('Whole')).model
    expect(() => addList(all, 'p', t, as('Top'))).toThrow('all 5 parts on board top.csv are in Whole already')
    // Three parts say less: two cables can be made of the same three. It is said, and the person decides.
    expect(addList(all, 'p', b, as('Bottom')).said[0]).toBe('all 3 of its parts are in Whole already, in the same amounts or more: add it only if it is another one')
    expect(() => addList(all, 'p', whole, as('Whole again'))).toThrow('so adding it would count them twice. If one product holds more than one of it, change how many of Whole it takes')
    expect(() => addList(addList(m, 'p', t, as('Top')).model, 'p', whole, as('Whole'))).toThrow('all 5 parts of Top are on BOM_control-board.csv too, so having both would count them twice: keep one or the other')
    // The product's own list can be the whole, or one face of it.
    expect(() => addList(product(whole.list), 'p', t, as('Top'))).toThrow("all 5 parts on board top.csv are in the product's own list already")
    expect(() => addList(product(t.list), 'p', whole, as('Whole'))).toThrow("all 5 parts of the product's own list are on BOM_control-board.csv too")
    // Saying three of it does not get it past the check.
    expect(() => addList(all, 'p', t, as('Top', '3'))).toThrow('would count them twice')
  })

  it('another version of a list is said, and the person can still add it', async () => {
    const m = addList(product(await frame()), 'p', own(await board()), as('Board')).model
    const next = await list('board v2.csv', ...FACES.slice(0, 4), 'Q-9,Mosfet 60V,6,0.55', 'L-9,Inductor 10uH,1,0.45')
    expect(addList(m, 'p', own(next), as('Board v2')).said[0]).toBe('4 of its 6 parts are also in Board, in the same amount: it looks like another version of that list, so add it only if one product holds both')
  })

  it('two cables made of the same three parts are two cables, and a list of screws the product takes elsewhere is a list', async () => {
    const wire = (name: string, m: string) => settle(Buffer.from(['Id\tDescription\tQty\tUnit\tDesignators', `1\tCable, 4 x 22 AWG\t${m}\tm\tW1`, '2\tConnector, JST PH, female, 6 pins\t1\t\tX2', '3\tConnector, JST XH, female, 4 pins\t1\t\tX1'].join('\n')), name)
    const y1 = addList(product(await frame()), 'p', own(await wire('y1.tsv', '0.8')), as('Y1 motor cable')).model, y2 = addList(y1, 'p', own(await wire('y2.tsv', '1.2')), as('Y2 motor cable'))
    expect([y2.said[0], countOf(y2.model, 'p').pieces]).toEqual(['3 of its 3 parts are also elsewhere in the product (Cable, 4 x 22 AWG, Connector, JST PH, female, 6 pins, Connector, JST XH, female, 4 pins): check they are not the same ones', 21])
    const screws = (name: string, n: number, sizes: string[]) => list(name, ...sizes.map((x) => `${x},Screw ${x},${n},0.10`))
    const left = await screws('left.csv', 9, ['M3-8', 'M3-10', 'M3-12', 'M9-1', 'M9-2']), right = await screws('right.csv', 9, ['M4-8', 'M4-10', 'M4-12', 'M9-3', 'M9-4']), lid = await screws('lid.csv', 2, ['M3-8', 'M3-10', 'M4-8', 'M4-10', 'M4-12'])
    const m = addList(addList(product(await frame()), 'p', own(left), as('Left')).model, 'p', own(right), as('Right')).model
    expect(addList(m, 'p', own(lid), as('Lid screws')).said[0]).toContain('5 of its 5 parts are also elsewhere in the product')
  })

  it('two lists that take the same screws are two lists', async () => {
    const m = product(await frame()), lid = await list('lid.csv', 'LD-1,Lid,1,3.00', 'HG-1,Hinge,2,1.00', 'M3-8,Screw M3x8,8,0.10', 'GS-1,Gasket,1,0.50')
    const j = addList(m, 'p', own(lid), as('Lid'))
    expect([j.said[0], countOf(j.model, 'p').pieces, cost(j.model)]).toEqual(['1 of its 4 parts is also elsewhere in the product (Screw M3x8): check they are not the same ones', 29, 67.5])
  })
})

const C = path.join(process.env.LCA_ROOT ?? path.resolve(process.cwd(), '..'), 'corpus')
const real = async (f: string, say: Record<string, string> = {}) => { const buf = readFileSync(path.join(C, f)), t = workbookTabs(buf, f); return settle(t ? Buffer.from(t[0].csv) : buf, t ? `${path.basename(f)} › ${t[0].sheet}.csv` : path.basename(f), say) }
/** The first list as the product, each other one ticked; and how many of them the join puts forward on its own. */
async function together(main: string, others: Array<[string, string, Record<string, string>?]>) {
  let model = product(await real(main))
  const lists = await Promise.all(others.map(async ([f, , say]) => own(await real(f, say)))), found = takers(model, 'p', lists.flatMap((l, i) => choicesOf(`f${i}`, l))).filter((x) => x.by.length).length
  const said = lists.map((l, i) => { const j = addList(model, 'p', l, as(others[i][1])); model = j.model; return j.said })
  return { model, found, said, ...countOf(model, 'p') }
}
describe.skipIf(!existsSync(path.join(C, 'cosi-measure')))("three makers' real lists, against counts made by hand from their rows", () => {
  it('Libre Solar C1: 11 lines and 25 pieces of hardware, and a board of 62 and 167', async () => {
    const r = await together('libresolar-bms-c1/mechanical.csv', [['libresolar-bms-c1/board.csv', 'Board']])
    expect([r.lines, r.pieces, r.found]).toEqual([73, 192, 0])
  })
  it('COSI Measure: 27 and 265 with prices, and a cabinet of 42 and 129 with none, one of them with no amount', async () => {
    // The maker's own remark on the circuit breaker is "often not necessary", and the mounting plate has no amount: both are asked, and both are parts.
    const r = await together('cosi-measure/mechanical.ods', [['cosi-measure/electronic-cabinet.csv', 'Electronic cabinet', { odd_rows: 'a part: 11, 29, 34, 35' }]])
    expect([r.lines, r.pieces, r.found, cost(r.model)]).toEqual([69, 394, 0, 1345.97])
    expect(r.said[0]).toEqual(['none of its parts has a price, so it adds nothing to the cost until they do', '1 of its parts has no amount in the file, and is not counted: Mounting Plate for Rumba and Pi'])
  })
  it('JPL rover: 60 lines and 792 pieces with its packs opened, a board of 38 and 112, and 14 and 21 that go with it', async () => {
    const r = await together('jpl-rover/parts_list.csv', [['jpl-rover/control-board-parts.csv', 'Control board'], ['jpl-rover/control-board-other.csv', 'Control board, other parts', { odd_rows: 'a part: 11' }]])
    expect([r.lines, r.pieces, r.found, cost(r.model)]).toEqual([112, 925, 0, 1330.38])
  })
})
