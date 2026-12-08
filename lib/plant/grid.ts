/**
 * R2, fault 17: a product's electricity at its site's grid. The carbon is eGRID2023's subregion rate at AR6, exactly as
 * the site's emission run counts its bills (lib/carbon/emissions.ts seedFactors: the gases per kWh, unrounded), so a
 * product's kWh and the bills' kWh carry the same kg each. The other categories are R1's grid mixes weighted into the
 * subregion (lib/factors/uslci-picked.ts EGRID_SUBREGION_IMPACTS).
 */
import { EGRID_2023, EGRID_2023_SOURCE, co2e, egridPerKwh } from '@/lib/carbon/factors'
import { toDb } from '@/lib/exact-money'
import { EGRID_SUBREGION_IMPACTS } from '@/lib/factors/uslci-picked'
import { IMPACT_CODES } from '@/lib/model/impacts'
import type { FactorValue } from '@/lib/model/types'

/** The site's grid factor per kWh for an eGRID subregion code; null when the code is not one (or not set). */
export function siteGridFactor(region: string | null | undefined): FactorValue | null {
  const r = region ? EGRID_2023.find((x) => x.region === region.trim().toUpperCase()) : undefined
  if (!r) return null
  const imp = EGRID_SUBREGION_IMPACTS[r.region]
  // As seedFactors stores the gases (18 places) and the run reads them back.
  const g = egridPerKwh(r)
  return {
    value: co2e({ co2: toDb(g.co2, 18), ch4: toDb(g.ch4, 18), n2o: toDb(g.n2o, 18) }).toFixed(),
    perUnit: 'kWh',
    rule: 'industry',
    region: r.region,
    source: { label: `${EGRID_2023_SOURCE}: ${r.name} (${r.region}), AR6: the site's grid`, kind: 'published', year: 2023 },
    ...(imp
      ? {
          impacts: { ...imp.impacts },
          impactSources: Object.fromEntries(IMPACT_CODES.map((k) => [k, `USLCI Electricity Baseline grid mixes weighted into ${r.region} by eGRID2023 PLNT23 (R1)`])),
        }
      : {}),
  }
}
