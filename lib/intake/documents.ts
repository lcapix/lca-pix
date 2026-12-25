/**
 * Layers 3 to 6 for documents (stage C2): EPDs, safety data sheets and invoices
 * read from a PDF's text (the file's own text layer, or the local OCR for a
 * scan) by fixed rules. Every value says where it was read (page, row, column).
 * Every check the document allows is made: an EPD's module totals and its
 * GWP split, a safety sheet's composition, an invoice's arithmetic. Names of
 * people on a page are never read into a value.
 */
import { isAudit, readAudit } from './audit'
import Decimal from 'decimal.js'
import { serviceOf, type Kind, type Proposal } from './rules'
import type { Flag, Line, OpenValue, Question, Read } from './read'
import { allRows, joinFrags, toRows, type Frag, type PdfPage, type PdfText, type Row } from './pdf'

const blank = (): Read => ({ lines: [], totals: {}, values: {}, questions: [], flags: [], refs: {}, notes: [] })
const centre = (f: Frag) => f.x + f.w / 2
const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

// ── Kind ─────────────────────────────────────────────────────────────────────

/** A CAS registry number with a valid check digit (the last digit; weights 1, 2, 3, ... from the right). */
export function casValid(cas: string): boolean {
  const m = /^(\d{2,7})-(\d{2})-(\d)$/.exec(cas)
  if (!m) return false
  const digits = (m[1] + m[2]).split('').reverse().map(Number)
  return digits.reduce((s, d, i) => s + d * (i + 1), 0) % 10 === Number(m[3])
}
const CAS = /(?<![\d-])(\d{2,7}-\d{2}-\d)(?![\d-])/g
const casIn = (text: string) => [...text.matchAll(CAS)].map((m) => m[1])

export function classifyDocument(doc: PdfText): Proposal<Kind> {
  const rows = allRows(doc)
  const early = rows.filter((r) => r.page <= 2).map((r) => r.text).join('\n')
  const all = rows.map((r) => r.text).join('\n')
  if (/environmental\s+product\s+declaration/i.test(early) && /declared\s+unit|EN\s*15804|ISO\s*21930/i.test(all)) {
    return { value: 'epd', reason: 'calls itself an Environmental Product Declaration and states a declared unit or its standard', sure: true }
  }
  if (/safety\s+data\s+sheet|\bM?SDS\b/i.test(early) && (casIn(all).some(casValid) || rows.some((r) => SECTION.test(r.text) && /composition|ingredients/i.test(r.text)))) {
    return { value: 'sds', reason: 'a (material) safety data sheet: CAS numbers or a composition section', sure: true }
  }
  if (/\binvoice\b/i.test(early) && /amount\s+due|balance\s+due|total\s+due|invoice\s+total/i.test(all)) {
    return { value: 'invoice', reason: 'calls itself an invoice and states an amount due', sure: true }
  }
  // V2 sprint, T7: an energy audit report whose recommended measures can be read and whose sums hold.
  if (isAudit(doc)) return { value: 'recommendations', reason: 'an energy audit report: its recommended measures, each with a cost, a saving a year and a payback that agree', sure: true }
  // Doc 14 item 3: a utility's bill names what it supplies, a service period or a meter, and an amount due.
  if (/\b(water|wastewater|sewer|electric(ity)?|natural\s+gas)\b/i.test(early) && /(service|billing)\s+period|meter\s+(number|no\b)/i.test(all) && /amount\s+due|total\s+due|total\s+current\s+charges/i.test(all)) {
    return { value: 'utility_bill', reason: "a utility's bill: what it supplies, a service period or meter, and an amount due", sure: true }
  }
  return { value: 'unknown', reason: 'no rule recognised this document', sure: false }
}

/**
 * A document recognised but not fully read (its layout is new): one question naming what was not read, so the
 * person supplies it or confirms the layout (C2.6). Nothing missing is ever stated as absent.
 */
function layoutUnknown(out: Read, file: string, kind: string, missing: string[], also?: { text: string; covers: string }): void {
  if (!missing.length) return
  out.questions.push({
    code: 'layout_unknown',
    text: `This ${kind}'s layout is new to the reader: ${missing.join('; ')} could not be read.${also ? ` ${also.text}` : ''} Give ${missing.length > 1 ? 'them' : 'it'} from the document, or confirm where ${missing.length > 1 ? 'they are' : 'it is'}; the answer is kept for documents like this one.`,
    covers: [...missing.map((m) => `${file}: ${m}`), ...(also ? [`${file}: ${also.covers}`] : [])],
    proposed: '',
    reason: 'the fixed rules recognised the document but not where these values sit',
  })
}

// ── Numbers, money, dates ────────────────────────────────────────────────────

/** A printed number and half a unit of its last printed digit (the most its rounding can hide). */
export interface Printed {
  value: Decimal
  half: Decimal
  text: string
}

/**
 * A number as an EPD prints it ("1.14", "3.32E-04", "-1.06E-14", "2.1E+01").
 * null: declared absent ("-", "MND", "MNR", "ND"); undefined: not a number.
 * A printed zero is taken as exactly zero.
 */
export function parsePrinted(raw: string): Printed | null | undefined {
  const t = raw.replace(/\s+/g, '').replace(/[−–—]/g, '-')
  if (t === '' || /^(-|MND|MNR|ND|n\.?d\.?|n\/a)$/i.test(t)) return null
  const m = /^([+-]?)(\d+)(?:[.,](\d+))?(?:E([+-]?\d+))?$/i.exec(t)
  if (!m) return undefined
  const decimals = m[3]?.length ?? 0
  const exp = m[4] ? Number(m[4]) : 0
  const value = new Decimal(`${m[1]}${m[2]}${m[3] ? `.${m[3]}` : ''}e${exp}`)
  const half = value.isZero() ? new Decimal(0) : new Decimal(10).pow(exp - decimals).div(2)
  return { value, half, text: t }
}

/** Money as printed: "$1,234.56", "439.55". "439. 55" (a scan's split) is joined and said to be repaired. */
export function parseMoney(raw: string): { value: Decimal; repaired: boolean } | null {
  const t = raw.replace(/US\$|\$|USD|EUR|€/gi, '').trim()
  if (/^-?\d{1,3}(?:,\d{3})*(?:\.\d{2})?$|^-?\d+(?:\.\d{2})?$/.test(t)) return { value: new Decimal(t.replace(/,/g, '')), repaired: false }
  const split = /^(\d{1,3}(?:,\d{3})*|\d+)\.\s+(\d{2})$/.exec(t)
  if (split) return { value: new Decimal(`${split[1].replace(/,/g, '')}.${split[2]}`), repaired: true }
  return null
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
}
const iso = (y: number, m: number, d: number): string | null => {
  if (m < 1 || m > 12 || d < 1) return null
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate()
  if (d > days) return null
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}
export type DateOrder = 'mdy' | 'dmy'

/**
 * A date in a document: ISO, dotted (European, day first), "June 30, 2027", "20-Jul-2018", or slashed. A slashed
 * date whose order cannot be told from itself takes the document's order, else it is ambiguous (asked, never guessed).
 */
export function parseDate(s: string, order?: DateOrder): string | 'ambiguous' | null {
  let m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(s)
  if (m) return iso(+m[1], +m[2], +m[3])
  m = /\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/.exec(s)
  if (m) return iso(+m[3], +m[2], +m[1])
  m = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\b/.exec(s)
  const month = m ? (MONTHS[m[1].slice(0, 4).toLowerCase()] ?? MONTHS[m[1].slice(0, 3).toLowerCase()]) : undefined
  if (m && month) return iso(+m[3], month, +m[2])
  m = /\b(\d{1,2})[\s-]([A-Za-z]{3,9})[\s-](\d{4})\b/.exec(s)
  if (m && MONTHS[m[2].slice(0, 3).toLowerCase()]) return iso(+m[3], MONTHS[m[2].slice(0, 3).toLowerCase()], +m[1])
  m = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(s)
  if (m) {
    const a = +m[1], b = +m[2], y = +m[3]
    if (a > 12) return iso(y, b, a)
    if (b > 12) return iso(y, a, b)
    if (a === b) return iso(y, a, b)
    return order === 'mdy' ? iso(y, a, b) : order === 'dmy' ? iso(y, b, a) : 'ambiguous'
  }
  return null
}

/** The order of a document's slashed dates, from any one that can only be read one way. */
export function dateOrder(text: string): DateOrder | undefined {
  let mdy = false, dmy = false
  for (const m of text.matchAll(/\b(\d{1,2})\/(\d{1,2})\/\d{4}\b/g)) {
    if (+m[1] > 12) dmy = true
    if (+m[2] > 12) mdy = true
  }
  return mdy && !dmy ? 'mdy' : dmy && !mdy ? 'dmy' : undefined
}

// ── Label and value ──────────────────────────────────────────────────────────

interface Found {
  text: string
  page: number
  y: number
  label: string
}

/**
 * Values printed to the right of a label (the same line, give or take a scan's wobble), or after it in the same
 * fragment; with `below`, also the next line under the label's start. In reading order, every occurrence.
 */
function valuesAfter(doc: PdfText, label: RegExp, opts: { below?: boolean } = {}): Found[] {
  const out: Found[] = []
  for (const page of doc.pages) {
    const rows = toRows(page)
    for (const [ri, r] of rows.entries()) {
      const sorted = [...r.frags].sort((a, b) => a.x - b.x)
      for (let i = 0; i < sorted.length; i++) {
        const acc = joinFrags(sorted.slice(0, i + 1))
        const m = label.exec(acc)
        if (!m) continue
        const lab = sorted[i]
        // What follows the label inside its own fragment, then what is printed to its right on the nearest line.
        const rest = acc.slice(m.index + m[0].length).replace(/^[\s:;#.]+/, '').trim()
        const tol = Math.max(8, lab.h * 0.8)
        const right = page.frags.filter((f) => f.x >= lab.x + lab.w - 1 && Math.abs(f.y - lab.y) <= tol && !sorted.slice(0, i + 1).includes(f))
        let line: Frag[] = []
        if (right.length) {
          const nearest = Math.min(...right.map((f) => Math.abs(f.y - lab.y)))
          line = right.filter((f) => Math.abs(Math.abs(f.y - lab.y) - nearest) <= 2)
        }
        const text = [rest, joinFrags(line)].filter(Boolean).join(' ').trim()
        if (text) out.push({ text, page: page.page, y: line[0]?.y ?? r.y, label: m[0] })
        else if (opts.below) {
          // The value on the next line, under the label's first fragment (a two-line field: label above, value below).
          const first = sorted[0]
          const next = rows.slice(ri + 1).find((n) => n.y - r.y <= 20 && n.frags.some((f) => Math.abs(f.x - first.x) <= 4))
          if (next) {
            const run = [...next.frags].sort((a, b) => a.x - b.x).filter((f) => f.x >= first.x - 4)
            const kept: Frag[] = []
            for (const f of run) {
              const last = kept[kept.length - 1]
              if (last && f.x - (last.x + last.w) > 2 * Math.min(last.h, 12)) break
              kept.push(f)
            }
            if (kept.length) out.push({ text: joinFrags(kept), page: page.page, y: next.y, label: m[0] })
          }
        }
        break
      }
    }
  }
  return out
}

const ref = (f: Found, what = f.text) => `page ${f.page}, "${f.label}": ${what}`

// ── EPD ──────────────────────────────────────────────────────────────────────

const MODULE = /^(A\d(?:\s*[-–]\s*A\d)?|B\d|C\d(?:\/\d)?|D(?:\/\d)?|Total)$/i
/** A product or formula code heading a column: letters and digits joined by "-", "." or "/" ("RWS8-00005"). */
const PRODUCT_CODE = /^(?=[A-Z0-9./-]*\d)(?=[A-Z0-9./-]*[A-Z])[A-Z0-9]{2,}(?:[-./][A-Z0-9]+)+$/

/** An EPD's labels for where its product is made, and for where it is sold. */
// Anchored at the start of a printed line, so a sentence that only mentions "the geographic coverage of data" is no label.
const GEO_MADE = /^(?:\d+(?:\.\d+)*\s+)?(?:geographic(?:al)?\s+(?:scope|coverage|representativeness|area)|region\s+of\s+(?:production|manufacture))\b|^lifespan\s*:/i
const GEO_SOLD = /^markets?\s+of\s+applicability/i
/** Region names an EPD prints, as the short names a factor's geography takes (US, Europe, global). */
const REGION_NAMES: Array<[RegExp, string]> = [
  [/\bglobal\b|\bworld(?:wide)?\b/i, 'global'], [/\bnorth(?:ern)?\s+america\b/i, 'North America'],
  [/\bunited\s+states\b/i, 'US'], [/\bU\.S\.A?\.?(?=\s|,|$)|\bUSA\b|\bUS\b/, 'US'], [/\bcanada\b/i, 'Canada'], [/\bmexico\b/i, 'Mexico'],
  [/\beurope(?:an\s+union)?\b|\bEU\b/i, 'Europe'], [/\bgermany\b/i, 'Germany'], [/\bfrance\b/i, 'France'], [/\bitaly\b/i, 'Italy'],
  [/\bspain\b/i, 'Spain'], [/\bunited\s+kingdom\b/i, 'United Kingdom'], [/\bUK\b/, 'United Kingdom'], [/\bnetherlands\b/i, 'Netherlands'],
  [/\bbelgium\b/i, 'Belgium'], [/\baustria\b/i, 'Austria'], [/\bswitzerland\b/i, 'Switzerland'], [/\bsweden\b/i, 'Sweden'],
  [/\bnorway\b/i, 'Norway'], [/\bfinland\b/i, 'Finland'], [/\bdenmark\b/i, 'Denmark'], [/\bpoland\b/i, 'Poland'],
  [/\bturkey\b|\btürkiye\b/i, 'Turkey'], [/\bchina\b/i, 'China'], [/\bindia\b/i, 'India'], [/\bjapan\b/i, 'Japan'],
  [/\bkorea\b/i, 'Korea'], [/\bbrazil\b/i, 'Brazil'], [/\baustralia\b/i, 'Australia'],
]
/** The first region a label's text names, by where it is printed; null when it names none. */
export function regionIn(text: string): string | null {
  const hits = REGION_NAMES.map(([re, name]) => ({ at: re.exec(text)?.index ?? -1, name })).filter((h) => h.at >= 0)
  return hits.length ? hits.sort((a, b) => a.at - b.at)[0].name : null
}

interface Column { name: string; cx: number; left: number; right: number }
interface Cell { printed: Printed | null | undefined; text: string; split?: boolean }
export interface ResultRow { label: string; unit: string; cells: Record<string, Cell>; method?: string; y: number }
export interface ResultTable { page: number; y: number; by: 'module' | 'product'; columns: Column[]; rows: ResultRow[]; title: string }

/**
 * Results tables: a header line with at least three module columns (A1, A2, A3, A1-A3, C3/1, D, Total, ...).
 * Each column spans halfway to its neighbours; each row is the band around one label (labels sit at the table's
 * left edge; a label ending in "-" or followed by a lower-case or "(" line continues). A cell is every fragment in
 * its column and band, top to bottom, so "-1.49E" over "+03" reads -1.49E+03 and "1.98E" "-" "10" reads 1.98E-10.
 */
export function resultTables(doc: PdfText): ResultTable[] {
  const tables: ResultTable[] = []
  for (const page of doc.pages) {
    const rows = toRows(page)
    // A header: three or more module columns (A1, A2, A3, A1-A3, C3/1, D, Total), or two or more product codes
    // (an EPD that covers several products or formulas, one column each, totals for its declared boundary).
    const headers = rows.map((r) => {
      // A module name printed in touching pieces ("A1" "-" "A3", Hydro from table 7 on) is one column.
      const merged: Frag[] = []
      for (const f of [...r.frags].sort((a, b) => a.x - b.x)) {
        const last = merged[merged.length - 1]
        if (last && f.x - (last.x + last.w) <= 4 && /^(A\d|A\d\s*[-–—]|[-–—])$/.test(last.s.trim()) && /^([-–—]|A\d|[-–—]\s*A\d)$/.test(f.s.trim())) {
          merged[merged.length - 1] = { ...last, s: `${last.s.trim()}${f.s.trim()}`.replace(/[–—]/g, '-'), w: f.x + f.w - last.x }
        } else merged.push(f)
      }
      r = { ...r, frags: merged }
      const mods = r.frags.filter((f) => MODULE.test(f.s.trim()))
      // A module code that goes on in words ("A1-A3 incl." over "rollforming", GALVASPAN) is a column of its own, so
      // its figures do not fall into the module's (C2.12).
      const more = r.frags.filter((f) => /^A\d\s*[-–]\s*A\d\s+[A-Za-z]/.test(f.s.trim()))
      if (mods.length >= 3) return { r, by: 'module' as const, heads: [...mods, ...more] }
      const codes = r.frags.filter((f) => PRODUCT_CODE.test(f.s.trim()))
      return codes.length >= 2 ? { r, by: 'product' as const, heads: codes } : null
    }).filter((x): x is NonNullable<typeof x> => !!x)
    headers.forEach(({ r: h, by, heads }, hi) => {
      const end = hi + 1 < headers.length ? headers[hi + 1].r.y : page.height
      const mods = heads
        .map((f) => ({ name: f.s.trim().replace(/\s+/g, '').replace(/–/g, '-'), cx: centre(f) }))
        .sort((a, b) => a.cx - b.cx)
      const columns: Column[] = mods.map((m, i) => {
        const prev = mods[i - 1], next = mods[i + 1]
        const step = next ? next.cx - m.cx : prev ? m.cx - prev.cx : 40
        return { name: m.name, cx: m.cx, left: prev ? (prev.cx + m.cx) / 2 : m.cx - step / 2, right: next ? (m.cx + next.cx) / 2 : m.cx + step / 2 }
      })
      // A header that still names a module twice ("A1 A2 A3 A1 – A3" not joined) cannot place its values: not read.
      if (new Set(columns.map((c) => c.name.toUpperCase())).size !== columns.length) return
      const valueLeft = columns[0].left
      const body = glueNumbers(page.frags.filter((f) => f.y > h.y + 1 && f.y < end - 1))
      if (!body.length) return
      const bodyRows = toRows({ ...page, frags: body } as PdfPage)
      // A results line has whole numbers in at least two columns (a footer's "EPD 341" has one).
      const colOf = (f: Frag) => columns.findIndex((c) => centre(f) >= c.left && centre(f) < c.right)
      const numbersIn = (r: Row) => new Set(r.frags.filter((f) => centre(f) >= valueLeft && parsePrinted(f.s)).map(colOf)).size
      const numeric = bodyRows.filter((r) => numbersIn(r) >= 2)
      if (!numeric.length) return
      // The table's left edge: the leftmost words among the lines within the numbers' span (labels may sit on lines
      // of their own, above and below their numbers; footnotes further down may start further left).
      const spanTop = Math.min(...numeric.map((r) => r.y)) - 15, spanBottom = Math.max(...numeric.map((r) => r.y)) + 15
      const firstWords = bodyRows.filter((r) => r.y >= spanTop && r.y <= spanBottom)
        .map((r) => [...r.frags].sort((a, b) => a.x - b.x)[0])
        .filter((f) => centre(f) < valueLeft && parsePrinted(f.s) === undefined)
      if (!firstWords.length) return
      const labelX = Math.min(...firstWords.map((f) => f.x))

      // Label lines at the left edge, then labels: a line continues the one above when that one ends in "-" or ","
      // or leaves a bracket open, when it starts in lower case or "(", or when the line above has no numbers and this
      // one has them (a label wrapped over its numbers).
      const lines: Array<{ y: number; text: string; frags: Frag[]; numbers: boolean }> = []
      for (const r of bodyRows) {
        const sorted = [...r.frags].sort((a, b) => a.x - b.x)
        if (Math.abs(sorted[0].x - labelX) > 3) continue
        const parts = [sorted[0]]
        for (const f of sorted.slice(1)) {
          const last = parts[parts.length - 1]
          if (centre(f) >= valueLeft || f.x - (last.x + last.w) > 2 * Math.min(last.h, 12)) break
          parts.push(f)
        }
        lines.push({ y: r.y, text: joinFrags(parts), frags: parts, numbers: numbersIn(r) >= 1 })
      }
      const open = (t: string) => (t.match(/[[(]/g)?.length ?? 0) > (t.match(/[\])]/g)?.length ?? 0)
      type Band = { top: number; bottom: number; text: string; frags: Frag[]; numbers: boolean }
      let labels: Band[] = []
      for (const l of lines) {
        const prev = labels[labels.length - 1]
        const continues = prev && l.y - prev.bottom <= 14 &&
          (/[-,]$/.test(prev.text) || open(prev.text) || /^[a-z(]/.test(l.text) || (!prev.numbers && l.numbers))
        if (continues) {
          prev.text = prev.text.endsWith('-') ? prev.text + l.text : `${prev.text} ${l.text}`
          prev.bottom = l.y
          prev.frags.push(...l.frags)
          prev.numbers = prev.numbers || l.numbers
        } else labels.push({ top: l.y, bottom: l.y, text: l.text, frags: [...l.frags], numbers: l.numbers })
      }
      // Labels centred in their column (not at its left edge) leave most number lines without one: then each number
      // line anchors its own band, and its label is the words beside it in that band.
      const covered = numeric.filter((n) => labels.some((l) => n.y >= l.top - 8 && n.y <= l.bottom + 8)).length
      if (covered < numeric.length / 2) {
        labels = numeric.map((n, i) => {
          const top = i > 0 ? (numeric[i - 1].y + n.y) / 2 : n.y - 12
          const bottom = i + 1 < numeric.length ? (n.y + numeric[i + 1].y) / 2 : n.y + 12
          const words = body.filter((f) => f.y > top && f.y <= bottom && centre(f) < valueLeft && parsePrinted(f.s) === undefined)
          const text = toRows({ ...page, frags: words } as PdfPage).map((r) => r.text).join(' ').replace(/-\s+/g, '-')
          return { top: n.y, bottom: n.y, text, frags: words, numbers: true }
        })
      }
      const mids = labels.map((l) => (l.top + l.bottom) / 2)
      const typical = median(mids.slice(1).map((c, i) => c - mids[i])) || 20
      const methods = bodyRows
        .map((r) => ({ y: r.y, m: /impact\s+assessment\s+method\s*:?\s*(.+)$/i.exec(r.text)?.[1]?.trim() }))
        .filter((x): x is { y: number; m: string } => !!x.m)

      const out: ResultRow[] = []
      labels.forEach((l, i) => {
        const c = mids[i]
        const top = i > 0 ? (mids[i - 1] + c) / 2 : Math.max(h.y + 1, c - typical / 2)
        const bottom = i + 1 < labels.length ? (c + mids[i + 1]) / 2 : Math.min(end, c + typical / 2)
        const inBand = body.filter((f) => f.y > top && f.y <= bottom && !l.frags.includes(f))
        const cells: Record<string, Cell> = {}
        for (const col of columns) {
          const fs = inBand.filter((f) => centre(f) >= col.left && centre(f) < col.right && centre(f) >= valueLeft)
            .sort((a, b) => Math.round(a.y) - Math.round(b.y) || a.x - b.x)
          if (!fs.length) continue
          // Pieces on several lines make one number only when each upper piece is not a number by itself
          // ("-1.49E" over "+03"); two whole numbers in one band are two values, and the cell is not read.
          const lineTexts = toRows({ ...page, frags: fs } as PdfPage).map((r) => r.frags.map((f) => f.s).join(''))
          const raw = lineTexts.join('')
          const split = lineTexts.length > 1 && lineTexts.slice(0, -1).some((t) => parsePrinted(t) !== undefined)
          cells[col.name] = split ? { printed: undefined, text: lineTexts.join(' | '), split: true } : { printed: parsePrinted(raw), text: joinFrags(fs) || raw }
        }
        if (!Object.values(cells).some((x) => x.printed)) return
        const labelEnd = Math.max(...l.frags.map((f) => f.x + f.w))
        const unitFrags = inBand.filter((f) => centre(f) < valueLeft && f.x > labelEnd + 5)
        const unitRows = toRows({ ...page, frags: unitFrags } as PdfPage).map((r) => r.text)
        let unit = unitRows.join(' ').replace(/CO\s+2/g, 'CO2').replace(/\s+/g, ' ').trim()
        // No unit column: the unit printed in the label, in brackets ("... [kg CO2 eq.]", "(kg SO2 eq.)") or run into
        // it ("Global Warming Potential eq. kg CO2").
        if (!unit) unit = /[[(]\s*((?:kg|t|tonnes?|g|MJ|kWh|m3|m2|mol)\b[^\])]*)[\])]/i.exec(l.text)?.[1]?.replace(/CO\s+2/g, 'CO2').trim() ?? ''
        if (!unit) unit = /(?:eq\.?\s*)?\b(kg|tonnes?|t)\s*CO\s*2(?:\s*eq\.?)?/i.exec(l.text)?.[0]?.replace(/CO\s+2/g, 'CO2').trim() ?? ''
        const method = [...methods].reverse().find((x) => x.y < c)?.m
        out.push({ label: l.text, unit, cells, y: c, ...(method ? { method } : {}) })
      })
      // Its caption: the nearest "Table N ..." line above the header (within 80 pt), else the line just above; when
      // that line is data or another header (the table sits under another one), the title of the table above it on
      // the same page (C2.12: GALVASPAN's "Results for 1 m2 ... in 1.00mm", not "Environmental Impacts EET MJ 0 0").
      const above = rows.filter((r) => r.y < h.y - 1 && h.y - r.y <= 80)
      const tableLine = [...above].reverse().find((r) => /^table\s*\d+/i.test(r.text))
      const lineAbove = above[above.length - 1]
      const isData = (r: Row) => r.text.split(/\s+/).filter((tok) => parsePrinted(tok) != null).length >= 2 || r.frags.filter((f) => MODULE.test(f.s.trim())).length >= 3
      const before = [...tables].reverse().find((t) => t.page === page.page)
      const title = tableLine?.text ?? (lineAbove && isData(lineAbove) && before ? before.title : lineAbove?.text ?? '')
      if (out.length) tables.push({ page: page.page, y: h.y, by, columns, rows: out, title })
    })
  }
  return tables
}

/**
 * Pieces of one printed number that touch on a line ("-" "1.85E" "-" "22", at most 1.5 pt apart) become one
 * fragment, so a sign printed just left of its number is not given to the column next door.
 */
function glueNumbers(frags: Frag[]): Frag[] {
  const piece = /^[-+−–0-9.,Ee]+$/
  const out: Frag[] = []
  for (const f of [...frags].sort((a, b) => Math.round(a.y) - Math.round(b.y) || a.x - b.x)) {
    const last = out[out.length - 1]
    if (last && Math.abs(last.y - f.y) <= 1 && piece.test(last.s.trim()) && piece.test(f.s.trim()) && f.x - (last.x + last.w) <= 1.5) {
      out[out.length - 1] = { ...last, s: last.s.trim() + f.s.trim(), w: f.x + f.w - last.x, h: Math.max(last.h, f.h) }
    } else out.push(f)
  }
  return out
}

const sci = (d: Decimal) => (d.isZero() ? '0' : d.abs().gte(0.01) && d.abs().lt(100000) ? d.toSignificantDigits(4).toString() : d.toExponential(2).toUpperCase())

/**
 * Which part of global warming a results row reports, by its words, not one spelling ("GWP-fossil", "Climate
 * Change, fossil - GWPf", "Greenhouse potential - fossil"): null when it is no GWP row (or the separate GWP-GHG).
 */
export function gwpPart(label: string): 'total' | 'fossil' | 'biogenic' | 'luluc' | 'plain' | null {
  const l = label.toLowerCase()
  if (!/global\s+warming|gwp|climate\s+change|greenhouse/.test(l) || /gwp[-\s]*ghg/.test(l)) return null
  if (/\b(excl|incl)\.?\s+biogenic/.test(l)) return 'plain'
  if (/land\s*use|luluc|gwpluc/.test(l)) return 'luluc'
  if (/biogenic|gwpb\b/.test(l)) return 'biogenic'
  if (/fossil|gwpf\b/.test(l)) return 'fossil'
  if (/total|gwptot/.test(l)) return 'total'
  return 'plain'
}

/**
 * R1: a row's TRACI 2.1 category beside GWP, by its label and its unit together (an EN 15804+A2 table's acidification is
 * in mol H+ eq, not kg SO2 eq: a different method, never read as TRACI's). Null for any other row.
 */
export function traciCategory(label: string, unit: string): 'odp' | 'acid' | 'eutro' | 'smog' | 'pm' | null {
  const l = label.toLowerCase(), u = unit.replace(/\s+/g, ' ')
  if (/ozone\s+depletion|\bodp\b/.test(l) && /\b(R11|R-11|CFC[- ]?11)\b/i.test(u)) return 'odp'
  if (/acidification|\bap\b/.test(l) && /\bSO2\b/i.test(u)) return 'acid'
  if (/eutrophication|\bep\b/.test(l) && /\bN\s*eq/i.test(u)) return 'eutro'
  if (/smog|photochemical/.test(l) && /\bO3\b/i.test(u)) return 'smog'
  if (/particulate|respiratory/.test(l) && /PM\s*2[.,]?5/i.test(u)) return 'pm'
  return null
}

/** Rows whose modules do not add to the Total or A1-A3 column, and a GWP total that is not fossil + biogenic + land use. */
export function untiedRows(t: ResultTable): string[] {
  const out: string[] = []
  const single = t.columns.filter((c) => /^[A-D]\d$/i.test(c.name))
  const total = t.columns.find((c) => /^total$/i.test(c.name))
  if (total && single.length >= 2) {
    for (const r of t.rows) {
      const tot = r.cells[total.name]?.printed
      if (!tot) continue
      const terms = single.map((c) => ({ c, p: r.cells[c.name]?.printed })).filter((x): x is { c: Column; p: Printed } => !!x.p)
      if (!terms.length) continue
      const sum = terms.reduce((s, x) => s.plus(x.p.value), new Decimal(0))
      const bound = terms.reduce((s, x) => s.plus(x.p.half), tot.half)
      if (sum.minus(tot.value).abs().gt(bound)) {
        out.push(`page ${t.page}, "${r.label}": ${terms.map((x) => `${x.c.name} ${x.p.text}`).join(' + ')} = ${sci(sum)}, but its Total column says ${tot.text}`)
      }
    }
  }
  // An A1-A3 column against its own A1 + A2 + A3 (an EPD that prints both).
  const agg = t.columns.find((c) => /^A1-A3$/i.test(c.name))
  const a123 = ['A1', 'A2', 'A3'].map((n) => t.columns.find((c) => c.name.toUpperCase() === n))
  if (agg && a123.every(Boolean)) {
    for (const r of t.rows) {
      const tot = r.cells[agg.name]?.printed
      const terms = a123.map((c) => ({ c: c!, p: r.cells[c!.name]?.printed }))
      if (!tot || terms.some((x) => x.p === undefined)) continue
      const sum = terms.reduce((s, x) => s.plus(x.p ? x.p.value : 0), new Decimal(0))
      const bound = terms.reduce((s, x) => s.plus(x.p ? x.p.half : 0), tot.half)
      if (sum.minus(tot.value).abs().gt(bound)) {
        out.push(`page ${t.page}, "${r.label}": A1 + A2 + A3 = ${sci(sum)}, but its A1-A3 column says ${tot.text}`)
      }
    }
  }
  const byPart = (k: string) => t.rows.find((r) => gwpPart(r.label) === k)
  const gf = byPart('fossil'), gb = byPart('biogenic'), gl = byPart('luluc')
  const gt = byPart('total') ?? (gf && gb && gl ? byPart('plain') : undefined)
  if (gt && gf && gb && gl) {
    for (const c of t.columns) {
      const ps = [gt, gf, gb, gl].map((r) => r.cells[c.name]?.printed)
      if (ps.some((p) => !p)) continue
      const [pt, ...parts] = ps as Printed[]
      const sum = parts.reduce((s, p) => s.plus(p.value), new Decimal(0))
      const bound = parts.reduce((s, p) => s.plus(p.half), pt.half)
      if (sum.minus(pt.value).abs().gt(bound)) {
        out.push(`page ${t.page}, column ${c.name}: fossil ${parts[0].text} + biogenic ${parts[1].text} + land use ${parts[2].text} = ${sci(sum)}, but the GWP total ("${gt.label}") says ${pt.text}`)
      }
    }
  }
  return out
}

/** kg per unit of the GWP's own unit: kg 1, tonne 1000; a bare "ton" is not decided here (short or metric). */
function kgPer(unit: string): Decimal | null {
  const u = unit.toLowerCase().trim()
  if (/short\s+tons?/.test(u)) return null
  if (/\b(tonnes?|metric\s+tons?)\b/.test(u) || /^t\b/.test(u)) return new Decimal(1000)
  if (/\b(kg|kilograms?)\b/.test(u)) return new Decimal(1)
  return null
}

const DECLARED = /declared\s+unit(?:\s+for\s+this\s+EPD)?(?:\s+is|\s+of|\s*:)?\s+(one|an?|\d+(?:[.,]\d+)?)\s*(metric\s+tons?|tonnes?|tons?|t|kilograms?|kg|m2|m²|square\s+met(?:er|re)s?|m3|m³|cubic\s+met(?:er|re)s?|pieces?|units?)\b/i
const UNIT_OF: Array<[RegExp, string]> = [
  [/^(metric\s+tons?|tonnes?|t)$/i, 't'], [/^(kilograms?|kg)$/i, 'kg'], [/^(m2|m²|square\s+met(er|re)s?)$/i, 'm2'],
  [/^(m3|m³|cubic\s+met(er|re)s?)$/i, 'm3'], [/^(pieces?|units?)$/i, 'piece'],
]

/** A quantity with its unit as printed ("1 m2", "one metric ton", "100 m²"), in the reader's form ("1 m2", "1 t"); null if it is not one. */
export function quantityUnit(s: string): string | null {
  const m = /^(one|an?|\d+(?:[.,]\d+)?)\s*(metric\s+tons?|tonnes?|tons?|t|kilograms?|kg|m2|m²|square\s+met(?:er|re)s?|m3|m³|cubic\s+met(?:er|re)s?|pieces?|units?)$/i.exec(s.trim())
  const unit = m ? UNIT_OF.find(([re]) => re.test(m[2].trim()))?.[1] : undefined
  return m && unit ? `${/^(one|an?)$/i.test(m[1]) ? '1' : m[1].replace(',', '.')} ${unit}` : null
}

/** A standard as printed, in the reader's form ("EN 15804+A2", "ISO 21930"); null if it is not one. */
export function standardOf(s: string): string | null {
  const std = /EN\s*15804(?:\s*:\s*\d{4})?\s*\+\s*A([12])|EN\s*15804|ISO\s*21930/i.exec(s)
  return std ? (std[1] ? `EN 15804+A${std[1]}` : std[0].replace(/\s+/g, ' ')) : null
}

/**
 * Results-table titles for a "which one?" question: cut at `min` characters as before, or longer (to the end of a
 * word, at most 120) until no two read the same (GSY Beam's "...PER TONNE OF CO2-REDUCED GSY® BEAM, PAINTED" and
 * "..., GALVANISED", held-out batch 6). Titles that are the same in full are left as they are.
 */
export function distinctTitles(titles: string[], min: number): string[] {
  const cut = (n: number) => titles.map((t) => t.slice(0, n))
  if (new Set(cut(min)).size === titles.length || new Set(titles).size < titles.length) return cut(min)
  let n = min
  while (n < 120 && new Set(cut(n)).size < titles.length) n++
  return titles.map((t) => {
    const end = t.indexOf(' ', n)
    return t.slice(0, Math.min(end < 0 ? t.length : end, 120)).trimEnd()
  })
}

export function readEpd(doc: PdfText, file: string): Read {
  const out = blank()
  const rows = allRows(doc)
  const text = rows.map((r) => r.text).join(' ')
  const put = (k: string, v: string | number, where: string) => { out.values[k] = v; out.refs![k] = where }
  // One unit question per page and unit, covering its rows (EPD Norge's four GWP rows were asked four times, batch 4).
  const unitAsked = new Map<string, { q: Question; rows: string[] }>()
  const askUnit = (page: number, label: string, unit: string) => {
    const seen = unitAsked.get(`${page}|${unit}`)
    const labels = seen ? [...seen.rows, label] : [label]
    const said = `On page ${page}, ${labels.length > 1 ? `the global warming rows ${labels.map((x) => `"${x}"`).join(', ')} are` : `"${label}" is`} given in "${unit || 'no unit'}": kg CO2e per what?`
    if (seen) {
      seen.rows.push(label)
      seen.q.text = said
      seen.q.covers.push(`${file} page ${page} ${label}`)
      return
    }
    const q: Question = { code: 'gwp_unit', text: said, covers: [`${file} page ${page} ${label}`], proposed: '', reason: 'the unit is not kg or tonne' }
    unitAsked.set(`${page}|${unit}`, { q, rows: [label] })
    out.questions.push(q)
  }

  const du = DECLARED.exec(text)
  if (du) {
    const n = /^(one|an?)$/i.test(du[1]) ? '1' : du[1].replace(',', '.')
    const unit = UNIT_OF.find(([re]) => re.test(du[2].trim()))?.[1]
    const row = rows.find((r) => DECLARED.test(r.text) || r.text.includes(du[2])) ?? rows[0]
    if (unit) put('declared_unit', `${n} ${unit}`, `page ${row.page}: "${du[0].trim()}"`)
    else out.questions.push({ code: 'declared_unit_ton', text: `The declared unit is "${du[0].trim()}": a metric ton (1,000 kg) or a short ton (907.185 kg)?`, covers: [`${file} declared unit`], proposed: '', reason: '"ton" alone names either' })
  }

  // The declaration's number as printed beside its label, wherever it is (title page, footers); the form printed
  // most often wins. Spaces a text layer leaves around hyphens and between a prefix and its digits are closed up.
  const ids = valuesAfter(doc, /declaration\s+(?:number|no\.?)|registration\s+number|EPD\s+(?:number|no\.?)/i, { below: true })
    // Digits after a space join only a prefix that ends in a letter ("ASTM-EPD 341"), never a year ("661/2024 10").
    .map((f) => ({ f, m: /^([A-Z0-9][A-Z0-9./_-]*)(?:\s+(\d+))?/i.exec(f.text.replace(/\s*-\s*/g, '-')) }))
    .filter((x): x is { f: Found; m: RegExpExecArray } => !!x.m && /\d/.test(x.m[0]))
    .map((x) => ({ f: x.f, id: x.m[2] && /[A-Za-z]$/.test(x.m[1]) ? x.m[1] + x.m[2] : x.m[1] }))
  if (ids.length) {
    const count = new Map<string, number>()
    for (const x of ids) count.set(x.id, (count.get(x.id) ?? 0) + 1)
    const best = [...count.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0][0]
    const at = ids.find((x) => x.id === best)!.f
    const n = count.get(best)!
    put('declaration_number', best, `${ref(at, best)} (printed ${n === 1 ? 'once' : `${n} times`})`)
  }

  const order = dateOrder(text)
  for (const f of valuesAfter(doc, /valid\s+(?:to|until|through)\b|validity\s+date|expir(?:y|ation)\s+date/i, { below: true })) {
    const d = parseDate(f.text, order)
    if (d && d !== 'ambiguous') { put('valid_until', d, ref(f)); break }
  }
  // Every end date the document gives itself, a "period of validity" printed as a date included: when they disagree,
  // the first is stated and the disagreement is flagged, never settled silently (stage Z: EPD 644's cover says
  // 2029-03-21, its page 2 table 2049-03-21).
  const ends = new Map<string, string>()
  for (const f of valuesAfter(doc, /valid\s+(?:to|until|through)\b|validity\s+date|expir(?:y|ation)\s+date|period\s+of\s+validity/i, { below: true })) {
    const d = parseDate(f.text, order)
    if (d && d !== 'ambiguous' && !ends.has(d)) ends.set(d, ref(f))
  }
  if (ends.size > 1) out.flags.push({ code: 'validity_disagrees', text: `the document gives more than one end of validity: ${[...ends.entries()].map(([d, r]) => `${d} (${r})`).join('; ')}` })

  // "EN 15804+A2", "EN 15804:2012+A2:2019", "EN 15804 + A2: 2022-03": the amendment is what tells the methods apart.
  const first = /EN\s*15804(?:\s*:\s*\d{4})?\s*\+\s*A([12])|EN\s*15804|ISO\s*21930/i.exec(text)
  // A bare "EN 15804" (a page header, "ISO 14025 & EN 15804") gives way to the amended form the same document states:
  // the amendment is what tells the methods apart (GSY Beam, held-out batch 6).
  const amended = first && !first[1] && /^EN/i.test(first[0]) ? /EN\s*15804(?:\s*:\s*\d{4})?\s*\+\s*A([12])/i.exec(text) : null
  const std = amended ?? first
  if (std) {
    const row = rows.find((r) => r.text.includes(std[0])) ?? rows[0]
    const value = std[1] ? `EN 15804+A${std[1]}` : std[0].replace(/\s+/g, ' ')
    put('standard', value, `page ${row.page}: "${std[0]}"`)
  }

  const tables = resultTables(doc)
  const seenFlags = new Set<string>()
  for (const t of tables) for (const p of untiedRows(t)) {
    if (seenFlags.has(p)) continue
    seenFlags.add(p)
    out.flags.push({ code: 'module_totals_do_not_tie', text: p })
  }

  // GWP for A1-A3: tables with an A1-A3 column, or a Total over A1 to A3 only, that have GWP rows. When several do,
  // the one whose caption names the declared product is read (Steel Dynamics: "fabricated structural sections", not
  // the unfabricated mill product). When several still name it (Hydro's eight variants), each is read under its own
  // table and which one applies is asked: one is never picked silently.
  const colOf = (t: ResultTable) => {
    const a1a3 = t.columns.find((c) => /^A1-A3$/i.test(c.name))
    const total = t.columns.find((c) => /^total$/i.test(c.name))
    const productOnly = t.columns.every((c) => /^(A[1-3]|A1-A3|Total)$/i.test(c.name))
    return a1a3 ?? (total && productOnly ? total : undefined)
  }
  let candidates = tables.filter((t) => t.by === 'module' && colOf(t) && t.rows.some((r) => gwpPart(r.label) !== null))
  // An EPD reporting under EN 15804+A2 (GWP split into fossil, biogenic, land use) and again under +A1 (one plain GWP,
  // Hydro's tables 22 to 37): the +A2 tables are read.
  const isSplit = (t: ResultTable) => t.rows.some((r) => ['fossil', 'biogenic', 'luluc'].includes(gwpPart(r.label) ?? ''))
  if (candidates.some(isSplit)) candidates = candidates.filter(isSplit)
  if (candidates.length > 1) {
    const words = (x: string) => x.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 4 && !['with', 'from', 'that', 'this', 'plus', 'kilogram', 'metric'].includes(w))
    // The declared product's words, from the line that states the declared unit ("... of fabricated steel structural
    // sections"), not the lines after it.
    const duRow = rows.find((r) => DECLARED.test(r.text))
    const phrase = duRow ? /\bof\s+([^.;]+)/i.exec(duRow.text.slice(duRow.text.search(/declared\s+unit/i)))?.[1] : du ? /\bof\s+([^.;]+)/i.exec(text.slice(du.index, du.index + 120))?.[1] : undefined
    const product = phrase ? words(phrase) : []
    const named = product.length ? candidates.filter((t) => {
      const title = new Set(words(t.title))
      return product.filter((w) => title.has(w)).length / product.length >= 0.6
    }) : []
    if (named.length >= 1) candidates = named
  }
  const several = candidates.length > 1
  if (several) {
    out.questions.push({
      code: 'which_formula',
      text: `This EPD gives A1-A3 results in ${candidates.length} tables for the declared product (${distinctTitles(candidates.map((t) => t.title), 60).map((x, i) => x || `page ${candidates[i].page}`).slice(0, 8).join('; ')}${candidates.length > 8 ? '; ...' : ''}): which one applies to the company's item?`,
      covers: distinctTitles(candidates.map((t) => t.title), 40).map((x, i) => `${file} page ${candidates[i].page} ${x}`), proposed: '', reason: 'each table has its own figure; one is never picked silently',
    })
  }
  for (const t of several ? candidates : candidates.slice(0, 1)) {
    const col = colOf(t)!
    const gwp = t.rows.filter((r) => gwpPart(r.label) !== null)
    // A table's own number, sub-numbers kept ("Table 5-9", "Table 3.2"): cut to "Table 5", eleven products' tables share
    // one key and the first one wins (stage Z, Steel Dynamics EPD 644: 20 of 22 figures lost). Two tables that still
    // share a number are told apart by their page.
    const number = (x: { title: string }) => /table\s*\d+(?:\s*[-–.]\s*\d+)*/i.exec(x.title)?.[0].replace(/\s*[–-]\s*/g, '-').replace(/\s*\.\s*/g, '.').replace(/\s+/g, ' ')
    const shared = candidates.filter((c) => number(c) && number(c)?.toLowerCase() === number(t)?.toLowerCase()).length > 1
    const suffix = several ? `:${number(t) ? (shared ? `${number(t)}, page ${t.page}` : number(t)) : `page ${t.page}`}` : ''
    // EN 15804+A2 splits GWP into total, fossil, biogenic and land use; a plain "Global Warming Potential" row in
    // such a table is its total. The first row of each part wins: a later one never overwrites it.
    const split = gwp.some((r) => ['fossil', 'biogenic', 'luluc'].includes(gwpPart(r.label)!))
    for (const r of gwp) {
      const p = r.cells[col.name]?.printed
      if (!p) continue
      const part = gwpPart(r.label)!
      const kind = part === 'plain' ? (split ? 'total' : undefined) : part
      const key = `${kind ? `gwp_${kind}_a1a3_kg` : 'gwp_a1a3_kg'}${suffix}`
      if (out.values[key] !== undefined) continue
      const per = kgPer(r.unit)
      if (!per) {
        askUnit(t.page, r.label, r.unit)
        continue
      }
      put(key, p.value.times(per).toNumber(), `page ${t.page}, row "${r.label}", column ${col.name}: ${p.text} ${r.unit}`)
      if (!kind && r.method && !several) put('method', r.method, `page ${t.page}: "Impact Assessment Method: ${r.method}"`)
    }
    // R1: the same table's other TRACI 2.1 categories, from the same column, per the declared unit as GWP is (the
    // mass in the unit, "tonne SO2 eq.", put in kg). Only rows the table says are TRACI 2.1, in TRACI's own units.
    for (const r of t.rows) {
      if (!r.method || !/TRACI\s*2\.1/i.test(r.method)) continue
      const code = traciCategory(r.label, r.unit)
      const p = code ? r.cells[col.name]?.printed : undefined
      const per = p ? kgPer(r.unit) : null
      if (!code || !p || !per) continue
      const key = `traci_${code}_a1a3${suffix}`
      if (out.values[key] === undefined) put(key, p.value.times(per).toNumber(), `page ${t.page}, row "${r.label}", column ${col.name}: ${p.text} ${r.unit} (TRACI 2.1)`)
    }
  }
  // An EPD covering several products or formulas, one column each: their totals are A1-A3 when the declared boundary
  // is cradle-to-gate (A1-A3 only). Each formula's GWP is read; which one the company buys is asked, never picked.
  const a1a3Only = /cradle[-\s]*to[-\s]*gate|A1\s*[-–]\s*A3\s*only/i.test(text)
  if (!Object.keys(out.values).some((k) => k.startsWith('gwp_'))) {
    for (const t of tables.filter((x) => x.by === 'product')) {
      const gwp = t.rows.filter((r) => /global\s+warming|\bGWP\b/i.test(r.label))
      if (!gwp.length) continue
      if (!a1a3Only) {
        out.flags.push({ code: 'check', text: `page ${t.page}: totals per product, but the declared boundary is not A1-A3 only, so they are not read as A1-A3` })
        break
      }
      for (const r of gwp) {
        const per = kgPer(r.unit)
        const kind = /\bincl\.?\s+biogenic/i.test(r.label) ? 'gwp_incl_biogenic_a1a3_kg' : 'gwp_a1a3_kg'
        for (const col of t.columns) {
          const p = r.cells[col.name]?.printed
          const key = `${kind}:${col.name}`
          if (!p || out.values[key] !== undefined) continue
          if (!per) {
            askUnit(t.page, r.label, r.unit)
            continue
          }
          put(key, p.value.times(per).toNumber(), `page ${t.page}, row "${r.label}", column ${col.name}: ${p.text} ${r.unit} (cradle-to-gate, A1-A3)`)
        }
      }
      if (t.columns.length > 1) {
        out.questions.push({
          code: 'which_formula',
          text: `This EPD covers ${t.columns.length} products or formulas (${t.columns.map((c) => c.name).join(', ')}): which one does the company buy?`,
          covers: t.columns.map((c) => `${file} ${c.name}`), proposed: '', reason: 'each has its own figure; one is never picked for the item silently',
        })
      }
      break
    }
  }
  for (const f of valuesAfter(doc, /date\s+of\s+issue|issue\s+date|issuance\s+date|date\s+issued|issued\s+on|publication\s+date|date\s+of\s+publication|published\s+on/i, { below: true })) {
    const d = parseDate(f.text, order)
    if (d && d !== 'ambiguous') { put('issue_date', d, ref(f)); break }
  }
  for (const f of valuesAfter(doc, /period\s+of\s+validity|validity\s+period/i, { below: true })) {
    const m = /(\d+)\s*years?\b/i.exec(f.text)
    if (m) { put('validity_years', Number(m[1]), ref(f, `${m[1]} years`)); break }
  }
  // R1: where the figures hold, read only where it is printed beside its label (IBU's "... at the end of the
  // product's lifespan: Europe", "Geographical coverage" over its sentence, "Markets of applicability: Global").
  // Where the product is made comes before where it is sold. A region named only in running text is not read: the
  // person putting the figure on an item says it (attachDocumentFactor).
  for (const label of [GEO_MADE, GEO_SOLD]) {
    const g = valuesAfter(doc, label, { below: true }).map((f) => ({ f, g: regionIn(f.text) })).find((x) => x.g)
    if (g) { put('geography', g.g!, ref(g.f, g.g!)); break }
  }
  for (const t of tables) {
    for (const r of t.rows) for (const [col, c] of Object.entries(r.cells)) {
      if (c.split) out.flags.push({ code: 'check', text: `page ${t.page}, "${r.label}", column ${col}: two values in one row ("${c.text}"), not read` })
    }
  }
  const asked = new Set(out.questions.map((q) => q.code))
  const missing: string[] = []
  const open: OpenValue[] = []
  const miss = (label: string, key: string, type: OpenValue['type']) => { missing.push(label); open.push({ key, type, cover: `${file}: ${label}` }) }
  // Every value an EPD states that was not read is named, so nothing is missed in silence (C2 exit gate, 2026-11-17).
  if (!out.values.declaration_number) miss('the declaration number', 'declaration_number', 'code')
  if (!out.values.standard) miss('the standard it follows (EN 15804 or ISO 21930)', 'standard', 'standard')
  if (!out.values.issue_date) miss('the issue date', 'issue_date', 'date')
  if (!out.values.valid_until && !out.values.validity_years) miss('how long it is valid (the end date or the years)', 'valid_until', 'validity')
  if (!out.values.declared_unit && !asked.has('declared_unit_ton')) miss('the declared unit', 'declared_unit', 'unit')
  if (!Object.keys(out.values).some((k) => k.startsWith('gwp_')) && !asked.has('gwp_unit') && !asked.has('which_formula')) miss('the A1-A3 global warming result', 'gwp_a1a3_kg', 'gwp')
  layoutUnknown(out, file, 'EPD', missing)
  if (open.length) out.open = open
  if (!Object.keys(out.values).some((k) => k.startsWith('gwp_'))) out.flags.push({ code: 'check', text: 'no A1-A3 global warming result was found in a results table' })
  return out
}

// ── Safety data sheet ────────────────────────────────────────────────────────

const SECTION = /^(?:section\s+([ivx]+|\d{1,2})\b|(\d{1,2})\s*(?:\.|:|\s[-–—])\s+[A-Z])/i

/**
 * A weight or a range as printed in a composition table or line: 65, 0.5, "31.0 - 60.0" (kept as "31-60"),
 * "≥ 10 - < 25 %" (kept as "10-25"), "70 - 99 %weight", "< 0,05 %" (kept as "<0.05"), decimal commas allowed.
 */
export function weightOf(raw: string): number | string | undefined {
  const t = raw.replace(/(\d)\s+\.\s*(\d)/g, '$1.$2').replace(/(\d)\s*\.\s+(\d)/g, '$1.$2')
    .replace(/%\s*(?:\(?w\/w\)?|by\s+weight|weight|wt\.?)?/gi, '').trim()
  const num = (s: string) => new Decimal(s.replace(',', '.')).toString()
  let m = /^(?:[≥>]=?\s*)?(\d+(?:[.,]\d+)?)\s*[-–]\s*(?:[<≤]=?\s*)?(\d+(?:[.,]\d+)?)$/.exec(t)
  if (m) return `${num(m[1])}-${num(m[2])}`
  m = /^(\d+(?:[.,]\d+)?)$/.exec(t)
  if (m) return Number(num(m[1]))
  m = /^([<>]=?|≤|≥)\s*(\d+(?:[.,]\d+)?)$/.exec(t)
  if (m) return `${m[1]}${num(m[2])}`
  return undefined
}

/** A weight printed on its own line under an ingredient: "Weight fraction : ≥ 10 - < 25 %", "Concentration: 1-5%". */
const WEIGHT_LINE = /(?:weight\s+fraction|concentration|content|weight\s*%|wt\s*%)\s*:?\s*(.+)$/i
const WEIGHT_HEAD = /weight|wt\b|wt\.|%|amount|concentration/i
/** What a CAS column says when a component has no CAS number. */
const NO_CAS = /mixture|proprietary|trade\s*secret|confidential|not\s+(?:available|applicable|assigned)/i

export function readSds(doc: PdfText, file: string): Read {
  const out = blank()
  const rows = allRows(doc)
  const start = rows.findIndex((r) => SECTION.test(r.text) && /composition|ingredients/i.test(r.text))
  if (start < 0) {
    out.flags.push({ code: 'check', text: 'no composition or ingredients section was found' })
    layoutUnknown(out, file, 'safety data sheet', ['its composition (section 3)'])
    return out
  }
  const endRel = rows.slice(start + 1).findIndex((r) => SECTION.test(r.text))
  const section = rows.slice(start + 1, endRel < 0 ? undefined : start + 1 + endRel)
  let weightCol: { left: number; right: number } | null = null
  let casCol: { left: number } | null = null
  // True only under a header that lists ingredients by name and CAS with no weight column at all (NYDOT's
  // non-hazardous table): only there is "listed, no weight" a reading. Elsewhere a missing weight is flagged.
  let noWeightTable = false
  // An ingredient row whose weight a CAS line just below it takes (NYDOT's layout: name and weight, then "CAS # ...").
  let lastWeight: { row: Row; value: number | string | undefined; text: string; cas: boolean; used: boolean } | null = null
  const lines: Line[] = []
  const put = (key: string, weight: number | string, where: string, fields: Line['fields']) => {
    lines.push({ ref: `${file} ${where}`, fields })
    out.values[key] = weight
    out.refs![key] = `${where}: ${typeof weight === 'number' ? `${weight}%` : weight}`
  }
  /** A weight on its own line below row i, before the next CAS number or the end of the section. */
  const weightBelow = (i: number): { value: number | string | undefined; text: string; row: Row } | null => {
    for (const r of section.slice(i + 1)) {
      if (casIn(r.text).some(casValid)) return null
      const m = WEIGHT_LINE.exec(r.text)
      if (m) return { value: weightOf(m[1]), text: m[1].trim(), row: r }
    }
    return null
  }
  section.forEach((r, i) => {
    const t = r.text
    if (/cas|chemical|material|ingredient|component|name/i.test(t) && WEIGHT_HEAD.test(t) && !casIn(t).some(casValid) && !WEIGHT_LINE.test(t)) {
      const sorted = [...r.frags].sort((a, b) => a.x - b.x)
      const wi = sorted.findIndex((f) => WEIGHT_HEAD.test(f.s))
      const w = sorted[wi], next = sorted.slice(wi + 1).find((f) => !/weight|wt|%|by|amount/i.test(f.s))
      weightCol = { left: w.x - Math.max(20, w.w / 2), right: next ? (centre(w) + centre(next)) / 2 + 10 : Infinity }
      const c = sorted.find((f) => /\bcas\b/i.test(f.s))
      casCol = c ? { left: c.x - 10 } : null
      noWeightTable = false
      lastWeight = null
      return
    }
    if (/cas|ingredient|chemical|name/i.test(t) && !WEIGHT_HEAD.test(t) && !casIn(t).some(casValid) && /\bcas\b/i.test(t) && /name|ingredient|chemical|material/i.test(t)) {
      weightCol = null // a table with no weight column (non-hazardous ingredients listed by name and CAS)
      casCol = null
      noWeightTable = true
      lastWeight = null
      return
    }
    // A CAS number cut at its hyphen at the end of the line ("68608-" then "26-4").
    const nextText = section[i + 1]?.text ?? ''
    const wrapped = /(?<![\d-])(\d{2,7}-)$/.exec(t.trim())
    const tail = wrapped ? /^(\d{2}-\d)(?![\d-])/.exec(nextText.trim()) : null
    const casText = wrapped && tail ? `${t.trim()}${tail[1]}` : t
    const wfrags = weightCol ? r.frags.filter((f) => centre(f) >= weightCol!.left && centre(f) < weightCol!.right && !casIn(f.s).length) : []
    const wtext = joinFrags(wfrags)
    const w = wtext ? weightOf(wtext) : undefined
    const cases = casIn(casText)
    for (const cas of cases) {
      if (!casValid(cas)) {
        out.flags.push({ code: 'cas_check_digit', text: `page ${r.page}: the ingredient listed under CAS "${cas}" (the number fails its check digit: a misprint or a misread)` })
        continue
      }
      let weight: number | string | null = null
      let where = `page ${r.page}, the row of CAS ${cas}`
      let nameRow = r
      if (w !== undefined) weight = w
      else if (wtext) {
        out.flags.push({ code: 'unreadable_value', text: `page ${r.page}: the weight "${wtext}" of CAS ${cas} could not be read` })
        continue
      } else if (weightCol && lastWeight && !lastWeight.cas && !lastWeight.used && lastWeight.row.page === r.page && r.y - lastWeight.row.y <= 20) {
        lastWeight.used = true
        if (lastWeight.value === undefined) {
          // The ingredient row above has a weight that could not be read: never "no weight", never a guess.
          out.flags.push({ code: 'unreadable_value', text: `page ${r.page}: the weight "${lastWeight.text}" above CAS ${cas} could not be read` })
          continue
        }
        weight = lastWeight.value
        nameRow = lastWeight.row
        where = `page ${r.page}, the ingredient row above CAS ${cas}`
      } else if (!weightCol) {
        const below = weightBelow(i)
        if (below && below.value !== undefined) {
          weight = below.value
          where = `page ${below.row.page}, the weight line under CAS ${cas}`
        } else if (below) {
          out.flags.push({ code: 'unreadable_value', text: `page ${below.row.page}: the weight "${below.text}" of CAS ${cas} could not be read` })
          continue
        } else if (noWeightTable) weight = 'listed, no weight'
      }
      if (weight === null) {
        out.flags.push({ code: 'unreadable_value', text: `page ${r.page}: no weight was found for CAS ${cas} (not read as "no weight")` })
        continue
      }
      const name = joinFrags(nameRow.frags.filter((f) => !casIn(f.s).length && (!weightCol || centre(f) < weightCol.left)))
        .replace(/\bCAS\b\s*(No\.?|#)?\s*:?/i, '').replace(/\s*;?\s*(REACH|EC)\s+No\.?\s*:.*$/i, '').replace(/[;:\s]+$/, '').trim()
      put(`cas:${cas}`, weight, where, { cas, weight, ...(name ? { name } : {}) })
    }
    // A component with no CAS number ("Mixture", "Proprietary"): kept by its name, with its weight.
    if (!cases.some(casValid) && w !== undefined && casCol) {
      const casText2 = joinFrags(r.frags.filter((f) => centre(f) >= casCol!.left && (!weightCol || centre(f) < weightCol.left)))
      const name = joinFrags(r.frags.filter((f) => centre(f) < casCol!.left)).trim()
      if (name && NO_CAS.test(casText2)) put(`component:${name}`, w, `page ${r.page}, the component row "${name}" (CAS: ${casText2})`, { component: name, weight: w })
    }
    if (wtext) lastWeight = { row: r, value: w, text: wtext, cas: cases.some(casValid), used: false }
  })
  out.lines = lines
  // Completeness: every weight printed in the section belongs to an ingredient read (a layout whose ingredients
  // have no CAS number, "CAS ---", would otherwise be missed in silence).
  const weightsSeen = section.filter((r) => WEIGHT_LINE.test(r.text) && weightOf(WEIGHT_LINE.exec(r.text)![1]) !== undefined).length
  const weighed = lines.filter((l) => l.fields.weight !== 'listed, no weight').length
  if (weightsSeen > weighed) out.flags.push({ code: 'unreadable_value', text: `${weightsSeen - weighed} weight${weightsSeen - weighed > 1 ? 's' : ''} in the composition section did not match an ingredient read` })
  const notRead = out.flags.filter((f) => f.code === 'unreadable_value' || f.code === 'cas_check_digit').map((f) => f.text.replace(/^page \d+: /, ''))
  // Part of the composition not read: ingredients with no CAS number or weight may sit beside it, so the person is
  // asked to confirm the composition in full, not only the values named (WD-40's Mineral Oil, held-out batch 3).
  const whole = notRead.length
    ? { text: 'Part of the composition was not read, so an ingredient with no CAS number or weight may be missing too: check every ingredient in section 3.', covers: 'every ingredient in the composition (section 3)' }
    : undefined
  layoutUnknown(out, file, 'safety data sheet', lines.length || notRead.length ? notRead : ['the list of ingredients (section 3)'], whole)
  // A weight not read for a CAS number that was (step C2.8): the one composition value a proposal may be shown for.
  const open = out.flags.filter((f) => f.code === 'unreadable_value').flatMap((f): OpenValue[] => {
    const cas = /\bCAS (\d{2,7}-\d{2}-\d)\b/.exec(f.text)?.[1]
    return cas && casValid(cas) ? [{ key: `cas:${cas}`, type: 'weight', cover: `${file}: ${f.text.replace(/^page \d+: /, '')}`, cas }] : []
  })
  if (open.length) out.open = open
  const singles = lines.map((l) => l.fields.weight).filter((x): x is number => typeof x === 'number')
  const lows = lines.map((l) => l.fields.weight).map((x) => (typeof x === 'number' ? x : typeof x === 'string' && /^\d/.test(x) ? Number(x.split('-')[0]) : 0))
  const sum = singles.reduce((s, x) => s.plus(x), new Decimal(0))
  const lowSum = lows.reduce((s, x) => s.plus(x), new Decimal(0))
  if (singles.length === lines.length && sum.gt(100)) {
    out.flags.push({ code: 'composition_over_100', text: `the weights add to ${sum}%: upper bounds or rounded bands, not a recipe; no mass is derived from them` })
  } else if (lowSum.gt(100)) {
    out.flags.push({ code: 'composition_over_100', text: `even the lower bounds add to ${lowSum}%` })
  }
  return out
}

// ── Invoice (a scan's text, or any PDF invoice with no embedded XML) ─────────

const money = (s: string) => /\$|\d\.\s?\d{2}\b/.test(s)

export function readInvoiceText(doc: PdfText, file: string): Read {
  const out = blank()
  const rows = allRows(doc)
  const text = rows.map((r) => r.text).join(' ')
  const put = (k: string, v: string | number, where: string) => { out.values[k] = v; out.refs![k] = where }
  const repairedNote = (what: string, f: Found) => out.notes!.push(`${what}: "${f.text}" read as one amount (page ${f.page}; a scan split it)`)

  const num = valuesAfter(doc, /invoice\s*(?:number|no\.?|#)/i).find((f) => /^[A-Z0-9][A-Z0-9-]{3,}$/i.test(f.text.split(/\s+/)[0]) && /\d/.test(f.text))
  if (num) put('number', num.text.split(/\s+/)[0], ref(num, num.text.split(/\s+/)[0]))

  const order = dateOrder(text)
  const issued = valuesAfter(doc, /invoice\s*date/i).map((f) => ({ f, d: parseDate(f.text, order) })).find((x) => x.d)
  if (issued?.d === 'ambiguous') {
    out.questions.push({ code: 'date_order', text: `Is "${issued.f.text}" month/day or day/month?`, covers: [`${file} invoice date`], proposed: '', reason: 'both parts are 12 or less and no other date on the document settles the order' })
  } else if (issued?.d) put('issue_date', issued.d, ref(issued.f))

  if (/U\.?\s?S\.?\s+DOLLARS|\bUSD\b|\$/i.test(text)) {
    const row = rows.find((r) => /U\.?\s?S\.?\s+DOLLARS|\bUSD\b|\$/i.test(r.text))!
    put('currency', 'USD', `page ${row.page}: "${/U\.?\s?S\.?\s+DOLLARS|\bUSD\b|\$/i.exec(row.text)![0]}"`)
  } else if (/\bEUR\b|€/.test(text)) {
    const row = rows.find((r) => /\bEUR\b|€/.test(r.text))!
    put('currency', 'EUR', `page ${row.page}: "${/\bEUR\b|€/.exec(row.text)![0]}"`)
  }

  // An amount printed beside its label that cannot be read is said so, never skipped quietly.
  const amounts = (label: RegExp, what: string) => valuesAfter(doc, label).map((f) => {
    const m = parseMoney(f.text)
    if (!m && /^\S*\d/.test(f.text)) out.flags.push({ code: 'unreadable_value', text: `${what} on page ${f.page}: "${f.text}" is not an amount` })
    return { f, m }
  }).filter((x): x is { f: Found; m: NonNullable<ReturnType<typeof parseMoney>> } => !!x.m)
  const due = amounts(/amount\s+due|balance\s+due|total\s+due|invoice\s+total/i, 'amount due')
  if (due.length) {
    out.totals.payable = due[0].m.value.toNumber()
    out.refs!['total:payable'] = `${ref(due[0].f)}${due.length > 1 ? ` (and ${due.length - 1} more place${due.length > 2 ? 's' : ''} on the page)` : ''}`
    for (const d of due) if (d.m.repaired) repairedNote('amount due', d.f)
    const other = due.find((d) => !d.m.value.eq(due[0].m.value))
    if (other) out.flags.push({ code: 'totals_do_not_tie', text: `the amount due is ${due[0].m.value} on page ${due[0].f.page} but ${other.m.value} on page ${other.f.page}` })
  }
  const sub = amounts(/sub\s*-?\s*total/i, 'subtotal')[0]

  // Lines: under a header naming quantity, price and total, until the subtotal or amount due.
  for (const page of doc.pages) {
    const prow = toRows(page)
    const hi = prow.findIndex((r) => /quantity|qty/i.test(r.text) && /price/i.test(r.text) && /total|amount/i.test(r.text))
    if (hi < 0) continue
    const h = prow[hi]
    const col = (re: RegExp) => h.frags.find((f) => re.test(f.s))
    const q = col(/quantity|qty/i), p = col(/price/i), tot = [...h.frags].reverse().find((f) => /total|amount/i.test(f.s))
    if (!q || !p || !tot) continue
    const cols = [{ k: 'quantity', c: centre(q) }, { k: 'unit_price', c: centre(p) }, { k: 'amount', c: centre(tot) }]
    const left = centre(q) - (centre(p) - centre(q))
    // A column of the supplier's item numbers beside the description ("PO ITEM# DESCRIPTION", Grainger's) is read on its
    // own: a line's code is what sits nearest that header (one word with a digit), its text the rest.
    const heads = h.frags.filter((f) => centre(f) < left)
    const itemHead = heads.find((f) => /^(item|part|sku|cat(alog)?\.?)\s*(#|no\.?|number)$|^sku$/i.test(f.s.trim()))
    const descHead = heads.find((f) => /description/i.test(f.s))
    const nearest = (f: Frag) => heads.reduce((b, x) => (Math.abs(centre(x) - centre(f)) < Math.abs(centre(b) - centre(f)) ? x : b))
    for (const r of prow.slice(hi + 1)) {
      if (/sub\s*-?\s*total|amount\s+due|invoice\s+total/i.test(r.text)) break
      const cells: Record<string, Frag[]> = {}
      for (const f of r.frags) {
        if (centre(f) < left) continue
        const k = cols.reduce((b, c) => (Math.abs(c.c - centre(f)) < Math.abs(b.c - centre(f)) ? c : b)).k
        ;(cells[k] ??= []).push(f)
      }
      const amount = cells.amount ? parseMoney(joinFrags(cells.amount)) : null
      if (!amount) continue
      const price = cells.unit_price ? parseMoney(joinFrags(cells.unit_price)) : null
      const qty = cells.quantity ? Number(joinFrags(cells.quantity).replace(/,/g, '')) : NaN
      const before = r.frags.filter((f) => centre(f) < left)
      const code = itemHead && descHead ? before.filter((f) => nearest(f) === itemHead && /\d/.test(f.s) && !/\s/.test(f.s.trim())) : []
      const desc = joinFrags(before.filter((f) => !code.includes(f))).replace(/^\d{3,}\s+/, '')
      const fields: Record<string, string | number> = { description: desc, amount: amount.value.toNumber() }
      if (code.length) fields.sku = joinFrags(code)
      if (Number.isFinite(qty)) fields.quantity = qty
      if (price) fields.unit_price = price.value.toNumber()
      out.lines.push({ ref: `${file} page ${page.page}, line under "${h.text.slice(0, 40)}"`, fields })
      if (amount.repaired || price?.repaired) out.notes!.push(`line amount "${joinFrags(cells.amount ?? [])}" read as ${amount.value} (page ${page.page}; a scan split it)`)
      if (price && Number.isFinite(qty) && !price.value.times(qty).toDecimalPlaces(2).eq(amount.value)) {
        out.flags.push({ code: 'totals_do_not_tie', text: `page ${page.page}: ${qty} x ${price.value} is not ${amount.value}` })
      }
    }
  }
  const linesSum = out.lines.reduce((s, l) => s.plus(l.fields.amount as number), new Decimal(0))
  if (sub?.m) {
    out.totals.subtotal = sub.m.value.toNumber()
    out.refs!['total:subtotal'] = ref(sub.f)
    if (out.lines.length && !linesSum.eq(sub.m.value)) out.flags.push({ code: 'totals_do_not_tie', text: `the lines add to ${linesSum}, the subtotal says ${sub.m.value}` })
  }
  if (due.length && out.lines.length) {
    const base = sub?.m ? sub.m.value : linesSum
    const tax = valuesAfter(doc, /\b(sales\s+)?tax\b|freight|shipping/i).map((f) => parseMoney(f.text)).filter(Boolean).reduce((s, m) => s.plus(m!.value), new Decimal(0))
    if (!base.plus(tax).eq(due[0].m.value)) out.flags.push({ code: 'totals_do_not_tie', text: `subtotal ${base}${tax.isZero() ? '' : ` + tax and freight ${tax}`} is not the amount due ${due[0].m.value}` })
  }
  if (money(text) && !out.lines.length) out.flags.push({ code: 'check', text: 'no line table (quantity, price, total) was found' })
  const missing: string[] = []
  if (out.totals.payable === undefined) missing.push('the amount due')
  if (!out.values.number) missing.push('the invoice number')
  if (!out.values.issue_date && !out.questions.some((q) => q.code === 'date_order')) missing.push('the invoice date')
  simulatedTag(doc, out)
  layoutUnknown(out, file, 'invoice', missing)
  return out
}

// ── Utility bill (a water, wastewater, electricity or gas bill as a PDF) ─────

/** The unit a charges table's quantity column names in its header ("Gallons", "Usage (kWh)"). */
const BILL_UNITS: Array<[RegExp, string]> = [
  [/\bkwh\b/i, 'kWh'], [/\btherms?\b/i, 'therm'], [/\bccf\b/i, 'ccf'], [/\bmcf\b/i, 'Mcf'], [/\bmmbtu\b/i, 'MMBtu'], [/\bgallons?\b|\bgal\b/i, 'gal'], [/\bm3\b|cubic\s+met/i, 'm3'],
]

/**
 * Doc 14 item 3: a utility's bill as a PDF. Who it is from, its number and date, the service period, the account and
 * meter, and its charges table: each line's own words, its quantity (in the unit its column names), its rate and its
 * amount. Each line says what it is for in its own words (serviceOf: water, wastewater, electricity, ...; a basic
 * facilities charge or a rider is a fee), so the bill posts as a log of bills does (books.post): one bill per service,
 * each on that service's meter at the site. The lines are checked against the bill's total and amount due; a line no
 * rule knows is listed as not posted, never dropped.
 */
export function readUtilityBillText(doc: PdfText, file: string): Read {
  const out = blank()
  const rows = allRows(doc)
  const text = rows.map((r) => r.text).join(' ')
  const put = (k: string, v: string | number, where: string) => { out.values[k] = v; out.refs![k] = where }
  const order = dateOrder(text)
  const first = (label: RegExp) => valuesAfter(doc, label)[0]
  const word = (f: Found | undefined) => f?.text.split(/\s+/)[0]

  const vendor = first(/\b(utility|provider|supplier)\s*:/i)
  if (vendor) put('vendor', vendor.text, ref(vendor))
  for (const [key, label] of [['bill_number', /bill\s*(?:number|no\.?|#)/i], ['account_number', /account\s*(?:number|no\.?|#)/i], ['meter_number', /meter\s*(?:number|no\.?|#)/i]] as const) {
    // The first place the label is followed by a number-like word (prose that says "bill numbers" is not the field).
    const f = valuesAfter(doc, label).find((x) => /\d/.test(word(x)!))
    if (f) put(key, word(f)!, ref(f, word(f)))
  }
  const dated = first(/(?:bill|statement)\s*date/i)
  const billDate = dated ? parseDate(dated.text, order) : null
  if (dated && billDate === 'ambiguous') out.questions.push({ code: 'date_order', text: `Is "${dated.text}" month/day or day/month?`, covers: [`${file} bill date`], proposed: '', reason: 'both parts are 12 or less and no other date on the bill settles the order' })
  else if (billDate) put('bill_date', billDate, ref(dated!))
  const period = first(/(?:service|billing)\s*period/i)
  const ends = period ? period.text.split(/\s+(?:to|through|thru)\s+|\s+[-–]\s+/i).map((s) => parseDate(s, order)) : []
  if (period && ends.length === 2 && ends.every((d) => d && d !== 'ambiguous')) {
    put('period_start', ends[0]!, ref(period, String(ends[0])))
    put('period_end', ends[1]!, ref(period, String(ends[1])))
  }

  const amounts = (label: RegExp, what: string) => valuesAfter(doc, label).map((f) => {
    const m = parseMoney(f.text)
    if (!m && /^\S*\d/.test(f.text)) out.flags.push({ code: 'unreadable_value', text: `${what} on page ${f.page}: "${f.text}" is not an amount` })
    return { f, m }
  }).filter((x): x is { f: Found; m: NonNullable<ReturnType<typeof parseMoney>> } => !!x.m)
  const due = amounts(/amount\s+due|total\s+amount\s+due|total\s+due/i, 'amount due')[0]
  if (due) { out.totals.amount = due.m.value.toNumber(); out.refs!['total:amount'] = ref(due.f) }
  const current = amounts(/total\s+current\s+charges|total\s+charges/i, 'total charges')[0]

  // The charges table: under a header naming the description and the amount, until its total or the amount due.
  const unread: string[] = [], unknown: string[] = [], offRate: string[] = []
  const services = new Set<string>()
  const byService = new Map<string, number>(), used = new Map<string, number>()
  for (const page of doc.pages) {
    const prow = toRows(page)
    const hi = prow.findIndex((r) => /description|charge/i.test(r.text) && /amount/i.test(r.text))
    if (hi < 0) continue
    const h = prow[hi]
    const head = (re: RegExp) => h.frags.find((f) => re.test(f.s))
    const amt = [...h.frags].reverse().find((f) => /amount/i.test(f.s))!
    const qty = head(/gallons?|\bgal\b|usage|quantity|consumption|kwh|therms?|ccf|mcf|units?/i)
    const rate = head(/\brate\b|price/i)
    const cols = [{ k: 'amount', c: centre(amt) }, ...(qty ? [{ k: 'quantity', c: centre(qty) }] : []), ...(rate ? [{ k: 'rate', c: centre(rate) }] : [])]
    const left = Math.min(...[amt, qty, rate].filter((f): f is Frag => !!f).map((f) => f.x)) - 4
    const unit = qty ? BILL_UNITS.find(([re]) => re.test(qty.s))?.[1] ?? null : null
    for (const r of prow.slice(hi + 1)) {
      if (/total|amount\s+due/i.test(r.text)) break
      const desc = joinFrags(r.frags.filter((f) => f.x < left)).trim()
      const cells: Record<string, Frag[]> = {}
      for (const f of r.frags.filter((x) => x.x >= left)) (cells[cols.reduce((b, c) => (Math.abs(c.c - centre(f)) < Math.abs(b.c - centre(f)) ? c : b)).k] ??= []).push(f)
      const amount = cells.amount ? parseMoney(joinFrags(cells.amount)) : null
      const where = `${file} page ${page.page}, line "${desc.slice(0, 60)}"`
      if (!amount) { if (desc) unread.push(where); continue }
      const q = cells.quantity ? Number(joinFrags(cells.quantity).replace(/,/g, '')) : NaN
      const p = cells.rate ? Number(joinFrags(cells.rate).replace(/[$,]/g, '')) : NaN
      const svc = serviceOf(desc)
      if (!svc) unknown.push(`${where}: "${desc}"`)
      else {
        services.add(svc.said)
        byService.set(svc.said, (byService.get(svc.said) ?? 0) + amount.value.toNumber())
        if (Number.isFinite(q) && unit) used.set(`${unit}:${svc.said}`, (used.get(`${unit}:${svc.said}`) ?? 0) + q)
      }
      if (Number.isFinite(q) && Number.isFinite(p) && !new Decimal(q).times(p).toDecimalPlaces(2).eq(amount.value)) offRate.push(`${where}: ${q} x ${p} is not ${amount.value}`)
      out.lines.push({ ref: where, fields: {
        ...(typeof out.values.bill_date === 'string' ? { bill_date: out.values.bill_date } : {}),
        ...(typeof out.values.period_start === 'string' ? { period_start: out.values.period_start, period_end: out.values.period_end } : {}),
        ...(out.values.bill_number ? { bill_number: out.values.bill_number } : {}), ...(out.values.vendor ? { vendor: out.values.vendor } : {}),
        ...(out.values.meter_number ? { meter_number: out.values.meter_number } : {}),
        ...(svc ? { service_kind: svc.service_kind, charge: svc.charge, service_said: desc } : { description: desc }),
        ...(Number.isFinite(q) ? { quantity: q, ...(unit ? { unit } : {}) } : {}), ...(Number.isFinite(p) ? { unit_price: p } : {}),
        amount: amount.value.toNumber(),
      } })
    }
  }
  const sum = out.lines.reduce((s, l) => s.plus(l.fields.amount as number), new Decimal(0))
  if (current?.m) {
    out.totals.charges = current.m.value.toNumber()
    out.refs!['total:charges'] = ref(current.f)
    if (out.lines.length && !sum.eq(current.m.value)) out.flags.push({ code: 'totals_do_not_tie', text: `the charges add to ${sum}, the bill's total says ${current.m.value}` })
  }
  if (due && out.lines.length && !current && !sum.eq(due.m.value)) out.flags.push({ code: 'totals_do_not_tie', text: `the charges add to ${sum}, the amount due is ${due.m.value}` })
  if (due && current?.m && !current.m.value.eq(due.m.value)) out.notes!.push(`the amount due (${due.m.value}) is not this bill's charges (${current.m.value}): a balance carried or a payment, not counted here`)
  for (const [s, v] of byService) { out.totals[`amount:${s}`] = new Decimal(v).toDecimalPlaces(2).toNumber(); out.refs![`total:amount:${s}`] = `the ${s} lines of the charges added up` }
  for (const [k, v] of used) { out.totals[k] = v; out.refs![`total:${k}`] = `the ${k.split(':')[1]} usage on the charges table` }
  if (offRate.length) out.flags.push({ code: 'totals_do_not_tie', text: `${offRate.length} line(s) whose quantity x rate is not the amount: ${offRate.slice(0, 3).join('; ')}` })
  if (unknown.length) out.flags.push({ code: 'service_unknown', text: `${unknown.length} line(s) whose service no rule knows, not posted: ${unknown.slice(0, 5).join('; ')}` })
  if (unread.length) out.flags.push({ code: 'unreadable_value', text: `${unread.length} line(s) under the charges with no amount read: ${unread.slice(0, 5).join('; ')}` })
  if (services.size) put('services', [...services].join(', '), "each charge's own words on the charges table")
  put('bill_log', 'yes', 'a bill whose charges each say what they are for: posted as a log of bills is')
  put('bills', services.size, 'one bill per service on the charges table')
  if (services.size > 1) out.notes!.push(`one bill per service when posted (${[...services].join(', ')}), each on its own meter at the site`)
  simulatedTag(doc, out)
  const missing: string[] = []
  if (!due) missing.push('the amount due')
  if (!out.values.bill_date && !out.questions.some((q) => q.code === 'date_order')) missing.push('the bill date')
  if (!out.values.period_start) missing.push('the service period')
  if (!out.lines.length) missing.push('the charges (a table with a description and an amount)')
  layoutUnknown(out, file, 'utility bill', missing)
  return out
}

/** Doc 14 D1: a document whose own first line says SIMULATED is read as simulated, never as a record. */
function simulatedTag(doc: PdfText, out: Read): void {
  const top = allRows(doc).find((r) => r.page === 1)
  if (top && /^SIMULATED\b/.test(top.text.trim())) { out.values.simulated = 'yes'; out.refs!.simulated = `page 1, first line: "${top.text.trim().slice(0, 40)}..."` }
}

/** The reader for a document kind. */
export function readDocument(kind: Kind, doc: PdfText, file: string): Read {
  if (kind === 'epd') return readEpd(doc, file)
  if (kind === 'sds') return readSds(doc, file)
  if (kind === 'invoice') return readInvoiceText(doc, file)
  if (kind === 'utility_bill') return readUtilityBillText(doc, file)
  if (kind === 'recommendations') return readAudit(doc, file)
  return blank()
}

/**
 * The file's own OCR layer read the same way, as a second opinion on a scan: a value both read differently is
 * flagged; a value only one could read is not a disagreement. Repairs the other layer needed become notes.
 */
export function compareLayers(primary: Read, second: Read): { flags: Flag[]; notes: string[] } {
  const flags: Flag[] = []
  const same = (a: string | number, b: string | number) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 0.005 : String(a) === String(b))
  for (const [k, v] of Object.entries(primary.values)) {
    const o = second.values[k]
    if (o !== undefined && !same(v, o)) flags.push({ code: 'ocr_layers_disagree', text: `${k}: the local OCR reads ${v}, the file's own OCR layer ${o}` })
  }
  for (const [k, v] of Object.entries(primary.totals)) {
    const o = second.totals[k]
    if (o !== undefined && !same(v, o)) flags.push({ code: 'ocr_layers_disagree', text: `${k}: the local OCR reads ${v}, the file's own OCR layer ${o}` })
  }
  const agreed = [
    ...Object.entries(primary.values).filter(([k, v]) => second.values[k] !== undefined && same(v, second.values[k])).map(([k]) => k),
    ...Object.entries(primary.totals).filter(([k, v]) => second.totals[k] !== undefined && same(v, second.totals[k])).map(([k]) => k),
  ]
  const unread = second.flags.filter((f) => f.code === 'unreadable_value').map((f) => f.text)
  const notes = [
    `the file's own OCR layer, read the same way as a second opinion: agrees on ${agreed.length ? agreed.join(', ') : 'nothing'}` +
      (flags.length ? `; disagrees on ${flags.length} (flagged)` : '') + (unread.length ? `; could not read ${unread.join('; ')}` : ''),
    ...(second.notes ?? []).map((n) => `the file's own OCR layer: ${n}`),
  ]
  return { flags, notes }
}

export type { Question }
