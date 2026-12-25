/**
 * The Site ledger, pure (lib/workspace/ledger.ts): every dollar of the base lands in the products, unused capacity,
 * materials or a named "not placed yet" line, and a dollar no line can name is shown as such. The figures are worked
 * small numbers (a test of the arithmetic, not data): the companies' own runs are tests/journeys/site-ledger.test.ts.
 */
import Decimal from 'decimal.js'
import { describe, expect, it } from 'vitest'
import { siteLedger, type LedgerFlows, type LedgerPlace } from '@/lib/workspace/ledger'
import { costOpen, type BooksYear } from '@/lib/workspace/books-year'

const sum = (xs: string[]) => xs.reduce((a, x) => a.plus(x), new Decimal(0)).toFixed(2)
const landing = (l: any, k: string) => l.landings.find((x: any) => x.key === k).amount

// The profit and loss: materials 300 to the parts, electricity 100 to the bills, wages 400 to the payroll file, rent 50
// to the site's rest, repairs 150 to the place M (id 2); sales and advertising apart. Making: 1,000.
const books = (over: Partial<Record<string, string | null>> = {}): BooksYear => {
  const line = (ref: string, name: string, amount: string, group: any, placed: string | null, placeId: string | null = null) => ({ ref, name, amount, group, placed: over[name] !== undefined ? over[name] : placed, placeId, place: placeId ? 'M' : null })
  const lines = [
    line('4000', 'Sales', '2000.00', 'sales', null),
    line('5000', 'Materials', '300.00', 'materials', 'parts'),
    line('5100', 'Electricity', '100.00', 'energy', 'bills'),
    line('6000', 'Wages', '400.00', 'people', 'file'),
    line('6100', 'Rent', '50.00', 'overhead', 'rest'),
    line('6110', 'Repairs', '150.00', 'overhead', 'place', '2'),
    line('6160', 'Advertising', '20.00', 'outside', 'outside'),
  ].map((l) => (l.placed == null && l.group !== 'sales' ? { ...l, group: 'notPlaced' } : l))
  return { files: ['pl.csv'], simulated: false, year: 2023, sales: '2000.00', making: '1000.00', groups: {} as any, outside: { amount: '20.00', names: ['Advertising'] }, lines }
}
const payroll = (m: string | null = 'place', staff: string | null = 'rest') => ({
  name: 'payroll.csv', kind: 'payroll_summary', simulated: false,
  lines: [{ ref: 'M', name: 'M', amount: '250.00', placed: m, placeId: m === 'place' ? '2' : null, place: m === 'place' ? 'M' : null }, { ref: 'Staff', name: 'Staff', amount: '150.00', placed: staff, placeId: null, place: null }],
})
// M: its pool over 100 practical hours; products A and B use 40 h and 20 h of it.
const place = (o: Partial<LedgerPlace> = {}): LedgerPlace => ({
  placeId: '2', place: 'M', pool: '400.00', hours: '100', rate: 'pool', rateValue: '4', usedHours: '60', usedCost: '240.00', unusedHours: '40', unusedCost: '160.00',
  byProduct: [{ product: 'A', hours: '40' }, { product: 'B', hours: '20' }], ...o,
})
const flows = (o: Partial<LedgerFlows> = {}): LedgerFlows => ({
  year: 2023, others: [payroll()], places: [place()], carried: [{ place: 1, byProduct: [{ product: 'A', cost: '20' }, { product: 'B', cost: '10' }] }], typedRates: '0.00', ...o,
})
// The bills, 100: the steps carry 30; the rest (70) and the spend at the site's rest (200) are shared, A 180 and B 90.
const run = (o: Record<string, unknown> = {}) => ({
  runId: 1, year: 2023, facility: 1, place: 1, placeName: 'Main site', billsCost: '100.00', billsKg: '0.000', carriedCost: '30.00', carriedKg: '0.000', spendCost: '200.00',
  keys: { cost: { kind: 'machine_h', total: '60', unit: 'h' }, carbon: { kind: 'kWh', total: '1', unit: 'kWh' } },
  lines: [
    { name: 'A', itemId: 1, reason: null, keyQuantity: '10', keyUnit: 'pieces', cost: '180.00', kg: '0.000' },
    { name: 'B', itemId: 2, reason: null, keyQuantity: '5', keyUnit: 'pieces', cost: '90.00', kg: '0.000' },
  ],
  ...o,
})
const ws = (shares: any[] = [run()]) => ({
  site: { year: 2023, shares, made: [{ name: 'A', quantity: '10', unit: 'pieces', year: 2023, row: null }, { name: 'B', quantity: '5', unit: 'pieces', year: 2023, row: null }] },
  products: [{ name: 'A' }, { name: 'B' }],
}) as any
const bills = { records: '100.00', lines: [] }

describe('siteLedger', () => {
  it('lands every dollar of the profit and loss: the products through the pools, unused capacity, materials', () => {
    const l = siteLedger(ws(), books(), bills, flows())!
    expect(l.landings.map((x) => [x.key, x.amount, x.share])).toEqual([['products', '540.00', '54.0'], ['unused', '160.00', '16.0'], ['materials', '300.00', '30.0'], ['notPlaced', '0.00', '0.0']])
    expect([l.base.amount, l.tied, l.notPlaced.lines, l.said]).toEqual(['1000.00', true, [], 'Every dollar has a line, and the lines add up to the cent.'])
    // A: 40 of the 60 hours used (160), its steps' energy 20, its share 180; B: 80, 10, 90.
    expect(l.products.rows.map((r) => [r.product, r.places.map((p) => p.amount), r.carried, r.share, r.total, r.perUnit])).toEqual([
      ['A', ['160.00'], '20.00', '180.00', '360.00', '36.000000'], ['B', ['80.00'], '10.00', '90.00', '180.00', '36.000000'],
    ])
    expect(l.insight).toBe('Unused capacity is $160.00, 16.0% of what making cost in 2023. M used 60 of its 100 practical hours (60.0%). No product is charged for the hours left over: more work through that place, or fewer hours paid for there, is where that money is.')
    expect(sum(l.lines.filter((x) => x.inMaking).map((x) => x.amount))).toBe('1000.00')
  })

  it('a pool with a typed rate or no capacity reaches no product: named, never dropped', () => {
    for (const rate of ['typed', 'none'] as const) {
      const l = siteLedger(ws(), books(), bills, flows({ places: [place({ rate, rateValue: null, usedCost: null, unusedCost: null })] }))!
      expect([landing(l, 'products'), landing(l, 'unused'), landing(l, 'notPlaced'), l.tied]).toEqual(['300.00', '0.00', '400.00', true])
      expect(l.notPlaced.lines.map((x) => [x.what, x.amount])).toEqual([["M's pool", '400.00']])
      expect(l.notPlaced.lines[0].why).toMatch(rate === 'typed' ? /typed hourly rate/ : /no practical capacity/)
    }
  })

  it('names the payroll lines not placed or placed outside as one split line, and unplaced lines of the profit and loss', () => {
    const l = siteLedger(ws([run({ spendCost: '50.00', lines: [{ name: 'A', itemId: 1, reason: null, keyQuantity: '10', keyUnit: 'pieces', cost: '80.00', kg: '0' }, { name: 'B', itemId: 2, reason: null, keyQuantity: '5', keyUnit: 'pieces', cost: '40.00', kg: '0' }] })]),
      books({ Materials: null }), bills, flows({ others: [payroll(null, 'outside')], places: [place({ pool: '150.00', usedCost: '90.00', unusedCost: '60.00' })] }))!
    expect(l.notPlaced.lines.map((x) => [x.what, x.amount])).toEqual([['5000 Materials', '300.00'], ['Lines split in another file', '400.00']])
    expect(l.notPlaced.lines[1].why).toBe('the profit and loss sends $400.00 to be split in payroll.csv, whose lines placed at places, the rest, the bills or the parts come to $0.00; $250.00 of its lines are not placed yet; $150.00 of its lines are placed outside making there, though the profit and loss counts them in making')
    expect([landing(l, 'products'), landing(l, 'unused'), landing(l, 'materials'), landing(l, 'notPlaced'), l.tied]).toEqual(['240.00', '60.00', '0.00', '700.00', true])
  })

  it('spend the last share run has not shared, and bills set against the energy lines, are named', () => {
    const l = siteLedger(ws([run({ spendCost: '150.00', lines: [{ name: 'A', itemId: 1, reason: null, keyQuantity: '10', keyUnit: 'pieces', cost: '150.00', kg: '0' }, { name: 'B', itemId: 2, reason: null, keyQuantity: '5', keyUnit: 'pieces', cost: '70.00', kg: '0' }] })]),
      books({ Electricity: null }), bills, flows())!
    expect(l.notPlaced.lines.map((x) => [x.what, x.amount])).toEqual([["The profit and loss's energy against the bills", '-100.00'], ["The site's rest", '50.00'], ['5100 Electricity', '100.00']])
    expect(l.tied).toBe(true)
  })

  it('a dollar no line can name is shown, and the ledger says it does not tie', () => {
    // A share run that does not add up (its lines 10 short of the bills' rest and the spend).
    const l = siteLedger(ws([run({ lines: [{ name: 'A', itemId: 1, reason: null, keyQuantity: '10', keyUnit: 'pieces', cost: '180.00', kg: '0' }, { name: 'B', itemId: 2, reason: null, keyQuantity: '5', keyUnit: 'pieces', cost: '80.00', kg: '0' }] })]), books(), bills, flows())!
    expect(l.notPlaced.lines).toEqual([{ what: 'No line yet', amount: '10.00', why: expect.stringMatching(/cannot say where/), named: false }])
    expect([l.tied, l.said]).toEqual([false, '$10.00 has no line yet: see Not placed yet.'])
    expect(sum(l.landings.map((x) => x.amount))).toBe('1000.00')
  })

  it('with no profit and loss it follows the bills (and a payroll file read beside them)', () => {
    const l = siteLedger(ws([run({ spendCost: '150.00', lines: [{ name: 'A', itemId: 1, reason: null, keyQuantity: '10', keyUnit: 'pieces', cost: '150.00', kg: '0' }, { name: 'B', itemId: 2, reason: null, keyQuantity: '5', keyUnit: 'pieces', cost: '70.00', kg: '0' }] })]),
      null, bills, flows({ places: [place({ pool: '250.00', usedCost: '150.00', unusedCost: '100.00' })] }))!
    expect([l.base.from, l.base.amount, landing(l, 'products'), landing(l, 'unused'), landing(l, 'notPlaced'), l.tied]).toEqual(['bills', '500.00', '400.00', '100.00', '0.00', true])
    expect(l.headline).toBe("Where the $500.00 of the site's bills in 2023 went")
  })

  it('with no share run the products carry the bills by cost a unit times units a year, the rest named', () => {
    const l = siteLedger(ws([]), null, { records: '100.00', lines: [{ product: 'A', total: '64.00' }] }, flows({ others: [], places: [], carried: [] }))!
    expect([landing(l, 'products'), landing(l, 'notPlaced'), l.notPlaced.lines.map((x) => x.what), l.tied]).toEqual(['64.00', '36.00', ['Bills no product carries'], true])
  })

  it('a profit and loss with no bills: no bills pot, and its energy placed in the bills is named as not placed', () => {
    // No bills: the share run shares the spend alone (rent 50 and staff 150), A 120 and B 80; the steps carry nothing.
    const l = siteLedger(ws([run({ billsCost: '0.00', carriedCost: '0.00', lines: [{ name: 'A', itemId: 1, reason: null, keyQuantity: '10', keyUnit: 'pieces', cost: '120.00', kg: '0' }, { name: 'B', itemId: 2, reason: null, keyQuantity: '5', keyUnit: 'pieces', cost: '80.00', kg: '0' }] })]),
      books(), null, flows({ carried: [] }))!
    expect(l.landings.map((x) => [x.key, x.amount])).toEqual([['products', '440.00'], ['unused', '160.00'], ['materials', '300.00'], ['notPlaced', '100.00']])
    expect([l.base.from, l.headline, l.tied]).toEqual(['accounts', 'Where the $1,000.00 it cost to make things in 2023 went', true])
    expect(l.notPlaced.lines).toEqual([{ what: "The profit and loss's energy placed in the bills", amount: '100.00', why: "no bills for 2023 are read, so nothing carries these lines to the products: drop the site's bills on Records", named: true }])
    expect(l.pots.map((p) => [p.pot, p.in, p.products, p.how])).toEqual([["M's pool", '400.00', '240.00', expect.any(String)], ["The site's rest", '200.00', '200.00', 'the spend placed there ($200.00), shared by machine hours']])
    expect(l.lines.find((x) => x.name === 'Electricity')!.landsIn).toBe('not placed yet (no bills are read for the year)')
  })

  it("names a line once where its ref repeats it, and gives a journal's sales (a credit) without the sign", () => {
    const b = books()
    const odooish = { ...b, sales: '-2000.00', lines: b.lines.map((x) => (x.name === 'Rent' ? { ...x, ref: 'Rent', placed: null, group: 'notPlaced' as any } : x)) }
    const l = siteLedger(ws(), odooish, bills, flows())!
    expect(l.notPlaced.lines.map((x) => [x.what, x.amount])).toEqual([["The site's rest", '-50.00'], ['Rent', '50.00']])
    expect(l.base.said).toMatch(/ Sales of \$2,000\.00 are not a cost\.$/)
  })

  // T9: a whole ledger (a journal, a trial balance): what waits to be placed is no part of the base, and with no known cost
  // there is no base at all.
  const waits = (making: string | null, lines: BooksYear['lines']): BooksYear => ({ ...books(), files: ['tb.csv'], ledger: true, making, sales: '-2000.00', outside: { amount: '0.00', names: [] }, waiting: { accounts: 2, files: ['tb.csv'] }, lines })
  const wait = (name: string, amount: string) => ({ ref: name, name, amount, group: 'waiting' as const, placed: null, placeId: null, place: null })
  const sold = { ref: 'Sales', name: 'Sales', amount: '-2000.00', group: 'sales' as const, placed: null, placeId: null, place: null }

  it('with no known cost it follows the bills and says why; with no bills either there is no ledger, so no figure', () => {
    const none = waits(null, [sold, wait('Bank', '1500.00'), wait('Expenses', '500.00')])
    expect(siteLedger(ws(), none, null, flows())).toBeNull()
    const alone = flows({ others: [], places: [], carried: [] })
    const l = siteLedger(ws([]), none, { records: '100.00', lines: [{ product: 'A', total: '100.00' }] }, alone)!
    expect([l.headline, l.base.from, l.base.amount, l.tied]).toEqual(["Where the $100.00 of the site's bills in 2023 went", 'bills', '100.00', true])
    expect(l.base.said).toBe("What it cost to make things in 2023 is not known yet, so this follows the site's bills. " + costOpen(none)!.said)
    expect(JSON.stringify(l)).not.toMatch(/2,?000\.00|1500\.00/)
  })

  it('with some placed, those are the base; the accounts that wait are listed and land nowhere', () => {
    const l = siteLedger(ws([]), waits('500.00', [sold, wait('Bank', '1500.00'), { ref: 'Expenses', name: 'Expenses', amount: '500.00', group: 'overhead', placed: 'rest', placeId: null, place: null }]), null, flows({ others: [], places: [], carried: [] }))!
    expect([l.headline, l.base.whole, l.tied]).toEqual(['Where the $500.00 it cost to make things in 2023 went', true, true])
    expect(l.lines.map((x) => [x.name, x.inMaking, x.goesTo, x.landsIn])).toEqual([
      ['Sales', false, 'sales', 'not a cost'], ['Bank', false, 'not placed yet', 'not counted until it is placed'], ['Expenses', true, "the site's rest", 'not placed yet (nothing made to share it by)'],
    ])
    expect(sum(l.landings.map((x) => x.amount))).toBe('500.00')
  })

  it("an account that is not a cost by its type, still held by the site's rest or a pool from before, is named and set against it", () => {
    const b: BooksYear = { ...books(), misplaced: [{ ref: '1000', name: 'Cash', amount: '30.00', placed: 'rest', placeId: null }, { ref: '1400', name: 'Machinery', amount: '70.00', placed: 'place', placeId: '2' }] }
    // The share run shared the $30.00 too (A 200, B 100), and M's pool holds the $70.00.
    const shared = run({ spendCost: '230.00', lines: [{ name: 'A', itemId: 1, reason: null, keyQuantity: '10', keyUnit: 'pieces', cost: '200.00', kg: '0' }, { name: 'B', itemId: 2, reason: null, keyQuantity: '5', keyUnit: 'pieces', cost: '100.00', kg: '0' }] })
    const l = siteLedger(ws([shared]), b, bills, flows({ places: [place({ pool: '470.00', usedCost: '282.00', unusedCost: '188.00' })] }))!
    expect([l.base.amount, l.tied]).toEqual(['1000.00', true])
    expect(l.notPlaced.lines.map((x) => [x.what, x.amount])).toEqual([['1400 Machinery', '-70.00'], ['1000 Cash', '-30.00']])
    expect(l.notPlaced.lines[1].why).toBe("its type in the file says it is not a cost, but it is placed at the site's rest: place it outside on the Plant map (Pools)")
    expect(sum(l.landings.map((x) => x.amount))).toBe('1000.00')
  })

  // Doc 14 item 1: the purchases (read only) price part X at $2.50 a kg; A uses 1 kg a piece (10 made), B 0.4 kg (5 made),
  // so the products use $25.00 + $5.00 = $30.00 of the $40.00 of X bought; Y ($200.00) was bought by the dollar; Materials
  // holds $300.00, $60.00 of it beyond the purchases.
  const X = 'buy.csv: X, '
  const answers: Record<string, any> = {
    A: { operations: [{ inputs: [{ label: 'X', cost: '2.5', price: { value: '2.5', perUnit: 'kg', source: { kind: 'record', label: `${X}16 kg for $40.00 in 2023, the year's spend / quantity (rows 2, 3)` } } }] }], unallocated: [] },
    B: { operations: [{ inputs: [{ label: 'X', cost: '1', price: { value: '2.5', perUnit: 'kg', source: { kind: 'record', label: `${X}16 kg for $40.00 in 2023` } } }, { label: 'Z', cost: '7', price: { value: '7', perUnit: 'kg', source: { kind: 'published', label: 'a public price' } } }] }], unallocated: [] },
  }
  const item = (name: string, o: Record<string, unknown>) => ({ name, unit: 'kg', quantity: '16', amount: '40.00', lines: 2, rows: [2, 3], accounts: ['5000'], price: '2.5', why: null, standing: { kind: 'priced' as const, item: name }, ...o })
  const buys = (items: any[]) => [{ file: 'buy.csv', simulated: false, items }]
  const both = [item('X', {}), item('Y', { unit: null, quantity: null, amount: '200.00', price: null, why: 'its lines give no quantity (bought by the dollar)', standing: { kind: 'dollars' } })]

  it('the parts priced from the purchases leave Materials and land in the products; what is left is named', () => {
    const l = siteLedger(ws(), books(), bills, flows({ purchases: buys(both) }), (p: any) => answers[p.name])!
    expect(l.landings.map((x) => [x.label, x.amount])).toEqual([['In the products', '570.00'], ['Unused capacity', '160.00'], ['Materials not in a product', '270.00'], ['Not placed yet', '0.00']])
    expect([l.tied, l.materials.total, l.materials.inProducts, l.materials.amount]).toEqual([true, '300.00', '30.00', '270.00'])
    expect(l.materials.parts).toEqual([{ file: 'buy.csv', item: 'X', unit: 'kg', quantity: '16', price: '2.5', bought: '40.00', used: '30.00', left: '10.00', byProduct: [{ product: 'A', used: '25' }, { product: 'B', used: '5' }] }])
    // B's Z is priced from a public price, not the purchases: no line of the accounts holds it, so it is not followed.
    expect(l.products.rows.map((r) => [r.product, r.parts, r.total])).toEqual([['A', '25.00', '385.00'], ['B', '5.00', '185.00']])
    expect(l.materials.left.map((x) => [x.what, x.amount])).toEqual([['X', '10.00'], ['Y', '200.00'], ['The lines placed in the parts beyond the purchases', '60.00']])
    expect(l.materials.left.map((x) => x.why)).toEqual([
      'bought $40.00, the products used $30.00 in 2023: the rest is in stock, scrap or a product not made from the records',
      'bought by the dollar (its lines give no quantity (bought by the dollar)), so no part is priced from it',
      "the profit and loss's lines placed in the parts come to $300.00 and the purchases for 2023 to $240.00: no purchase line names the rest",
    ])
    expect(l.lines.find((x) => x.name === 'Materials')!.landsIn).toBe("the products, as their parts at the purchases' prices; the rest stays in materials")
  })

  it('a part used beyond what was bought, matched to nothing, keeping another price: each named; no split without a profit and loss', () => {
    const over = siteLedger(ws(), books(), bills, flows({ purchases: buys([item('X', { amount: '20.00', quantity: '8' })]) }), (p: any) => answers[p.name])!
    expect([over.materials.parts[0].left, over.materials.left[0].why]).toEqual(['-10.00', 'the products used $30.00 of it in 2023, more than the $20.00 bought: the rest came from stock'])
    expect([over.materials.amount, over.tied]).toEqual(['270.00', true])
    for (const [standing, why] of [[{ kind: 'unmatched' }, /^matches no item/], [{ kind: 'several' }, /^matches more than one item/], [{ kind: 'kept', item: 'X', kept: 'typed price from a quote' }, /^X keeps another price \(typed price from a quote\)/]] as const) {
      const l = siteLedger(ws(), books(), bills, flows({ purchases: buys([item('W', { standing })]) }), (p: any) => answers[p.name])!
      expect([l.materials.inProducts, l.materials.left[0].what, l.materials.left[0].amount, l.tied]).toEqual(['0.00', 'W', '40.00', true])
      expect(l.materials.left[0].why).toMatch(why)
    }
    const noBooks = siteLedger(ws(), null, bills, flows({ purchases: buys(both) }), (p: any) => answers[p.name])!
    expect([noBooks.materials.inProducts, noBooks.materials.parts, noBooks.landings[2].label]).toEqual(['0.00', [], 'Materials'])
  })

  it('no figures from the map, or neither a profit and loss nor bills: no ledger', () => {
    expect(siteLedger(ws(), books(), bills, null)).toBeNull()
    expect(siteLedger(ws(), null, null, flows())).toBeNull()
  })
})
