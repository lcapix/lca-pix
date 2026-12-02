/**
 * UI-8: the grid region in words, and the regions offered for a state, from eGRID2023's plant sheet. A state is
 * preselected only where every plant that generated power there in 2023 sits in one subregion.
 */
import { describe, expect, it } from 'vitest'
import { EGRID_2023 } from '@/lib/carbon/factors'
import { EGRID_2023_PLANT_STATES } from '@/lib/carbon/egrid-plant-states'
import { SITE_STATES, regionChoices, regionWords } from '@/lib/carbon/grid-regions'

describe('grid regions in words', () => {
  it('every eGRID2023 subregion and the US average has words; an unknown code stays a code', () => {
    expect(regionWords('NYCW')).toBe('New York City and Westchester (NYCW)')
    for (const r of EGRID_2023) expect(regionWords(r.region)).toMatch(new RegExp(`^[A-Z][^()]+ \\(${r.region}\\)$`))
    expect([regionWords('XX01'), regionWords(null)]).toEqual(['XX01', null])
  })
  it('52 places: the 50 states, DC and Puerto Rico; 12,612 plants in all', () => {
    expect(SITE_STATES.length).toBe(52)
    expect(SITE_STATES.find((s) => s.code === 'DC')?.name).toBe('District of Columbia')
    expect(Object.values(EGRID_2023_PLANT_STATES).flat().reduce((a, s) => a + s.plants, 0)).toBe(12612)
  })
  it("New York has four subregions, most generation first, none preselected; Connecticut's one is", () => {
    const ny = regionChoices('NY')
    expect([ny.preselect, ny.inState]).toEqual([null, ['NYUP', 'NYCW', 'NYLI', 'NEWE']])
    expect(ny.others).not.toContain('NYCW')
    expect(ny.inState.length + ny.others.length).toBe(27)
    expect(regionChoices('CT').preselect).toBe('NEWE')
    // Massachusetts lists one plant in SERC South with no 2023 generation: New England is still preselected.
    expect(regionChoices('MA').preselect).toBe('NEWE')
    expect(regionChoices(null).preselect).toBeNull()
  })
  it('preselects 18 of the 52: 16 states, DC and Puerto Rico', () => {
    const one = SITE_STATES.filter((s) => regionChoices(s.code).preselect).map((s) => s.code).sort()
    expect(one).toEqual(['CT', 'DC', 'DE', 'ID', 'IN', 'MA', 'ME', 'MN', 'ND', 'NH', 'OH', 'OR', 'PR', 'RI', 'SC', 'TN', 'VT', 'WA'])
  })
})
