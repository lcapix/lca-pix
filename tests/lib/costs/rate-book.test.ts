import { describe, expect, it } from 'vitest'
import {
  ELECTRICITY_BY_SECTOR,
  ELECTRICITY_INDUSTRIAL,
  METALS,
  NATURAL_GAS_INDUSTRIAL,
  OEWS_MAY_2025,
  energyPrice,
  laborRate,
  materialRate,
} from '@/lib/costs/rate-book'

// The values as read from their sources on 2026-10-22: a change here is a
// change of source, and should come with the new citation.
describe('the published rate book', () => {
  it('every rate names its source, a link and its period', () => {
    for (const r of [ELECTRICITY_INDUSTRIAL, NATURAL_GAS_INDUSTRIAL, ...Object.values(ELECTRICITY_BY_SECTOR), ...METALS.map((m) => m.rate)]) {
      expect(r.source).toMatch(/EIA|USGS/)
      expect(r.url).toMatch(/^https:\/\/(www\.eia\.gov|pubs\.usgs\.gov)\//)
      expect(r.period).toMatch(/2025/)
    }
    expect(laborRate('51-4121')?.source).toBe('BLS OEWS May 2025, series OEUN000000000000051412103')
  })

  it('holds the values as published', () => {
    expect(ELECTRICITY_INDUSTRIAL.rate).toBe(0.0862) // EIA EPM Table 5.3, 2025
    expect(ELECTRICITY_BY_SECTOR.COM.rate).toBe(0.1341)
    expect(NATURAL_GAS_INDUSTRIAL.rate).toBe(5.23) // EIA N3035US3, 2025
    expect(OEWS_MAY_2025['51-4121'].rate).toBe(27.29)
    expect(materialRate('Aluminum')!.rate).toBeCloseTo(1.8 / 0.45359237, 12) // USGS MCS 2026, 180 cents/lb
    expect(materialRate('Nickel')!.rate).toBe(15)
  })

  it('prices only the primary metal USGS prices: no alloy, wire, scrap, recycled metal or plating chemical', () => {
    for (const n of ['Aluminum', 'Aluminium', 'Aluminum, primary', 'Copper', 'Copper, cathode', 'Zinc', 'Nickel']) {
      expect(materialRate(n), n).not.toBeNull()
    }
    for (const n of ['Aluminum alloy, economical', 'Aluminum, recycled ingot', 'Copper wire', 'Copper sulfate', 'Zinc chloride', 'Nickel sulfate', 'Steel', 'Scrap aluminum']) {
      expect(materialRate(n), n).toBeNull()
    }
  })

  it('an occupation code the book does not hold has no wage here', () => {
    expect(laborRate('99-9999')).toBeNull()
  })

  it('natural gas: volume exactly, energy through EIA heat content; electricity in any unit kWh converts from', () => {
    const mcf = energyPrice('natural_gas', 1, 'Mcf')
    expect('amount' in mcf && mcf.amount).toBe('5.23000000')
    // $5.23/Mcf over 1.036 MMBtu/Mcf is $5.04826255/MMBtu at eight places.
    const mmbtu = energyPrice('natural_gas', 1.036, 'MMBtu')
    expect('amount' in mmbtu && [mmbtu.rate, mmbtu.amount]).toEqual([5.04826255, '5.23000000'])
    const mwh = energyPrice('electricity', 1, 'MWh')
    expect('amount' in mwh && [mwh.quantity, mwh.unit, mwh.amount]).toEqual([1000, 'kWh', '86.20000000'])
    expect(energyPrice('electricity', 1, 'kg')).toEqual({ reason: 'electricity in kg does not convert to kWh' })
  })

  it('a price under a cent is exact (RIGOUR.md 2.5): 0.0021 kWh at $0.0862 is $0.00018102, not $0.00', () => {
    const p = energyPrice('electricity', 0.0021, 'kWh')
    expect('amount' in p && p.amount).toBe('0.00018102')
  })
})
