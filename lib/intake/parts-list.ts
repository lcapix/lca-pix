/**
 * An ordinary parts list (T3, 2026-12-25): a table that says how many of each part, with or without a price and with or
 * without part numbers (a wiring list's Id, Description, Qty, Unit, Designators; a board's Comment, Designator, Quantity).
 * It is recognised from its columns' words and values alone, never from the file's name or who issued it, and only once
 * every other kind's own rule has said no. It is always proposed, never sure: the person confirms it.
 */
import type { Proposal } from './rules'
import type { ColumnProfile, Row, Table } from './table'
import { OFF, saysIfFitted } from './left-off'
import { toNumber } from './table'
import Decimal from 'decimal.js'
import { matchMaterial } from '@/lib/factors/materials'

type Roles = Record<string, Proposal<string>>
/** A heading in small letters, without its accents ("Quantité", "Descripción"). */
const low = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[\s_]+/g, ' ').trim()
const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0] ?? '')

/** The roles a line needs one of, to say which part it is. */
export const NAMING = ['part_number', 'name', 'description', 'manufacturer_part_number', 'supplier_part_number', 'reference_designators']

/** The row that is the product itself, on a list that gives each line's level or outline number: the first, when it alone is at the top. */
export function wholeProduct(t: Table): number | null {
  const by = outlineColumn(t)
  if (by) {
    const inOutline = placed(t)
    // "M" alone on the first line, where others are "2.M" and "7.M": the module that all the others are in.
    if (lettered(t) && t.rows.length > 2 && lettered(t)!.has((t.rows[0].cells[by] ?? '').trim())) return t.rows[0].row
    const [first, ...rest] = t.rows.map((r) => inOutline(r.cells[by])).filter(Boolean)
    return inOutline(t.rows[0].cells[by]) && rest.length > 1 && rest.every((n) => (/^0+$/.test(first) ? !/^0+(\.|$)/.test(n) : n.startsWith(`${first}.`))) ? t.rows[0].row : null
  }
  const level = levelsOf(t), ns = level ? t.rows.map(level.of) : [], given = ns.filter((n) => n !== null)
  return ns.length > 2 && ns[0] !== null && given.length >= 0.9 * ns.length && given.slice(1).every((n) => n > ns[0]!) ? t.rows[0].row : null
}
/** What a list that shows parts inside other parts does to its count, in words; null when every line is at one level. */
export function levelsSaid(t: Table): string | null {
  const l = levels(t)
  if (!l) return null
  return 'problem' in l
    ? `"${l.by}" shows parts inside other parts, but ${l.problem}. So every line is read as a part of the product itself, and a made part and its own parts are both counted.`
    : `"${l.by}" shows parts inside other parts: ${l.heads.size === 1 ? 'one line is' : `${l.heads.size} lines are`} made of the lines under ${l.heads.size === 1 ? 'it, so it is' : 'them, so they are'} counted by those and not beside them.`
}
const levelColumn = (t: Table) => t.headers.find((h) => /^((bom|explosion|structure|indent(ed)?|hierarchy) )?(level|lvl|indent|stufe|ebene|niveau|nivel)( (no|nr|number))?\.?$/.test(low(h)))
/** The columns that only say what goes into what: the outline's number, or the level and the stair of columns under it. */
export function nestingColumns(t: Table): string[] {
  const outlined = outlineColumn(t), by = levelColumn(t)
  if (outlined || !by) return outlined ? [outlined] : []
  const at = t.headers.indexOf(by), end = t.headers.findIndex((h, i) => i > at && !/^Column \d+$/.test(h))
  return t.headers.slice(at, end < 0 ? undefined : end)
}
/** A line's level: "2", "2.0", and as SAP and others print it, ".2" or "..2". */
const levelOf = (cell: string | undefined): number | null => { const m = /^[.\s*>+-]*(?:l|lvl|level)?\s?(\d{1,2})(\.0+)?$/i.exec((cell ?? '').trim()); return m ? Number(m[1]) : null }
/** Marks with no number, one for each level down: "> > >", as Odoo's BoM Structure export prints it, or "***". */
const marksOf = (cell: string | undefined): number | null => { const s = (cell ?? '').replace(/\s+/g, ''); return /^([>.*+\u00bb])\1*$/.test(s) ? s.length : null }
/**
 * Each line's level. A heading that stands over several columns with no heading of their own is a stair: the 1s stand in
 * its first column, the 2s in the next. A line with two numbers on the stair is at the first of them.
 */
function levelsOf(t: Table): { by: string; of: (r: Table['rows'][number]) => number | null; two: number[] } | null {
  const by = levelColumn(t)
  if (!by) return null
  // Marks in place of numbers. The first line, with none, is what all the others go into.
  const filled = t.rows.filter((r) => (r.cells[by] ?? '').trim()), marks = filled.map((r) => marksOf(r.cells[by]))
  if (filled.length >= 3 && marks.filter((n) => n !== null).length >= 0.9 * filled.length && (new Set(marks).size > 1 || (!(t.rows[0].cells[by] ?? '').trim() && filled.length >= 0.6 * (t.rows.length - 1)))) return { by, two: [], of: (r) => marksOf(r.cells[by]) ?? (r === t.rows[0] && !(r.cells[by] ?? '').trim() ? 0 : null) }
  const steps = [by]
  for (let i = t.headers.indexOf(by) + 1; /^Column \d+$/.test(t.headers[i] ?? ''); i++) steps.push(t.headers[i])
  const on = t.rows.flatMap((r) => steps.map((h, i) => ({ row: r.row, i, n: levelOf(r.cells[h]) })).filter((x): x is { row: number; i: number; n: number } => x.n !== null))
  const from = on.length ? on[0].n - on[0].i : 0, stair = on.some((x) => x.i > 0) && on.filter((x) => x.n - x.i === from).length >= 0.9 * on.length
  if (!stair) return { by, of: (r) => levelOf(r.cells[by]), two: [] }
  return { by, of: (r) => steps.map((h) => levelOf(r.cells[h])).find((n) => n !== null) ?? null, two: [...new Set(on.filter((x, k) => on[k - 1]?.row === x.row).map((x) => x.row))] }
}
/** Whether a list says of each line that it is made or bought ("Make", "Buy"), and which it says are made. */
export function saysMade(t: Table): (r: Table['rows'][number]) => boolean {
  const made = /^(make|made|manufactured?|in[- ]?house|produced?)\b/i, bought = /^(buy|bought|purchased?|outsourced?|standard)\b/i
  const by = t.headers.find((h) => {
    const v = t.rows.map((r) => (r.cells[h] ?? '').trim()).filter(Boolean)
    return v.length >= 0.5 * t.rows.length && v.filter((x) => made.test(x) || bought.test(x)).length >= 0.9 * v.length && v.some((x) => made.test(x)) && v.some((x) => bought.test(x))
  })
  return (r) => !!by && made.test((r.cells[by] ?? '').trim())
}
/** Whether a list gives its lines levels, two or more of them: then every line is a part or an assembly of the one product. */
export function hasLevels(t: Table): boolean {
  const level = levelsOf(t)
  return !!level && new Set(t.rows.map(level.of).filter((n) => n !== null)).size > 1
}
/**
 * Odoo's BoM Structure export (OCA's mrp_bom_structure_xlsx): one line per component, an arrow for each level down, every
 * line's name under "Product Name", and every amount as the bill of what the line is in gives it, as its own code writes them.
 * A bill can be for several at once: how many is printed on the product's own row, and nowhere for an assembly.
 */
export const isBomStructure = (t: Table): boolean => { const hs = new Set(t.headers.map(low)); return ['bom name', 'level', 'product reference', 'product name', 'quantity'].every((h) => hs.has(h)) }
/** A name that says the thing is put together from others: "Fan assembly", "Main PCBA", "Screw kit", "Fan harness", "Mount with inserts". */
export const AN_ASSEMBLY = /(?<![\p{L}\p{N}])(sub-?)?(assembl(y|ies)|ass(y|ies|'y)|asm|pcba|harness(es)?|complete|packag(ed|ing)|(w\/|with) ?inserts?|kits?|sets?|modules?|baugruppen?|conjuntos?|ensembles?|montagem?)(?![\p{L}\p{N}])/iu
/** Which lines are made of other lines of the list, by row, and the one each line goes straight into. `loose`: lines with
 *  nothing one level up above them. `two`: lines that give two levels. */
export interface Nesting { by: string; heads: Set<number>; headOf: (row: number) => number | null; loose?: number[]; two?: number[]; names?: Map<number, string>; /** Lines with a word for a step of the work where the others have their number. */ steps?: Set<number>; /** Lines whose number carries the letter this list puts on what is put together ("23.M", "23.A"). */ marked?: Set<number> }
/**
 * A sheet that lists many made parts one under another (LulzBot's "Sub-Assemblies": 18 harnesses and kits), a blank row
 * between them. The first line of each gives the made part's number and how many, and its name out of the names' column; the
 * lines under it are what it is made of. Only where nearly every group on the sheet opens so, and nearly no other line does.
 */
export function blocks(t: Table, of: { names: string[]; part?: string; count?: string }): Nesting | null {
  const { part, count } = of
  if (!part || !count || !of.names.length || t.lists) return null
  const groups: Array<typeof t.rows> = []
  // A row of numbers alone (a total over the list) parts two groups as a blank one does.
  for (const r of t.rows.filter((x) => t.headers.some((h) => /\p{L}{2}/u.test(x.cells[h] ?? '')))) { const g = groups[groups.length - 1]; if (g && g[g.length - 1].row === r.row - 1) g.push(r); else groups.push([r]) }
  const nameOf = (r: (typeof t.rows)[number]) => t.headers.filter((h) => h !== part && h !== count).map((h) => told(r.cells[h])).filter((v) => /\p{L}{3}/u.test(v)).sort((a, b) => b.length - a.length)[0] ?? ''
  const opens = (r: (typeof t.rows)[number]) => of.names.every((h) => !told(r.cells[h])) && codeOf(r.cells[part]) !== '' && amountIn(r.cells[count]) !== null && nameOf(r) !== ''
  const several = groups.filter((g) => g.length > 1), made = several.filter((g) => opens(g[0])), under = made.flatMap((g) => g.slice(1))
  if (made.length < 2 || made.length < 0.8 * several.length || under.filter((r) => of.names.some((h) => told(r.cells[h]))).length < 0.9 * under.length || under.some(opens)) return null
  const above = new Map(made.flatMap((g) => g.slice(1).map((r) => [r.row, g[0].row] as const)))
  return { by: part, heads: new Set(made.map((g) => g[0].row)), headOf: (row) => above.get(row) ?? null, names: new Map(made.map((g) => [g[0].row, nameOf(g[0])])) }
}
/**
 * A list that gives each line's level: a line goes into the nearest one above it that is a level up. Only where the levels
 * can say so. A list whose levels skip on many lines, or are sorted so that nothing shows which line is inside which, or go against its
 * own column of parents, gives the reason instead, and nothing is put inside anything. A few lines that skip a level are
 * parts of the product itself, and named. Null when no line is inside another.
 */
export function levels(t: Table): Nesting | { by: string; problem: string } | null {
  const level = levelsOf(t), top = wholeProduct(t)
  if (!level || new Set(t.rows.filter((r) => r.row !== top).map((r) => level.of(r) ?? r.cells[level.by]).filter((x) => x !== '')).size < 2) return null
  const by = level.by, all = t.rows.map((r) => ({ r, n: level.of(r) })), ns = all.filter((x): x is { r: (typeof all)[number]['r']; n: number } => x.n !== null)
  if (ns.length < 0.9 * all.length) return { by, problem: `it gives no level on ${all.length - ns.length} of ${all.length} rows` }
  const above = new Map<number, number | null>(), open: typeof ns = [], loose: typeof ns = [], base = ns.reduce((a, x) => Math.min(a, x.n), Infinity)
  for (const x of ns) {
    while (open.length && open[open.length - 1].n >= x.n) open.pop()
    const up = open[open.length - 1]
    const skips = up ? up.n !== x.n - 1 : x.n > base
    if (skips) loose.push(x)
    above.set(x.r.row, !skips && up && up.r.row !== top ? up.r.row : null)
    open.push(x)
  }
  if (loose.length > 0.1 * ns.length) return { by, problem: `row ${loose[0].r.row} is at level ${loose[0].n} with no line at level ${loose[0].n - 1} above it${loose.length > 1 ? `, and ${loose.length - 1} more like it` : ''}` }
  const heads = new Set([...above.values()].filter((x): x is number => x !== null)), rowOf = new Map(t.rows.map((r) => [r.row, r]))
  if (!heads.size) return null
  // What the list says a line goes into, where it has a column for it, against the line its level puts it in.
  const parents = t.headers.filter((h) => INTO.test(low(h))), cell = (v: string | undefined) => (v ?? '').trim().toLowerCase()
  const known = new Set(t.rows.flatMap((r) => t.headers.filter((h) => !parents.includes(h) && h !== by).map((h) => cell(r.cells[h])).filter((v) => /\p{L}/u.test(v) || v.length > 3)))
  let agree = 0
  for (const { r } of ns) {
    const said = parents.map((h) => cell(r.cells[h])).filter((v) => known.has(v)), up = above.get(r.row) ?? top
    if (!said.length) continue
    const line = up === null ? undefined : rowOf.get(up)
    if (!line || !said.some((v) => t.headers.some((h) => !parents.includes(h) && cell(line.cells[h]) === v))) return { by, problem: `row ${r.row} says it goes into "${parents.map((h) => r.cells[h]).find((v) => known.has(cell(v)))}", and its level puts it elsewhere` }
    agree++
  }
  // Sorted by level (every 1, then every 2): nothing says which of the 1s a 2 is inside.
  const sorted = ns.every((x, i) => i === 0 || x.n >= ns[i - 1].n), deepest = ns.reduce((a, x) => Math.max(a, x.n), 0)
  // Unless the last of them, and no other, is called an assembly.
  const lastIsOne = (n: number) => { const at = ns.filter((y) => y.n === n), says = at.filter((y) => t.headers.some((h) => AN_ASSEMBLY.test(y.r.cells[h] ?? ''))); return at.length === 1 || (says.length === 1 && says[0] === at[at.length - 1]) }
  if (sorted && !agree && ns.some((x) => x.n < deepest && x.r.row !== top && !lastIsOne(x.n))) return { by, problem: 'the lines are sorted by it, so nothing says which part is inside which' }
  return { by, heads, headOf: (row) => above.get(row) ?? null, loose: loose.map((x) => x.r.row), two: level.two }
}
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
  // What a spreadsheet prints where a look-up found nothing ("#N/A") is no name, number or unit.
  if (/^#(n\/a|ref!|value!|name\?|div\/0!|null!|num!)$/i.test(s)) return ''
  // A code nobody finished ("A248_OP_------") is the pattern for one.
  if (/[-_]{4,}$/.test(s)) return ''
  // Who may buy it, or who sends it ("OEMs, CMs ONLY (NO BROKERS)", "Part to be free issued by customer"), says nothing of what it is.
  if (/^\W*(oems?|cms?)\b.*\bonly\b|^(the )?(parts?|components?|items?)\b.{0,20}\bfree[- ]issued?\b|^free[- ]issued?$/i.test(s)) return ''
  return /[\p{L}\p{N}]/u.test(s) && !/^(n[./]?\s?a|none|nil|null|nan|undefined|tbd|tba|tbc|unknown|unspecified|generic|various|any|not applicable|nicht zutreffend|no aplica|select|not[ _]required|\$? ?x{2,}\.x{2,})\.?$/i.test(s) ? s : ''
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

/** A heading that says part and no more: neither its number nor its name. */
export const A_PLAIN_PART = /^(parts?|components?|items?|articles?)$/
/**
 * Whether a column under a plain heading ("Part", "Component") says what kind of part each line is, or its value, and not which
 * one: most of what it says twice is said of lines whose own values or numbers differ ("C" of 100n and of 10u).
 */
export function onlyAKind(t: Table, header: string): boolean {
  if (!A_PLAIN_PART.test(low(header))) return false
  const tells = t.headers.filter((h) => h !== header && (/^(val(ue)?s?|rating)$/.test(low(h)) || (/part|mfr|manufacturer|mpn|order/.test(low(h)) && /#|\bno\b|num|code|mpn/.test(low(h)))) && !numbersItsLines(t, h))
  const by = new Map<string, typeof t.rows>()
  for (const r of t.rows) { const k = told(r.cells[header]).toLowerCase(); if (k) by.set(k, [...(by.get(k) ?? []), r]) }
  const twice = [...by.values()].filter((rs) => rs.length > 1)
  const apart = twice.filter((rs) => tells.some((h) => new Set(rs.map((r) => told(r.cells[h]).toLowerCase()).filter(Boolean)).size > 1))
  return apart.length > 0 && apart.length >= 0.5 * twice.length && apart.flat().length >= 0.15 * t.rows.length
}
/**
 * A "number" that several different parts have by its nature: a standard ("GB/T 70.1-2000", "DIN 912"), a value ("0.1uF", "4R7"),
 * one with no figure in it ("NEED", "R"), or plain words ("Pin header 1x5"). A bare number and a maker's code are none of these.
 */
export const namesASort = (code: string): boolean =>
  !/\d/.test(code) || /\p{Ll}{3,}\s+\p{Ll}{3,}/u.test(code) ||
  /^(gb(\/t)?|din|iso|ansi|asme|jis|uni|astm|gost|jb(\/t)?|qb(\/t)?)([\s/-]*(en|iso|din|[a-z]))*[\s-]*\d{1,6}(\.\d+)*([-:]\s?\d{2,4})?$/i.test(code) ||
  /^\d[\d.,]*\s?([pnuµμmkMGR]?(F|H|Ω|ohms?|Hz|V|W|A)|[pnuµμmkKMR]\d*)$/.test(code)
/** The column that gives the length each line is cut to, on a list whose number is the stock's ("Length (mm)"), and its unit. */
export function cutLength(t: Table): { h: string; unit: string } | null {
  const re = /^(?:cut |cutting )?(?:length|len|lange|laenge|longueur|largo|lengte)[\s([,]*(mm|cm|m|in|inch|inches|ft|feet)?[\])\s.]*$/, h = t.headers.find((x) => re.test(low(x)))
  return h ? { h, unit: re.exec(low(h))![1] ?? '' } : null
}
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
 * tells less: it is blank, or the same words, on many rows whose names differ; or when the names are words of their own that
 * tell nearly every row from the others.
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
  // Names in words that tell every row from the others ("microSD Card", "BNC cable") are the parts' names, whatever a remark beside them says.
  const words = rows.filter((r) => /\p{L}{3}/u.test(told(r.cells[name]))).length
  if (rows.length >= 4 && words >= 0.7 * rows.length && kinds(rows, name) >= 0.9 * rows.length) return true
  return said.length <= 0.9 * rows.length || kinds(said, description) < 0.8 * kinds(said, name)
}

/** Words beside a number that say it is a count of parts ("2 pcs", "4x"), as several languages write them. */
const PIECES = /^(x|pcs?|pces?|pieces?|ea|each|off|nos?|units?|stk|stuck|stück|uds?|un|und|unid|unidades?|unidad|pzas?|piezas?|pz|pezzi|pe[cç]as?|pi[eè]ces?|st)\.?$/i
/** Whether a unit is a word for pieces: then the amount is a count. */
export const saysPieces = (unit: string) => PIECES.test(unit.trim())
/** Whether a cell says what an amount is in: pieces, a length, a weight, hours. "Hand", "Motor and driver pair" and "unknown" do not. */
export const saysUnit = (v: string): boolean => PIECES.test(v.trim()) || AMOUNTS.test(v.trim()) || HOURS.test(v.trim())
/** An amount of time is work or hire, not a part. */
export const HOURS = /^(h|hrs?|hours?|man-?hours?|stunden|std|horas?|heures?|ore|uur|days?|dias?|tage?|jours?)\.?$/i
/** Words beside a number that say it is an amount of something else: a length, an area, a weight, a volume, or what it comes in. */
const AMOUNTS = /^(mm|cm|dm|m|metres?|meters?|metros?|mtrs?|in|inch(es)?|ft|feet|foot|yd|yards?|m2|m²|sq ?(m|ft|in)|ft2|ft²|mg|g|grs?|grams?|gramos?|kg|kgs|kilos?|lbs?|oz|t|ml|cl|l|ltrs?|lit(er|re)s?|gal(lons?)?|qt|pt|fl ?oz|cc|cm3|cm³|m3|m³|rolls?|reels?|spools?|sheets?|sets?|kits?|pairs?|packs?|bags?|box(es)?|bottles?|tubes?|cans?|lengths?|strips?|bars?|rods?)\.?$/i
/** A length, an area, a weight or a volume, and not what a thing comes in: 144 mm of tape is no number of packs, whatever its name says. */
export const isMeasure = (unit: string): boolean => AMOUNTS.test(unit.trim()) && !/^(rolls?|reels?|spools?|sheets?|sets?|kits?|pairs?|packs?|bags?|box(es)?|bottles?|tubes?|cans?|lengths?|strips?|bars?|rods?)\.?$/i.test(unit.trim())

const LENGTH = '(mm|cm|dm|m|met(?:re|er)s?|in|inch(?:es)?|ft|feet|foot|yd|yards?)'
/** A length that says it is one: "325.4mm L", "2 m long", "L=40 mm". */
const LONG = new RegExp(`^(-?[\\d.,]+) ?${LENGTH}\\.? (?:l|lg|long|length|in length)\\.?$`, 'i'), L_FIRST = new RegExp(`^(?:l|length) ?[=:]? ?([\\d.,]+) ?${LENGTH}\\.?$`, 'i')

/**
 * An amount with something round it that is no part of it: a star for a note below ("1*"), a word for about ("~85", "ca. 3"),
 * parts added up in the cell ("1+1"), or a note on the lines under it. What was taken away is said on the reading
 * (readPartsList), never in silence.
 */
export function plainly(cell: string | undefined): { text: string; changed: boolean } {
  const s = (cell ?? '').trim()
  const bare = overNote(s).replace(/^(~|≈|±|ca\.?|circa|approx\.?|about) ?(?=[\d.])/i, '').replace(/(?<=\w) ?[*†‡]+$/, '')
  const text = /^\d+( ?\+ ?\d+)+$/.test(bare) ? String(bare.split('+').reduce((a, x) => a + Number(x), 0)) : cutTo(bare) ?? bare
  return { text, changed: text !== s }
}
/**
 * The number on a cell's first line, where the lines under it are a note ("6*", then "or 4 x 5mm + 2 x 3mm"). A unit under it
 * goes with it. The cell is left as it is, and so not read, where another line is a number too or begins with a unit.
 */
function overNote(s: string): string {
  const [first, ...rest] = s.split(/\s*\n\s*/)
  if (!rest.length || !/^\d+([.,]\d+)? ?[*†‡]*$/.test(first)) return s
  if (saysUnit(rest.join(' '))) return `${first} ${rest.join(' ')}`
  return rest.some((x) => /^(or|to|and|[-/+&])? ?\d+([.,]\d+)? ?[*†‡]*$/i.test(x) || saysUnit(x.split(' ')[0])) ? s : first
}
/**
 * Pieces of one length ("2*800mm", "800mm*4=3200"), or lengths added up with their sum ("16+16+22=54cm"), as the length in
 * all. Null when the cell says no such thing, or its own sum is not what the pieces come to.
 */
function cutTo(s: string): string | null {
  const [say, sum] = s.split('=').map((x) => x.trim()), end = sum === undefined ? null : new RegExp(`^([\\d.,]+) ?${LENGTH}?$`, 'i').exec(sum)
  if (sum !== undefined && !end) return null
  const ok = (n: number, unit: string) => (end && Math.abs(toNumber(end[1])! - n) > 1e-6 ? null : `${Math.round(n * 1e6) / 1e6} ${unit}`)
  const a = new RegExp(`^(\\d{1,3}) ?[*x×] ?([\\d.,]+) ?${LENGTH}$`, 'i').exec(say), b = new RegExp(`^([\\d.,]+) ?${LENGTH} ?[*x×] ?(\\d{1,3})$`, 'i').exec(say)
  if (a && toNumber(a[2]) !== null) return ok(Number(a[1]) * toNumber(a[2])!, a[3])
  if (b && toNumber(b[1]) !== null) return ok(toNumber(b[1])! * Number(b[3]), b[2])
  return end?.[2] && /^\d+( ?\+ ?\d+)+$/.test(say) ? ok(say.split('+').reduce((t, x) => t + Number(x), 0), end[2]) : null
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

/**
 * A column that only numbers its lines: 1, 2, 3 and on down the rows, or 1, 1.1, 1.2. Never a part number, and never a quantity.
 * On a longer list they can go by tens (10, 20, 30, as SAP numbers them), one can stand twice (a line added later) or be left out,
 * and the rows can be sorted another way; under a heading that says how many, such numbers are amounts.
 */
export function numbersItsLines(t: Table, header: string): boolean {
  if (header === outlineColumn(t)) return true
  const ns = t.rows.map((r) => r.cells[header]).filter((v) => v !== '').map(toNumber)
  if (ns.length < 3 || ns.some((n) => n === null)) return false
  const all = ns as number[], steps = all.slice(1).map((n, i) => n - all[i])
  if (all[0] <= 1 && steps.every((x) => x === 1)) return true
  if (all.length < 8 || QTY.test(low(header)) || !all.every(Number.isInteger)) return false
  const by = [5, 10, 100].includes(all[0]) ? all[0] : 1
  return (all[0] <= by && steps.every((x) => x >= 0) && steps.filter((x) => x === by).length >= 0.8 * steps.length) ||
    (new Set(all).size === all.length && Math.min(...all) === 1 && Math.max(...all) === all.length)
}

/** A header whose amounts are not US dollars, the only money the app counts in. */
export const otherMoney = (h: string) => /\b(eur|euros?|gbp|cad|aud|nzd|inr|cny|rmb|jpy|yen|chf|sek|nok|dkk|pln|czk)\b|[€£¥₹]/i.test(h)

/** "Parent BOM", "Assembly", "Sub-assembly name", "Assembly number": what a line goes into. */
const INTO = /^parent\b|^(sub[ -]?)?(assembly|assy)( (name|number|no\.?|num|ref|reference|id|code|desc|description|part|part (name|number|no\.?)))?$/
/** The words a column of quantities is headed with, in English and in the languages parts lists are most often kept in. */
export const QTY = /\b(qty|quantity|quantities|qnty|quant|anzahl|menge|stuckzahl|cantidad|cant|cdad|quantidade|qtde?|quantite|qte|quantita|qta|aantal|antal|antall)\b|^(数量|個数|用量)/
/** "Units" over the amounts themselves ("4", "300 g"): how many, where no other column says so. */
const UNITS_HEAD = /^(units|unidades|uds|no\.? of units|number of units|unita|einheiten)$/
const QUANTITY = new RegExp(`${QTY.source}|\\b(count|pcs|pieces|req'?d|needed|no\\.? off|number)\\b`)
/** A quantity that is what to order from a seller, not what one product takes. */
const TO_ORDER = /\b(order(ed|s)?|buy|purchased?|digi-?key|mouser|lcsc|farnell|newark|arrow|jlc(pcb)?|rs)\b/
/** Who makes or sells a part, how it is packed or filed: never what it is called. */
const WHO = /\b(manufacturers?|mfrs?|mfg|makers?|man|brands?|fabricante|hersteller|fabricant|suppliers?|vendors?|distributors?|sellers?|sources?|fuente|fonte|proveedor|fornecedor|lieferant|fournisseur|footprints?|packages?|case|librar(y|ies)|lib ?(part|ref)|files?|assembly|assy)\b|^(供应商|厂家|品牌|厂商|封装)/
/** What else a list says of a part: its sort, its state, what is still to settle. */
const ASIDE = /\b(categor(y|ies)|types?|methods?|process(es)?|status|lifecycle|life cycle|rohs|stock|availability|notes?|remarks?|gaps?|pending|pendencia|specs?|specifications?|especificacao|especificacion|search|termo|links?|urls?|web ?sites?|data ?sheets?|thumbnail|checked|dates?|make\/buy|observacoes|observaciones|bemerkung(en)?|remarques?)\b|^(备注|注释|说明|购买链接)|链接/
export const notItsName = (h: string): boolean => { const l = low(h); return WHO.test(l) || (!/\bnames?\b|\bdesc/.test(l) && ASIDE.test(l)) }
/** Headings that name the part, the surest first; "Value" and "Comment", a board's own, last. */
const NAMES = [
  /^(parts?|components?|items?|products?|articles?)( ?names?)?( (en|eng|english))?$|^(part|component|item|stock|article) names?\b/,
  /^(materials?|ingredients?)( ?names?)?( (en|eng|english))?$|^material names?\b/,
  /^(names?|labels?|part ?\/ ?value|designation|title|naam|omschrijving|benaming)$|\bnames?$/,
  /^(bezeichnung|benennung|bauteil|teil|artikel|nombre|denominacion|designacion|nome|denominacao|designacao|nom|pieza|peca|piece|componente|composant|(item|part|name|nombre|nome) [a-z]{2})$|^(型号|名称|品名|物料名称|元件名称|零件名称)/,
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
/** A costed list, with a column for each part of a cost (labour, overhead, scrap): none is the price of one unless it says so. */
export const manyCosts = (t: Table): boolean => t.headers.filter((h) => /\bcosts?\b/.test(low(h))).length >= 4
/** A total of something other than money: "Mass Total (kg)", "Total hours". */
/** "Mass each (g)", "grams_each": an amount of one part that is no money; "Price per kg" and "Cost each" are money. */
export const isNoMoney = (h: string): boolean => NO_MONEY.test(h) && !/price|cost/.test(h)
export const NO_MONEY = /\b(mass|weight|wt|kgs?|lbs?|grams?|hours?|hrs?|minutes?|co2e?|carbon)\b|\(g\)/
/** A column that says what each part is made of ("Material", "Stock Material"); a colour or a finish only says how it looks. */
const MADE_OF = /^(stock |raw |base |part )?(materials?|mat\.?)( (type|grade|spec|specification))?$|^(werkstoff|materiaal|materiau|made of)$/
/** What one part weighs, by its heading ("Mass each (g)", "Weight"); a weight of the line, of one product or of a parcel is another. */
const WEIGHS = /\b(mass|weight|wt|gewicht|poids|grams each|kgs? each|lbs? each)\b/, NOT_OF_ONE = /\b(total|ext|extended|sum|line|all|gross|ship(ping|ment)?|pack(ed|age|aging)?|basis|source|limit|max)\b|\bper (?!(unit|piece|part|each|pc|one|item)\b)/
/** The units a weight is given in, by the role that says so, each with the kilograms in one. */
export const WEIGHT_ROLES: Record<string, { said: RegExp; kg: string }> = {
  weight_kg: { said: /(?:^|[^\p{L}])(?:kgs?|kilos?|kilograms?)(?:$|[^\p{L}])/iu, kg: '1' }, weight_g: { said: /(?:^|[^\p{L}])(?:g|gr|grams?)(?:$|[^\p{L}])/iu, kg: '0.001' },
  weight_lb: { said: /(?:^|[^\p{L}])(?:lbs?|pounds?)(?:$|[^\p{L}])/iu, kg: '0.45359237' }, weight_oz: { said: /(?:^|[^\p{L}])(?:oz|ounces?)(?:$|[^\p{L}])/iu, kg: '0.028349523125' },
}
const weightRole = (s: string): string | undefined => Object.keys(WEIGHT_ROLES).find((k) => WEIGHT_ROLES[k].said.test(s))
/** What a cell of a weight column says one part weighs, in kg, in the cell's own unit where it gives one. A 0 or "#N/A" says nothing. */
export function weighsKg(cell: string | undefined, role: string): string | null {
  const v = (cell ?? '').trim(), m = /^([\d.,]+)\s*(\p{L}+)?\.?$/u.exec(v), unit = m?.[2] ? weightRole(m[2]) : role, n = m ? toNumber(m[1]) : null
  return n !== null && n > 0 && unit ? new Decimal(n).times(WEIGHT_ROLES[unit].kg).toDecimalPlaces(9).toFixed() : null
}
/** A heading that gives a weight of one part and no unit, in it or in its cells: nothing is read from it until a person says which. */
const weightWithNoUnit = (t: Table, roles: Record<string, string>) => t.headers.find((h) => !roles[h] && WEIGHS.test(low(h)) && !NOT_OF_ONE.test(low(h)) && !weightRole(h) && t.rows.some((r) => (toNumber(r.cells[h] ?? '') ?? 0) > 0))
const LINE_TOTAL = /total|extended|\bext\b|\bline\b|\bsum\b|[*x×] ?(number|qty|quantity|amount|no|n)\b/
/** A price times how many, by its heading: "Price/Unit * number". */
const TIMES = /[*×] ?(number|qty|quantity|amount|no|n)\b|\bx (qty|quantity)\b/
/** Words a parts list's headers use, and few other tables do. */
const PARTS = /\b(parts?|components?|materials?|ingredients?|bom|assembly|assy|designators?|ref ?des|footprint|package|mpn|pn|manufacturer|mfr|items?|fasteners?)\b|\b(qty|quantity|pcs|pieces) ?(per|\/) ?(unit|assembly|assy|product|device|board|machine|kit|set|robot)\b|\b(piezas?|pecas?|componentes?|bauteile?|stuckliste|composants?|pieces? detachees)\b|^(型号|物料|元件|零件)/
/** Words for parts themselves, for a list whose headings use none of the above ("Number, Qty, Label"). */
const A_PART = /\b(screws?|bolts?|nuts?|washers?|bearings?|brackets?|resistors?|capacitors?|connectors?|diodes?|motors?|springs?|gaskets?|cables?|wires?|switch(es)?|plugs?|fuses?|transformers?|housings?|spacers?|standoffs?|rivets?|gears?|pulleys?|valves?|fittings?|hinges?|bushings?|o-?rings?)\b/i
/** What a parts list calls itself: "Bill of materials", "Detector purchasing list", "Lista de materiales". */
const ITS_NAME = /\bbill of materials?\b|\bbom\b|\b(parts?|materials?|components?|purchas(e|ing)|shopping|hardware) lists?\b|\blistas? de (materiales|materiais|piezas|pecas|partes|componentes|compras?)\b|\bstuckliste\b|\bnomenclature\b|\bliste (des|de) (pieces|materiel|composants)\b|物料清单|材料清单|元件清单|采购清单/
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
  const headed = (h: string) => (QTY.test(low(h)) || (UNITS_HEAD.test(low(h)) && !t.headers.some((x) => x !== h && QTY.test(low(x))))) && !LINE_TOTAL.test(low(h)) && !numbersItsLines(t, h)
  for (const h of Object.keys(out)) if (own(h) && headed(h) && t.rows.some((r) => amountIn(r.cells[h]))) delete out[h]
  // A column headed "Unit" whose cells name what the part goes into ("Hand", "Socket") is no unit of anything.
  const unitHead = Object.keys(out).find((h) => out[h].value === 'unit'), unitSaid = unitHead ? t.rows.map((r) => (r.cells[unitHead] ?? '').trim()).filter(Boolean) : []
  if (unitHead && unitSaid.length && unitSaid.filter(saysUnit).length < unitSaid.length / 3 && unitSaid.filter((v) => /\p{L}{4}/u.test(v)).length >= unitSaid.length / 2) delete out[unitHead]
  const named = into.filter((h) => !out[h] && !t.rows.every((r) => saysIfFitted(r.cells[h] ?? '')))
  if (named.length && !Object.values(out).some((p) => p.value === 'group')) out[named.find((h) => /name|desc/.test(low(h))) ?? named[0]] = { value: 'group', reason: 'header names the part or assembly each line goes into', sure: false }
  // "Line cost" is what the whole line comes to, never the price of one, whatever its amounts look like.
  const line = Object.keys(out).find((h) => out[h].value === 'unit_price' && LINE_TOTAL.test(low(h)) && (TIMES.test(low(h)) || !/unit|each|\bper\b|\bpp\b/.test(low(h))))
  if (line) {
    delete out[line]
    if (!Object.values(out).some((p) => p.value === 'extended_price')) out[line] = { value: 'extended_price', reason: 'header says it is for the whole line', sure: false }
  }
  const has = (role: string) => Object.values(out).some((p) => p.value === role)
  // The outline numbers of a list say where a line goes, never what it is or how many.
  const free = () => profiles.filter((p) => !out[p.header] && p.filled > 0 && p.header !== outlineColumn(t))
  const numbers = (p: ColumnProfile) => p.numeric / p.filled >= 0.9
  const take = (p: ColumnProfile | undefined, value: string, reason: string) => { if (p) out[p.header] = { value, reason, sure: false } }

  if (!has('quantity')) {
    // Nearly every cell an amount, a few with a sign before them ("~1m", "<1ml"), a few of them words.
    const amounts = (p: ColumnProfile) => numbers(p) || (p.numeric / p.filled >= 0.75 && t.rows.filter((r) => /^[x~<≈]? ?\d/i.test(r.cells[p.header] ?? '')).length / p.filled >= 0.9)
    const fits = free().filter((p) => amounts(p) && p.money === 0 && p.filled >= t.rows.length / 2 && (QUANTITY.test(low(p.header)) || headed(p.header)) && !LINE_TOTAL.test(low(p.header)) && !numbersItsLines(t, p.header))
    // "Number" can be the line's own; a heading that says how many ("Pcs", "Count") goes before it.
    take(fits.find((p) => QTY.test(low(p.header))) ?? fits.find((p) => !/\bnumber\b/.test(low(p.header))) ?? fits[0], 'quantity', 'header names a quantity and its values are numbers')
    // With units in its cells, or words in some of them, it is still how many: marks are never counted in its place. A
    // cell that is no amount is named on the reading, and its line kept with no amount.
    if (!has('quantity')) take(free().filter((p) => headed(p.header) && t.rows.some((r) => amountIn(r.cells[p.header]))).sort((a, b) => b.filled - a.filled)[0], 'quantity', 'header names a quantity, and its values are amounts with their units')
  }
  // "Unit QTY" of 1 on every line beside a "QTY" that varies: the one is what a single piece is, the other is how many.
  const same = (h: string) => new Set(t.rows.map((r) => amountIn(r.cells[h])?.n).filter((n) => n !== undefined))
  const ones = Object.keys(out).find((h) => out[h].value === 'quantity' && t.rows.length >= 3 && same(h).size === 1 && same(h).has(1))
  const varies = ones ? free().find((p) => QTY.test(low(p.header)) && numbers(p) && p.filled >= 0.9 * t.rows.length && !TO_ORDER.test(low(p.header)) && !NO_AMOUNT.test(low(p.header)) && !LINE_TOTAL.test(low(p.header)) && same(p.header).size > 1) : undefined
  if (ones && varies) { delete out[ones]; take(varies, 'quantity', `header names a quantity, and "${ones}" is 1 on every line`) }
  // "QTY 100" beside "Quantity", each amount a hundred times the other's: what a hundred of the product take, not one.
  const batch = Object.keys(out).find((h) => out[h].value === 'quantity'), sized = batch ? (low(batch).match(/\d+/g) ?? []).map(Number).filter((n) => n > 1) : []
  const forOne = sized.length ? free().find((p) => headed(p.header) && !LINE_TOTAL.test(low(p.header)) && sized.some((n) => { const both = t.rows.flatMap((r) => { const a = amountIn(r.cells[p.header]), b = amountIn(r.cells[batch!]); return a && b ? [[a.n, b.n]] : [] }); return both.length >= 3 && both.length >= 0.9 * t.rows.length && both.every(([a, b]) => Math.abs(a * n - b) < 1e-6 * Math.max(1, b)) })) : undefined
  if (batch && forOne) { delete out[batch]; take(forOne, 'quantity', `header names a quantity, and "${batch}" is the same for more than one of the product`) }
  // A shop's own "Quantity" beside a mark for every part, or one filled on a few rows only, is what to order: the marks are the count.
  const q = Object.keys(out).find((h) => out[h].value === 'quantity'), qp = profiles.find((p) => p.header === q), marks = () => Object.keys(out).find((h) => out[h].value === 'reference_designators')
  const every = (h: string | undefined) => !!h && t.rows.filter((r) => told(r.cells[h])).length >= 0.9 * t.rows.length
  if (q && qp && every(marks()) && qp.filled < 0.9 * t.rows.length && (TO_ORDER.test(low(q)) || qp.filled < 0.5 * t.rows.length)) delete out[q]
  if (!has('unit')) take(free().find((p) => p.numeric === 0 && /^(units?|uom|unidade|unidad|einheit|unite|unita|eenheid|enhet)( of measure| type)?$|^(measure|单位)$/.test(low(p.header)) && t.rows.filter((r) => saysUnit(r.cells[p.header] ?? '')).length >= p.filled / 3), 'unit', 'header names the unit each quantity is in')
  if (!has('extended_price')) take(free().find((p) => numbers(p) && LINE_TOTAL.test(low(p.header)) && /price|cost|total|amount/.test(low(p.header)) && !QUANTITY.test(low(p.header)) && !NO_MONEY.test(low(p.header)) && !otherMoney(p.header)), 'extended_price', 'header says total and its values are amounts')
  if (!has('unit_price')) {
    const fits = free().filter((p) => numbers(p) && PRICE.test(low(p.header)) && !isNoMoney(low(p.header)) && !LINE_TOTAL.test(low(p.header)) && !PAID_ONCE.test(low(p.header)) && !otherMoney(p.header))
    take(fits.find((p) => FOR_ONE.test(low(p.header))) ?? (has('extended_price') && manyCosts(t) ? undefined : fits[0]), 'unit_price', 'header names a price or cost and its values are numbers')
  }
  // A board's marks under a plain word (Parts: "C1, C2"), told by their shape, so they are never taken for part numbers.
  // A board program's list (Qty, Value, Device, Package, Parts) keeps its marks under "Parts", whatever they are ("5VREG").
  const board = t.headers.some((h) => /^device$/.test(low(h))) && t.headers.some((h) => /^(value|package)$/.test(low(h)))
  if (!has('reference_designators')) take(profiles.find((p) => p.filled > 0 && (!out[p.header] || own(p.header)) && /^(parts?|((component|part|item) )?ref(s|erences?|erence\(s\))?|marks?|positions?|locations?)$/.test(low(p.header)) &&
    (t.rows.filter((r) => MARKS.test(r.cells[p.header])).length / p.filled >= 0.8 || marksShare(t, p.header) >= 0.6 || (board && /^parts$/.test(low(p.header))))), 'reference_designators', 'its values are marks on a board (R1, C3)')
  // Two headings set over each other's columns: under "Part Number" stand places, as many as the amount says, and under
  // "Reference" stand codes. What the cells hold goes before what the heading says, and the person confirms it.
  const numbered = Object.keys(out).find((h) => out[h].value === 'part_number'), counted = Object.keys(out).find((h) => out[h].value === 'quantity')
  if (numbered && counted && !has('reference_designators') && marksShare(t, numbered) >= 0.9) {
    const inPlaces = (r: Row) => r.cells[numbered].split(/[\s,;]+/).filter(Boolean)
    const said = t.rows.filter((r) => told(r.cells[numbered]) && amountIn(r.cells[counted])), many = said.filter((r) => inPlaces(r).length > 1), ties = (rs: typeof said) => rs.filter((r) => inPlaces(r).length === amountIn(r.cells[counted])!.n).length
    if (many.length >= 3 && ties(many) >= 0.8 * many.length && ties(said) >= 0.8 * said.length) {
      const swapped = profiles.find((p) => p.header !== numbered && REFERENCE.test(low(p.header)) && p.filled >= 0.8 * said.length && t.rows.filter((r) => /^\S*\d\S*$/.test(r.cells[p.header]) && r.cells[p.header].length >= 4).length >= 0.8 * p.filled)
      out[numbered] = { value: 'reference_designators', reason: `its values are marks on a board (R1, C3), as many as the amount says, though the heading is "${numbered}"`, sure: false }
      if (swapped) out[swapped.header] = { value: 'part_number', reason: `its values are codes, and the marks stand under "${numbered}": the two headings look swapped`, sure: false }
    }
  }
  if (!NAMING.slice(0, 1).concat('manufacturer_part_number', 'supplier_part_number').some(has)) {
    // A maker's code has no spaces and has digits in it; one part can sit on two boards of a list, so some repeat.
    // A shorter one ("A-1") is a code too where a description beside it says in words what the part is.
    const beside = profiles.some((p) => out[p.header]?.value === 'description' && /\bdesc/.test(low(p.header)) && t.rows.filter((r) => /\p{L}{3}/u.test(told(r.cells[p.header]))).length >= 0.8 * t.rows.length)
    const coded = (p: ColumnProfile) => !onlyAKind(t, p.header) && p.distinct / p.filled >= 0.5 && t.rows.filter((r) => /^\S*\d\S*$/.test(r.cells[p.header]) && (r.cells[p.header].length >= 4 || (beside && /^\p{L}{1,2}[-_.]?\d+$/u.test(r.cells[p.header])))).length / p.filled >= 0.7
    take(free().find((p) => /^(mpn|p\/?n|parts?|part ?(no|num|number|code|id|#)\.?|sku|components?|items?|item (code|id)|(component|part|item) (no|num|number|code|id|ref|reference|#)\.?|materials?|material (no|number|code)|model( no| number)?|article( no| number)?|cat(alog(ue)?)? ?(no|num|number|#)\.?|stock (no|number|code)|order code|product code|code)$/.test(low(p.header)) && coded(p) && !numbersItsLines(t, p.header)), 'part_number', 'its values look like part numbers')
  }
  // A database's own number for each line, in a heading that says more ("Database PN ID, please read").
  if (!NAMING.slice(0, 1).concat('manufacturer_part_number', 'supplier_part_number').some(has) && outlineColumn(t)) take(free().find((p) => /\bp\/?n\b/.test(low(p.header)) && p.filled >= 0.9 * t.rows.length && p.distinct >= 0.8 * p.filled && t.rows.filter((r) => /^\S*\d\S*$/.test(r.cells[p.header])).length >= 0.9 * p.filled), 'part_number', "the list's own number for each line")
  // The column of names is often the one with no heading: words on nearly every row that gives an amount, left of the
  // amounts, where no other heading names the part. A longer text taken for a description by its length alone gives way.
  const countCol = Object.keys(out).find((h) => out[h].value === 'quantity')
  if (countCol && !has('name') && !free().some((p) => NAMES.slice(0, 4).some((re) => re.test(low(p.header))) && !notItsName(p.header) && p.numeric / p.filled < 0.5)) {
    const rows = t.rows.filter((r) => amountIn(r.cells[countCol])), desc = Object.keys(out).find((h) => out[h].value === 'description')
    const bare = t.headers.slice(0, t.headers.indexOf(countCol)).find((h) => /^Column \d+$/.test(h) && (!out[h] || h === desc) && rows.length >= 3 && rows.filter((r) => /\p{L}{2}/u.test(r.cells[h] ?? '')).length >= 0.8 * rows.length)
    if (bare && (!desc || !/desc/.test(low(desc)))) { if (desc) delete out[desc]; out[bare] = { value: 'name', reason: 'the column with no heading, which names nearly every line', sure: false } }
  }
  if (!has('name')) {
    const words = (p: ColumnProfile) => p.numeric / p.filled < 0.5 && p.url === 0
    // Remarks in whole sentences under "Comment" ("Needs to be selected for the room") say something about a part, not which it is.
    const prose = (p: ColumnProfile) => t.rows.filter((r) => (r.cells[p.header] ?? '').split(/\s+/).filter((w) => /\p{L}{2}/u.test(w)).length >= 4 && told(r.cells[p.header])).length / p.filled >= 0.3
    const spoken = (p: ColumnProfile) => t.rows.filter((r) => /\p{L}{3}/u.test(r.cells[p.header])).length / p.filled >= 0.6
    let named = (has('reference_designators') ? undefined : free().find((p) => REFERENCE.test(low(p.header)) && words(p) && spoken(p))) ?? NAMES.map((re, i) => free().find((p) => re.test(low(p.header)) && !notItsName(p.header) && !onlyAKind(t, p.header) && words(p) && !(i === NAMES.length - 1 && /^comment$/.test(low(p.header)) && prose(p)))).find(Boolean) ??
      (NAMING.some(has) ? undefined : free().filter((p) => words(p) && p.numeric === 0).length === 1 ? free().find((p) => words(p) && p.numeric === 0) : undefined)
    // "Material" beside a description says what the part is made of ("Rail, left" of "6061"), and is its name only on a list of
    // materials: no number says which part it is, and the materials tell nearly every row from the others.
    // Words under "Part" ("Halo", "Tray left") are its name too, though they were taken for its number.
    const inWords = (p: ColumnProfile) => t.rows.filter((r) => { const v = told(r.cells[p.header]); return /\p{L}{3}/u.test(v) && (/\s/.test(v) || !/\d/.test(v)) }).length / p.filled >= 0.6
    const about = profiles.find((p) => !isOfThePart(p.header) && ((out[p.header]?.value === 'description' && spoken(p)) || (out[p.header]?.value === 'part_number' && inWords(p))))
    if (named && about && isOfThePart(named.header) && (has('part_number') || named.filled < 0.9 * t.rows.length || named.distinct < 0.9 * named.filled)) named = undefined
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
  // What each part is made of, and what one weighs: a dataset is matched on the one and carbon is worked out from the other.
  // A column hardly filled, whose words are not materials ("Moons", "IGUS"), is somebody's notes under that heading.
  const said = Object.keys(out).find((h) => out[h].value === 'description' && MADE_OF.test(low(h)))
  if (said && has('name')) out[said] = { value: 'material', reason: 'header says what each part is made of', sure: false }
  // A list with a set of columns for each of a part's materials is read by those (materialSets): one more column headed "Material" is not it.
  const ofSets = materialSets(t).length > 0
  if (ofSets) for (const h of Object.keys(out)) if (out[h].value === 'material') delete out[h]
  if (!ofSets && !has('material')) take(free().find((p) => MADE_OF.test(low(p.header)) && t.rows.some((r) => told(r.cells[p.header])) && p.numeric / p.filled < 0.5 && (p.filled >= 0.3 * t.rows.length || madeOfWords(t, p.header) >= 0.5)), 'material', 'header says what each part is made of')
  if (!Object.keys(WEIGHT_ROLES).some(has)) for (const p of free().filter((x) => WEIGHS.test(low(x.header)) && !NOT_OF_ONE.test(low(x.header)))) {
    const cells = t.rows.map((r) => (r.cells[p.header] ?? '').trim()).filter((v) => v && !v.startsWith('#')), role = weightRole(p.header) ?? cells.map(weightRole).find(Boolean)
    if (!role || cells.filter((v) => weighsKg(v, role) || toNumber(v) === 0).length < 0.9 * cells.length || !cells.some((v) => weighsKg(v, role))) continue
    take(p, role, 'header says what one part weighs')
    break
  }
  return out
}
/** The share of a column's different words that name a material this app knows. */
const madeOfWords = (t: Table, h: string): number => { const vs = [...new Set(t.rows.map((r) => told(r.cells[h])).filter(Boolean))]; return vs.length ? vs.filter((v) => matchMaterial(v)).length / vs.length : 0 }

const LEFT_OFF = new RegExp(`^\\W*${OFF}\\W*$`, 'i'), BEGINS_OFF = new RegExp(`^\\W*(${OFF}\\b|(na|nc|nf|nm|np|ns)\\s?\\(|n[af]/(?=\\w))`, 'i')
/** The same at the end of what a part is called ("0R - DNP", "10k (NF)"), after a space, a dash or a bracket. */
const ENDS_OFF = new RegExp(`[\\s,;(\\[-]${OFF}\\W*$`, 'i'), ENDS_NF = /(\s-\s*|\()NF\W*$|^[\d.,]+\s?[a-zA-ZΩµ%]{0,4}\s?\(NA\)$/
/** "NF" and its like before marks, or around them: too short to be read alone, and plain beside a line's own marks. */
const OFF_AT = `(?:${OFF}|n/?f|n/?[ams]|np|ni)`
const OFF_THEN = new RegExp(`(?<![\\p{L}\\p{N}])${OFF_AT}(?![\\p{L}\\p{N}])[\\s:=(\\[-]*([^()\\[\\]\\n]+)`, 'giu'), THEN_OFF = new RegExp(`^([^()\\[\\]\\n]+?)[\\s:=(\\[-]+(?:is |are )?${OFF_AT}\\W*$`, 'iu')
/**
 * The places of a line that are left empty, by its own marks: "NF(C12 C19)", "DNP: R1-R3", "R4 not fitted", or marks under "DNP".
 * Null where none is named; `sure` is false where other words stand with them ("DNP R1 on the small one").
 */
function leftEmpty(t: Table, cells: Record<string, string>, marked: string): { said: string; n: number; of: number; sure: boolean } | null {
  const split = (c: string) => placesOf(c.replace(/[.;,]\s*$/, '')) ?? c.split(/[,;\s]+/).filter(Boolean), own = new Set(split((cells[marked] ?? '').toUpperCase()))
  if (!own.size) return null
  const at = new Set<string>()
  let sure = true, said = ''
  for (const h of t.headers) {
    const v = (cells[h] ?? '').trim()
    if (h === marked || !v) continue
    for (const x of LEFT_OFF.test(low(h)) ? [v] : [...[...v.matchAll(OFF_THEN)].map((m) => m[m.length - 1]), ...[THEN_OFF.exec(v)?.[1] ?? '']]) {
      const named = split(x.toUpperCase()), mine = named.filter((m) => own.has(m))
      if (!mine.length) continue
      mine.forEach((m) => at.add(m)); said ||= v
      if (mine.length < named.length) sure = false
    }
  }
  return at.size ? { said, n: at.size, of: own.size, sure } : null
}
/**
 * What a row says about its part not being fitted: 'off' (a cell of its own, a tick under "DNP", or every place of it named), 'some'
 * (n of its places), 'maybe' (it only begins so, or it is not plain which places), or null.
 */
export function notFitted(t: Table, cells: Record<string, string>, naming: string[], marked?: string, codes: string[] = []): { how: 'off' | 'maybe'; said: string } | { how: 'some'; said: string; n: number; of: number } | null {
  const alone = t.headers.map((h) => (cells[h] ?? '').trim()).find((v) => LEFT_OFF.test(v))
  if (alone) return { how: 'off', said: alone }
  const empty = marked ? leftEmpty(t, cells, marked) : null
  if (empty) return !empty.sure ? { how: 'maybe', said: empty.said } : empty.n === empty.of ? { how: 'off', said: empty.said } : { how: 'some', said: empty.said, n: empty.n, of: empty.of }
  for (const h of t.headers) {
    const v = (cells[h] ?? '').trim()
    if (LEFT_OFF.test(low(h)) && v && !/^(no?|0|false|-|n\/a|fitted|fit|populate)$/i.test(v)) return { how: 'off', said: `${h}: ${v}` }
  }
  const says = naming.map((h) => (cells[h] ?? '').trim()).find((v) => BEGINS_OFF.test(v) || ENDS_OFF.test(v) || ENDS_NF.test(v))
    // "NF" with a cell to itself, on a board's list and under a heading about putting it together (elsewhere it is a thread or a unit).
    ?? (marked ? t.headers.filter((h) => /assembl|\bfit|mount|popul|note|comment|remark|status|variant|config/i.test(h)).map((h) => (cells[h] ?? '').trim()).find((v) => /^N\/?F$/.test(v)) : undefined)
    // "NI", not installed, only under a heading that is about putting it on: elsewhere it is nickel.
    ?? (marked ? t.headers.filter((h) => /assembl|\bassy\b|\bfit|mount|popul|install|stuff/i.test(h)).map((h) => (cells[h] ?? '').trim()).find((v) => v === 'NI') : undefined)
    // "NA" for the value of a part with marks and no number anywhere: beside a number it only means that no value applies.
    ?? (marked && marksShare(t, marked) >= 0.5 && !codes.some((h) => told(cells[h])) ? naming.map((h) => (cells[h] ?? '').trim()).find((v) => v === 'NA') : undefined)
  return says ? { how: 'maybe', said: says } : null
}
/** How many places a cell of marks names: "C1, C2" is 2, "R1-R4" is 4; null when any of it is not a mark. */
export const placesIn = (cell: string | undefined): number | null => placesOf(cell)?.length ?? null
/** Those places, each by its own mark, with a run written out ("R1-R3" is R1, R2 and R3). */
function placesOf(cell: string | undefined): string[] | null {
  const out: string[] = []
  for (const x of (cell ?? '').trim().split(/[,;\s]+/).filter(Boolean)) {
    const run = /^([A-Z]{1,4})(\d{1,4})-(?:\1)?(\d{1,4})$/i.exec(x)
    if (run && Number(run[3]) > Number(run[2])) for (let n = Number(run[2]); n <= Number(run[3]); n++) out.push(`${run[1]}${n}`)
    else if (/^[A-Z]{1,4}\d{1,4}[A-Z]?$/i.test(x)) out.push(x)
    else return null
  }
  return out.length ? out : null
}
/** An outline number: "2", "2.1", "2.1.3.", and one of several in one place ("2.1-1", "2.1-2", or "2.1-" on each). */
const OUTLINE = /^\d+(\.\d+)*(-\d*)?\.?$/
/** The number a line stands at. "1.01.00" is the heading of 1.01.01 and 1.01.02, so it stands at 1.01. */
const inOutline = (cell: string | undefined): string => { const n = (cell ?? '').trim().replace(/\.$/, ''); return OUTLINE.test(n) ? n.replace(/(\.0+)+$/, '') : '' }
/** Whether numbers go on down the list as an outline's do. Amounts under "Number" (1.5, 0.25, 3) go up and down. */
const climbs = (v: string[]): boolean => {
  const at = v.map(inOutline).filter(Boolean).map((n) => n.split(/[.-]/).map(Number))
  const after = at.slice(1).filter((b, i) => { const a = at[i], k = b.findIndex((n, j) => n !== a[j]); return k < 0 || a[k] === undefined || b[k] > a[k] })
  return after.length >= 0.85 * (at.length - 1)
}
const columns = new WeakMap<Table, string | null>()
/** The letters a list puts after the number of a line that others are in ("23.M" for a module, "23.A" for an assembly). */
const letters = new WeakMap<Table, Set<string>>(), WITH_LETTER = /^(\d+(?:\.\d+)*)\.([A-Z]{1,2})$/
const lettered = (t: Table): Set<string> | null => (outlineColumn(t) ? letters.get(t) ?? null : null)
/** The number each cell of the outline's column stands at, without the letter where the list puts one after it. */
const placed = (t: Table) => (cell: string | undefined): string => inOutline(lettered(t) ? (cell ?? '').trim().replace(WITH_LETTER, '$1') : cell)
/** What stands in a number's place on a line that is a step of the work, and no part ("OP", as "Mfg. PN / OP Sequence #" says). */
const A_STEP = /^(op|ops|oper|operation|step|process)(?:[ ._-]?\d{1,4})?\.?$/i
/**
 * An outline under a heading this reader does not know, told by its numbers alone: they go on down the list, no number stands
 * twice, and nearly every "2.1.3" has its "2.1" on a line of its own. Prices, sizes and versions do none of that. A letter
 * after a number ("23.M") is no part of it, and a word may stand in a number's place (a step of the work).
 */
function outlineByShape(t: Table): string | null {
  let best: { h: string; deep: number; marks: Set<string> } | null = null
  for (const h of t.headers) {
    const v = t.rows.map((r) => (r.cells[h] ?? '').trim()).filter(Boolean)
    if (v.length < 20 || v.length < 0.9 * t.rows.length || v.slice(0, 40).filter((x) => /^\d/.test(x)).length < 15) continue
    const marks = new Set<string>(), ns = v.flatMap((x) => { const m = WITH_LETTER.exec(x); if (m) marks.add(m[2]); const n = m ? m[1] : OUTLINE.test(x) ? x.replace(/\.$/, '') : ''; return n ? [n] : [] })
    const all = new Set(ns), deep = ns.filter((n) => n.includes('.')), words = v.length - ns.length
    if (words > 0.25 * v.length || deep.length < 10 || deep.length < 0.2 * ns.length || all.size < 0.98 * ns.length || deep.filter((n) => all.has(n.replace(/\.[^.]*$/, ''))).length < 0.9 * deep.length || !climbs(ns)) continue
    if (!best || deep.length > best.deep) best = { h, deep: deep.length, marks }
  }
  if (best?.marks.size) letters.set(t, best.marks)
  return best?.h ?? null
}
/** The column that numbers a list's lines as an outline (1, 1.1, 1.2, 2, 2.1), if it has one. A few lines may break its pattern. */
export function outlineColumn(t: Table): string | null {
  const had = columns.get(t)
  if (had !== undefined) return had
  const heads = t.headers.filter((x) => /^(#|no|nr|num|number|item|pos|position|id|index|line|(item|pos|line) (no|number))\.?$/.test(low(x)))
    .map((x) => ({ x, v: t.rows.map((r) => (r.cells[x] ?? '').trim()).filter(Boolean) })).filter(({ v }) => v.length >= 5 && v.length >= 0.9 * t.rows.length && v.filter((n) => OUTLINE.test(n)).length >= 0.95 * v.length && climbs(v))
  const by = heads.find(({ v }) => v.filter((n) => /^\d+\.\d/.test(n)).length >= 0.5 * v.length) ??
    // Or a plain count (1, 2, 3) with one line among them that others are numbered under (15, then 15.1, 15.2).
    heads.find(({ v }) => v.map((n) => n.replace(/\.$/, '')).some((n, i, all) => all[i + 1] === `${n}.1` && all[i + 2] === `${n}.2`))
  const found = by?.x ?? outlineByShape(t)
  columns.set(t, found)
  return found
}
/**
 * A list whose lines are numbered as an outline. A line that others are numbered under is made of them: it heads them, and is
 * no part of its own beside them. Gives which lines are such heads, and the head each line is under. A number can stand on
 * two lines (a bolt, then an assembly added later): a line goes into the nearest one above it.
 */
export function outline(t: Table): Nesting | null {
  const by = outlineColumn(t), top = wholeProduct(t)
  if (!by) return null
  const at = placed(t), seen = new Map<string, number>(), all = t.rows.map((r) => ({ row: r.row, n: at(r.cells[by]), said: (r.cells[by] ?? '').trim() }))
  const later = new Map(all.filter((x) => x.n).reverse().map((x) => [x.n, x.row])), above = new Map<number, number>()
  const over = (n: string) => { for (let up = n.replace(/\.?[^.]*$/, ''); up; up = up.replace(/\.?[^.]*$/, '')) { const at = seen.get(up) ?? later.get(up); if (at !== undefined) return at } return null }
  for (const x of all) {
    if (!x.n) continue
    const at = over(x.n)
    if (at !== null && at !== x.row && at !== top) above.set(x.row, at)
    seen.set(x.n, x.row)
  }
  const heads = new Set(above.values())
  const steps = new Set(all.filter((x) => !x.n && A_STEP.test(x.said)).map((x) => x.row))
  return heads.size ? { by, heads, headOf: (row) => above.get(row) ?? null, loose: all.filter((x) => x.said && !x.n && x.row !== top && !steps.has(x.row)).map((x) => x.row), ...(steps.size ? { steps } : {}), ...(lettered(t) ? { marked: new Set(all.filter((x) => WITH_LETTER.test(x.said)).map((x) => x.row)) } : {}) } : null
}
/** A shape drawn on a board: a hole, a mark for a machine, two pads to join with solder. Listed with parts, and nothing to buy. */
const ON_THE_BOARD = /mounting[ _]?hole|\bfiducial|solder[ _]?(jumper|bridge)|\btooling[ _]hole|\bnet[ _]?tie|\btest[ _]?(point_)?pad/i
/** A logo or a sign printed on a board, which its drawing program lists with the parts ("LOGO_PBFREE", "CE_Sign"). */
const PRINTED = /(?<!\p{L})logo(?!\p{L})|_silk_?screen(?!\p{L})|(?<!\p{L})sign_|_sign(?!\p{L})/iu
/** What a logo is put on, or made as: a thing of its own ("Logo sticker", "Front plate with logo"). */
const HAS_A_LOGO = /(?<!\p{L})(label|sticker|decal|badge|emblem|plate|panel|cover|case|lid|chassis|housing|enclosure|tape|bag|box|card|sheet|sleeve|magnet|knob|key ?cap|led|light|lamp|display|module|pcb|etch\w*|engrav\w*)s?(?!\p{L})/iu
/** How a link of solder is left: "Opened", "PC3:Closed/PB8:Opened", "Closed(1-2)/Opened(2-3)". */
const LINK = /^([\w.]+:)?(open(ed)?|closed?|soldered)(\([\d-]+\))?(\/([\w.]+:)?(open(ed)?|closed?|soldered)(\([\d-]+\))?)*$/i
/** On a board's list, what is on the board itself and never bought: 'printed', or 'shape' (a hole, a mark, a pad, a link of solder). */
export function onTheBoard(t: Table, cells: Record<string, string>, naming: string[], marked: string | undefined, codes: string[]): 'printed' | 'shape' | null {
  const said = t.headers.map((h) => cells[h] ?? '')
  // A number to buy it by makes it a part. The drawing's own name for it, told again or with no digit, is none.
  if (codes.some((c) => { const v = told(cells[c]); return v && c !== marked && /\d/.test(v) && !PRINTED.test(v) && !naming.some((h) => h !== c && (cells[h] ?? '').trim() === v) })) return null
  if (said.some((v) => ON_THE_BOARD.test(v))) return 'shape'
  if (!marked || marksShare(t, marked) < 0.5) return null
  // Eagle's solder link: two pads, drawn open or closed.
  if (said.some((v) => /^(SJ){1,2}(_|\d*W|$)/.test(v)) && naming.some((h) => LINK.test((cells[h] ?? '').trim()))) return 'shape'
  return said.some((v) => PRINTED.test(v)) && !said.some((v) => HAS_A_LOGO.test(v)) ? 'printed' : null
}
/** A line that says it is one of two choices, or may be left out. */
export const A_CHOICE = /^(option|variant) [a-z0-9]\b|\balternatives?\b|(^|\n)\s*OR\s*(\n|$)/i, OPTIONAL = /\boptional\b|\bopcional\b|\boptionnel(le)?\b/i
/** A line whose name begins with "OR" ("OR 2.2 kW motor"), or that says it stands in another's place: the line above it, or that other, goes in. */
export const IN_ITS_PLACE = /^OR[ :,]+\S|^\W*alternatives?( (to|for|part|option)\b|\W*$|:)|\binstead of (the|row|item|line)\b/
/** Words that only say something like it may be used ("or alternative", "Alternatives include ..."): the line itself goes in. */
export const OR_SIMILAR = /\bor (an? |any )?(alternatives?|equivalents?|similar)\b|\balternatives? (include|are|is|could|can|may|would|such|:)|\bthe \S+ alternative\b/i
const SELLERS = '(?:sellers?|suppliers?|sources?|vendors?|shops?|distributors?|manufacturers?|makers?|brands?)'
const OTHER_SOURCE = new RegExp(`\\balternatives?(?: ${SELLERS}\\b\\s*:?|(?: (?:parts?|part numbers?|components?|mpns?|p/?n))?\\s*:)\\s*`, 'i')
/**
 * What a remark says could be bought in the line's place ("Alternative: MCC BAT46WHE3-TP", "Alternative sellers: ..."): a second
 * source, and the line itself goes in. Gives what stands before those words, and what is named. In a cell that names the part
 * it must follow the name: "Alternative: 2.2 kW motor" alone names a line that is itself the other choice. So does a remark
 * that names no part ("Alternative: yes", "Alternative: see row 5").
 */
export function otherSource(cell: string | undefined, names: boolean): { before: string; named: string } | null {
  const s = cell ?? '', m = OTHER_SOURCE.exec(s)
  if (!m) return null
  const before = s.slice(0, m.index), named = s.slice(m.index + m[0].length).trim()
  if (names && !/\p{L}{2}|\d{2}/u.test(before)) return null
  return named && !/^(yes|y|x|true|ja|si|sí|oui)\W*$|^(to|for)\b|^(see |use |as )?(the )?(row|line|item|pos(ition)?|no\.?|#) ?\d/i.test(named) ? { before, named } : null
}
/** "100V (not needed)": of a rating, that a lower one would do. It says nothing about the part. */
const A_RATING_ONLY = /((?<![\w.-])\d+([.,]\d+)?\s?[kmµu]?(V|W|A|%|°C|ppm)(\s?(AC|DC))?|\b(C0G|NP0|[XYZ]\d[A-Z])|\b([Rr]ating|[Tt]olerance))\s*(\((is |are )?[Nn]ot (needed|required|necessary)\)|(?<=([Rr]ating|[Tt]olerance)\s+)(is |are )?not (needed|required|necessary)\b)/g
/** Whether a remark says to leave the part out. */
export const saysLeaveOut = (x: string): boolean => LEAVE_OUT.test(x.replace(A_RATING_ONLY, ' ')) && !ON_HAND.test(x)
/** A remark that says to leave the line out: "do not order for now", "omit for the small frame". */
const LEAVE_OUT = /\bdo(n[o']?t| not) (order|buy|purchase|use|need)\b|\bomit\b(?! (for|if|when|with|on)\b)|\bleave (it |this )?out\b|\bnot (needed|required|necessary|used)\b|\bno (longer|más) (used|needed)\b/i
/** A remark that there is enough of it on the shelf ("stock on hand to cover this build, do not order"): not bought, but in the product. */
const ON_HAND = /\b(on|in) hand\b|\bin stock\b|\bstock (is )?available\b|\b(use|from) (existing |current |our )?stock\b|\balready (have|in house|bought|purchased|ordered)\b/i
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

/** A remark that the line is for some builds only: "omit for the small frame", "only if the long arm is used". */
export const SOME_BUILDS = /\bomit (for|if|when|with|on)\b|\bonly (if|when|for the|used (for|with|if))\b|\boption only\b/i

/** Whether a table no other rule knew is a parts list: how many, of what, and no sign that it records something else. */
export function ordinaryPartsList(t: Table, profiles: ColumnProfile[], roles: Roles): string | null {
  const col = (role: string) => Object.keys(roles).find((h) => roles[h].value === role)
  const count = col('quantity') ?? col('reference_designators'), what = NAMING.map(col).find((h) => h && h !== count)
  const headers = t.headers.map(low)
  if (!count || !what || !t.rows.length || t.beside) return null
  // A list that numbers its parts inside one another and says what one of each weighs is one, whatever it keeps beside them
  // (hours, factors, whose class a part is): a car's has 267 columns.
  if (!(col('quantity') && outlineColumn(t) && Object.keys(WEIGHT_ROLES).some(col)) && headers.some((h) => OTHER.test(h))) return null
  const names = t.rows.map((r) => told(r.cells[what])).filter(Boolean)
  // What it calls itself, above its headings or over one of its groups; or a price or a cost for each line it counts.
  const itself = [...(t.preamble ?? []), ...(t.titles ?? []).map((x) => x.text), ...(t.lists ?? []).map((x) => x.title)].some((x) => ITS_NAME.test(low(x)))
  const priced = !!col('quantity') && (!!col('unit_price') || !!col('extended_price') || headers.some((h) => PRICE.test(h) || otherMoney(h))) && names.length >= 0.8 * t.rows.length
  if (!headers.some((h) => PARTS.test(h)) && !(col('quantity') && col('reference_designators')) && !itself && !priced && names.filter((n) => A_PART.test(n)).length < 0.2 * names.length) return null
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
  const w = Object.keys(WEIGHT_ROLES).map(col).find(Boolean), bare = w ? undefined : weightWithNoUnit(t, roles)
  if (w && !FOR_ONE.test(low(w))) said.push(`"${w}" does not say whether it is of one part or of the whole line. It is read as what one part weighs.`)
  if (bare) said.push(`"${bare}" gives no unit, so no weight is read from it. If it is what one part weighs, say in which unit: pick "what one part weighs", in kg, g, lb or oz.`)
  const made = materialSets(t)
  if (made.length) said.push(`A part can be of up to ${made.length} materials, read from ${list(made.map((s) => `"${s.what}"`))}${made.some((s) => s.kg) ? ', each by the weight the list gives it' : ''}.`)
  const top = wholeProduct(t), levels = levelsSaid(t)
  if (top) said.push(`Row ${top} is the whole product, so it is not counted as a part of itself.`)
  if (levels) said.push(levels)
  const many = levels || top ? null : blocks(t, { names: ['description', 'name'].map(col).filter((h): h is string => !!h), part: col('part_number'), count: q })
  if (many) said.push(`${many.heads.size} lines each name a made part, and the lines under one are what it is made of: ${list([...many.names!.values()].slice(0, 3).map((n) => `"${n}"`))}${many.heads.size > 3 ? ' and others' : ''}. Each can be joined to the product that takes it.`)
  const left = t.headers.find((h) => /^(dnp|dnf|dni|do not (populate|fit|place)|not fitted)$/.test(low(h)) && t.rows.some((r) => r.cells[h]))
  if (left) said.push(`"${left}" marks parts that are not fitted. They are left out of the product, and named.`)
  const shop = q ? undefined : t.headers.find((h) => !roles[h] && QTY.test(low(h)) && t.rows.some((r) => amountIn(r.cells[h]))), d = col('reference_designators')
  if (shop && d) said.push(`"${shop}" is filled on ${t.rows.filter((r) => amountIn(r.cells[shop])).length} of ${t.rows.length} lines, so it is not read as how many go into one: one part is counted for each mark in "${d}".`)
  return said
}

/** A step of the work by its own words ("Disconnect the harness"). */
const BEGINS_WORK = /^(dis-?connect(ing)?|remov(e|ing)|loosen(ing)?|unscrew(ing)?|unbolt(ing)?|unclip(ping)?|unplug(ging)?|detach(ing)?|tighten(ing)?|install(ing)?)\b/i
export const beginsWork = (name: string): boolean => BEGINS_WORK.test(name.trim())
/**
 * Of the lines with a word for a step in their number's place (Nesting.steps), those the list files as work too. A column that
 * says "OEM - OP" on nearly all of them, and a sort of part on the rest, tells the two apart; with no such column, all are work.
 */
export function workOnly(t: Table, steps: Set<number>): Set<number> {
  const rows = t.rows.filter((r) => steps.has(r.row)), rest = t.rows.filter((r) => !steps.has(r.row)), says = (c: string | undefined) => /(^|[\s_-])(ops?|oper|operation|step|process)\.?$/i.test((c ?? '').trim())
  const by = t.headers.find((h) => h !== outlineColumn(t) && rows.filter((r) => says(r.cells[h])).length >= 0.8 * rows.length && rest.filter((r) => says(r.cells[h])).length <= 0.02 * rest.length)
  return by ? new Set(rows.filter((r) => says(r.cells[by])).map((r) => r.row)) : steps
}

/** The columns of a list that gives several materials to a part, one set for each ("Material 1", "Material 1 Spec", "Material 1 Mass"). */
export interface MaterialSet { what: string; spec?: string; kg?: string; share?: string }
const sets = new WeakMap<Table, MaterialSet[]>()
export function materialSets(t: Table): MaterialSet[] {
  const had = sets.get(t)
  if (had) return had
  const by = new Map<number, Partial<MaterialSet>>()
  for (const h of t.headers) {
    const m = /^mat(?:erial|\.)? ?#?(\d{1,2})\b[ :.-]*(.*)$/.exec(low(h))
    if (!m) continue
    const s = by.get(Number(m[1])) ?? {}, is: keyof MaterialSet | null = /\bvol/.test(m[2]) ? null : /mass|weight|\bkg\b/.test(m[2]) && !/%/.test(m[2]) ? 'kg' : /%|share|percent|fraction/.test(m[2]) ? 'share' : /spec|grade|alloy/.test(m[2]) ? 'spec' : /^$|categ|name|type|class/.test(m[2]) ? 'what' : null
    if (is && !s[is]) s[is] = h
    by.set(Number(m[1]), s)
  }
  const out = [...by.entries()].sort((a, b) => a[0] - b[0]).map(([, s]) => s).filter((s): s is MaterialSet => !!s.what)
  sets.set(t, out.length > 1 ? out : [])
  return sets.get(t)!
}
/** One material of a part, as its list names it, and its share of the part's weight (0 to 1) where the list says. */
export interface OfMaterial { material: string; share: string | null }
/** A material with its grade in brackets, "PA (PA6-GF35)", which the words that split a mix of materials leave whole; a grade the name ends in already is not said twice. */
const graded = (what: string, grade: string): string => (!what || !grade ? what || grade : what.toLowerCase().split(' ').pop() === grade.toLowerCase() ? what : `${what} (${grade.replace(/[()]/g, ' ').trim()})`)
/**
 * What a line is made of, from the sets of columns for it: each material with its share of the weight. A share by volume is no
 * share of weight and is not used. `kg` is what the list says they weigh together. A material with nothing beside it, where
 * the others have a weight, has no share, and then none has.
 */
export function madeOfSeveral(t: Table, cells: Record<string, string>): { of: OfMaterial[]; kg: number | null } {
  const words = (v: string) => told(v).replace(/_+/g, ' ').replace(/\s+/g, ' ').trim()
  const said = materialSets(t).map((s) => ({ name: graded(words(cells[s.what] ?? ''), s.spec ? words(cells[s.spec] ?? '') : ''), kg: s.kg ? toNumber(cells[s.kg] ?? '') : null, share: s.share ? toNumber((cells[s.share] ?? '').replace('%', '')) : null })).filter((x) => x.name || (x.kg ?? 0) > 0)
  const by = (k: 'kg' | 'share') => said.length > 0 && said.every((x) => (x[k] ?? 0) > 0), k = by('kg') ? 'kg' as const : by('share') ? 'share' as const : null
  const sum = k ? said.reduce((a, x) => a.plus(x[k]!), new Decimal(0)) : null
  // One material named twice ("Steel" and "Steel") is one.
  const one = new Map<string, Decimal | null>()
  for (const x of said) { const n = x.name || 'a material the list does not name'; one.set(n, k ? (one.get(n) ?? new Decimal(0)).plus(new Decimal(x[k]!).div(sum!)) : null) }
  return { of: [...one].map(([material, share]) => ({ material, share: one.size === 1 ? '1' : share?.toDecimalPlaces(9).toFixed() ?? null })), kg: by('kg') ? sum!.toNumber() : null }
}
