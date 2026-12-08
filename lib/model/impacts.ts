/**
 * The impact categories beside carbon (doc 14, R1): every TRACI 2.1 category, in TRACI's own order. Carbon is the
 * factor's own value (IPCC AR6 100-year, as every site factor is); these are the others, per the factor's perUnit.
 *
 * The three toxicity categories are labelled indicative: TRACI 2.1 takes them from USEtox, and in the USLCI catalogue
 * most of their result comes from one dataset (NETL's nuclear fuel supply lists uranium mill tailings' metals as
 * emissions to ground), as migrate-283 notes per dataset.
 */
export const IMPACTS = [
  { code: 'odp', label: 'Ozone depletion', unit: 'kg CFC-11 eq', indicative: false },
  { code: 'acid', label: 'Acidification', unit: 'kg SO2 eq', indicative: false },
  { code: 'eutro', label: 'Eutrophication', unit: 'kg N eq', indicative: false },
  { code: 'smog', label: 'Smog formation', unit: 'kg O3 eq', indicative: false },
  { code: 'pm', label: 'Particulate matter', unit: 'kg PM2.5 eq', indicative: false },
  { code: 'hh_cancer', label: 'Human health, cancer', unit: 'CTUh', indicative: true },
  { code: 'hh_noncancer', label: 'Human health, non-cancer', unit: 'CTUh', indicative: true },
  { code: 'ecotox', label: 'Freshwater ecotoxicity', unit: 'CTUe', indicative: true },
] as const

export type ImpactCode = (typeof IMPACTS)[number]['code']
export const IMPACT_CODES: ImpactCode[] = IMPACTS.map((i) => i.code)
export const IMPACT_METHOD = 'TRACI 2.1'
export const CARBON_METHOD = 'IPCC AR6 100-year'
export const isImpactCode = (s: string): s is ImpactCode => (IMPACT_CODES as string[]).includes(s)
export const impactOf = (code: ImpactCode) => IMPACTS.find((i) => i.code === code)!
