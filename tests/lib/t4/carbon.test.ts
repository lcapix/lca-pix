/** C1: refrigerants, trips and freight against the hand answers (tests/lib/t4/hand.ts), written before this code. */
import { describe, expect, it } from 'vitest'
import { GASES, gasNamed, gasParts, refrigerantCarbon } from '@/lib/carbon/refrigerants'
import { freightCarbon, tripCarbon } from '@/lib/carbon/transport'
import { FREIGHT, REFRIGERANTS, TRIPS } from './hand'

describe('refrigerants at AR6', () => {
  it.each(REFRIGERANTS)('$name', (c) => {
    const r = refrigerantCarbon({ gas: c.gas, added: c.added, recovered: c.recovered, unit: c.unit })
    expect(r.kg!.toFixed()).toBe(c.kg)
    expect(r.outsideKg.toFixed()).toBe(c.outsideKg ?? '0')
  })
  it('the same gas under the names invoices use', () => {
    for (const n of ['R-410A', 'R410A', 'r-410a', 'Freon R-410A', '410A', 'Puron']) expect(gasNamed(n)).toBe('R-410A')
    expect(gasNamed('R-134a')).toBe('HFC-134a')
  })
  it('a gas with no value is not counted, never zero', () => {
    for (const g of ['R-999X', 'R-441A']) { const r = refrigerantCarbon({ gas: g, added: '2', unit: 'kg' }); expect(r.kg).toBeNull(); expect(r.why).toMatch(/no AR6 value/) }
  })
  it('a first fill counts nothing, and more out than in is asked about', () => {
    expect(refrigerantCarbon({ gas: 'R-410A', added: '5', unit: 'kg', firstFill: true }).kg!.toFixed()).toBe('0')
    expect(refrigerantCarbon({ gas: 'R-410A', added: '1', recovered: '2', unit: 'kg' }).kg).toBeNull()
  })
  it('every gas offered is one the tables hold, and every blend adds to 100%', () => {
    for (const g of GASES) {
      const parts = gasParts(g)
      expect(parts, g).not.toBeNull()
      expect(Math.abs(parts!.reduce((a, p) => a + Number(p.percent), 0) - 100), g).toBeLessThan(0.05)
    }
  })
})

describe('trips and freight, EPA hub 2025 at AR6', () => {
  it.each(TRIPS)('$name', (c) => expect(tripCarbon({ mode: c.mode, distance: c.distance, unit: c.unit as 'mile', times: c.times }).kg.toFixed()).toBe(c.kg))
  it.each(FREIGHT)('$name', (c) => expect(freightCarbon({ mode: c.mode, distance: c.distance, unit: c.unit as 'mile', quantity: c.weight, quantityUnit: c.weightUnit }).kg.toFixed()).toBe(c.kg))
})
