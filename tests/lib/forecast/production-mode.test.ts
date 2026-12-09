/**
 * R3 (doc 14): when the forecast works from production, and why it stays from the bills when it cannot. The figures
 * themselves are checked against the hand work by tests/journeys/r3-forecast.test.ts; this is the choice of mode.
 */
import { describe, expect, it } from 'vitest'
import { productionMode, productionMonths } from '@/lib/workspace/forecast'
import type { ForecastProduction, ProductionProduct } from '@/lib/forecast/production'

const electricity = { id: 'electricity', name: 'Electricity', category: 'energy', prices: [], factors: [] } as any
const product = (o: Partial<ProductionProduct> = {}): ProductionProduct => ({
  id: 'p1', name: 'Product 1', row: 1, unit: 'piece', own: { cost: '10', kg: '2' }, costCovers: null, why: null, keyPerOne: { machine_h: '0.2', kWh: '8' },
  loads: [{ placeId: '7', place: 'Machining', driverId: 'd1', label: 'Machine power', item: electricity, unit: 'kWh', perOne: '8', basis: 'hour', perBasis: '40', service: 'electricity' }],
  rates: [], made: '1000', madeIn: [], plans: [], byMonth: null, shape: null, ...o,
})
const carrier = (o: any = {}) => ({ service: 'electricity', unit: 'kWh', mixedUnits: false, metered: { quantity: '20000', cost: '2000', kg: '5000' }, carried: { quantity: '8000', cost: '800', kg: '2000' }, standing: { quantity: '0', cost: '0', kg: '0', labels: [] }, ...o })
/** A meter's 2023 bills covering `days` days, in one month for simplicity (the mode reads only the days in the year). */
const stream = (days: number) => ({ meterId: 1, service: 'electricity', unit: 'kWh', factor: { kgPerUnit: '0.25', unit: 'kWh', source: 'test' }, months: { '01': { days, quantity: '20000', amount: '2000', byYear: { '2023': days }, years: { '2023': { days, quantity: '20000', amount: '2000' } } } }, days, quantity: '20000', amount: '2000', yearly: null })
const ws = (production: Partial<ForecastProduction> | null, streams: any[] = [stream(365)]): any => ({
  forecast: {
    years: 5, outlook: 'reference',
    base: { asOf: '2026-12-08', year: 2026, region: 'SRVC', factors: { now: {}, site: {} }, siteYear: 2023, bills: { count: streams.length, from: '2023-01-01', to: '2023-12-31' }, streams },
    ...(production ? { production: { year: 2023, asOf: '2026-12-08', products: [product()], others: [], carriers: [carrier()], ...production } } : {}),
  },
})

describe('R3: the forecast from production or from the bills', () => {
  it('works from production when the steps carry a carrier the year\'s bills meter, with the base load the bills less what was carried', () => {
    const m = productionMode(ws({}))
    expect(m.use).toBe(true)
    if (!m.use) return
    expect(m.billed).toBe(true)
    expect([m.carriers[0].base!.quantity!.toFixed(), m.carriers[0].base!.cost.toFixed(), m.carriers[0].base!.kg.toFixed()]).toEqual(['12000', '1200', '3000'])
  })

  it('stays from the bills, saying nothing, when no driver is on the map or no step carries energy', () => {
    expect(productionMode(ws(null))).toEqual({ use: false, why: null })
    expect(productionMode(ws({ products: [product({ loads: [] })] }))).toEqual({ use: false, why: null })
    expect(productionMode(ws({ products: [product({ own: null, why: 'a recipe that makes itself' })] }))).toEqual({ use: false, why: null })
  })

  it('stays from the bills, saying why, when the year cannot be split into what production drives and what stays', () => {
    expect(productionMode(ws({}, [stream(200)]))).toEqual({ use: false, why: "2023's electricity bills cover 200 of its 365 days, so what they hold beyond what the steps carry cannot be read for the year" })
    expect(productionMode(ws({ products: [product({ made: null })] }))).toEqual({ use: false, why: '2023 has no production records for the products, so its bills cannot be split into what production drives and what stays' })
    expect(productionMode(ws({ carriers: [carrier({ carried: { quantity: '30000', cost: '3000', kg: '7500' } })] }))).toEqual({ use: false, why: 'the steps carry more electricity in 2023 than its bills hold: check the drivers on the map' })
    expect(productionMode(ws({ carriers: [carrier({ mixedUnits: true, metered: { quantity: null, cost: '2000', kg: '5000' } })] }))).toEqual({ use: false, why: "2023's electricity bills are in more than one unit, so what the steps carry cannot be set against them" })
    expect(productionMode(ws({ year: null }))).toEqual({ use: false, why: 'the records give no year to read the units made from' })
    expect(productionMode(ws({}, [{ ...stream(365), months: { '01': { days: 31, quantity: '1', amount: '1', byYear: { '2024': 31 }, years: { '2024': { days: 31, quantity: '1', amount: '1' } } } } }]))).toEqual({ use: false, why: 'the bills have none for 2023, the year the units made are read from' })
  })

  it('a carrier whose bills give no quantity stays whole in the base load; with no bills at all there is no base load', () => {
    const gas = carrier({ service: 'naturalGas', unit: null, metered: { quantity: null, cost: '900', kg: '400' }, carried: { quantity: '0', cost: '0', kg: '0' } })
    const m = productionMode(ws({ carriers: [carrier(), gas] }))
    expect(m.use && m.carriers.map((c) => [c.service, c.base?.quantity?.toFixed() ?? null, c.base?.cost.toFixed(), c.base?.kg.toFixed()])).toEqual([['electricity', '12000', '1200', '3000'], ['naturalGas', null, '900', '400']])
    const none = productionMode(ws({ carriers: [] }, []))
    expect(none.use && [none.billed, none.carriers.map((c) => [c.service, c.unit, c.base])]).toEqual([false, [['electricity', 'kWh', null]]])
  })
})

// R3 months (doc 14, the amendment): the first forecast year month by month when the reporting year's bills are.
const priced = { id: 'electricity', name: 'Electricity', category: 'energy', prices: [{ value: '0.1', perUnit: 'kWh', source: { label: 'test', kind: 'typed' } }], factors: [{ value: '0.25', perUnit: 'kWh', rule: 'industry', source: { label: 'test', kind: 'typed' } }] } as any
const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
/** 2023's bills month by month: each [kWh, $], each covering its calendar month. */
const monthly = (by: Array<[number, number]>, yearly: any = null) => ({
  meterId: 1, service: 'electricity', unit: 'kWh', factor: { kgPerUnit: '0.25', unit: 'kWh', source: 'test' }, yearly,
  months: Object.fromEntries(by.map(([q, a], i) => [String(i + 1).padStart(2, '0'), { days: DAYS[i], quantity: String(q), amount: String(a), byYear: { '2023': DAYS[i] }, years: { '2023': { days: DAYS[i], quantity: String(q), amount: String(a) } } }])),
  days: 365, quantity: String(by.reduce((s, x) => s + x[0], 0)), amount: String(by.reduce((s, x) => s + x[1], 0)),
})
// 20,000 kWh and $2,000 a year: 5,000 in Jan and Jul, 1,000 in each other month. 1,000 made, half in Jan and half in Jul.
const BILLS: Array<[number, number]> = DAYS.map((_, i) => (i === 0 || i === 6 ? [5000, 500] : [1000, 100]))
const dated = (o: Partial<ProductionProduct> = {}) => product({ loads: [{ ...product().loads[0], item: priced }], byMonth: DAYS.map((_, i) => (i === 0 || i === 6 ? '500' : '0')), shape: 'dates', ...o })
const plan2026 = (units: string) => [{ year: 2026, quantity: units, unit: 'piece', source: { label: 'test plan', kind: 'simulated' as const }, note: null, by: null, at: '2026-12-08T00:00:00Z' }]
const months = (w: any) => { const m = productionMode(w); if (!m.use) throw new Error(m.why ?? 'not production'); return productionMonths(w, m, 2026, []) }
const kwh = (r: ReturnType<typeof months>) => r.months!.map((x) => x.sums.kwh.toFixed())

describe('R3 months: the first year month by month from production', () => {
  it('each month is its share of the year\'s units times what one takes, plus that month\'s bills less what its steps carried; the months add to the year', () => {
    const held = months(ws({ products: [dated()] }, [monthly(BILLS)]))
    // Held at 2023's units: each month is 2023's bill again (8 kWh x 500 in Jan and Jul, carried and put back).
    expect(kwh(held)).toEqual(BILLS.map(([q]) => String(q)))
    // 2,000 planned for 2026: 1,000 in Jan and in Jul (2023's dates) x 8 kWh, plus each month's base load (1,000 kWh).
    const planned = months(ws({ products: [dated({ plans: plan2026('2000') })] }, [monthly(BILLS)]))
    expect(kwh(planned)).toEqual(DAYS.map((_, i) => (i === 0 || i === 6 ? '9000' : '1000')))
    // Dollars: the steps at the Library's $0.1, the base load at the bills' own ($100 a month); carbon at 0.25 kg a kWh.
    expect(planned.months!.map((x) => x.sums.cost.toFixed())).toEqual(DAYS.map((_, i) => (i === 0 || i === 6 ? '900' : '100')))
    expect([planned.total!.kwh.toFixed(), planned.total!.cost.toFixed(), planned.total!.kg.toFixed()]).toEqual(['28000', '2800', '7000'])
  })

  it('a product with no units made in the reporting year spreads its plan by the days in each month of the forecast year', () => {
    const p2 = dated({ id: 'p2', name: 'Product 2', row: 2, made: null, byMonth: null, shape: null, plans: plan2026('730') })
    const r = months(ws({ products: [dated(), p2] }, [monthly(BILLS)]))
    // 730 planned by days: 62 in Jan and 56 in Feb (730 x 31/365, x 28/365) x 8 kWh, on top of each month's bill.
    expect(kwh(r).slice(0, 2)).toEqual(['5496', '1448'])
    expect(r.total!.kwh.toFixed()).toBe('25840')
  })

  it('no months when a bill covers a year, when the steps carry more than a month\'s bills hold, or with no bills and no dated records', () => {
    expect(months(ws({ products: [dated()] }, [monthly(BILLS, { bill: 'FY2023', days: 365 })]))).toEqual({ months: null, why: "electricity bill FY2023 covers 365 days, so the bills give 2023's year and not its months" })
    const short: Array<[number, number]> = DAYS.map((_, i) => (i === 0 ? [3000, 300] : i === 6 ? [5000, 500] : [1200, 120]))
    expect(months(ws({ products: [dated()] }, [monthly(short)]))).toEqual({ months: null, why: 'the steps carry more electricity in Jan 2023 than its bills hold, so the base load has no months (the year still stands)' })
    expect(months(ws({ products: [dated({ shape: 'days' })], carriers: [] }, [])).why).toBe('there are no bills, and no production records give units by date')
    // No bills, dated records: the steps alone, month by month (the Odoo demo).
    const steps = months(ws({ products: [dated({ plans: plan2026('2000') })], carriers: [] }, []))
    expect(kwh(steps)).toEqual(DAYS.map((_, i) => (i === 0 || i === 6 ? '8000' : '0')))
  })
})
