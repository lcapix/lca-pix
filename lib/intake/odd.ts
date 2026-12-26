/**
 * Rows of a parts list that do not look like its others (T6-closed-file-5.md): a charge among the parts ("Freight"), a row
 * with no number where every other has one, a name with nothing beside it, one of two choices. The reader has a view of
 * each, and says why; the person says which are parts, in one question, before a product is made from the list. A row the
 * file itself settles (its own total, "do not fit", 0 of it) is not asked about: it is named on the reading.
 */
import type { Question } from './read'

export const ODD_ROWS = 'odd_rows'
export const A_PART = 'a part'
export const NOT_A_PART = 'not a part'

export interface OddRow {
  row: number
  /** What the row says, short: its name, with its amount where it gives one. */
  says: string
  /** What the reader takes it for, and why it is unlike the others. */
  part: boolean
  why: string
}

const flat = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[\s_]+/g, ' ').trim()
/** Words put before a charge: "Estimated shipping", "Import duty", "Total freight". */
const BEFORE = '(?:(?:est(?:imated|\\.)?|approx(?:\\.|imate)?|total|extra|other|misc(?:\\.|ellaneous)?|import|export|sea|air|local|domestic|international|inbound|outbound|return|standard|express|plus|incl(?:uding|\\.)?|and|&|\\+) )*'
/** A charge that says so wherever a name begins with it, and one that does only when it is all the name says. */
const BEGINS = 'freight|shipping|shipment|postage|courier|customs|dut(?:y|ies)|surcharges?|sales tax|labou?r|man-? ?hours?|versand\\w*|fracht\\w*|portokosten|gastos de envio|coste? de envio|frais de (?:port|livraison)|frete|flete|verzend\\w+|spese di spedizione|mano de obra|mao de obra|main d.?oeuvre|arbeits(?:kosten|zeit)|aranceles'
const WHOLE = 'delivery|handling|packing and handling|tax(?:es)?|vat|gst|hst|iva|tva|mwst|ust|tariffs?|discounts?|rebates?|coupons?|insurance|overheads?|contingency|tooling|set-?up|nre|envios?|portes|porto|livraison|spedizione|transport(?:e|ation)?|impuestos?|impostos?|services?|fees?|bank charges?'
const COST = '(?: ?(?:&|and|\\+|/) ?\\w+)?(?: (?:costs?|charges?|fees?|rates?|expenses?|time|surcharges?|to [\\w ]+|from [\\w ]+|\\(.*\\)))*'
const CHARGE = new RegExp(`^\\W*${BEFORE}(?:(?:${BEGINS})\\b|(?:${WHOLE})${COST}\\W*$)`)
const ENDS = /^(?:\S+ ){0,4}(?:(?:freight|shipping|postage|courier)(?: (?:costs?|charges?|fees?))?|(?:delivery|handling|tax|import|customs|labou?r|assembly|set-?up|tooling|engineering|machining|printing|soldering|bank|service|stencil|mou?ld|programming|testing) (?:costs?|charges?|fees?|surcharges?))\W*$/
/** What is a thing though it begins with such a word: "Shipping box", "Freight container". */
const A_THING = /^\W*(?:\w+ )?(?:freight|shipping|shipment|courier|postage|labou?r|customs|duty|duties) (?:box|cartons?|crates?|containers?|labels?|bags?|tubes?|cases?|envelopes?|pallets?|foam|inserts?|materials?|covers?|locks?|braces?|brackets?|tags?|tape|mailers?|elevators?|cycle|law|plugs?|caps?)/
/** Whether a cell names a charge or a service and not a part: "Freight", "Shipping to US", "Assembly cost", "VAT 20%". */
export function isCharge(cell: string | undefined): boolean {
  const s = flat(cell ?? '').replace(/ ?\d+([.,]\d+)? ?%/g, '')
  return s !== '' && s.length <= 80 && !A_THING.test(s) && !/\bfree (shipping|delivery|postage)\b/.test(s) && (CHARGE.test(s) || ENDS.test(s))
}

/** An answer as it is kept: "not a part: 24, 31; a part: 7". Rows it does not name are not settled by it. */
export function oddAnswer(rows: Array<{ row: number; part: boolean }>): string {
  const of = (part: boolean) => rows.filter((r) => r.part === part).map((r) => r.row).sort((a, b) => a - b)
  return [[NOT_A_PART, of(false)], [A_PART, of(true)]].filter(([, ns]) => ns.length).map(([w, ns]) => `${w}: ${(ns as number[]).join(', ')}`).join('; ')
}
export function rowsDecided(answer: string | undefined): Map<number, boolean> {
  const out = new Map<number, boolean>()
  for (const said of (answer ?? '').split(';')) {
    const m = /^\s*(not a part|a part)\s*:\s*([\d,\s]+)$/i.exec(said)
    if (m) for (const n of m[2].split(',')) if (n.trim()) out.set(Number(n), m[1].toLowerCase() === A_PART)
  }
  return out
}

/** The one question about them, with a proposal for each row; null when every row looks like the others. */
export function oddQuestion(rows: OddRow[], file: string, decided: Map<number, boolean>): Question | null {
  if (!rows.length) return null
  const all = [...rows].sort((a, b) => a.row - b.row).map((r) => ({ ...r, part: decided.get(r.row) ?? r.part }))
  return {
    code: ODD_ROWS,
    text: `${all.length === 1 ? 'One row does' : `${all.length} rows do`} not look like the others on this list. ${all.length === 1 ? 'Is it a part' : 'Which are parts'} of the product?`,
    covers: all.map((r) => `${file} row ${r.row}`),
    proposed: oddAnswer(all),
    reason: 'A row that is not a part is left out of the product, its cost and its carbon, and named on the reading.',
    proposals: Object.fromEntries(all.map((r) => [`${file} row ${r.row}`, { value: r.part ? A_PART : NOT_A_PART, reason: `${r.says}: ${r.why}` }])),
  }
}
