/**
 * R3 (doc 14): when the forecast works from production, and why it stays from the bills when it cannot. The figures
 * themselves are checked against the hand work by tests/journeys/r3-forecast.test.ts; this is the choice of mode.
 */
import { describe, expect, it } from 'vitest'
import { productionMode } from '@/lib/workspace/forecast'
import type { ForecastProduction, ProductionProduct } from '@/lib/forecast/production'

const electricity = { id: 'electricity', name: 'Electricity', category: 'energy', prices: [], factors: [] } as any
const product = (o: Partial<ProductionProduct> = {}): ProductionProduct => ({
  id: 'p1', name: 'Product 1', row: 1, unit: 'piece', own: { cost: '10', kg: '2' }, costCovers: null, why: null,
  loads: [{ placeId: '7', place: 'Machining', driverId: 'd1', label: 'Machine power', item: electricity, unit: 'kWh', perOne: '8', basis: 'hour', perBasis: '40', service: 'electricity' }],
  rates: [], made: '1000', madeIn: [], plans: [], ...o,
})
const carrier = (o: any = {}) => ({ service: 'electricity', unit: 'kWh', mixedUnits: false, metered: { quantity: '20000', cost: '2000', kg: '5000' }, carried: { quantity: '8000', cost: '800', kg: '2000' }, standing: { quantity: '0', cost: '0', kg: '0', labels: [] }, ...o })
/** A meter's 2023 bills covering `days` days, in one month for simplicity (the mode reads only the days in the year). */
const stream = (days: number) => ({ meterId: 1, service: 'electricity', unit: 'kWh', factor: { kgPerUnit: '0.25', unit: 'kWh', source: 'test' }, months: { '01': { days, quantity: '20000', amount: '2000', byYear: { '2023': days } } }, days, quantity: '20000', amount: '2000', yearly: null })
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
    expect(productionMode(ws({}, [{ ...stream(365), months: { '01': { days: 31, quantity: '1', amount: '1', byYear: { '2024': 31 } } } }]))).toEqual({ use: false, why: 'the bills have none for 2023, the year the units made are read from' })
  })

  it('a carrier whose bills give no quantity stays whole in the base load; with no bills at all there is no base load', () => {
    const gas = carrier({ service: 'naturalGas', unit: null, metered: { quantity: null, cost: '900', kg: '400' }, carried: { quantity: '0', cost: '0', kg: '0' } })
    const m = productionMode(ws({ carriers: [carrier(), gas] }))
    expect(m.use && m.carriers.map((c) => [c.service, c.base?.quantity?.toFixed() ?? null, c.base?.cost.toFixed(), c.base?.kg.toFixed()])).toEqual([['electricity', '12000', '1200', '3000'], ['naturalGas', null, '900', '400']])
    const none = productionMode(ws({ carriers: [] }, []))
    expect(none.use && [none.billed, none.carriers.map((c) => [c.service, c.unit, c.base])]).toEqual([false, [['electricity', 'kWh', null]]])
  })
})
