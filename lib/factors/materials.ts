/**
 * Material suggestions (doc 14, R1): a part's own name, or the material its spec sheet states, read against fixed rules
 * that name one USLCI dataset each, with the reason in plain words. Never from price (D2: no spend-based factors).
 * A suggestion is held until a person uses it or says "not this"; nothing here sets a factor.
 *
 * The rules run most specific first (stainless before steel, an aluminium extrusion before aluminium). A material
 * USLCI has no data for in this release (copper, brass, nylon, polycarbonate, plywood, argon, nitrogen: their USLCI
 * processes are "Bridge" links to USEEIO with no data here) gets no dataset, only a plain answer saying what is needed.
 */
import type { FactorValue } from '@/lib/model/types'
import { IMPACT_CODES } from '@/lib/model/impacts'
import { PICKED, type PickedDataset, type PickKey } from './uslci-picked'

export interface MaterialMatch {
  pick: PickKey
  /** Why this dataset, in plain words (shown beside "Use" and "Not this"). */
  why: string
  /** A mix of materials read at its first-named one: used, the factor is a stand-in (rule proxy), never a direct one. */
  standIn?: boolean
}
export interface NoDataset {
  material: string
  answer: string
  /** How it was read, where the words do not say the material outright ("nylon with 35% glass fibre, counted as nylon"). */
  read?: string
}

const R = (test: RegExp, pick: PickKey, why: string) => ({ test, pick, why })
const AL = String.raw`alumin(?:i)?um|\balu\b`

const RULES: { test: RegExp; pick: PickKey; why: string }[] = [
  R(/stainless.*\bplate\b|\bplate\b.*stainless/, 'stainless_plate', 'stainless steel plate (USLCI has type 304 only)'),
  R(/stainless|\bss ?3[01][0-9]l?\b|\b30[14]l? ss\b/, 'stainless_coil', 'stainless steel (USLCI has type 304 only; sheet and coil)'),
  R(/galvani[sz]|\bhdg\b|zinc[- ]coated|galvanneal|\bg90\b/, 'steel_hdg', 'galvanised steel'),
  // Zinc plating is a thin coat on steel (fasteners): the part is steel, read as galvanised coil, the nearest USLCI has.
  R(/zinc[- ]plated|zinc[- ]plating|\bzp\b|electro-?galvani[sz]/, 'steel_hdg', 'zinc-plated steel (read as galvanised coil, the nearest USLCI has)'),
  R(/pickled/, 'steel_phrc', 'pickled hot-rolled steel'),
  R(/cold[- ]rolled|cold[- ]roll|\bcrs\b|\bcrca\b|\bcr steel\b/, 'steel_crc', 'cold-rolled steel'),
  R(/\bsteel\b.*\bplate\b|\bplate\b.*\bsteel\b|\ba36\b|\ba572\b/, 'steel_plate', 'steel plate'),
  R(/\bsteel\b.*\b(beam|channel|angle|section|i-beam|wide flange)s?\b|structural steel|\b(beam|channel|angle)s?\b.*\bsteel\b/, 'steel_sections', 'steel sections (beams, channels, angles)'),
  R(/cast iron|iron casting|\biron\b.*\bcast\b|gr[ae]y iron|ductile iron|\bcast-iron\b/, 'iron_cast', 'cast iron (sand cast)'),
  R(/\bsteel\b|\bhrs\b|hot[- ]rolled|mild steel|carbon steel|\b10[0-9]{2}\b steel|\bss400\b/, 'steel_hrc', 'steel; the form is not stated, so hot-rolled coil, the base steel product'),
  R(new RegExp(`(${AL}).*(extru|profile)|extru.*(${AL})`), 'al_extrusion', 'aluminium extrusion'),
  R(new RegExp(`(${AL}).*(die[- ]?cast|casting|\\bcast\\b)|cast (${AL})`), 'al_casting', 'cast aluminium (semi-permanent mould, the nearest USLCI has)'),
  R(new RegExp(`(${AL}).*(coated|painted|pre-?painted)`), 'al_sheet_coated', 'coated aluminium sheet'),
  // An alloy number alone is read only with its temper or the word alloy (a bare 2024 is a year, a bare 1100 a part number).
  R(new RegExp(`(${AL}).*(sheet|plate|coil|rolled|foil)|(sheet|plate|coil|rolled).*(${AL})|\\b(?:aa|alloy) ?(5052|3003|1100|5083)\\b|\\b(5052|3003|1100|5083)-h[0-9]+\\b`), 'al_cold_rolled', 'rolled aluminium (sheet, plate, coil)'),
  R(new RegExp(`${AL}|\\b(?:aa|alloy) ?(6061|6063|7075|2024)\\b|\\b(6061|6063|7075|2024)-t[0-9]+\\b`), 'al_ingot_mix', 'aluminium; the form is not stated, so ingot as made in the US (primary and recycled mix)'),
  R(/\btooling plate\b|\bmic-?6\b/, 'al_casting', 'cast tooling plate, which is aluminium cast flat and machined (the nearest USLCI has is a semi-permanent mould casting)'),
  R(/\banodi[sz](ed|ing)\b/, 'al_ingot_mix', 'anodised, a finish given to aluminium; the form is not stated, so ingot as made in the US (primary and recycled mix)'),
  R(/\babs\b|acrylonitrile[- ]butadiene/, 'abs', 'ABS plastic'),
  R(/\bhdpe\b|high[- ]density polyethylene/, 'hdpe', 'high-density polyethylene (HDPE)'),
  R(/stretch (film|wrap)|pallet wrap/, 'stretch_film', 'stretch film (LLDPE)'),
  R(/\blldpe\b|linear low[- ]density/, 'lldpe', 'linear low-density polyethylene (LLDPE)'),
  R(/\bldpe\b|low[- ]density polyethylene|poly bag|polybag/, 'ldpe', 'low-density polyethylene (LDPE)'),
  R(/polyethylene terephthalate|\bpete?\b/, 'pet', 'PET'),
  R(/polyethylene|\bpe\b/, 'hdpe', 'polyethylene; the grade is not stated, so HDPE'),
  // PETG is PET made with a second glycol: PET resin is the nearest USLCI has.
  R(/\bpet-?g\b/, 'pet', 'PETG, a kind of PET (read as PET, the nearest USLCI has)'),
  R(/\bpla\b|polylactide|polylactic/, 'pla', 'PLA plastic'),
  R(/\bpp\b|polypropylene/, 'pp', 'polypropylene (PP)'),
  R(/\bpvc\b|polyvinyl chloride|\bvinyl\b/, 'pvc', 'PVC'),
  R(/\bhips\b|high[- ]impact polystyrene/, 'hips', 'high-impact polystyrene (HIPS)'),
  R(/\beps\b|expanded polystyrene|styrofoam|foam packaging/, 'eps', 'expanded polystyrene (EPS)'),
  R(/polystyrene|\bgpps\b/, 'gpps', 'polystyrene (general purpose)'),
  // A fibre part is the fibre in its resin. Only a fibre sold as fibre (tow, roving, dry cloth) is the fibre alone.
  R(/\bcfrp\b|carbon[- ]fib(er|re)(?!.*\b(tow|roving|yarn|strands?|chopped|milled|cloth|fabric)\b)(?<!\b(chopped|milled)\b.*)/, 'cfrp', 'carbon-fibre reinforced polymer: a carbon-fibre plate, tube or part is the fibre in its resin'),
  R(/carbon[- ]fib(er|re)/, 'carbon_fiber', 'carbon fibre alone, with no resin'),
  R(/fib(er|re)glass|\bgfrp\b|\bfrp\b|glass[- ]fib(er|re) reinforced|fib(er|re)[- ]reinforced (plastic|polymer)/, 'gfrp', 'glass-fibre reinforced polymer (the usual fibre-reinforced plastic)'),
  R(/glass[- ]fib(er|re).*\b(plate|sheet|tube|rod|panel|laminate)s?\b|\b(plate|sheet|tube|rod|panel|laminate)s?\b.*glass[- ]fib(er|re)/, 'gfrp', 'glass-fibre reinforced polymer: a glass-fibre plate, tube or panel is the fibre in its resin'),
  R(/glass[- ]fib(er|re)|e-glass/, 'glass_fiber', 'glass fibre'),
  R(/epoxy/, 'epoxy', 'epoxy'),
  R(/polyester resin|\bupr\b|unsaturated polyester/, 'upr', 'unsaturated polyester resin'),
  R(/\bzinc\b/, 'zinc', 'zinc'),
  R(/recycled (corrugated|cardboard|carton)/, 'corrugated_recycled', 'corrugated board, 100% recycled'),
  R(/corrugated|cardboard|carton|shipping box/, 'corrugated', 'corrugated board (average US production)'),
  R(/\bpaper\b/, 'paper', 'paper (uncoated freesheet)'),
  R(/hardboard/, 'hardboard', 'hardboard'),
  R(/\bmdf\b|medium[- ]density fib(er|re)board/, 'mdf', 'medium-density fibreboard (MDF)'),
  R(/particle ?board|chipboard/, 'particleboard', 'particleboard'),
  R(/\bpallets?\b/, 'pallet', 'wood pallet'),
  R(/butadiene rubber|polybutadiene/, 'butadiene_rubber', 'butadiene rubber'),
  R(/\bcement\b/, 'cement', 'Portland cement'),
  R(/\boxygen\b|\blox\b/, 'oxygen', 'liquid oxygen'),
]

const NONE: { test: RegExp; material: string }[] = [
  { test: /copper|\bcu\b|\bc110\b|\bmagnet wire\b|\benamell?ed wire\b/, material: 'copper' },
  { test: /brass|bronze/, material: 'brass or bronze' },
  { test: /nylon|polyamide|\bpa ?6/, material: 'nylon' },
  { test: /polycarbonate/, material: 'polycarbonate' },
  { test: /\bacrylic\b|\bpmma\b|plexiglas|\bperspex\b/, material: 'acrylic (PMMA)' },
  { test: /acetal|\bpom\b|delrin/, material: 'acetal (POM)' },
  { test: /plywood|\bosb\b|oriented strand/, material: 'plywood or OSB' },
  { test: /\bargon\b/, material: 'argon' },
  { test: /\bnitrogen\b/, material: 'nitrogen' },
  { test: /silicone/, material: 'silicone' },
  // What is poured in, not what holds or moves it: an "oil pump" and an "oil seal" are parts.
  { test: /\b(?:mineral|engine|motor|gear(?: ?box)?|hydraulic|lubricating|transmission) (?:oil|fluid)(?=$| ?[,(0-9])/, material: 'mineral oil' },
  { test: /polyurethane|\bpu\b|\btpu\b/, material: 'polyurethane' },
  { test: /titanium/, material: 'titanium' },
  { test: /\bptfe\b|teflon/, material: 'PTFE' },
  { test: /^(?!.*butadiene).*(\brubber\b|\bepdm\b|neoprene|\bnitrile\b)/, material: 'rubber' },
  { test: /powder coat|\bpaint\b|lacquer|primer/, material: 'paint or powder coating' },
]

const noData = (material: string): NoDataset => ({ material, answer: `USLCI has no ${material} in this release: its supplier's EPD, or a factor you state with its source, is needed` })

/** Composites USLCI has no data for. Read before everything else: the dataset of one part of a composite is not the composite's. */
const COMPOSITES: { test: RegExp; material: string }[] = [
  { test: /alumini?um[- ]composite|composite alumini?um|\bdibond\b|\balupanel\b|\balucobond\b/, material: 'aluminium composite panel (aluminium skins on a plastic core)' },
  { test: /\baramid\b|\bkevlar\b/, material: 'aramid composite' },
  { test: /\bphenolic\b|\bmicarta\b|\bbakelite\b/, material: 'phenolic laminate' },
  { test: /\bhoneycomb\b|\bsandwich panel\b/, material: 'sandwich or honeycomb panel' },
  // A printing plastic with carbon fibre in it ("PETG-CF"): a kilogram of the fibre carries many times the carbon of the plastic.
  { test: /\b(?:petg?|pla|abs|asa|pc|pp|ppa|pps|peek|nylon|pa ?-?\d{0,3})[- ]?cf ?\d{0,2}\b/, material: 'plastic filled with carbon fibre' },
]

/**
 * A plastic by its code, as a drawing, a teardown or the mark moulded in the part has it (ISO 1043: ">PA6-GF30<", "PP-TD20",
 * "Polymer Thermoplastic PC"). Read only beside a word or a filler that says it is a plastic: "PC" alone is a computer. The
 * first code said is the one read, as in a blend ("PP/PE") or a class with its grade ("PA (PA6-EPDM)").
 */
const SAYS_PLASTIC = /\bpolymers?\b|\bthermo(?:plastic|set)s?\b|\belastomers?\b|-(?:l?gf|td|md|gb)[- ]?[0-9]{1,2}\b|>[a-z0-9 ,+/-]+</
const CODES: Array<{ test: RegExp; pick?: PickKey; material?: string; said?: string }> = [
  { test: /\bpa[- ]?[0-9]{0,3}t?\b/, material: 'nylon' },
  { test: /\bpc\b/, material: 'polycarbonate' },
  { test: /\bpom\b/, material: 'acetal (POM)' },
  { test: /\bpmma\b/, material: 'acrylic (PMMA)' },
  { test: /\bpur?\b|\btpu\b/, material: 'polyurethane' },
  { test: /\bthermoset foams?\b/, material: 'polyurethane', said: 'a thermoset foam, read as polyurethane, which most are' },
  { test: /\belastomers?\b|\bepdm\b|\bnbr\b|\bsbr\b|\btp[ceosv]\b|\brubbers?\b/, material: 'rubber' },
  { test: /\bfr-?4\b/, material: 'circuit board (FR-4)' },
  { test: /\bpe[- ]?hd\b|\bhdpe\b/, pick: 'hdpe', said: 'high-density polyethylene (HDPE)' },
  { test: /\bpe[- ]?ld\b|\bldpe\b/, pick: 'ldpe', said: 'low-density polyethylene (LDPE)' },
  { test: /\bpe\b/, pick: 'hdpe', said: 'polyethylene; the grade is not stated, so HDPE' },
  { test: /\bpet\b/, pick: 'pet', said: 'PET' },
  { test: /\bpp\b/, pick: 'pp', said: 'polypropylene (PP)' },
  { test: /\bpvc\b/, pick: 'pvc', said: 'PVC' },
  { test: /\babs\b/, pick: 'abs', said: 'ABS plastic' },
  { test: /\bps\b/, pick: 'gpps', said: 'polystyrene (general purpose)' },
  ...['ppa', 'pbt', 'asa', 'san', 'pps', 'peek', 'lcp', 'ppe', 'ppo', 'pei'].map((x) => ({ test: new RegExp(`\\b${x}\\b`), material: `${x.toUpperCase()} plastic` })),
]
const FILLED = /-(l?gf|gb|td|md)[- ]?([0-9]{1,2})\b/
function plasticIn(t: string): MaterialMatch | NoDataset | null {
  if (!SAYS_PLASTIC.test(t)) return null
  const at = CODES.map((c) => ({ c, i: t.search(c.test) })).filter((x) => x.i >= 0).sort((a, b) => a.i - b.i)[0]?.c
  if (!at) return null
  // Glass or a mineral carries less than the plastic it takes the place of, so the whole at the plastic's figure is no less than it is.
  const f = FILLED.exec(t), filler = f && `${Number(f[2])}% ${/^[tm]d$/.test(f[1]) ? 'mineral' : 'glass'} in it, counted as the plastic`
  if (at.pick) return { pick: at.pick, why: [at.said!, filler].filter(Boolean).join(', with '), ...(filler ? { standIn: true } : {}) }
  const read = [at.said ?? (filler && at.material), filler].filter(Boolean).join(', with ')
  return { ...noData(at.material!), ...(read ? { read } : {}) }
}

// How a part is packed is not what it is made of: "screws, carton of 100" names no corrugated board.
const PACKED = /\b(?:box|carton|case|bag|roll|pack|pail|drum)s? of [0-9][0-9,]*\b|\b[0-9]+[- ]?(?:pack|pk|pcs)\b/g
// The nylon ring in a locknut, or the patch on a screw, is not what the nut or screw is made of.
const NYLON_IN_IT = /\bnylon[- ]?(?:insert(?:ed|s)?|ring|collar|patch)\b/g
/** "Cu" is copper alone or as a grade (Cu-ETP), not inside a maker's code: a "CU-VFD plate" is a control unit's. */
export const CU_IN_A_CODE = /\b\w+-cu\b(?!-)|\bcu-(?!(?:etp|dhp|dlp|of|ofe|hcp|frhc)\b)(?=[a-z])/gi
const norm = (s: string) => s.toLowerCase().replace(CU_IN_A_CODE, ' ').replace(/[_]+/g, ' ').replace(PACKED, ' ').replace(NYLON_IN_IT, ' ').replace(/\s+/g, ' ').trim()

/** The dataset a part's words point to, or the plain answer for a material USLCI has no data for. Null: no rule matches. */
export function matchMaterial(text: string | null | undefined): MaterialMatch | NoDataset | null {
  if (!text || !text.trim()) return null
  const t = norm(text)
  for (const c of COMPOSITES) {
    if (c.test.test(t)) return { material: c.material, answer: `USLCI has no ${c.material}, and the dataset of one of its materials alone would be wrong: its supplier's EPD, or a factor you state with its source, is needed` }
  }
  // A material with no data wins over a looser rule (a "copper-plated steel" part is still steel; a "brass fitting" is not).
  const plastic = plasticIn(t)
  if (plastic) return plastic
  for (const n of NONE) if (n.test.test(t) && !/steel|alumin/.test(t)) return noData(n.material)
  for (const r of RULES) if (r.test.test(t)) return { pick: r.pick, why: r.why }
  // "Plastic" with no type: a person says which (ABS, PP, PE, PVC...); the type is never guessed.
  if (/\bplastics?\b|\bpolymer\b|\bresin\b/.test(t)) return { material: 'plastic of a type not stated', answer: 'the plastic is not named: say which (ABS, PP, PE, PVC, PET, polystyrene) and its dataset is offered' }
  if (/\bglass\b/.test(t) && !/fib(?:er|re)|wool|\bbeads?\b/.test(t)) return noData('glass')
  if (/\bepp\b|\bexpanded polypropylene\b/.test(t)) return { material: 'expanded polypropylene foam', answer: "USLCI has no expanded polypropylene foam in this release: its supplier's EPD, or a factor you state with its source, is needed" }
  if (/\bcomposites?\b/.test(t)) return { material: 'composite of a kind not stated', answer: 'the composite is not named: say which fibre and resin; USLCI has carbon-fibre and glass-fibre reinforced polymer only' }
  return null
}
export const isMatch = (m: MaterialMatch | NoDataset | null): m is MaterialMatch => !!m && 'pick' in m

/**
 * A stated material, which may be a mix ("Aluminum Housing, High-Carbon Steel Bearing"): one material reads as itself;
 * a mix reads at its first-named material as a stand-in, said so in the reason (the rule 03b used, now a USLCI dataset).
 */
/** The materials a stated one names; what stands in brackets (a grade: "PP (PP/PE-TD15)") is not another one. */
export const materialsIn = (stated: string): string[] => stated.split(/(?:,|\bwith\b|\band\b|\/)(?![^(]*\))/i).map((x) => x.trim()).filter(Boolean)
export function suggestFromMaterial(stated: string | null | undefined): MaterialMatch | NoDataset | null {
  if (!stated || !stated.trim()) return null
  const parts = materialsIn(stated)
  const first = matchMaterial(parts[0])
  if (parts.length < 2 || !isMatch(first)) return first
  return { ...first, standIn: true, why: `a mix (${parts.join('; ')}): the first-named, ${first.why}, stands in for the whole` }
}

/** The suggestion for an item: its spec sheet's stated material when it has one, otherwise its own name. */
export function suggestFor(item: { name: string; material?: string | null }): (MaterialMatch & { on: 'spec_sheet' | 'name'; text: string }) | (NoDataset & { on: 'spec_sheet' | 'name'; text: string }) | null {
  if (item.material && item.material.trim()) {
    const m = suggestFromMaterial(item.material)
    return m ? { ...m, on: 'spec_sheet', text: item.material } : null
  }
  const m = matchMaterial(item.name)
  return m ? { ...m, on: 'name', text: item.name } : null
}

/** A suggestion used: the dataset's factor, a stand-in (proxy) when the suggestion was read from a mix (fault 15). */
export function factorOfMatch(m: MaterialMatch): FactorValue {
  const f = factorOfPick(m.pick)
  return m.standIn ? { ...f, rule: 'proxy', source: { ...f.source, label: `stand-in: ${f.source.label}` } } : f
}

/** A catalogue dataset as the engine and the Library read it (a pick, or any row of lci_datasets with its impacts). */
export type CatalogueDataset = Pick<PickedDataset, 'id' | 'name' | 'unit' | 'location' | 'locationCode' | 'year' | 'url' | 'carbon' | 'impacts'>

/** A catalogue dataset as a factor: carbon at AR6 and every TRACI 2.1 category, its source, year and region (R1). */
export function factorOfDataset(d: CatalogueDataset): FactorValue {
  return {
    value: d.carbon,
    perUnit: d.unit,
    rule: 'industry',
    region: d.locationCode || d.location,
    impacts: Object.fromEntries(IMPACT_CODES.map((k) => [k, d.impacts[k]])),
    dataset: d.id,
    source: {
      // USLCI leaves some datasets without a location (299 of 1,489) or a year (55): said so, never filled in.
      label: `USLCI: ${d.name} (${d.location || 'no region stated in USLCI'}${d.year ? `, ${d.year} data` : ', no year stated in USLCI'}), FLCAC 1.2026-11.0`,
      url: d.url,
      kind: 'published',
      ...(d.year ? { year: d.year } : {}),
    },
  }
}
export const factorOfPick = (key: PickKey): FactorValue => factorOfDataset(PICKED[key])

/**
 * The unit a catalogue dataset is an item's factor per: its own (kg, m3, MJ, m2, m, h), "Item(s)" as a piece. A transport
 * dataset per a distance people travel (p*km) is not per anything an item is bought in: null, said by the caller. A
 * freight dataset (t*km) is the unit a transport leg is counted in (R5a).
 */
export function factorUnit(unit: string): string | null {
  if (/^items?\(s\)$|^items?$/i.test(unit.trim())) return 'piece'
  // R5a: a part carried a distance is a transport leg (t*km); a distance people travel (p*km) is still out of scope.
  if (/^t\s*\*\s*km$/i.test(unit.trim())) return 't*km'
  if (/\*\s*km$/i.test(unit.trim())) return null
  return unit.trim()
}
