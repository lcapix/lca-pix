/**
 * Two boards read for the first time (docs/testing/v2-sprint/T6-reader-batch.md, "A product that comes as several lists"): one
 * ends with the parts it leaves off under a title of their own, and one wraps a line's places onto the rows under it, below two
 * headings that stand over each other's columns. The tables here are made up, with their answers worked by hand first.
 */
import { describe, expect, it } from 'vitest'
import { answer, intake, type IntakeContext } from '@/lib/intake'
import { isLeftOff } from '@/lib/intake/left-off'
import { toTable } from '@/lib/intake/table'

/** The columns are confirmed as the reader proposes them; what it still asks is in the questions. */
async function read(...rows: string[]) {
  const mem = new Map<string, string>(), buf = Buffer.from(rows.join('\n'))
  const ctx: IntakeContext = { company: 'c', kept: new Set(), memory: { get: (c, l, q) => mem.get(`${c}|${l}|${q}`), set: (c, l, q, a) => void mem.set(`${c}|${l}|${q}`, a) } }
  const first = await intake(buf, 'board.csv', ctx), columns = first.asked.find((q) => q.code === 'confirm_columns')
  if (columns) answer(ctx, first, { confirm_columns: columns.proposed! })
  const r = await intake(buf, 'board.csv', { ...ctx, kept: new Set() })
  return { r, columns, lines: r.read!.lines.map((l) => [l.fields.part_number ?? l.fields.name ?? l.fields.description, l.fields.quantity]), said: [...r.read!.flags.map((f) => f.text), ...(r.read!.notes ?? [])].join('\n') }
}
const asked = (r: Awaited<ReturnType<typeof read>>['r']) => r.asked.find((q) => q.code.startsWith('odd_rows'))?.proposed

const PARTS = ['Designation,Quantity,Designator,Package', 'Resistor 10k,2,"R1,R2",0402', 'Capacitor 100n,3,"C1,C2,C3",0402', 'Regulator,1,U1,SOT23', 'Coil 10uH,1,L1,1210', 'Socket,1,J1,USB']

describe('a title for the parts that are not fitted', () => {
  for (const title of ['List of d.n.p. components', 'DNP', 'DNP parts:', 'Components not fitted', 'The following components are not mounted', 'Unpopulated']) it(`leaves out the lines under "${title}", and names them`, async () => {
    const { r, lines, said } = await read(...PARTS, `${title},,,`, 'Filter,5,"U4,U5,U6,U7,U8",SLP', 'Diode,1,D5,SOD')
    expect(lines).toEqual([['Resistor 10k', 2], ['Capacitor 100n', 3], ['Regulator', 1], ['Coil 10uH', 1], ['Socket', 1]])
    expect(said).toContain('marked as not fitted, so left out of the product, on row 8 (Filter)')
    expect(said).toContain('row 9 (Diode)')
    expect(asked(r)).toBeUndefined()
  })
  it('ends at the next title', async () => {
    const { lines } = await read(...PARTS, 'DNP parts,,,', 'Filter,5,"U4,U5,U6,U7,U8",SLP', 'Hardware,,,', 'Screw M3,4,,', 'Standoff,4,,')
    expect(lines.slice(5)).toEqual([['Screw M3', 4], ['Standoff', 4]])
  })
  it('is only a title when it says nothing of a part', () => {
    for (const s of ['DNP resistor 10k', 'Do not fit label', 'Not fitted on the small board: R4', 'Dnipro bracket', 'Components', 'Mounted parts', 'List of parts']) expect([s, isLeftOff(s)]).toEqual([s, false])
  })
  it('a word alone in the remarks is said of the line above, and never of the lines below', () => {
    const t = toTable(Buffer.from([...PARTS.map((x, i) => `${x},${i ? '' : 'Remark'}`), ',,,,DNP', 'Filter,5,"U4,U5,U6,U7,U8",SLP,'].join('\n')), 'a.csv')
    expect(t.rows.at(-1)!.section).toBeUndefined()
  })
})

describe('places that run on over the next rows', () => {
  const HEAD = 'Item,Quantity,Reference,Part Number,Part'
  it('are read with the line they go on from', async () => {
    const { r, lines, said } = await read(HEAD, '1,7,"C1,C2,C3,",04010-11,100nF', ',,"C4,C5,C6,",,', ',,C7,,', '2,1,R1,03010-21,100', '3,2,"R2,R3",03010-22,10k', '4,4,"LED1,LED2,",07010-89,Green LED', ',,"LED3,LED4",,', '5,1,U1,06010-26,Driver')
    expect(lines).toEqual([['04010-11', 7], ['03010-21', 1], ['03010-22', 2], ['07010-89', 4], ['06010-26', 1]])
    expect(said).toContain('only more places of the line above, so read with it and not as a part: rows 3, 4 with row 2; row 8 with row 7')
    expect(said).not.toContain('the amount is not the number of places')
    expect(asked(r)).toBeUndefined()
  })
  it('are kept as the places of that line', () => {
    const t = toTable(Buffer.from([HEAD, '1,7,"C1,C2,C3,",04010-11,100nF', ',,"C4,C5,C6,",,', ',,C7,,', '2,1,R1,03010-21,100'].join('\n')), 'a.csv')
    expect(t.rows.map((r) => [r.row, r.cells.Reference])).toEqual([[2, 'C1,C2,C3, C4,C5,C6, C7'], [5, 'R1']])
  })
  it('stay a row of their own with an amount, a word beside them, a blank row above, or no sign that the line goes on', () => {
    const rowsOf = (...rest: string[]) => toTable(Buffer.from([HEAD, '1,2,"C1,C2,",04010-11,100nF', ...rest, '9,1,R1,03010-21,100', '10,1,R2,03010-22,10k'].join('\n')), 'a.csv')
    for (const rest of [[',1,C3,,'], [',,C3,,Spare'], ['', ',,C3,,']]) expect(rowsOf(...rest).runOn).toBeUndefined()
    expect(toTable(Buffer.from([HEAD, '1,2,"C1,C2",04010-11,100nF', ',,C3,,', '9,1,R1,03010-21,100'].join('\n')), 'a.csv').runOn).toBeUndefined()
  })
  it('are read with their line from another column too, when nothing else is on the row and the letters are the same', async () => {
    const head = 'Quantity,Designation,Package,Designator', rest = ['2,10k,R0402,"R1,R2"', '1,22k,R0402,R3', '1,LDO,SOT23,U1']
    const { lines, said } = await read(head, '7,100nF,C0402,"C1,C2,C3,"', ',"C4,C5,",,', ',"C6,C7",,', ...rest)
    expect(lines).toEqual([['100nF', 7], ['10k', 2], ['22k', 1], ['LDO', 1]])
    expect(said).toContain('read with it and not as a part: rows 3, 4 with row 2')
    for (const row of [',BC547,,', ',C4,Spare,', '1,C4,,']) expect(toTable(Buffer.from([head, '7,100nF,C0402,"C1,C2,C3,"', row, ...rest].join('\n')), 'a.csv').runOn).toBeUndefined()
  })
  it('say so when figures stand beside them', async () => {
    const { said } = await read(`${HEAD},Unit Cost`, '1,3,"C1,C2,",04010-11,100nF,0.10', ',,C3,,,0.25', '2,1,R1,03010-21,100,0.01', '3,2,"R2,R3",03010-22,10k,0.01', '4,1,U1,06010-26,Driver,3.66')
    expect(said).toContain('figures beside places that only go on from the line above are not used: row 3')
  })
})

describe('two headings over each other\'s columns', () => {
  const rows = ['1,3,"C1,C2,C3",04010-0011,100nF', '2,2,"R1,R2",03010-0021,100', '3,4,"R3,R4,R5,R6",03010-0022,10k', '4,1,U1,06010-0026,Driver', '5,2,"D1,D2",08010-0011,PDS760']
  it('the cells say which is which, and the person confirms it', async () => {
    const { columns, lines } = await read('Item,Quantity,Part Number,Reference,Part', ...rows)
    expect(lines).toEqual([['04010-0011', 3], ['03010-0021', 2], ['03010-0022', 4], ['06010-0026', 1], ['08010-0011', 2]])
    expect(JSON.parse(columns!.proposed!).roles).toMatchObject({ 'Part Number': 'reference_designators', Reference: 'part_number', Quantity: 'quantity' })
  })
  it('part numbers that only look like places stay part numbers', async () => {
    const { lines } = await read('Item,Quantity,Part Number,Reference,Part', '1,1,BC547,Audio-01,Transistor', '2,1,LM358,Audio-02,Amplifier', '3,1,NE555,Audio-03,Timer', '4,1,TL072,Audio-04,Amplifier low noise', '5,1,BD139,Audio-05,Power transistor')
    expect(lines.map((l) => l[0])).toEqual(['BC547', 'LM358', 'NE555', 'TL072', 'BD139'])
  })
})

describe('short marks for a part that is not put on', () => {
  const list = (head: string, mark: string) => read(`Quantity,Reference,Value,${head}`, `2,"C1,C2",100nF,${mark}`, '2,"R1,R2",10k,', '1,R3,22k,', '1,U1,LDO,', '3,"C3,C4,C5",1uF,')
  for (const head of ['ASSY', 'Assemble', 'Install Option']) it(`"NI" under "${head}" is put to the person as not a part`, async () => {
    const { r, said } = await list(head, 'NI')
    expect(asked(r)).toBe('not a part: 2')
    expect(said).toContain('row 2 ("NI")')
  })
  for (const mark of ['NOFIT', 'No fit']) it(`"${mark}" says it plainly, so it is left out and named`, async () => {
    const { r, lines, said } = await list('Assemble', mark)
    expect(asked(r)).toBeUndefined()
    expect(lines.map((l) => l[0])).toEqual(['10k', '22k', 'LDO', '1uF'])
    expect(said).toContain(`not fitted, so left out of the product, on row 2 ("${mark}")`)
  })
  it('"NI" under any other heading is nickel, and the part stays', async () => {
    const { r, lines } = await list('Finish', 'NI')
    expect(asked(r)).toBeUndefined()
    expect(lines[0]).toEqual(['100nF', 2])
  })
})
