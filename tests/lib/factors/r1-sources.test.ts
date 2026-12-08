/**
 * R1 gate (doc 14): every factor the app ships, or makes from a document, says its source, its year and its region.
 * The Library a company starts with, the USLCI picks, the cited site factors, the EPD and PACT overrides; and where a
 * catalogue dataset states no region or year, the label says USLCI does not, never a "null" and never a guess.
 */
import { describe, expect, it } from 'vitest'
import { LIBRARY_ITEMS, SITE_FACTORS } from '@/lib/workspace/library'
import { PICKED } from '@/lib/factors/uslci-picked'
import { factorOfDataset, factorOfPick, type CatalogueDataset } from '@/lib/factors/materials'
import { readPact } from '@/lib/connectors/pact'
import { regionIn } from '@/lib/intake/documents'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const stated = (x: unknown) => typeof x === 'string' && x.trim().length > 0

describe('R1: every factor shows its source, year and region', () => {
  it('the Library a company starts with: each factor of each item', () => {
    const missing: string[] = []
    for (const item of Object.values(LIBRARY_ITEMS)) for (const f of item.factors) {
      if (!stated(f.source.label)) missing.push(`${item.id}: source`)
      if (typeof f.source.year !== 'number') missing.push(`${item.id}: year`)
      if (!stated(f.region)) missing.push(`${item.id}: region`)
    }
    expect(missing).toEqual([])
    // The three that lacked one before R1's audit, each from its own source.
    expect(LIBRARY_ITEMS.argon.factors[0].source.year).toBe(2026)
    expect(LIBRARY_ITEMS.tape.factors[0].region).toBe('North America')
    expect(LIBRARY_ITEMS.powder.factors[0].region).toBe('US')
  })

  it('all 47 USLCI picks: a location and a data year, in the factor and its label', () => {
    const keys = Object.keys(PICKED) as Array<keyof typeof PICKED>
    expect(keys.length).toBe(47)
    for (const k of keys) {
      const f = factorOfPick(k)
      expect([k, stated(f.region), typeof f.source.year]).toEqual([k, true, 'number'])
      expect(f.source.label).toMatch(/^USLCI: .+ \(.+, \d{4} data\), FLCAC 1\.2026-11\.0$/)
    }
  })

  it('the cited site factors carry their year', () => {
    for (const [k, f] of Object.entries(SITE_FACTORS)) expect([k, stated(f.source.label), typeof f.source.year]).toEqual([k, true, 'number'])
  })

  it('a catalogue dataset USLCI gives no region or year says so, never "null"', () => {
    const d: CatalogueDataset = { ...PICKED.steel_hrc, location: '', locationCode: '', year: null }
    const f = factorOfDataset(d)
    expect(f.source.label).toBe('USLCI: Steel; hot rolled coil; at plant (no region stated in USLCI, no year stated in USLCI), FLCAC 1.2026-11.0')
    expect([f.region || null, f.source.year ?? null]).toEqual([null, null])
  })

  it("a PACT footprint's geography: the finest one it sets, Global when it sets none", () => {
    const doc = JSON.parse(readFileSync(path.join(process.cwd(), 'lib/workspace/pact/example-1.json'), 'utf8'))
    expect(readPact([doc], 'x.json').values.geography).toBe('US-TX')
    const { geographyCountrySubdivision: _drop, ...pcf } = doc.pcf
    expect(readPact([{ ...doc, pcf: { ...pcf, geographyCountry: 'DE' } }], 'x.json').values.geography).toBe('DE')
    expect(readPact([{ ...doc, pcf }], 'x.json').values.geography).toBe('global')
  })

  it("an EPD's region names, first printed wins; none when it names none", () => {
    expect(regionIn('Europe')).toBe('Europe')
    expect(regionIn('Global')).toBe('global')
    expect(regionIn('located in Butler, Indiana, United States.')).toBe('US')
    expect(regionIn('sold and fabricated in North America')).toBe('North America')
    expect(regionIn('All primary and secondary data were collected specific to the countries or regions under study')).toBeNull()
    expect(regionIn('USLCI datasets')).toBeNull()
  })
})
