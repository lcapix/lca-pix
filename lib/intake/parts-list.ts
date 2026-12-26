/**
 * An ordinary parts list (T3, 2026-12-25): a table that says how many of each part, with or without a price and with or
 * without part numbers (a wiring list's Id, Description, Qty, Unit, Designators; a board's Comment, Designator, Quantity).
 * It is recognised from its columns' words and values alone, never from the file's name or who issued it, and only once
 * every other kind's own rule has said no. It is always proposed, never sure: the person confirms it.
 */
import type { Proposal } from './rules'
import type { ColumnProfile, Table } from './table'
import { toNumber } from './table'

type Roles = Record<string, Proposal<string>>
/** A heading in small letters, without its accents ("Quantité", "Descripción"). */
const low = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[\s_]+/g, ' ').trim()
const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0] ?? '')

/** The roles a line needs one of, to say which part it is. */
export const NAMING = ['part_number', 'name', 'description', 'manufacturer_part_number', 'supplier_part_number', 'reference_designators']

/** The row that is the product itself, on a list that gives each line's level: the first, when it alone is at the top. */
export function wholeProduct(t: Table): number | null {
  const level = levelColumn(t), ns = level ? t.rows.map((r) => toNumber(r.cells[level])) : []
  return ns.length > 2 && ns[0] !== null && ns.slice(1).every((n) => n !== null && n > ns[0]!) ? t.rows[0].row : null
}
/** What a list that shows parts inside other parts does to its count, in words; null when every line is at one level. */
export function levelsSaid(t: Table): string | null {
  const level = levelColumn(t), top = wholeProduct(t)
  if (!level || new Set(t.rows.filter((r) => r.row !== top).map((r) => r.cells[level]).filter(Boolean)).size < 2) return null
  return `"${level}" shows parts inside other parts. Every line is read as a part of the product itself, so a made part and its own parts are both counted.`
}
const levelColumn = (t: Table) => t.headers.find((h) => /^(bom )?(level|lvl|indent)$/.test(low(h)))
/** A mark on a board or a drawing, or several: "C1", "C1, C2", "R1-R4". */
const MARKS = /^[A-Z]{1,4}\d{1,4}([,; -]+[A-Z]{1,4}\d{1,4})*[,; ]*$/

/** The share of a column's cells that hold marks at all ("C1, C2", "J3, VIN"): a column headed "Designator" may hold names. */
export function marksShare(t: Table, h: string): number {
  const said = t.rows.map((r) => (r.cells[h] ?? '').trim()).filter(Boolean)
  return said.filter((v) => v.split(/[,;\s]+/).some((x) => /^[A-Z]{1,4}\$?\d{1,4}[A-Z]?(-\w+)?$/.test(x)) && !/[a-z]{4}/.test(v)).length / Math.max(said.length, 1)
}
/** What a cell says, or '' when it says nothing: it is blank, holds only marks ("-", "~"), or a word for "not filled in". */
export function told(v: unknown): string {
  // A drawing program prints "[NoValue]" where a part has no value, often over and over and with words to itself: no name.
  if (/^\[no ?(value|param(eter)?( found)?)\]/i.test(String(v ?? '').trim())) return ''
  const s = String(v ?? '').trim()
  // Who may buy it, or who sends it ("OEMs, CMs ONLY (NO BROKERS)", "Part to be free issued by customer"), says nothing of what it is.
  if (/^\W*(oems?|cms?)\b.*\bonly\b|^(the )?(parts?|components?|items?)\b.{0,20}\bfree[- ]issued?\b|^free[- ]issued?$/i.test(s)) return ''
  return /[\p{L}\p{N}]/u.test(s) && !/^(n[./]?\s?a|none|nil|null|nan|undefined|tbd|tba|tbc|unknown|unspecified|generic|various|any|not applicable|nicht zutreffend|no aplica)\.?$/i.test(s) ? s : ''
}
/**
 * A part number as one that says which part it is. A cell of words under such a heading ("1% tolerance, temperature -20 to
 * +70") is what to look for in a shop: several different parts have the same, and they are not one part.
 */
export function codeOf(v: unknown): string {
  const s = told(v)
  return (s.match(/(?<![\p{L}\p{N}])\p{L}?\p{Ll}{3,}(?![\p{L}\p{N}])/gu) ?? []).length >= 3 || (/%/.test(s) && /\p{Ll}{4,}\s\p{Ll}{2,}|\p{Ll}{4,},\s/u.test(s)) ? '' : s
}
/** What to call a line's part, from what its own row says: its description or name, else its part number, else its marks on
 *  the drawing, else its maker's or seller's number. '' when the row says nothing: then a person is asked, never a name made up. */
export const partName = (f: Record<string, unknown>): string => told(f.description) || told(f.name) || partMarks(f)
export const partMarks = (f: Record<string, unknown>): string =>
  told(f.part_number) || told(f.reference_designators) || told(f.manufacturer_part_number) || told(f.supplier_part_number)

/** The lines that share a name with another line and have no part number to tell them apart. */
export function sameName<T extends { fields: Record<string, unknown> }>(lines: T[]): T[] {
  const by = new Map<string, T[]>()
  for (const l of lines) if (!codeOf(l.fields.part_number) && partName(l.fields)) { const k = partName(l.fields).toLowerCase(); by.set(k, [...(by.get(k) ?? []), l]) }
  return [...by.values()].filter((ls) => ls.length > 1).flat()
}
/** A few marks in words: "C6, C8", or "C7, C9, C12 and 4 more". */
export function fewMarks(cell: unknown): string {
  const all = told(cell).split(/[,;\s]+/).filter(Boolean)
  return all.length > 4 ? `${all.slice(0, 3).join(', ')} and ${all.length - 3} more` : all.join(', ')
}

/**
 * Whether a line is called by its name before its description (T6-reader-batch.md). A heading that says it names the part
 * ("Part Name", "Item") does. A heading that may mean anything ("Name", "Label", "Value") does only when the description
 * tells less: it is blank, or the same words, on many rows whose names differ.
 */
export function nameLeads(t: Table, name: string | undefined, description: string | undefined): boolean {
  if (!name) return false
  if (!description) return true
  if (/\bname\b/.test(low(description))) return false
  // What a part is made of, or how it looks, is never what it is called.
  if (isOfThePart(description)) return true
  if (/^(parts?|components?|items?|materials?|ingredients?|products?|articles?|stock)( ?names?)?( (en|eng|english))?$/.test(low(name))) return true
  const rows = t.rows.filter((r) => told(r.cells[name])), said = rows.filter((r) => told(r.cells[description]))
  const kinds = (rs: typeof rows, h: string) => new Set(rs.map((r) => told(r.cells[h]).toLowerCase())).size
  if (/^(value|comment|val)$/.test(low(name))) return said.length >= 4 && kinds(said, description) < 0.7 * kinds(said, name)
  return said.length <= 0.9 * rows.length || kinds(said, description) < 0.8 * kinds(said, name)
}

/** Words beside a number that say it is a count of parts ("2 pcs", "4x"), as several languages write them. */
const PIECES = /^(x|pcs?|pces?|pieces?|ea|each|off|nos?|units?|stk|stuck|stück|uds?|un|und|unid|unidades?|unidad|pzas?|piezas?|pz|pezzi|pe[cç]as?|pi[eè]ces?|st)\.?$/i
/** Whether a unit is a word for pieces: then the amount is a count. */
export const saysPieces = (unit: string) => PIECES.test(unit.trim())
/** Words beside a number that say it is an amount of something else: a length, an area, a weight, a volume, or what it comes in. */
const AMOUNTS = /^(mm|cm|dm|m|metres?|meters?|mtrs?|in|inch(es)?|ft|feet|foot|yd|yards?|m2|m²|sq ?(m|ft|in)|ft2|ft²|mg|g|gr|grams?|kg|kgs|lbs?|oz|t|ml|cl|l|ltrs?|lit(er|re)s?|gal(lons?)?|qt|pt|fl ?oz|cc|cm3|cm³|m3|m³|rolls?|reels?|spools?|sheets?|sets?|pairs?|packs?|bags?|box(es)?|bottles?|tubes?|cans?|lengths?|strips?|bars?|rods?)\.?$/i

const LENGTH = '(mm|cm|dm|m|met(?:re|er)s?|in|inch(?:es)?|ft|feet|foot|yd|yards?)'
/** A length that says it is one: "325.4mm L", "2 m long", "L=40 mm". */
const LONG = new RegExp(`^(-?[\\d.,]+) ?${LENGTH}\\.? (?:l|lg|long|length|in length)\\.?$`, 'i'), L_FIRST = new RegExp(`^(?:l|length) ?[=:]? ?([\\d.,]+) ?${LENGTH}\\.?$`, 'i')

/**
 * An amount with something round it that is no part of it: a star for a note below ("1*"), a word for about ("~85", "ca. 3"),
 * or parts added up in the cell ("1+1"). What was taken away is said on the reading (readPartsList), never in silence.
 */
export function plainly(cell: string | undefined): { text: string; changed: boolean } {
  const s = (cell ?? '').trim()
  const bare = s.replace(/^(~|≈|±|ca\.?|circa|approx\.?|about) ?(?=[\d.])/i, '').replace(/(?<=\w) ?[*†‡]+$/, '')
  const text = /^\d+( ?\+ ?\d+)+$/.test(bare) ? String(bare.split('+').reduce((a, x) => a + Number(x), 0)) : bare
  return { text, changed: text !== s }
}
/**
 * An amount as a parts list writes it: a number alone ("2"), or with its unit in the same cell ("2 pcs", "x4", "1.5 m",
 * "325.4mm L"). The unit is '' for parts that are counted. Null when the cell is not an amount ("as needed", "2 or 3", "M3").
 */
export function amountIn(cell: string | undefined): { n: number; unit: string } | null {
  const s = plainly(cell).text, bare = toNumber(s), long = LONG.exec(s) ?? L_FIRST.exec(s)
  if (long && toNumber(long[1]) !== null) return { n: toNumber(long[1])!, unit: long[2] }
  if (bare !== null) return { n: bare, unit: '' }
  const times = /^[x×] ?([\d.,]+)$/i.exec(s)
  const m = times ? null : /^(-?[\d.,]+) ?([\p{L}×][\p{L}\d²³ ]*\.?)$/u.exec(s)
  const n = toNumber(times?.[1] ?? m?.[1])
  if (n === null) return null
  if (times || m![2] === '×' || PIECES.test(m![2])) return { n, unit: '' }
  return AMOUNTS.test(m![2]) ? { n, unit: m![2].replace(/\.$/, '') } : null
}

/** A column that only numbers its lines: 1, 2, 3 and on down the rows. Never a part number, and never a quantity. */
export function numbersItsLines(t: Table, header: string): boolean {
  const ns = t.rows.map((r) => r.cells[header]).filter((v) => v !== '').map(toNumber)
  return ns.length >= 3 && ns.every((n, i) => n !== null && n === ns[0]! + i) && ns[0]! <= 1
}

/** A header whose amounts are not US dollars, the only money the app counts in. */
export const otherMoney = (h: string) => /\b(eur|euros?|gbp|cad|aud|nzd|inr|cny|rmb|jpy|yen|chf|sek|nok|dkk|pln|czk)\b|[€£¥₹]/i.test(h)

/** "Parent BOM", "Assembly", "Sub-assembly name", "Assembly number": what a line goes into. */
const INTO = /^parent\b|^(sub[ -]?)?(assembly|assy)( (name|number|no\.?|num|ref|reference|id|code|desc|description|part|part (name|number|no\.?)))?$/
/** The words a column of quantities is headed with, in English and in the languages parts lists are most often kept in. */
const QTY = /\b(qty|quantity|quantities|qnty|quant|anzahl|menge|stuckzahl|cantidad|cant|cdad|quantidade|qtde?|quantite|qte|quantita|qta|aantal|antal|antall)\b/
const QUANTITY = new RegExp(`${QTY.source}|\\b(count|pcs|pieces|req'?d|needed|no\\.? off|number)\\b`)
/** A quantity that is what to order from a seller, not what one product takes. */
const TO_ORDER = /\b(order(ed|s)?|buy|purchased?|digi-?key|mouser|lcsc|farnell|newark|arrow|jlc(pcb)?|rs)\b/
/** Who makes or sells a part, how it is packed or filed: never what it is called. */
const WHO = /\b(manufacturers?|mfrs?|mfg|makers?|man|brands?|fabricante|hersteller|fabricant|suppliers?|vendors?|distributors?|sellers?|sources?|fuente|fonte|proveedor|fornecedor|lieferant|fournisseur|footprints?|packages?|case|librar(y|ies)|lib ?(part|ref)|files?|assembly|assy)\b/
/** What else a list says of a part: its sort, its state, what is still to settle. */
const ASIDE = /\b(categor(y|ies)|types?|status|lifecycle|life cycle|rohs|stock|availability|notes?|remarks?|gaps?|pending|pendencia|specs?|specifications?|especificacao|especificacion|search|termo|links?|urls?|web ?sites?|data ?sheets?|thumbnail|checked|dates?|make\/buy)\b/
export const notItsName = (h: string): boolean => { const l = low(h); return WHO.test(l) || (!/\bnames?\b|\bdesc/.test(l) && ASIDE.test(l)) }
/** Headings that name the part, the surest first; "Value" and "Comment", a board's own, last. */
const NAMES = [
  /^(parts?|components?|items?|products?|articles?)( ?names?)?( (en|eng|english))?$|^(part|component|item|stock|article) names?\b/,
  /^(materials?|ingredients?)( ?names?)?( (en|eng|english))?$|^material names?\b/,
  /^(names?|labels?|part ?\/ ?value|designation|title|naam|omschrijving|benaming)$|\bnames?$/,
  /^(bezeichnung|benennung|bauteil|teil|artikel|nombre|denominacion|designacion|nome|denominacao|designacao|nom|pieza|peca|piece|componente|composant|(item|part|name|nombre|nome) [a-z]{2})$/,
  /^(comment|value|val)$/,
]
/** A heading for what a part is made of, or how it looks. */
export const isOfThePart = (h: string): boolean => OF_THE_PART.test(low(h))
const OF_THE_PART = /^(raw )?(materials?|mat\.?|material types?|werkstoff|materiaal|materiau|colou?rs?|finish(es)?|surface|treatment|coating)$/
/** Where a list gives no marks, a column headed for them ("Reference", "Designator") may hold names in words: "Line switch". */
const REFERENCE = /^(ref(erence)?s?|designators?|reference designators?)\.?$/
const PRICE = /price|cost|\beach\b|\bpp\b|\brate\b/
const FOR_ONE = /price|unit|each|\bea\b|\bper\b|\bpp\b|\/|\brate\b/
/** A cost paid once for a batch or a tool, or for something beside the part: never the price of one. */
export const PAID_ONCE = /\bfixed\b|\bset-?up\b|\btool(ing|s)?\b|\bnre\b|\bone[- ]?time\b|\bmou?lds?\b|\bdie costs?\b|\bship(ping|ment)?\b|\bfreight\b|\bpostage\b|\blabou?r\b/
const LINE_TOTAL = /total|extended|\bext\b|\bline\b|\bsum\b/
/** Words a parts list's headers use, and few other tables do. */
const PARTS = /\b(parts?|components?|materials?|ingredients?|bom|assembly|assy|designators?|ref ?des|footprint|package|mpn|pn|manufacturer|mfr|items?|fasteners?)\b|\b(qty|quantity|pcs|pieces) ?(per|\/) ?(unit|assembly|assy|product|device|board|machine|kit|set|robot)\b/
/** Words for parts themselves, for a list whose headings use none of the above ("Number, Qty, Label"). */
const A_PART = /\b(screws?|bolts?|nuts?|washers?|bearings?|brackets?|resistors?|capacitors?|connectors?|diodes?|motors?|springs?|gaskets?|cables?|wires?|switch(es)?|plugs?|fuses?|transformers?|housings?|spacers?|standoffs?|rivets?|gears?|pulleys?|valves?|fittings?|hinges?|bushings?|o-?rings?)\b/i
/** Words that say a table records something else (when, for whom, what it used, what is on the shelf): then the person says which. */
const OTHER = /\b(dates?|months?|years?|period|due|invoices?|customers?|clients?|sold|accounts?|debit|credit|balance|meter|kwh|mwh|therms?|mmbtu|wages?|salary|employees?|hours?|minutes?|co2e?|emissions?|gwp|factors?|on hand|in stock|reorder|warehouse|inventory|revenue|sales)\b/

/** The columns the older rules left alone, given a parts list's role from their words and values. What they took stays. */
export function fillPartsList(t: Table, profiles: ColumnProfile[], given: Roles): Roles {
  const out: Roles = { ...given }
  for (const h of Object.keys(out)) if (['unit_price', 'extended_price'].includes(out[h].value) && otherMoney(h)) delete out[h]
  // A column naming the parent or the assembly says what the line goes into: its group, never the line's own name. How many
  // of the parent there are, or notes on assembling, are neither.
  const into = t.headers.filter((h) => INTO.test(low(h)) && !/\b(count|pcs|pieces)\b/.test(low(h)) && !QTY.test(low(h)) && profiles.some((p) => p.header === h && p.filled > 0) &&
    !t.rows.every((r) => /^(yes|no|y|n|x|true|false|)$/i.test(r.cells[h] ?? '')))
  const own = (h: string) => NAMING.includes(out[h]?.value ?? '')
  for (const h of into) if (own(h) && (/^parent\b/.test(low(h)) || Object.keys(out).some((o) => own(o) && !into.includes(o)))) delete out[h]
  // A column headed "Quantity" is never the part's name, though its cells hold words ("2 pcs", "1 m").
  const headed = (h: string) => QTY.test(low(h)) && !LINE_TOTAL.test(low(h)) && !numbersItsLines(t, h)
  for (const h of Object.keys(out)) if (own(h) && headed(h) && t.rows.some((r) => amountIn(r.cells[h]))) delete out[h]
  const named = into.filter((h) => !out[h])
  if (named.length && !Object.values(out).some((p) => p.value === 'group')) out[named.find((h) => /name|desc/.test(low(h))) ?? named[0]] = { value: 'group', reason: 'header names the part or assembly each line goes into', sure: false }
  // "Line cost" is what the whole line comes to, never the price of one, whatever its amounts look like.
  const line = Object.keys(out).find((h) => out[h].value === 'unit_price' && LINE_TOTAL.test(low(h)) && !/unit|each|\bper\b|\bpp\b/.test(low(h)))
  if (line) {
    delete out[line]
    if (!Object.values(out).some((p) => p.value === 'extended_price')) out[line] = { value: 'extended_price', reason: 'header says it is for the whole line', sure: false }
  }
  const has = (role: string) => Object.values(out).some((p) => p.value === role)
  const free = () => profiles.filter((p) => !out[p.header] && p.filled > 0)
  const numbers = (p: ColumnProfile) => p.numeric / p.filled >= 0.9
  const take = (p: ColumnProfile | undefined, value: string, reason: string) => { if (p) out[p.header] = { value, reason, sure: false } }

  if (!has('quantity')) {
    const fits = free().filter((p) => numbers(p) && p.money === 0 && p.filled >= t.rows.length / 2 && QUANTITY.test(low(p.header)) && !LINE_TOTAL.test(low(p.header)) && !numbersItsLines(t, p.header))
    take(fits.find((p) => QTY.test(low(p.header))) ?? fits[0], 'quantity', 'header names a quantity and its values are numbers')
    // With units in its cells, or words in some of them, it is still how many: marks are never counted in its place. A
    // cell that is no amount is named on the reading, and its line kept with no amount.
    if (!has('quantity')) take(free().filter((p) => headed(p.header) && t.rows.some((r) => amountIn(r.cells[p.header]))).sort((a, b) => b.filled - a.filled)[0], 'quantity', 'header names a quantity, and its values are amounts with their units')
  }
  // "Unit QTY" of 1 on every line beside a "QTY" that varies: the one is what a single piece is, the other is how many.
  const same = (h: string) => new Set(t.rows.map((r) => amountIn(r.cells[h])?.n).filter((n) => n !== undefined))
  const ones = Object.keys(out).find((h) => out[h].value === 'quantity' && t.rows.length >= 3 && same(h).size === 1 && same(h).has(1))
  const varies = ones ? free().find((p) => QTY.test(low(p.header)) && numbers(p) && p.filled >= 0.9 * t.rows.length && !TO_ORDER.test(low(p.header)) && !NO_AMOUNT.test(low(p.header)) && !LINE_TOTAL.test(low(p.header)) && same(p.header).size > 1) : undefined
  if (ones && varies) { delete out[ones]; take(varies, 'quantity', `header names a quantity, and "${ones}" is 1 on every line`) }
  // A shop's own "Quantity" beside a mark for every part, or one filled on a few rows only, is what to order: the marks are the count.
  const q = Object.keys(out).find((h) => out[h].value === 'quantity'), qp = profiles.find((p) => p.header === q), marks = () => Object.keys(out).find((h) => out[h].value === 'reference_designators')
  const every = (h: string | undefined) => !!h && t.rows.filter((r) => told(r.cells[h])).length >= 0.9 * t.rows.length
  if (q && qp && every(marks()) && qp.filled < 0.9 * t.rows.length && (TO_ORDER.test(low(q)) || qp.filled < 0.5 * t.rows.length)) delete out[q]
  if (!has('unit')) take(free().find((p) => p.numeric === 0 && /^(units?|uom|unidade|unidad|einheit|unite|unita|eenheid|enhet)( of measure)?$/.test(low(p.header))), 'unit', 'header names the unit each quantity is in')
  if (!has('extended_price')) take(free().find((p) => numbers(p) && LINE_TOTAL.test(low(p.header)) && /price|cost|total|amount/.test(low(p.header)) && !QUANTITY.test(low(p.header)) && !otherMoney(p.header)), 'extended_price', 'header says total and its values are amounts')
  if (!has('unit_price')) {
    const fits = free().filter((p) => numbers(p) && PRICE.test(low(p.header)) && !LINE_TOTAL.test(low(p.header)) && !PAID_ONCE.test(low(p.header)) && !otherMoney(p.header))
    take(fits.find((p) => FOR_ONE.test(low(p.header))) ?? fits[0], 'unit_price', 'header names a price or cost and its values are numbers')
  }
  // A board's marks under a plain word (Parts: "C1, C2"), told by their shape, so they are never taken for part numbers.
  // A board program's list (Qty, Value, Device, Package, Parts) keeps its marks under "Parts", whatever they are ("5VREG").
  const board = t.headers.some((h) => /^device$/.test(low(h))) && t.headers.some((h) => /^(value|package)$/.test(low(h)))
  if (!has('reference_designators')) take(profiles.find((p) => p.filled > 0 && (!out[p.header] || own(p.header)) && /^(parts?|((component|part|item) )?ref(s|erences?|erence\(s\))?|marks?|positions?|locations?)$/.test(low(p.header)) &&
    (t.rows.filter((r) => MARKS.test(r.cells[p.header])).length / p.filled >= 0.8 || marksShare(t, p.header) >= 0.6 || (board && /^parts$/.test(low(p.header))))), 'reference_designators', 'its values are marks on a board (R1, C3)')
  if (!NAMING.slice(0, 1).concat('manufacturer_part_number', 'supplier_part_number').some(has)) {
    // A maker's code has no spaces and has digits in it; one part can sit on two boards of a list, so some repeat.
    const coded = (p: ColumnProfile) => t.rows.filter((r) => /^\S*\d\S*$/.test(r.cells[p.header]) && r.cells[p.header].length >= 4).length / p.filled >= 0.7 && p.distinct / p.filled >= 0.5
    take(free().find((p) => /^(mpn|p\/?n|parts?|part ?(no|num|number|code|id|#)\.?|sku|components?|items?|item (code|id)|(component|part|item) (no|num|number|code|id|ref|reference|#)\.?|materials?|material (no|number|code)|model( no| number)?|article( no| number)?|cat(alog(ue)?)? ?(no|num|number|#)\.?|stock (no|number|code)|order code|product code|code)$/.test(low(p.header)) && coded(p) && !numbersItsLines(t, p.header)), 'part_number', 'its values look like part numbers')
  }
  if (!has('name')) {
    const words = (p: ColumnProfile) => p.numeric / p.filled < 0.5 && p.url === 0
    const spoken = (p: ColumnProfile) => t.rows.filter((r) => /\p{L}{3}/u.test(r.cells[p.header])).length / p.filled >= 0.6
    const named = (has('reference_designators') ? undefined : free().find((p) => REFERENCE.test(low(p.header)) && words(p) && spoken(p))) ?? NAMES.map((re) => free().find((p) => re.test(low(p.header)) && !notItsName(p.header) && words(p))).find(Boolean) ??
      (NAMING.some(has) ? undefined : free().filter((p) => words(p) && p.numeric === 0).length === 1 ? free().find((p) => words(p) && p.numeric === 0) : undefined)
    // Two columns of words, and the longer was taken for a description though its heading says it names the part ("Component"
    // beside "Material"): it is the name, and what the part is made of is said beside it, never what it is called.
    const longer = Object.keys(out).find((h) => out[h].value === 'description')
    if (longer && !isOfThePart(longer) && NAMES.slice(0, 4).some((re) => re.test(low(longer))) && (!named || isOfThePart(named.header))) {
      out[longer] = { value: 'name', reason: 'header names the part', sure: false }
      take(free().find((p) => isOfThePart(p.header) && words(p)), 'description', 'what each part is made of, or how it looks')
    } else take(named, 'name', 'its values name the part')
  }
  // Notes about a part are not what it is called, once another column names it.
  const notes = Object.keys(out).find((h) => out[h].value === 'description' && /^(foot ?)?(notes?|remarks?)$/.test(low(h)))
  if (notes && has('name')) delete out[notes]
  return out
}

/** Words that say a part is on the drawing and not put on: the whole of a cell, or how a cell begins. */
const OFF = '(nicht (bestuckt|bestucken|bestückt|bestücken|montiert)|no montar|nao montar|não montar|ne pas (monter|souder)|niet plaatsen|dnp|dnf|dni|no ?pop|do not (populate|fit|place|install|mount|stuff)|not (to be )?(fitted|mounted|populated|placed|installed)|un(mounted|populated|fitted|placed))'
export const isLeftOff = (s: string) => LEFT_OFF.test(s.trim())
const LEFT_OFF = new RegExp(`^\\W*${OFF}\\W*$`, 'i'), BEGINS_OFF = new RegExp(`^\\W*(${OFF}\\b|(na|nc|nf|nm|np)\\s?\\()`, 'i')
/** What a row says about its part not being fitted: 'off' (a cell of its own, or a tick under "DNP"), 'maybe' (it only begins so), or null. */
export function notFitted(t: Table, cells: Record<string, string>, naming: string[]): { how: 'off' | 'maybe'; said: string } | null {
  for (const h of t.headers) {
    const v = (cells[h] ?? '').trim()
    if (LEFT_OFF.test(v)) return { how: 'off', said: v }
    if (LEFT_OFF.test(low(h)) && v && !/^(no?|0|false|-|n\/a|fitted|fit|populate)$/i.test(v)) return { how: 'off', said: `${h}: ${v}` }
  }
  const says = naming.map((h) => (cells[h] ?? '').trim()).find((v) => BEGINS_OFF.test(v))
  return says ? { how: 'maybe', said: says } : null
}
/** How many places a cell of marks names: "C1, C2" is 2, "R1-R4" is 4; null when any of it is not a mark. */
export function placesIn(cell: string | undefined): number | null {
  const s = (cell ?? '').trim()
  let n = 0
  for (const x of s.split(/[,;\s]+/).filter(Boolean)) {
    const run = /^([A-Z]{1,4})(\d{1,4})-(?:\1)?(\d{1,4})$/i.exec(x)
    if (run && Number(run[3]) > Number(run[2])) n += Number(run[3]) - Number(run[2]) + 1
    else if (/^[A-Z]{1,4}\d{1,4}[A-Z]?$/i.test(x)) n++
    else return null
  }
  return n || null
}
/**
 * A list whose lines are numbered as an outline (1, 1.1, 1.2, 2, 2.1). A line that others are numbered under is made of them:
 * it heads them, and is no part of its own beside them. Gives, for a row, whether it is such a head, and the head it is under.
 */
export function outline(t: Table): { heads: Set<number>; headOf: (row: number) => number | null } | null {
  const h = t.headers.find((x) => {
    const v = t.rows.map((r) => r.cells[x]).filter(Boolean)
    return /^(#|no|nr|num|number|item|pos|position|id|index|line|(item|pos|line) (no|number))\.?$/.test(low(x)) && v.length >= 5 && v.length >= 0.9 * t.rows.length &&
      v.every((n) => /^\d+(\.\d+)*\.?$/.test(n)) && v.filter((n) => /^\d+\.\d/.test(n)).length >= 0.5 * v.length
  })
  if (!h) return null
  const all = t.rows.map((r) => ({ row: r.row, n: (r.cells[h] ?? '').replace(/\.$/, '') })).filter((x) => x.n)
  const heads = all.filter((x) => all.some((y) => y.n.startsWith(`${x.n}.`)))
  return heads.length ? {
    heads: new Set(heads.map((x) => x.row)),
    headOf: (row) => { const n = all.find((x) => x.row === row)?.n; return n ? heads.filter((x) => n.startsWith(`${x.n}.`)).sort((x, y) => y.n.length - x.n.length)[0]?.row ?? null : null },
  } : null
}
/** A shape drawn on a board: a hole, a mark for a machine, two pads to join with solder. Listed with parts, and nothing to buy. */
export const ON_THE_BOARD = /mounting ?hole|\bfiducial|solder ?(jumper|bridge)|\btooling hole|\bnet ?tie/i
/** A line that says it is one of two choices, or may be left out. */
export const A_CHOICE = /^(option|variant) [a-z0-9]\b|\balternatives?\b|(^|\n)\s*OR\s*(\n|$)/i, OPTIONAL = /\boptional\b/i
/** Two parts named in one place ("160k+560k in parallel"). */
export const TWO_IN_ONE = /\bin (parallel|series)\b/i
/** The number of the design's own document, on a list of its parts. */
export const A_DOCUMENT = /\b(doc(ument)?|drawing|schematic) (num(ber)?|no\.?)$/i

/** A cell in the amount's place that says there is none of the part here, or nothing at all: "", "-", "n/a". */
export const noneHere = (cell: string) => !/[\p{L}\p{N}]/u.test(cell) || /^(n[./]?\s?a|none|nil)\.?$/i.test(cell)
/** Columns of numbers that are no other product's amounts: what is in stock, a size, a price, the least that can be ordered. */
const NO_AMOUNT = /\b(stock|hand|moq|min|max|minimum|order(ed)?|lead|days|weeks|weight|length|width|height|depth|size|thickness|dia(meter)?|volts?|voltage|amps?|watts?|pack|level|lvl|rev|revision|year|tolerance|value|temp|page|line|row|item|pos|position|id|spares?)\b/
/**
 * The other columns that say how many, on a list that gives several products a column each (one headed "Small" and one
 * headed "Large"). A part that is blank for this product, with a number for another, is not in this one.
 */
export function otherAmounts(t: Table, taken: string[], q: string): string[] {
  return t.headers.filter((h) => {
    if (h === q || taken.includes(h) || PRICE.test(low(h)) || LINE_TOTAL.test(low(h)) || NO_AMOUNT.test(low(h)) || numbersItsLines(t, h)) return false
    const said = t.rows.map((r) => (r.cells[h] ?? '').trim()).filter((v) => /[\p{L}\p{N}]/u.test(v)), whole = said.filter((v) => { const a = amountIn(v); return !!a && a.n >= 0 && (a.unit !== '' || Number.isInteger(a.n)) })
    return said.length >= t.rows.length / 4 && whole.length / said.length >= 0.5
  })
}

/** Whether a table no other rule knew is a parts list: how many, of what, and no sign that it records something else. */
export function ordinaryPartsList(t: Table, profiles: ColumnProfile[], roles: Roles): string | null {
  const col = (role: string) => Object.keys(roles).find((h) => roles[h].value === role)
  const count = col('quantity') ?? col('reference_designators'), what = NAMING.map(col).find((h) => h && h !== count)
  const headers = t.headers.map(low)
  if (!count || !what || !t.rows.length) return null
  if (headers.some((h) => OTHER.test(h))) return null
  const names = t.rows.map((r) => told(r.cells[what])).filter(Boolean)
  if (!headers.some((h) => PARTS.test(h)) && !(col('quantity') && col('reference_designators')) && names.filter((n) => A_PART.test(n)).length < 0.2 * names.length) return null
  return col('quantity') ? `"${count}" says how many and "${what}" says which part` : `"${count}" gives a mark for each part and "${what}" says which part`
}

/**
 * What a person should know before confirming a parts list, from its own rows: whether its line totals are its prices
 * times its quantities, a price that may not be for one, no price at all, a second quantity, other money, parts inside parts.
 */
export function partsListChecks(t: Table, roles: Record<string, string>): string[] {
  const col = (role: string) => t.headers.find((h) => roles[h] === role)
  const q = col('quantity'), p = col('unit_price'), e = col('extended_price'), m = col('group_multiplier')
  const said: string[] = []
  const foreign = t.headers.filter((h) => otherMoney(h) && PRICE.test(low(h)))
  if (q && p && e) {
    let tied = 0, both = 0, sum = 0
    for (const r of t.rows) {
      const n = amountIn(r.cells[q])?.n ?? null, one = toNumber(r.cells[p]), all = toNumber(r.cells[e])
      if (n === null || one === null || all === null) continue
      both++; sum += all
      if (Math.abs(n * one - all) < 0.011 || Math.abs(n * one * ((m ? toNumber(r.cells[m]) : 1) ?? 1) - all) < 0.011) tied++
    }
    if (both) said.push(tied === both ? `On all ${both} lines "${e}" is "${q}" times "${p}" (${usd(sum)} in all).` : `"${e}" is "${q}" times "${p}" on ${tied} of ${both} lines only: check which column holds the price of one.`)
  } else if (p && !FOR_ONE.test(low(p))) said.push(`"${p}" does not say whether it is for one or for the whole line. It is read as the price of one.`)
  else if (!p && e) said.push(`No column gives the price of one, so it is worked out: "${e}" over the quantity.`)
  if (foreign.length) said.push(`${list(foreign.map((h) => `"${h}"`))} ${foreign.length > 1 ? 'are' : 'is'} not in US dollars, and money here is in US dollars.`)
  if (!p && !e) said.push('No price is read, so the product\'s cost will show as not known until you add prices.')
  const more = t.headers.filter((h) => h !== q && h !== m && /\b(qty|quantity)\b/.test(low(h)) && t.rows.some((r) => amountIn(r.cells[h])))
  if (q && more.length) said.push(`${list(more.map((h) => `"${h}"`))} also ${more.length > 1 ? 'look' : 'looks'} like a quantity: check that "${q}" is how many go into one.`)
  const top = wholeProduct(t), levels = levelsSaid(t)
  if (top) said.push(`Row ${top} is the whole product, so it is not counted as a part of itself.`)
  if (levels) said.push(levels)
  const left = t.headers.find((h) => /^(dnp|dnf|dni|do not (populate|fit|place)|not fitted)$/.test(low(h)) && t.rows.some((r) => r.cells[h]))
  if (left) said.push(`"${left}" marks parts that are not fitted. They are left out of the product, and named.`)
  const shop = q ? undefined : t.headers.find((h) => !roles[h] && QTY.test(low(h)) && t.rows.some((r) => amountIn(r.cells[h]))), d = col('reference_designators')
  if (shop && d) said.push(`"${shop}" is filled on ${t.rows.filter((r) => amountIn(r.cells[shop])).length} of ${t.rows.length} lines, so it is not read as how many go into one: one part is counted for each mark in "${d}".`)
  return said
}
