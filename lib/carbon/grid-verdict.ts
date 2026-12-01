/**
 * One verdict on a facility's grid region (SITE-5), shared by Site, Readiness and Reports so the three never disagree:
 *   - an eGRID2023 subregion: counted, nothing to say;
 *   - US (the national average): counted, with a warning on every screen that shows it, since a site's electricity
 *     belongs to its own subregion (EPA's Power Profiler gives it by ZIP code);
 *   - none: not counted in scope 2 until it is set;
 *   - any other code the factor library holds: counted at that code, with a note that it is not an eGRID subregion.
 */
import { EGRID_2023 } from './factors'

export type GridStatus = 'subregion' | 'national' | 'none' | 'other'
export interface GridVerdict { region: string | null; status: GridStatus; counted: boolean; warning: string | null }

const SUBREGIONS = new Set(EGRID_2023.filter((r) => r.region !== 'US').map((r) => r.region))
const WHERE = "Set the site's grid subregion under Books, Carbon (EPA's Power Profiler gives it by ZIP code)."

export function gridVerdict(region: string | null | undefined): GridVerdict {
  const code = region == null ? '' : String(region).trim().toUpperCase()
  if (!code) return { region: null, status: 'none', counted: false, warning: `No grid subregion is set, so the site's electricity is not counted in scope 2. ${WHERE}` }
  if (code === 'US') return { region: 'US', status: 'national', counted: true, warning: `Electricity is counted at the US national average, not the site's own grid subregion. ${WHERE}` }
  if (SUBREGIONS.has(code)) return { region: code, status: 'subregion', counted: true, warning: null }
  return { region: code, status: 'other', counted: true, warning: `Electricity is counted at ${code}, which is not an eGRID subregion. ${WHERE}` }
}
