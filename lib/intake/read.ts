/**
 * Layers 4 and 6 of the intake: values read by fixed rules from a table whose
 * kind and roles are known, and the checks a reading must pass. Questions are
 * grouped: one question covers every row it asks about. Nothing is read
 * without its row; a line counts only when its quantity, amount or time was.
 */
import { activityLogRows } from './activity'
import { serviceOf, type Proposal, ITAC_PRODUCTION_UNITS } from './rules'
import { toNumber, type Row, type Table } from './table'
import { isPiece } from '@/lib/model/engine'
import { isLeftOff } from './left-off'
import { A_CHOICE, A_DOCUMENT, amountIn, beginsWork, blocks, codeOf, cutLength, HOURS, IN_ITS_PLACE, isBomStructure, isMeasure, isOfThePart, levels, levelsSaid, madeOfSeveral, marksShare, materialSets, nameLeads, namesASort, noneHere, notFitted, notItsName, numbersItsLines, onlyAKind, onTheBoard, OPTIONAL, OR_SIMILAR, otherSource, outlineColumn, otherAmounts, outline, partName, placesIn, plainly, sameName, saysLeaveOut, saysMade, saysPieces, saysUnit, SOME_BUILDS, told, TWO_IN_ONE, weighsKg, WEIGHT_ROLES, wholeProduct, workOnly } from './parts-list'
import { inside, type Assembly, type Made } from './inside'
import { groupOut, isCharge, isTool, isWork, NOT_A_PART, oddQuestion, type OddRow } from './odd'
import type { LedgerCheck } from './ledger'

export interface Line {
  /** Where the line is: "parts_list.csv row 5", "ASSESS!P22871", "InvoiceLine 2". */
  ref: string
  fields: Record<string, string | number>
  /** What a part of several materials is made of, each with its share of the part's weight (0 to 1). */
  mix?: Array<{ material: string; share: string }>
}
export interface Question {
  code: string
  text: string
  /** The refs of the lines or values the answer settles. */
  covers: string[]
  proposed: string
  reason: string
  /** A proposed answer for each covered ref, shown to the person; never taken without their answer. */
  proposals?: Record<string, { value: string; reason: string }>
  /** Nobody has to answer it for the file to stand: a hidden tab no rule knew (lib/workspace/files.ts). */
  canWait?: boolean
}
export interface Flag {
  code: string
  text: string
}
/**
 * A value a document reader could not read and names in a question (step C2.8): what the local model may propose a
 * printed string for. The proposal goes in that question, under `cover`; the value itself stays unread.
 */
export interface OpenValue {
  /** The key the reader would have put it under (`issue_date`, `gwp_a1a3_kg`, `cas:2082-81-7`). */
  key: string
  type: 'code' | 'standard' | 'date' | 'validity' | 'unit' | 'gwp' | 'weight'
  /** The cover of the question that names it. */
  cover: string
  /** For a weight: the ingredient's CAS number. */
  cas?: string
}
export interface Read {
  lines: Line[]
  totals: Record<string, number>
  values: Record<string, string | number>
  questions: Question[]
  flags: Flag[]
  /** Values not read that a question names (documents only): where a proposal may be shown. */
  open?: OpenValue[]
  /**
   * Where each value (and each total, as `total:<name>`) was read: page and label, row and column. Documents
   * (stage C2) give one for every value; a value without one is a number without a source.
   */
  refs?: Record<string, string>
  /** What the reader did that needs no answer but should be seen (a scan's split amount joined, say). */
  notes?: string[]
  /**
   * R6.14 item 5: the products a BOM's or routing's lines name, each with its first line's ref. Kept beside the lines
   * (which a request may not load) so the check across a workbook's tabs (lib/intake/across.ts) runs without them.
   */
  products?: Record<string, string>
  /** A parts list that shows parts inside other parts: the lines made of the lines under them (lib/intake/inside.ts). */
  assemblies?: Assembly[]
  /** The product itself, where the list's first line is it: its number and name. */
  whole?: { number?: string; name?: string; weighs_kg?: number; row?: number }
  /** A sheet of made parts one under another: each is a list of its own, and the sheet is no one product. */
  apart?: true
  /** T9: a ledger's debits against its credits, whole and by fund, company and entry (lib/intake/ledger.ts). */
  ledger?: LedgerCheck
}

/**
 * A question's code for one named thing (an asset, a product, a stretch of months): the prefix and the name, kept under
 * the 60 characters the company's answers are stored by. A longer name keeps its start and a hash of the whole, so two
 * names never share a code and the same name always gives the same one.
 */
export function codeFor(prefix: string, name: string): string {
  const full = `${prefix}:${name}`
  if (full.length <= 60) return full
  let h = 0x811c9dc5
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 0x01000193) >>> 0
  return `${prefix}:${name.slice(0, 60 - prefix.length - 10).trimEnd()}~${h.toString(16).padStart(8, '0')}`
}
/** The products lines name, each with its first line's ref. */
const productsOf = (lines: Line[]): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const l of lines) { const p = String(l.fields.product ?? '').trim(); if (p && !(p in out)) out[p] = l.ref }
  return out
}

type Roles = Record<string, Proposal<string>>
const column = (roles: Roles, role: string) => Object.entries(roles).find(([, p]) => p.value === role)?.[0]
/** A note that parts went to another list: "Moved to Board Level BOM", "See cable BOM". */
const ELSEWHERE = /^\W*(?:(?:now |all )?(?:moved|transferred|shifted) (?:in)?to|(?:please )?(?:see|refer to)) .*\b(?:bom|parts? list|bill of materials|list|sheet|tab)\b/i
const cents = (x: number) => Math.round(x * 100) / 100
const empty = (): Read => ({ lines: [], totals: {}, values: {}, questions: [], flags: [] })

/** A pack size named in a line's text: "(25 Pack)", "2pack", "-25-pack/". */
export function packSize(...texts: string[]): number | null {
  const m = /(\d+)\s*[- ]?\s*pack\b/i.exec(texts.join(' '))
  return m ? Number(m[1]) : null
}

/** "row 3, row 5" for a few, and the numbers alone, runs as runs, for many: "49 rows: 18, 29, 41 to 60". */
const rowsSaid = (rows: string[]): string => {
  if (rows.length < 6) return rows.join(', ')
  const runs: number[][] = []
  for (const n of rows.map((r) => Number(r.replace(/\D/g, '')))) { const last = runs[runs.length - 1]; if (last && n === last[1] + 1) last[1] = n; else runs.push([n, n]) }
  return `${rows.length} rows: ${runs.map(([a, b]) => (a === b ? `${a}` : b === a + 1 ? `${a}, ${b}` : `${a} to ${b}`)).join(', ')}`
}
/** The whole of a cell that says its row adds the list up: "Total", "Total Qty.", "Total number of parts:". */
const OWN_TOTAL = /^\W*(grand |sub-? ?)?totals?( (of|all|qty|quantity|amounts?|number|no|count|pieces|pcs|parts|items|components|placements|costs?|price|value|sum)\b\.?)*\W*$/i
/** A row that is no part, by its name: it adds the others up ("Estimated total"), or is a charge ("Shipping"). */
const NO_PART = /\b(sub-? ?)?totals?\b|^(shipping|postage|freight|delivery|handling|(sales )?tax|vat|gst|discount)( (and|&) \w+)?( (costs?|charges?|fees?))?:?$/i

/** The question about a sheet that holds several lists, and the answer that reads them all into one product. */
export const LISTS = 'lists'
export const ALL_LISTS = 'all of them'
/** The list a row stands in, by its title: the last whose headings are above it. */
const listAt = (t: Table, row: number): string => ([...t.lists!].reverse().find((x) => x.row <= row) ?? t.lists![0]).title
/** The table with one of its lists alone in it, by the title a person gave; null when no list has that title. */
export function oneList(t: Table, said: string): Table | null {
  const of = (s: string) => t.lists?.find((x) => x.title.toLowerCase() === s.trim().toLowerCase())?.title
  // One title, or several with " + " between them: those lists go into the one product.
  const asked = of(said) ? [of(said)] : said.split(' + ').map(of)
  if (asked.some((x) => !x)) return null
  const heads = t.lists!.map((x) => x.title), here = (row: number) => asked.includes(listAt(t, row))
  return {
    ...t, lists: undefined, rows: t.rows.filter((r) => here(r.row)), lone: t.lone?.filter((r) => here(r.row)), loose: t.loose?.filter(here),
    titles: t.titles?.filter((x) => asked.includes(x.text) || (here(x.row) && !heads.includes(x.text))),
  }
}

/** A unit in the letters the calculation knows: "gr" is grams, "metros" metres. */
const plainUnit = (u: string) => (/^(grs?|gramos?)\.?$/i.test(u) ? 'g' : /^(metros?|mtrs?)\.?$/i.test(u) ? 'm' : /^kilos?$/i.test(u) ? 'kg' : u)

/** The question about a row that does not say what its part is, and the answer that leaves the row out. */
export const PART_NAME = 'part_name:'
export { NOT_A_PART }

/**
 * A parts list: one line per part, optionally grouped into assemblies with a multiplier. `decided` is what the person said of
 * the rows that do not look like the others (odd.ts), by row: a part, or not.
 */
export function readPartsList(t: Table, roles: Roles, file: string, order = false, decided: Map<number, boolean> = new Map(), insideSaid?: string | null): Read {
  const out = empty(), structure = !order && isBomStructure(t)
  if (structure) {
    // Odoo prints a name with its number before it ("[HD-WA0038] Flat washer"), and one product's list under another's.
    const code = column(roles, 'part_number'), name = column(roles, 'name'), next = t.rows.find((r, i) => i > 0 && told(r.cells[t.headers.find((h) => /^bom name$/i.test(h.trim()))!]))
    if (next) out.flags.push({ code: 'other_products', text: `another product's list begins on row ${next.row}, so only the first is read, down to row ${next.row - 1}: export each product on its own` })
    const plain = (r: Row): Row => { const c = code ? r.cells[code] : '', n = name ? r.cells[name] : ''; return c && name && n.startsWith(`[${c}]`) ? { ...r, cells: { ...r.cells, [name]: n.slice(c.length + 2).trim() } } : r }
    // The product's own row says how many of it the bill is for, and the lines straight under it are for all of those.
    const amount = column(roles, 'quantity'), level = t.headers.find((h) => /^level$/i.test(h.trim()))!, batch = amount ? toNumber(t.rows[0]?.cells[amount] ?? '') : null
    const many = batch !== null && batch > 0 && batch !== 1
    if (many) (out.notes ??= []).push(`row ${t.rows[0].row} says the bill makes ${batch} of the product, so the amounts straight under it are divided by ${batch}`)
    const one = (r: Row, i: number): Row => { const n = many && amount ? toNumber(r.cells[amount]) : null; return n === null || !amount || (i > 0 && r.cells[level].replace(/\s/g, '') !== '>') ? r : { ...r, cells: { ...r.cells, [amount]: String(n / batch!) } } }
    t = { ...t, rows: t.rows.filter((r) => !next || r.row < next.row).map(one).map(plain), ...(t.lone ? { lone: t.lone.filter((r) => !next || r.row < next.row) } : {}), ...(t.bare ? { bare: t.bare.filter((r) => !next || r.row < next.row) } : {}) }
  }
  const q = column(roles, 'quantity'), m = column(roles, 'group_multiplier'), p = column(roles, 'unit_price')
  // A column of titles ("Section", filled on the first line of each group) says the group of the lines below it too.
  const groupCol = column(roles, 'group'), g = !order && groupCol && t.titleColumn === groupCol ? undefined : groupCol, part = column(roles, 'part_number') ?? column(roles, 'supplier_part_number') ?? column(roles, 'manufacturer_part_number')
  // T3, a parts list only (an order is read as it was): the unit each quantity is in, and the line total, which gives the
  // price of one when no column does.
  const unitCol = order ? undefined : column(roles, 'unit'), ext = order ? undefined : column(roles, 'extended_price')
  const zero: string[] = [], totals: number[] = [], worked: string[] = [], untied: string[] = [], below: string[] = [], credit: string[] = []
  const texts = ['name', 'description', 'url'].map((r) => column(roles, r)).filter(Boolean) as string[]
  // What each part is made of, and what one of it weighs, where the list has a column for them.
  const made_of = order || materialSets(t).length ? undefined : column(roles, 'material'), weighs = order ? undefined : Object.keys(WEIGHT_ROLES).map((k) => column(roles, k)).find(Boolean)
  // No quantity column but a reference-designator one (C2.10, JLCPCB's layout, held-out batch 6): one part for each
  // designator in the cell. A quantity column, when there is one, is always the count.
  const d = q ? undefined : column(roles, 'reference_designators')
  const designators = (cell: string | undefined) => (cell ?? '').split(/[\s,;]+/).filter((x) => x !== '' && x !== '~')
  const marked = column(roles, 'reference_designators')
  const mostWeighed = !!weighs && t.rows.filter((r) => weighsKg(r.cells[weighs], roles[weighs].value)).length >= 0.6 * t.rows.length
  let byDesignator = 0
  let units = 0, amount = 0
  const groups = new Set<string>()
  const packs: Array<{ ref: string; size: number }> = []
  // C2.12: a row with no quantity whose first cell is a title in capitals and whose other cells hold only numbers (a
  // subtotal) starts a section (ERGOS's MECHANICAL, ELECTRICAL); a title row of one cell is taken by the table already.
  const first = t.headers[0]
  let current: string | undefined
  let lastSection: string | undefined
  const lengths: string[] = []
  const whole = order ? null : wholeProduct(t)
  if (whole) (out.notes ??= []).push(`row ${whole} is the whole product, by its ${outlineColumn(t) ? 'number' : 'level'}, so it is not counted as a part of itself`)
  const top = whole ? t.rows.find((r) => r.row === whole)! : null
  // What the list is the parts of, by its own first line: another list that takes it is matched on this number (join.ts).
  if (top) { const number = part ? codeOf(top.cells[part]) : '', name = ['description', 'name'].map((k) => column(roles, k)).map((c) => (c ? told(top.cells[c]) : '')).find(Boolean) ?? ''; const kg = weighs ? weighsKg(top.cells[weighs], roles[weighs].value) : null; if (number || name || kg) out.whole = { ...(number ? { number } : {}), ...(name ? { name } : {}), ...(kg ? { weighs_kg: Number(kg), row: top.row } : {}) } }
  const makes = top && q && !structure ? toNumber(top.cells[q]) : null
  if (makes !== null && makes !== 1 && makes > 0) out.flags.push({ code: 'product_amount', text: `row ${whole} gives an amount of ${makes} for the product itself, and the amounts under it are read as for one product: if they are for all ${makes}, divide them first` })
  const product = new Set(top ? ['name', 'description', 'part_number'].map((k) => column(roles, k)).map((c) => (c ? told(top.cells[c]).toLowerCase() : '')).filter(Boolean) : [])
  const nameless: Array<{ line: Line; row: number; others: string[] }> = []
  // What a row calls its part, and which of its cells are a code for it.
  const roleCols = (...rs: string[]) => rs.map((x) => column(roles, x)).filter(Boolean) as string[]
  const lead = !order && nameLeads(t, column(roles, 'name'), column(roles, 'description'))
  // What the part is made of ("Material") is kept beside its name and never stands for it, even on a row that gives no name.
  const madeOf = !order && column(roles, 'name') && isOfThePart(column(roles, 'description') ?? '')
  const naming = madeOf ? roleCols('name') : lead ? roleCols('name', 'description') : roleCols('description', 'name'), codes = roleCols('part_number', 'reference_designators', 'manufacturer_part_number', 'supplier_part_number')
  const called = (cells: Record<string, string>) => [...naming, ...codes, ...spare].map((c) => told(cells[c])).find(Boolean) ?? ''
  // Words left of the amounts under a heading this reader does not know: what a row is called when its own name is blank.
  const spare = order || !q ? [] : t.headers.slice(0, t.headers.indexOf(q)).filter((h) => !roles[h] && !notItsName(h) && h !== t.titleColumn && t.rows.filter((r) => /\p{L}{2}/u.test(r.cells[h] ?? '')).length >= 3 && !(t.rows.length >= 20 && new Set(t.rows.map((r) => r.cells[h]).filter(Boolean)).size < 4))
  const byOther: string[] = []
  // What sort of thing a row is, by a column for it ("Type", "Category", "Module") or by its own cell for a group.
  const sorts = order ? [] : t.headers.filter((h) => h !== q && (roles[h]?.value === 'group' || /^(type|category|class|module|section|group|kind|sort|tipo|categoria|modulo|grupo|typ|art|kategorie|gruppe|类目|类别)$/i.test(h.trim())))
  const remarks = order ? [] : t.headers.filter((h) => /comment|note|remark|observa|bemerk|remarque|备注|说明/i.test(h) || roles[h]?.value === 'description')
  const others = order || !q ? [] : otherAmounts(t, Object.keys(roles).filter((h) => roles[h].value), q)
  // A column with no amount anywhere in it is the wrong column, and nothing is read from it.
  const countable = t.rows.some((r) => (q ? amountIn(r.cells[q]) !== null : d ? designators(r.cells[d]).length > 0 : false))
  const unknown: string[] = [], elsewhere: string[] = [], nameOnly: string[] = [], nameNone: string[] = []
  // T6-reader-batch.md: what else real lists hold beside their parts, each named on the reading and never dropped in silence.
  const off: string[] = [], maybeOff: string[] = [], someEmpty: string[] = [], beside: string[] = [], heads: string[] = [], readAs: string[] = [], shapes: string[] = [], choices: string[] = [], twoInOne: string[] = [], places: Array<{ said: string; ties: boolean }> = []
  const byNumber = order ? null : outline(t), levelled = order || byNumber ? null : levels(t), many = order || byNumber || levelled || whole ? null : blocks(t, { names: naming, part, count: q }), nest = byNumber ?? (levelled && 'heads' in levelled ? levelled : null) ?? many, rowOf = new Map(t.rows.map((r) => [r.row, r]))
  const priceIn = (cells: Record<string, string>, n: number): number | null => { const one = p ? toNumber(cells[p]) : ext && n > 0 ? toNumber(cells[ext]) : null; return one === null ? null : p ? one : Number((one / n).toPrecision(12)) }
  if (many) out.apart = true
  // What the list gives for the whole product is every other row added up, the assemblies' too: then theirs is a cost of its own.
  // A line under the list that says the total again is no row of its own.
  const cents_ = (r: Row) => (ext ? toNumber(r.cells[ext]) ?? 0 : 0), again = (r: Row) => !!top && cents_(top) > 0 && Math.abs(cents_(r) - cents_(top)) <= 0.001 * cents_(top)
  const rest = top && ext && nest ? t.rows.filter((r) => r.row !== whole && !again(r)) : []
  const onTop = !p && !!top && cents_(top) > 0 && rest.some((r) => nest!.heads.has(r.row) && cents_(r) > 0) && Math.abs(rest.reduce((a, r) => a + cents_(r), 0) - cents_(top)) <= 0.001 * cents_(top)
  // Lines with a word for a step of the work where the others have their number: work, unless the list files them as parts.
  const steps = nest?.steps ?? new Set<number>(), work = steps.size ? workOnly(t, steps) : steps, done: string[] = [], mixOff: string[] = [], mixNot: string[] = []
  // What each line that is made of others is called, how many of it there are, and what the amounts under it are for.
  const made = nest ? inside(t, nest, {
    file, q, said: insideSaid, known: structure ? "in Odoo's BoM Structure export" : undefined, made: many ? () => true : ((says) => (r: Row) => says(r) || !!nest.marked?.has(r.row))(saysMade(t)), decided, called: (r) => many?.names?.get(r.row) ?? called(r.cells), code: (r) => (part ? codeOf(r.cells[part]) : ''),
    amount: (r) => (q ? amountIn(r.cells[q])?.n ?? null : d ? designators(r.cells[d]).length || null : null),
    unit: (r) => { const u = plainUnit((unitCol && saysUnit(told(r.cells[unitCol])) ? told(r.cells[unitCol]) : '') || (q ? amountIn(r.cells[q])?.unit ?? '' : '')); return u && !isPiece(u) && !saysPieces(u) && !/^(no|nos|pce|pces|x|-)\.?$/i.test(u) ? u : null },
    price: (r, n) => priceIn(r.cells, n), onTop, weighs: (r) => { const kg = weighs ? weighsKg(r.cells[weighs], roles[weighs].value) : null; return kg ? Number(kg) : null }, out: (r) => notFitted(t, r.cells, naming, marked, codes.filter((c) => c !== marked))?.how === 'off',
  }) : null
  const withAmount = order || !q ? [] : t.rows.filter((r) => amountIn(r.cells[q]))
  /** The columns nearly every line with an amount fills, and the ones that number the lines or give their marks. */
  const always = t.headers.filter((h) => h !== q && withAmount.length >= 5 && withAmount.filter((r) => r.cells[h]).length >= 0.9 * withAmount.length)
  const numbered = order ? undefined : t.headers.find((h) => numbersItsLines(t, h))
  const aNote = (cells: Record<string, string>) => always.filter((h) => !cells[h]).length > always.length / 2 || (!!numbered && !!marked && always.includes(marked) && !cells[numbered] && !cells[marked])
  // A second source named beside a line is no choice between lines, unless what it names is a line of this list too. Then the
  // first of the two goes in and the later one is asked about; on a board with places of their own, both do.
  const REMARK = /comment|note|remark/i, own = (r: { cells: Record<string, string> }, h: string) => otherSource(r.cells[h], naming.includes(h))?.before ?? r.cells[h] ?? ''
  const rivals = new Map<number, number>(), second: string[] = []
  if (!order) {
    const bought = roleCols('part_number', 'manufacturer_part_number', 'supplier_part_number'), key = (c: string | undefined) => told(c).toUpperCase(), at = new Map<string, typeof t.rows>()
    for (const r of t.rows) for (const c of bought) { const k = key(r.cells[c]); if (k.length >= 4 && /\d/.test(k)) at.set(k, [...(at.get(k) ?? []), r]) }
    const placed = (r: typeof t.rows[number]) => (marked ? designators(r.cells[marked]) : [])
    for (const r of t.rows) {
      const named = t.headers.filter((h) => naming.includes(h) || REMARK.test(h)).flatMap((h) => { const s = otherSource(r.cells[h], naming.includes(h)); return s ? [s.named] : [] })
      if (!named.length) continue
      second.push(`${r.row}`)
      for (const x of named.flatMap((s) => s.replace(/https?:\S+/g, ' ').split(/[\s,;()]+/)).flatMap((w) => at.get(w.toUpperCase()) ?? [])) {
        const mine = placed(r), its = placed(x)
        if (x.row !== r.row && !(mine.length && its.length && !mine.some((m) => its.includes(m)))) rivals.set(Math.max(x.row, r.row), Math.min(x.row, r.row))
      }
    }
  }
  // What does not look like the other rows, with the reader's view of each: the person says which are parts (odd.ts).
  const odd: OddRow[] = [], saidNot: string[] = [], saidPart: string[] = [], moneyOnly: number[] = [], kept: typeof t.rows = []
  const ask = (r: { row: number; cells: Record<string, string> }, part: boolean, why: string) => {
    if (order || odd.some((x) => x.row === r.row)) return
    const name = called(r.cells).split('\n')[0], n = q ? (r.cells[q] ?? '').trim() : ''
    odd.push({ row: r.row, part, why, says: `${name.length > 60 ? `${name.slice(0, 57)}...` : name}${n && !noneHere(n) ? `, amount ${n}` : ''}` })
  }
  let options = 0
  let sum = 0, since = 0
  const ownTotals: Array<{ row: number; n: number; sum: number }> = []
  const lastAmount = withAmount.length ? withAmount[withAmount.length - 1].row : Infinity
  /** Marks on most rows ("R1, R2"), and a word where a part is on no drawing ("Nut"): there the word is what it is called. */
  const wordy = !order && marked && /^(parts?|components?|items?)$/i.test(marked.trim()) && marksShare(t, marked) >= 0.6 ? (cells: Record<string, string>) => { const v = told(cells[marked]); return /\p{L}\p{Ll}{2}/u.test(v) && !/\d/.test(v) ? v : '' } : () => ''
  // A name with nothing beside it, where the titles have a column of their own, is a part whose amount was left out.
  const alone = new Set((order ? [] : t.lone ?? []).map((r) => r.row)), bare = new Set((order ? [] : t.bare ?? []).map((r) => r.row))
  // Wherever its one cell stands, it is what the row is called.
  const asNamed = (r: Row): Row => ({ ...r, cells: { ...Object.fromEntries(t.headers.map((h) => [h, ''])), [naming[0] ?? codes[0] ?? first]: t.headers.map((h) => r.cells[h]).find(Boolean) ?? '' } })
  for (const r of alone.size + bare.size ? [...t.rows, ...(t.lone ?? []), ...(t.bare ?? []).map(asNamed)].sort((a, b) => a.row - b.row) : t.rows) {
    if (r.section !== lastSection) { lastSection = r.section; current = r.section }
    if (r.row === whole) continue
    let head: Made | null = null
    let empty: { n: number; of: number; said: string } | null = null
    if (!order) {
      const name = many?.names?.get(r.row) ?? called(r.cells), at = `row ${r.row}${name ? ` (${name})` : ''}`
      const itself = made?.is(r.row), view = made?.odd.get(r.row)
      if (view) ask(r, decided.get(r.row) ?? view.part, decided.has(r.row) ? 'as you said' : view.why)
      if (steps.has(r.row) && !(weighs && weighsKg(r.cells[weighs], roles[weighs].value))) {
        if (work.has(r.row) && !((priceIn(r.cells, 1) ?? 0) > 0)) { done.push(at); continue }
        // With no weight and no cost, nothing but its class says it is a part: it changes no total either way, so the step it is numbered as wins.
        const costs = (priceIn(r.cells, 1) ?? 0) > 0
        ask(r, decided.get(r.row) ?? (costs && !beginsWork(name)), decided.has(r.row) ? 'as you said' : `the list numbers it as a step of the work and files it as a part, and gives it no weight${costs ? '' : ' and no cost'}`)
      }
      if (itself) { (!itself.left ? heads : itself.n === 0 ? zero : off).push(at); continue }
      if (view && q && amountIn(r.cells[q])?.n === 0) { zero.push(at); continue }
      head = made?.of(r.row) ?? null
      if (made) current = head ? many?.names?.get(head.row) ?? (called(rowOf.get(head.row)!.cells) || r.section) : r.section
      if (head?.left) { off.push(`${at}, inside row ${head.row}, which is left out`); continue }
      const not = notFitted(t, r.cells, naming, marked, codes.filter((c) => c !== marked))
      if (not?.how === 'off') { off.push(`row ${r.row} ("${not.said}")`); continue }
      if (not?.how === 'some') empty = not
      if (r.section && isLeftOff(r.section)) { off.push(`row ${r.row}${name ? ` (${name})` : ''}, under "${r.section}"`); continue }
      if (not?.how === 'maybe' && !decided.has(r.row)) { maybeOff.push(`row ${r.row} ("${not.said}")`); ask(r, false, 'it says it is not fitted, and gives an amount') }
      // A number alone on its row that is how many lines stand above it, or their amounts added up: the list counting itself.
      const only = t.headers.filter((h) => r.cells[h]), bare = only.length === 1 && only[0] !== q ? toNumber(r.cells[only[0]]) : null
      if (bare !== null && (bare === out.lines.length - since || bare === out.lines.length || Math.abs(bare - sum) < 1e-9)) { totals.push(r.row); since = out.lines.length; continue }
      // Words in brackets with a row to themselves ("(Incl. board, wiring and thermistors)") go on about the line above.
      if (only.length === 1 && /^\([\s\S]*\)$/.test(r.cells[only[0]].trim())) { beside.push(at); continue }
      // Under the list's own total, past the last amount: who approved it and when, never a part.
      if (totals.length && r.row > lastAmount && !(q && amountIn(r.cells[q]))) { beside.push(at); continue }
      if (name && naming.some((h) => A_DOCUMENT.test(told(r.cells[h])))) { beside.push(at); sum += q ? amountIn(r.cells[q])?.n ?? 0 : 0; continue }
      const n = q ? amountIn(r.cells[q])?.n ?? null : null
      // An amount that is every one above it added up, on a row with no name on a list whose other rows all have one, or with no mark or number where every part has one: the list's own total.
      if (n !== null && out.lines.length >= 5 && Math.abs(n - sum) < 1e-9 && (!name ? !nameless.length : !codes.some((c) => told(r.cells[c])) && [marked, part].some((h) => h && always.includes(h)))) { totals.push(r.row); continue }
      sum += n ?? 0
      // As the person said of a row that does not look like the others.
      if (name && decided.has(r.row)) {
        const yes = decided.get(r.row)!
        ;(yes ? saidPart : saidNot).push(at)
        ask(r, yes, 'as you said')
        if (!yes) continue
      }
    }
    const isPart = !order && decided.get(r.row) === true
    // A name alone, as a title would stand, with no line under it: a code or a size ("608ZZ", "M3") is likely a part.
    if (bare.has(r.row) && !isPart) {
      const name = called(r.cells)
      if (!name || !countable) continue
      ask(r, /\d/.test(name), 'a name with nothing beside it, and no line under it as a title has')
      if (!/\d/.test(name)) continue
      unknown.push(`row ${r.row}`)
    }
    const counted = d ? designators(r.cells[d]).length : 0
    // "2x", "4 pcs" and "1.5 m" are amounts with their word beside them (an order is read as it was).
    const amountSaid = q && !order ? amountIn(r.cells[q]) : null
    const given = q ? (order ? toNumber(r.cells[q]) : amountSaid?.n ?? null) : counted > 0 ? counted : null
    // Of 18 places 7 are left empty, so 11 go in. An amount that is 11 already is left as it is, and any other is asked to be checked.
    const unfitted = empty && given === empty.of ? empty.n : 0, qty = given === null ? null : given - unfitted
    if (unfitted) someEmpty.push(`row ${r.row} (${given} less ${unfitted}, so ${qty})`)
    else if (empty && given !== empty.of - empty.n) maybeOff.push(`row ${r.row} ("${empty.said}")`)
    const cell = q ? (r.cells[q] ?? '').trim() : ''
    if (qty === null) {
      const head = (r.cells[first] ?? '').trim()
      const rest = t.headers.slice(1).map((h) => (r.cells[h] ?? '').trim()).filter(Boolean)
      if (/^[A-Z][A-Z0-9 &/-]{2,}$/.test(head) && /[A-Z]{3}/.test(head) && rest.every((v) => toNumber(v) !== null)) { current = head; continue }
      // A part whose amount the file does not give ("TBD", "see drawing", a blank) is still a part of the product. It is
      // kept with no amount, so that the product and every report name it as not counted, and never dropped or made 0 or 1
      // (T6-closed-file-3.md). What is no part of this product is left out, and named here.
      if (order || !countable || (q && cell === q) || !t.headers.some((h) => told(r.cells[h]))) continue
      const at = `row ${r.row}`, name = called(r.cells), words = q && !noneHere(cell)
      if (!name) {
        if (t.headers.some((h) => OWN_TOTAL.test((r.cells[h] ?? '').trim()))) totals.push(r.row)
        else if (words || (marked && told(r.cells[marked]))) nameNone.push(`${at}${cell ? ` ("${cell}")` : ''}`)
        // Money and nothing else ("$6.700" under the prices): a total with no word beside it, and no part.
        else if (t.headers.some((h) => (toNumber(r.cells[h]) ?? 0) !== 0) && t.headers.every((h) => !told(r.cells[h]) || toNumber(r.cells[h]) !== null)) moneyOnly.push(r.row)
        else if (t.headers.some((h) => told(r.cells[h]) && toNumber(r.cells[h]) === null)) nameNone.push(at)
        continue
      }
      if (/^(none|nil)\.?$/i.test(cell)) { zero.push(at); continue }
      // Its own number and its own name, as every part here has: a part whose amount was left out, however little else it says.
      const itself = !!part && codeOf(r.cells[part]) !== '' && naming.some((h) => told(r.cells[h]))
      // A whole sentence with a row to itself ("Screw amounts are for one build, with a few to spare") is a remark on the list.
      const sentence = alone.has(r.row) && name.split(/\s+/).length >= 9
      if (!words && !isPart && !itself && !bare.has(r.row) && (sentence || (!alone.has(r.row) && aNote(r.cells)))) {
        if (isCharge(name)) nameOnly.push(`${at} (${name})`)
        else { beside.push(`${at} (${name.length > 60 ? `${name.slice(0, 57)}...` : name})`); ask(r, false, sentence ? 'a sentence with nothing beside it' : 'it gives no amount, and lacks most of what the other rows fill in') }
        continue
      }
      if (!words && !isPart && others.some((h) => (amountIn(r.cells[h])?.n ?? 0) > 0)) { elsewhere.push(`${at} (${name})`); continue }
      if (!words && !isPart && !bare.has(r.row) && (NO_PART.test(name) || isCharge(name) || !alone.has(r.row) && !codes.some((c) => told(r.cells[c])) && !t.headers.some((h) => !naming.includes(h) && h !== q && told(r.cells[h]) && toNumber(r.cells[h]) === null))) {
        nameOnly.push(`${at} (${name})`)
        if (!NO_PART.test(name) && !isCharge(name)) ask(r, false, 'it has a name and nothing else')
        continue
      }
      // A name alone among the names, where titles have a column of their own.
      if (alone.has(r.row) && !isPart && !words) ELSEWHERE.test(called(r.cells)) ? ask(r, false, 'it says its parts are on another list, and nothing is beside it') : ask(r, !(r as { apart?: boolean }).apart, 'a name with nothing beside it')
      if (!bare.has(r.row) || isPart) unknown.push(`${at}${words ? ` ("${cell}")` : ''}`)
    }
    if (!order && qty !== null && qty < 0) { below.push(`row ${r.row}`); continue }
    // The list's own total row ("Total", 167) is not a part.
    if (!order && t.headers.some((h) => OWN_TOTAL.test((r.cells[h] ?? '').trim()))) { totals.push(r.row); if (q && qty !== null) { sum -= given!; ownTotals.push({ row: r.row, n: given!, sum }) } continue }
    if (d && qty !== null) byDesignator++
    // C2.12: a name ending in a unit on its own ("2020 Aluminum extrusion mm", not "M3 bolt 8mm") gives the quantity a
    // length: kept with its unit, never counted as parts (the contact printer, held-out batch 5).
    const nameCol = column(roles, 'name') ?? column(roles, 'description')
    // Its own Unit column comes first: 0.8 m of cable is a length, never 0.8 pieces.
    // Words under "Unit" that are no unit ("unknown", "Motor and driver pair") leave the amount a count.
    const unitCell = unitCol ? told(r.cells[unitCol]) : '', inWords = !saysUnit(unitCell) && !/\d/.test(unitCell) && (unitCell.match(/\p{L}{2,}/gu) ?? []).length >= 2
    const said = plainUnit((inWords ? '' : unitCell) || (amountSaid?.unit ?? ''))
    const lengthUnit = nameCol && !said ? /(?:^|\s)[A-Za-z][\w-]*,?\s+([mM][mM]|[cC][mM]|m|metres|meters|ft|inch|inches)\s*$/.exec(r.cells[nameCol] ?? '')?.[1] : undefined
    // Inside an assembly: how many of the assembly the product takes, where the amount is for one of it.
    const mult = (m ? toNumber(r.cells[m]) ?? 1 : 1) * (made?.timesFor(r.row) ?? 1)
    let price = p ? toNumber(r.cells[p]) : null
    const ref = `${file} row ${r.row}`
    const lineTotal = ext ? toNumber(r.cells[ext]) : null
    if (given !== null && lineTotal !== null && price !== null && [given, given * mult, qty!, qty! * mult].every((n) => Math.abs(n * price! - lineTotal) >= 0.011)) untied.push(`row ${r.row}`)
    if (given !== null && lineTotal !== null && !p && !m && given > 0) {
      // A list whose total is every row added up gives each row's cost for all of it in the product, whatever its amount is for.
      price = Number((lineTotal / given / (onTop ? mult : 1)).toPrecision(12)); worked.push(ref)
    }
    if (!order && qty === 0) zero.push(`row ${r.row}`)
    if (!order && price !== null && price < 0) { credit.push(`row ${r.row}`); price = null }
    const line: Line = { ref, fields: { ...(qty === null ? {} : { quantity: qty }), multiplier: mult, ...(qty === null ? {} : { purchase_units: qty * mult }) } }
    if (lengthUnit && qty === null) line.fields.quantity_unit = lengthUnit.toLowerCase()
    else if (lengthUnit) { line.fields.quantity_unit = lengthUnit.toLowerCase(); lengths.push(`${ref} (${qty} ${lengthUnit.toLowerCase()})`) }
    const measured = said !== '' && !isPiece(said) && !saysPieces(said) && !/^(no|nos|pce|pces|x|-)\.?$/i.test(said)
    if (measured) { line.fields.quantity_unit = said; if (qty !== null) lengths.push(`${ref} (${qty} ${said})`) }
    if (part && (order || r.cells[part])) line.fields.part_number = r.cells[part]
    if (d) line.fields.reference_designators = r.cells[d]
    // What goes straight into the product itself is in no group.
    if (head) { line.fields.into = head.ref; line.fields.group = current ?? head.name; groups.add(current ?? head.name) }
    else if (g) { const into = product.has(r.cells[g].toLowerCase()) ? '' : r.cells[g]; line.fields.group = into; groups.add(into) }
    else if (current) { line.fields.group = current; groups.add(current) }
    if (price !== null) { line.fields.unit_price = price; if (qty !== null) amount += qty * mult * price }
    for (const c of texts) line.fields[roles[c].value] = r.cells[c]
    if (made_of && told(r.cells[made_of])) line.fields.material = told(r.cells[made_of])
    const kg = weighs && !measured ? weighsKg(r.cells[weighs], roles[weighs].value) : null
    if (kg) line.fields.weighs_kg = Number(kg)
    // A part of several materials: each with its share of what one weighs. One material is the part's own, as from a column for it.
    const several = order || !materialSets(t).length ? null : madeOfSeveral(t, r.cells)
    if (several?.of.length === 1) line.fields.material = several.of[0].material
    else if (several && several.of.length > 1) {
      if (kg && several.of.every((x) => x.share)) line.mix = several.of.map((x) => ({ material: x.material, share: x.share! }))
      else { line.fields.material = several.of.map((x) => x.material).join(' and '); mixNot.push(`row ${r.row}`) }
    }
    if (several?.kg && kg && qty !== null && qty > 0 && [1, qty].every((n) => Math.abs(several.kg! - n * Number(kg)) > 0.05 * n * Number(kg))) mixOff.push(`row ${r.row}`)
    const word = wordy(r.cells)
    if (word) { const more = told(line.fields.description) || told(line.fields.name); if (more) line.fields.details = more; line.fields.name = word; delete line.fields.description; delete line.fields.reference_designators }
    if (!word && madeOf && line.fields.description !== undefined) { if (told(line.fields.description)) line.fields.details = line.fields.description; delete line.fields.description }
    // Called by its name: what its description adds is kept beside it, and is not what it is called.
    if (!word && lead && told(line.fields.name) && line.fields.description !== undefined) { if (told(line.fields.description)) line.fields.details = line.fields.description; delete line.fields.description }
    if (!order) {
      const at = `row ${r.row}`, text = naming.map((h) => r.cells[h] ?? '')
      if (cell && qty !== null && plainly(cell).changed) readAs.push(`${at} ("${cell}" as ${given})`)
      const charge = [...naming, ...codes].find((h) => isCharge(told(r.cells[h])))
      // On a sheet of made parts, a tool kit's tools are what the kit is made of (LulzBot's), and no tools of the maker's.
      const inKit = !!many && many.headOf(r.row) !== null
      const sort = [r.section, ...sorts.map((h) => r.cells[h])].find((x) => { const g = groupOut(x); return g && !(inKit && g === 'tools') }), remark = [...naming, ...remarks].flatMap((h) => (r.cells[h] ?? '').split(/[.\n](?=\s|$)/)).map((x) => x.trim())
      const onBoard = onTheBoard(t, r.cells, naming, marked, codes)
      const leave = remark.find(saysLeaveOut), some = remark.find((x) => SOME_BUILDS.test(x))
      if (isPart) { /* settled by the person: neither flagged nor asked about in another way */ }
      else if (qty === 0) { /* none of it goes in, and that is said on the reading */ }
      else if (charge) ask(r, false, 'a charge by its name, and not a part')
      // A drawing's own name for a part with a place on the board ("PWR_JACK_UNI_MILLING") is no work.
      else if (naming.some((h) => isWork(told(r.cells[h])) && !(marked && told(r.cells[marked]) && /_/.test(r.cells[h])))) ask(r, false, 'work done on a part by its name, and not a part of its own')
      else if (HOURS.test(said)) ask(r, false, `its amount is in ${said.toLowerCase()}, as work or hire is`)
      // A list that weighs its parts weighs none of the tools: a brake's calliper is a part of the car.
      else if (!inKit && !(kg && mostWeighed) && naming.some((h) => isTool(r.cells[h]))) ask(r, false, 'a tool by its name, used to make the product and not in it')
      else if (sort) ask(r, false, `the list files it under "${sort}"`)
      else if (leave) ask(r, false, `a remark beside it says "${leave.length > 80 ? `${leave.slice(0, 77)}...` : leave}"`)
      else if (some) ask(r, !/\boption only\b/i.test(some), `it is for some builds only: "${some.length > 80 ? `${some.slice(0, 77)}...` : some}"`)
      else if (naming.some((h) => IN_ITS_PLACE.test(told(r.cells[h])))) ask(r, false, 'it says it goes in the place of another line')
      else if (onBoard) { shapes.push(at); ask(r, false, onBoard === 'printed' ? 'a logo or a sign printed on the board by its name, with no part number' : 'a shape on the board itself by its name, with no part number') }
      else if (rivals.has(r.row)) ask(r, false, `it and row ${rivals.get(r.row)} are given as alternatives, and one of the two goes in`)
      else if (text.some((x) => OPTIONAL.test(x)) || t.headers.some((h) => (naming.includes(h) || REMARK.test(h)) && A_CHOICE.test(own(r, h)) && !OR_SIMILAR.test(own(r, h)))) {
        choices.push(`${at} (${called(r.cells).split('\n')[0]})`)
        const optional = text.some((x) => OPTIONAL.test(x)), other = t.headers.some((h) => /\balternatives?\b/i.test(own(r, h))), option = t.headers.some((h) => /^(option|variant) [a-z0-9]\b/i.test(r.cells[h] ?? ''))
        // Of "Option A" and "Option B" one goes in: the first is taken, the person says if it is another.
        ask(r, optional || !(other || (option && options > 0)), optional ? 'it says it is optional' : 'it says it is one of two choices')
        if (option) options++
      }
      kept.push(r)
      if (text.some((x) => TWO_IN_ONE.test(x))) twoInOne.push(`${at} ("${text.find((x) => TWO_IN_ONE.test(x))!.split('\n')[0]}")`)
      const n = q && marked && given !== null && !said ? placesIn(r.cells[marked]) : null
      if (n !== null) places.push({ said: `${at} (${given} for ${n} place${n === 1 ? '' : 's'})`, ties: n === given })
    }
    if (!order && !partName(line.fields)) {
      // No name, description or number in this row: its marks on the drawing, or its maker's or seller's number, say which
      // part it is. With none of them either, the person is asked.
      for (const role of ['reference_designators', 'manufacturer_part_number', 'supplier_part_number']) {
        const c = column(roles, role)
        if (c && told(r.cells[c])) line.fields[role] = r.cells[c]
      }
      const word2 = partName(line.fields) ? '' : spare.map((h) => told(r.cells[h])).find(Boolean) ?? ''
      if (word2) { line.fields.name = word2; byOther.push(`row ${r.row} (${word2})`) }
      if (!partName(line.fields)) nameless.push({ line, row: r.row, others: t.headers.filter((h) => told(r.cells[h]) && h !== q && h !== m && h !== p && h !== ext).map((h) => `${h}: ${r.cells[h]}`) })
    }
    if (!lengthUnit && !measured && qty !== null) units += qty * mult
    out.lines.push(line)
    const size = packSize(...texts.map((c) => r.cells[c]))
    if (size && size > 1 && qty !== null && (order || !isMeasure(String(line.fields.quantity_unit ?? '')))) {
      packs.push({ ref, size })
      line.fields.pack_size = size
    }
  }
  if (!order) {
    // A row without the number that nearly every other row has, or without a name and most of the rest.
    const has = (r: { cells: Record<string, string> }, hs: string[]) => hs.some((h) => told(r.cells[h])), most = (hs: string[]) => hs.length > 0 && kept.length >= 5 && kept.filter((r) => has(r, hs)).length >= 0.9 * kept.length
    const open = kept.filter((r) => !decided.has(r.row) && !nameless.some((x) => x.row === r.row))
    // On a list that weighs its parts, a row with a weight of its own is one, numbered or not.
    if (most(codes)) for (const r of open) if (!has(r, codes) && !(mostWeighed && weighsKg(r.cells[weighs!], roles[weighs!].value))) ask(r, true, `it has no ${codes.some((c) => c !== marked) ? 'part number' : 'mark'}, and nearly every other row has one`)
    if (most(naming)) for (const r of open) if (!has(r, naming) && aNote(r.cells)) ask(r, true, 'it has no name, and lacks most of what the other rows fill in')
  }
  // A column headed "Part" may hold names ("M4 x 12 screw"). A number on two rows is one part twice; a name on two rows does
  // not say so, and they stay two lines, told apart by their rows (T6-closed-file-5.md).
  if (!order && part && /^\s*part\s*$/i.test(part)) {
    const said = out.lines.filter((l) => l.fields.part_number), of = (l: Line) => String(l.fields.part_number).trim().toLowerCase()
    if (said.filter((l) => /\p{L}\p{Ll}{2}/u.test(String(l.fields.part_number))).length >= 0.6 * said.length) {
      for (const l of said.filter((x) => said.some((y) => y !== x && of(y) === of(x)))) {
        if (!told(l.fields.name)) l.fields.name = l.fields.part_number
        delete l.fields.part_number
      }
    }
  }
  // One number on lines of different names. A number that only says which sort of thing it is (a standard, a value, "NEED") does not
  // make them one part; and stock cut to two lengths is two parts of one number.
  const plainName = (x: unknown) => told(x).toLowerCase().replace(/ohms?\b|[^\p{L}\p{N}.]|(?<=\d[kmg]?)[rω]$/gu, '')
  /** The numbers of the lines that say this: words said of several numbers ("Resistor") do not tell that two lines are one part. */
  const saidOf = new Map<string, Set<string>>()
  if (!order) for (const l of out.lines) for (const f of ['name', 'description']) { const k = `${f}|${plainName(l.fields[f])}`; saidOf.set(k, (saidOf.get(k) ?? new Set()).add(codeOf(l.fields.part_number).toLowerCase())) }
  /** Two lines are one part by their words when a name or description that only their number has is on both, or begins the other's
   *  ("Grid plate", "Grid plate - Maker"), or when neither the names nor the descriptions differ. */
  const alike = (a: Line, b: Line) => {
    const same = ['name', 'description'].map((f) => { const x = plainName(a.fields[f]), y = plainName(b.fields[f]); return !x || !y ? null : { yes: x.startsWith(y) || y.startsWith(x), own: [x, y].every((v) => saidOf.get(`${f}|${v}`)!.size === 1) } })
    return same.some((x) => x?.yes && x.own) || !same.some((x) => x && !x.yes)
  }
  const oneNumber = () => { const by = new Map<string, Line[]>(); if (!order) for (const l of out.lines) { const k = codeOf(l.fields.part_number).toLowerCase(); if (k) by.set(`${k}|${l.fields.cut_length ?? ''}`, [...(by.get(`${k}|${l.fields.cut_length ?? ''}`) ?? []), l]) } return [...by.values()].filter((ls) => ls.length > 1) }
  const rowsOf = (ls: Line[]) => `rows ${ls.map((l) => l.ref.match(/row (\d+)$/)?.[1]).join(', ')} (${codeOf(ls[0].fields.part_number)})`
  const cut = order ? null : cutLength(t), cutTo = (l: Line) => { const v = cut ? told(t.rows.find((r) => `${file} row ${r.row}` === l.ref)?.cells[cut.h]) : ''; return v && cut!.unit && /^[\d.,]+$/.test(v) ? `${v} ${cut!.unit}` : v }
  const shares: string[] = [], cuts: string[] = []
  for (const ls of oneNumber()) {
    if (namesASort(codeOf(ls[0].fields.part_number)) && ls.some((l) => !alike(ls[0], l))) { shares.push(rowsOf(ls)); ls.forEach((l) => delete l.fields.part_number); continue }
    const at = cut ? ls.map(cutTo) : []
    if (new Set(at.filter(Boolean)).size > 1) { cuts.push(rowsOf(ls)); ls.forEach((l, i) => { if (at[i]) l.fields.cut_length = at[i] }) }
  }
  // Two lines with no part number and one name between them ("2u2" twice, in two sizes) are two parts: their marks, where
  // the list has them, tell the person which is which.
  const marks = order ? undefined : column(roles, 'reference_designators')
  if (marks) for (const l of sameName(out.lines)) { const v = t.rows.find((r) => `${file} row ${r.row}` === l.ref)?.cells[marks]; if (told(v)) l.fields.reference_designators = v! }
  out.totals.units = Math.round(units * 1e6) / 1e6
  const long = /\b(mm|cm|dm|m|met(re|er)s?|mtrs?|in|inch(es)?|ft|feet|foot|yd|yards?)\)$/i
  if (lengths.length) (out.notes ??= []).push(unitCol || !lengths.every((x) => long.test(x))
    ? `${lengths.length} line${lengths.length > 1 ? 's are' : ' is'} in ${lengths.length > 1 ? 'their' : 'its'} own unit, so not in the count of parts: ${lengths.join(', ')}`
    : `${lengths.length} line${lengths.length > 1 ? 's give' : ' gives'} a length, not a count, and ${lengths.length > 1 ? 'are' : 'is'} not counted as parts: ${lengths.join(', ')}`)
  if (byDesignator) (out.notes ??= []).push(`no quantity column: ${byDesignator} line${byDesignator > 1 ? 's' : ''} counted one part for each reference designator in "${d}"`)
  if (p || worked.length) out.totals.amount = cents(amount)
  if (worked.length) (out.notes ??= []).push(`no column gives the price of one: worked out as "${ext}" over the quantity on ${worked.length} line${worked.length > 1 ? 's' : ''}`)
  if (second.length) (out.notes ??= []).push(`a remark names another maker, seller or part that could be bought instead, and what the line itself names is counted: ${rowsSaid(second.map((x) => `row ${x}`))}`)
  if (byOther.length) (out.notes ??= []).push(`no name in its own column, so called by the words beside it: ${byOther.length > 30 ? rowsSaid(byOther.map((x) => x.replace(/ \([\s\S]*$/, ''))) : byOther.join(', ')}`)
  if (!order && t.beside) out.flags.push({ code: 'side_by_side', text: `two lists stand side by side on this sheet, and only the one on the left is read: "${t.beside}" is the amount of the other. Put one under the other, and drop the file again` })
  if (!order && t.runOn) {
    const by = [...new Set(t.runOn.map((x) => x.to))].map((to) => ({ to, rows: t.runOn!.filter((x) => x.to === to).map((x) => x.row) })), money = t.runOn.filter((x) => x.money).map((x) => `row ${x.row}`)
    ;(out.notes ??= []).push(`only more places of the line above, so read with it and not as a part: ${by.map((x) => `row${x.rows.length > 1 ? 's' : ''} ${x.rows.join(', ')} with row ${x.to}`).join('; ')}`)
    if (money.length) out.notes.push(`figures beside places that only go on from the line above are not used: ${rowsSaid(money)}`)
  }
  if (saidNot.length) (out.notes ??= []).push(`left out, as the person said: ${saidNot.join(', ')}`)
  if (saidPart.length) (out.notes ??= []).push(`a part, as the person said: ${saidPart.join(', ')}`)
  if (moneyOnly.length) (out.notes ??= []).push(`left out, amounts of money with no name and no quantity, as a total is: row${moneyOnly.length > 1 ? 's' : ''} ${moneyOnly.join(', ')}`)
  if (totals.length) (out.notes ??= []).push(`left out, a total and not a part: row${totals.length > 1 ? 's' : ''} ${totals.join(', ')}`)
  if (zero.length) out.flags.push({ code: 'zero_quantity', text: order ? `a quantity of 0, so nothing is counted, on ${zero.join(', ')}` : `a quantity of 0, so not a part of this product, on ${rowsSaid(zero)}` })
  // Levels that do not say which part is inside which are named; ones that do are said by the lines they put together.
  if (levelled && 'problem' in levelled) out.flags.push({ code: 'levels', text: levelsSaid(t)!.replace(/\.$/, '') })
  if (!order && !countable && (q ?? d)) {
    const names = t.rows.filter((r) => called(r.cells)).length
    out.flags.push({ code: 'no_amounts', text: `"${q ?? d}" has no amount on any row, so nothing is read from this list${names ? `: it names ${names} part${names === 1 ? '' : 's'}, with no amount for any of them` : ''}` })
  }
  const say = (code: string, text: string, rows: string[]) => { if (rows.length) out.flags.push({ code, text: `${text}, on ${rows.length > 30 ? rowsSaid(rows.map((x) => x.replace(/ \([\s\S]*$/, ''))) : rows.join(', ')}` }) }
  say('not_fitted', 'marked as not fitted, so left out of the product', off)
  say('some_not_fitted', 'some of its places are marked as not fitted, so those are not counted', someEmpty)
  say('maybe_not_fitted', 'said to be not fitted, yet given with an amount, so counted: check it', maybeOff)
  say('made_of', `made of the lines ${byNumber ? 'numbered' : 'listed'} under it, so counted by those and not as a part beside them`, heads)
  if (done.length) (out.notes ??= []).push(`left out, a step of the work and not a part, with no weight and no cost: ${rowsSaid(done.map((x) => x.replace(/ \([\s\S]*$/, '')))}`)
  const mixed = out.lines.filter((l) => l.mix).length
  if (mixed) (out.notes ??= []).push(`${mixed} part${mixed === 1 ? ' is' : 's are'} of several materials, so counted by each material's share of the weight`)
  say('materials_apart', 'its materials do not come to what it weighs, so their shares are used on its own weight: check it', mixOff)
  say('materials_no_share', 'several materials with no weight for each, so read as the first of them: say how much of each if it matters', mixNot)
  say('beside', 'a note, a document or words beside the list and not a line of it, so left out', beside)
  say('read_as', 'an amount written with a sign round it or added up in its cell, read as a plain number: check it', readAs)
  say('two_in_one', 'two parts named in one place, and counted as one line: check it', twoInOne)
  say('choice', 'said to be optional or one of two choices, and counted: set the one not used to 0', choices)
  // The list's own total against its lines: a total that stops short, or a line read wrong, shows here.
  const tot = ownTotals[ownTotals.length - 1], before = ownTotals[ownTotals.length - 2]?.sum ?? 0, shown = (x: number) => (Math.round(x * 1e6) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 6 })
  if (tot && tot.n > 1 && tot.sum === sum && [sum, sum - before].every((x) => Math.abs(tot.n - x) > 1e-6)) out.flags.push({ code: 'total_off', text: `the list's own total on row ${tot.row} says ${shown(tot.n)}, and the lines above it come to ${shown(sum)}: the lines are used, check them` })
  // One number on lines of different names: the list says they are one part, so they are read as one, and the person is told.
  say('one_number', 'one part number on parts of different names, so read as one part with one weight and one price: check it', oneNumber().filter((ls) => ls.some((l) => !alike(ls[0], l))).map(rowsOf))
  const kinds = order ? undefined : t.headers.find((h) => roles[h]?.value !== 'part_number' && onlyAKind(t, h))
  if (kinds) (out.notes ??= []).push(`"${kinds}" says what kind of part a line is, or its value, and not which one, so it is not used as the part number`)
  if (shares.length) (out.notes ??= []).push(`a standard, a value or a word in place of a part number, which different parts share, so each line stays a part of its own: ${shares.join(', ')}`)
  if (cuts.length) (out.notes ??= []).push(`one number cut to different lengths by "${cut!.h}", so each length is a part of its own: ${cuts.join(', ')}`)
  say('on_the_board', 'a shape on the board itself by its name, with no part number, and counted as a part: check it', shapes)
  // Where the amount is the number of places on most lines, a line where it is not is a slip in one or the other.
  const apart = places.filter((x) => !x.ties)
  if (apart.length <= places.length / 4) say('places_do_not_tie', 'the amount is not the number of places the line names, and the amount is used: check it', apart.map((x) => x.said))
  if (!order && t.titles?.some((x) => x.rows > 0 && !NO_PART.test(x.text)) && !g) (out.notes ??= []).push(`read as the title of the lines below it, not as a part: ${t.titles.filter((x) => x.rows > 0 && !NO_PART.test(x.text)).map((x) => `row ${x.row} (${x.text})`).join(', ')}`)
  const untitled = order ? [] : [...(t.titles ?? []).filter((x) => x.rows === 0 && !bare.has(x.row)).map((x) => `row ${x.row} (${x.text})`), ...(t.loose ?? []).map((x) => `row ${x}`)]
  if (untitled.length) (out.notes ??= []).push(`one cell filled and no amount, so read as words for the lines beside it and not as a part: ${untitled.length > 30 ? rowsSaid(untitled.map((x) => x.replace(/ \([\s\S]*$/, ''))) : untitled.join(', ')}`)
  if (!order && t.lists) {
    const listOf = (l: Line) => listAt(t, Number(/row (\d+)$/.exec(l.ref)![1]))
    const by = t.lists.map((x) => out.lines.filter((l) => listOf(l) === x.title)), names = by.map((ls) => new Set(ls.map((l) => partName(l.fields).toLowerCase())))
    // Two versions of one product share parts; two boards of one product share few.
    const shared = Math.max(...by.slice(1).map((ls, i) => ls.filter((l) => names[0].has(partName(l.fields).toLowerCase())).length / Math.max(Math.min(ls.length, by[0].length), 1)), 0)
    // The first list and those that share few parts with it go in together; another version of it, its alternatives and a
    // list of tools do not.
    const goes = t.lists.filter((x, i) => i === 0 || (by[i].length > 0 && !/\b(tools?|alternatives?|spares?|spare parts|optional|herramientas|ferramentas|werkzeug)\b/i.test(x.title) &&
      by[i].filter((l) => names[0].has(partName(l.fields).toLowerCase())).length / Math.max(Math.min(by[i].length, by[0].length), 1) < 0.25)), all = goes.length === t.lists.length
    if (by.filter((ls) => ls.length).length > 1) {
      for (const l of out.lines) l.fields.list = listOf(l)
      out.questions.push({
        code: LISTS,
        text: `This sheet holds ${t.lists.length} lists, each with its own headings: ${t.lists.map((x, i) => `"${x.title}" (${by[i].length} lines)`).join(', ')}. Do they all go into one product, or is it one of them?`,
        covers: [file],
        proposed: goes.length > 1 && !all ? goes.map((x) => x.title).join(' + ') : shared >= 0.25 || !all ? t.lists[0].title : ALL_LISTS,
        reason: goes.length > 1 && !all ? `the others hold the same parts again, or tools or alternatives by their title. Type "${ALL_LISTS}" to count every list together, or the titles that go in, with " + " between them` : shared >= 0.25 ? `they share parts, as two versions of one product do. Type "${ALL_LISTS}" to count them together, or another list's title to read that one` : `they share few parts, as the boards of one product do. Type a list's title to read that one alone`,
      })
    }
  }
  if (below.length) out.flags.push({ code: 'below_zero', text: `a quantity below 0, so the line is left out, on ${below.join(', ')}` })
  if (unknown.length) out.flags.push({ code: 'no_quantity', text: `no amount in the file, so kept in the product as not known, and not counted, on ${unknown.join(', ')}` })
  if (elsewhere.length) out.flags.push({ code: 'other_product', text: `blank here while another column gives a number, so left out as not in this product, on ${elsewhere.join(', ')}` })
  if (nameOnly.length) out.flags.push({ code: 'no_part', text: `no amount and nothing but a name, so left out as no part, on ${nameOnly.join(', ')}` })
  if (nameNone.length) out.flags.push({ code: 'no_name', text: `no amount we can read and no name, so left out, on ${nameNone.join(', ')}` })
  if (credit.length) out.flags.push({ code: 'price_below_zero', text: `a price below 0, so the price is not known, on ${credit.join(', ')}` })
  if (untied.length) out.flags.push({ code: 'totals_do_not_tie', text: `quantity x unit price is not the line total on ${untied.join(', ')}` })
  if (g || groups.size) out.values.groups = groups.size
  for (const { line, row, others } of nameless) {
    const qty = Number(line.fields.purchase_units), rest = units - qty
    // A quantity that is all the other rows' added up is a total with no word beside it.
    const total = out.lines.length > 2 && Math.abs(rest - qty) < 1e-6, charge = others.some((x) => isCharge(x.slice(x.indexOf(': ') + 2)))
    out.questions.push({
      code: `${PART_NAME}${row}`,
      text: `Row ${row} has a quantity of ${line.fields.quantity} and does not say what the part is. What is it called?`,
      covers: [line.ref],
      proposed: total || charge ? NOT_A_PART : '',
      reason: `${total ? 'Its quantity is the other rows added up, as a total would be. ' : ''}${others.length ? `The rest of the row says ${others.join('; ')}.` : 'The rest of the row is empty.'} Type "${NOT_A_PART}" to leave the row out.`,
    })
  }
  const oddOnes = oddQuestion(odd, file, decided)
  if (oddOnes) out.questions.push(oddOnes)
  if (made) {
    const { assemblies, flags, question, notes, amount: bought } = made.finish(out.lines)
    out.assemblies = assemblies
    out.flags.push(...flags)
    if (notes.length) (out.notes ??= []).push(...notes)
    if (question) out.questions.push(question)
    if (bought) { amount += bought; out.totals.amount = cents(amount) }
  }
  if (packs.length) {
    const sizes = [...new Set(packs.map((x) => x.size))].sort((a, b) => a - b)
    out.questions.push({
      code: 'pack',
      text: `${packs.length} lines are sold in packs (their names say ${sizes.join(', ')} per pack). Does "${q}" count packs or pieces on those lines?`,
      covers: packs.map((x) => x.ref),
      proposed: p || order ? 'packs' : 'pieces',
      reason: p || order ? 'the price column holds one price per line and these lines name a pack, so the price, and so the quantity, is per pack' : 'the list gives no price, so nothing in it says the quantity is of packs',
    })
  }
  return out
}

/** A distributor's order: what was bought, per order; asked whether it is for one product or more. */
export function readOrder(t: Table, roles: Roles, file: string): Read {
  const out = readPartsList(t, roles, file, true)
  const p = column(roles, 'unit_price'), e = column(roles, 'extended_price'), q = column(roles, 'quantity')
  if (e) {
    let sum = 0
    const untied: string[] = []
    for (const r of t.rows) {
      const ext = toNumber(r.cells[e]), qty = q ? toNumber(r.cells[q]) : null, price = p ? toNumber(r.cells[p]) : null
      if (ext === null) continue
      sum += ext
      if (qty !== null && price !== null && Math.abs(qty * price - ext) >= 0.005) untied.push(`row ${r.row}`)
    }
    out.totals.amount = cents(sum)
    if (untied.length) out.flags.push({ code: 'totals_do_not_tie', text: `quantity x unit price is not the extended price on ${untied.join(', ')}` })
  }
  if (out.lines.length) {
    out.questions.push({
      code: 'per_order',
      text: `This is a distributor's order: are its quantities for one product, or for the whole order (several products)?`,
      covers: [`${file}: all ${out.lines.length} lines`],
      proposed: 'the whole order',
      reason: 'an order counts what was bought, which can be for several products or include spares',
    })
  }
  return out
}

/** Odoo's BOM export: a BOM's first line sits on its header row; the rest follow with the BOM columns blank. */
export function readOdooBoms(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const prod = column(roles, 'product')!, base = column(roles, 'product_quantity')
  // What a line calls its part: its name, else its description, else its number, by whichever columns the list has.
  const naming = ['name', 'description', 'part_number', 'manufacturer_part_number', 'supplier_part_number'].map((x) => column(roles, x)).filter(Boolean) as string[]
  const qty = column(roles, 'quantity'), op = column(roles, 'operation'), refCol = column(roles, 'reference')
  // Odoo's "BoM Type" (Manufacture this product, Kit, Subcontracting), kept on each line as printed: a kit is sold as a
  // set of parts and not made here (the plant map reads it, lib/agent/names.ts).
  const typeCol = column(roles, 'bom_type')
  // MOD-2: Odoo's BOM export has two unit columns, the BOM's own ("Unit/Unit Name": what its quantity makes) and each
  // line's ("BoM Lines/Unit/Unit Name"). A line takes its own; the BOM's is its batch unit (per L, per kg, per piece).
  // A sheet kept by hand with one unit column gives the lines' unit, as before.
  const units = Object.entries(roles).filter(([, p]) => p.value === 'unit').map(([h]) => h)
  const unit = units.find((h) => /^bom lines\//i.test(h.trim())) ?? (units.length === 1 ? units[0] : units[units.length - 1])
  // The column rules name the BOM's own unit 'product_unit' on an Odoo export (lib/intake/rules.ts); a sheet whose two
  // unit columns are both 'unit' gives the BOM's as the one that is not the lines'.
  const baseUnit = column(roles, 'product_unit') ?? (units.length > 1 ? units.find((h) => h !== unit) : undefined)
  const boms: Array<{ product: string; reference: string; ref: string; base: string; baseUnit: string; type: string; lines: Array<{ ref: string; component: string; op: string }> }> = []
  const noQuantity: string[] = [], zero: string[] = []
  for (const r of t.rows) {
    // Odoo writes the product on a BOM's first row only; a sheet kept by hand repeats it on every row. A row that names
    // the product of the BOM above (and no other BOM reference) is one more line of it, not a second BOM.
    const last = boms[boms.length - 1]
    const reference = refCol ? r.cells[refCol] : ''
    if (r.cells[prod] && !(last && last.product === r.cells[prod] && (!reference || reference === last.reference))) {
      boms.push({ product: r.cells[prod], reference, ref: `${file} row ${r.row}`, base: base ? r.cells[base] || '1' : '1', baseUnit: baseUnit ? r.cells[baseUnit] ?? '' : '', type: typeCol ? (r.cells[typeCol] ?? '').trim() : '', lines: [] })
    }
    const bom = boms[boms.length - 1]
    const amount = qty ? amountIn(r.cells[qty]) : null, q = amount?.n ?? null, component = naming.map((c) => (c === naming[0] ? r.cells[c] : told(r.cells[c]))).find(Boolean)
    if (!bom || !component) continue
    const ref = `${file} row ${r.row}`
    // A component whose quantity is not a number (a formulation's "adjust", a blank) is kept with no quantity and named,
    // never dropped: its cost and carbon are not counted, and every answer says so.
    if (q === null) noQuantity.push(`${ref}: ${component}${qty && r.cells[qty] ? ` ("${r.cells[qty]}")` : ''}`)
    if (q === 0) zero.push(`row ${r.row} (${component})`)
    const lineUnit = (unit && r.cells[unit]) || amount?.unit
    bom.lines.push({ ref, component, op: op ? r.cells[op] : '' })
    out.lines.push({ ref, fields: { product: bom.product, bom: bom.ref, component, ...(q !== null ? { quantity: q } : {}), base: bom.base, ...(bom.baseUnit ? { base_unit: bom.baseUnit } : {}), operation: op ? r.cells[op] : '', ...(lineUnit ? { unit: lineUnit } : {}), ...(bom.type ? { bom_type: bom.type } : {}) } })
  }
  if (zero.length) out.flags.push({ code: 'zero_quantity', text: `a quantity of 0, so not a part of the product, on ${zero.join(', ')}` })
  if (noQuantity.length) out.flags.push({ code: 'no_quantity', text: `no quantity stated, so not counted: ${noQuantity.join('; ')}` })
  out.products = productsOf(out.lines)
  out.values.boms = boms.length
  // Two BOMs for one product: only one can be in force on a date.
  const twice = [...new Set(boms.map((b) => b.product))].filter((p) => boms.filter((b) => b.product === p).length > 1)
  if (twice.length) {
    out.questions.push({
      code: 'bom_version',
      text: `${twice.join(', ')} ${twice.length > 1 ? 'have' : 'has'} more than one BOM. Which one is in force, and from when?`,
      covers: boms.filter((b) => twice.includes(b.product)).map((b) => b.ref),
      proposed: 'the first',
      reason: 'a product is made by one recipe at a time; the others are older or alternative versions',
    })
  }
  // Levels: a component that has its own BOM opens one more level.
  const made = new Set(boms.map((b) => b.product))
  const depth = (product: string, seen: string[]): number => {
    if (seen.includes(product)) return 0
    const kids = boms.filter((b) => b.product === product).flatMap((b) => b.lines.map((l) => l.component))
    return 1 + Math.max(0, ...kids.map((k) => (made.has(k) ? depth(k, [...seen, product]) : 1)))
  }
  out.values.levels = Math.max(...boms.map((b) => depth(b.product, [])))
  // Lines that name no operation, on a BOM whose other lines do: consumed where?
  const unnamed = boms.flatMap((b) => (b.lines.some((l) => l.op) ? b.lines.filter((l) => !l.op).map((l) => ({ b, l })) : []))
  if (unnamed.length) {
    out.questions.push({
      code: 'allocate',
      text: `${unnamed.map(({ b, l }) => `${l.component} (${b.product})`).join(', ')} name no operation while other lines of the same BOM do. Consume them at the item's first operation?`,
      covers: unnamed.map(({ l }) => l.ref),
      proposed: 'the first operation',
      reason: 'ERPs consume a component no operation claims at the first operation',
    })
  }
  return out
}

export function readOperations(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const prod = column(roles, 'product'), seq = column(roles, 'sequence'), op = column(roles, 'operation')
  const wc = column(roles, 'work_centre'), min = column(roles, 'minutes'), dep = column(roles, 'depends_on')
  let minutes = 0
  const items = new Set<string>()
  for (const r of t.rows) {
    const m = min ? toNumber(r.cells[min]) : null
    if (!op || !r.cells[op] || m === null) continue
    minutes += m
    if (prod) items.add(r.cells[prod])
    out.lines.push({ ref: `${file} row ${r.row}`, fields: {
      operation: r.cells[op], minutes: m, ...(prod ? { product: r.cells[prod] } : {}), ...(seq ? { sequence: toNumber(r.cells[seq]) ?? 0 } : {}),
      ...(wc ? { work_centre: r.cells[wc] } : {}), ...(dep && r.cells[dep] ? { depends_on: r.cells[dep] } : {}),
    } })
  }
  out.totals.minutes = minutes
  if (prod) { out.values.items = items.size; out.products = productsOf(out.lines) }
  return out
}

export function readWorkCentres(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const wc = column(roles, 'work_centre'), rate = column(roles, 'rate_per_hour')
  for (const r of t.rows) {
    const v = rate ? toNumber(r.cells[rate]) : null
    if (!wc || !r.cells[wc] || v === null) continue
    out.lines.push({ ref: `${file} row ${r.row}`, fields: { work_centre: r.cells[wc], rate_per_hour: v } })
    out.values[`rate:${r.cells[wc]}`] = v
  }
  return out
}

export function readItems(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const name = column(roles, 'name'), cost = column(roles, 'unit_cost'), w = column(roles, 'weight_kg')
  const code = column(roles, 'part_number'), unit = column(roles, 'unit')
  const weights: number[] = []
  for (const r of t.rows) {
    const c = cost ? toNumber(r.cells[cost]) : null
    if (!name || !r.cells[name] || c === null) continue
    const kg = w ? toNumber(r.cells[w]) : null
    if (kg !== null) weights.push(kg)
    out.lines.push({ ref: `${file} row ${r.row}`, fields: { name: r.cells[name], unit_cost: c, ...(kg !== null ? { weight_kg: kg } : {}), ...(code ? { part_number: r.cells[code] } : {}), ...(unit ? { unit: r.cells[unit] } : {}) } })
  }
  // Layer 6: a weight of 0 or 0.01 kg on most items is a placeholder, not a measurement.
  const tiny = weights.filter((x) => x <= 0.01).length
  if (weights.length && tiny / weights.length > 0.5) {
    out.flags.push({ code: 'implausible_weights', text: `${tiny} of ${weights.length} items weigh 0 or 0.01 kg: placeholders, not weights; mass and carbon cannot come from them` })
  }
  return out
}

export function readOrders(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const q = column(roles, 'quantity'), st = column(roles, 'state'), prod = column(roles, 'product'), ref = column(roles, 'reference'), start = column(roles, 'start')
  let units = 0, done = 0
  for (const r of t.rows) {
    const v = q ? toNumber(r.cells[q]) : null
    if (v === null) continue
    units += v
    if (st && r.cells[st].toLowerCase() === 'done') done++
    out.lines.push({ ref: `${file} row ${r.row}`, fields: { quantity: v, ...(prod ? { product: r.cells[prod] } : {}), ...(st ? { state: r.cells[st] } : {}), ...(ref ? { reference: r.cells[ref] } : {}), ...(start && r.cells[start] ? { start: r.cells[start] } : {}) } })
  }
  out.totals.units = units
  if (st) out.values.done = done
  return out
}

/**
 * A production log (LNK-2): each row what was made, how much, in what unit, and when; a row that gives a year and no
 * dates totals that calendar year (1 January to 31 December), and the file says so. A unit that is a bare number is a
 * code the file does not explain (ITAC's production level units): kept as the code, never turned into a guessed unit. A
 * row with no unit keeps none, and per-unit figures for it are not worked out.
 */
export function readProduction(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const col = (r: string) => column(roles, r)
  const prod = col('product'), qty = col('quantity'), unit = col('unit'), year = col('year'), start = col('start'), end = col('end'), hours = col('hours'), place = col('place')
  const { day } = dayReader([start, end].filter(Boolean).flatMap((c) => t.rows.map((r) => r.cells[c!])))
  const yearOnly = new Set<string>(), coded: string[] = [], decoded: string[] = [], missing: string[] = []
  let units = 0
  const totalRows: Array<{ row: number; units: number }> = []
  for (const r of t.rows) {
    const q = qty ? toNumber(r.cells[qty]) : null
    const name = prod ? String(r.cells[prod] ?? '').trim() : ''
    if (q === null || !name) continue
    // R6.14 item 5: a total row is checked against the products' rows, never counted as a product.
    if (isTotalRow([name, t.headers[0] ? r.cells[t.headers[0]] : undefined])) { totalRows.push({ row: r.row, units: q }); continue }
    const ref = `${file} row ${r.row}`
    let from = start ? day(r.cells[start]) : null, to = end ? day(r.cells[end]) : null
    const y = year ? /^(19|20)\d{2}$/.exec(String(r.cells[year] ?? '').trim())?.[0] ?? null : null
    const fromYear = !!y && !from
    if (fromYear) { from = `${y}-01-01`; to = `${y}-12-31`; yearOnly.add(y!) }
    const said = unit ? String(r.cells[unit] ?? '').trim() : ''
    // A bare number is a code; the header says whose ("Production level units (ITAC code)"). ITAC's codes are decoded
    // (ITAC_PRODUCTION_UNITS); any other code, or an ITAC code not in the table, is shown as the code.
    const code = /^\d+$/.test(said) ? said : null
    const itac = code && unit && /\bitac\b/i.test(unit) ? ITAC_PRODUCTION_UNITS[code] ?? null : null
    if (code && itac) decoded.push(`${name}: code ${code} is ${itac.unit}${itac.note ? `; ${itac.note}` : ''}`)
    else if (code) coded.push(`${name}: ${code}`)
    if (!said) missing.push(name)
    const h = hours ? toNumber(r.cells[hours]) : null
    units += q
    out.lines.push({ ref, fields: {
      product: name, quantity: q, ...(said ? { unit: itac ? itac.unit : code ? `code ${code}` : said } : {}), ...(code ? { unit_code: code } : {}),
      ...(from ? { period_start: from } : {}), ...(to ? { period_end: to } : {}), ...(fromYear ? { year: y! } : {}),
      ...(h !== null ? { hours: h } : {}), ...(place && r.cells[place] ? { place: r.cells[place] } : {}),
    } })
  }
  if (yearOnly.size) out.flags.push({ code: 'year_no_dates', text: `The file gives ${[...yearOnly].sort().join(' and ')} and no dates: each row is counted as made over that calendar year, 1 January to 31 December.` })
  if (decoded.length) out.flags.push({ code: 'unit_decoded', text: `The unit is ITAC's production units code, decoded from DOE's IAC records (${decoded.slice(0, 3).join('; ')}).` })
  if (coded.length) out.flags.push({ code: 'unit_code', text: `The unit is a code the file does not explain (${coded.slice(0, 3).join('; ')}): it is shown as the code, never as a guessed unit.` })
  if (missing.length) out.flags.push({ code: 'unit_missing', text: `No unit for what was made (${missing.slice(0, 3).join('; ')}): per-unit figures for it are not worked out.` })
  out.values.production_log = 'yes'
  out.values.products = new Set(out.lines.map((l) => String(l.fields.product))).size
  out.totals.units = units
  for (const tr of totalRows) {
    if (Math.abs(tr.units - units) > 1e-9) out.flags.push({ code: 'total_off', text: `The total row (row ${tr.row}) says ${tr.units.toLocaleString('en-US')}; the products' rows come to ${units.toLocaleString('en-US')}. The rows are counted, not the total row.` })
    else (out.notes ??= []).push(`Row ${tr.row} is a total row, ${tr.units.toLocaleString('en-US')}, the products' sum: checked against them and not counted as a product.`)
  }
  return out
}

/** T4, C1: a refrigerant, freight or travel log (lib/intake/activity.ts), each row with what it lacks. */
export function readActivityLog(t: Table, roles: Roles, file: string): Read {
  const out = empty(), date = column(roles, 'date')
  const { day, ambiguous } = dayReader(date ? t.rows.map((r) => r.cells[date]) : [])
  const log = activityLogRows({ headers: t.headers, rows: t.rows, roles, day, isTotal: isTotalRow })
  for (const { lacks, row, ...x } of log.rows) {
    out.lines.push({ ref: `${file} row ${row}`, fields: { ...Object.fromEntries(Object.entries(x).filter(([, v]) => v !== null && v !== undefined)), ...(lacks.length ? { lacks: lacks.join('; ') } : {}) } as any })
  }
  out.values.activity_log = log.kind ?? 'none'
  const bad = log.rows.filter((r) => r.lacks.length)
  if (bad.length) out.flags.push({ code: 'rows_lack', text: `Not counted: ${bad.slice(0, 5).map((r) => `row ${r.row}, ${r.lacks.join('; ')}`).join('. ')}${bad.length > 5 ? `. And ${bad.length - 5} more` : ''}.` })
  if (ambiguous) out.flags.push({ code: 'date_order', text: 'The dates could be month first or day first: they are read month first. Check one against your records.' })
  if (log.totals.length) (out.notes ??= []).push(`Row ${log.totals.join(', ')} is a total row: not counted.`)
  return out
}

/** Odoo's work-centre time tracking: each stretch of time a centre logged, productive or lost, in minutes. */
export function readTimeLogs(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const wc = column(roles, 'work_centre'), mins = column(roles, 'minutes'), loss = column(roles, 'loss'), cat = column(roles, 'loss_category')
  const start = column(roles, 'start'), end = column(roles, 'end'), wo = column(roles, 'work_order')
  let total = 0
  for (const r of t.rows) {
    const m = mins ? toNumber(r.cells[mins]) : null
    if (!wc || !r.cells[wc] || m === null) continue
    total += m
    const category = cat ? r.cells[cat] : ''
    out.lines.push({ ref: `${file} row ${r.row}`, fields: {
      work_centre: r.cells[wc], minutes: m, ...(loss ? { loss: r.cells[loss] } : {}), ...(category ? { category } : {}),
      ...(start && r.cells[start] ? { start: r.cells[start] } : {}), ...(end && r.cells[end] ? { end: r.cells[end] } : {}), ...(wo && r.cells[wo] ? { work_order: r.cells[wo] } : {}),
    } })
    if (category.toLowerCase() === 'productive') out.values[`productive_minutes:${r.cells[wc]}`] = Number(out.values[`productive_minutes:${r.cells[wc]}`] ?? 0) + m
  }
  out.totals.minutes = total
  return out
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** A month's number (1 to 12) from its name or its first three letters ("Jan", "January", "Sept"), else null. */
const monthOf = (w: string) => { const i = MONTHS.indexOf(w.toLowerCase().slice(0, 3)); return i >= 0 && /^[a-z]+\.?$/i.test(w) ? i + 1 : null }
/** YYYY-MM-DD for a real day (31 February is not one), else null. */
const isoDay = (y: number, mo: number, d: number): string | null => {
  if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= new Date(Date.UTC(y, mo, 0)).getUTCDate())) return null
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}
const fullYear = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y))
/** "June 2023" for 2023-06. */
export const monthWords = (ym: string) => `${MONTH_NAMES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
/** "31 May 2023" for 2023-05-31. */
const dayWords = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTH_NAMES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`

/**
 * A day as YYYY-MM-DD from ISO text (2024-01-23T00:00:00.000), a slashed date whose order the column settles, a day
 * written with its year first (2023/01/31), or a date written in words (R6.14 item 5: "Jan 31, 2023", "31 January 2023",
 * "31-Jan-23"). A date that is not a real day is not read.
 */
export function dayReader(values: string[]): { day: (v: string) => string | null; ambiguous: boolean } {
  const slashed = values.map((v) => /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(String(v ?? '').trim())).filter(Boolean) as RegExpExecArray[]
  // A column of slashed dates is month first or day first: the one whose first or second part goes past 12 says which.
  const dayFirst = slashed.some((m) => Number(m[1]) > 12), monthFirst = slashed.some((m) => Number(m[2]) > 12)
  const ambiguous = slashed.length > 0 && dayFirst === monthFirst
  const day = (v: string): string | null => {
    const t = String(v ?? '').trim()
    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t)
    if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`
    const ymd = /^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/.exec(t)
    if (ymd) return isoDay(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]))
    const mdy = /^([A-Za-z]{3,9}\.?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/.exec(t)
    if (mdy && monthOf(mdy[1])) return isoDay(Number(mdy[3]), monthOf(mdy[1])!, Number(mdy[2]))
    const dmy = /^(\d{1,2})[\s-]+([A-Za-z]{3,9}\.?)[\s,-]+(\d{2}|\d{4})$/.exec(t)
    if (dmy && monthOf(dmy[2])) return isoDay(fullYear(dmy[3]), monthOf(dmy[2])!, Number(dmy[1]))
    const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t)
    if (!m || ambiguous) return null
    const [d, mo] = dayFirst ? [m[1], m[2]] : [m[2], m[1]]
    return isoDay(fullYear(m[3]), Number(mo), Number(d))
  }
  return { day, ambiguous }
}

/**
 * R6.14 item 5: a row that sums the others, said in a naming cell on its own ("Total", "Totals", "Grand total",
 * "Total:"). A whole-cell match, so ITAC's streams ("Total yearly electricity consumption (kWh)") stay lines.
 */
export const TOTAL_ROW = /^((grand|sub|year|annual|yearly)[\s-]*)?totals?\s*:?$/i
const isTotalRow = (cells: Array<string | undefined>) => cells.some((c) => TOTAL_ROW.test(String(c ?? '').trim()))
const said2 = (x: number) => x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/**
 * R6.14 item 5: months no bill covers. Within one service (and meter), a gap of more than three days between one
 * bill's period and the next; a log that gives bill dates only, and a bill a month, a month with none between two
 * that have one. Never a month before the first bill or after the last: the file says where it starts and ends.
 */
export function missingMonths(lines: Line[]): Array<{ service: string; meter: string; months: string[]; from: string; to: string; refs: string[] }> {
  const out: Array<{ service: string; meter: string; months: string[]; from: string; to: string; refs: string[] }> = []
  const groups = new Map<string, Line[]>()
  for (const l of lines) {
    if (l.fields.year) continue
    const k = `${l.fields.service_said ?? ''}|${l.fields.meter_number ?? ''}`
    groups.set(k, [...(groups.get(k) ?? []), l])
  }
  const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)
  const shift = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
  for (const [k, ls] of groups) {
    const [service, meter] = [k.split('|')[0].toLowerCase(), k.split('|')[1]]
    const periods = ls.filter((l) => l.fields.period_start && l.fields.period_end).sort((a, b) => String(a.fields.period_start).localeCompare(String(b.fields.period_start)))
    if (periods.length >= 2) {
      // The day the bills so far cover to: a long period beside short ones (a quarter's bill) covers its months.
      let a = periods[0]
      for (let i = 1; i < periods.length; i++) {
        const b = periods[i]
        const from = shift(String(a.fields.period_end), 1), to = shift(String(b.fields.period_start), -1)
        if (String(b.fields.period_end) > String(a.fields.period_end)) a = b
        if (days(from, to) + 1 <= 3) continue
        // A month is named when the gap holds at least half of it.
        const months: string[] = []
        for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = shift(`${m}-28`, 7).slice(0, 7)) {
          const first = `${m}-01`, last = shift(shift(`${m}-28`, 7).slice(0, 7) + '-01', -1)
          const lo = from > first ? from : first, hi = to < last ? to : last
          if (days(lo, hi) + 1 >= (days(first, last) + 1) / 2) months.push(m)
        }
        out.push({ service, meter, months, from, to, refs: [periods[i - 1].ref, b.ref] })
      }
      continue
    }
    const dated = ls.filter((l) => l.fields.bill_date).sort((a, b) => String(a.fields.bill_date).localeCompare(String(b.fields.bill_date)))
    if (dated.length < 3) continue
    const gaps = dated.slice(1).map((l, i) => days(String(dated[i].fields.bill_date), String(l.fields.bill_date))).sort((a, b) => a - b)
    const median = gaps[Math.floor(gaps.length / 2)]
    if (median < 25 || median > 35) continue
    for (let i = 1; i < dated.length; i++) {
      const a = String(dated[i - 1].fields.bill_date).slice(0, 7), b = String(dated[i].fields.bill_date).slice(0, 7)
      const months: string[] = []
      for (let m = shift(`${a}-28`, 7).slice(0, 7); m < b; m = shift(`${m}-28`, 7).slice(0, 7)) months.push(m)
      if (months.length) out.push({ service, meter, months, from: `${months[0]}-01`, to: shift(shift(`${months[months.length - 1]}-28`, 7).slice(0, 7) + '-01', -1), refs: [dated[i - 1].ref, dated[i].ref] })
    }
  }
  return out
}
/** The question code for a missing stretch of bills: its service and months, so an answer settles that stretch only. */
export const missingCode = (g: { service: string; meter: string; months: string[]; from: string; to: string }) => codeFor('missing_months', `${g.service || 'bills'}${g.meter ? ` ${g.meter}` : ''}:${g.months.length ? g.months.join(',') : `${g.from}..${g.to}`}`)
/** "June 2023", "June 2023 and July 2023", or "1 June 2023 to 20 June 2023" when the gap holds no month's half. */
export const missingWords = (g: { months: string[]; from: string; to: string }) =>
  !g.months.length ? `${dayWords(g.from)} to ${dayWords(g.to)}` : g.months.map(monthWords).join(', ').replace(/, ([^,]*)$/, ' and $1')

/** A quantity's unit from its column header when no column states it (consumption_kwh, Usage (therms)). */
function unitFromHeader(h: string | undefined): string | null {
  const w = String(h ?? '').toLowerCase()
  if (/mwh/.test(w)) return 'MWh'
  if (/kwh/.test(w)) return 'kWh'
  if (/mmbtu/.test(w)) return 'MMBtu'
  if (/kbtu/.test(w)) return 'kBtu'
  if (/\bdth\b|dekatherm/.test(w)) return 'Dth'
  if (/therm/.test(w)) return 'therm'
  if (/\bccf\b/.test(w)) return 'ccf'
  if (/\bmcf\b/.test(w)) return 'Mcf'
  if (/\bm3\b|cubic met/.test(w)) return 'm3'
  if (/gallon|\bgal\b/.test(w)) return 'gal'
  return null
}

/**
 * A log of bills (Excel fix 2): one bill a row, its date (the bill date, else the end of its service period), service
 * period, quantity and unit, and its charges (energy, demand, other, or a total). Posted as one bill a row once the person
 * names the meter (POST /files/:id/post). A row whose charges do not add up to its total, or whose date cannot be read, is
 * flagged; nothing is guessed.
 */
export function readBillLog(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const col = (r: string) => column(roles, r)
  const start = col('period_start'), end = col('period_end'), date = col('bill_date'), num = col('bill_number'), vendor = col('vendor'), meter = col('meter_number')
  const qty = col('quantity'), unit = col('unit'), kw = col('demand_kw'), eAmt = col('energy_amount'), dAmt = col('demand_amount'), oAmt = col('other_amount'), total = col('amount'), est = col('estimated')
  const service = col('service'), yearCol = col('year')
  const dates = [start, end, date].filter(Boolean).flatMap((c) => t.rows.map((r) => r.cells[c!]))
  const { day, ambiguous } = dayReader(dates)
  if (ambiguous) out.flags.push({ code: 'dates_ambiguous', text: 'every slashed date reads both ways (month first or day first): give the dates as YYYY-MM-DD, or say which' })
  const headerUnit = unitFromHeader(qty)
  let quantity = 0, amount = 0
  const unpaired: string[] = [], undated: string[] = [], unknown: string[] = [], yearOnly = new Set<string>()
  const services = new Set<string>()
  const totalRows: Array<{ row: number; amount: number | null }> = []
  for (const r of t.rows) {
    const q = qty ? toNumber(r.cells[qty]) : null
    const parts = { energy: eAmt ? toNumber(r.cells[eAmt]) : null, demand: dAmt ? toNumber(r.cells[dAmt]) : null, other: oAmt ? toNumber(r.cells[oAmt]) : null }
    const stated = total ? toNumber(r.cells[total]) : null
    const sum = [parts.energy, parts.demand, parts.other].some((x) => x !== null) ? Math.round(((parts.energy ?? 0) + (parts.demand ?? 0) + (parts.other ?? 0)) * 100) / 100 : null
    const a = stated ?? sum
    if (q === null && a === null) continue
    // R6.14 item 5: a total row is checked against the bills, never counted as one.
    if (isTotalRow([service, vendor, meter, num, start, end, date, t.headers[0]].map((c) => (c ? r.cells[c] : undefined)))) { totalRows.push({ row: r.row, amount: a }); continue }
    const ref = `${file} row ${r.row}`
    let periodStart = start ? day(r.cells[start]) : null, periodEnd = end ? day(r.cells[end]) : null
    let billDate = (date ? day(r.cells[date]) : null) ?? periodEnd
    // A row that gives a year and no dates (an ITAC record's fiscal year totals): counted over that calendar year, 1
    // January to 31 December, dated its last day, and the file says so (never a date the record does not state).
    const y = yearCol ? /^(19|20)\d{2}$/.exec(String(r.cells[yearCol] ?? '').trim())?.[0] ?? null : null
    const fromYear = !!y && !billDate && !periodStart
    if (fromYear) { periodStart = `${y}-01-01`; periodEnd = `${y}-12-31`; billDate = periodEnd; yearOnly.add(y!) }
    const said = service ? String(r.cells[service] ?? '').trim() : ''
    const svc = said ? serviceOf(said) : null
    if (service && !svc) unknown.push(`${ref}: "${said}"`)
    if (svc) services.add(svc.said)
    if (!billDate) undated.push(ref)
    if (stated !== null && sum !== null && Math.abs(stated - sum) > 0.01) unpaired.push(`${ref}: ${sum} against ${stated}`)
    const u = (unit && r.cells[unit]) || headerUnit
    const demandKw = kw ? toNumber(r.cells[kw]) : null
    if (q !== null) quantity += q
    if (a !== null) amount += a
    out.lines.push({ ref, fields: {
      ...(billDate ? { bill_date: billDate } : {}), ...(periodStart && periodEnd ? { period_start: periodStart, period_end: periodEnd } : {}),
      ...(num && r.cells[num] ? { bill_number: r.cells[num] } : {}), ...(vendor && r.cells[vendor] ? { vendor: r.cells[vendor] } : {}),
      ...(meter && r.cells[meter] ? { meter_number: r.cells[meter] } : {}),
      ...(svc ? { service_kind: svc.service_kind, charge: svc.charge, service_said: said } : {}), ...(fromYear ? { year: y! } : {}),
      ...(q !== null ? { quantity: q } : {}), ...(u ? { unit: u } : {}),
      ...(demandKw !== null ? { demand_kw: demandKw } : {}),
      ...(parts.energy !== null ? { energy_amount: parts.energy } : {}), ...(parts.demand !== null ? { demand_amount: parts.demand } : {}),
      ...(parts.other !== null ? { other_amount: parts.other } : {}), ...(a !== null ? { amount: a } : {}),
      ...(est ? { estimated: /^(y|yes|true|1|e|estimated)$/i.test(r.cells[est].trim()) ? 'yes' : 'no' } : {}),
    } })
  }
  if (unpaired.length) out.flags.push({ code: 'charges_do_not_add_up', text: `${unpaired.length} bill(s) whose charges do not add up to the total: ${unpaired.slice(0, 5).join('; ')}` })
  if (undated.length) out.flags.push({ code: 'undated', text: `${undated.length} bill(s) with no date read: ${undated.slice(0, 5).join('; ')}` })
  if (unknown.length) out.flags.push({ code: 'service_unknown', text: `${unknown.length} row(s) whose service no rule knows, not posted: ${unknown.slice(0, 5).join('; ')}` })
  if (yearOnly.size) out.flags.push({ code: 'year_no_dates', text: `The file gives ${[...yearOnly].sort().join(' and ')} and no dates: each row is counted over that calendar year, 1 January to 31 December, as the year's total.` })
  if (services.size) out.values.services = [...services].join(', ')
  out.values.bill_log = 'yes'
  out.values.bills = out.lines.length
  if (headerUnit || unit) out.values.unit = headerUnit ?? 'per row'
  out.totals.quantity = Math.round(quantity * 1000) / 1000
  out.totals.amount = Math.round(amount * 100) / 100
  for (const tr of totalRows) {
    if (tr.amount !== null && Math.abs(tr.amount - out.totals.amount) > 0.005) out.flags.push({ code: 'total_off', text: `The total row (row ${tr.row}) says ${said2(tr.amount)}; the bills come to ${said2(out.totals.amount)}. The bills are counted, not the total row.` })
    else (out.notes ??= []).push(`Row ${tr.row} is a total row${tr.amount !== null ? `, ${said2(tr.amount)}, the bills' sum` : ''}: checked against the bills and not counted as a bill.`)
  }
  // R6.14 item 5: a month no bill covers is said and asked, never made up; the year counts the bills the file gives.
  for (const g of missingMonths(out.lines)) {
    const when = missingWords(g)
    const before = out.lines.find((l) => l.ref === g.refs[0])?.fields, after = out.lines.find((l) => l.ref === g.refs[1])?.fields
    const around = before?.period_end && after?.period_start ? `the bills either side end on ${dayWords(String(before.period_end))} and start on ${dayWords(String(after.period_start))}` : `the bills either side are dated ${dayWords(String(before?.bill_date))} and ${dayWords(String(after?.bill_date))}`
    const what = `${g.service ? `${g.service} ` : ''}bill${g.meter ? ` for meter ${g.meter}` : ''}`
    out.questions.push({
      code: missingCode(g),
      text: `No ${what} covers ${when}: ${around}. Is there a bill for ${when} to add, or was nothing billed then?`,
      covers: g.refs,
      proposed: '',
      reason: `the other ${what}s follow one another with no gap; until it is answered, nothing is counted for ${when}, and nothing is made up for it`,
    })
  }
  return out
}

/**
 * Doc 14 item 3: a purchases ledger, read only (D-8): one line a supplier bill line, with who it was bought from, the
 * account and item, the quantity, unit and rate when the line gives them, and its amount. Totals by account and by
 * item (an item's quantity in its unit, when its lines all give the same unit). A total row is checked against the
 * lines, never a line; a line whose quantity x rate is not its amount is flagged, never changed. A line with a quantity
 * and no amount is kept and asked once (what did it cost, or was it free): until it is answered it is in no dollar total
 * and no price, and nothing is made up for it (a rate on its row is shown as the proposal, never taken). Nothing is
 * posted from it: the profit and loss counts these dollars (Pools place them), so posting it would count them twice.
 */
export function readPurchases(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const col = (r: string) => column(roles, r)
  const c = { date: col('date'), num: col('bill_number'), vendor: col('vendor'), acct: col('account'), acctName: col('account_name'), item: col('item'), desc: col('description'), qty: col('quantity'), unit: col('unit'), rate: col('unit_price'), amount: col('amount') }
  const text = (h: string | undefined, r: Table['rows'][number]) => (h ? String(r.cells[h] ?? '').trim() : '')
  const { day, ambiguous } = dayReader(c.date ? t.rows.map((r) => r.cells[c.date!]) : [])
  if (ambiguous) out.flags.push({ code: 'dates_ambiguous', text: 'every slashed date reads both ways (month first or day first): give the dates as YYYY-MM-DD, or say which' })
  let total = 0
  const byAccount = new Map<string, number>()
  const byItem = new Map<string, { qty: number; units: Set<string>; unstated: number }>()
  const bills = new Set<string>(), vendors = new Set<string>()
  const stated: Array<{ amount: number; row: number }> = []
  const offRate: string[] = [], undated: string[] = [], bare: string[] = []
  const unpriced: Array<{ ref: string; row: number; name: string; qty: number; unit: string; rate: number | null }> = []
  let from = '', to = ''
  for (const r of t.rows) {
    const amount = c.amount ? toNumber(r.cells[c.amount]) : null
    const qty = c.qty ? toNumber(r.cells[c.qty]) : null, rate = c.rate ? toNumber(r.cells[c.rate]) : null
    const vendor = text(c.vendor, r), item = text(c.item, r), acct = text(c.acct, r), num = text(c.num, r)
    // R6.14 item 5: a row with no amount is a line when it names what was bought and gives a quantity (kept and asked
    // below); with neither it is a heading or a blank row.
    const named = !!(vendor || item || acct || text(c.desc, r))
    if (amount === null && (qty === null || !named)) continue
    // A total row says so in one of the naming columns (never the description: "Total station rental" is a line).
    if ([vendor, item, acct, num, text(c.date, r)].some((v) => /^(grand )?total\b/i.test(v))) { if (amount !== null) stated.push({ amount, row: r.row }); continue }
    const ref = `${file} row ${r.row}`
    if (!vendor && !item && !acct && amount !== null) bare.push(ref)
    const d = c.date ? day(text(c.date, r)) : null
    if (c.date && !d) undated.push(ref)
    if (d && (!from || d < from)) from = d
    if (d && (!to || d > to)) to = d
    const unit = text(c.unit, r)
    if (amount === null) unpriced.push({ ref, row: r.row, name: item || text(c.desc, r) || vendor || `account ${acct}`, qty: qty!, unit, rate })
    if (amount !== null && qty !== null && rate !== null && Math.abs(cents(qty * rate) - amount) > 0.005) offRate.push(`${ref}: ${qty} x ${rate} is ${cents(qty * rate).toFixed(2)}, the line says ${amount.toFixed(2)}`)
    if (amount !== null) total += amount
    if (acct && amount !== null) byAccount.set(acct, (byAccount.get(acct) ?? 0) + amount)
    if (item) {
      const it = byItem.get(item) ?? { qty: 0, units: new Set<string>(), unstated: 0 }
      if (qty !== null) { it.qty += qty; if (unit) it.units.add(unit) } else it.unstated++
      byItem.set(item, it)
    }
    if (vendor) vendors.add(vendor)
    if (num) bills.add(`${vendor}|${num}`)
    out.lines.push({ ref, fields: {
      ...(d ? { date: d } : {}), ...(num ? { bill_number: num } : {}), ...(vendor ? { vendor } : {}), ...(acct ? { account: acct } : {}),
      ...(text(c.acctName, r) ? { account_name: text(c.acctName, r) } : {}), ...(item ? { item } : {}), ...(text(c.desc, r) ? { description: text(c.desc, r) } : {}),
      ...(qty !== null ? { quantity: qty } : {}), ...(unit ? { unit } : {}), ...(rate !== null ? { unit_price: rate } : {}), ...(amount !== null ? { amount } : {}),
    } })
  }
  out.totals.amount = cents(total)
  for (const [a, v] of [...byAccount].sort()) out.totals[`account:${a}`] = cents(v)
  // R6.14 item 5: each line with a quantity and no amount, asked once (its code names the row, item and quantity, so a
  // later file of this layout is never answered from it). The rate on its row, when there is one, is the proposal.
  for (const u of unpriced) {
    const bought = `${u.qty.toLocaleString('en-US', { maximumFractionDigits: 6 })}${u.unit ? ` ${u.unit}` : ''}`
    const byRate = u.rate !== null ? cents(u.qty * u.rate) : null
    out.questions.push({
      code: codeFor('amount', `row ${u.row} ${u.name} ${bought}`),
      text: `Row ${u.row}, ${u.name}, ${bought}, has no amount. What did it cost, or was it free?${byRate !== null ? ` Its rate, ${u.rate}, gives ${said2(byRate)}.` : ''}`,
      covers: [u.ref], proposed: byRate !== null ? byRate.toFixed(2) : '',
      reason: `the amount cell on ${u.ref} is blank; the line is kept, and until it is answered it is in no dollar total and no price (a cost is never guessed)`,
    })
  }
  const mixed: string[] = []
  for (const [name, it] of byItem) {
    if (it.units.size === 1 && !it.unstated) out.totals[`${[...it.units][0]}:${name}`] = Math.round(it.qty * 1000) / 1000
    else if (it.units.size > 1) mixed.push(`${name} (${[...it.units].join(', ')})`)
  }
  for (const s of stated) if (Math.abs(s.amount - out.totals.amount) > 0.005) out.flags.push({ code: 'total_off', text: `The total row (row ${s.row}) says ${s.amount.toFixed(2)}; the lines come to ${out.totals.amount.toFixed(2)}.` })
  if (offRate.length) out.flags.push({ code: 'totals_do_not_tie', text: `${offRate.length} line(s) whose quantity x rate is not the amount: ${offRate.slice(0, 5).join('; ')}` })
  if (undated.length) out.flags.push({ code: 'undated', text: `${undated.length} line(s) with no date read: ${undated.slice(0, 5).join('; ')}` })
  if (bare.length) out.flags.push({ code: 'not_named', text: `${bare.length} line(s) with an amount and no supplier, account or item: ${bare.slice(0, 5).join('; ')}` })
  if (mixed.length) out.flags.push({ code: 'units_mixed', text: `bought in more than one unit, so no quantity is totalled: ${mixed.slice(0, 5).join('; ')}` })
  out.values.purchases = 'yes'
  if (t.preamble?.some((x) => /^SIMULATED\b/.test(x))) out.values.simulated = 'yes'
  const year = t.preamble?.map((x) => /\b(?:fiscal year|FY|year)\s*(\d{4})\b/i.exec(x)?.[1]).find(Boolean)
  if (year) out.values.year = Number(year)
  if (from) Object.assign(out.values, { period_start: from, period_end: to })
  if (bills.size) out.values.bills = bills.size
  if (vendors.size) out.values.vendors = vendors.size
  if (byAccount.size) out.values.accounts = byAccount.size
  const noAmount = unpriced.length ? ` (${unpriced.length === 1 ? `row ${unpriced[0].row} gives no amount and is` : `${unpriced.length} lines give no amount and are`} in no total until ${unpriced.length === 1 ? 'it is' : 'each is'} given)` : ''
  out.notes = [`Read only: ${out.lines.length} purchase lines${byAccount.size ? ` in ${byAccount.size} account${byAccount.size === 1 ? '' : 's'}` : ''}, ${out.totals.amount.toFixed(2)} in all${noAmount}. Nothing is posted from it: the profit and loss counts these dollars, so posting would count them twice.`]
  return out
}

/**
 * Stage 5: an assessment's recommended cuts (DOE ITAC's RECC rows, lib/intake/rules.ts recommendationRoles). One line a
 * cut, every value as the row gives it: its id, ARC code, status, implementation cost (and its capital and other parts),
 * and each resource it saves (code, units conserved, $ saved a year). Nothing is decoded by guess: a resource code the
 * file does not explain stays a code. A cut whose capital and other parts do not add to its cost is flagged, not fixed.
 */
export function readRecommendations(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const col = (r: string) => column(roles, r)
  const text = (r: string, row: Table['rows'][number]) => { const c = col(r); return c ? (row.cells[c] ?? '').trim() : '' }
  const num = (r: string, row: Table['rows'][number]) => { const c = col(r); return c ? toNumber(row.cells[c]) : null }
  let cost = 0, saved = 0
  const unpaired: string[] = [], noCost: string[] = []
  for (const r of t.rows) {
    const ref = text('ref', r)
    if (!ref) continue
    const where = `${file} row ${r.row}`
    const fields: Record<string, string | number> = { ref }
    for (const k of ['assessment', 'status', 'rebate'] as const) if (text(k, r)) fields[k] = text(k, r)
    for (const k of ['number', 'arc', 'cost', 'capital', 'other', 'fiscal_year', 'payback'] as const) { const v = num(k, r); if (v !== null) fields[k] = v }
    for (let g = 1; g <= 4; g++) {
      const code = text(`resource_${g}`, r)
      if (!code) continue
      fields[`resource_${g}`] = code
      const c = num(`conserved_${g}`, r), s = num(`saved_${g}`, r)
      if (c !== null) fields[`conserved_${g}`] = c
      if (s !== null) { fields[`saved_${g}`] = s; saved += s }
    }
    if (typeof fields.cost === 'number') {
      cost += fields.cost
      const parts = [fields.capital, fields.other].filter((x): x is number => typeof x === 'number')
      if (parts.length && Math.abs(parts.reduce((a, b) => a + b, 0) - fields.cost) > 0.005) unpaired.push(`${where}: ${parts.join(' + ')} against ${fields.cost}`)
    } else noCost.push(where)
    out.lines.push({ ref: where, fields })
  }
  if (unpaired.length) out.flags.push({ code: 'cost_parts_do_not_add_up', text: `${unpaired.length} cut(s) whose capital and other costs do not add up to the implementation cost: ${unpaired.slice(0, 5).join('; ')}` })
  if (noCost.length) out.flags.push({ code: 'no_cost', text: `${noCost.length} cut(s) with no implementation cost read: ${noCost.slice(0, 5).join('; ')}` })
  const assessments = [...new Set(out.lines.map((l) => String(l.fields.assessment ?? '')).filter(Boolean))]
  if (assessments.length) out.values.assessment = assessments.join(', ')
  out.values.recommendations = out.lines.length
  out.totals.cost = cents(cost)
  out.totals.saved = cents(saved)
  return out
}


/** R5a (D1): a file whose own first words say it is simulated is read as simulated, never as a record. */
export const saysSimulated = (t: Table) => !!t.preamble?.some((x) => /^SIMULATED\b/.test(x))
export const simulatedTag = (t: Table, out: Read) => {
  if (saysSimulated(t)) out.values.simulated = 'yes'
  // A file whose title names its year ("fiscal year 2023", "FY 2023") and whose rows give no dates: each line is that year.
  const year = t.preamble?.map((x) => /\b(?:fiscal year|FY|year)\s*(\d{4})\b/i.exec(x)?.[1]).find(Boolean)
  if (!year) return
  out.values.year = Number(year)
  for (const l of out.lines) if (l.fields.period_start == null) Object.assign(l.fields, { period_start: `${year}-01-01`, period_end: `${year}-12-31` })
}
/** A row that sums others ("Total expenses", "Gross profit", "Net income"): kept to check the lines against, never a line. */
const SUBTOTAL = /^(total\b|gross (profit|margin)\b|net (income|operating income|profit|loss|other income)\b)/i

/**
 * R5a: spend by account, read only (D-8). A profit and loss or trial balance gives each account's amount (or its debit
 * and credit); journal items give one posting a row, summed here by account. Subtotal rows are not lines: a total the
 * file states is checked against the lines it sums. Amounts are debit less credit, as the books keep them.
 */
export function readSpend(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const col = (r: string) => column(roles, r)
  const acct = col('account'), name = col('account_name'), type = col('type'), amount = col('amount'), debit = col('debit'), credit = col('credit'), date = col('date')
  const journal = !!(date && debit && credit)
  const by = new Map<string, { ref: string; name: string; type?: string; amount: number; rows: number; first: number; from?: string; to?: string }>()
  const stated: Array<{ label: string; amount: number; row: number }> = []
  for (const r of t.rows) {
    const ref = acct ? String(r.cells[acct] ?? '').trim() : ''
    const nm = name ? String(r.cells[name] ?? '').trim() : ''
    const label = nm || ref
    const v = debit && credit && (r.cells[debit] !== '' || r.cells[credit] !== '')
      ? (toNumber(r.cells[debit]) ?? 0) - (toNumber(r.cells[credit]) ?? 0)
      : amount ? toNumber(r.cells[amount]) : null
    if (!label || v === null) continue
    if (SUBTOTAL.test(label)) { stated.push({ label, amount: v, row: r.row }); continue }
    const key = `${ref}|${nm}`
    const day = date ? String(r.cells[date] ?? '').slice(0, 10) : ''
    const had = by.get(key)
    if (had) {
      had.amount += v; had.rows++
      if (day && (!had.from || day < had.from)) had.from = day
      if (day && (!had.to || day > had.to)) had.to = day
    } else by.set(key, { ref: ref || nm, name: nm || ref, ...(type && r.cells[type] ? { type: String(r.cells[type]).trim() } : {}), amount: v, rows: 1, first: r.row, ...(day ? { from: day, to: day } : {}) })
  }
  let total = 0
  for (const a of by.values()) {
    total += a.amount
    out.lines.push({ ref: journal ? `${file}, account ${a.name} (${a.rows} row${a.rows === 1 ? '' : 's'})` : `${file} row ${a.first}`, fields: {
      account: a.ref, name: a.name, amount: cents(a.amount), ...(a.type ? { type: a.type } : {}), ...(journal ? { rows: a.rows } : {}),
      ...(a.from ? { period_start: a.from, period_end: a.to! } : {}),
    } })
  }
  out.totals.amount = cents(total)
  // A stated total checks the lines of its kind: "Total costs" every line but income; a profit and loss's other subtotals are shown, not checked.
  for (const s of stated) {
    const costs = cents(out.lines.filter((l) => !/income|revenue|sales/i.test(String(l.fields.type ?? ''))).reduce((x, l) => x + Number(l.fields.amount), 0))
    if (/^total (costs|expenses and cost of goods sold)$/i.test(s.label) && Math.abs(costs - s.amount) > 0.005) {
      out.flags.push({ code: 'total_off', text: `${s.label} on row ${s.row} is ${s.amount.toFixed(2)}; the lines it sums come to ${costs.toFixed(2)}.` })
    }
  }
  if (journal) out.notes = [...(out.notes ?? []), `${t.rows.length} journal items summed by account into ${out.lines.length} accounts.`]
  out.values.spend = 'yes'
  simulatedTag(t, out)
  out.values.accounts = out.lines.length
  return out
}

/** R5a: payroll by department: people, hours paid, gross wages and the employer's costs on them. A total row is checked, never a line. */
export function readPayroll(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const col = (r: string) => column(roles, r)
  const dept = col('department'), emp = col('employees'), hrs = col('hours'), wages = col('wages'), ben = col('benefits')
  let w = 0, b = 0, h = 0
  let stated: { wages: number | null; benefits: number | null; row: number } | null = null
  for (const r of t.rows) {
    const d = dept ? String(r.cells[dept] ?? '').trim() : ''
    const wv = wages ? toNumber(r.cells[wages]) : null
    if (!d || wv === null) continue
    const bv = ben ? toNumber(r.cells[ben]) : null
    if (/^total\b/i.test(d)) { stated = { wages: wv, benefits: bv, row: r.row }; continue }
    const hv = hrs ? toNumber(r.cells[hrs]) : null, ev = emp ? toNumber(r.cells[emp]) : null
    w += wv; b += bv ?? 0; h += hv ?? 0
    out.lines.push({ ref: `${file} row ${r.row}`, fields: {
      department: d, wages: wv, ...(bv !== null ? { benefits: bv } : {}), ...(hv !== null ? { hours: hv } : {}), ...(ev !== null ? { employees: ev } : {}),
      amount: cents(wv + (bv ?? 0)),
    } })
  }
  out.totals.wages = cents(w); out.totals.benefits = cents(b); out.totals.amount = cents(w + b)
  if (hrs) out.totals.hours = h
  if (stated && stated.wages !== null && Math.abs(stated.wages - cents(w)) > 0.005) out.flags.push({ code: 'total_off', text: `The total row (row ${stated.row}) gives wages ${stated.wages.toFixed(2)}; the departments come to ${cents(w).toFixed(2)}.` })
  if (stated && stated.benefits !== null && Math.abs(stated.benefits - cents(b)) > 0.005) out.flags.push({ code: 'total_off', text: `The total row (row ${stated.row}) gives benefits ${stated.benefits.toFixed(2)}; the departments come to ${cents(b).toFixed(2)}.` })
  out.values.payroll = 'yes'
  simulatedTag(t, out)
  out.values.departments = out.lines.length
  return out
}

/**
 * R5a: a fixed-asset list in IRS Form 4562 Part III's columns: each asset, when placed in service, its basis, recovery
 * period, method and convention, and this year's depreciation as the list states it. The deduction is read, never
 * worked out here: a list that states none for an asset says so.
 */
export function readAssets(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const col = (r: string) => column(roles, r)
  const desc = col('description'), placed = col('placed'), basis = col('basis'), rec = col('recovery'), method = col('method'), conv = col('convention'), dep = col('depreciation')
  // Plan item 2: the optional columns (where it sits, its power, its maintenance plan), copied as written when present.
  const extra = (['place', 'power_kw', 'load_factor', 'hours_share', 'maintenance_plan', 'maintenance_year'] as const).map((k) => [k, col(k)] as const).filter(([, c]) => c)
  let d = 0, bsum = 0
  const none: string[] = []
  // R6.14 item 5: a date placed in service written in words ("Jul 1, 2023") is read as the day it names.
  const { day } = dayReader(placed ? t.rows.map((r) => r.cells[placed]) : [])
  const totalRows: Array<{ row: number; basis: number | null; depreciation: number | null }> = []
  for (const r of t.rows) {
    const name = desc ? String(r.cells[desc] ?? '').trim() : ''
    const bv = basis ? toNumber(r.cells[basis]) : null
    const dv = dep ? toNumber(r.cells[dep]) : null
    // A row with a name and no number is a heading; a total row is checked against the assets, never one of them.
    if (!name || (bv === null && dv === null)) continue
    if (/^total\b/i.test(name)) { totalRows.push({ row: r.row, basis: bv, depreciation: dv }); continue }
    if (dv === null) none.push(name)
    d += dv ?? 0; bsum += bv ?? 0
    const when = placed && r.cells[placed] ? String(r.cells[placed]).trim() : ''
    out.lines.push({ ref: `${file} row ${r.row}`, fields: {
      description: name, ...(bv !== null ? { basis: bv } : {}), ...(dv !== null ? { depreciation: dv, amount: dv } : {}),
      ...(when ? { placed: day(when) ?? when } : {}), ...(rec && r.cells[rec] ? { recovery: String(r.cells[rec]).trim() } : {}),
      ...(method && r.cells[method] ? { method: String(r.cells[method]).trim() } : {}), ...(conv && r.cells[conv] ? { convention: String(r.cells[conv]).trim() } : {}),
      ...Object.fromEntries(extra.map(([k, c]) => [k, String(r.cells[c!] ?? '').trim()]).filter(([, v]) => v)),
    } })
  }
  out.totals.depreciation = cents(d); out.totals.amount = cents(d); out.totals.basis = cents(bsum)
  if (none.length) out.flags.push({ code: 'no_depreciation', text: `No depreciation stated for ${none.slice(0, 3).join(', ')}${none.length > 3 ? ` and ${none.length - 3} more` : ''}: not counted until it is.` })
  for (const tr of totalRows) {
    const off = [['depreciation', tr.depreciation, out.totals.depreciation], ['basis', tr.basis, out.totals.basis]].filter(([, said, sum]) => said !== null && Math.abs(Number(said) - Number(sum)) > 0.005) as Array<[string, number, number]>
    for (const [what, said, sum] of off) out.flags.push({ code: 'total_off', text: `The total row (row ${tr.row}) gives ${what} ${said2(said)}; the assets come to ${said2(sum)}. The assets are counted, not the total row.` })
  }
  // R6.14 item 5: an asset with no cost or other basis stays a line with its depreciation as stated; its cost is asked.
  for (const l of out.lines.filter((x) => x.fields.basis === undefined)) {
    const name = String(l.fields.description)
    out.questions.push({
      code: codeFor('basis', name),
      text: `${name} has no cost or other basis (${l.ref}): what did it cost? Its depreciation${typeof l.fields.depreciation === 'number' ? `, ${said2(l.fields.depreciation)},` : ''} is counted as the list states it, but its schedule cannot be checked, and the list's total basis leaves it out until the cost is given.`,
      covers: [l.ref], proposed: '',
      reason: `the "${basis}" cell on its row is blank; a cost is never guessed`,
    })
  }
  // R6.14 item 5: a machine that gives two of its rated power, load factor and share of its place's hours is asked the
  // third (its energy an hour needs all three). One that gives only its power (a welder) is not a running machine here.
  const said = (k: string) => (k === 'power_kw' ? 'rated power' : k === 'load_factor' ? 'load factor' : "share of its place's hours")
  const energy = ['power_kw', 'load_factor', 'hours_share'] as const
  const has = (l: Line, k: string) => String(l.fields[k] ?? '').trim() !== ''
  if (energy.every((k) => col(k))) {
    for (const l of out.lines) {
      const given = energy.filter((k) => has(l, k))
      if (given.length !== 2) continue
      const lacking = energy.find((k) => !has(l, k))!
      const name = String(l.fields.description), place = String(l.fields.place ?? '').trim()
      // Shown, never taken: the one value every other machine at the same place gives for it, if they agree.
      const peers = out.lines.filter((x) => x !== l && has(x, lacking) && (!place || String(x.fields.place ?? '').trim() === place)).map((x) => String(x.fields[lacking]).trim())
      const common = peers.length && peers.every((v) => v === peers[0]) ? peers[0] : ''
      out.questions.push({
        code: codeFor(lacking, name),
        text: `${name} gives its ${given.map(said).join(' and ')} and no ${said(lacking)} (${l.ref}): what is it? Without it, its energy an hour is not worked out; its depreciation is read as stated.`,
        covers: [l.ref], proposed: common,
        reason: common ? `the other ${peers.length} machine${peers.length === 1 ? '' : 's'}${place ? ` at ${place}` : ''} give ${common}; shown, not taken` : `the "${col(lacking)}" cell on its row is blank`,
      })
    }
  }
  out.values.assets = out.lines.length
  simulatedTag(t, out)
  return out
}
