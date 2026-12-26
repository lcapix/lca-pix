/**
 * What 26 real parts lists do that the reader did not expect (docs/testing/v2-sprint/T6-reader-batch.md): how they name a
 * part, title their sections, number their lines, write an amount and list what is no part. The tables here are made up,
 * small enough to count by hand, one for each kind of thing; the real lists are measured outside the repository.
 */
import * as XLSX from 'xlsx'
import { describe, expect, it } from 'vitest'
import { answer, intake, type IntakeContext } from '@/lib/intake'
import { acrossTabs } from '@/lib/intake/across'
import { partsListModel } from '@/lib/intake/map'
import { profile, readRows, toTable, workbookTabs } from '@/lib/intake/table'
import { proposeKind, proposeRoles } from '@/lib/intake/rules'
import { addFile, fileStage, fileState } from '@/lib/workspace/files'
import type { Workspace, WsFile } from '@/lib/workspace/types'

const context = (): IntakeContext => {
  const mem = new Map<string, string>()
  return { company: 'c', kept: new Set(), memory: { get: (c, l, q) => mem.get(`${c}|${l}|${q}`), set: (c, l, q, a) => void mem.set(`${c}|${l}|${q}`, a) } }
}
const table = (...rows: string[]) => Buffer.from(rows.join('\n'))
const see = (buf: Buffer, name = 'a.csv') => {
  const t = toTable(buf, name), ps = profile(t), kind = proposeKind(t, ps)
  return { kind: kind.value, sure: kind.sure, roles: Object.fromEntries(Object.entries(proposeRoles(t, ps, 'bom')).map(([h, p]) => [p.value, h])) }
}
/** Read with the columns the app proposes, and with an answer to the question about several lists, if one is given. */
async function read(buf: Buffer, name = 'a.csv', lists?: string) {
  const ctx = context(), first = await intake(buf, name, ctx)
  expect([first.kind.value, first.status]).toEqual(['bom', 'held'])
  answer(ctx, first, { confirm_columns: first.asked[0].proposed })
  const second = await intake(buf, name, { ...ctx, kept: new Set() }), q = second.asked.find((x) => x.code.startsWith('lists'))
  if (!lists) return second
  answer(ctx, second, { [q!.code]: lists })
  return intake(buf, name, { ...ctx, kept: new Set() })
}
type Reading = Awaited<ReturnType<typeof read>>
const named = (r: Reading) => partsListModel(r, { pack: 'pieces' }, { id: 'p', name: 'P' })
/** Every line as the product has it: what it is called, how many (each group's own count multiplied in), its group. */
const lines = (r: Reading) => {
  const m = named(r), out: Array<[string, string | null, string]> = []
  const top = m.recipes['p-v1'].operations[0].inputs
  for (const i of top) {
    const made = m.recipes[`${i.itemId}-v1`]
    if (made) for (const x of made.operations[0].inputs) out.push([x.label, x.quantity, made.operations[0].group ?? ''])
    else out.push([i.label, i.quantity, ''])
  }
  return out
}
const flag = (r: Reading, code: string) => r.read.flags.find((f) => f.code === code)?.text
const book = (sheets: Record<string, unknown[][]>, origin = 'A1') => {
  const wb = XLSX.utils.book_new()
  for (const [n, rows] of Object.entries(sheets)) { const ws = {} as XLSX.WorkSheet; XLSX.utils.sheet_add_aoa(ws, rows, { origin }); XLSX.utils.book_append_sheet(wb, ws, n) }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}

describe('what a part is called', () => {
  it('is never its maker, its seller, its footprint, its sort or a note on what is still to settle', () => {
    const r = see(table('Designator,Footprint,Quantity,Value,Manufacturer Name,Category,Notes to settle', '"C1, C2",C_0603_1608Metric_Pad,2,100nF,Murata Electronics Company,Passive,is this one still made?', 'R1,R_0603_1608Metric_Pad,1,10k,Yageo Corporation Limited,Passive,ask the maker', 'U1,SOIC-8_3.9x4.9mm_P1.27mm,1,LM358,Texas Instruments Inc,Active,none at all here'))
    expect([r.roles.name, r.roles.description, r.roles.reference_designators, r.roles.quantity]).toEqual(['Value', undefined, 'Designator', 'Quantity'])
  })

  it('is its name, not what its description adds, where a column says it names the part', async () => {
    const r = await read(table('Part Name,Quantity,Drawing,Description', 'Side plate,2,A-01,6061 aluminium', 'Top plate,1,A-02,6061 aluminium', 'Leg,4,A-03,Printed in PLA', 'Foot,4,A-04,Printed in PLA'))
    expect(lines(r)).toEqual([['Side plate', '2', ''], ['Top plate', '1', ''], ['Leg', '4', ''], ['Foot', '4', '']])
    // The description is not lost: it stays with the line, and where it names a material the part keeps it.
    expect(r.read.lines.map((l) => l.fields.details)).toEqual(['6061 aluminium', '6061 aluminium', 'Printed in PLA', 'Printed in PLA'])
    expect(Object.values(named(r).items).find((i) => i.name === 'Side plate')?.material).toBe('6061 aluminium')
  })

  it('is not a code under a column headed "Ref.", and is the words under one headed "Reference" when no marks are there', () => {
    const board = see(table('Reference,Value,Quantity,Ref.,Price', '"C1, C2",47uF,2,711-1084,0.10', 'U1,L7812,1,298-8542,0.18', 'D1,1N4148,1,436-7341,0.02'))
    expect([board.roles.reference_designators, board.roles.name]).toEqual(['Reference', 'Value'])
    const rest = see(table('Reference,Value,Quantity,Unit price', 'Line switch,,1,0.40', 'Red banana plug,,2,0.34', 'Mains transformer,858251,1,27.49'))
    expect([rest.kind, rest.roles.name, rest.roles.quantity, rest.roles.reference_designators]).toEqual(['bom', 'Reference', 'Quantity', undefined])
  })

  it('is not a word on who may buy it or who sends it', async () => {
    const r = await read(table('Item,Qty,Stock Name,Board Locations', '1,1,PART TO BE FREE ISSUED BY END CUSTOMER,J4', '2,2,PIN HEADER 2 WAY,"J1, J2"', '3,1,"MCU, 8 BIT",U1'))
    expect(lines(r).map((l) => l[0])).toEqual(['J4', 'PIN HEADER 2 WAY', 'MCU, 8 BIT'])
  })
})

describe('how many', () => {
  it('an amount with a sign round it, or added up in its cell, is read and said; one that is a range is not known', async () => {
    const r = await read(table('Part,Quantity', 'Screw,~85', 'Bearing,1*', 'Magnet,1+1', 'Glue,1+', 'Barb,2-4', 'Plate,3'))
    expect(lines(r)).toEqual([['Screw', '85', ''], ['Bearing', '1', ''], ['Magnet', '2', ''], ['Glue', null, ''], ['Barb', null, ''], ['Plate', '3', '']])
    expect(r.read.totals.units).toBe(91) // 85 + 1 + 2 + 3
    expect(flag(r, 'read_as')).toBe('an amount written with a sign round it or added up in its cell, read as a plain number: check it, on row 2 ("~85" as 85), row 3 ("1*" as 1), row 4 ("1+1" as 2)')
    expect(flag(r, 'no_quantity')).toBe('no amount in the file, so kept in the product as not known, and not counted, on row 5 ("1+"), row 6 ("2-4")')
  })

  it('is read from headings and units in another language, and a set is not a length', async () => {
    const r = await read(table('id,item_pt,item_en,quantidade,unidade', '1,Garrafão,Glass carboy,1,un', '2,Mangueira,Silicone tubing,3,m', '3,Fio e conectores,Wire and connectors,1,conjunto', '4,Parafuso,Screw,8,un'))
    expect(lines(r).map((l) => l[1])).toEqual(['1', '3', '1', '8'])
    expect(r.read.totals.units).toBe(9) // the carboy and 8 screws
    expect(r.read.notes?.[0]).toBe('2 lines are in their own unit, so not in the count of parts: a.csv row 3 (3 m), a.csv row 4 (1 conjunto)')
    const sets = await read(table('Part Name,Quantity', 'Side panels,1 set', 'Belt,2 m', 'Screw,4'))
    expect(sets.read.notes?.[0]).toBe('2 lines are in their own unit, so not in the count of parts: a.csv row 2 (1 set), a.csv row 3 (2 m)')
  })

  it('a power meter is one meter, not a length of one', async () => {
    const r = await read(table('Part Name,Quantity', 'Power meter,1', 'Rubber feet,4', 'Aluminium extrusion mm,350'))
    expect(lines(r).map((l) => l[1])).toEqual(['1', '4', '350'])
    expect(r.read.totals.units).toBe(5) // the extrusion is 350 mm of it
  })

  it('a shop\'s own quantity, filled on some lines only, is not how many go into one: the marks are counted, and it is said', async () => {
    const r = await read(table('Ref,Value,DigiKey Quantity,DigiKey PN', 'R1,10k,3,P10KGCT-ND', 'R2,10k,,', 'R3,10k,,', 'C1,100nF,10,490-1532-1-ND', 'U1,LM358,1,296-1395-5-ND'))
    expect(lines(r).map((l) => l[1])).toEqual(['1', '1', '1', '1', '1'])
    expect(r.read.notes).toContain('no quantity column: 5 lines counted one part for each reference designator in "Ref"')
  })

  it('an amount that is not the number of places the line names is said', async () => {
    const r = await read(table('Designator,Value,Quantity', '"C1, C2",100nF,2', 'R1-R4,10k,4', 'U1,LM358,1', '"D1, D2, D3",1N4148,2', 'J1,Header,1'))
    expect(lines(r).map((l) => l[1])).toEqual(['2', '4', '1', '2', '1'])
    expect(flag(r, 'places_do_not_tie')).toBe('the amount is not the number of places the line names, and the amount is used: check it, on row 5 (2 for 3 places)')
  })
})

describe('titles and parts', () => {
  /** Titles in a column of their own, one alone on its row and one beside its first part; a part with nothing beside it. */
  const FRAME = table('Section,Part Name,Quantity,Drawing', 'Base,Side plate,2,A-01', ',Foot,4,A-02', ',Bracket,4,A-03', 'Head,,,', ',Clamp,1,B-01', ',Printed holder,,', ',Lens,1,B-02', ',Cover,1,B-03')

  it('a name with nothing beside it is a part whose amount is not known, where titles have a column of their own', async () => {
    const r = await read(FRAME)
    expect(lines(r)).toEqual([
      ['Side plate', '2', 'Base'], ['Foot', '4', 'Base'], ['Bracket', '4', 'Base'],
      ['Clamp', '1', 'Head'], ['Printed holder', null, 'Head'], ['Lens', '1', 'Head'], ['Cover', '1', 'Head'],
    ])
    expect(flag(r, 'no_quantity')).toBe('no amount in the file, so kept in the product as not known, and not counted, on row 7')
  })

  it('a title in capitals in the column of names is still a title', async () => {
    const r = await read(table('Description,Qty,Part Number', 'MAIN BOARD,,', 'Resistor 10k,4,R-10K', 'Capacitor 1uF,2,C-1U', 'SOCKET BOARD,,', 'Socket,1,S-1', 'Resistor 1k,1,R-1K'))
    expect(lines(r)).toEqual([['Resistor 10k', '4', 'MAIN BOARD'], ['Capacitor 1uF', '2', 'MAIN BOARD'], ['Socket', '1', 'SOCKET BOARD'], ['Resistor 1k', '1', 'SOCKET BOARD']])
  })

  it('a line others are numbered under is made of them, and is not a part beside them', async () => {
    const r = await read(table('Number,Label,Qty', '1,Arm,1', '1.1,M3 screw,4', '1.2,Bracket,1', '2,Base,1', '2.1,M3 nut,4', '2.2,Foot,4'))
    expect(lines(r)).toEqual([['M3 screw', '4', 'Arm'], ['Bracket', '1', 'Arm'], ['M3 nut', '4', 'Base'], ['Foot', '4', 'Base']])
    expect(flag(r, 'made_of')).toBe('made of the lines numbered under it, so counted by those and not as a part beside them, on row 2 (Arm), row 5 (Base)')
  })

  it('a sheet that starts below its first row keeps each row\'s own number', async () => {
    const r = await read(book({ Parts: [['Part', 'Quantity', 'Material'], ['Screw', 4, 'Steel'], ['Plate', 1, 'Steel']] }, 'B3'), 'a.xlsx')
    expect(r.read.lines.map((l) => l.ref)).toEqual(['a.xlsx row 4', 'a.xlsx row 5'])
  })

  it('a row of shop names over the headings is not the headings', async () => {
    const r = await read(table(',,,Shop A,,Shop B,', 'Reference,Value,Quantity,Order code,Unit price,Order code,Unit price', '"C1, C2",47uF,2,711-1084,0.10,,', 'U1,L7812,1,298-8542,0.18,,'))
    expect(lines(r)).toEqual([['47uF', '2', ''], ['L7812', '1', '']])
    expect(r.read.lines.map((l) => l.ref)).toEqual(['a.csv row 3', 'a.csv row 4'])
  })
})

describe('what is on the list and is no part', () => {
  it('a part not fitted is left out and named, by a cell or by a column; one that only begins so is counted and said', async () => {
    const r = await read(table('Designator,Value,Quantity,Comment', 'R1,10k,1,', 'R2,0R,1,DNP', 'C1,Unmounted 100nF,1,', 'U1,LM358,1,'))
    expect(lines(r).map((l) => l[0])).toEqual(['10k', 'Unmounted 100nF', 'LM358'])
    expect(flag(r, 'not_fitted')).toBe('marked as not fitted, so left out of the product, on row 3 ("DNP")')
    expect(flag(r, 'maybe_not_fitted')).toBe('said to be not fitted, yet given with an amount, so counted: check it, on row 4 ("Unmounted 100nF")')
    const col = await read(table('Reference,Value,Qty,DNP', 'R1,10k,1,', 'R2,0R,1,DNP', 'U1,LM358,1,'))
    expect(lines(col).map((l) => l[0])).toEqual(['10k', 'LM358'])
  })

  it('a total with no word beside it, and a note under the list, are no parts', async () => {
    const rows = ['#,Designator,Value,Quantity', '1,"C1, C2",100nF,2', '2,"R1, R2, R3",10k,3', '3,U1,LM358,1', '4,J1,Header,1', '5,D1,1N4148,1', ',,,8', ',,The LED is made by another firm now,']
    const r = await read(table(...rows))
    expect(lines(r)).toEqual([['100nF', '2', ''], ['10k', '3', ''], ['LM358', '1', ''], ['Header', '1', ''], ['1N4148', '1', '']])
    expect(r.read.totals.units).toBe(8)
    expect(r.read.notes).toContain('left out, a total and not a part: row 7')
    expect([flag(r, 'beside') ?? '', ...(r.read.notes ?? [])].join(' ')).toMatch(/row 8/)
  })

  it('a hole in the board, one of two choices and two parts in one place are counted and said', async () => {
    const r = await read(table('Designator,Value,Quantity,Part Number', 'H1,MountingHole,1,', 'R1,10k,1,A-1', 'R2,160k + 560k in parallel,1,A-2', 'D1,LED driver (alternative),1,A-3', 'U1,LM358,1,A-4'))
    expect(lines(r)).toHaveLength(5)
    expect(flag(r, 'on_the_board')).toMatch(/on row 2$/)
    expect(flag(r, 'two_in_one')).toMatch(/on row 4 \("160k \+ 560k in parallel"\)$/)
    expect(flag(r, 'choice')).toMatch(/on row 5 \(LED driver \(alternative\)\)$/)
  })
})

describe('several lists', () => {
  /** Two versions of one product on a sheet: 3 and 3 lines, two parts in both. */
  const TWO = table('Version with a printed case,,,', 'Component,Number,Designator,Unit price', 'Pi board,1,U1,35', 'Fan,2,F1,4', 'Printed case,1,,2', ',,,', 'Version with bought parts,,,', 'Component,Number,Designator,Unit price', 'Pi board,1,U1,35', 'Fan,2,F1,4', 'Bought case,1,,12')

  it('one under another, each with its own headings, are asked about, and one is proposed when they share parts', async () => {
    const r = await read(TWO), q = r.asked.find((x) => x.code.startsWith('lists'))!
    expect(q.text).toBe('This sheet holds 2 lists, each with its own headings: "Version with a printed case" (3 lines), "Version with bought parts" (3 lines). Do they all go into one product, or is it one of them?')
    expect(q.proposed).toBe('Version with a printed case')
  })

  it('the one a person names is read alone, and all of them when they say so', async () => {
    const one = await read(TWO, 'a.csv', 'version with bought parts')
    expect(lines(one).map((l) => [l[0], l[1]])).toEqual([['Pi board', '1'], ['Fan', '2'], ['Bought case', '1']])
    expect(one.asked).toEqual([])
    expect(one.read.totals).toEqual({ units: 4, amount: 55 }) // 35 + 2 x 4 + 12
    expect(one.read.notes).toContain('only the list "Version with bought parts" is read, as the person said: 3 lines of the other are left out')
    const all = await read(TWO, 'a.csv', 'all of them')
    expect([all.read.lines.length, all.asked.length, all.read.totals.units]).toEqual([6, 0, 8])
  })

  it('an answer that is no list\'s title is asked again, and counts nothing in silence', async () => {
    const r = await read(TWO, 'a.csv', 'the third one')
    expect(r.asked).toHaveLength(1)
    expect(flag(r, 'answer_not_read')).toBe('"the third one" is not the title of a list on this sheet, so it is asked again')
  })

  it('two boards of one product, with few parts in common, are proposed together', async () => {
    const r = await read(table('Main board,,', 'Component,Number,Designator', 'Pi board,1,U1', 'Fan,2,F1', 'Case,1,', 'Power board,,', 'Component,Number,Designator', 'Fuse,1,F9', 'Coil,2,L1', 'Relay,1,K1'))
    expect(r.asked.find((x) => x.code.startsWith('lists'))?.proposed).toBe('all of them')
  })

  it('a line with the name of another tab says so: that tab lists what it is made of', async () => {
    const arm = await read(table('Part,Quantity', 'Pump Plates,2', 'Screw,4', 'Leg,3'), 'Arm.xlsx › Arm.csv'), plate = await read(table('Part,Quantity', 'Nut,4', 'Sheet,1', 'Seal,1'), 'Arm.xlsx › Pump Plate.csv')
    acrossTabs([{ name: 'Arm.xlsx › Arm.csv', result: arm }, { name: 'Arm.xlsx › Pump Plate.csv', result: plate }], () => undefined)
    expect(flag(arm, 'on_another_tab')).toBe('made of parts that another tab lists, and counted here as one part: add its parts, or make it a product of its own, on row 2 (Pump Plates, on the tab "Pump Plate")')
    expect(flag(plate, 'on_another_tab')).toBeUndefined()
  })
})

describe('a list with no amounts at all', () => {
  const NONE = table('Part Name,Overall Quantity', 'M3 screw,', 'M3 nut,', 'Heat insert,')
  it('says that it names parts and gives no amount, and offers no product', async () => {
    const ctx = context(), first = await intake(NONE, 'a.csv', ctx)
    answer(ctx, first, { confirm_columns: JSON.stringify({ kind: 'bom', roles: { 'Part Name': 'name', 'Overall Quantity': 'quantity' } }) })
    const r = await intake(NONE, 'a.csv', { ...ctx, kept: new Set() })
    expect(r.read.lines).toEqual([])
    expect(flag(r, 'no_amounts')).toBe('"Overall Quantity" has no amount on any row, so nothing is read from this list: it names 3 parts, with no amount for any of them')
    const file = { id: 'f1', name: 'a.csv', result: r, usedBy: [], answers: {} } as unknown as WsFile
    expect(fileState(file)).toBe('nothing read')
    expect(fileStage({ files: [file], products: [], site: {} } as unknown as Workspace, file)).toEqual({ stage: 'received', said: 'kept; no row on it gives an amount, so no product can be made from it' })
  })
})

describe('a list is known by its own words', () => {
  it('"Qty per unit", or names of common parts, make a parts list; stock, sales and plain counts do not', () => {
    expect(see(table('Description,Quantity per Unit,Supplier', 'Clear acrylic,2,A', 'Epoxy,1,B', 'Magnet,8,B')).kind).toBe('bom')
    expect(see(table('Number,Label,Qty', '1,M3 screw,4', '2,M3 nut,4', '3,Top cover,1')).kind).toBe('bom')
    expect(see(table('Name,Count', 'Alice,3', 'Bob,4', 'Carol,1')).kind).toBe('unknown')
    expect(see(table('Bezeichnung,Anzahl,Preis', 'Kabel,2,3.50', 'Stecker,4,1.20', 'Etikett,1,0.05')).kind).toBe('unknown')
    expect(see(table('Screw,On hand,Reorder', 'M3 screw,400,100', 'M4 screw,20,100', 'M5 screw,8,50')).kind).not.toBe('bom')
  })
})

describe('what 40 more real lists showed', () => {
  it('headings in another language are headings, and "Partnummer" over the numbers is no part of the list', async () => {
    const r = await read(table('Total quantity parts,34', '', 'Partnummer,,,Naam,,partnummer,Quantity', '1089,A2P,A,Right side,S1089,B1089,1', '1092,A2P,A,Left side,S1092,B1092,1', '1099,A1P,A,Flat cable,S1099,B1099,2', '1202,Z1P,A,M3 screw,,,6'))
    expect(lines(r)).toEqual([['Right side', '1', ''], ['Left side', '1', ''], ['Flat cable', '2', ''], ['M3 screw', '6', '']])
  })
  it('the headings again in other words, under the same columns, are no part', async () => {
    const r = await read(table('Qty,Description,Value,Tolerance,Designator,Supplier,Manufacturer', 'Quantity,Description,Value,#Column Name Error:Tolerance,Designator,Supplier 1,Manufacturer 1', '3,Regulator,,,"U1, U2, U9",Digi-Key,TI', '1,Flash memory,,,U8,Digi-Key,Micron', '2,Blue LED,,,"D1, D2",Digi-Key,Lite-On'))
    expect(lines(r)).toEqual([['Regulator', '3', ''], ['Flash memory', '1', ''], ['Blue LED', '2', '']])
    expect(r.read.flags).toEqual([])
  })
  it('a "Unit QTY" of 1 on every line is not how many, when "QTY" beside it varies', async () => {
    const r = await read(table('Item,Part Number,Unit QTY,QTY,Title', '1,MKS-02,1,3,Extrusion', '2,SM-S01,1,3,Mounting plate', '3,SM-H04,1,20,M5 nut', '4,SM-H08,1,16,M5 screw'))
    expect(lines(r)).toEqual([['Extrusion', '3', ''], ['Mounting plate', '3', ''], ['M5 nut', '20', ''], ['M5 screw', '16', '']])
  })
  it('a board program’s "Parts" are marks whatever they say, and its "Value" is the name', () => {
    const r = see(table('Qty,Value,Parts,Device,Package,Description', '5,BLUE,"0, 1, 2, 3, ON",LED0603,LED-0603,LEDs', '1,AP1509,5VREG,AP1509SO,SO08,Buck converter', '6,JST_SH_6,"ADC, GP0, GP1, GPS, S1.1, S1.2",JST_SH_6,JST_SH_6,', '2,100nF,"C1, C2",C-0603,0603,Capacitor'))
    expect([r.roles.reference_designators, r.roles.name, r.roles.description, r.roles.quantity]).toEqual(['Parts', 'Value', 'Description', 'Qty'])
  })
  it('a word among the marks is what that part is called', async () => {
    const r = await read(table('Qty,Part,Value,Package,Order Code', '3,"R1, R2, R3",4.7K,R0603,', '1,R4,10k Pot,3-pin,850-9643', '1,C1,0.1uF,C0603,', '1,U1,PCF8574T,SOIC16,517-0671', '4,Screws,20mm screw,counter sunk,33-2960', '4,Nut,M3,Locking,33-4402'))
    expect(lines(r)).toEqual([['4.7K', '3', ''], ['10k Pot', '1', ''], ['0.1uF', '1', ''], ['PCF8574T', '1', ''], ['Screws', '4', ''], ['Nut', '4', '']])
  })
  it('lines under "NOT MOUNTED", or marked so in German, are left out and named; a count of the lines alone on its row is no part', async () => {
    const r = await read(table('Item,Reference,Part,Description', '1,C7,100n,Capacitor 100nF', '2,U4,TPS62748,Regulator', ',,2,', 'MECHANICAL,,,', '3,ASS1,KNOB,Screw 2.5x4', '4,OBJ1,9774,Spacer 5.1x2.5', ',,2,', 'NOT MOUNTED,,,', '5,C113,NU,Capacitor 100uF', '6,R323,NU,Resistor 0402'))
    expect(lines(r)).toEqual([['Capacitor 100nF', '1', ''], ['Regulator', '1', ''], ['Screw 2.5x4', '1', 'MECHANICAL'], ['Spacer 5.1x2.5', '1', 'MECHANICAL']])
    expect(flag(r, 'not_fitted')).toBe('marked as not fitted, so left out of the product, on row 10 (Capacitor 100uF), under "NOT MOUNTED", row 11 (Resistor 0402), under "NOT MOUNTED"')
    expect(r.read.notes).toContain('left out, a total and not a part: rows 4, 8')
    const de = await read(table('ID,Quantity,Designator,Bezeichnung,Comment', '1,3,"C1, C4, C7",4.7uF,', '2,1,U3,DF5A5.6JE,', '3,1,U4,ATECC608A,nicht bestücken!'))
    expect(lines(de)).toEqual([['4.7uF', '3', ''], ['DF5A5.6JE', '1', '']])
    expect(flag(de, 'not_fitted')).toBe('marked as not fitted, so left out of the product, on row 4 ("nicht bestücken!")')
  })
  it('a value written as NA(...) is counted, and the person is told to check it', async () => {
    const r = await read(table('Qty,Value,Device,Parts', '2,22R,R_0402,"R9, R11"', '1,AXP209,AXP209,U12', '5,NA(22uF/6.3V),C_0603,"C54, C112, C141, C191, C192"'))
    expect(lines(r).map((x) => x[1])).toEqual(['2', '1', '5'])
    expect(flag(r, 'maybe_not_fitted')).toBe('said to be not fitted, yet given with an amount, so counted: check it, on row 4 ("NA(22uF/6.3V)")')
  })
  it('"n.a." and words on what to look for are no part number: the parts stay apart', async () => {
    const r = await read(table('Designator,Quantity,Designation,Digikey Part Number', 'JP1,1,JUMPER,n.a.', 'P1,1,CONN_4,n.a.', '"C3, C7",2,0.1uF,"No tantalum, tolerance 20%, temperature -20 to +70"', '"C1, C2",2,27pF,"No tantalum, tolerance 20%, temperature -20 to +70"', 'U1,1,STM32F103TB,497-11534-ND'))
    const m = named(r)
    expect(m.recipes['p-v1'].operations[0].inputs.map((i) => m.items[i.itemId].name)).toEqual(['JUMPER', 'CONN_4', '0.1uF', '27pF', 'STM32F103TB'])
    expect(flag(r, 'one_number')).toBeUndefined()
  })
  it('one real number on parts of different names is one part, and the person is told; "10kΩ" and "10 k" are one name', async () => {
    const r = await read(table('Part Number,Quantity,Description', '10-BRF-05,1,Back right foot', '10-BRF-05,1,Back left foot', '02-RMS-05,2,Motor spacer', 'C25744,3,10kΩ', 'C25744,2,10 k'))
    expect(Object.values(named(r).items).filter((i) => i.category === 'part').length).toBe(3)
    expect(flag(r, 'one_number')).toBe('one part number on parts of different names, so read as one part with one weight and one price: check it, on rows 2, 3 (10-BRF-05)')
    // The same short name, or a long name that only adds its maker: one part, and nothing to say.
    const same = await read(table('Part Number,Quantity,Short name,Long name', '1116-24,2,3x5 grid plate,Grid Plate (3 x 5 Hole) - Maker', '1116-24,1,3x5 grid plate,Grid Plate (3 x 5 Hole)', '2000-08,4,Screw,M4 screw 8 mm'))
    expect(flag(same, 'one_number')).toBeUndefined()
  })
  it('"Total Qty." is the list’s own total; who approved it, under it, is no part; and a total that does not tie is said', async () => {
    const rows = ['Description,Designator,Value,Quantity,Footprint', 'Zener diode,D4,5.6V,1,SOD-123', 'USB socket,J2,,1,MOLEX', 'Header,"P5, P6",,2,JST', ',,Total Qty.,4,', ',,APPROVALS,,', 'REF. DRAWING:,,Dept.,Name,Signature', 'N/A,,Production,Juan V.,']
    const r = await read(table(...rows))
    expect(lines(r)).toEqual([['5.6V', '1', ''], ['USB socket', '1', ''], ['Header', '2', '']])
    expect([r.read.notes?.some((n) => n === 'left out, a total and not a part: row 5'), flag(r, 'total_off')]).toEqual([true, undefined])
    const off = await read(table('Part #,Qty,Description', '1,6,Screw', '2,6,Nut', '3,22,Washer', 'Total,12,'))
    // 6 + 6 + 22 = 34
    expect(lines(off).length).toBe(3)
    expect(flag(off, 'total_off')).toBe("the list's own total on row 5 says 12, and the lines above it come to 34: the lines are used, check them")
  })
  it('a column of "Yes" is no assembly', () => {
    expect(see(table('Name,Designator,Quantity,LCSC Assembly', 'Header,IO1,1,', 'Driver,"U2, U3",2,Yes', '47uF,C3,1,Yes', '100nF,"C1, C2",2,')).roles.group).toBeUndefined()
  })
  it('an old .xls with no wrapper is read, though its sheet claims every row there is', () => {
    const wb = XLSX.utils.book_new(), ws = XLSX.utils.aoa_to_sheet([['Designator', 'Quantity', 'Comment'], ['"C1, C2"', 2, '22pF'], ['R1', 1, '10k']])
    ws['!ref'] = 'A1:C16384'
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1')
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'biff4' as XLSX.BookType }) as Buffer
    expect(buf.subarray(0, 2)).toEqual(Buffer.from([0x09, 0x04]))
    const t = toTable(buf, 'old.xls')
    expect([t.headers, t.rows.length]).toEqual([['Designator', 'Quantity', 'Comment'], 2])
  })
  it('a sheet the file hides is said to be hidden, in an .xlsx and an .ods, and never read in place of one a person sees', () => {
    const wb = XLSX.utils.book_new(), add = (name: string, ...rows: unknown[][]) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name)
    add('Old', ['Part', 'Quantity'], ['Nail', 9]); add('Parts', ['Part', 'Quantity'], ['Screw', 4], ['Nut', 4]); add('Spares', ['Part', 'Quantity'], ['Clip', 2])
    const told = (buf: Buffer, name: string) => workbookTabs(buf, name)!.map((t) => [t.sheet, t.hidden])
    expect(told(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }), 'a.xlsx')).toEqual([['Old', false], ['Parts', false], ['Spares', false]])
    wb.Workbook = { Sheets: [{ Hidden: 1 }, {}, {}] }
    const xlsx = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
    expect(told(xlsx, 'a.xlsx')).toEqual([['Old', true], ['Parts', false], ['Spares', false]])
    expect(readRows(xlsx, 'a.xlsx').sheet).toBe('Parts')
    // An .ods hides a sheet by the style the sheet names: "ta1" here is shown and "off" is not.
    const zip = XLSX.CFB.read(XLSX.write(wb, { type: 'buffer', bookType: 'ods' }), { type: 'buffer' }), part = XLSX.CFB.find(zip, 'content.xml')!
    const xml = Buffer.from(part.content as Uint8Array).toString('utf8')
    expect(xml).toContain('<table:table table:name="Old" table:style-name="ta1">')
    const off = xml.replace('<office:automatic-styles>', '<office:automatic-styles><style:style style:name="off" style:family="table"><style:table-properties table:display="false"/></style:style>').replace('table:name="Old" table:style-name="ta1"', 'table:name="Old" table:style-name="off"')
    part.content = Buffer.from(off); part.size = Buffer.from(off).length
    const ods = Buffer.from(XLSX.CFB.write(zip, { type: 'buffer', fileType: 'zip' }) as Buffer)
    expect([told(ods, 'a.ods'), readRows(ods, 'a.ods').sheet]).toEqual([[['Old', true], ['Parts', false], ['Spares', false]], 'Parts'])
  })
  it('dropped, a workbook names its hidden sheet, and a damaged one says it is damaged', async () => {
    const wb = XLSX.utils.book_new(), kept: string[] = []
    const store = { putBytes: async (_: number, sha: string) => void kept.push(sha), getBytes: async () => null }
    const ws = () => ({ files: [], memory: {}, company: {} }) as unknown as Workspace
    for (const [name, line] of [['Parts', ['Screw', 4]], ['Old', ['Nail', 9]]] as const) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Part', 'Quantity'], [...line]]), name)
    wb.Workbook = { Sheets: [{}, { Hidden: 1 }] }
    const good = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
    const book = await addFile(ws(), store, 1, good, 'a.xlsx')
    expect(book.result.read.flags.map((f) => f.text)).toEqual(['the tab "Old" is hidden in the file, and is read like the others: check that it belongs to what you want counted'])
    // The same as an .ods, with one of the parts inside it missing.
    const zip = XLSX.CFB.read(XLSX.write(wb, { type: 'buffer', bookType: 'ods' }), { type: 'buffer' }), at = zip.FileIndex.findIndex((f: { name: string }) => f.name === 'styles.xml')
    expect(at).toBeGreaterThan(0)
    zip.FileIndex.splice(at, 1); zip.FullPaths.splice(at, 1)
    kept.length = 0
    await expect(addFile(ws(), store, 1, Buffer.from(XLSX.CFB.write(zip, { type: 'buffer', fileType: 'zip' }) as Buffer), 'a.ods')).rejects.toThrow('a.ods could not be opened as a spreadsheet: a part of the file is missing or damaged.')
    expect(kept).toEqual([])
  })
  it('a tab whose lines were not loaded keeps what was said of it, and is not read', async () => {
    const arm = await read(table('Part,Quantity', 'Pump Plates,2', 'Screw,4', 'Leg,3'), 'Arm.xlsx › Arm.csv'), plate = await read(table('Part,Quantity', 'Nut,4', 'Sheet,1', 'Seal,1'), 'Arm.xlsx › Pump Plate.csv')
    Object.defineProperty(arm.read, 'lines', { get() { throw new Error('not loaded') } })
    acrossTabs([{ name: 'Arm.xlsx › Arm.csv', result: arm, loaded: false }, { name: 'Arm.xlsx › Pump Plate.csv', result: plate, loaded: true }], () => undefined)
    expect(flag(plate, 'on_another_tab')).toBeUndefined()
  })
})
