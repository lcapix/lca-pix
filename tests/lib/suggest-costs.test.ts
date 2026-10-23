import { describe, expect, it } from 'vitest'

import { suggestCostsFromFlows } from '@/lib/costs/suggest-costs'

// Published rates (lib/costs/rate-book): EIA industrial electricity 2025
// $0.0862/kWh; USGS MCS 2026 aluminum 180 cents/lb; BLS OEWS May 2025 welders
// $27.29/h. Anything without a published price is named, not costed.
const ALUMINUM_PER_KG = 1.8 / 0.45359237

describe('suggestCostsFromFlows', () => {
  it('costs energy from the REAL flow quantity × the published carrier price', () => {
    const s = suggestCostsFromFlows([{ substance: 'Electricity', dir: 'IN', amount: 12000, unit: 'kWh' }])
    // 12,000 × $0.0862 (EIA Electric Power Monthly Table 5.3, industrial, 2025)
    expect(s.energy).toBe(1034.4)
    expect(s.grounded).toBe(true)
    expect(s.lines[0]).toContain('EIA Electric Power Monthly, Table 5.3')
  })

  it('names a carrier with no published price instead of guessing one', () => {
    const s = suggestCostsFromFlows([{ substance: 'Coal', dir: 'IN', amount: 100, unit: 'MMBtu' }])
    expect(s.energy).toBeUndefined()
    expect(s.notes.join(' ')).toMatch(/Coal: no published price for coal/)
  })

  it('prices a metal USGS prices, in kg, and names steel (USGS publishes an index, not a price)', () => {
    const s = suggestCostsFromFlows([
      { substance: 'Steel, hot-rolled', dir: 'IN', amount: 45, unit: 'kg' },
      { substance: 'Aluminum, primary', dir: 'IN', amount: 2, unit: 't' }, // 2000 kg
    ])
    expect(s.material).toBe(Math.round(2000 * ALUMINUM_PER_KG * 100) / 100)
    expect(s.notes.join(' ')).toMatch(/Steel, hot-rolled: no published price for this material/)
  })

  it('does not give a plating chemical the metal price', () => {
    const s = suggestCostsFromFlows([{ substance: 'Copper sulfate', dir: 'IN', amount: 10, unit: 'kg' }])
    expect(s.material).toBeUndefined()
    expect(s.notes.join(' ')).toContain('Copper sulfate')
  })

  it('names a transport leg: there is no published freight price per tonne-km', () => {
    const s = suggestCostsFromFlows([{ substance: 'Transport, truck, long-haul', dir: 'IN', amount: 540, unit: 'tkm' }])
    expect(s.transportation).toBeUndefined()
    expect(s.notes.join(' ')).toMatch(/no published freight price per tonne-km/)
  })

  it('never invents labor: only costs it from real hours', () => {
    const withHours = suggestCostsFromFlows([], { nodeName: 'MIG weld', laborHours: 4 })
    expect(withHours.labor).toBe(109.16) // 4 × $27.29 welders, BLS OEWS May 2025
    expect(withHours.lines[0]).toContain('matched by step name')
    const noHours = suggestCostsFromFlows([], { nodeName: 'MIG weld' })
    expect(noHours.labor).toBeUndefined()
    expect(noHours.notes.some((n) => /labor hours/i.test(n))).toBe(true)
  })

  it('surfaces flows it cannot price instead of dropping them', () => {
    const s = suggestCostsFromFlows([{ substance: 'M6 bolt', dir: 'IN', amount: 8, unit: 'ea' }])
    expect(s.material).toBeUndefined()
    expect(s.grounded).toBe(false)
    expect(s.notes.some((n) => n.includes('M6 bolt'))).toBe(true)
  })

  it('does not misprice a material named like freight as transport (regression)', () => {
    const s = suggestCostsFromFlows([{ substance: 'Shipping crate, plywood', dir: 'IN', amount: 5, unit: 'kg' }])
    expect(s.transportation).toBeUndefined() // kg, not tkm: not freight
    expect(s.notes.join(' ')).toContain('Shipping crate, plywood: no published price for this material')
  })

  it('ignores outputs (emissions have no cost)', () => {
    const s = suggestCostsFromFlows([{ substance: 'Carbon Dioxide', dir: 'OUT', amount: 500, unit: 'kg' }])
    expect(s.energy).toBeUndefined()
    expect(s.material).toBeUndefined()
    expect(s.transportation).toBeUndefined()
    expect(s.notes.filter((n) => n.includes('Carbon Dioxide'))).toEqual([])
  })
})
