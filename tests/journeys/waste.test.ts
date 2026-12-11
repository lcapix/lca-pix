/**
 * R6.14 item 3 (doc 14): waste as a step driver, with the manifests as the check.
 *
 * CC0015 from an empty company (tests/journeys/cc0015.ts), then its four e-Manifests and the hauler's four invoices
 * (SIMULATED, D1, tagged in each file) through Records as a person drops them: each manifest asks its waste's density
 * and is answered from NIOSH (Stoddard solvent, Sp.Gr 0.78), each invoice is confirmed and posted to 5500. Before a
 * person places it, the waste is "waste no step carries" and Home says so; the map proposes Machining from the records
 * (EPA Sector Notebook, Exhibit 15); placed there, every product's Machining step carries it per hour, and the check ties
 * to the kg and the cent. A changed step time shows as a gap, never hidden, until it is placed again.
 *
 * Every figure is the hand work's (research/v2/redesign/answer-sets/waste/waste-hand.py, its run in waste-hand.out.txt).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import Decimal from 'decimal.js'
import { describe, expect, it } from 'vitest'
import { company, query, request, type Company } from './support'
import { withBooks } from '@/lib/ledger/books'
import { loadWorkspace } from '@/lib/workspace/sql'
import { placeWaste, unplaceWaste, wasteState } from '@/lib/plant/waste'
import { stepEntries } from '@/lib/workspace/step-tree'
import { buildCC0015, call, CORPUS, ok, onMap, P1, P2 } from './cc0015'

const DIR = path.join(CORPUS, 'base-plant-cc0015')
const QUARTERS = [1, 2, 3, 4]
const D = (x: Decimal.Value) => new Decimal(x)

// The hand work (waste-hand.out.txt).
const HAND = {
  kg: '5521.4016281424', haul: '51030.00', price: '9.24221845', hours: '18240', perHour: '0.302708423',
  carried: { [P1]: '2760.70081776', [P2]: '2760.70081776' } as Record<string, string>, carriedKg: '5521.40163552',
  factor: '8.770287241957', carriedCo2e: '48424.278',
  perOne: { [P1]: '0.0605416846', [P2]: '0.0908125269' } as Record<string, string>,
  drift: { carried: '6211.57683996', gap: '-690.17521181760', hours: '20520', perHour: '0.269074153' },
}
const LABEL = 'Waste UN1268, Spent degreasing solvent from parts cleaning'
const NIOSH = '0.78'

const drop = async (ctx: Company, name: string) => ok(await request(ctx, { method: 'POST', path: ['files'], file: { buf: readFileSync(path.join(DIR, name)), name } }))
const fileOf = async (ctx: Company, name: string) => (ok(await call(ctx, 'GET', '/files')).files as any[]).find((x) => x.name.startsWith(name))
const one = async (ctx: Company, id: string) => ok(await call(ctx, 'GET', `/files/${id}`)).result
const stateOf = (ctx: Company) => withBooks(ctx.userId, ctx.orgId, async (conn) => {
  const { ws, meta } = await loadWorkspace(conn, ctx.orgId)
  return wasteState(conn, ctx.orgId, ws.period!.year!, ws.products, { rowOf: (p) => meta.products.get(p.id)?.itemId, partRowOf: (p, id) => meta.products.get(p.id)?.items.get(id)?.itemId })
})
const homeWaste = async (ctx: Company) => (ok(await call(ctx, 'GET', '/home')).missing as any[]).find((m) => m.what === 'Waste') ?? null
const siteWaste = async (ctx: Company) => (ok(await call(ctx, 'GET', '/site')).coverage as any[]).find((c) => c.what === 'Waste')
const near = (a: Decimal.Value, b: Decimal.Value, within: string) => D(a).minus(b).abs().lte(within)

describe('R6.14 item 3: waste as a step driver, the manifests its check', () => {
  it('CC0015: manifests and invoices through Records, placed at Machining, tie to the kg and the cent', { timeout: 600_000 }, async () => {
    const ctx = await company('Waste driver CC0015')
    const { p1, p2 } = await buildCC0015(ctx)
    expect((await homeWaste(ctx))?.why, 'no manifests: waste is missing, as before').toBe('scope 3 waste')

    // 1. Records: the manifests, the density answered once (the company keeps it), then the invoices.
    for (const q of QUARTERS) {
      const name = `CC0015-waste-manifest-2023-Q${q}-simulated.json`
      await drop(ctx, name)
      const f = await fileOf(ctx, name)
      const r = await one(ctx, f.id)
      if (r.asked.some((x: any) => x.code === 'density:UN1268')) ok(await call(ctx, 'POST', `/files/${f.id}/answers`, { answers: { 'density:UN1268': NIOSH } }))
      expect((await one(ctx, f.id)).asked.map((x: any) => x.code), `${name}: the density is answered`).toEqual([])
      expect(ok(await call(ctx, 'POST', `/files/${f.id}/post`, {})).posted.becomes).toBe('manifest')
    }
    const kept = await query(ctx, `SELECT code, answer FROM intake_layout_answers WHERE org_id = ? AND layout = 'epa-emanifest-json'`, [ctx.orgId])
    expect(kept.map((k) => [k.code, k.answer])).toEqual([['density:UN1268', NIOSH]])
    for (const q of QUARTERS) {
      const name = `CC0015-waste-invoice-2023-Q${q}-simulated.pdf`
      await drop(ctx, name)
      const f = await fileOf(ctx, name)
      ok(await call(ctx, 'POST', `/files/${f.id}/answers`, { answers: { confirm_reading: 'confirm' } }))
      ok(await call(ctx, 'POST', `/files/${f.id}/post`, { vendor: 'Hazardous waste hauler (simulated)', account: '5500' }))
    }

    // 2. Before a person places it: one stream, its kg and dollars, carried by no step, and the place proposed.
    const s0 = (await stateOf(ctx))!
    expect(s0.year).toBe(2023)
    expect(s0.streams.map((s) => [s.key, s.itemId, s.shipped, s.codes, s.method?.code, s.simulated, s.manifests.length])).toEqual([['UN1268', 'waste-stream-un1268', '1,870 gal', ['D001'], 'H020', true, 4]])
    const w0 = s0.streams[0]
    expect([w0.kg, w0.density?.kgPerL, w0.cost, w0.perKg, w0.label, w0.placed]).toEqual([HAND.kg, NIOSH, HAND.haul, HAND.price, LABEL, []])
    expect(s0.haulers.map((h) => [h.name, h.bills.length, h.total, h.streams])).toEqual([['Hazardous waste hauler (simulated)', 4, HAND.haul, ['UN1268']]])
    expect([w0.proposal?.place, w0.proposal?.basis, w0.proposal?.perBasis, w0.proposal?.work]).toEqual(['Machining', 'hour', HAND.perHour, '18,240 h of its steps\' time in 2023'])
    expect(w0.proposal?.why).toMatch(/^Machining, by its name: metal cutting and forming .* \(EPA Sector Notebook, .*Exhibit 15\); the manifests say "Spent degreasing solvent from parts cleaning"$/)
    // Shreya, 2026-12-10: steps carry waste carbon only. With no P&L in the books, the hauler's dollars split over the
    // wastes by kg tie to the invoices to the cent, and no P&L line holds them.
    expect(s0.check).toMatchObject({ manifestsKg: HAND.kg, carriedKg: '0', notCarriedKg: HAND.kg, tiesKg: true, haulerCost: HAND.haul, carriedCost: '0.00', splitCost: HAND.haul, tiesCost: true, overhead: [], unknownKg: [] })
    expect(s0.check.heldBy).toBe("a step carries a waste's carbon only, and no P&L line in the books holds the hauler's dollars")
    expect(s0.check.notCarried.map((n) => [n.key, n.kg, n.cost])).toEqual([['UN1268', HAND.kg, HAND.haul]])
    // Home no longer says "Waste: missing": it says what no step carries and sends the person to the Plant map.
    const h0 = await homeWaste(ctx)
    expect([h0?.why, h0?.where, h0?.place]).toEqual(['4 waste manifests shipped in 2023, 5,521.40 kg: 5,521.40 kg no step carries: confirm where UN1268 is made on the Plant map', '/w/site/plant', 'Plant map'])
    expect((await siteWaste(ctx)).status).toBe('partial')
    const before: Record<string, any> = { [P1]: ok(await call(ctx, 'GET', `/products/${p1}`)).answer.saved, [P2]: ok(await call(ctx, 'GET', `/products/${p2}`)).answer.saved }

    // 3. The person confirms the proposal on the Plant map.
    const placed = await onMap(ctx, (conn) => placeWaste(conn, ctx.orgId, ctx.userId, 'UN1268', { placeId: w0.proposal!.placeId }))
    expect(placed.perBasis).toBe(HAND.perHour)
    const s1 = (await stateOf(ctx))!
    const w1 = s1.streams[0]
    expect(w1.placed.map((p) => [p.place, p.basis, p.perBasis])).toEqual([['Machining', 'hour', HAND.perHour]])
    expect(w1.placed[0].source).toBe('4 manifests of 2023: 1,870 gal of UN1268 at 0.78 kg/L, the density given on Records, = 5,521.40 kg, over 18,240 h of Machining\'s steps (units made x routing time)')
    expect(w1.carried?.by.map((b) => [b.product, b.units, b.kg])).toEqual([[P1, '45600', HAND.carried[P1]], [P2, '30400', HAND.carried[P2]]])
    expect(D(w1.carried!.kg).toFixed()).toBe(HAND.carriedKg)
    // The check: carried plus not carried is the manifests' total to the kg. The steps carry the carbon at $0; with no
    // P&L, the hauler's dollars split over the wastes tie to the invoices to the cent.
    expect([s1.check.tiesKg, s1.check.tiesCost, s1.check.notCarriedKg, s1.check.carriedCost, s1.check.splitCost, s1.check.notCarried]).toEqual([true, true, '0', '0.00', HAND.haul, []])
    expect(near(s1.check.carriedKg, HAND.kg, '0.00001'), `${s1.check.carriedKg} vs ${HAND.kg}`).toBe(true)
    expect(D(s1.check.carriedKgCo2e).toDecimalPlaces(3).toFixed(3)).toBe(HAND.carriedCo2e)
    expect(s1.check.said).toMatch(/together the manifests' total, to the kg\. The hauler's invoices come to \$51,030\.00, split over the wastes by kg to the cent: steps carry the waste's carbon at \$0, and no P&L line in the books holds the hauler's dollars\.$/)

    // The Library item: no price (a step carries its carbon only), EPA's factor per kg (published) on the hauler's dollars
    // per kg, scope 3 category 5.
    const lib = ok(await call(ctx, 'GET', '/library'))
    const item = lib.items.find((i: any) => i.id === 'waste-stream-un1268')
    expect([item?.category, item?.prices?.length ?? 0, item?.factors?.[0]?.value, item?.factors?.[0]?.source?.kind, item?.factors?.[0]?.rule]).toEqual(['consumable', 0, HAND.factor, 'published', 'industry'])
    expect(item.factors[0].source.label).toBe("EPA Supply Chain GHG Emission Factors v1.3, NAICS 562211 Hazardous Waste Treatment and Disposal: 0.988 kg CO2e per 2022 USD (with margins) x CPI-U 292.655/304.702 x the hauler's $9.24221845/kg (Hub 2025 Table 9 and WARM v16 have no row for it)")
    const [scope] = await query(ctx, `SELECT g.scope, g.scope3_category FROM item_factors f JOIN ghg_factors g ON g.factor_id = f.factor_id AND g.org_id = f.org_id JOIN stock_items s ON s.item_id = f.item_id AND s.org_id = f.org_id WHERE f.org_id = ? AND s.item_key = 'waste-stream-un1268'`, [ctx.orgId])
    expect([Number(scope.scope), Number(scope.scope3_category)]).toEqual([3, 5])

    // 4. The step panel: each product's Machining step shows the waste line with its working, as it shows its energy.
    const after: Record<string, any> = { [P1]: ok(await call(ctx, 'GET', `/products/${p1}`)).answer.saved, [P2]: ok(await call(ctx, 'GET', `/products/${p2}`)).answer.saved }
    const out: Record<string, any> = {}
    for (const n of [P1, P2]) {
      const m = stepEntries(after[n]).find((e) => e.op.name === 'Machining')!
      const w = m.flows.find((i) => i.label === LABEL)!
      expect(w, `${n}: ${m.flows.map((i) => i.label)}`).toBeTruthy()
      // The engine shows a quantity to 8 places and its working to 6 (its fmt); the hand work's per one, so rounded.
      const at = (places: number) => D(HAND.perOne[n]).toDecimalPlaces(places).toFixed()
      expect([w.quantity, w.unit, w.waste, w.fromPlace?.place], n).toEqual([at(8), 'kg', true, 'Machining'])
      expect(w.math?.place, n).toBe(`Machining, ${HAND.perHour} kg per hour there x ${n === P1 ? '0.2' : '0.3'} h per one made`)
      expect([w.cost, w.math?.cost], n).toEqual(['0', "$0 on the step: a step carries a waste's carbon only, and no P&L line in the books holds the hauler's dollars"])
      expect(w.math?.kg, n).toBe(`${at(6)} kg x ${HAND.factor} kg/kg = ${D(HAND.perOne[n]).times(HAND.factor).toDecimalPlaces(4).toFixed()} kg`)
      // The product's carbon moves by its waste and nothing else; its cost does not move (the hauler's dollars are the books').
      const kg = D(w.kg!)
      expect(after[n].cost, `${n} cost`).toBe(before[n].cost)
      expect(near(D(after[n].kg).minus(before[n].kg), kg, '0.00000001'), `${n} kg moved`).toBe(true)
      expect(after[n].costByCategory, n).toEqual(before[n].costByCategory)
      out[n] = { perOne: { kg: w.quantity, cost: w.cost, kgCo2e: w.kg, math: w.math }, product: { before: { cost: before[n].cost, kg: before[n].kg }, after: { cost: after[n].cost, kg: after[n].kg } } }
    }
    // Every kg has a place: Home no longer lists waste, and Site says how it is covered.
    expect(await homeWaste(ctx), 'Home lists nothing for waste').toBeNull()
    const sw = await siteWaste(ctx)
    expect([sw.status, sw.from]).toEqual(['yes', "4 waste manifests shipped in 2023: 5,521.40 kg, carried by Machining's steps, with what no step carries adding up to the manifests to the kg; steps carry its carbon only, and no P&L line in the books holds the hauler's $51,030.00"])
    // The bills check is untouched: waste is no utility the bills meter.
    expect(ok(await call(ctx, 'GET', '/site')).reconciliation.tied).toBe(true)

    // 5. Drift: product 1's Machining takes 15 minutes, not 12. The steps now carry more than the manifests ship: the
    // check says so and asks for it to be placed again; placed again, it ties.
    const recipe = Object.values(ok(await call(ctx, 'GET', `/products/${p1}`)).model.recipes)[0] as any
    const mach = recipe.operations.find((o: any) => o.name === 'Machining')
    ok(await call(ctx, 'POST', `/products/${p1}/edit`, { action: 'setStepTime', args: { operationId: mach.id, quantity: '15', unit: 'min', perOne: true } }))
    ok(await call(ctx, 'POST', `/products/${p1}/save`, { note: 'waste journey: Machining takes 15 minutes (SIMULATED, D1)' }))
    const s2 = (await stateOf(ctx))!
    expect([D(s2.streams[0].carried!.kg).toFixed(), s2.streams[0].gapKg, s2.check.tiesKg]).toEqual([HAND.drift.carried, D(HAND.drift.gap).toFixed(), false])
    expect(s2.check.said).toMatch(/UN1268: the steps carry 6,211\.58 kg against the manifests' 5,521\.40 kg, because the steps' hours or the units made changed since it was placed: place it again\./)
    expect((await homeWaste(ctx))?.why).toBe("4 waste manifests shipped in 2023, 5,521.40 kg: the steps carry 6,211.58 kg against the manifests' 5,521.40 kg: place UN1268 again on the Plant map, since the steps' hours or the units made changed")
    const again = await onMap(ctx, (conn) => placeWaste(conn, ctx.orgId, ctx.userId, 'UN1268', { placeId: w0.proposal!.placeId }))
    expect(again.perBasis).toBe(HAND.drift.perHour)
    const s3 = (await stateOf(ctx))!
    expect([s3.check.tiesKg, s3.check.tiesCost, s3.streams[0].placed.length]).toEqual([true, true, 1])
    expect(await homeWaste(ctx)).toBeNull()

    // 6. A stream nobody places stays visible as waste no step carries.
    await onMap(ctx, (conn) => unplaceWaste(conn, ctx.orgId, ctx.userId, 'UN1268'))
    const s4 = (await stateOf(ctx))!
    expect([s4.check.carriedKg, s4.check.notCarriedKg, s4.check.splitCost, s4.check.tiesKg, s4.check.tiesCost]).toEqual(['0', HAND.kg, HAND.haul, true, true])
    expect((await homeWaste(ctx))?.why).toMatch(/: 5,521\.40 kg no step carries: confirm where UN1268/)
    const off = ok(await call(ctx, 'GET', `/products/${p2}`)).answer.saved
    expect(stepEntries(off).find((e) => e.op.name === 'Machining')!.flows.some((i) => i.label === LABEL), 'no step carries it once unplaced').toBe(false)

    if (process.env.WASTE_OUT) writeFileSync(process.env.WASTE_OUT, JSON.stringify({ before: s0, placed: s1, drift: s2, placedAgain: s3.check, unplaced: s4.check, steps: out, home: { before: h0, site: sw } }, null, 2))
  })
})
