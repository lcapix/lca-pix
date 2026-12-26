/**
 * What 22 parts lists no one had read before showed (docs/testing/v2-sprint/T6-reader-batch.md): headings under a page of
 * words, names under no heading, headings that move, two lists side by side, tools and services among the parts, a unit
 * column that holds no units. The tables are made up, small enough to count by hand.
 */
import { describe, expect, it } from 'vitest'
import { answer, intake, type IntakeContext } from '@/lib/intake'
import { groupOut, isCharge, isTool, isWork } from '@/lib/intake/odd'
import { amountIn, partName, told } from '@/lib/intake/parts-list'
import { profile, toTable } from '@/lib/intake/table'
import { proposeKind, proposeRoles } from '@/lib/intake/rules'

const table = (...rows: string[]) => Buffer.from(rows.join('\n'))
const context = (): IntakeContext => {
  const mem = new Map<string, string>()
  return { company: 'c', kept: new Set(), memory: { get: (c, l, q) => mem.get(`${c}|${l}|${q}`), set: (c, l, q, a) => void mem.set(`${c}|${l}|${q}`, a) } }
}
/** Read with every proposal taken, question by question. */
async function read(buf: Buffer) {
  const ctx = context(), asked: Record<string, string> = {}
  for (let i = 0; i < 6; i++) {
    const r = await intake(buf, 'a.csv', { ...ctx, kept: new Set() }), open = r.asked.filter((q) => q.proposed)
    if (!open.length) return { r, asked }
    for (const q of open) asked[q.code.split(':')[0]] = q.proposed
    answer(ctx, r, Object.fromEntries(open.map((q) => [q.code, q.proposed])))
  }
  throw new Error('still asking')
}
const lines = (r: Awaited<ReturnType<typeof read>>['r']) => r.read.lines.map((l) => [told(l.fields.name) || partName(l.fields), l.fields.quantity ?? null, l.fields.quantity_unit ?? 'piece'])
const kind = (buf: Buffer) => { const t = toTable(buf, 'a.csv'), p = profile(t), k = proposeKind(t, p); return { t, k, roles: Object.fromEntries(Object.entries(proposeRoles(t, p, 'bom')).map(([h, x]) => [h, x.value])) } }

describe('where the headings are', () => {
  it('a page of words above the list: the headings are found below it, and the words are kept as said', async () => {
    const page = Array.from({ length: 16 }, (_, i) => (i === 0 ? 'Rover parts,Version 2,,Some Person' : `Note ${i} on how to buy.,,,`))
    const buf = table(...page, 'Item,Description,Price,Quantity', 'Chassis,Frame kit,120,1', 'Wheel,Rubber wheel,4,4', 'Motor,Drive motor,30,2')
    expect(kind(buf).t.headerRow).toBe(17)
    expect(lines((await read(buf)).r)).toEqual([['Chassis', 1, 'piece'], ['Wheel', 4, 'piece'], ['Motor', 2, 'piece']])
  })
  it('headings further down with how many in another column: the lines below them are read by those', async () => {
    const { r } = await read(table('Part,Colour,Qty', 'Base plate,black,1', 'Lid,black,1', 'Foot,grey,4', ',,', 'Qty,Part,Length', '8,M3 screw,12', '2,M5 rod,300', '8,M3 nut,'))
    expect(lines(r)).toEqual([['Base plate', 1, 'piece'], ['Lid', 1, 'piece'], ['Foot', 4, 'piece'], ['M3 screw', 8, 'piece'], ['M5 rod', 2, 'piece'], ['M3 nut', 8, 'piece']])
  })
  it('two lists side by side are not read as one: the person is told what to do', () => {
    const { t, k } = kind(table('Screws,Type,Quantity,,Name,Quantity', 'M2 screw,pan,3,,Case,1', 'M3 screw,pan,12,,Cover,1', 'M4 screw,hex,6,,Arm,2'))
    expect([t.beside, k.value]).toEqual(['Quantity (2)', 'unknown'])
    expect(k.reason).toMatch(/^two lists stand side by side on this sheet .* Put one under the other/)
  })
  it('the names under no heading are the names', async () => {
    const buf = table('Bill of materials,,,,', ',details,quantity,unit price,remarks on where to buy each', 'Capacitor,16V,1,0.4,the cheap one is fine too', 'Diode,3A,2,0.2,any shop has these on the shelf', 'Fan,40 mm,1,3,the quiet one if there is a choice')
    expect(kind(buf).roles['Column 1']).toBe('name')
    expect(lines((await read(buf)).r)).toEqual([['Capacitor', 1, 'piece'], ['Diode', 2, 'piece'], ['Fan', 1, 'piece']])
  })
  it('names that tell the rows apart are the parts\' names, and a remark under "Description" is kept beside them', async () => {
    const { r } = await read(table('Name,Description,Quantity', 'BNC Cable,3 feet for testing.,1', 'microSD Card,We recommend 128Mb and above.,1', '10k resistor,RES SMD 10K OHM,5', 'Rubber feet,Silicon bumper,4'))
    expect(r.read.lines.map((l) => [partName(l.fields), l.fields.details])).toEqual([['BNC Cable', '3 feet for testing.'], ['microSD Card', 'We recommend 128Mb and above.'], ['10k resistor', 'RES SMD 10K OHM'], ['Rubber feet', 'Silicon bumper']])
    // A value ("10uF") tells less than the description beside it, which stays the name.
    const v = await read(table('Name,Description,Quantity,Unit price', '10uF,Tantalum capacitor 16 V,1,0.4', '1K,Thin film resistor,1,0.1', '22pF,Ceramic capacitor,5,0.1', '3V3,Linear regulator,4,0.9'))
    expect(partName(v.r.read.lines[0].fields)).toBe('Tantalum capacitor 16 V')
  })
  it('a two-column list that opens with a name alone: the names alone are its groups', async () => {
    const { r, asked } = await read(table('Component,Quantity', 'Y Axis,', 'Rail,2', 'Cart,4', 'Housing,', 'Panel,6'))
    expect([lines(r), asked.odd_rows]).toEqual([[['Rail', 2, 'piece'], ['Cart', 4, 'piece'], ['Panel', 6, 'piece']], undefined])
  })
})

describe('amounts and units', () => {
  it('pieces of one length are the length in all; a size is no amount', () => {
    expect(['2*800mm', '800mm*4=3200', '16+16+22=54cm', '3 x 1,5 m'].map((x) => amountIn(x))).toEqual([{ n: 1600, unit: 'mm' }, { n: 3200, unit: 'mm' }, { n: 54, unit: 'cm' }, { n: 4.5, unit: 'm' }])
    for (const no of ['810x635x3mm', '1.5x160mm', '800mm*4=3100', 'many (list soon)', '<1ml']) expect([no, amountIn(no)]).toEqual([no, null])
  })
  it('"Units" over amounts is how many, and "gr" is grams', async () => {
    const { r } = await read(table('COMPONENT,UNITS,PRICE,PROVIDER', 'servo,6,30,shop', 'plastic parts,300gr,8,shop', 'profile,2*800mm,10,shop', 'nuts,many (list soon),1,shop'))
    expect(lines(r)).toEqual([['servo', 6, 'piece'], ['plastic parts', 300, 'g'], ['profile', 1600, 'mm'], ['nuts', null, 'piece']])
  })
  it('words under "Unit" that are no unit leave a count of pieces', async () => {
    const { r } = await read(table('Unit,Part Name,Quantity', 'Hand,Palm,1', ',Finger,4', ',Thumb,1', 'Socket,Cup,1', ',Strap,2'))
    expect(lines(r)).toEqual([['Palm', 1, 'piece'], ['Finger', 4, 'piece'], ['Thumb', 1, 'piece'], ['Cup', 1, 'piece'], ['Strap', 2, 'piece']])
    const b = await read(table('Item,Quantity,Unit type,Price', 'Board,13.5,m2,35', 'Spindle,1,Spindle and drive pair,180', 'Legs,1,unknown,200', 'Cable,10,m,5'))
    expect(lines(b.r)).toEqual([['Board', 13.5, 'm2'], ['Spindle', 1, 'piece'], ['Legs', 1, 'piece'], ['Cable', 10, 'm']])
  })
  it('a price times how many, by its heading, is never the price of one', () => {
    expect(kind(table('Item,Name,Required number,Price/Unit * number,Description', '1,Resistor,5,0.04,RES 0 OHM', '2,Capacitor,4,0.40,CAP 10UF', '3,Switch,1,0.60,SWITCH SLIDE')).roles['Price/Unit * number']).toBe('extended_price')
  })
})

describe('rows that are no part of the product', () => {
  it('tools, by their own names; a part whose name holds such a word is a part', () => {
    for (const s of ['Philips screwdriver', 'HEX key 1.5, 2.5, 3mm', 'Soldering iron large chisel tip', 'Allen Key Set, Metric M2-M5', 'Battery drill', 'Chamfer bit', 'M4 tapping bit', '6mm single flute up-cut', 'Destornillador', '10mm reamer']) expect([s, isTool(s)]).toEqual([s, true])
    for (const s of ['Tool holder', 'Hex bolt M5', 'Drill chuck', 'Hammer mechanism spring', 'Socket for allen key', 'Wire', 'Tap valve', 'Torx screw M3', 'Pin', 'Solder', 'Rivet 4 mm', 'Bit holder']) expect([s, isTool(s)]).toEqual([s, false])
  })
  it('work on a part, and what a group says of its lines', () => {
    for (const s of ['lasercut', 'Laser cutting', 'gears keyway machining', '3D printing', 'Corte láser']) expect([s, isWork(s)]).toEqual([s, true])
    for (const s of ['Laser cut plate', '3D printing resin', 'RJ45 jack, SMD, for wave welding', 'Cutting board', 'Milling spindle']) expect([s, isWork(s)]).toEqual([s, false])
    expect(['Tools', 'Alignment Tools', 'Service', 'Alternatives', 'Consumables and Tools', 'Tool changer', 'Electronics'].map(groupOut)).toEqual(['tools', 'tools', 'service', 'alternative', null, null, null])
    expect(['with margin', 'CNC rental', 'Rental', 'Margin 20%', 'Marginal seal'].map(isCharge)).toEqual([true, false, true, true, false])
  })
  it('each is asked about, with what the list says of it', async () => {
    const { r, asked } = await read(table('Type,Item,Qty,Notes', 'Service,gear keyway machining,2,', 'Frame,Tube,4,', 'Drive,3 kW motor,1,', 'Drive,"OR 2,2 kW motor",1,', 'Drive,Scanner,2,do not order for now', 'Drive,Bearing or alternative,4,', 'Drive,Mount base,1,omit for the small frame', 'Drive,Belt,1,', 'Tools,Hammer,,', 'Labour,Assembly by hand,3,'))
    expect(asked.odd_rows).toBe('not a part: 2, 5, 6, 10, 11; a part: 8')
    expect(lines(r)).toEqual([['Tube', 4, 'piece'], ['3 kW motor', 1, 'piece'], ['Bearing or alternative', 4, 'piece'], ['Mount base', 1, 'piece'], ['Belt', 1, 'piece']])
  })
  it('a name alone with no line under it is asked about, and likely a part when it is a code or a size', async () => {
    const { r, asked } = await read(table('Group,Item,Quantity,Note', 'Bars,,,', ',X rail,2,', ',Y rail,2,', ',Z rail,2,', '608ZZ,,,', ',Total,,', 'Belts,,,', ',X belt,1,', ',Y belt,1,'))
    expect(asked.odd_rows).toBe('a part: 6')
    expect(lines(r).filter((l) => l[1] === null).map((l) => l[0])).toEqual(['608ZZ'])
  })
  it('a line others are numbered under is made of them, on a list that is otherwise a plain count', async () => {
    const { r } = await read(table('POS,NAME,UNITS,TYPE', '1,Screw M8,2,STD', '2,Nut M8,4,STD', '3,Beam (2 parts each),2,OWN', '3.1,Beam left,1,OWN', '3.2,Beam right,1,OWN', '4,Side frame,2,OWN'))
    expect(lines(r).map((l) => l[0])).toEqual(['Screw M8', 'Nut M8', 'Beam left', 'Beam right', 'Side frame'])
  })
  it('of several lists on a sheet, the alternatives and the tools stay out of what is proposed', async () => {
    const { asked, r } = await read(table('Bought parts,,', 'Component,Description,QTY', 'Fan,40 mm fan,2', 'Bearing,608 bearing,4', ',,', 'Printed parts,30,', 'Component,Description,QTY', 'Hub top,top of the hub,1', 'Hub base,base of the hub,1', ',,', 'Alternatives,,', 'Component,Description,QTY', 'Fan,40 mm fan from elsewhere,2'))
    expect(asked.lists).toBe('Bought parts + Printed parts')
    expect(lines(r)).toEqual([['Fan', 2, 'piece'], ['Bearing', 4, 'piece'], ['Hub top', 1, 'piece'], ['Hub base', 1, 'piece']])
  })
})

describe('a drawing program\'s list, and one with how each part is made', () => {
  const named = async (...rows: string[]) => lines((await read(table(...rows))).r).map(([name]) => name)

  it('a part is called by its description, never by the material beside it', async () => {
    const rows = ['A-1,"Rail, left",2,6061', 'A-2,"Screw, M4",8,Steel', 'B-1,Visor,1,PC', 'B-2,Pad,2,Foam', 'C-1,Strap,1,Nylon']
    for (const head of ['PART NUMBER,DESCRIPTION,QTY.,MATERIAL', 'Item,Description,Qty,Material']) expect(await named(head, ...rows)).toEqual(['Rail, left', 'Screw, M4', 'Visor', 'Pad', 'Strap'])
  })
  it('a short code beside a description is the part number', async () => {
    const { r } = await read(table('Item,Description,Qty', 'A-1,"Rail, left",2', 'A-2,"Screw, M4",8', 'B-1,Visor,1'))
    expect(r.read.lines.map((l) => l.fields.part_number)).toEqual(['A-1', 'A-2', 'B-1'])
  })
  it('words under "Part" name it, not what it is made of or how', async () => {
    const rows = ['Halo,PLA,1,3D print', 'Tray left,PLA,1,3D print', 'Reflector,Acrylic,2,CNC', 'Ribbon cable,,1,Buy']
    for (const head of ['Part,Material,Qty,Method', 'Part,Material,Qty,Process']) expect(await named(head, ...rows)).toEqual(['Halo', 'Tray left', 'Reflector', 'Ribbon cable'])
  })
  it('a list of materials is still called by them', async () => {
    expect(await named('Material,Description,Qty', 'Birch ply,"sides, 18 mm",2', 'Pine board,shelf,3', 'Felt,under the feet,4', 'Brass rod,handle,1')).toEqual(['Birch ply', 'Pine board', 'Felt', 'Brass rod'])
  })
})
