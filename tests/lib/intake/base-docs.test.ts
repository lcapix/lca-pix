/**
 * Doc 14 item 3: the readers for the base plant's documents, on small inputs made here. A purchases ledger is its own
 * kind (never a profit and loss, whose dollars Pools would then count twice), its total row and rates checked; a
 * utility's basic facilities charge and rider are fees; a manifest given by volume asks its waste's density and counts
 * kg only once it is given; a utility bill PDF reads its charges, and a charge no rule knows is said, never dropped.
 * The corpus files themselves (CC0015's purchases, manifests, hauler bills and water bills) are scored in
 * tests/journeys/base-docs.test.ts, dropped on Records in an empty company.
 */
import { describe, expect, it } from 'vitest'
import PDFDocument from 'pdfkit'
import { answer, intake, type IntakeContext } from '@/lib/intake'
import { serviceOf } from '@/lib/intake/rules'

const context = (): IntakeContext => {
  const mem = new Map<string, string>()
  return { company: 'c', kept: new Set(), memory: { get: (c, l, q) => mem.get(`${c}|${l}|${q}`), set: (c, l, q, a) => void mem.set(`${c}|${l}|${q}`, a) } }
}
const csv = (rows: Array<Array<string | number>>) => Buffer.from(rows.map((r) => r.join(',')).join('\n'))
/** Read once; if the layout is held for its columns, confirm the proposal and read again (as a person would). */
async function confirmed(buf: Buffer, name: string, ctx = context()) {
  const first = await intake(buf, name, ctx)
  const q = first.asked.find((x) => x.code === 'confirm_columns')
  if (!q) return { first, read: first }
  answer(ctx, first, { confirm_columns: q.proposed })
  return { first, read: await intake(buf, name, { ...ctx, kept: new Set() }) }
}

describe("a utility's fixed charges are fees", () => {
  it('a basic facilities charge and a rider are fees on their service; usage is the service itself', () => {
    expect(serviceOf('Water basic facilities charge, 2 inch meter')).toMatchObject({ service_kind: 'water', charge: 'fee' })
    expect(serviceOf('Wastewater utility line relocation rider, 2 inch')).toMatchObject({ service_kind: 'sewerage', charge: 'fee' })
    expect(serviceOf('Water usage, non-residential inside city')).toMatchObject({ service_kind: 'water', charge: 'energy' })
    expect(serviceOf('Electricity basic facilities charge')).toMatchObject({ service_kind: 'electricity', charge: 'fee' })
    // Stormwater is not water used: no rule knows it (it is listed, not posted).
    expect(serviceOf('Stormwater fee')).toBeNull()
  })
})

describe('a purchases ledger', () => {
  const ledger = csv([
    ['Date', 'Bill no.', 'Vendor', 'Account', 'Item', 'Quantity', 'Unit', 'Rate', 'Amount'],
    ['2023-01-05', 'A-1', 'Steel supplier', '5000', 'Steel bar', 100, 'kg', 2.5, '250.00'],
    ['2023-01-05', 'A-1', 'Steel supplier', '5000', 'Freight in', '', '', '', '40.00'],
    ['2023-02-05', 'B-7', 'Box maker', '5010', 'Corrugated box', 50, 'kg', 2.4, '121.00'],
    ['', '', 'Total', '', '', '', '', '', '410.00'],
  ])

  it('is its own kind, proposed not surely: held until the person confirms its columns', async () => {
    const { first } = await confirmed(ledger, 'purchases.csv')
    expect([first.kind.value, first.kind.sure, first.status]).toEqual(['purchases', false, 'held'])
    expect(JSON.parse(first.asked[0].proposed).roles).toEqual({
      Date: 'date', 'Bill no.': 'bill_number', Vendor: 'vendor', Account: 'account', Item: 'item', Quantity: 'quantity', Unit: 'unit', Rate: 'unit_price', Amount: 'amount',
    })
  })

  it('reads every line with its totals by account and item; the total row is checked, a rate that does not tie is flagged, never fixed', async () => {
    const { read } = await confirmed(ledger, 'purchases.csv')
    expect(read.read.lines.length).toBe(3)
    expect(read.read.totals).toEqual({ amount: 411, 'account:5000': 290, 'account:5010': 121, 'kg:Steel bar': 100, 'kg:Corrugated box': 50 })
    expect(read.read.values).toMatchObject({ purchases: 'yes', bills: 2, vendors: 2, accounts: 2, period_start: '2023-01-05', period_end: '2023-02-05' })
    expect(read.read.flags.map((f) => f.code)).toEqual(['total_off', 'totals_do_not_tie'])
    expect(read.read.flags[0].text).toBe('The total row (row 5) says 410.00; the lines come to 411.00.')
    expect(read.read.notes?.[0]).toMatch(/^Read only: 3 purchase lines in 2 accounts, 411\.00 in all\. Nothing is posted from it/)
  })

  it('never takes a profit and loss (spend by account), nor a parts list with its supplier and no date', async () => {
    const pl = csv([['Account', 'Account name', 'Type', 'Amount'], ['5000', 'Materials', 'Cost of goods sold', '100.00'], ['6000', 'Wages', 'Expense', '50.00']])
    expect((await intake(pl, 'pl.csv', context())).kind.value).toBe('spend_by_account')
    const parts = csv([['Part', 'Description', 'Qty', 'Supplier', 'Unit price', 'Total'], ['P-100', 'Bracket', 2, 'Acme', '1.50', '3.00']])
    expect((await intake(parts, 'parts.csv', context())).kind.value).not.toBe('purchases')
  })
})

describe('a manifest given by volume', () => {
  const manifest = Buffer.from(JSON.stringify({
    manifestTrackingNumber: '000000001ELC', shippedDate: '2023-03-15T14:00:00.000+0000', generator: { epaSiteId: 'NCTEST000001' },
    wastes: [
      { lineNumber: 1, dotInformation: { idNumber: { code: 'UN1268' }, printedDotInformation: 'UN1268, Waste Petroleum distillates, n.o.s., 3, III' }, quantity: { containerNumber: 9, quantity: 495, unitOfMeasurement: { code: 'G' } }, hazardousWaste: { federalWasteCodes: [{ code: 'D001' }] } },
      { lineNumber: 2, wasteDescription: 'Rags', quantity: { quantity: 40, unitOfMeasurement: { code: 'K' } }, hazardousWaste: { federalWasteCodes: [] } },
    ],
  }))

  it("asks that waste's density, in plain words, and counts no kg for it until then", async () => {
    const r = await intake(manifest, 'm.json', context())
    expect(r.asked.map((q) => q.code)).toEqual(['density:UN1268'])
    expect(r.asked[0].text).toBe('UN1268, Waste Petroleum distillates, n.o.s., 3, III is given by volume (495 gallons): what is its density, in kg per litre? A safety data sheet states it. Until it is given, no kg is counted for it.')
    expect(r.read.totals).toEqual({ gallons: 495, kg: 40 })
    expect(r.read.values).toMatchObject({ tracking_number: '000000001ELC', shipped_date: '2023-03-15' })
  })

  it('counts its kg once the density is given (495 gal = 1,873.779 L x 0.8 = 1,499.023 kg), and says so', async () => {
    const ctx = context()
    const first = await intake(manifest, 'm.json', ctx)
    answer(ctx, first, { 'density:UN1268': '0.8' })
    const r = await intake(manifest, 'm.json', { ...ctx, kept: new Set() })
    expect([r.asked.length, r.read.totals.kg]).toEqual([0, 1539.023])
    expect(r.read.notes).toEqual(['1873.779 L of UN1268 counted as 1499.023 kg at 0.8 kg per litre, the density given'])
  })

  it('an answer that is not a density counts nothing and says so plainly', async () => {
    const ctx = context()
    const first = await intake(manifest, 'm.json', ctx)
    answer(ctx, first, { 'density:UN1268': 'about a drum' })
    const r = await intake(manifest, 'm.json', { ...ctx, kept: new Set() })
    expect(r.read.totals.kg).toBe(40)
    expect(r.read.flags).toEqual([{ code: 'density_not_read', text: 'the density given for UN1268 ("about a drum") is not a number of kg per litre, so no kg is counted for it' }])
  })
})

/** A small utility bill, laid out as the base plant's: labels at the left, the charges under Description / Gallons / Rate / Amount. */
function bill(charges: Array<[string, number | null, number | null, string]>, total: string): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'LETTER', margin: 36 })
  const parts: Buffer[] = []
  doc.on('data', (b: Buffer) => parts.push(b))
  const done = new Promise<Buffer>((res) => doc.on('end', () => res(Buffer.concat(parts))))
  let y = 60
  const pair = (l: string, v: string) => { doc.font('Helvetica').fontSize(10).text(l, 40, y, { lineBreak: false }); doc.text(v, 190, y, { lineBreak: false }); y += 16 }
  doc.font('Helvetica-Bold').fontSize(16).text('Water and wastewater bill', 40, 30)
  pair('Utility:', 'Town water department')
  pair('Bill number:', 'T-2301')
  pair('Bill date:', 'February 3, 2023')
  pair('Service period:', 'January 1, 2023 to January 31, 2023')
  pair('Meter number:', 'M-77')
  y += 10
  doc.font('Helvetica-Bold')
  for (const [w, x] of [['Description', 40], ['Gallons', 330], ['Rate', 400], ['Amount', 490]] as const) doc.text(w, x, y, { lineBreak: false })
  y += 18
  doc.font('Helvetica')
  for (const [d, g, r, a] of charges) {
    doc.text(d, 40, y, { lineBreak: false })
    if (g != null) doc.text(g.toLocaleString('en-US'), 330, y, { lineBreak: false })
    if (r != null) doc.text(r.toFixed(5), 400, y, { lineBreak: false })
    doc.text(a, 490, y, { lineBreak: false })
    y += 16
  }
  doc.text('Total current charges', 40, y + 8, { lineBreak: false }); doc.text(total, 490, y + 8, { lineBreak: false })
  doc.font('Helvetica-Bold').text('Amount due', 40, y + 24, { lineBreak: false }); doc.text(`$${total}`, 490, y + 24, { lineBreak: false })
  doc.end()
  return done
}

describe('a utility bill PDF', () => {
  it('reads each charge as a bill log row (service, fee or usage, gallons), so it posts one bill per service', async () => {
    const r = await intake(await bill([['Water basic facilities charge', null, null, '20.00'], ['Water usage', 10000, 0.00335, '33.50'], ['Wastewater usage', 10000, 0.00716, '71.60']], '125.10'), 'b.pdf', context())
    expect([r.kind.value, r.status, r.asked[0].code]).toEqual(['utility_bill', 'held', 'confirm_reading'])
    expect(r.read.values).toMatchObject({ vendor: 'Town water department', bill_number: 'T-2301', bill_date: '2023-02-03', period_start: '2023-01-01', period_end: '2023-01-31', meter_number: 'M-77', services: 'water, sewerage', bill_log: 'yes', bills: 2 })
    expect(r.read.totals).toEqual({ amount: 125.1, charges: 125.1, 'amount:water': 53.5, 'amount:sewerage': 71.6, 'gal:water': 10000, 'gal:sewerage': 10000 })
    expect(r.read.lines.map((l) => [l.fields.service_kind, l.fields.charge, l.fields.quantity ?? null, l.fields.unit ?? null, l.fields.amount])).toEqual([
      ['water', 'fee', null, null, 20], ['water', 'energy', 10000, 'gal', 33.5], ['sewerage', 'energy', 10000, 'gal', 71.6],
    ])
    expect(r.read.flags).toEqual([])
  })

  it('a charge no rule knows is kept as a line and said plainly, and the bill still ties', async () => {
    const r = await intake(await bill([['Water usage', 10000, 0.00335, '33.50'], ['Stormwater fee', null, null, '6.00']], '39.50'), 'b.pdf', context())
    expect(r.read.lines.map((l) => l.fields.service_kind ?? l.fields.description)).toEqual(['water', 'Stormwater fee'])
    expect(r.read.flags.map((f) => f.code)).toEqual(['service_unknown'])
    expect(r.read.flags[0].text).toMatch(/^1 line\(s\) whose service no rule knows, not posted: b\.pdf page 1, line "Stormwater fee": "Stormwater fee"$/)
  })

  it('a bill whose charges do not add up to its total is flagged, never changed', async () => {
    const r = await intake(await bill([['Water usage', 10000, 0.00335, '33.50']], '40.00'), 'b.pdf', context())
    expect(r.read.flags.map((f) => f.text)).toEqual(['the charges add to 33.5, the bill\'s total says 40'])
  })
})
