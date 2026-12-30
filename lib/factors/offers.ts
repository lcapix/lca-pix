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
import { CU_IN_A_CODE, isMatch, matchMaterial, materialsIn, suggestFor, suggestFromMaterial, type MaterialMatch, type NoDataset } from './materials'
import { STUDIES, type StudyKey } from './studies'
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
/** What the part is for, or what comes with it, to the end of that phrase: a "wheel with steel bearings" is a wheel. */
const BESIDE = /\s(?:for|with|incl(?:uding|\.)?|w\/)\s.*?(?=,|\(|\s-\s|$)/gi
/** What the part is, without what it is for or with, and without its brackets: a "pulley for 6mm belt" is a pulley. */
/** Which side of the thing a part is on says nothing of what it is: the "driver side" of a car has no nut driver. */
const SIDE = /[ _-]+(?:driver|passenger|left|right)(?:'?s)?[ _-]+(?:hand[ _-]+)?side\b/gi
/**
 * "Housing_Battery Pack": where a name has spaces as well, an underscore stands between the part and what it is on, and the
 * part is what comes first. With no spaces ("Stepper_Motor_Nema17") it stands for them.
 */
const PLACED = /^[^_]*[^_\s]\s*_+\s*[^_\s]/
const partOf = (name: string) => (/\s/.test(name.trim()) && PLACED.test(name) ? name.replace(/\s*_+\s*/g, ' - ') : name)
const itself = (name: string) => partOf(name.replace(SIDE, ' ')).replace(BESIDE, ' ').split('(')[0]
/** A name's phrases ("Mill - Washer bag - M6x18" has three), each without the sizes and single letters it ends in. */
const phrases = (name: string) => itself(name).split(/,|\s-\s/).map((x) => plain(x).replace(/(?:\s+(?:m?[0-9][^\s]*|[a-z]))+$/, ''))
/** The phrases that say what the part is: the first, and the one a rule read, which a project's name may stand before. */
const heads = (name: string, read: (phrase: string) => boolean) => { const all = phrases(name), on = partOf(name) !== name; return [all[0], ...(on ? [] : all.filter(read).slice(0, 1))] }

/** A part that holds or carries another is not that other part: a "motor mount", a "nozzle rack". */
const HOLDERS = 'mount|holder|clamp|clip|cover|lid|case|box|rack|feeder|support|guide|adapter|arm|plate|bracket|bag|tray|token|mask|bin'
const HOLDER = new RegExp(`\\b(${HOLDERS})s?$`)
/** After the word a rule read, a noun that makes it another part: a "screw terminal block", a "washer bag", a "nut driver". */
const ANOTHER = new RegExp(`\\b(${HOLDERS}|terminal|connector|switch|sensor|relay|motor|actuator|encoder|end cap|driver|cutter|gauge|tap|die|drill|handle|assembly|assy)s?\\b`)
/** Whole assemblies and goods made of many materials: no one dataset is right, so none is offered. */
const MANY = /\b(motor|stepper|servo|camera|cable|harness|pump|valve|supply|board|pcb|battery|sensor|switch|wire|connector|belt|seal|ring|tie|lubricant|grease|packet|adhesive|tape|label|kit|encoder|controller|chain)s?$/

const FASTENER = /\b(?:(?:lock|jam|wing|cap|hex|square|thumb|set|grub|machine|wood|lag|eye)?(?:screw|bolt|nut|washer)|rivet|dowel|threaded rod|shcs|bhcs|fhcs|cotter|clevis pin|dowel pin|roll pin|[0-9]+ ?mm pin)s?\b|\bself tapping\b|\b(?:din|iso) ?(?:125|127|315|439|557|562|912|933|934|985|2338|4014|4017|4032|4762|7089|7380|7991|10642)\b/
/** The nut on a lead screw is brass or plastic, and an insert set into plastic is brass: USLCI has neither. */
const BRASS_OR_PLASTIC = /\b(?:lead ?screw|acme|trapezoidal|anti ?backlash|tr?8)\b.*\bnuts?\b|\bnuts?\b.*\b(?:lead ?screw|anti ?backlash)\b|\bheat ?set\b|\b(?:threaded|press|knurled) inserts?\b/
/** Clips and rings that hold a shaft or bearing in place: spring steel. Any other clip or ring is not known. */
const RETAINING = /\b[ce] ?clips?\b|\bcirclips?\b|\b(?:retaining|snap|stop) rings?\b/
/** A washer, screw or spacer in a colour no metal has is plastic, or a metal nobody named; zinc is dyed yellow or blue. */
const COLOURED = /^(?!.*(?:zinc|chrom|passivat|plated|galvan|insert|patch|loctite)).*\b(?:colou?red|red|blue|green|yellow|orange|white|pink|purple)\b/
/** Couplers, hubs and bearings that are something else: hose fittings, sockets, plain bushes. */
const NOT_MACHINED = /\b(?:hose|pipe|air|water|fluid|pneumatic|quick|garden|usb|ethernet|network|hdmi|cable|sma|bnc|rj ?45|optical|directional|smart|power|filament|ptfe|plain|sleeve|bush(?:ing)?|igus|polymer|plastic)\b/
const KINDS: { test: RegExp; not?: RegExp; offers: Array<[PickKey, string]> }[] = [
  { test: BRASS_OR_PLASTIC, offers: [] },
  { test: RETAINING, offers: [['steel_crc', 'no material is stated; retaining clips and rings are spring steel, and cold-rolled steel is the nearest USLCI has'], ['steel_hrc', 'no material is stated; the base steel product'], ['stainless_coil', 'no material is stated; right if it is stainless']] },
  { test: /\blaminations?\b/, offers: [['steel_crc', 'no material is stated; motor laminations are electrical steel sheet, and cold-rolled steel is the nearest USLCI has']] },
  { test: /\bshims?\b/, offers: [['steel_crc', 'no material is stated; shims are mostly thin cold-rolled steel'], ['stainless_coil', 'no material is stated; right if it is stainless'], ['al_cold_rolled', 'no material is stated; right if it is aluminium']] },
  { test: /\b(?:allen|hex|torx) (?:key|wrench)(?:e?s)?\b|\b(?:spanner|wrench)(?:e?s)?\b/, offers: [['steel_hrc', 'no material is stated; hex keys, spanners and wrenches are hardened steel'], ['steel_crc', 'no material is stated; the same steel cold-rolled'], ['stainless_coil', 'no material is stated; right if it is stainless']] },
  { test: /\b(?:stand ?offs?|spacers?)\b/, not: COLOURED, offers: [['al_ingot_mix', 'no material is stated; right for an aluminium one. Brass and nylon ones are common too, and USLCI has neither'], ['steel_hdg', 'no material is stated; right for a zinc-plated steel one'], ['stainless_coil', 'no material is stated; right if it is stainless']] },
  { test: /\bcoupl(?:er|ing)s?\b|\bhubs?\b|\bshaft collars?\b/, not: NOT_MACHINED, offers: [['al_ingot_mix', 'no material is stated; small shaft couplers, hubs and collars are mostly machined aluminium'], ['steel_hrc', 'no material is stated; right if it is steel'], ['stainless_coil', 'no material is stated; right if it is stainless']] },
  { test: FASTENER, not: COLOURED, offers: [
    ['steel_hdg', 'no material is stated; most screws, bolts and nuts are zinc-plated steel'],
    ['steel_hrc', 'no material is stated; plain steel, if it is not plated'],
    ['stainless_coil', 'no material is stated; right if it is stainless (often marked A2, A4 or 18-8)'],
  ] },
  { test: /\bspring\b/, offers: [['steel_crc', 'no material is stated; most springs are drawn steel, and cold-rolled steel is the nearest USLCI has'], ['stainless_coil', 'no material is stated; right if it is stainless']] },
  { test: /\blinear (?:guide )?rails?\b|\blinear guides?\b|\bmgn ?[0-9]+|\bhgr ?[0-9]+|\blinear shaft\b|\blead ?screw\b/, offers: [['steel_hrc', 'no material is stated; rails, bearings and shafts of this kind are hardened steel'], ['steel_crc', 'no material is stated; the same steel cold-rolled'], ['stainless_coil', 'no material is stated; right if it is stainless']] },
  { test: /\bbearings?\b/, not: NOT_MACHINED, offers: [['steel_hrc', 'no material is stated; ball, roller and thrust bearings are hardened steel'], ['steel_crc', 'no material is stated; the same steel cold-rolled'], ['stainless_coil', 'no material is stated; right if it is stainless']] },
  { test: /\b[vt] ?slot\b|\bextrusion\b|\b[2-8][05] ?x? ?[2-8][05]\b.*\bprofiles?\b|\bprofiles?\b.*\b[2-8][05] ?x? ?[2-8][05]\b/, offers: [['al_extrusion', 'no material is stated; slotted framing is extruded aluminium'], ['al_ingot_mix', 'no material is stated; aluminium before shaping']] },
  { test: /\b(?:pulley|idler)s?\b/, offers: [['al_ingot_mix', 'no material is stated; small belt pulleys are mostly machined aluminium'], ['al_extrusion', 'no material is stated; right if it is cut from extruded bar'], ['steel_hrc', 'no material is stated; right if it is steel']] },
  { test: /\b(?:corner|angle) brackets?\b/, offers: [['al_ingot_mix', 'no material is stated; right for an aluminium framing bracket'], ['al_casting', 'no material is stated; right for a cast aluminium bracket'], ['steel_hdg', 'no material is stated; right for a zinc-plated steel bracket']] },
]
/**
 * A thread and a length ("M3x10 button head") is a screw even when the word is left out, and only when every other word of
 * its phrase is one screws are described by: an "M6x40 foot" is a foot. Read last: "M3x10 standoff" is a standoff.
 */
const THREAD = /\bm[1-9][0-9]?(?:\.[0-9])? ?[x×*] ?(?:[4-9]|[1-9][0-9]{1,2})(?: ?mm)?\b/
const OF_SCREWS = /^(?:[^a-z]*|[0-9.]+(?:mm|cm|in|pcs?|x)|mm|button|socket|cap|heads?|headed|hd|counter ?sunk|csk|flat|pan|round|domed?|hex|hexagon(?:al)?|low|profile|torx|phillips|pozi(?:driv)?|slotted|allen|cheese|truss|flanged?|shoulder|black|oxide|zinc|plated|full|fully|partial(?:ly)?|threads?|threaded|metric|grade|class|long|short|length|self|tapping|machine|a[24]|of|pcs|pieces)$/
const bareThread = (phrase: string) => THREAD.test(phrase) && phrase.replace(THREAD, ' ').split(' ').every((w) => OF_SCREWS.test(w))
const SCREWS = KINDS.find((k) => k.test === FASTENER)!.offers
/** 3D printing named with no plastic: PLA is the usual one, then ABS and PETG. */
const PRINTED = /\bfilament\b|\b(?:fdm|3d)[- ]?print|\bfdm\b/i
const PRINT: Array<[PickKey, string]> = [['pla', 'a 3D print with no plastic stated; PLA is the usual one'], ['abs', 'a 3D print with no plastic stated; right if it is ABS'], ['pet', 'a 3D print with no plastic stated; right if it is PETG']]

/** Whether a name says it is a whole assembly or goods of many materials, in the phrases that say what the part is. */
const many = (name: string, read: (phrase: string) => boolean) => heads(name, read).some((x) => MANY.test(x) && !RETAINING.test(x))
const kindOffers = (name: string): Array<[PickKey, string]> | null => {
  // A fastener's size can follow its name ("Screw M3x16"), so its words are read anywhere; a drag chain is no chain link.
  const said = plain(partOf(name) === name ? itself(name) : itself(name).split(' - ')[0])
  const kind = KINDS.find((x) => x.test.test(said) && !x.not?.test(said))
  if (!kind) return itself(name).split(/,|\s-\s/).some((x) => bareThread(plain(x))) && !COLOURED.test(said) ? SCREWS : null
  // The part is what its phrase ends by saying it is: a "washer bag" holds washers, a "screw terminal block" joins wires.
  for (const x of heads(name, (x) => kind.test.test(x))) {
    const head = x.replace(/\blinear guides?\b/, 'linear rail') // the one guide that is the part itself
    if (HOLDER.test(head) && !/\b(?:corner|angle) bracket/.test(head) && !RETAINING.test(head)) return null
    if (MANY.test(head) && !RETAINING.test(head)) return null
    const read = kind.test.exec(head)
    if (read && ANOTHER.test(head.slice(read.index + read[0].length))) return null
  }
  return kind.offers
}

/** A published study's estimate for an item USLCI has nothing for (lib/factors/studies.ts), and why. */
export interface StudyOffer { study: StudyKey; why: string; on: 'spec_sheet' | 'name'; text: string }

/** The study for a stated material USLCI has no data for, by the name materials.ts gives that material. */
const STUDY_OF_MATERIAL: Record<string, StudyKey> = {
  copper: 'copper', nylon: 'nylon', polycarbonate: 'polycarbonate', 'acetal (POM)': 'acetal', titanium: 'titanium',
  'plastic filled with carbon fibre': 'cf_plastic', 'plastic of a type not stated': 'plastic',
  'brass or bronze': 'brass', 'acrylic (PMMA)': 'acrylic', 'plywood or OSB': 'plywood', silicone: 'silicone', polyurethane: 'polyurethane', PTFE: 'ptfe', rubber: 'rubber', 'expanded polypropylene foam': 'epp', glass: 'glass', 'mineral oil': 'oil',
  // A board named by its base alone: what stands on it is most of its carbon, so it is read as a board with its parts on.
  'circuit board (FR-4)': 'pcb',
}
/** The study for a whole assembly, by what its name says it is. Most specific first. */
const ASSEMBLIES: Array<{ test: RegExp; not?: RegExp; study: StudyKey; why: string }> = [
  { test: /\bpcba?s?\b|\bcircuit boards?\b|\b(?:mother|main)boards?\b/, study: 'pcb', why: 'a circuit board, read as one with its parts on it' },
  { test: /\b(?:batter(?:y|ies)|li ?ion|li ?po|lifepo4|lithium (?:ion|polymer))\b/, not: /\b(?:alkaline|lead|nimh|nicd|coin|cr ?[0-9]{4}|aaa?)\b/, study: 'battery_li', why: 'a battery; read as lithium-ion' },
  { test: /\b(?:motors?|steppers?|servos?|gear ?motors?|bldc)\b/, study: 'motor', why: 'an electric motor; read as one with permanent magnets' },
  { test: /\b(?:sensors?|lidar|radar|altimeter|gnss|gps|imu|cameras?|controllers?|computers?|raspberry pi|arduino|(?:ethernet|network) switch(?:es)?|telemetry|receiver|transmitter|transponder|displays?|lcd|touch ?screen|router|modem|encoders?|(?:stepper|motor|led) drivers?|(?:gnss|gps|rf|wi ?fi|bluetooth|lte|id|camera|display|sensor) modules?)\b/, study: 'electronics', why: 'a finished electronic device' },
  { test: /\b(?:connectors?|receptacles?|terminal blocks?|switch(?:es)?|relays?|fuses?|antennas?|fans?|blowers?|solenoids?|power suppl(?:y|ies)|psu|smps)\b/, not: /\b(?:arms?|tubes?|pipes?|hoses?|frames?|profiles?|corners?|rods?|air|water|fluid|pneumatic|belts?|chains?|beams?|panels?)\b/, study: 'electrical', why: 'a small electrical part; no figure for one like it was found, so the average small electrical item' },
  { test: /\b(?:cables?|harness(?:es)?|(?:hook ?up|silicone|signal|power|motor|electrical) wires?|wiring)\b/, not: /\b(?:ties?|chains?|glands?|clips?|clamps?|holders?|guides?|ducts?|trays?|steel|stainless|rope|brake|bowden|pull|optical|fib(?:er|re))\b/, study: 'cable', why: 'a cable or wire; read as copper in a plastic jacket' },
]
/** What may follow the word that says what an assembly is, and leave it that: a size, a count, "pack", "nema 17". */
const STILL_IT = /^(?:\+|&|and|escs?|packs?|boards?|units?|modules?|systems?|housings?|kits?|sets?|assembl(?:y|ed)|assortment|nema[0-9]*|v?[0-9].*|[a-z]|mm|awg|mah|ah|wh|pins?|fpv|usb|mini|micro|plus|pro)?$/

/** A letter code a maker puts before its part names ("ALL - Nema23 Motor", "PRO/FAB - Limit Switches PCB Assembly"). */
const PREFIX = /^[A-Z0-9/ _.]{1,10}\s-\s+/
/** One piece of the part is of the material, not the part: "plastic head thumb screw", "nylon handle knife". */
const ONLY_A_PIECE = /\b(?:nylon|plastic|copper|brass|rubber|silicone|titanium|resin|polymer)[- ](?:head|handle|tip|tipped|cap|coated|plated|lined|grip)\b/i

/** The assembly a name says it is, read whole: "Nema23 Stepper Motor 5A" is a motor, "Motor mount" is not. */
function assemblyOf(name: string) {
  const head = phrases(name.replace(PREFIX, ''))[0] ?? ''
  // The word must be what the phrase ends by saying: "radar altimeter" is one device, a "motor arm connector" is no motor.
  return ASSEMBLIES.find((a) => [...head.matchAll(new RegExp(a.test, 'g'))].some((m) => head.slice(m.index + m[0].length).replace(/\b[0-9][0-9. ]*mm shafts?\b/g, ' ').trim().split(/ +/).every((w) => STILL_IT.test(w))) && !a.not?.test(plain(name))) ?? null
}
/** The published figure for the whole of an assembly of that name, when its name says what it is; null when it does not. */
export const wholeStudy = (name: string): { study: StudyKey; why: string } | null => { const a = assemblyOf(name); return a && { study: a.study, why: a.why } }
/** A motor, a battery, a board, a cable: many materials in one, so no one density weighs it. */
export const isAssembly = (name: string): boolean => assemblyOf(name) != null

/** The study's estimate for an item, when its stated material or its name says what it is. Null: a person picks one, or none. */
function studyFor(item: { name: string; material?: string | null }, none: Offered['none']): StudyOffer | null {
  // A plastic named, but not one the studies have: the average plastic, whose range takes in most.
  const byMaterial = none ? STUDY_OF_MATERIAL[none.material] ?? (/^[A-Z]{3,4} plastic$/.test(none.material) ? 'plastic' as const : undefined) : undefined
  const why = none && `${none.read ?? none.material}: USLCI has none, so a published study's figure${none.material === 'circuit board (FR-4)' ? ' for a board with its parts on' : ''}`
  if (none?.on === 'spec_sheet') return byMaterial ? { study: byMaterial, why: why!, on: none.on, text: none.text } : null
  const a = assemblyOf(item.name)
  if (a) return { study: a.study, why: a.why, on: 'name', text: item.name }
  return byMaterial && !ONLY_A_PIECE.test(item.name) ? { study: byMaterial, why: why!, on: 'name', text: none!.text } : null
}

export interface Offered {
  offers: Offer[]
  none: (NoDataset & { on: 'spec_sheet' | 'name'; text: string }) | null
  /** Where USLCI has nothing: a published study's estimate. */
  study: StudyOffer | null
}

/** Up to three datasets for an item, best first; or the plain answer for a material USLCI has no data for, and a study's estimate. */
export function offersFor(item: { name: string; material?: string | null }): Offered {
  const read = datasetsFor(item)
  return { ...read, study: read.offers.length ? null : studyFor(item, read.none) }
}
function datasetsFor(item: { name: string; material?: string | null }): Omit<Offered, 'study'> {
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
    // What it is for or with is another part: "screws for aluminium extrusion" are not aluminium.
    const m = matchMaterial(plain(item.name.replace(BESIDE, ' ').replace(CU_IN_A_CODE, ' ')))
    // A belt, seal or cable named with a material word is still mostly something else.
    if (m && !(isMatch(m) && many(item.name, (x) => isMatch(matchMaterial(x))))) first = { ...m, on: 'name', text: item.name }
  }
  if (first && isMatch(first)) {
    const f = first
    add({ pick: f.pick, why: f.why, standIn: f.standIn, basis: 'material', on: f.on, text: f.text })
    // A mix: its other named materials, each as a stand-in for the whole.
    if (f.standIn && f.on === 'spec_sheet') {
      for (const part of materialsIn(stated).slice(1)) {
        const m = matchMaterial(part)
        if (isMatch(m)) add({ pick: m.pick, why: `another part of the mix: ${m.why}, standing in for the whole`, standIn: true, basis: 'material', on: f.on, text: f.text })
      }
    }
    const forms = /grade is not stated/.test(f.why) ? PE_GRADES : OTHER_FORMS[f.pick] ?? []
    for (const [pick, why] of forms) add({ pick, why, standIn: f.standIn, basis: 'material', on: f.on, text: f.text })
    return { offers: out, none: null }
  }
  if (first) return { offers: [], none: { material: first.material, answer: first.answer, ...(first.read ? { read: first.read } : {}), on: first.on, text: first.text } }
  if (stated && PRINTED.test(stated)) for (const [pick, why] of PRINT) add({ pick, why, basis: 'kind', on: 'spec_sheet', text: item.material! })
  else if (!many(item.name, () => false)) {
    const k = PRINTED.test(item.name) ? PRINT : kindOffers(item.name)
    for (const [pick, why] of k ?? []) add({ pick, why, basis: 'kind', on: 'name', text: item.name })
  }
  return { offers: out, none: null }
}
