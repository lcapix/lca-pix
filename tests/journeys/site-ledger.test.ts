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
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import { describe, expect, it } from 'vitest'
import { company, request } from './support'
import { withBooks } from '@/lib/ledger/books'
import { confirmProposals, poolsState, setPlaceCapacity } from '@/lib/plant/pools-state'
import { buildCC0015, call, CORPUS, ok, onMap, P1, P2 } from './cc0015'

const D = (x: Decimal.Value) => new Decimal(x)
const sum = (xs: Decimal.Value[]) => xs.reduce<Decimal>((a, x) => a.plus(x), D(0))
const DIR = path.join(CORPUS, 'base-plant-cc0015')
const PL = 'CC0015-profit-and-loss-simulated.xlsx'
const PAY = 'CC0015-payroll-simulated.xlsx'
const landing = (l: any, k: string) => l.landings.find((x: any) => x.key === k).amount as string

/** The tie, whatever the state: the four landings are the base to the cent, each part adds up, nothing has no line. */
function ties(l: any) {
  expect(sum(l.landings.map((x: any) => x.amount)).toFixed(2), 'the four landings are the base').toBe(l.base.amount)
  expect(landing(l, 'products')).toBe(l.products.amount)
  expect(sum(l.products.rows.map((r: any) => r.total)).toFixed(2), 'the products one by one add up').toBe(l.products.amount)
  for (const r of l.products.rows) expect(sum([...r.places.map((x: any) => x.amount), r.carried, r.share]).toFixed(2), r.product).toBe(r.total)
  expect(landing(l, 'unused')).toBe(l.unused.amount)
  expect(sum(l.unused.places.map((p: any) => p.amount)).toFixed(2)).toBe(l.unused.amount)
  expect(landing(l, 'materials')).toBe(l.materials.amount)
  expect(sum(l.materials.lines.map((x: any) => x.amount)).toFixed(2)).toBe(l.materials.amount)
  expect(sum(l.notPlaced.lines.map((x: any) => x.amount)).toFixed(2), 'not placed is its named lines').toBe(l.notPlaced.amount)
  // Every dollar has a line: none is left that the ledger cannot name.
  expect(l.notPlaced.lines.filter((x: any) => !x.named), JSON.stringify(l.notPlaced.lines)).toEqual([])
  expect(l.tied).toBe(true)
  // The places and pools pass on what they take in: to the products, unused, or not placed.
  for (const p of l.pots) expect(sum([p.products, p.unused, p.notPlaced]).toFixed(2), p.pot).toBe(D(p.in).toFixed(2))
  if (l.base.from === 'accounts') {
    // Every line of the profit and loss is listed with where it goes, and those in making are the base.
    expect(sum(l.lines.filter((x: any) => x.inMaking).map((x: any) => x.amount)).toFixed(2), 'the lines in making are the base').toBe(l.base.amount)
    for (const x of l.lines) expect([x.goesTo, x.landsIn].every((w: string) => w.length > 0), JSON.stringify(x)).toBe(true)
  }
}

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
  })
})
