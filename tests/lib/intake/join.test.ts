/**
 * A part's own list, joined to the product that takes it (lib/intake/join.ts). The small tables are made here, with every
 * count and cost worked out by hand beside them; the last group reads the real lists (Connect-1's five boards, LulzBot's
 * sub-assemblies, Google's lists that overlap) from the local corpus, and is skipped where that is not.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { answer, intake, type IntakeContext, type IntakeResult } from '@/lib/intake'
import { asideOf, choicesOf, countOf, joinParts, matchOf, putTogether, takers, type Choice } from '@/lib/intake/join'
import { partsListModel } from '@/lib/intake/map'
import { workbookTabs } from '@/lib/intake/table'
import { evaluate } from '@/lib/model/engine'
import type { Model } from '@/lib/model/types'

/** Read, saying yes to what is proposed; `say` gives another answer to a question. */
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
const list = (name: string, ...rows: string[]) => settle(Buffer.from(rows.join('\n')), name)
const product = (r: IntakeResult) => partsListModel(r, { pack: 'pieces' }, { id: 'p', name: 'P' })
const AS_OF = { asOf: '2026-12-29' }
const cost = (m: Model) => Number(evaluate(m, 'p', AS_OF).cost)
const idOf = (m: Model, name: string) => Object.values(m.items).find((i) => i.name === name)!.id
const HEAD = 'Part Number,Description,Qty,Unit Price'

describe('a part that is made of the parts on another list', () => {
  const main = () => list('gate.csv', HEAD, 'FR-100,Steel frame,1,40.00', 'WH-200,Wire harness,5,9.00', 'BT-300,Hex bolt M6,12,0.10')
  const harness = () => list('harness.csv', HEAD, 'CN-1,Connector housing,2,0.50', 'PN-2,Crimp pin,8,0.05', 'BT-300,Hex bolt M6,1,0.10')

  it('its parts go inside it, five times over, and are counted in place of its own price', async () => {
    const m = product(await main()), j = joinParts(m, 'p', idOf(m, 'Wire harness'), { list: await harness(), pack: 'pieces' }, AS_OF)
    // 40 + 5 x 9 + 1.20 before; 40 + 5 x (1.00 + 0.40 + 0.10) + 1.20 after.
    expect([cost(m), cost(j.model)]).toEqual([86.2, 48.7])
    // 1 frame + 5 x (2 + 8 + 1) + 12 bolts
    expect(countOf(j.model, 'p')).toEqual({ lines: 5, pieces: 68 })
    expect([j.lines, j.pieces]).toEqual([3, 11])
    expect(j.said).toEqual(['its parts come to $1.50, counted in place of its own $9.00', "1 of its parts is also on the product's list beside it (Hex bolt M6): check they are not counted twice"])
    // The one bolt number is one part of the product, wherever it is used, and the harness keeps its number.
    expect(Object.values(j.model.items).filter((i) => i.name === 'Hex bolt M6').length).toBe(1)
    expect(j.model.items[j.itemId].code).toBe('WH-200')
    // The model it was given is as it was.
    expect(countOf(m, 'p')).toEqual({ lines: 3, pieces: 18 })
  })

  it('no price on its parts: its own price is still counted, once', async () => {
    const m = product(await main()), bare = await list('harness.csv', 'Part Number,Description,Qty', 'CN-1,Connector housing,2', 'PN-2,Crimp pin,8', 'SL-3,Heat shrink sleeve,1')
    const j = joinParts(m, 'p', idOf(m, 'Wire harness'), { list: bare, pack: 'pieces' }, AS_OF)
    expect(cost(j.model)).toBe(86.2)
    expect(j.said).toEqual(['none of its parts has a price, so its own $9.00 is still counted, once'])
  })

  it('some with no price: said, and the cost is of the ones that have one', async () => {
    const m = product(await main()), some = await list('harness.csv', HEAD, 'CN-1,Connector housing,2,0.50', 'PN-2,Crimp pin,8,', 'SL-3,Heat shrink sleeve,1,0.20')
    expect(joinParts(m, 'p', idOf(m, 'Wire harness'), { list: some, pack: 'pieces' }, AS_OF).said).toContain('1 of its 3 parts has no price, so its cost is short of that one')
  })

  it('a bare board is kept, once, beside the parts put on it, with its own price', async () => {
    const m = product(await list('box.csv', HEAD, 'BX-1,Aluminium box,1,20.00', 'BD-7,Control PCB,2,3.00')), on = await list('board.csv', HEAD, 'R-10K,Resistor 10k,4,0.01', 'C-100N,Capacitor 100nF,6,0.02', 'U-1,Voltage regulator,1,0.50')
    const j = joinParts(m, 'p', idOf(m, 'Control PCB'), { list: on, pack: 'pieces' }, { ...AS_OF, keep: true })
    // 20 + 2 x (3 + 0.04 + 0.12 + 0.50); 1 box + 2 x (1 + 11)
    expect([cost(j.model), countOf(j.model, 'p').pieces]).toEqual([27.32, 25])
    // Its own list already has the bare board on it: once, and never twice.
    const with_ = await list('board.csv', HEAD, 'BD-7,Control PCB,1,3.00', 'R-10K,Resistor 10k,4,0.01', 'C-100N,Capacitor 100nF,6,0.02', 'U-1,Voltage regulator,1,0.50')
    for (const keep of [true, false]) expect(cost(joinParts(m, 'p', idOf(m, 'Control PCB'), { list: with_, pack: 'pieces' }, { ...AS_OF, keep }).model)).toBe(27.32)
  })

  it('joined twice, or shown in full beside it already, is refused', async () => {
    const m = product(await main()), own = { list: await harness(), pack: 'pieces' }, j = joinParts(m, 'p', idOf(m, 'Wire harness'), own, AS_OF)
    expect(() => joinParts(j.model, 'p', j.itemId, own, AS_OF)).toThrow('all 3 parts on harness.csv are already inside Wire harness, so joining it would count them twice')
    const flat = product(await list('flat.csv', HEAD, 'FR-100,Steel frame,1,40.00', 'WH-200,Wire harness,5,9.00', 'CN-1,Connector housing,10,0.50', 'PN-2,Crimp pin,40,0.05', 'BT-300,Hex bolt M6,5,0.10'))
    expect(() => joinParts(flat, 'p', idOf(flat, 'Wire harness'), own, AS_OF)).toThrow("the product's own list already shows all 3 parts beside Wire harness")
  })

  it('a part taken by length has no list, and a part inside itself goes round in a circle', async () => {
    const m = product(await list('reel.csv', 'Part Number,Description,Qty,Unit', 'CB-1,Ribbon cable,300,mm', 'BX-1,Aluminium box,1,', 'LD-2,Cable tie,4,'))
    expect(() => joinParts(m, 'p', idOf(m, 'Ribbon cable'), { list: {} as IntakeResult, pack: 'pieces' }, AS_OF)).toThrow('the product takes Ribbon cable by the mm')
    const a = product(await main()), round = await list('harness.csv', HEAD, 'CN-1,Connector housing,2,0.50', 'WH-200,Wire harness,1,9.00', 'PN-2,Crimp pin,8,0.05'), j = joinParts(a, 'p', idOf(a, 'Wire harness'), { list: round, pack: 'pieces' }, AS_OF)
    const bought = Object.values(j.model.items).find((i) => i.name === 'Wire harness' && i.category !== 'made')!
    expect(() => joinParts(j.model, 'p', bought.id, { list: round, pack: 'pieces' }, AS_OF)).toThrow('go round in a circle')
  })

  it('one number bought by the piece here and by length there stays two parts, never added together', async () => {
    const m = product(await list('a.csv', 'Part Number,Description,Qty,Unit', 'TB-9,Shrink tubing,3,', 'WH-200,Wire harness,2,', 'BX-1,Aluminium box,1,')), own = await list('b.csv', 'Part Number,Description,Qty,Unit', 'TB-9,Shrink tubing,50,mm', 'CN-1,Connector housing,2,', 'PN-2,Crimp pin,8,')
    const j = joinParts(m, 'p', idOf(m, 'Wire harness'), { list: own, pack: 'pieces' }, AS_OF)
    expect(Object.values(j.model.items).filter((i) => i.code === 'TB-9').length).toBe(2)
    expect(() => evaluate(j.model, 'p', AS_OF)).not.toThrow()
  })
})

describe('which list is a part\'s own', () => {
  const x = { id: 'a', name: 'Main board assembly', code: '232-000036', category: 'bought', prices: [], factors: [] } as any, c = (o: Partial<Choice>): Choice => ({ fileId: 'f', file: 'list.csv', name: '', lines: 3, pieces: 3, ...o })
  it('by its number, wherever the list gives it, and never against another number', () => {
    expect(matchOf(x, c({ number: '232-000036' }))).toBe('number')
    expect(matchOf(x, c({ file: '232-000036_main_board.xlsx › BOM.csv' }))).toBe('number')
    expect(matchOf(x, c({ file: '1232-0000367.csv' }))).toBeNull()
    expect(matchOf(x, c({ name: 'Main board assembly' }))).toBe('name')
    expect(matchOf(x, c({ name: 'Main board assembly', number: '232-000099' }))).toBeNull()
  })
  it('a tab of parts that are not fitted, or a record of changes, is never put forward', () => {
    for (const t of ['NM', 'DNP', 'No Mount', 'Not fitted', 'do not populate', 'Unpopulated']) expect(asideOf(`b.xlsx › ${t}.csv`)).toBe('not fitted, by its name')
    for (const t of ['Change log', 'Rev History', 'Revision_History']) expect(asideOf(`b.xlsx › ${t}.csv`)).toBe('a record of changes, by its name')
    for (const t of ['MOUNT', 'Mount_Components', 'BOM', 'Final assembly', 'Change parts']) expect(asideOf(`b.xlsx › ${t}.csv`)).toBeNull()
    expect(matchOf(x, c({ number: '232-000036', aside: 'not fitted, by its name' }))).toBeNull()
  })
})

it('a part is put forward as an assembly by what it is called, not by what it goes with (names from real lists)', () => {
  for (const n of ['CB Power Harness v1.0, TAZ', 'GBC PCBA , OpenCellular, TIP', 'Assy, Rambo Controller w/Switches & Connectors', 'Foam Kit', 'Heater Bed Pad Kit - Keenovo 280 x 280mm 220V 600W(Thermal fuse) + SSR 40A Relay', 'HOT TIGHTENED E3D ASSEMBLY', 'Igus 06 Series Mounting Bracket Set 20mm Inner Width']) expect([n, putTogether(n)]).toEqual([n, true])
  for (const n of ['M3 Set Screw (Grub Screw)', 'Metric Brass Heat-Set Insert for Plastics Tapered, M3-.5 Internal Thread', 'HW, INSERT, THREADED, HEAT SET, 6-32 UNC-2B, BRASS', "NEMA 17 Stepper Motor, Moons'  -  NOT INCLUDING wire harness", 'Stock wires from RAMBo Kit', 'M5 Nylock Nut (Openbuilds kit)', 'Post assembly M5 T-nut', 'Assembly Labor', 'Helical Flexible Shaft Coupling with Set Screw']) expect([n, putTogether(n)]).toEqual([n, false])
})

describe('a sheet of made parts one under another', () => {
  const rows = ['Category,Part #,Description,Qty,Price', 'Fan harness,KT-1,,1,3.10', 'Wire,W-1,Red wire 22 AWG,2,0.50', 'Crimp,C-1,Crimp pin,4,0.02', ',,,,', 'Motor wires,KT-2,,5,1.20', 'Wire,W-2,Black wire 22 AWG,1,0.40', 'Crimp,C-1,Crimp pin,4,0.02', 'Housing,H-1,Four pin housing,1,0.30']
  it('is read as each of them, the amounts being for one', async () => {
    const r = await settle(Buffer.from(rows.join('\n')), 'subs.csv', { inside_amounts: 'for one of it' }), cs = choicesOf('f', { list: r, pack: 'pieces' })
    expect(r.read.apart).toBe(true)
    expect(cs.map((c) => [c.name, c.number, c.lines, c.pieces])).toEqual([['Fan harness', 'KT-1', 2, 6], ['Motor wires', 'KT-2', 3, 6]])
  })
  it("keeps a tool kit's tools, which are what the kit is made of", async () => {
    const r = await settle(Buffer.from([...rows, ',,,,', 'Tool kit,KT-3,,1,6.00', 'Tools,T-1,"Hex key set, 1.5 to 6 mm",1,4.00', 'Tools,T-2,Long nose pliers,1,2.00'].join('\n')), 'subs.csv', { inside_amounts: 'for one of it' })
    expect(choicesOf('f', { list: r, pack: 'pieces' }).at(-1)).toMatchObject({ name: 'Tool kit', lines: 2, pieces: 2 })
  })
  it('is an ordinary list when the lines under a blank row are parts like the rest', async () => {
    const r = await list('plain.csv', 'Category,Part #,Description,Qty,Price', 'Frame,F-1,Steel frame,1,3.10', 'Wire,W-1,Red wire 22 AWG,2,0.50', ',,,,', 'Fan,F-2,Cooling fan,1,4.00', 'Crimp,C-1,Crimp pin,4,0.02')
    expect([r.read.apart, r.read.assemblies]).toEqual([undefined, undefined])
  })
})

it('an amount column for a hundred of the product gives way to the one for one', async () => {
  const r = await list('b.csv', 'Item,Quantity,QTY 100,Reference,Description,Part Number', '1,1,100,A3,Jumper socket,J-1', '2,2,200,"A9,A10",Round standoff,S-2', '3,5,500,"C1,C2,C3,C4,C5",Capacitor 1uF,C-3', '4,,,,Notes on the build,')
  expect([r.roles.Quantity?.value, r.roles['QTY 100']?.value]).toEqual(['quantity', undefined])
})

// ── The real lists ──
const CORPUS = process.env.ANSWERS_CORPUS_DIR ?? path.resolve(process.cwd(), '../corpus')
const tabs = (file: string) => { const buf = readFileSync(path.join(CORPUS, file)), t = workbookTabs(buf, file); return t ? t.map((x: any) => ({ name: `${path.basename(file)} › ${x.sheet}.csv`, buf: Buffer.from(x.csv) })) : [{ name: path.basename(file), buf }] }

describe.skipIf(!existsSync(path.join(CORPUS, 'opencellular-connect1/boards')))('real lists', () => {
  it("Connect-1's five boards: 887 lines and 4,384 pieces join its 275, and no part that is not fitted", async () => {
    const top = tabs('opencellular-connect1/bom.xls').find((t) => / BOM\.csv$/.test(t.name))!
    let m = product(await settle(top.buf, top.name)), lines = 0, pieces = 0
    expect(countOf(m, 'p').pieces).toBe(275)
    const boards = { 'GBC PCBA': ['gbc-3.6', 'Mount_Components', 365, 2098], 'SDR PCBA': ['sdr-asm-1.5', 'MOUNT', 230, 956], 'FE PCBA': ['fe-asm-1.7', 'MOUNT', 211, 1052], 'Sync PCBA': ['sync-asm-1.6', 'MOUNT', 72, 210], 'LED PCBA': ['led-2.2', 'Assembly_BoM', 9, 68] } as const
    const all = (await Promise.all(Object.values(boards).map(async ([file]) => Promise.all(tabs(`opencellular-connect1/boards/${file}.xlsx`).map(async (t) => ({ t, r: await settle(t.buf, t.name, file === 'sync-asm-1.6' ? { odd_rows: 'not a part: 81, 82' } : {}) })))))).flat().filter((x) => x.r.kind.value === 'bom' && x.r.read.lines.length)
    const choices = all.flatMap(({ t, r }) => choicesOf(t.name, { list: r, pack: 'pieces' }))
    // Nothing on the board lists says which board they are of, so nothing is put forward: the five are named, and the person chooses.
    expect(takers(m, 'p', choices).map((x) => [x.name.split(/ ?,| Open/)[0], x.by.length])).toEqual(Object.keys(boards).map((n) => [n, 0]))
    expect(choices.filter((c) => c.aside?.startsWith('not fitted')).map((c) => c.file)).toEqual(['gbc-3.6.xlsx › NM.csv', 'led-2.2.xlsx › No Mount.csv'])
    for (const [name, [file, tab, l, n]] of Object.entries(boards)) {
      const own = all.find((x) => x.t.name === `${file}.xlsx › ${tab}.csv`)!, id = Object.values(m.items).find((i) => i.name.startsWith(name) && i.category === 'made')!.id
      const j = joinParts(m, 'p', id, { list: own.r, pack: 'pieces' }, AS_OF)
      expect([name, j.lines, j.pieces]).toEqual([name, l, n])
      m = j.model; lines += j.lines; pieces += j.pieces
    }
    expect([lines, pieces, countOf(m, 'p').pieces]).toEqual([887, 4384, 4659])
  }, 60_000)

  it("LulzBot's TAZ 4: 18 of 18 sub-assemblies found by number, and five of one wire set taken five times", async () => {
    const [main, sub] = ['Costed BOM', 'Sub-Assemblies'].map((n) => tabs('lulzbot/taz-4.0-TAZ-BOM-Guava.xlsx').find((t) => t.name.includes(n))!)
    // The tool kit stands under "Tools", which the reader takes for the maker's own: the person says it goes with the printer.
    const r = await settle(main.buf, main.name, { odd_rows: 'not a part: 167, 168; a part: 2, 9, 10, 11, 12, 17, 19, 48, 51, 61, 62, 130, 131, 140' }), own = { list: await settle(sub.buf, sub.name, { inside_amounts: 'for one of it' }), pack: 'pieces' }
    let m = product(r)
    const found = takers(m, 'p', choicesOf('s', own)).filter((x) => x.by.length)
    expect(found.length).toBe(18)
    expect(found.every((x) => x.by.length === 1 && x.by[0].on === 'number' && x.by[0].choice.number === x.code)).toBe(true)
    let want = countOf(m, 'p').pieces
    for (const x of found) { const j = joinParts(m, 'p', x.itemId, { ...own, part: x.by[0].choice.part }, AS_OF); want += Number(x.takes) * (j.pieces - 1); m = j.model }
    expect(countOf(m, 'p').pieces).toBe(want)
    expect(found.find((x) => /motor wires/i.test(x.name))!.takes).toBe('5')
  }, 60_000)

  it("Google's Amber: the bigger lists show the boards' parts already, so every match is refused and nothing is counted twice", async () => {
    const dir = path.join(CORPUS, 'google-amber'), all = (await Promise.all(readdirSync(dir).filter((f) => f.endsWith('.xls')).flatMap((f) => tabs(`google-amber/${f}`)).map(async (t) => ({ id: t.name, r: await settle(t.buf, t.name) })))).filter((x) => x.r.kind.value === 'bom' && x.r.read.lines.length)
    let tried = 0
    for (const l of all) {
      const m = product(l.r)
      for (const x of takers(m, 'p', all.filter((o) => o !== l).flatMap((o) => choicesOf(o.id, { list: o.r, pack: 'pieces' })))) for (const b of x.by) {
        tried++
        expect(() => joinParts(m, 'p', x.itemId, { list: all.find((o) => o.id === b.choice.fileId)!.r, pack: 'pieces', part: b.choice.part }, AS_OF)).toThrow('already inside')
      }
    }
    expect(tried).toBe(6)
  }, 60_000)
})
