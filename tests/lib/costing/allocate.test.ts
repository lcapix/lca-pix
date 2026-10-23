// The allocation engine on WV0661's real annual streams (DOE ITAC), keyed only
// by what the record gives: the average monthly peak (1,953 kW-months / 12)
// over the 2,080 production hours bounds production at 338,520 kWh, so at
// least 128,351 kWh is base load and stays on the facility; demand follows
// the peak, which the one production centre sets; fees and gas have no key
// in the record and stay on the facility.
import { describe, expect, it } from 'vitest'
import { activityRate, allocate, splitByKeys, type PoolLine } from '@/lib/costing/allocate'
import { money } from '@/lib/exact-money'
import { streamCents, WV0661 } from '../../fixtures/wv0661'

const GEN = 1 // the facility's general centre (it keeps base load)
const PROD = 2 // the production centre
const A = { energy: 5200, demand: 5210, fees: 5220, gas: 5300 }
const dollars = (c: number | null) => (Number(c) / 100).toFixed(2)
const usage = (code: string) => WV0661.streams.find((s) => s.code === code)!.usage!

const pool: PoolLine[] = [
  { cost_center_id: GEN, account_id: A.energy, currency: 'USD', amount: dollars(streamCents(WV0661, 'EC')) },
  { cost_center_id: GEN, account_id: A.demand, currency: 'USD', amount: dollars(streamCents(WV0661, 'ED')) },
  { cost_center_id: GEN, account_id: A.fees, currency: 'USD', amount: dollars(streamCents(WV0661, 'EF')) },
  { cost_center_id: GEN, account_id: A.gas, currency: 'USD', amount: dollars(streamCents(WV0661, 'E2')) },
]
const productionKwh = (usage('ED') / 12) * WV0661.plant.productionHours.value!
const baseLoadKwh = usage('EC') - productionKwh

describe('allocation, exact and reconciled (WV0661)', () => {
  it('the record bounds production at 338,520 kWh, base load at least 128,351 kWh', () => {
    expect([productionKwh, baseLoadKwh]).toEqual([338520, 128351])
  })

  it('energy by kWh, demand by the peak; base load, fees and gas stay; the centres add back to $101,150.00', () => {
    const r = allocate(pool, [
      { rule_id: 1, from_center_id: GEN, account_ids: [A.energy], shares: [{ to_center_id: PROD, key: productionKwh }, { to_center_id: GEN, key: baseLoadKwh }] },
      { rule_id: 2, from_center_id: GEN, account_ids: [A.demand], shares: [{ to_center_id: PROD, key: 1 }] },
    ])
    const at = (c: number, a: number) => r.lines.find((l) => l.cost_center_id === c && l.account_id === a)?.amount ?? '0.00'
    expect(at(PROD, A.energy)).toBe('34944.63')
    expect(at(GEN, A.energy)).toBe('13249.37')
    expect(at(PROD, A.demand)).toBe('21279.00')
    expect([at(GEN, A.fees), at(GEN, A.gas)]).toEqual(['8580.00', '23097.00'])
    expect(r.reconciliation).toEqual([{ currency: 'USD', ledger: '101150.00', allocated: '101150.00', difference: '0.00' }])
    expect(r.moved.map((m) => [m.rule_id, m.to_center_id, m.amount])).toEqual([[1, PROD, '34944.63'], [2, PROD, '21279.00']])
  })

  it('cost and carbon may use different keys (D11): the same pool, its own rules, each reconciled', () => {
    const carbonKeyed = allocate(pool, [{ rule_id: 9, from_center_id: GEN, account_ids: [A.demand], shares: [{ to_center_id: GEN, key: 1 }] }])
    expect(carbonKeyed.reconciliation[0].difference).toBe('0.00')
    expect(carbonKeyed.moved).toEqual([])
  })

  it('splits keep every cent: three equal keys of $100.00', () => {
    expect(splitByKeys(money('100.00')!, [1, 1, 1]).map((m) => m.toFixed(2))).toEqual(['33.33', '33.33', '33.34'])
  })
})

describe('activity rate and unused capacity', () => {
  it("production's pool over its practical hours; with no hours recorded yet, all of it is unused capacity", () => {
    const r = activityRate({ cost_center_id: PROD, currency: 'USD', pool: '56223.63' }, { driver: 'h', practical_capacity: WV0661.plant.productionHours.value!, used: 0 })
    expect(r).toMatchObject({ rate: '27.03059135', used_cost: '0.00', unused_cost: '56223.63' })
  })
  it('more used than the practical capacity is refused, never floored', () => {
    expect(() => activityRate({ cost_center_id: PROD, currency: 'USD', pool: '1.00' }, { driver: 'h', practical_capacity: 10, used: 11 })).toThrow(/capacity is too low/)
  })
})

// SAP's Global Bike controlling case (GBI 2.40, CO-CCA lecturer notes, "Result
// Verification"): the canteen's $150,000 assessed by headcount (assembly 15,
// maintenance 5, the canteen's own 5 keep their share); maintenance's $90,000
// over 1,800 hours is $50.00 an hour; assembly's $270,000 ($150,000 of its own,
// $90,000 assessed, $30,000 of maintenance) over 6,000 hours is $45.00, of
// which $25.00 variable and $20.00 fixed. The notes give maintenance's $30,000
// to assembly as a cost; 600 hours is that over $50.00.
describe("GBI's cost centre case, by hand", () => {
  const CA = 10
  const MA = 11
  const AS = 12
  const gbi: PoolLine[] = [
    { cost_center_id: CA, account_id: 700000, currency: 'USD', amount: '60000.00' },
    { cost_center_id: CA, account_id: 741000, currency: 'USD', amount: '90000.00' },
    { cost_center_id: MA, account_id: 700000, currency: 'USD', amount: '60000.00' },
    { cost_center_id: AS, account_id: 700000, currency: 'USD', amount: '150000.00' },
  ]
  const centre = (r: ReturnType<typeof allocate>, c: number) => r.lines.filter((l) => l.cost_center_id === c).reduce((t, l) => t.plus(money(l.amount)!), money(0)!).toFixed(2)

  it('maintenance: $90,000 over 1,800 hours, $50.00', () => {
    const r = allocate(gbi, [{ rule_id: 1, from_center_id: CA, account_ids: null, shares: [{ to_center_id: AS, key: 15 }, { to_center_id: MA, key: 5 }, { to_center_id: CA, key: 5 }] }])
    expect([centre(r, AS), centre(r, MA), centre(r, CA)]).toEqual(['240000.00', '90000.00', '30000.00'])
    expect(activityRate({ cost_center_id: MA, currency: 'USD', pool: centre(r, MA) }, { driver: 'h', practical_capacity: 1800, used: 1800 }).rate).toBe('50.00000000')
  })

  it('assembly: $270,000 over 6,000 hours, $45.00 ($25.00 variable, $20.00 fixed)', () => {
    const r = allocate(gbi, [
      { rule_id: 1, from_center_id: CA, account_ids: null, shares: [{ to_center_id: AS, key: 15 }, { to_center_id: MA, key: 5 }, { to_center_id: CA, key: 5 }] },
      { rule_id: 2, from_center_id: MA, account_ids: null, shares: [{ to_center_id: AS, key: 600 }, { to_center_id: MA, key: 1200 }] },
    ])
    expect(centre(r, AS)).toBe('270000.00')
    expect(activityRate({ cost_center_id: AS, currency: 'USD', pool: centre(r, AS) }, { driver: 'h', practical_capacity: 6000, used: 6000 }).rate).toBe('45.00000000')
    expect(money('150000')!.div(6000).toFixed(2)).toBe('25.00')
    expect(r.reconciliation).toEqual([{ currency: 'USD', ledger: '360000.00', allocated: '360000.00', difference: '0.00' }])
  })
})
