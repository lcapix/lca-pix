/**
 * Which chemicals can come back for use, and how much of one does (V2 sprint, V2: chemical reuse).
 *
 * A chemical is known by the words on the plant's own manifests and purchase lines. What is mixed with something that is
 * not the chemical (rags, sludge, filters, soil, paint waste, oily water) is never called reusable.
 *
 * How much comes back has one published figure here, for solvents: EPA, AP-42 section 4.7, Waste Solvent Reclamation
 * (1/95): "The amount of solvent recovered from the waste varies from about 40 to 99 percent". The figure used is the low
 * end; the high end is shown as the most. Nothing published is held for oils, coolants, acids or caustics, so theirs is
 * not known until the plant gives its own.
 */
export type ChemicalGroup = 'solvent' | 'oil' | 'acid' | 'caustic'
const LIST = [
  ['petroleum_solvent', 'petroleum solvent', 'solvent', /mineral spirits?|stoddard|naphtha|petroleum distillates?|white spirit|varsol|\bun ?(1268|1300)\b/i],
  ['acetone', 'acetone', 'solvent', /\bacetone\b|\bun ?1090\b/i],
  ['mek', 'methyl ethyl ketone', 'solvent', /methyl ethyl ketone|\bmek\b|\bun ?1193\b/i],
  ['toluene', 'toluene', 'solvent', /\btoluene\b|\bun ?1294\b/i],
  ['xylene', 'xylene', 'solvent', /\bxylenes?\b|\bun ?1307\b/i],
  ['isopropanol', 'isopropyl alcohol', 'solvent', /isopropanol|isopropyl alcohol|\bun ?1219\b/i],
  ['tce', 'trichloroethylene', 'solvent', /trichloroethylene|\bun ?1710\b/i],
  ['pce', 'perchloroethylene', 'solvent', /perchloroethylene|tetrachloroethylene|\bun ?1897\b/i],
  ['dcm', 'methylene chloride', 'solvent', /methylene chloride|dichloromethane|\bun ?1593\b/i],
  ['coolant', 'cutting fluid', 'oil', /\bcoolants?\b|(cutting|metal ?working|machining) (oil|fluid)s?/i],
  ['hydraulic_oil', 'hydraulic oil', 'oil', /hydraulic (oil|fluid)s?/i],
  ['sulfuric_acid', 'sulfuric acid', 'acid', /sul(f|ph)uric acid|\bun ?(1830|2796)\b/i],
  ['hydrochloric_acid', 'hydrochloric acid', 'acid', /hydrochloric acid|muriatic acid|\bun ?1789\b/i],
  ['nitric_acid', 'nitric acid', 'acid', /nitric acid|\bun ?2031\b/i],
  ['caustic_soda', 'caustic soda', 'caustic', /caustic soda|sodium hydroxide|\bun ?1824\b/i],
  // Words that name a kind but not the chemical: last, so a named chemical is taken first.
  ['solvent', 'solvent', 'solvent', /\bsolvents?\b|degreas(er|ing)|\bthinner\b/i],
  ['acid', 'acid', 'acid', /\bacids?\b/i],
] as const
export type ChemicalId = (typeof LIST)[number][0]
export interface Chemical { id: ChemicalId; words: string; group: ChemicalGroup; named: boolean }
export const CHEMICALS: Chemical[] = LIST.map(([id, words, group]) => ({ id, words, group, named: id !== 'solvent' && id !== 'acid' }))
export const chemical = (id: ChemicalId) => CHEMICALS.find((c) => c.id === id)!

const NOT_THE_CHEMICAL = /\brags?\b|wipes?\b|absorbents?|debris|sludges?|still bottoms?|filters?\b|\bsoil\b|lab ?packs?|aerosols?|batter(y|ies)|lamps?\b|empty (drum|container)s?|waste ?water|rinse ?water|oily water|\bpaint|\bink|adhesives?|resins?\b|solids?\b|gloves|ppe\b|water.based|solvent.free/i
/** The chemical some words name, or null: not one we know, or mixed with something that is not it. */
export function chemicalIn(words: string): Chemical | null {
  if (NOT_THE_CHEMICAL.test(words)) return null
  const hit = LIST.find(([, , , re]) => re.test(words))
  return hit ? chemical(hit[0]) : null
}
/** The bought chemical that is the one thrown away: the same one by name, or the same kind when either names only a kind. */
export const sameChemical = (a: ChemicalId, b: ChemicalId) => a === b || (chemical(a).group === chemical(b).group && !(chemical(a).named && chemical(b).named))

export const RECOVERY = {
  solvent: { low: '0.40', high: '0.99', source: 'EPA, AP-42 section 4.7, Waste Solvent Reclamation (1995): about 40 to 99 percent of the solvent is recovered', url: 'https://www.epa.gov/sites/default/files/2020-10/documents/c4s07.pdf' },
} as const
