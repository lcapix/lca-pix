/**
 * UI-8: the grid region in words, and the regions to offer for a state. A site's electricity is counted at its eGRID
 * subregion's factor (lib/carbon/factors.ts), so the region is asked before any bill: the person picks their state,
 * the subregions its power plants sit in come first, and a state whose generating plants all sit in one subregion has it
 * preselected. Plants are not customers (a utility's territory decides), so the person always confirms.
 */
import { EGRID_2023 } from './factors'
import { EGRID_2023_PLANT_STATES, EGRID_2023_PLANT_STATES_SOURCE } from './egrid-plant-states'
import { US_STATE_NAME } from '@/lib/ui/us-states'

/** EPA's subregion names (eGRID2023) made readable: the council acronyms spelt out, the place names kept as EPA gives them. */
const WORDS: Record<string, string> = {
  AKGD: 'Alaska grid', AKMS: 'Alaska, other systems', AZNM: 'Southwest', CAMX: 'California', ERCT: 'Texas, ERCOT',
  FRCC: 'Florida, FRCC', HIMS: 'Hawaii, islands other than Oahu', HIOA: 'Hawaii, Oahu', MROE: 'Midwest Reliability, East',
  MROW: 'Midwest Reliability, West', NEWE: 'New England', NWPP: 'Northwest', NYCW: 'New York City and Westchester',
  NYLI: 'Long Island', NYUP: 'Upstate New York', PRMS: 'Puerto Rico', RFCE: 'ReliabilityFirst, East',
  RFCM: 'ReliabilityFirst, Michigan', RFCW: 'ReliabilityFirst, West', RMPA: 'Rockies', SPNO: 'Southwest Power Pool, North',
  SPSO: 'Southwest Power Pool, South', SRMV: 'SERC, Mississippi Valley', SRMW: 'SERC, Midwest', SRSO: 'SERC, South',
  SRTV: 'SERC, Tennessee Valley', SRVC: 'SERC, Virginia and Carolinas', US: 'US average',
}

/** "New York City and Westchester (NYCW)"; a region the library added itself keeps its code alone. */
export function regionWords(code: string | null | undefined): string | null {
  if (!code) return null
  return WORDS[code] ? `${WORDS[code]} (${code})` : code
}

/** States, DC and Puerto Rico, by postal code: the ones eGRID2023 has plants in. */
export const SITE_STATES: ReadonlyArray<{ code: string; name: string }> = Object.keys(EGRID_2023_PLANT_STATES)
  .map((code) => ({ code, name: code === 'DC' ? 'District of Columbia' : code === 'PR' ? 'Puerto Rico' : US_STATE_NAME[code] ?? code }))
  .sort((a, b) => a.name.localeCompare(b.name))

export interface RegionChoices {
  /** The one subregion every generating plant in the state sits in, else null (the person picks). */
  preselect: string | null
  /** Why it is preselected, or why the person picks, in words. */
  said: string
  /** The state's subregions, most 2023 generation first, then every other subregion. */
  inState: string[]
  others: string[]
}

export function regionChoices(state: string | null | undefined): RegionChoices {
  const all = EGRID_2023.map((r) => r.region).filter((r) => r !== 'US')
  const subs = state ? EGRID_2023_PLANT_STATES[state] ?? [] : []
  const inState = subs.map((s) => s.code).filter((c) => all.includes(c))
  const others = all.filter((c) => !inState.includes(c)).sort((a, b) => WORDS[a].localeCompare(WORDS[b]))
  const generating = subs.filter((s) => s.mwh > 0)
  const name = SITE_STATES.find((s) => s.code === state)?.name ?? state ?? ''
  if (!state) return { preselect: null, said: 'Pick the state first.', inState, others }
  if (generating.length === 1) {
    return { preselect: generating[0].code, inState, others, said: `Every power plant generating in ${name} in 2023 is in ${regionWords(generating[0].code)}, so it is chosen. Your electricity bill or EPA's Power Profiler (by ZIP code) confirms it.` }
  }
  return { preselect: null, inState, others, said: `${name}'s power plants sit in ${inState.length} subregions. Pick the one that serves the site: EPA's Power Profiler gives it by ZIP code.` }
}

export const GRID_REGIONS_SOURCE = EGRID_2023_PLANT_STATES_SOURCE
