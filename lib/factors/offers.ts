/**
 * Up to three USLCI datasets offered for a bought item with no factor (S5), each with why, best first.
 *
 * Two kinds, kept apart:
 *  - material: its spec sheet, its notes or its name says what it is made of (lib/factors/materials.ts). The first is
 *    the suggestion R1 has always made; the others are the same material in another form, where the form is not stated.
 *  - kind: nothing says the material, but the name says what sort of part it is, and parts of that sort are nearly
 *    always one material (a machine screw is steel). It is a guess and says so; it is never in "use all".
 *
 * Nothing here sets a factor, and price is never read (D2). A person uses one, or says none of these.
 */
import { isMatch, matchMaterial, suggestFor, suggestFromMaterial, type MaterialMatch, type NoDataset } from './materials'
import type { PickKey } from './uslci-picked'

export interface Offer extends MaterialMatch {
  basis: 'material' | 'kind'
  on: 'spec_sheet' | 'name'
  text: string
}
export const MOST = 3

/** The same material in another form, and when that form is the right one. Only where the words leave the form open. */
const OTHER_FORMS: Partial<Record<PickKey, Array<[PickKey, string]>>> = {
  steel_hrc: [['steel_crc', 'the same steel cold-rolled: right for thin, smooth sheet parts'], ['steel_hdg', 'the same steel with a zinc coat: right if it is zinc-plated or galvanised']],
  steel_crc: [['steel_hrc', 'steel before cold rolling: right for thick parts']],
  steel_hdg: [['steel_crc', 'the steel without its zinc coat'], ['steel_hrc', 'the base steel product, no coat']],
  steel_plate: [['steel_hrc', 'steel coil: right for sheet under about 5 mm']],
  steel_sections: [['steel_hrc', 'the base steel product: right for bent or welded sheet']],
  stainless_coil: [['stainless_plate', 'the same stainless steel as thick plate']],
  stainless_plate: [['stainless_coil', 'the same stainless steel as sheet or coil']],
  al_ingot_mix: [['al_extrusion', 'aluminium extrusion: right for channel, bar, beam, rail and tube'], ['al_cold_rolled', 'rolled aluminium: right for parts cut from sheet or plate']],
  al_extrusion: [['al_ingot_mix', 'aluminium before shaping: right if it is not an extrusion']],
  al_cold_rolled: [['al_ingot_mix', 'aluminium before shaping: right if it is not cut from sheet']],
  al_casting: [['al_ingot_mix', 'aluminium before shaping']],
  corrugated: [['corrugated_recycled', 'the same board from recycled fibre: right if the maker says so']],
  gpps: [['hips', 'high-impact polystyrene: right for tough parts']],
}
const PE_GRADES: Array<[PickKey, string]> = [['ldpe', 'low-density polyethylene: right for bags and film'], ['lldpe', 'linear low-density polyethylene: right for stretch film']]

/** What a note says about OTHER parts, or about how to fit this one, is not what this one is made of. */
const ABOUT_OTHERS = /\b(?:for (?:use|installing|mounting|aligning|attaching|holding)|used? (?:for|with|to|[0-9]+x?)|to (?:hold|mount|attach|install))\b.*$/i
const own = (text: string) => text.split(/(?<=[.;])\s+|\s-\s/).filter((s) => !/\binstead\b/i.test(s)).map((s) => s.replace(ABOUT_OTHERS, ' ')).join('. ').trim()

/** The words of a name that say what the part is: before any size, bracket or comma. */
const plain = (name: string) => name.toLowerCase().replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim()
/** What the part is, without what it is for: a "pulley for 6mm belt" is a pulley. */
const itself = (name: string) => name.split(/\(|\sfor\s/i)[0]
const headOf = (name: string) => plain(itself(name).split(/,|\s-\s/)[0]).replace(/(?:\s+[0-9][^\s]*)+$/, '')

/** A part that holds or carries another is not that other part: a "motor mount", a "nozzle rack". */
const HOLDER = /\b(mount|holder|clamp|clip|cover|lid|case|box|rack|feeder|support|guide|adapter|arm|plate|bracket|bag|tray|token|mask|bin)s?$/
/** Whole assemblies and goods made of many materials: no one dataset is right, so none is offered. */
const MANY = /\b(motor|stepper|servo|camera|cable|harness|pump|valve|supply|board|pcb|battery|sensor|switch|wire|connector|belt|seal|ring|tie|lubricant|grease|packet|adhesive|tape|label|kit|encoder|controller|chain)s?$/

const FASTENER = /\b(?:(?:lock|jam|wing|cap|hex|square|thumb|set|grub|machine|wood|lag|eye)?(?:screw|bolt|nut|washer)|rivet|dowel|threaded rod|shcs|bhcs|fhcs|cotter|clevis pin|dowel pin|roll pin|[0-9]+ ?mm pin)s?\b|\bself tapping\b|\b(?:din|iso) ?(?:125|127|315|439|557|562|912|933|934|985|2338|4014|4017|4032|4762|7089|7380|7991|10642)\b/
/** The nut on a lead screw is brass or plastic, and an insert set into plastic is brass: USLCI has neither. */
const BRASS_OR_PLASTIC = /\b(?:lead ?screw|acme|trapezoidal|anti ?backlash|tr?8)\b.*\bnuts?\b|\bnuts?\b.*\b(?:lead ?screw|anti ?backlash)\b|\bheat ?set\b|\b(?:threaded|press|knurled) inserts?\b/
/** Clips and rings that hold a shaft or bearing in place: spring steel. Any other clip or ring is not known. */
const RETAINING = /\b[ce] ?clips?\b|\bcirclips?\b|\b(?:retaining|snap) rings?\b/
/** Couplers, hubs and bearings that are something else: hose fittings, sockets, plain bushes. */
const NOT_MACHINED = /\b(?:hose|pipe|air|water|fluid|pneumatic|quick|garden|usb|ethernet|network|hdmi|cable|sma|bnc|rj ?45|optical|directional|smart|power|filament|ptfe|plain|sleeve|bush(?:ing)?|igus|polymer|plastic)\b/
const KINDS: { test: RegExp; not?: RegExp; offers: Array<[PickKey, string]> }[] = [
  { test: BRASS_OR_PLASTIC, offers: [] },
  { test: RETAINING, offers: [['steel_crc', 'no material is stated; retaining clips and rings are spring steel, and cold-rolled steel is the nearest USLCI has'], ['steel_hrc', 'no material is stated; the base steel product'], ['stainless_coil', 'no material is stated; right if it is stainless']] },
  { test: /\bshims?\b/, offers: [['steel_crc', 'no material is stated; shims are mostly thin cold-rolled steel'], ['stainless_coil', 'no material is stated; right if it is stainless'], ['al_cold_rolled', 'no material is stated; right if it is aluminium']] },
  { test: /\b(?:stand ?offs?|spacers?)\b/, offers: [['al_ingot_mix', 'no material is stated; right for an aluminium one. Brass and nylon ones are common too, and USLCI has neither'], ['steel_hdg', 'no material is stated; right for a zinc-plated steel one'], ['stainless_coil', 'no material is stated; right if it is stainless']] },
  { test: /\bcoupl(?:er|ing)s?\b|\bhubs?\b|\bshaft collars?\b/, not: NOT_MACHINED, offers: [['al_ingot_mix', 'no material is stated; small shaft couplers, hubs and collars are mostly machined aluminium'], ['steel_hrc', 'no material is stated; right if it is steel'], ['stainless_coil', 'no material is stated; right if it is stainless']] },
  { test: FASTENER, offers: [
    ['steel_hdg', 'no material is stated; most screws, bolts and nuts are zinc-plated steel'],
    ['steel_hrc', 'no material is stated; plain steel, if it is not plated'],
    ['stainless_coil', 'no material is stated; right if it is stainless (often marked A2, A4 or 18-8)'],
  ] },
  { test: /\bspring\b/, offers: [['steel_crc', 'no material is stated; most springs are drawn steel, and cold-rolled steel is the nearest USLCI has'], ['stainless_coil', 'no material is stated; right if it is stainless']] },
  { test: /\blinear (?:guide )?rails?\b|\bmgn ?[0-9]+|\bhgr ?[0-9]+|\blinear shaft\b|\blead ?screw\b/, offers: [['steel_hrc', 'no material is stated; rails, bearings and shafts of this kind are hardened steel'], ['steel_crc', 'no material is stated; the same steel cold-rolled'], ['stainless_coil', 'no material is stated; right if it is stainless']] },
  { test: /\bbearings?\b/, not: NOT_MACHINED, offers: [['steel_hrc', 'no material is stated; ball, roller and thrust bearings are hardened steel'], ['steel_crc', 'no material is stated; the same steel cold-rolled'], ['stainless_coil', 'no material is stated; right if it is stainless']] },
  { test: /\b[vt] ?slot\b|\bextrusion\b/, offers: [['al_extrusion', 'no material is stated; slotted framing is extruded aluminium'], ['al_ingot_mix', 'no material is stated; aluminium before shaping']] },
  { test: /\b(?:pulley|idler)s?\b/, offers: [['al_ingot_mix', 'no material is stated; small belt pulleys are mostly machined aluminium'], ['al_extrusion', 'no material is stated; right if it is cut from extruded bar'], ['steel_hrc', 'no material is stated; right if it is steel']] },
  { test: /\b(?:corner|angle) brackets?\b/, offers: [['al_ingot_mix', 'no material is stated; right for an aluminium framing bracket'], ['al_casting', 'no material is stated; right for a cast aluminium bracket'], ['steel_hdg', 'no material is stated; right for a zinc-plated steel bracket']] },
]
/** A thread and a length ("M3x10 button head") is a screw even when the word is left out. Read last: "M3x10 standoff" is a standoff. */
KINDS.push({ test: /\bm[1-9][0-9]?(?:\.[0-9])? ?[x×*] ?(?:[4-9]|[1-9][0-9]{1,2})(?: ?mm)?\b(?! ?(?:tap|die|drill)\b)/, offers: KINDS.find((k) => k.test === FASTENER)!.offers })
/** 3D printing named with no plastic: PLA is the usual one, then ABS and PETG. */
const PRINTED = /\bfilament\b|\b(?:fdm|3d)[- ]?print|\bfdm\b/i
const PRINT: Array<[PickKey, string]> = [['pla', 'a 3D print with no plastic stated; PLA is the usual one'], ['abs', 'a 3D print with no plastic stated; right if it is ABS'], ['pet', 'a 3D print with no plastic stated; right if it is PETG']]

const kindOffers = (name: string): Array<[PickKey, string]> | null => {
  const head = headOf(name)
  if (HOLDER.test(head) && !/\b(?:corner|angle) bracket/.test(head) && !RETAINING.test(head)) return null
  // A fastener's size can follow its name ("Screw M3x16"), so its words are read anywhere; a drag chain is no chain link.
  const said = plain(itself(name))
  return KINDS.find((x) => x.test.test(said) && !x.not?.test(said))?.offers ?? null
}

export interface Offered { offers: Offer[]; none: (NoDataset & { on: 'spec_sheet' | 'name'; text: string }) | null }

/** Up to three datasets for an item, best first; or the plain answer for a material USLCI has no data for. */
export function offersFor(item: { name: string; material?: string | null }): Offered {
  const out: Offer[] = []
  const add = (o: Offer) => { if (out.length < MOST && !out.some((x) => x.pick === o.pick)) out.push(o) }
  const stated = item.material?.trim() ? own(item.material) : ''
  // The suggestion R1 makes comes first, as it always has, unless its words were about another part.
  let first: ReturnType<typeof suggestFor> = null
  if (stated) {
    // A note is prose: when its first words name no material, the rest of it still may ("Holds a board. Print in PLA").
    const m = suggestFromMaterial(stated) ?? matchMaterial(stated)
    if (m) first = { ...m, on: 'spec_sheet', text: item.material! }
  }
  if (!first) {
    const m = matchMaterial(plain(item.name))
    // A belt, seal or cable named with a material word is still mostly something else.
    if (m && !(isMatch(m) && MANY.test(headOf(item.name)))) first = { ...m, on: 'name', text: item.name }
  }
  if (first && isMatch(first)) {
    const f = first
    add({ pick: f.pick, why: f.why, standIn: f.standIn, basis: 'material', on: f.on, text: f.text })
    // A mix: its other named materials, each as a stand-in for the whole.
    if (f.standIn && f.on === 'spec_sheet') {
      for (const part of stated.split(/,|\bwith\b|\band\b|\//i).slice(1)) {
        const m = matchMaterial(part)
        if (isMatch(m)) add({ pick: m.pick, why: `another part of the mix: ${m.why}, standing in for the whole`, standIn: true, basis: 'material', on: f.on, text: f.text })
      }
    }
    const forms = /grade is not stated/.test(f.why) ? PE_GRADES : OTHER_FORMS[f.pick] ?? []
    for (const [pick, why] of forms) add({ pick, why, standIn: f.standIn, basis: 'material', on: f.on, text: f.text })
    return { offers: out, none: null }
  }
  if (first) return { offers: [], none: { material: first.material, answer: first.answer, on: first.on, text: first.text } }
  if (stated && PRINTED.test(stated)) for (const [pick, why] of PRINT) add({ pick, why, basis: 'kind', on: 'spec_sheet', text: item.material! })
  else if (!MANY.test(headOf(item.name)) || RETAINING.test(headOf(item.name))) {
    const k = PRINTED.test(item.name) ? PRINT : kindOffers(item.name)
    for (const [pick, why] of k ?? []) add({ pick, why, basis: 'kind', on: 'name', text: item.name })
  }
  return { offers: out, none: null }
}
