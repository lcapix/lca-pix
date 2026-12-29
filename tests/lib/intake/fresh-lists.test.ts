/**
 * What 22 parts lists no one had read before showed (docs/testing/v2-sprint/T6-reader-batch.md): headings under a page of
 * words, names under no heading, headings that move, two lists side by side, tools and services among the parts, a unit
 * column that holds no units. The tables are made up, small enough to count by hand.
 */
import { describe, expect, it } from 'vitest'
import { answer, intake, type IntakeContext } from '@/lib/intake'
import { partsListModel } from '@/lib/intake/map'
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
  it('a second source named in a remark leaves the line a part, however it is put', async () => {
    // The first five as Libre Solar and NASA JPL write them on their lists.
    const { r, asked } = await read(table('Reference,Value,Qty,PartNumber,Remarks', 'D1,Diode,2,PMEG10010ELRX,Alternative: Nexperia PMEG10030ELPX', 'Q1,Transistor,8,IPT012N08N5,"100V, >2A, Alternative: HYG012N08NS1TA"', 'D22,Rectifier,1,MURS360,Alternative: Other MURS360', '"U2",Driver,1,PCA9685,"Alternative sellers:\n- rs-online\n- https://example.com/815"', 'J16,Header,3,WM25701,"needs mate, see other page\n\nalternative suppliers: \n- https://example.com/5452096"', 'R1,Resistor,4,RC0402,', 'R2,"Resistor 1k, alternative: Yageo RC0603",5,RC0403,'))
    expect(asked.odd_rows).toBeUndefined()
    expect(lines(r).map(([, n]) => n)).toEqual([2, 8, 1, 1, 3, 4, 5])
    expect(r.read.notes).toContain('a remark names another maker, seller or part that could be bought instead, and what the line itself names is counted: 6 rows: 2 to 6, 8')
  })
  it('a line that is itself the other choice is still asked about', async () => {
    const { asked } = await read(table('Item,Qty,Part number,Remarks', 'Motor,1,MOT-100,', 'Motor B,1,MOT-200,alternative to row 2', 'Belt,1,BLT-100,Alternative', 'Fan,1,FAN-100,Alternative: yes', 'Hub,1,HUB-100,Alternative: see row 2', 'Alternative: steel rail,1,RAL-100,', 'Frame,1,FRM-100,OPTION A. Alternative: FRM-900', 'Bolt,4,BLT-900,'))
    expect(asked.odd_rows).toMatch(/^not a part: 3, 4, 5, 6, 7(;|$)/)
  })
  it('two lines given as alternatives of each other: the first goes in, unless each has its own place on the board', async () => {
    const rows = ['Relay,1,RLY-100,Alternative: RLY-200', 'Fuse,1,FUS-100,', 'Relay,1,RLY-200,Alternative: RLY-100', 'Base,1,BAS-100,']
    const list = table('Item,Qty,Part number,Remarks', ...rows), two = await read(list)
    expect(two.asked.odd_rows).toBe('not a part: 4')
    // Asked, once the columns are confirmed, with the reason.
    const ctx = context(), columns = await intake(list, 'a.csv', ctx)
    answer(ctx, columns, Object.fromEntries(columns.asked.map((q) => [q.code, q.proposed])))
    expect(JSON.stringify((await intake(list, 'a.csv', { ...ctx, kept: new Set() })).asked)).toContain('it and row 2 are given as alternatives, and one of the two goes in')
    const placed = await read(table('Designator,Item,Qty,Part number,Remarks', ...rows.map((x, i) => `K${i + 1},${x}`)))
    expect([placed.asked.odd_rows, lines(placed.r).length]).toEqual([undefined, 4])
  })
  it('a number that stands twice still numbers the lines, and "Pcs" says how many', async () => {
    const rows = ['1,Frame,17.2,6,103.2', '2,Angle,4.66,16,74.56', '3,Rail,8.2,3,24.6', '4,Angle small,2.52,12,30.24', '5,Frame long,19.66,2,39.32', '5,Slot nut,0.53,10,5.3', '6,Plate,184.45,1,184.45', '7,Screw,0.3,10,3', '8,Nut,0.53,24,12.72']
    const { r } = await read(table('Number,Item,Price,Pcs,Total Price', ...rows))
    expect(lines(r).map(([, n]) => n)).toEqual([6, 16, 3, 12, 2, 10, 1, 10, 24])
    expect(r.read.totals).toEqual({ units: 84, amount: 477.39 })
    // By tens, as SAP numbers them, one left out, or the rows sorted another way: still the lines' own numbers, under any such heading.
    const amounts = [6, 16, 3, 12, 2, 10, 1, 11, 24], numbers = [[10, 20, 30, 40, 50, 60, 70, 80, 90], [1, 2, 3, 5, 6, 7, 8, 9, 10], [3, 1, 7, 2, 9, 4, 8, 6, 5]]
    for (const head of ['#', 'Number', 'Item #', 'Position number']) for (const how of ['Pcs', 'Qty', 'Count', 'No. off']) for (const ns of numbers) {
      const { r: one } = await read(table(`${head},Name,${how},Price`, ...ns.map((n, i) => `${n},Part ${'ABCDEFGHI'[i]},${amounts[i]},0.5${i}`)))
      expect([head, how, ns[1], ...lines(one).map(([, n]) => n)]).toEqual([head, how, ns[1], ...amounts])
    }
    // "Number" is how many where nothing else is, and where it numbers no lines.
    expect(lines((await read(table('Component,Number,Unit price', 'Board,1,35', 'Fan,2,4', 'Screw,8,0.1', 'Case,1,12'))).r).map(([, n]) => n)).toEqual([1, 2, 8, 1])
    // Under a heading that says how many, 1, 2, 3 and so on with one twice are amounts.
    expect(lines((await read(table('Part,Qty', ...[1, 2, 3, 4, 5, 5, 6, 7, 8].map((n) => `Part ${'ABCDEFGHI'[n]}${n} plate,${n}`)))).r).map(([, n]) => n)).toEqual([1, 2, 3, 4, 5, 5, 6, 7, 8])
  })
  it('places a line says are not fitted come off its amount, and a line with none left is left out', async () => {
    const flag = (r: { read: { flags: Array<{ code: string; text: string }> } }, code: string) => r.read.flags.find((f) => f.code === code)?.text
    const list = (head: string, a: string, b: string, c: string) => table(`#,Comment,Quantity,Designator,Part Number,Price,Total,${head}`, `1,Capacitor 100n,4,"C1, C2, C3, C4",GRM155,0.10,0.40,${a}`, `2,Resistor 10k,2,"R1, R2",RC0402,0.05,0.10,${b}`, `3,Fan,1,FAN1,MC30060,3,3,${c}`, '4,Diode,2,"D1, D2",1N4148,0.02,0.04,', '5,Chip,1,U1,LM75,1.5,1.5,')
    for (const [head, a, b, c] of [['Assembly Info', 'NF(C2 C4)', '', 'NF(FAN1)'], ['Notes', '"DNP: C2, C4"', '', 'DNP FAN1'], ['Notes', '"C2, C4 not fitted"', '', 'FAN1 (DNP)'], ['DNP', '"C2, C4"', '', 'FAN1'], ['Notes', 'NF(C2-C3)', '', 'FAN1 is not fitted']]) {
      const { r } = await read(list(head, a, b, c))
      expect([a, ...lines(r).map(([name, n]) => [name, n])]).toEqual([a, ['Capacitor 100n', 2], ['Resistor 10k', 2], ['Diode', 2], ['Chip', 1]])
      expect(r.read.lines[0].fields.unit_price).toBe(0.1)
      expect(flag(r, 'some_not_fitted')).toBe('some of its places are marked as not fitted, so those are not counted, on row 2 (4 less 2, so 2)')
      expect(flag(r, 'not_fitted')).toMatch(/on row 4 \(/)
      expect(flag(r, 'total_mismatch') ?? flag(r, 'maybe_not_fitted')).toBeUndefined()
    }
    // Its amount leaves them out already; then one that is neither, and words that make it unsure: used as given, the last two with a word.
    const net = await read(table('Name,Quantity,Designator,Part Number,Notes', 'Capacitor,2,"C1, C2, C3",GRM155,NF(C3)', 'Resistor,9,"R1, R2, R3",RC0402,NF(R3)', 'Diode,2,"D1, D2",1N4148,DNP D2 on the small one', 'Chip,1,U1,LM75,NF(U7)'))
    expect(lines(net.r).map(([, n]) => n)).toEqual([2, 9, 1])
    expect(net.asked.odd_rows).toContain('4')
    expect(flag(net.r, 'maybe_not_fitted')).toContain('row 3 ("NF(R3)")')
  })
  it('"NF" with a cell to itself is asked about on a board, and is a thread or a unit elsewhere', async () => {
    const board = await read(table('Name,Quantity,Designator,Part Number,Assembly', 'Capacitor,2,"C1, C2",GRM155,', 'Resistor,1,R1,RC0402,NF', 'Chip,1,U1,LM75,'))
    expect(lines(board.r).map(([name]) => name)).toEqual(['Capacitor', 'Chip'])
    expect(lines((await read(table('Name,Quantity,Part Number,Note,Price', 'Bolt 1/2,2,B-12,NF,1', 'Nut 1/2,2,N-12,NF,1', 'Plate,1,P-1,,4'))).r)).toHaveLength(3)
  })
  it('a part said to be not fitted at the end of its name, or by "NA" for its value, is asked about', async () => {
    const list = (value: string, pn = '') => table('Quantity,Value,Device,Parts,Part Number', '2,10k,R0402,"R1, R2",', '1,100nF,C0402,C1,', `1,${value},R0603,R3,${pn}`, '1,LM75,SOT23,U1,', '1,BC817,SOT23,Q1,')
    for (const x of ['0R - DNP', '10k DNP', '10k (NF)', '10k - NF', '10k (not fitted)', 'NA', 'NA(10k)', '10k(NA)', '4.7uF (NA)']) expect([x, lines((await read(list(x))).r).length]).toEqual([x, 4])
    for (const [x, pn] of [['NA', 'MC-306'], ['100 NF', ''], ['SS-6466-NF', ''], ['N/A', 'MC-306']]) expect([x, lines((await read(list(x, pn))).r).length]).toEqual([x, 5])
  })
  it('a link of solder is no part, and a part whose drawing name ends in a kind of work is one', async () => {
    const { r } = await read(table('Qty,Value,Device,Parts', '2,10k,R0402,"R1, R2"', '1,100nF,C0402,C1', '1,Closed,SJSJ_1_SMALLER_CLOSE,NAND_E', '1,PC3:Closed/PB8:Opened,SJ2W5,PC3/PB8', '1,Opened(2-3)/Soldered(1-2),SJ_2_SMALL,BAT/BUT1', '1,PWRJ-2mm(YDJ-1134),PWR-JAKPWR_JACK_UNI_MILLING,PWR_JACK', '1,0R(Board_Mounted),R_0R0R(NA),R83', '1,YDJ-1134,PWR-JAKPWR_JACK_ UNI_MILLING,PWR', '1,LM75,SOT23,U1', '1,BC817,SOT23,Q1'))
    expect(lines(r)).toHaveLength(7)
    // Work with a row to itself is still asked about, on a board's list too.
    expect(lines((await read(table('Qty,Value,Device,Parts', '2,10k,R0402,"R1, R2"', '1,100nF,C0402,C1', '1,LM75,SOT23,U1', '1,Laser cutting,,'))).r)).toHaveLength(3)
  })
  it('logos, signs, holes, pads and solder links on a board are proposed as no parts, and a thing with a logo is one', async () => {
    const { r, asked } = await read(table('Id;Designator;Footprint;Quantity;Designation'.replaceAll(';', ','), '1,"R1, R2",R_0402,2,10k', '2,C1,C_0402,1,100nF', '3,U1,SOT23,1,LM75', '4,Logo_OSHW,LOGO_OPENHARDWARE_8x8,1,', '5,CE,CE_Sign,1,CE_Sign', '6,Sign_PB-Free,LOGO_PBFREE,1,', '7,"MH1, MH2",NPTH_2.2mm,2,Mounting_Hole_NPTH', '8,"TP1, TP2",TestPoint:TestPoint_Pad_D1.5mm,2,TestPoint', '9,E1,SJ_1_SMALLER,1,Opened', '10,"R3, R4",R_0402,2,NA/R0402', '11,J1,HN1x10,1,NS(HN1x10)', '12,J2,Logos_Conn,1,Logosconn 4 pin', '13,"D1, D2",SMA,2,SMAJ58A', '14,H1,,1,Front plate with logo', '15,TP3,TestPoint_Loop,1,TestPoint', '16,Q1,SOT23,1,BC817', '17,C2,C_0603,1,1uF', '18,L1,L_0805,1,FB0805', '19,PCB1,,1,"PCB, matte black, white silkscreen, with logo"', '20,SYM1,Symbol:OSHW-Symbol_6.7x6mm_SilkScreen,1,SYM'))
    expect(lines(r).map(([name]) => name)).toEqual(['10k', '100nF', 'LM75', 'Logosconn 4 pin', 'SMAJ58A', 'Front plate with logo', 'TestPoint', 'BC817', '1uF', 'FB0805', 'PCB, matte black, white silkscreen, with logo'])
    expect(asked.odd_rows).toContain('5')
    // An older drawing program's list: its own name for the thing stands under "Part", and is no number to buy it by.
    const old = await read(table('Component,Description,Part,References,Value,Footprint,Quantity Per PCB,PartNumber', '1,Capacitor,C,"C3, C4",100n,C_0603,2,CC0603', '2,Capacitor,C,C2,10n,C_0603,1,CC0604', '3,Libre Solar Logo,LIBRE_SOLAR,LOGO2,LIBRE_SOLAR,LIBRESOLAR_LOGO,1,', '4,Hardware Logo,OPEN_HARDWARE_1,LOGO1,OPEN_HARDWARE_1,OSHW-Logo_5.7x6mm_SilkScreen,1,', '5,Diode,D_Schottky,"D1, D2",SMCJ24A,D_SMC,2,SMCJ24A', '6,Chip,BQ76200,U1,BQ76200,TSSOP-16,1,BQ76200PWR', '7,Test pad,TESTPAD,TP1,TESTPAD,TESTPAD_40-ROUND,1,', '8,Test loop,TP,TP2,5000,TestPoint_Loop,1,5000'))
    expect(lines(old.r)).toHaveLength(5)
    // With a part number on it, a logo is on something bought, and so it is off a board's list.
    expect(lines((await read(table('Item,Qty,Price', 'Logo 3 inch,2,1', 'Frame,1,30', 'Screw M4,8,0.1'))).r)).toHaveLength(3)
  })
  it('"(not needed)" about a rating leaves the part in, and about the part does not', async () => {
    const one = async (remark: string) => lines((await read(table('Reference,Value,Qty,PartNumber,Remarks', `"C4, C7",10n,2,GCM188,"${remark}"`, 'R1,10k,1,RC0603,', 'U1,LM75,1,LM75BTP,'))).r).length
    for (const x of ['100V, X7R 100V (not needed), X7R', 'X7R (not required)', '1% (not necessary)', '0.5 W (not needed)', 'rating not needed']) expect([x, await one(x)]).toEqual([x, 3])
    for (const x of ['not needed', '100V, not needed', 'TL3305A (not needed)', '3.3V regulator (not needed)', '100V (not needed), do not order', 'Not needed to order']) expect([x, await one(x)]).toEqual([x, 2])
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

describe('different parts are never made one by what stands under "Part"', () => {
  /** The parts of the product, each by its name and stock number, with the warnings and the notes. */
  const parts = async (...rows: string[]) => {
    const { r } = await read(table(...rows)), m = partsListModel(r, { pack: 'pieces' }, { id: 'p', name: 'P' })
    return { r, parts: Object.values(m.items).filter((i) => i.category === 'part').map((i) => [i.name, i.code ?? null]), warned: (r.read.flags ?? []).filter((f) => f.code === 'one_number').map((f) => f.text).join(' '), notes: (r.read.notes ?? []).join(' ') }
  }
  const kinds = ['1,C,C1 C2,100nF,2,CC0402-1', '2,C,C3,1uF,1,CC0402-2', '3,C,C4,10uF,1,CC0402-3', '4,R,R1 R2,10k,2,RC0402-1', '5,R,R3,1k,1,RC0402-2', '6,LTC4412,U1,LTC4412,1,LTC4412ES6']

  it('"Part" that says a kind of part gives way to the number beside it', async () => {
    const { r, parts: p, warned, notes } = await parts('Row,Part,References,Value,Quantity,PartNumber', ...kinds)
    expect(p.map(([, code]) => code)).toEqual(['CC0402-1', 'CC0402-2', 'CC0402-3', 'RC0402-1', 'RC0402-2', 'LTC4412ES6'])
    expect([r.read.lines.length, warned]).toEqual([6, ''])
    expect(notes).toContain('"Part" says what kind of part a line is')
  })
  it('and with no number on the list, each line is a part of its own', async () => {
    const { parts: p } = await parts('Row,Part,References,Value,Quantity', ...kinds.map((k) => k.split(',').slice(0, 5).join(',')))
    expect(p).toHaveLength(6)
    expect(p.every(([, code]) => code === null)).toBe(true)
  })
  it('"Part" that holds the numbers is still read as them', async () => {
    const { parts: p } = await parts('Part,Description,Qty', 'A-100,Bracket,2', 'A-101,Plate,1', 'A-102,Pin,4', 'A-100,Bracket,1')
    expect(p.map(([, code]) => code)).toEqual(['A-100', 'A-101', 'A-102'])
  })
  it('a standard or a word shared by different parts is not their number', async () => {
    const { parts: p, notes } = await parts('Part number,Description,Qty', 'GB/T 70.1-2000,Screw M3x8,12', 'GB/T 70.1-2000,Screw M4x20,4', 'NEED,Fan,1', 'NEED,Heater,1', 'X-9,Plate,1')
    expect(p.map(([name]) => name)).toEqual(['Screw M3x8', 'Screw M4x20', 'Fan', 'Heater', 'Plate'])
    expect(p.map(([, code]) => code)).toEqual([null, null, null, null, 'X-9'])
    expect(notes).toMatch(/each line stays a part of its own: rows 2, 3 \(GB\/T 70\.1-2000\), rows 4, 5 \(NEED\)/)
  })
  it('a real number on different values stays one part, and says so', async () => {
    const rows = (second: string) => ['Part number,Description,Value,Qty', 'RC0603-1,Resistor,4R7,1', `RC0603-1,Resistor,${second},14`, 'RC0603-9,Resistor,10k,2']
    const odd = await parts(...rows('1k')), same = await parts(...rows('4R7'))
    expect([odd.parts.length, same.parts.length]).toEqual([2, 2])
    expect(odd.warned).toContain('rows 2, 3 (RC0603-1)')
    expect(same.warned).toBe('')
  })
  it('one stock number cut to different lengths is a part for each length', async () => {
    const { parts: p, r } = await parts('SKU,Description,Qty,Length (mm)', 'HW306,Extrusion 3030,4,420', 'HW306,Extrusion 3030,2,505', 'HW306,Extrusion 3030,1,420', 'HW900,Corner,8,')
    expect(p).toEqual([['Extrusion 3030, 420 mm', 'HW306'], ['Extrusion 3030, 505 mm', 'HW306'], ['Corner', 'HW900']])
    expect(r.read.lines).toHaveLength(4)
  })
})
