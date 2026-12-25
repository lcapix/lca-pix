/**
 * The Site ledger (doc 14, the version approved 2026-12-10, item 1, its ledger half): where every dollar of the year's
 * cost of making lands, read through /site as the screen reads it, on two companies built from empty as a person would.
 *
 * CC0015 (the R2 base plant, tests/journeys/cc0015.ts; its profit and loss and payroll SIMULATED, D1, tagged): with its
 * bills only, then with the profit and loss and payroll read but not placed, then placed and the capacities confirmed
 * (R5a's clicks). Placed, R5a's hand work (research/v2/redesign/answer-sets/r5a-abc, r5a-hand.out.txt) gives the tie:
 * making $26,135,881.93 = the products $9,107,173.71 + unused capacity $4,326,829.43 + materials $12,701,878.79.
 *
 * WV0661 (DOE ITAC, FY2024; happy path 4's company): no profit and loss is read, so the ledger follows its bills,
 * $101,150.00, first with no product to carry them (all named as not placed), then with the site's one product.
 *
 * The Odoo demo (R5a's second company, corpus/erp-odoo): its own journal and no bills. Site shows the ledger from the
 * journal alone (Shreya, 2026-12-10) and keeps its empty state for the bills: $622.27 = the products $622.27. Until a
 * person places it no cost is known, and Site says so (T9): the $50,074.00 it showed before was the company's sales.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import { describe, expect, it } from 'vitest'
import { company, request } from './support'
import { withBooks } from '@/lib/ledger/books'
import { mapState } from '@/lib/agent/plant-map'
import { setDriver } from '@/lib/plant/edit'
import { confirmProposals, poolsState, setPlaceCapacity } from '@/lib/plant/pools-state'
import { buildCC0015, call, CORPUS, ok, onMap, P1, P2 } from './cc0015'
import { landing, ties } from './ledger-ties'

const D = (x: Decimal.Value) => new Decimal(x)
const DIR = path.join(CORPUS, 'base-plant-cc0015')
const PL = 'CC0015-profit-and-loss-simulated.xlsx'
const PAY = 'CC0015-payroll-simulated.xlsx'
describe('Site ledger: where every dollar lands, CC0015 from its bills, profit and loss and payroll', () => {
  it('ties to the cent with the bills only, with the accounts read and not placed, and placed as the hand work', { timeout: 300_000 }, async () => {
    const ctx = await company('Site ledger CC0015')
    const { p1, p2 } = await buildCC0015(ctx)

    // 1. The bills only: the ledger follows the bills, $245,070.17, all in the products (the steps' energy, then the
    // rest by machine hours). The typed hourly rates (BLS) are named apart: 18,240 h x $26.38 + 30,400 h x $20.71.
    let site = ok(await call(ctx, 'GET', '/site'))
    let l = site.ledger
    ties(l)
    expect([l.base.from, l.base.amount, l.year, landing(l, 'products'), landing(l, 'unused'), landing(l, 'materials'), landing(l, 'notPlaced')])
      .toEqual(['bills', '245070.17', 2023, '245070.17', '0.00', '0.00', '0.00'])
    expect(l.headline).toBe("Where the $245,070.17 of the site's bills in 2023 went")
    expect(l.products.typedRates).toBe(D(18240).times('26.38').plus(D(30400).times('20.71')).toFixed(2))
    expect(l.insight).toBeNull()

    // 2. The profit and loss and payroll read, nothing placed: every cost line is named as not placed (Advertising too,
    // until a person places it outside), and the bills, which the products already carry, are set against the profit
    // and loss's energy lines, none placed in the bills yet.
    for (const name of [PL, PAY]) ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(DIR, name)), name } }))
    for (const f of ok(await call(ctx, 'GET', '/files')).files as any[]) {
      if (![PL, PAY].some((n) => f.name.startsWith(n))) continue
      const one = ok(await call(ctx, 'GET', `/files/${f.id}`))
      if (one.result.asked.length) ok(await call(ctx, 'POST', `/files/${f.id}/answers`, { answers: Object.fromEntries(one.result.asked.map((q: any) => [q.code, q.proposed])) }))
    }
    l = ok(await call(ctx, 'GET', '/site')).ledger
    ties(l)
    const costLines = (l.lines as any[]).filter((x) => x.file === PL && x.name !== 'Sales')
    expect([l.base.from, l.base.amount, costLines.length]).toEqual(['accounts', '26199312.63', 20])
    for (const x of costLines) expect(l.notPlaced.lines.find((n: any) => n.what === `${x.ref} ${x.name}`)?.amount, x.name).toBe(x.amount)
    expect(l.notPlaced.lines.find((n: any) => n.what === "The profit and loss's energy against the bills").amount).toBe('-245070.17')
    expect([landing(l, 'products'), landing(l, 'notPlaced')]).toEqual(['245070.17', '25954242.46'])

    // 3. Placed as proposed on Pools and the capacities confirmed (R5a's clicks): the hand work's tie, nothing left.
    const before = await withBooks(ctx.userId, ctx.orgId, (conn) => poolsState(conn, ctx.orgId))
    for (const f of before.files) await onMap(ctx, (conn) => confirmProposals(conn, ctx.orgId, ctx.userId, f.documentId))
    for (const p of before.proposals) await onMap(ctx, (conn) => setPlaceCapacity(conn, ctx.orgId, ctx.userId, Number(p.placeId), p.hours, p.source))
    site = ok(await call(ctx, 'GET', '/site'))
    l = site.ledger
    ties(l)
    expect(l.headline).toBe('Where the $26,135,881.93 it cost to make things in 2023 went')
    expect(l.landings.map((x: any) => [x.label, x.amount, x.share])).toEqual([
      ['In the products', '9107173.71', '34.8'], ['Unused capacity', '4326829.43', '16.6'], ['Materials', '12701878.79', '48.6'], ['Not placed yet', '0.00', '0.0'],
    ])
    expect([l.base.sales, l.base.outside, l.notPlaced.lines, l.said, l.products.typedRates]).toEqual(['38000000.00', '63430.70', [], 'Every dollar has a line, and the lines add up to the cent.', null])
    // Through the places and pools, as the hand work: each pool used and unused, the steps' energy, the site's rest.
    expect(l.pots.map((p: any) => [p.pot, p.in, p.products, p.unused])).toEqual([
      ["Machining's pool", '3648734.13', '1456395.62', '2192338.51'],
      ["Assembly and test's pool", '3506805.53', '1372314.61', '2134490.92'],
      ['The bills: what the steps carry', '57550.48', '57550.48', '0.00'],
      ["The site's rest", '6220913.00', '6220913.00', '0.00'],
    ])
    // Unused capacity on its own line and as the one insight, from the capacity figures.
    expect(l.unused.places.map((p: any) => [p.place, p.usedHours, p.hours, p.usedShare, p.amount])).toEqual([['Machining', '18240', '45697', '39.9', '2192338.51'], ['Assembly and test', '30400', '77684', '39.1', '2134490.92']])
    expect(l.insight).toBe('Unused capacity is $4,326,829.43, 16.6% of what making cost in 2023. Machining used 18,240 of its 45,697 practical hours (39.9%) and Assembly and test used 30,400 of its 77,684 practical hours (39.1%). No product is charged for the hours left over: more work through those places, or fewer hours paid for there, is where that money is.')
    // Materials: the three lines placed in the parts.
    expect(l.materials.lines.map((x: any) => [x.name, x.amount])).toEqual([['5000 Materials, parts, containers and supplies', '10390014.11'], ['5010 Goods bought for resale', '781021.40'], ['5020 Contract work done by others', '1530843.28']])
    // Every line of the profit and loss and the payroll, where it goes and lands.
    const line = (name: string) => (l.lines as any[]).find((x) => x.name === name)
    expect([line('Depreciation').goesTo, line('Depreciation').landsIn]).toEqual(["Machining's pool", 'the products and unused capacity (39.9% of its hours used)'])
    expect([line('Other expenses').goesTo, line('Other expenses').landsIn]).toEqual(["the site's rest", 'the products, shared by machine hours'])
    expect([line('Wages, production workers').goesTo, line('Advertising').landsIn, line('Sales').landsIn]).toEqual([PAY, 'not a cost of making', 'not a cost'])
    expect((l.lines as any[]).filter((x) => x.file === PAY).map((x) => [x.name, x.amount, x.goesTo])).toEqual([['Machining', '2104083.32', "Machining's pool"], ['Assembly and test', '3506805.53', "Assembly and test's pool"], ['Salaried staff', '2782698.89', "the site's rest"]])
    // The products one by one: hours at each place's capacity rate, the bills their steps carry, their share of the rest.
    // A unit is the product page's own cost a piece (R5a's hand work), within the cents the ledger rounds to.
    expect(l.products.rows.map((r: any) => [r.product, r.units, r.places.map((x: any) => [x.place, x.hours]), r.carried, r.share, r.total])).toEqual([
      [P1, '45600', [['Machining', '9120'], ['Assembly and test', '15200']], '28775.24', '3110456.50', '4553586.86'],
      [P2, '30400', [['Machining', '9120'], ['Assembly and test', '15200']], '28775.24', '3110456.50', '4553586.85'],
    ])
    for (const [pid, name] of [[p1, P1], [p2, P2]] as const) {
      const saved = ok(await call(ctx, 'GET', `/products/${pid}`)).answer.saved
      const row = l.products.rows.find((r: any) => r.product === name)
      expect(D(row.perUnit).minus(saved.cost).abs().toNumber(), `${name}: ${row.perUnit} against ${saved.cost}`).toBeLessThanOrEqual(0.000001)
    }
    // The bills' own tie (reconcile) stays as it was, beside the ledger.
    expect([site.reconciliation.records, site.reconciliation.tied]).toEqual(['245070.17', true])
  })
})

describe('Site ledger, the second company: WV0661 from its DOE ITAC record (no profit and loss)', () => {
  it('follows the bills, $101,150.00: all named as not placed before a product carries them, then all in the product', { timeout: 300_000 }, async () => {
    const ctx = await company('Site ledger WV0661', { books: 'lcapix' })
    const book = 'ITAC_Database_20260830.xlsx'
    const id = ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(CORPUS, 'itac', book)), name: book } })).file.id
    ok(await call(ctx, 'POST', `/files/${id}/answers`, { answers: { plant: 'WV0661' } }))
    ok(await call(ctx, 'POST', '/site/facility', { region_code: 'RFCW' }))

    let l = ok(await call(ctx, 'GET', '/site')).ledger
    ties(l)
    expect([l.base.from, l.base.amount, landing(l, 'products'), landing(l, 'notPlaced')]).toEqual(['bills', '101150.00', '0.00', '101150.00'])
    expect(l.notPlaced.lines.map((x: any) => [x.what, x.amount])).toEqual([['Bills no product carries', '101150.00']])
    expect(l.base.said).toMatch(/^No profit and loss is read for 2024, so this follows the site's bills/)

    ok(await call(ctx, 'POST', '/products', { from: 'site' }))
    l = ok(await call(ctx, 'GET', '/site')).ledger
    ties(l)
    expect([l.base.amount, landing(l, 'products'), landing(l, 'unused'), landing(l, 'materials'), landing(l, 'notPlaced'), l.notPlaced.lines]).toEqual(['101150.00', '101150.00', '0.00', '0.00', '0.00', []])
    expect(l.products.rows.map((r: any) => [r.part, r.total])).toEqual([[false, '101150.00']])

    // T9: a whole ledger with no account types, SIMULATED here (its sales $900,000.00). None of its accounts is known to be a
    // cost, so Site still follows the bills and says why, and Home's spend stays the bills'. Then one account placed: $9,000.00.
    const before = ok(await call(ctx, 'GET', '/home')).spend
    const tb = 'SIMULATED: a made-up trial balance for a test, fiscal year 2024\nAccount,Account name,Debit,Credit\n1000,Cash,891000.00,\n4000,Sales,,900000.00\n6000,Rent,9000.00,\n'
    const tbId = ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: Buffer.from(tb), name: 'trial-balance.csv' } })).file.id
    const asked = ok(await call(ctx, 'GET', `/files/${tbId}`)).result.asked as any[]
    if (asked.length) ok(await call(ctx, 'POST', `/files/${tbId}/answers`, { answers: Object.fromEntries(asked.map((q) => [q.code, q.proposed])) }))
    let site = ok(await call(ctx, 'GET', '/site'))
    ties(site.ledger)
    const waits = 'trial-balance.csv does not say which accounts are costs, so 2 accounts wait and are not counted. Say where each goes on the Plant map, under Pools.'
    expect([site.ledger.headline, site.ledger.base.from, site.ledger.base.amount]).toEqual(["Where the $101,150.00 of the site's bills in 2024 went", 'bills', '101150.00'])
    expect(site.ledger.base.said).toBe(`What it cost to make things in 2024 is not known yet, so this follows the site's bills. ${waits}`)
    expect(site.costOpen).toMatchObject({ accounts: 2, said: waits, where: 'map' })
    const home = ok(await call(ctx, 'GET', '/home'))
    expect(home.spend).toEqual(before)
    expect(home.missing.map((x: any) => x.what)).toContain('2 accounts to place')
    expect(JSON.stringify([site.ledger, home])).not.toMatch(/9[01]0,?000|891,?000/)

    const f = (await withBooks(ctx.userId, ctx.orgId, (conn) => poolsState(conn, ctx.orgId))).files.find((x) => x.name === 'trial-balance.csv')!
    await onMap(ctx, (conn) => confirmProposals(conn, ctx.orgId, ctx.userId, f.documentId))
    site = ok(await call(ctx, 'GET', '/site'))
    ties(site.ledger)
    expect([site.ledger.base.from, site.ledger.base.amount, site.costOpen]).toEqual(['accounts', '9000.00', undefined])
  })
})

// R5a's hand work on the Odoo demo (r5a-odoo-hand.out.txt; tests/journeys/r5a-abc.test.ts): Expenses, $622.27, is the
// journal's one cost of making, placed at the site's rest and shared by machine hours, Drawer 55 h and Table Top 1.5 h
// of 56.5 h (the 30 min setup a run at Assembly 1 SIMULATED, as R5a types it).
const ODOO_SHARES = [['Drawer', '605.75'], ['Table Top', '16.52']]
const ODOO_OUTSIDE = ['Bank', 'Bank Suspense Account', 'Account Receivable', 'Account Payable', 'Tax Received']

describe('Site ledger, the second company with accounts: the Odoo demo from its own journal (no bills)', () => {
  it('shows no ledger with no journal; with it read, every line is named; placed, $622.27 is in the products to the cent', { timeout: 300_000 }, async () => {
    const ctx = await company('Site ledger Odoo')
    const dir = path.join(CORPUS, 'erp-odoo')
    const id: Record<string, string> = {}
    const drop = async (f: string) => {
      id[f] = ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(dir, f)), name: f } })).files?.[0]?.id ?? ok(await call(ctx, 'GET', '/files')).files.find((x: any) => x.name === f).id
      const one = ok(await call(ctx, 'GET', `/files/${id[f]}`))
      if (one.result.asked.length) ok(await call(ctx, 'POST', `/files/${id[f]}/answers`, { answers: Object.fromEntries(one.result.asked.map((q: any) => [q.code, q.proposed])) }))
    }
    for (const f of ['bills_of_materials.csv', 'operations.csv', 'work_centers.csv', 'products.csv', 'manufacturing_orders.csv']) await drop(f)
    ok(await call(ctx, 'POST', '/products', { from: 'odoo', boms: id['bills_of_materials.csv'], operations: id['operations.csv'], workCentres: id['work_centers.csv'], items: id['products.csv'] }))
    const plant = ((await withBooks(ctx.userId, ctx.orgId, (conn) => mapState(conn, ctx.orgId))) as any).plant
    const assembly1 = Number(plant.places.find((x: any) => x.name === 'Assembly 1').id)
    // R5a's two typed drivers at Assembly 1, each SIMULATED and tagged: its bench power (machine hours) and a setup a run.
    await onMap(ctx, (conn, library) => setDriver(conn, ctx.orgId, ctx.userId, assembly1, { basis: 'hour', label: 'Bench power', itemId: 'electricity', quantity: '1.5', unit: 'kWh', source: 'SIMULATED (R2 gate, second company): a centre power no export gives', sourceKind: 'simulated' }, library))
    await onMap(ctx, (conn, library) => setDriver(conn, ctx.orgId, ctx.userId, assembly1, { basis: 'batch', label: 'Setup', minutes: '30', source: 'SIMULATED (R5a gate, second company): a setup per run no export gives', sourceKind: 'simulated' }, library))
    const drawerId = (ok(await call(ctx, 'GET', '/products')).products as any[]).find((p) => p.name === 'Drawer').id
    const drawerBefore = ok(await call(ctx, 'GET', `/products/${drawerId}`)).answer.saved

    // 1. No bills and no journal: Site's empty state, as it was, with no ledger.
    let site = ok(await call(ctx, 'GET', '/site'))
    const EMPTY = "Drop the site's utility bills (or a DOE ITAC workbook) on Records and post them."
    expect(site).toEqual({ question: 'What does this site cost and emit, and what are we missing?', empty: EMPTY })

    // 2. The journal read, nothing placed: a whole ledger with no account types, so no cost is known. There is no ledger
    // to show (its bank, debts and tax beside its one cost always add up to its sales, $50,074.00); Site and Home say its 6
    // accounts wait and where.
    await drop('journal_items.csv')
    site = ok(await call(ctx, 'GET', '/site'))
    const waits = 'journal_items.csv does not say which accounts are costs, so 6 accounts wait and are not counted. Say where each goes on the Plant map, under Pools.'
    expect(site).toEqual({
      question: 'What does this site cost and emit, and what are we missing?', empty: EMPTY,
      costOpen: { headline: 'What it cost to make things in 2026 is not known yet', what: '6 accounts to place', said: waits, accounts: 6, where: 'map' },
    })
    let home = ok(await call(ctx, 'GET', '/home'))
    expect(home.missing[0]).toEqual({ what: '6 accounts to place', why: `What it cost to make things in 2026 is not known yet. ${waits}`, where: '/w/site/plant', place: 'Plant map' })
    expect(JSON.stringify([site, home])).not.toMatch(/50,?074/)

    // 3. Placed as Pools proposes (R5a): Expenses at the site's rest, every other account outside making. The tie:
    // $622.27 = the products $622.27 + unused $0.00 + materials $0.00 + not placed $0.00, shared as R5a's hand work.
    const pools = await withBooks(ctx.userId, ctx.orgId, (conn) => poolsState(conn, ctx.orgId))
    const journal = pools.files.find((f) => f.name === 'journal_items.csv')!
    expect(journal.lines.filter((x) => x.proposal.placed !== 'outside').map((x) => [x.name, x.amount])).toEqual([['Expenses', '622.27']])
    await onMap(ctx, (conn) => confirmProposals(conn, ctx.orgId, ctx.userId, journal.documentId))
    site = ok(await call(ctx, 'GET', '/site'))
    const l = site.ledger
    ties(l)
    expect([site.empty, site.costOpen]).toEqual([EMPTY, undefined])
    home = ok(await call(ctx, 'GET', '/home'))
    expect(home.missing.filter((x: any) => /to place/.test(x.what))).toEqual([])
    expect(l.headline).toBe('Where the $622.27 it cost to make things in 2026 went')
    expect(l.landings.map((x: any) => [x.label, x.amount, x.share])).toEqual([
      ['In the products', '622.27', '100.0'], ['Unused capacity', '0.00', '0.0'], ['Materials', '0.00', '0.0'], ['Not placed yet', '0.00', '0.0'],
    ])
    expect([l.base.outside, l.base.sales, l.base.simulated, l.said, l.insight]).toEqual(['49451.73', '-50074.00', false, 'Every dollar has a line, and the lines add up to the cent.', null])
    expect(l.base.said).toBe(`From journal_items.csv: every cost line of 2026 less $49,451.73 placed outside making (${ODOO_OUTSIDE.join(', ')}). Sales of $50,074.00 are not a cost.`)
    // No bills, so no bills pot: the site's rest is the spend alone, shared by machine hours.
    expect(l.pots).toEqual([{ pot: "The site's rest", in: '622.27', products: '622.27', unused: '0.00', notPlaced: '0.00', how: 'the spend placed there ($622.27), shared by machine hours' }])
    const line = (name: string) => (l.lines as any[]).find((x) => x.name === name)
    expect([line('Expenses').goesTo, line('Expenses').landsIn, line('Bank').landsIn, line('Product Sales').landsIn]).toEqual(["the site's rest", 'the products, shared by machine hours', 'not a cost of making', 'not a cost'])
    // The products one by one, as R5a's run lines: the Drawer, and the Table Top (a made part inside the Table).
    expect(l.products.rows.map((r: any) => [r.product, r.share])).toEqual(ODOO_SHARES)
    expect(l.products.rows.map((r: any) => [r.product, r.part, r.units, r.unit, r.total])).toEqual([['Drawer', false, '13', 'units', '605.75'], ['Table Top', true, '1', 'units', '16.52']])
    // A Drawer's share a unit is what its product page rose by once the journal was placed, within the cents.
    const drawerAfter = ok(await call(ctx, 'GET', `/products/${drawerId}`)).answer.saved
    const rose = D(drawerAfter.cost).minus(drawerBefore.cost)
    expect(D(l.products.rows[0].perUnit).minus(rose).abs().toNumber(), `${l.products.rows[0].perUnit} against ${rose}`).toBeLessThanOrEqual(0.000001)
  })
})
