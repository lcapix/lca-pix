/**
 * Stage B acceptance (06-build-stages.md): the bracket, WV0661's unit, the
 * rover and the Odoo table, built from cited inputs (tests/acceptance/cases)
 * and evaluated by the engine. Every expected number was worked by hand first
 * (03b-paper-walkthroughs.md, and the 2026-11-13 corrections recorded there).
 *
 *   pnpm test:acceptance
 *
 * Each gate returns what does not match, so the forced red can be checked too.
 */
import { describe, expect, it } from 'vitest'
import Decimal from 'decimal.js'
import { evaluate, explode, ModelError } from '@/lib/model/engine'
import type { Model, ProductResult } from '@/lib/model/types'
import { bracketModel } from './cases/bracket'
import { wv0661Model } from './cases/wv0661'
import { roverModel } from './cases/rover'
import { odooModel } from './cases/odoo'

const r = (x: string | number, places: number) => new Decimal(String(x)).toDecimalPlaces(places).toFixed(places)
const mismatch = (out: string[], what: string, got: string, want: string) => {
  if (got !== want) out.push(`${what}: got ${got}, want ${want}`)
}
const op = (res: ProductResult, id: string) => res.operations.find((o) => o.operationId === id)!

// ---- the bracket (03b B) ----
const BURDEN = '0.496' // BLS ECEC June 2026, manufacturing: benefits $16.12 on wages $32.50 an hour
function bracketGate(res: ProductResult): string[] {
  const out: string[] = []
  // R1 (doc 14): steel is USLCI's cold-rolled coil at IPCC AR6, 1.97347326 kg CO2e/kg (03b had worldsteel's 1.92). By hand:
  // Electricity at eGRID's US average as CO2e, 0.35163523784851 a kWh (R4; it was 0.350, the CO2 alone):
  // op10 0.80 x 1.97347326 + 0.0513 kWh x 0.35163523784851 = 1.596817496; op20 0.12 x 0.35163523784851 + 0.02 x 1.25 =
  // 0.067196229; op30 0.03 x 4.90 + 0.40 x 0.35163523784851 = 0.287654095; total 1.951667819.
  const want: Record<string, [string, string]> = { op10: ['1.1802', '1.597'], op20: ['0.4497', '0.067'], op30: ['0.8026', '0.288'], op40: ['0.1042', '0.000'] }
  for (const [id, [cost, kg]] of Object.entries(want)) {
    mismatch(out, `${id} cost`, r(op(res, id).cost, 4), cost)
    mismatch(out, `${id} kg`, r(op(res, id).kg, 3), kg)
  }
  mismatch(out, 'cost', r(res.cost, 4), '2.5367')
  mismatch(out, 'kg', r(res.kg, 3), '1.952')
  const burdened = new Decimal(res.cost).plus(new Decimal(res.costByCategory.labour ?? '0').times(BURDEN))
  mismatch(out, 'cost with burden', r(burdened.toFixed(), 4), '2.9189')
  return out
}

describe('the bracket', () => {
  const res = evaluate(bracketModel(), 'bracket', { asOf: '2026-11-13' })
  it('matches 03b on cost ($2.5367, $2.9189 with burden) and R1 and R4 on carbon (1.952 kg), each operation', () => {
    expect(bracketGate(res)).toEqual([])
  })
  it('says what is not counted and asks for it: the tab and the tape have no quantity', () => {
    expect(res.notCounted.map((i) => i.label).sort()).toEqual(['Packaging tape', 'Tab (steel)'])
    expect(res.questions.sort()).toEqual(['quantity:i-tab', 'quantity:i-tape'])
  })
  // 0.20 kg less steel: -0.2 x 1.97347326 = -0.394694652 kg.
  it('lighter blank what-if (0.60 kg): -0.395 kg and -$0.256, applied as a change, the base untouched', () => {
    const base = bracketModel()
    const what = evaluate(base, 'bracket', { asOf: '2026-11-13', changes: [{ kind: 'input.quantity', inputId: 'i-steel', quantity: '0.60', note: 'lighter blank, 0.60 kg' }] })
    expect(r(new Decimal(what.kg).minus(res.kg).toFixed(), 3)).toBe('-0.395')
    expect(r(new Decimal(what.cost).minus(res.cost).toFixed(), 3)).toBe('-0.256')
    expect(what.changesApplied).toEqual(['lighter blank, 0.60 kg'])
    expect(base.recipes['bracket-v1'].operations[0].inputs[0].quantity).toBe('0.80')
  })
  // +1%: 1.97347326 x 1.01 = 1.9932079926, so 0.8 x 0.0197347326 = +0.01578778608 kg (1.967455605 in all, R4). The change
  // is the same rule as the factor it replaces (industry), or the engine would still take the base one.
  it('forced red: steel factor +1% turns the gate red by 0.0158 kg', () => {
    const red = evaluate(bracketModel(), 'bracket', {
      asOf: '2026-11-13',
      changes: [{ kind: 'item.factor', itemId: 'steel', factor: { value: '1.9932079926', perUnit: 'kg', rule: 'industry', source: { label: 'forced red', kind: 'typed' } }, note: 'steel +1%' }],
    })
    expect(bracketGate(red)).toContain('kg: got 1.967, want 1.952')
    expect(r(new Decimal(red.kg).minus(res.kg).toFixed(), 4)).toBe('0.0158')
  })
})

// ---- WV0661's unit (03b A, P1) ----
describe("WV0661's unit, FY2024", () => {
  const res = evaluate(wv0661Model(), 'unit', { asOf: '2024-06-30' })
  const input = (id: string) => res.operations[0].inputs.find((i) => i.inputId === id)!
  it('per unit: 89.7829 kWh, 0.7394 MMBtu, 76.58 kg CO2e, $19.4519 paid', () => {
    expect(r(input('i-ec').quantity!, 4)).toBe('89.7829')
    expect(r(input('i-e2').quantity!, 4)).toBe('0.7394')
    expect(r(res.kg, 2)).toBe('76.58')
    expect(r(res.cost, 4)).toBe('19.4519')
  })
  it('for the year (x 5,200): 398.19 t; scope 1 204,224.5 kg; scope 2 location 193,969.5 kg; $101,150.00', () => {
    const year = (x: string) => new Decimal(x).times(5200)
    expect(r(year(res.kg).div(1000).toFixed(), 2)).toBe('398.19')
    expect(r(year(input('i-e2').kg!).toFixed(), 1)).toBe('204224.5')
    expect(r(year(input('i-ec').kg!).toFixed(), 1)).toBe('193969.5')
    expect(r(year(res.cost).toFixed(), 2)).toBe('101150.00')
  })
  it('demand and fees cost money and carry no carbon; nothing is left uncounted', () => {
    expect(input('i-ed').kg).toBe('0')
    expect(input('i-fee').kg).toBe('0')
    expect(res.notCounted).toEqual([])
  })
})

// ---- the rover (03b C, corrected 2026-11-13: purchased basis) ----
/** Mass of components with no factor, all the way down. */
function uncountedMass(res: ProductResult, times = new Decimal(1)): Decimal {
  let m = new Decimal(0)
  for (const o of res.operations)
    for (const i of o.inputs) {
      if (i.made) m = m.plus(uncountedMass(i.made, times.times(i.quantity!)))
      else if (!i.factor && i.massKg) m = m.plus(new Decimal(i.massKg).times(times))
    }
  return m
}
describe('the rover', () => {
  const model: Model = roverModel()
  const listed = evaluate(model, 'rover', { asOf: '2026-11-01' })
  const today = evaluate(model, 'rover', { asOf: '2026-11-13' })
  it('costs $1,330.38 at the published list prices and $1,599.78 at the prices read on 2026-11-11', () => {
    expect(r(listed.cost, 2)).toBe('1330.38')
    expect(r(today.cost, 2)).toBe('1599.78')
  })
  it('as purchased: 792 pieces, 9.284 kg', () => {
    const ex = explode(model, 'rover', '2026-11-13')
    const pieces = Object.entries(ex.items).reduce((a, [id, v]) => a.plus(new Decimal(v.quantity).times(v.unit === 'pack' ? model.items[id].perPurchase! : '1')), new Decimal(0))
    expect(pieces.toFixed()).toBe('792')
    expect(r(today.massKg, 3)).toBe('9.284')
  })
  it('26.69 kg CO2e with direct factors, 32.92 with proxies; motors, servos and ServoBlocks (3.130 kg) uncounted', () => {
    const direct = new Decimal(today.kgByRule.supplier).plus(today.kgByRule.industry).plus(today.kgByRule.global)
    expect(r(direct.toFixed(), 2)).toBe('26.69')
    expect(r(today.kg, 2)).toBe('32.92')
    expect(r(uncountedMass(today).toFixed(), 3)).toBe('3.130')
  })
})

// ---- the Odoo table (03 section 4) ----
describe("Odoo's table", () => {
  const { model, storedCost } = odooModel()
  it('explodes to 6 ply layers, 2 wear layers, 4 legs, 4 bolts, 10 screws and 180 minutes at Assembly 1', () => {
    const ex = explode(model, 'table', '2026-11-13').items
    const got = Object.fromEntries(Object.entries(ex).map(([k, v]) => [k, `${new Decimal(v.quantity).toFixed()} ${v.unit}`]))
    expect(got).toEqual({
      'ply-layer': '6 piece', 'wear-layer': '2 piece', 'table-leg': '4 piece', bolt: '4 piece', screw: '10 piece', 'wc-assembly-1': '180 min',
    })
  })
  it("rolls up below Odoo's stored standard costs, shown as variances: Table Top $113.56 vs $240.00", () => {
    const roll = (id: string) => r(evaluate(model, id, { asOf: '2026-11-13' }).cost, 2)
    expect([roll('wood-panel'), roll('table-top'), roll('table')]).toEqual(['40.00', '113.56', '223.68'])
    expect([storedCost['wood-panel'], storedCost['table-top'], storedCost['table']]).toEqual(['80.0', '240.0', '290.0'])
  })
  it('asks where the three lines that name no operation are consumed (Wood Panel, Bolt, Screw), counting them at the first operation meanwhile', () => {
    const qs = evaluate(model, 'table', { asOf: '2026-11-13' }).questions.filter((q) => q.startsWith('allocate:'))
    expect(qs.length).toBe(3)
  })
})

// ---- must-nevers ----
describe('must never', () => {
  it('a driver off an operation', () => {
    const m = bracketModel()
    m.recipes['bracket-v1'].unallocated.push({ id: 'x', itemId: 'electricity', label: 'stray', kind: 'driver', quantity: '1', unit: 'kWh', source: { label: 't', kind: 'typed' } })
    expect(() => evaluate(m, 'bracket', { asOf: '2026-11-13' })).toThrow(ModelError)
  })
  it('the same input counted twice (the cure electricity of the stored study)', () => {
    const m = bracketModel()
    const cure = m.recipes['bracket-v1'].operations[2].inputs[1]
    m.recipes['bracket-v1'].operations[3].inputs.push({ ...cure })
    expect(() => evaluate(m, 'bracket', { asOf: '2026-11-13' })).toThrow(/counted twice/)
  })
  it('a recipe that makes itself', () => {
    const m = bracketModel()
    m.recipes['bracket-v1'].operations[0].inputs.push({ id: 'loop', itemId: 'bracket', label: 'itself', kind: 'component', quantity: '1', unit: 'piece', source: { label: 't', kind: 'typed' } })
    expect(() => evaluate(m, 'bracket', { asOf: '2026-11-13' })).toThrow(/makes itself/)
  })
  it('a number with no source: every counted cost has a cited price, every counted carbon a cited factor', () => {
    for (const [m, id, asOf] of [[bracketModel(), 'bracket', '2026-11-13'], [wv0661Model(), 'unit', '2024-06-30'], [roverModel(), 'rover', '2026-11-13']] as const) {
      const walk = (res: ProductResult) => {
        for (const o of res.operations)
          for (const i of o.inputs) {
            if (i.made) { walk(i.made); continue }
            if (i.cost != null) expect(i.price?.source.label, `${id} ${i.label} price`).toBeTruthy()
            if (i.kg != null && i.kg !== '0') expect(i.factor?.source.label, `${id} ${i.label} factor`).toBeTruthy()
          }
      }
      walk(evaluate(m, id, { asOf }))
    }
  })
})
