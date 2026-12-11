/**
 * Doc 14 item 1, its pricing half: the parts priced from the plant's own purchase records, and the Site ledger following
 * those dollars into the products. Built from an empty company as a person would: CC0015 (tests/journeys/cc0015.ts), its
 * profit and loss and payroll placed on Pools with the capacities confirmed (R5a's clicks), then the year's purchases
 * (CC0015-purchases-2023-simulated.xlsx, SIMULATED, D1, tagged) dropped on Records and its columns confirmed.
 *
 * Every figure is checked against the hand work, research/v2/redesign/answer-sets/purchases (purchases-hand.py, its
 * output purchases-hand.out.json), which reads the xlsx files itself.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import { describe, expect, it } from 'vitest'
import { company, query, request, type Company } from './support'
import { withBooks } from '@/lib/ledger/books'
import { confirmProposals, poolsState, setPlaceCapacity } from '@/lib/plant/pools-state'
import { stepEntries } from '@/lib/workspace/step-tree'
import { buildCC0015, call, CORPUS, ok, onMap, P1, P2 } from './cc0015'
import { ties } from './ledger-ties'

const D = (x: Decimal.Value) => new Decimal(x)
const sum = (xs: Decimal.Value[]) => xs.reduce<Decimal>((a, x) => a.plus(x), D(0))
const DIR = path.join(CORPUS, 'base-plant-cc0015')
const PL = 'CC0015-profit-and-loss-simulated.xlsx'
const PAY = 'CC0015-payroll-simulated.xlsx'
const BUY = 'CC0015-purchases-2023-simulated.xlsx'
const ANSWERS = path.join(CORPUS, '..', 'research', 'v2', 'redesign', 'answer-sets', 'purchases', 'purchases-hand.out.json')

const drop = async (ctx: Company, name: string) => ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(DIR, name)), name } }))
const fileOf = async (ctx: Company, name: string) => (ok(await call(ctx, 'GET', '/files')).files as any[]).find((x) => x.name.startsWith(name))
/** Every question a file asks, answered as proposed (its columns confirmed as read). */
const confirm = async (ctx: Company, name: string) => {
  const f = await fileOf(ctx, name)
  const one = ok(await call(ctx, 'GET', `/files/${f.id}`))
  if (one.result.asked.length) ok(await call(ctx, 'POST', `/files/${f.id}/answers`, { answers: Object.fromEntries(one.result.asked.map((q: any) => [q.code, q.proposed])) }))
  return ok(await call(ctx, 'GET', `/files/${f.id}`))
}
const inputsOf = (answer: any) => [...answer.operations.flatMap((o: any) => o.inputs), ...answer.unallocated]
const stepOf = (answer: any, name: string) => stepEntries(answer).find((e) => e.op.name === name)!

describe('doc 14 item 1: parts priced from the plant purchases, CC0015 from empty', () => {
  it('prices each part a purchase matches, from its rows, and the ledger follows them into the products to the cent', { timeout: 300_000 }, async () => {
    const hand = JSON.parse(readFileSync(ANSWERS, 'utf8'))
    const ctx = await company('Purchase prices CC0015')
    const { p1, p2 } = await buildCC0015(ctx)
    for (const name of [PL, PAY]) { await drop(ctx, name); await confirm(ctx, name) }
    const pools = await withBooks(ctx.userId, ctx.orgId, (conn) => poolsState(conn, ctx.orgId))
    for (const f of pools.files) await onMap(ctx, (conn) => confirmProposals(conn, ctx.orgId, ctx.userId, f.documentId))
    for (const p of pools.proposals) await onMap(ctx, (conn) => setPlaceCapacity(conn, ctx.orgId, ctx.userId, Number(p.placeId), p.hours, p.source))

    // Before the purchases: the parts have no price, so the products cost their places, bills and share alone, and the
    // ledger keeps every materials dollar in Materials (R5a's tie).
    const ledger0 = ok(await call(ctx, 'GET', '/site')).ledger
    ties(ledger0)
    expect([ledger0.landings[2].label, ledger0.materials.inProducts, ledger0.materials.parts]).toEqual(['Materials', '0.00', []])
    const before: Record<string, any> = { [P1]: ok(await call(ctx, 'GET', `/products/${p1}`)).answer.saved, [P2]: ok(await call(ctx, 'GET', `/products/${p2}`)).answer.saved }
    for (const n of [P1, P2]) for (const i of inputsOf(before[n]).filter((x: any) => x.kind === 'component')) expect(i.notCounted, `${n} ${i.label}`).toContain(`no price for ${i.label} on ${before[n].asOf}`)

    // 1. The purchases dropped on Records and its columns confirmed: the three parts on the parts list are priced from
    // their own lines, each the year's spend over the quantity, and Records says what was priced and what was not.
    await drop(ctx, BUY)
    const read = await confirm(ctx, BUY)
    expect([read.result.kind.value, read.result.status]).toEqual(['purchases', 'stated'])
    const notes: string[] = read.result.read.notes
    expect(notes[0]).toMatch(/^Read only: 264 purchase lines/)
    expect(notes[1]).toBe(`Prices from these purchases (the year's spend / quantity, kept on the item): ${hand.priced.map((p: any) => `${p.item} $${p.price}/${p.unit} (${p.quantityWords} ${p.unit} for ${p.amountWords}, ${p.lines} lines)`).join('; ')}`)
    expect(notes[2]).toBe(`Bought by the dollar, so no price (no quantity in one unit on their lines): ${hand.dollarOnly.length} items, ${hand.dollarOnlyTotalWords}: ${hand.dollarOnly.map((x: any) => x.item).join('; ')}`)
    expect(notes.length).toBe(3)

    // The Library: each part's price is the record, its source the file, the item and the rows it came from.
    const lib = ok(await call(ctx, 'GET', '/library'))
    for (const p of hand.priced) {
      const item = [...lib.items, ...lib.bought].find((x: any) => x.name === p.item)
      const price = item.prices.find((x: any) => x.perUnit === p.unit)
      expect([price.value, price.source.kind, price.source.year, price.validFrom, price.source.label], p.item).toEqual([p.price, 'record', 2023, '2023-01-01', p.label])
      expect(item.prices.length, `${p.item}: one price per kg in force`).toBe(1)
    }
    // Each name is kept as the item's, with the purchases' document and rows (the identity code's own record).
    const buyId = Number(String((await fileOf(ctx, BUY)).id).replace(/^d/, ''))
    const names = await query(ctx, `SELECT ii.name, ii.matched_by, ii.rule, ii.found_at, s.item_name FROM item_identities ii JOIN stock_items s ON s.item_id = ii.item_id AND s.org_id = ii.org_id
                                    WHERE ii.org_id = ? AND ii.kind = 'invoice_text' AND ii.document_id = ? ORDER BY ii.name`, [ctx.orgId, buyId])
    expect(names.map((r: any) => [r.name, r.item_name, r.matched_by, r.rule, r.found_at])).toEqual(hand.priced.map((p: any) => [p.item, p.item, 'rule', 'name', `${BUY} ${p.rowsWords}`]))

    // 2. The products: each part costs its quantity a piece at the purchase price, the step panel says so with the
    // engine's working, and the price's source is the purchase rows.
    const after: Record<string, any> = { [P1]: ok(await call(ctx, 'GET', `/products/${p1}`)).answer.saved, [P2]: ok(await call(ctx, 'GET', `/products/${p2}`)).answer.saved }
    for (const n of [P1, P2]) {
      const hp = hand.products.find((x: any) => x.product === n)
      for (const part of hp.parts) {
        const i = inputsOf(after[n]).find((x: any) => x.label === part.item)
        expect([i.price.value, i.price.source.kind, i.price.source.label, i.cost, i.notCounted], `${n} ${part.item}`).toEqual([part.price, 'record', hand.priced.find((p: any) => p.item === part.item).label, part.cost, []])
        expect(i.math.cost, `${n} ${part.item}`).toBe(part.math)
      }
      // The product's cost rises by its parts, to the cent of a cent (the engine keeps 8 places).
      expect(D(after[n].cost).minus(before[n].cost).toFixed(8), n).toBe(D(hp.partsPerPiece).toFixed(8))
    }
    const m1 = stepOf(after[P1], 'Machining').flows.find((x: any) => x.label === 'Aluminium frame stock')!
    expect(m1.math?.cost).toBe('0.3 kg x $6.266298/kg = $1.8799')
    expect(m1.price?.source.label).toMatch(new RegExp(`^${BUY.replace(/\./g, '\\.')}: Aluminium frame stock, 13,680 kg for \\$85,722\\.96 in 2023`))

    // 3. The Site ledger: the parts the products used in 2023 (units made x quantity a piece x purchase price) leave
    // Materials and land in the products, to the cent; what is left in Materials is named line by line.
    const l = ok(await call(ctx, 'GET', '/site')).ledger
    ties(l)
    expect(l.landings.map((x: any) => [x.label, x.amount, x.share])).toEqual(hand.ledger.landings)
    expect([l.base.amount, l.materials.total, l.materials.inProducts, l.materials.amount]).toEqual([D(hand.ledger.base).toFixed(2), hand.ledger.materials, hand.ledger.inProducts, hand.ledger.left])
    expect(l.materials.parts.map((x: any) => [x.item, x.bought, x.used, x.left])).toEqual(hand.ledger.items.map((x: any) => [x.item, x.bought, x.used, x.left]))
    expect(l.materials.parts.map((x: any) => [x.item, x.byProduct.map((b: any) => [b.product, D(b.used).toFixed(8)])])).toEqual(hand.ledger.items.map((x: any) => [x.item, x.byProduct.map((b: any) => [b.product, D(b.used).toFixed(8)])]))
    expect(l.materials.left.map((x: any) => [x.what, x.amount])).toEqual(hand.dollarOnly.map((x: any) => [x.item, x.amount]))
    for (const x of l.materials.left) expect(x.why, x.what).toMatch(/^bought by the dollar/)
    // Each product carries its parts, split by largest remainder, on top of what it carried before; a unit is still the
    // product page's own cost a piece, within the cents the ledger rounds to.
    for (const [pid, n] of [[p1, P1], [p2, P2]] as const) {
      const r = l.products.rows.find((x: any) => x.product === n), r0 = ledger0.products.rows.find((x: any) => x.product === n)
      const hb = hand.ledger.byProduct.find((x: any) => x.product === n)
      expect([r.parts, r.total], n).toEqual([hb.parts, D(r0.total).plus(hb.parts).toFixed(2)])
      expect([r.carried, r.share, r.places], n).toEqual([r0.carried, r0.share, r0.places])
      const saved = ok(await call(ctx, 'GET', `/products/${pid}`)).answer.saved
      expect(D(saved.cost).minus(hand.products.find((x: any) => x.product === n).perPieceAfter).abs().toNumber(), `${n}: ${saved.cost} a piece`).toBeLessThanOrEqual(0.000001)
      expect(D(r.perUnit).minus(saved.cost).abs().toNumber(), `${n}: ${r.perUnit} against ${saved.cost}`).toBeLessThanOrEqual(0.000001)
    }
    expect(l.lines.filter((x: any) => x.goesTo === 'the parts').map((x: any) => x.landsIn)).toEqual(Array(3).fill("the products, as their parts at the purchases' prices; the rest stays in materials"))
    // The purchases post nothing: no line of the file is placed on Pools (the profit and loss counts these dollars).
    expect(await query(ctx, `SELECT count(*)::int AS n FROM pool_lines WHERE org_id = ? AND document_id = ?`, [ctx.orgId, buyId])).toEqual([{ n: 0 }])
  })
  it('purchases dropped first, in an empty company: the names wait, and the parts are priced from them once the items are made', { timeout: 300_000 }, async () => {
    const hand = JSON.parse(readFileSync(ANSWERS, 'utf8'))
    const ctx = await company('Purchase prices first')
    await drop(ctx, BUY)
    const early = await confirm(ctx, BUY)
    // No item has the parts' names yet: listed as matching nothing, never guessed.
    expect(early.result.read.notes[1]).toBe(`Matches no item, so not priced (no item in the Library or on a product has the name): ${hand.priced.map((p: any) => `${p.item} (${p.quantityWords} ${p.unit} for ${p.amountWords}, ${p.lines} lines)`).join('; ')}`)
    // The base plant built after, by clicks (its Library items, then its products): each waiting name is settled by the
    // item that now has it, and priced from the purchases as if they had come last.
    const { p1, p2 } = await buildCC0015(ctx)
    const read = ok(await call(ctx, 'GET', `/files/${(await fileOf(ctx, BUY)).id}`))
    expect(read.result.read.notes[1]).toMatch(/^Prices from these purchases/)
    expect(read.result.read.notes.filter((n: string) => /^Matches no item/.test(n))).toEqual([])
    for (const [pid, n] of [[p1, P1], [p2, P2]] as const) {
      const saved = ok(await call(ctx, 'GET', `/products/${pid}`)).answer.saved
      const hp = hand.products.find((x: any) => x.product === n)
      for (const part of hp.parts) {
        const i = inputsOf(saved).find((x: any) => x.label === part.item)
        expect([i.price.value, i.price.source.kind, i.price.source.label, i.cost, i.math.cost], `${n} ${part.item}`).toEqual([part.price, 'record', hand.priced.find((p: any) => p.item === part.item).label, part.cost, part.math])
      }
    }
  })
})
