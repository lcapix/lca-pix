// Plan item 2 (2026-12-10): machines inside their places. Pub 946's tables, the repairs split, a list's Location, and
// the forecast's plan in place of the year's actuals.
import { describe, expect, it } from 'vitest'
import Decimal from 'decimal.js'
import { locationPlace, machinePlan, machinesOf, powerOf, repairsSplit, scheduleOf, tableOf, type MachinesState } from '@/lib/plant/machines'
import { propose } from '@/lib/plant/pools'

const places = [
  { id: '1', name: 'Plant', kind: 'site', machine: false },
  { id: '7', name: 'Machining', kind: 'operation', machine: true },
  { id: '8', name: 'Assembly and test', kind: 'operation', machine: false },
]
const add = (xs: Array<{ amount: string }>) => xs.reduce((a, x) => a.plus(x.amount), new Decimal(0)).toFixed(2)

describe("IRS Publication 946's tables", () => {
  it('7-year, 200% declining balance, half-year: Table A-1, eight years that add to the basis', () => {
    const t = tableOf('7', '200 DB', 'HY')
    expect(t).toMatchObject({ table: 'Table A-1, 7-year' })
    const s = scheduleOf('10000', 2023, (t as { rates: string[] }).rates)
    expect(s.map((x) => x.amount)).toEqual(['1429.00', '2449.00', '1749.00', '1249.00', '893.00', '892.00', '893.00', '446.00'])
    expect(s[0].year).toBe(2023)
    expect(s[7].year).toBe(2030)
    expect(add(s)).toBe('10000.00')
  })
  it('15-year straight line, half-year (qualified improvement property): Table A-8, sixteen years that add to the basis', () => {
    const t = tableOf('15 years', 'SL', 'Half-year')
    expect(t).toMatchObject({ table: 'Table A-8, 15 years' })
    const s = scheduleOf('100000', 2020, (t as { rates: string[] }).rates)
    expect(s).toHaveLength(16)
    expect(s[0].amount).toBe('3330.00')
    expect(add(s)).toBe('100000.00')
  })
  it('every Table A-1 and A-8 column read here adds to 100%', () => {
    for (const [r, m] of [['3', '200DB'], ['5', '200DB'], ['7', '200DB'], ['10', '200DB'], ['15', '150DB'], ['20', '150DB'], ['5', 'SL'], ['7', 'SL'], ['10', 'SL'], ['15', 'SL']]) {
      const t = tableOf(r, m, 'HY') as { rates: string[] }
      expect(add(t.rates.map((x) => ({ amount: x }))), `${r} ${m}`).toBe('100.00')
    }
  })
  it('a convention or method not read here says why', () => {
    expect(tableOf('7', '200DB', 'MQ')).toHaveProperty('why')
    expect(tableOf('39', 'SL', 'MM')).toHaveProperty('why')
    expect(tableOf(null, '200DB', 'HY')).toHaveProperty('why')
  })
})

describe("a list's Location", () => {
  it('names a place on the map, or the site (its name or plant-wide words) as its rest', () => {
    expect(locationPlace('Machining', places)).toEqual({ placed: 'place', placeId: '7' })
    expect(locationPlace('machining ', places)).toEqual({ placed: 'place', placeId: '7' })
    expect(locationPlace('Plant', places)).toEqual({ placed: 'rest', placeId: null })
    expect(locationPlace('Plant-wide', places)).toEqual({ placed: 'rest', placeId: null })
    expect(locationPlace('Paint shop', places)).toBeNull()
    expect(locationPlace(null, places)).toBeNull()
  })
  it('an asset line is proposed to the place its Location names', () => {
    expect(propose('asset_list', { description: 'VMC-1', place: 'Machining', amount: 1 }, places, null)).toMatchObject({ placed: 'place', placeId: '7' })
    expect(propose('asset_list', { description: 'Roof', place: 'Plant', amount: 1 }, places, null)).toMatchObject({ placed: 'rest' })
  })
})

const line = (description: string, place: string, o: Partial<Record<string, string>> = {}) => ({
  ref: description,
  fields: { description, place, basis: '100000', placed: '2021-03-01', recovery: '7', method: '200DB', convention: 'HY', depreciation: '17490.00', ...o },
})
const file = (lines: ReturnType<typeof line>[]) => [{ documentId: 5, name: 'assets.xlsx', simulated: true, lines }]

describe('machines from the list', () => {
  const ms = machinesOf(file([
    line('VMC-1', 'Machining', { power_kw: '30', load_factor: '0.4', hours_share: '1/2', maintenance_year: '4000' }),
    line('VMC-2', 'Machining', { power_kw: '30', load_factor: '0.4', hours_share: '1/2', maintenance_year: '4000' }),
    line('Test bench', 'Assembly and test', { power_kw: '10', load_factor: '25%', hours_share: '0.5', maintenance_year: '2000' }),
  ]), [], places, 2023)
  it('reads its place, its table year and whether the stated figure is the table', () => {
    expect(ms[0]).toMatchObject({ where: 'proposed', placed: 'place', placeId: '7', table: 'Table A-1, 7-year', matchesTable: true })
    expect(ms[0].schedule?.find((s) => s.year === 2024)?.amount).toBe('12490.00')
  })
  it("a place's power is its machines' kW x load factor x share of its hours, added up", () => {
    expect(ms[0].kwhPerHour).toBe('6')
    expect(powerOf(ms.slice(0, 2))).toMatchObject({ kwhPerHour: '12', counted: 2 })
    expect(ms[2].kwhPerHour).toBe('1.25')
  })
  it("the accounts' repairs split by the plans, to the cent, the cents left over to the largest part", () => {
    const parts = repairsSplit('1000.00', ms)!
    expect(parts).toEqual([
      { placed: 'place', placeId: '7', amount: '800.00', plan: '8000.00' },
      { placed: 'place', placeId: '8', amount: '200.00', plan: '2000.00' },
    ])
    const odd = repairsSplit('100.01', ms)!
    expect(add(odd)).toBe('100.01')
    expect(odd[0].amount).toBe('80.01')
  })
  it('no plans, no split', () => {
    expect(repairsSplit('1000', machinesOf(file([line('Saw', 'Machining')]), [], places, 2023))).toBeNull()
  })
})

describe("the forecast's plan", () => {
  const rows = [
    { documentId: 5, ref: 'VMC-1', placed: 'place' as const, placeId: '7', place: 'Machining', amount: '17490.00' },
    { documentId: 5, ref: 'Saw', placed: 'place' as const, placeId: '7', place: 'Machining', amount: '500.00' },
  ]
  const ms = machinesOf(file([
    line('VMC-1', 'Machining', { maintenance_year: '4000' }),
    line('Saw', 'Machining', { recovery: '39', method: 'SL', convention: 'MM', depreciation: '500.00' }),
    line('VMC-9', 'Machining', { maintenance_year: '9999' }),
  ]), rows, places, 2023)
  const state: MachinesState = {
    year: 2023, files: [], tie: null, repairs: null,
    places: [{ placeId: '7', place: 'Machining', machines: ms, depreciation: '17990.00', repairs: '3000.00', planPerYear: '13999.00', power: null, powerNow: null }],
  }
  const [p] = machinePlan(state, [2024, 2028, 2029])
  it("each year takes Pub 946's depreciation and the planned maintenance of the machines placed there, in place of the year's actuals", () => {
    expect(p.actual).toEqual({ depreciation: '17990.00', repairs: '3000.00' })
    // VMC-1 2024 (12.49% of 100,000) + the saw held at its stated 500; VMC-9 is not placed, so neither its depreciation nor its plan.
    expect(p.years[0]).toMatchObject({ year: 2024, depreciation: '12990.00', maintenance: '4000.00' })
    expect(p.years[0].held).toHaveLength(1)
    // 2028 is VMC-1's eighth year (4.46%); 2029 it is fully depreciated.
    expect(p.years[1]).toMatchObject({ year: 2028, depreciation: '4960.00' })
    expect(p.years[2]).toMatchObject({ year: 2029, depreciation: '500.00' })
  })
})
