/**
 * Doc 14 item 3: the base plant's own documents (SIMULATED, D1, tagged in each file; made by
 * scripts/corpus/cc0015-base-docs.mjs, sources in corpus/SOURCES.md) dropped on Records by a person in an empty company.
 *
 *   a) the year's purchases ledger: read, held for its columns, confirmed; its totals by account tie to the file and to
 *      the profit and loss's materials accounts; it is read only (the P&L counts those dollars) and says so;
 *   b) four e-Manifests (gallons of spent solvent) and the hauler's four invoices: each manifest reads its gallons and
 *      asks its waste's density in plain words (no kg counted until then), and posts as the books' manifest; each
 *      invoice is confirmed and posted to 5500 Hazardous waste disposal;
 *   c) twelve water and wastewater bills (PDF): each confirmed and posted, one bill per service on its own meter.
 *
 * Every figure is checked against the file itself (the xlsx summed here; the PDFs' printed totals) and the generator's
 * hand figures (its run of 2026-12-10, written beside each number below).
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import * as XLSX from 'xlsx'
import { describe, expect, it } from 'vitest'
import { company, query, request, type Company } from './support'
import { call, CORPUS, ok } from './cc0015'

const DIR = path.join(CORPUS, 'base-plant-cc0015')
const PURCHASES = 'CC0015-purchases-2023-simulated.xlsx'
const QUARTERS = [1, 2, 3, 4]
const MONTHS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12']

// The generator's figures (node scripts/corpus/cc0015-base-docs.mjs, 2026-12-10).
const HAND = {
  // P&L accounts 5000, 5010, 5020 (CC0015-profit-and-loss-simulated.xlsx): the ledger ties to the cent.
  accounts: { '5000': 10390014.11, '5010': 781021.4, '5020': 1530843.28 }, materials: 12701878.79, lines: 264, bills: 156, vendors: 13,
  parts: { 'kg:Aluminium frame stock': 13680, 'kg:Corrugated box': 10032, 'kg:Stainless 304 mesh stock': 12160 },
  // Spent solvent: 9, 8, 9, 8 drums of 55 gal; the hauler's bills $1,500 a drum plus EPA's fee ($8, then $6 from 1 Oct 2023).
  gallons: [495, 440, 495, 440], invoices: [13508, 12008, 13508, 12006], haul: 51030,
  water: {
    gal: [71853, 64900, 71853, 69535, 71853, 69535, 71853, 71853, 69535, 71853, 69535, 71856], year: 846014,
    bills: [865.87, 800.31, 865.87, 950.11, 974.48, 950.11, 974.48, 974.48, 950.11, 974.48, 950.11, 974.51], total: 11204.92,
  },
}

const drop = async (ctx: Company, name: string) => ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(DIR, name)), name } }))
const fileOf = async (ctx: Company, name: string) => {
  const f = (ok(await call(ctx, 'GET', '/files')).files as any[]).find((x) => x.name.startsWith(name))
  expect(f, name).toBeTruthy()
  return f
}
const one = async (ctx: Company, id: string) => ok(await call(ctx, 'GET', `/files/${id}`))
/** Answer what the file asks as proposed (a table's columns; a document's reading, confirmed as read). */
const confirm = async (ctx: Company, id: string, codes: string[]) => {
  const r = (await one(ctx, id)).result
  const asked = r.asked.filter((q: any) => codes.includes(q.code))
  if (asked.length) ok(await call(ctx, 'POST', `/files/${id}/answers`, { answers: Object.fromEntries(asked.map((q: any) => [q.code, q.code === 'confirm_reading' ? 'confirm' : q.proposed])) }))
  return (await one(ctx, id)).result
}
const cents = (x: unknown) => new Decimal(String(x)).toDecimalPlaces(2).toNumber()

describe("doc 14 item 3: the base plant's own documents through Records", () => {
  it('a) the purchases ledger reads to the file and the P&L, and is read only, said plainly', async () => {
    const ctx = await company('Base docs purchases')
    await drop(ctx, PURCHASES)
    let f = await fileOf(ctx, PURCHASES)
    const first = (await one(ctx, f.id)).result
    // A new layout: its kind and columns are proposed and held until the person confirms them.
    expect([first.kind.value, first.status, first.asked.map((q: any) => q.code)]).toEqual(['purchases', 'held', ['confirm_columns']])
    const r = await confirm(ctx, f.id, ['confirm_columns'])
    expect(r.status).toBe('stated')

    // The file itself, summed here: every line with an amount, by account, less the total row.
    const wb = XLSX.read(readFileSync(path.join(DIR, PURCHASES)))
    const rows = XLSX.utils.sheet_to_json<any[]>(wb.Sheets.Purchases, { header: 1, raw: true }).slice(3)
    const body = rows.filter((x) => x[2] !== 'Total' && typeof x[10] === 'number')
    const total = rows.find((x) => x[2] === 'Total')!
    const byAccount = new Map<string, Decimal>()
    for (const x of body) byAccount.set(String(x[3]), (byAccount.get(String(x[3])) ?? new Decimal(0)).plus(x[10]))
    expect(r.read.lines.length).toBe(body.length)
    expect(body.length).toBe(HAND.lines)
    expect(r.read.totals.amount).toBe(cents(total[10]))
    expect(r.read.totals.amount).toBe(HAND.materials)
    for (const [acct, v] of byAccount) expect(r.read.totals[`account:${acct}`], acct).toBe(v.toDecimalPlaces(2).toNumber())
    for (const [acct, v] of Object.entries(HAND.accounts)) expect(r.read.totals[`account:${acct}`], acct).toBe(v)
    for (const [k, v] of Object.entries(HAND.parts)) expect(r.read.totals[k], k).toBe(v)
    expect(r.read.values).toMatchObject({ purchases: 'yes', simulated: 'yes', year: 2023, bills: HAND.bills, vendors: HAND.vendors, accounts: 3 })
    expect(r.read.flags).toEqual([])

    // Read only, said on Records (the file's stage and the reading's note), and the books refuse to post it.
    f = await fileOf(ctx, PURCHASES)
    expect(f.stageSaid).toBe("read only: the year's purchases by account and item; the profit and loss counts these dollars, so nothing is posted from it")
    // R6.14 item 1 (pricing): the reading also says what it prices. In an empty company no item has the three parts'
    // names, so they match nothing (listed, never guessed); the other 19 items were bought by the dollar
    // (answer-sets/purchases, purchases-hand.out.json).
    const buy = JSON.parse(readFileSync(path.join(CORPUS, '..', 'research', 'v2', 'redesign', 'answer-sets', 'purchases', 'purchases-hand.out.json'), 'utf8'))
    expect(r.read.notes).toEqual([
      `Read only: ${HAND.lines} purchase lines in 3 accounts, 12701878.79 in all. Nothing is posted from it: the profit and loss counts these dollars, so posting would count them twice.`,
      `Matches no item, so not priced (no item in the Library or on a product has the name): ${buy.priced.map((p: any) => `${p.item} (${p.quantityWords} ${p.unit} for ${p.amountWords}, ${p.lines} lines)`).join('; ')}`,
      `Bought by the dollar, so no price (no quantity in one unit on their lines): ${buy.dollarOnly.length} items, ${buy.dollarOnlyTotalWords}: ${buy.dollarOnly.map((x: any) => x.item).join('; ')}`,
    ])
    const post = await call(ctx, 'POST', `/files/${f.id}/post`, {})
    expect(post.status).toBe(400)
    expect(await query(ctx, `SELECT bill_id FROM bills WHERE org_id = ?`, [ctx.orgId])).toEqual([])
  })

  it('b) four manifests read their gallons and ask the density plainly; they post as manifests; the hauler bills post to 5500', { timeout: 300_000 }, async () => {
    const ctx = await company('Base docs waste')
    for (const q of QUARTERS) {
      const name = `CC0015-waste-manifest-2023-Q${q}-simulated.json`
      await drop(ctx, name)
      const f = await fileOf(ctx, name)
      const r = (await one(ctx, f.id)).result
      expect([r.kind.value, r.status], name).toEqual(['waste_manifest', 'stated'])
      expect(r.read.totals, name).toEqual({ gallons: HAND.gallons[q - 1], kg: 0 })
      expect(r.read.values, name).toMatchObject({ line1_code: 'D001', line1_unit: 'G', tracking_number: `00001523${q}ELC`, simulated: 'yes' })
      // What the reader cannot take (a volume, no density) is asked in words and nothing is counted for it.
      expect(r.asked.map((x: any) => [x.code, x.text]), name).toEqual([[
        'density:UN1268',
        `UN1268, Waste Petroleum distillates, n.o.s., 3, III is given by volume (${HAND.gallons[q - 1]} gallons): what is its density, in kg per litre? A safety data sheet states it. Until it is given, no kg is counted for it.`,
      ]])
      const posted = ok(await call(ctx, 'POST', `/files/${f.id}/post`, {})).posted
      expect(posted.becomes).toBe('manifest')
    }
    const manifests = await query(ctx, `SELECT m.tracking_number, m.shipped_on::text AS shipped, m.transporter, m.generator_epa_id, l.quantity, l.unit, l.containers, l.container_type, l.waste_codes
                                          FROM waste_manifests m JOIN waste_manifest_lines l ON l.manifest_id = m.manifest_id AND l.org_id = m.org_id
                                         WHERE m.org_id = ? ORDER BY m.shipped_on`, [ctx.orgId])
    expect(manifests.map((m) => [m.tracking_number, m.shipped, Number(m.quantity), m.unit, Number(m.containers), m.container_type])).toEqual([
      ['000015231ELC', '2023-03-15', 495, 'G', 9, 'DM'], ['000015232ELC', '2023-06-14', 440, 'G', 8, 'DM'],
      ['000015233ELC', '2023-09-13', 495, 'G', 9, 'DM'], ['000015234ELC', '2023-12-13', 440, 'G', 8, 'DM'],
    ])
    expect(new Set(manifests.map((m) => `${m.transporter}|${m.generator_epa_id}`))).toEqual(new Set(['Hazardous waste hauler (simulated)|NCSIMCC00015']))

    for (const q of QUARTERS) {
      const name = `CC0015-waste-invoice-2023-Q${q}-simulated.pdf`
      await drop(ctx, name)
      const f = await fileOf(ctx, name)
      const held = (await one(ctx, f.id)).result
      expect([held.kind.value, held.status, held.asked.map((x: any) => x.code)], name).toEqual(['invoice', 'held', ['confirm_reading']])
      const r = await confirm(ctx, f.id, ['confirm_reading'])
      expect(r.read.values, name).toMatchObject({ number: `HW-2023-Q${q}`, currency: 'USD', simulated: 'yes' })
      expect(r.read.totals.payable, name).toBe(HAND.invoices[q - 1])
      expect(r.read.lines.map((l: any) => [l.fields.quantity, l.fields.unit_price, l.fields.amount]), name).toEqual([
        [HAND.gallons[q - 1] / 55, 1500, HAND.gallons[q - 1] / 55 * 1500], [1, q === 4 ? 6 : 8, q === 4 ? 6 : 8],
      ])
      expect(r.read.flags, name).toEqual([])
      ok(await call(ctx, 'POST', `/files/${f.id}/post`, { vendor: 'Hazardous waste hauler (simulated)', account: '5500' }))
    }
    const bills = await query(ctx, `SELECT b.bill_number, b.bill_date::text AS d, b.total, v.vendor_name,
                                           (SELECT array_agg(DISTINCT a.account_number) FROM bill_lines l JOIN gl_accounts a ON a.account_id = l.account_id AND a.org_id = l.org_id
                                             WHERE l.org_id = b.org_id AND l.bill_id = b.bill_id) AS accounts
                                      FROM bills b JOIN vendors v ON v.vendor_id = b.vendor_id AND v.org_id = b.org_id WHERE b.org_id = ? ORDER BY b.bill_date`, [ctx.orgId])
    expect(bills.map((b) => [b.bill_number, cents(b.total), b.vendor_name, b.accounts])).toEqual(QUARTERS.map((q) => [`HW-2023-Q${q}`, HAND.invoices[q - 1], 'Hazardous waste hauler (simulated)', ['5500']]))
    expect(bills.reduce((s, b) => s.plus(String(b.total)), new Decimal(0)).toNumber()).toBe(HAND.haul)
  })

  it('c) twelve water and wastewater bills read to their totals and post one bill per service on its meter', { timeout: 300_000 }, async () => {
    const ctx = await company('Base docs water')
    for (const [i, mm] of MONTHS.entries()) {
      const name = `CC0015-water-sewer-bill-2023-${mm}-simulated.pdf`
      await drop(ctx, name)
      const f = await fileOf(ctx, name)
      const held = (await one(ctx, f.id)).result
      expect([held.kind.value, held.status, held.asked.map((x: any) => x.code)], name).toEqual(['utility_bill', 'held', ['confirm_reading']])
      const r = await confirm(ctx, f.id, ['confirm_reading'])
      expect(r.read.values, name).toMatchObject({ vendor: 'Fayetteville Public Works Commission', bill_number: `W-0015-23${mm}`, services: 'water, sewerage', bill_log: 'yes', simulated: 'yes' })
      expect([r.read.totals.amount, r.read.totals.charges, r.read.totals['gal:water'], r.read.totals['gal:sewerage']], name).toEqual([HAND.water.bills[i], HAND.water.bills[i], HAND.water.gal[i], HAND.water.gal[i]])
      expect(cents(new Decimal(r.read.totals['amount:water']).plus(r.read.totals['amount:sewerage'])), name).toBe(HAND.water.bills[i])
      expect([r.read.lines.length, r.read.flags], name).toEqual([6, []])
      // Records says what posting does: one bill per service, each on its own meter.
      expect(r.read.notes, name).toEqual(['one bill per service when posted (water, sewerage), each on its own meter at the site'])
      const posted = ok(await call(ctx, 'POST', `/files/${f.id}/post`, {})).posted
      expect([posted.becomes, posted.posted, posted.refused], name).toEqual(['utility_bill', 2, []])
      expect((await fileOf(ctx, name)).stageSaid, name).toBe('posted: the bills are on Site')
    }
    const meters = await query(ctx, `SELECT m.service_kind, m.unit, count(b.bill_id)::int AS n, sum(b.total)::text AS dollars,
                                            (SELECT sum(l.quantity) FROM bill_lines l JOIN bills b2 ON b2.bill_id = l.bill_id AND b2.org_id = l.org_id
                                              WHERE b2.org_id = m.org_id AND b2.meter_id = m.meter_id AND l.unit = 'gal')::text AS gal
                                       FROM meters m JOIN bills b ON b.meter_id = m.meter_id AND b.org_id = m.org_id WHERE m.org_id = ? GROUP BY m.org_id, m.meter_id, m.service_kind, m.unit ORDER BY m.service_kind`, [ctx.orgId])
    expect(meters.map((m) => [m.service_kind, m.unit, m.n, Number(m.gal)])).toEqual([['sewerage', 'gal', 12, HAND.water.year], ['water', 'gal', 12, HAND.water.year]])
    expect(meters.reduce((s, m) => s.plus(m.dollars), new Decimal(0)).toNumber()).toBe(HAND.water.total)
    // Each charge kept its kind: 2 fees a service a month (basic facilities, relocation rider), and its usage.
    const lines = await query(ctx, `SELECT l.charge_type, count(*)::int AS n FROM bill_lines l WHERE l.org_id = ? GROUP BY l.charge_type ORDER BY l.charge_type`, [ctx.orgId])
    expect(lines.map((l) => [l.charge_type, l.n])).toEqual([['energy', 24], ['fee', 48]])
  })
})
