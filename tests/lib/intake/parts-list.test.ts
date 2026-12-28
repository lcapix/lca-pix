/**
 * T3: an ordinary parts list, read from its columns alone. The tables are made here (a mains lead, a small board) with
 * their totals worked out by hand; the real lists they stand for are measured in docs/testing/v2-sprint/T3-parts-lists.md.
 */
import { describe, expect, it } from 'vitest'
import { answer, intake, type IntakeContext } from '@/lib/intake'
import { partsListModel } from '@/lib/intake/map'
import { profile, toTable } from '@/lib/intake/table'
import { proposeKind, proposeRoles } from '@/lib/intake/rules'
import { readingInWords, roleWords, stillNeeds, TABLE_KINDS } from '@/lib/intake/words'
import { evaluate } from '@/lib/model/engine'

const context = (): IntakeContext => {
  const mem = new Map<string, string>()
  return { company: 'c', kept: new Set(), memory: { get: (c, l, q) => mem.get(`${c}|${l}|${q}`), set: (c, l, q, a) => void mem.set(`${c}|${l}|${q}`, a) } }
}
const table = (...rows: string[]) => Buffer.from(rows.join('\n'))
const see = (buf: Buffer, name = 'a.csv') => {
  const t = toTable(buf, name), ps = profile(t), kind = proposeKind(t, ps)
  const roles = Object.fromEntries(Object.entries(proposeRoles(t, ps, kind.value === 'unknown' ? 'bom' : kind.value)).map(([h, p]) => [h, p.value]))
  return { t, kind, roles, words: readingInWords(t, roles, 'a parts list', kind.reason, kind.value) }
}
/** Read with these columns confirmed (the proposal, unless others are given). */
async function read(buf: Buffer, name = 'a.csv', given?: { kind: string; roles: Record<string, string> }) {
  const ctx = context(), first = await intake(buf, name, ctx)
  expect(first.status).toBe('held')
  answer(ctx, first, { confirm_columns: given ? JSON.stringify(given) : first.asked[0].proposed })
  return intake(buf, name, { ...ctx, kept: new Set() })
}

/** 0.75 m of cable, 2 plugs, a label that is on the list and not used. */
const LEAD = table('Id\tDescription\tQty\tUnit\tDesignators', '1\t"Cable, 3 core"\t0.75\tm\tW1', '2\t"Plug, 3 pins"\t2\t\tP1, P2', '3\tLabel\t0\tpcs\tL1')

describe('a parts list with no price and no part numbers', () => {
  it('is proposed from its columns, never sure, and says it has no price', () => {
    const { kind, roles, words } = see(LEAD, 'a.tsv')
    expect([kind.value, kind.sure]).toEqual(['bom', false])
    expect(roles).toEqual({ Description: 'description', Qty: 'quantity', Unit: 'unit', Designators: 'reference_designators' })
    expect(words.columns.map((c) => [c.column, c.as, c.row1])).toEqual([
      ['Description', "the part's description", 'Cable, 3 core'], ['Qty', 'how many of the part go into one', '0.75'], ['Unit', 'the unit that quantity is in', 'm'], ['Designators', 'the reference designators (R1, C3)', 'W1'],
    ])
    expect(words.unused).toEqual(['Id'])
    expect(words.sure).toBe('Read as a parts list because "Qty" says how many and "Description" says which part. The layout is new to this company, so you check it once. No price is read, so the product\'s cost will show as not known until you add prices.')
  })

  it('its file name changes nothing', () => {
    expect(see(LEAD, 'electricity-bills-2024.tsv').kind).toEqual(see(LEAD, 'bom.tsv').kind)
  })

  it('metres stay metres, pieces are counted, and a quantity of 0 is said', async () => {
    const r = await read(LEAD, 'a.tsv')
    expect(r.read.lines.map((l) => [l.fields.quantity, l.fields.quantity_unit ?? 'pieces'])).toEqual([[0.75, 'm'], [2, 'pieces'], [0, 'pieces']])
    expect(r.read.totals).toEqual({ units: 2 })
    expect(r.read.notes).toEqual(['1 line is in its own unit, so not in the count of parts: a.tsv row 2 (0.75 m)'])
    expect(r.read.flags).toEqual([{ code: 'zero_quantity', text: 'a quantity of 0, so not a part of this product, on row 4' }])
  })

  it('makes a product whose parts have no price: each is not counted, by name, and none is $0', async () => {
    const m = partsListModel(await read(LEAD, 'a.tsv'), { pack: 'packs' }, { id: 'lead', name: 'Mains lead' })
    const inputs = m.recipes['lead-v1'].operations[0].inputs
    expect(inputs.map((i) => [i.label, i.quantity, i.unit])).toEqual([['Cable, 3 core', '0.75', 'm'], ['Plug, 3 pins', '2', 'piece']]) // the label is 0, so it is not in this lead (T6-closed-file-3.md)
    expect(Object.values(m.items).every((i) => i.prices.length === 0)).toBe(true)
    const a = evaluate(m, 'lead', { asOf: '2026-12-25' })
    expect(a.operations[0].inputs.map((i) => i.cost)).toEqual([null, null])
    expect(a.notCounted.map((n) => n.notCounted[0])).toEqual(['Cable, 3 core', 'Plug, 3 pins'].map((x) => `no price for ${x} on 2026-12-25`))
  })

  it('a price given per metre is multiplied by the metres', async () => {
    const m = partsListModel(await read(table('Part,Qty,Unit,Unit price', 'Cable,0.75,m,1.20', 'Plug,2,pcs,0.50')), { pack: 'packs' }, { id: 'lead', name: 'Mains lead' })
    // 0.75 x 1.20 + 2 x 0.50 = 1.90
    expect(evaluate(m, 'lead', { asOf: '2026-12-25' }).cost).toBe('1.9')
  })
})

describe('a parts list with its prices in plain numbers', () => {
  // 3 x 0.7 + 2 x 0.036 + 1 x 12 = 2.1 + 0.072 + 12 = 14.172
  const BOARD = table('Designator,Component,Number,Cost/Unit,Total Cost,Notes,Total Cost', 'MAIN BOARD', '"C1, C2, C3",TLJR47,3,0.7,2.1,,', '"R1, R2",RC0402,2,0.036,0.072,,', 'SOCKET BOARD', 'U1,MCP6S91,1,12,12,,')
  it('its number, price and total columns are told apart, and two columns of one name keep their own values', async () => {
    const { roles, words } = see(BOARD)
    expect(roles).toEqual({ Designator: 'reference_designators', Component: 'part_number', Number: 'quantity', 'Cost/Unit': 'unit_price', 'Total Cost': 'extended_price' })
    expect(words.unused).toEqual(['Notes', 'Total Cost (2)'])
    expect(words.sure).toMatch(/On all 3 lines "Total Cost" is "Number" times "Cost\/Unit" \(\$14\.17 in all\)\.$/)
    const r = await read(BOARD)
    expect([r.read.lines.length, r.read.totals, r.read.flags]).toEqual([3, { units: 6, amount: 14.17 }, []])
    expect(r.read.lines.map((l) => l.fields.group)).toEqual(['MAIN BOARD', 'MAIN BOARD', 'SOCKET BOARD'])
  })
  it('a line total that is not the quantity times the price is said, before and after', async () => {
    const bad = Buffer.from(BOARD.toString().replace('12,12', '12,13'))
    expect(see(bad).words.sure).toMatch(/on 2 of 3 lines only: check which column holds the price of one\.$/)
    expect((await read(bad)).read.flags).toEqual([{ code: 'totals_do_not_tie', text: 'quantity x unit price is not the line total on row 6' }])
  })
  it('a price that does not say what it is for is questioned; a line total alone gives the price of one; a total row is no part', async () => {
    expect(see(table('Part,Qty,Cost', 'Bolt,4,0.10', 'Nut,4,0.05')).words.sure).toMatch(/"Cost" does not say whether it is for one or for the whole line\. It is read as the price of one\.$/)
    const r = await read(table('Component,Qty,Line cost', 'Bolt,4,0.40', 'Nut,2,0.10', 'Total,6,0.50'))
    // 0.40 / 4 = 0.10 and 0.10 / 2 = 0.05: 0.50 in all, over 6 parts.
    expect(r.read.lines.map((l) => l.fields.unit_price)).toEqual([0.1, 0.05])
    expect(r.read.totals).toEqual({ units: 6, amount: 0.5 })
    expect(r.read.notes).toEqual(['no column gives the price of one: worked out as "Line cost" over the quantity on 2 lines', 'left out, a total and not a part: row 4'])
  })
  it('money that is not dollars is never read as dollars', () => {
    const { roles, words } = see(table('Component,Qty,Price (EUR)', 'Bolt,4,0.10', 'Nut,2,0.05'))
    expect(roles).toEqual({ Component: 'name', Qty: 'quantity' })
    expect(words.sure).toMatch(/"Price \(EUR\)" is not in US dollars, and money here is in US dollars\. No price is read/)
  })
  it('a column that only numbers the lines is never the part number', () => {
    expect(see(table('Item No.,Part Number,Description,Qty', '1,AB-100,Bolt,4', '2,AB-200,Nut,4', '3,AB-300,Washer,8')).roles).toEqual({ 'Part Number': 'part_number', Qty: 'quantity', Description: 'description' })
  })
  it('levels and a second quantity are said before anything is confirmed', () => {
    const { words } = see(table('Level,Part Number,Description,Qty,Total Qty', '1,AB-100,Frame,1,1', '2,AB-200,Tube,4,4', '2,AB-300,Weld,8,8', '1,AB-400,Door,1,1'))
    expect(words.sure).toMatch(/"Total Qty" also looks like a quantity: check that "Qty" is how many go into one\. "Level" shows parts inside other parts: one line is made of the lines under it, so it is counted by those and not beside them\./)
  })
  it('a line made of the lines under it is said on the reading, and is not a part beside them', async () => {
    const r = await read(table('Level,Part Number,Description,Qty', '1,AB-100,Frame,1', '2,AB-200,Tube,4', '1,AB-400,Door,1'))
    expect(r.read.flags.map((f) => f.text)).toEqual(['made of the lines listed under it, so counted by those and not as a part beside them, on row 2 (Frame)'])
    expect(r.read.lines.map((l) => [l.fields.description, l.fields.group])).toEqual([['Tube', 'Frame'], ['Door', undefined]])
  })
  it('a first row alone at the top level is the product itself, not one of its parts', async () => {
    const own = table('Level,Part Number,Description,Qty,Unit Price', '0,AB-100,Gate,1,', '1,AB-200,Tube,4,2.00', '1,AB-300,Hinge,2,1.50')
    expect(see(own).words.sure).toMatch(/Row 2 is the whole product, so it is not counted as a part of itself\./)
    expect(see(own).words.sure).not.toMatch(/parts inside other parts/)
    // 4 x 2.00 + 2 x 1.50 = 11
    const r = await read(own)
    expect([r.read.lines.map((l) => l.fields.description), r.read.totals]).toEqual([['Tube', 'Hinge'], { units: 6, amount: 11 }])
  })
  it("a list from a company's own system: a parent's name is the group a line goes into, never the line's own name", async () => {
    const own = table('level,component_reference,component_name,component_quantity,parent_bom_reference,parent_bom_name', '0,M00100,Control box,1.00,,',
      '1,M00218,Base,1.00,M00100,Control box', '1,M00219,Cover,1.00,M00100,Control box', '1,M00367,Wired fan,2.00,M00100,Control box', '2,M00400,Fan,2.00,M00367,Wired fan', '2,M00401,Crimp,4.00,M00367,Wired fan')
    const { kind, roles } = see(own)
    expect([kind.value, roles]).toEqual(['bom', { component_reference: 'part_number', component_name: 'name', component_quantity: 'quantity', parent_bom_name: 'group' }])
    const r = await read(own)
    expect(r.read.lines.map((l) => [l.fields.name, l.fields.quantity, l.fields.group])).toEqual([['Base', 1, ''], ['Cover', 1, ''], ['Fan', 2, 'Wired fan'], ['Crimp', 4, 'Wired fan']])
    // The wired fan is its fan and its crimps, and no part beside them. 2 of it with 2 fans and 4 crimps: for one, or for both?
    expect(r.read.flags.map((f) => f.code)).toEqual(['made_of'])
    expect(r.asked.map((q) => [q.code, q.proposed])).toEqual([['inside_amounts', 'for all of them']])
    const m = partsListModel(r, {}, { id: 'box', name: 'Box' })
    const top = evaluate(m, 'box', { asOf: '2026-12-25' }).operations[0].inputs
    expect(top.map((i) => [i.label, i.quantity])).toEqual([['Base', '1'], ['Cover', '1'], ['Wired fan', '2']])
    expect(top[2].made!.operations[0].inputs.map((i) => [i.label, i.quantity])).toEqual([['Fan', '1'], ['Crimp', '2']])
  })
  it('a parent given by number only is still the group, and notes on assembling are not one', () => {
    expect(see(table('Part number,Description,Qty,Parent part number', '1002,Tube,2,1000', '1003,Rod,2,1000', '1004,Lens,1,1001', '1005,Plate,1,1001')).roles).toEqual({ 'Part number': 'part_number', Description: 'description', Qty: 'quantity', 'Parent part number': 'group' })
    expect(Object.values(see(table('Part name,Qty,Assembly notes', 'Tube,2,weld first', 'Rod,2,by hand', 'Lens,1,glue', 'Plate,1,last')).roles)).not.toContain('group')
  })
  it('"Assembly name" beside the part\'s own name is the group, however many assemblies there are', () => {
    expect(see(table('Assembly name,Part name,Qty', 'Left arm,Tube,2', 'Right arm,Rod,2', 'Head,Lens,1', 'Base,Plate,1')).roles).toEqual({ 'Assembly name': 'group', 'Part name': 'name', Qty: 'quantity' })
  })
})

describe('what is not a parts list is not called one', () => {
  for (const [what, rows] of Object.entries({
    'a stock count': ['Item,Warehouse,Qty on hand', 'Bolt,A,400', 'Nut,B,900'],
    'a sales invoice listing': ['Invoice,Customer,Item,Qty,Price', '1001,Acme,Bolt,4,0.10', '1002,Acme,Nut,4,0.05'],
    'a table of factors': ['Material,Quantity,kg CO2e', 'Steel,1,2.1', 'Paint,1,3.2'],
    'a table with no word of parts': ['Name,Count', 'Red,4', 'Blue,5'],
    'names with no quantity': ['Part,Material', 'Bolt,Steel', 'Nut,Steel'],
  })) it(`${what}: the person is asked what it is`, () => {
    const { kind, words } = see(table(...rows))
    expect(kind.value).toBe('unknown')
    expect(words.sure).toBe('We could not tell what this file is. Say what it is, then check each column.')
  })
})

describe('a person puts a reading right', () => {
  it('a parts list offers every role it can hold, each in words, and "energy used" is never one', () => {
    const bom = TABLE_KINDS.find((k) => k.kind === 'bom')!
    for (const r of ['quantity', 'unit', 'unit_price', 'extended_price', 'part_number', 'group']) expect(bom.roles).toContain(r)
    const said = bom.roles.map((r) => roleWords(r, 'bom'))
    expect(new Set(said).size).toBe(said.length)
    expect(said.join(' ')).not.toMatch(/energy|_/)
    for (const k of TABLE_KINDS) for (const r of k.roles) expect(roleWords(r, k.kind), `${k.kind} ${r}`).not.toMatch(/_|\bkw\b/)
  })
  it('what is missing, or said twice, is named', () => {
    expect(stillNeeds('bom', {})).toBe('Say which column holds how many of the part go into one, and which holds which part it is (its number, name or description).')
    expect(stillNeeds('bom', { A: 'quantity', B: 'name', C: '' })).toBeNull()
    expect(stillNeeds('bom', { A: 'quantity', B: 'name', C: 'quantity' })).toBe('Two columns are both "how many of the part go into one". Keep one of them.')
    expect(stillNeeds('unknown', {})).toBeNull()
  })
  it('a table no rule knew is read once the person says what it is and which column is which', async () => {
    const odd = table('Bezeichnung,Anzahl,Preis', 'Schraube,4,0.10', 'Mutter,2,0.05')
    expect(see(odd).kind.value).toBe('unknown')
    const r = await read(odd, 'a.csv', { kind: 'bom', roles: { Bezeichnung: 'name', Anzahl: 'quantity', Preis: 'unit_price' } })
    // 4 x 0.10 + 2 x 0.05 = 0.50
    expect([r.kind.value, r.status, r.read.lines.length, r.read.totals]).toEqual(['bom', 'stated', 2, { units: 6, amount: 0.5 }])
  })
  it('a file that is none of these is kept, and nothing is read from it', async () => {
    const r = await read(table('Name,Count', 'Red,4', 'Blue,5'), 'a.csv', { kind: 'unknown', roles: {} })
    expect([r.kind.value, r.status, r.read.lines.length]).toEqual(['unknown', 'stated', 0])
  })
})

describe("a board's list as drawing tools write it", () => {
  it('marks under "Parts" are marks, never part numbers', () => {
    const { kind, roles } = see(table('Qty;Value;Device;Package;Parts', '2;100n;C-0402;C0402;C10, C11', '1;10k;R-0402;R0402;R101', '1;Crystal;XT-3225;3225;Y100'))
    expect([kind.value, roles.Qty, roles.Parts, roles.Value]).toEqual(['bom', 'quantity', 'reference_designators', 'name'])
  })
  it('real part numbers under "Part" stay part numbers', () => {
    const { roles } = see(table('Item,Quantity,Part,Description', '1,2,BRKT-001,Bracket', '2,8,M4X12-SS,Screw', '3,1,608ZZ,Bearing'))
    expect([roles.Quantity, roles.Part, roles.Description]).toEqual(['quantity', 'part_number', 'description'])
  })
  it('"Designation" names the part', () => {
    expect(see(table('Id;Designator;Footprint;Quantity;Designation', '1;C1,C2;C_0402;2;100nF', '2;R1;R_0402;1;10k', '3;U1;QFN-32;1;RP2040')).roles.Designation).toBe('name')
  })
})

describe('a list whose cells are not all filled in still makes its product', () => {
  const made = async (...rows: string[]) => {
    const r = await read(table(...rows))
    const m = partsListModel(r, { pack: 'pieces' }, { id: 'board', name: 'Board' })
    return { r, m, out: evaluate(m, 'board', { asOf: '2026-12-25' }), names: Object.values(m.items).filter((i) => i.category === 'part').map((i) => i.name) }
  }
  it('a part with no description goes by its number, then its marks, then its maker\'s number', async () => {
    const { names, out, r } = await made('Qty,Value,Part No,Designators,Mfr Part No,Description,Unit Price',
      '2,,,"C1, C2",GRM155,,0.10', '4,,BR-7,D1,1N4148,,0.05', '1,,-,,LM317T,~,0.60', '3,10k,n/a,,,Resistor,0.02')
    expect(names).toEqual(['C1, C2', 'BR-7', 'LM317T', 'Resistor'])
    // By hand: 2 x 0.10 + 4 x 0.05 + 1 x 0.60 + 3 x 0.02 = 1.06
    expect([out.cost, r.asked]).toEqual(['1.06', []])
  })
  it('two parts of one name and no number are told apart by their marks, or by their rows', async () => {
    const marked = await made('Qty,Value,Package,Designators', '2,2u2,0402,"C6, C8"', '1,2u2,0603,C5', '6,100n,0402,"C1, C2, C3, C4, C9, C10"', '1,100n,0603,C11', '1,LED,0603,D1')
    expect(marked.names).toEqual(['2u2 (C6, C8)', '2u2 (C5)', '100n (C1, C2, C3 and 3 more)', '100n (C11)', 'LED'])
    expect((await made('Qty,Component,Size', '4,Screw,M3', '2,Screw,M4', '1,Plate,A')).names).toEqual(['Screw (row 2)', 'Screw (row 3)', 'Plate'])
  })
  it('"generic" or "n/a" as a part number does not make two parts one', async () => {
    const { names, out } = await made('Part No,Description,Qty,Unit Price', 'generic,Resistor,2,0.10', 'generic,Fuse,1,0.50', 'N/A,Lead,1,0.30', 'X-1,Case,1,1.00')
    expect([names, out.cost]).toEqual([['Resistor', 'Fuse', 'Lead', 'Case'], '2'])
  })
  it('numbers that differ only in capitals are one part, and one that is the product\'s own name is still a part', async () => {
    const { m, out } = await made('Part No,Description,Qty,Unit Price', 'ab-1,Bolt,4,0.10', 'AB-1,Bolt,2,0.10', 'board,Bare board,1,0.40')
    expect([Object.keys(m.items), out.cost]).toEqual([['ab-1', 'a.csv row 4', 'board'], '1'])
  })
  it('two groups whose names have no letters in common use stay two', async () => {
    const { m, out } = await made('Part No,Description,Qty,Group,Unit Price', 'A-1,Bolt,4,部品,0.10', 'A-2,Nut,2,電気,0.05', 'A-3,Pin,1,電気,0.05')
    // 4 x 0.10 + 2 x 0.05 + 1 x 0.05
    expect([Object.values(m.items).filter((i) => i.category === 'made').map((i) => i.name), out.cost]).toEqual([['部品 assembly', '電気 assembly', 'Board'], '0.55'])
  })
  it('a line whose amount is not given is kept with none and named, one below 0 is left out, and a number with its word is read', async () => {
    const { r, out } = await made('Part No,Description,Qty,Unit Price', ...Array.from({ length: 17 }, (_, i) => `P-${i + 1},Pin,1,0.01`), 'B-1,Bolt,2x,0.10', 'B-2,Glue,AR,3.00', 'B-3,Return,-1,0.10', 'B-4,Credit,1,-0.50', 'B-5,Tape,,0.20', 'B-6,Cap,1,0.01')
    expect(r.read.flags.map((f) => f.text)).toEqual([
      'a quantity below 0, so the line is left out, on row 21',
      'no amount in the file, so kept in the product as not known, and not counted, on row 20 ("AR"), row 23',
      'a price below 0, so the price is not known, on row 22',
    ])
    // 17 x 0.01 + 2 x 0.10 + 0.01, the credit's line kept with no price
    expect([r.read.lines.length, out.cost]).toEqual([22, '0.38'])
  })
})

/**
 * An amount with its unit in the same cell ("2 pcs", "1 m"). A real list (T6-closed-file.md) had a "Quantity" column like
 * this beside its marks: the column was left out and one part was counted for each mark, so 2 of a part became 1.
 */
describe('amounts written with their unit in the cell', () => {
  const LIST = table('Designator,Component,Quantity,Notes', 'A1,Sleeve,1.5 m,Braided', 'A2,Clamp,2 pcs,Two-ear', 'A3,Cement,1,Optional', 'A4,Plug,2 pcs,Printed', 'A5,Glue,"0,5 kg",', 'A6,Label,3 rolls,')
  it('the column headed Quantity is how many, and the marks are not', () => {
    const { kind, roles } = see(LIST)
    expect([kind.value, kind.reason, roles.Quantity, roles.Designator]).toEqual(['bom', '"Quantity" says how many and "Component" says which part', 'quantity', 'reference_designators'])
  })
  it('"[NoValue]" is a drawing program saying nothing: that line takes its description, the others keep their names', async () => {
    const board = table('Quantity,Designator,Description,Comment,LibRef', '2,"C1, C2",CAP CER 2.2UF 16V,2.2uF,GRM188R61C', '2,"Q1, Q2",MOSFET N-CH 30V,"[NoValue], FILL_FOOTPRINT, [NoValue], FILL_FOOTPRINT",NVMFS4C06', '1,J1,Header 2x3,3.3V,1868076')
    expect(see(board).roles.Comment).toBe('name')
    const m = partsListModel(await read(board), { pack: 'pieces' }, { id: 'p', name: 'P' })
    expect(Object.values(m.recipes)[0].operations.concat({ inputs: Object.values(m.recipes)[0].unallocated } as any).flatMap((o) => o.inputs).map((i) => i.label)).toEqual(['2.2uF', 'MOSFET N-CH 30V', '3.3V'])
  })
  it('notes about a part are never what the part is called, when another column names it', async () => {
    expect(see(LIST).roles.Notes).toBeUndefined()
    expect(Object.values(partsListModel(await read(LIST), { pack: 'pieces' }, { id: 'p', name: 'P' }).items).filter((i) => i.category === 'part').map((i) => i.name)).toEqual(['Sleeve', 'Clamp', 'Cement', 'Plug', 'Glue', 'Label'])
  })
  it('each line keeps its own amount and unit, and only pieces are in the count of parts', async () => {
    const r = await read(LIST)
    expect(r.read.lines.map((l) => [l.fields.quantity, l.fields.quantity_unit ?? 'piece'])).toEqual([[1.5, 'm'], [2, 'piece'], [1, 'piece'], [2, 'piece'], [0.5, 'kg'], [3, 'rolls']])
    expect(r.read.totals.units).toBe(5)
    expect(r.read.flags).toEqual([])
  })
  it('a Quantity column is never left out for the marks: what cannot be read is named, not counted as one', async () => {
    const r = await read(table('Designator,Component,Quantity', '"R1, R2",Resistor,as needed', 'C1,Capacitor,4 pcs', 'U1,Chip,1', 'J1,Plug,see note'))
    expect(r.read.lines.map((l) => [l.fields.name, l.fields.quantity])).toEqual([['Resistor', undefined], ['Capacitor', 4], ['Chip', 1], ['Plug', undefined]])
    expect(r.read.flags.map((f) => f.text)).toEqual(['no amount in the file, so kept in the product as not known, and not counted, on row 2 ("as needed"), row 5 ("see note")'])
  })
  it('a row whose Quantity is empty is named, never dropped in silence', async () => {
    const r = await read(table('Designator,Component,Quantity', '"R1, R2",Resistor,', 'C1,Capacitor,3', 'U1,Chip,1', 'J1,Plug,2'))
    expect(r.read.lines.map((l) => [l.fields.name, l.fields.quantity])).toEqual([['Resistor', undefined], ['Capacitor', 3], ['Chip', 1], ['Plug', 2]])
    expect(r.read.flags.map((f) => f.text)).toEqual(['no amount in the file, so kept in the product as not known, and not counted, on row 2'])
  })
  it('the unit column, when there is one, is still the unit', async () => {
    const r = await read(table('Component,Qty,Unit', 'Cable,2 pcs,m', 'Plug,2,pcs', 'Case,1 pc,'))
    expect(r.read.lines.map((l) => [l.fields.quantity, l.fields.quantity_unit ?? 'piece'])).toEqual([[2, 'm'], [2, 'piece'], [1, 'piece']])
  })
})
