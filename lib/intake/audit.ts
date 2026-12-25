/**
 * An energy audit report as a PDF (V2 sprint T7): the measures it recommends, each with its cost, its $ a year, its
 * payback and, where the report prints them, the kWh and gas it saves. No issuer's layout is known here. A row of a table
 * is taken for a measure only when its own arithmetic holds: two $ amounts and a number of years, where the cost over the
 * saving is that number at the places it is printed to. A row that does not hold is not read, so a wrong column can never
 * become a figure. Every value keeps its page; a person confirms the reading before anything uses it.
 *
 * Text pages only: a report's appendix of scanned sheets is not needed, and is said to be unread.
 */
import type { Frag, PdfText, Row } from './pdf'
import { joinFrags, toRows } from './pdf'
import type { Line, Read } from './read'

export interface Measure {
  /** The report's own number for it (ECM1), or the order it is listed in. */
  ref: string
  name: string
  cost: number
  saves: number
  payback: number
  page: number
  /** Units saved a year, where the report prints them: 0 is the report's own zero, null is not printed. */
  kwh: number | null
  mmbtu: number | null
  /** It saves water too, or something else the report counts by volume: its one $ is then not all energy. */
  volume: boolean
  /** Where the units were read. */
  unitsPage: number | null
}

const ID = /^\(?((?:ECM|EEM|EWEM|EWRM|WCM|ECRM|EE|FIM|ESM|CM|M|ARC|AR)[\s#-]{0,2}\d{1,2}(?:[.-]\d{1,2}|[a-z])?)\)?[.:]?$/i
const MONEY = /^\$\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?\*{0,3}$/
const PLAIN = /^(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?$/
const figure = (s: string) => Number(s.replace(/[$,*\s]/g, ''))
const centre = (f: Frag) => f.x + f.w / 2
const places = (s: string) => /\.(\d+)$/.exec(s)?.[1].length ?? 0

/** "$" and "16,890" printed as two pieces are one amount; so are a word's pieces that touch. */
function cells(row: Row): Frag[] {
  const out: Frag[] = []
  for (const f of [...row.frags].sort((a, b) => a.x - b.x)) {
    const last = out[out.length - 1], touches = last && f.x - (last.x + last.w) <= Math.min(f.h, 12) * 0.1
    if (last && (last.s.trim() === '$' || (touches && /[\d,.$*]$/.test(last.s) && /^[\d,.*]/.test(f.s)))) { last.s = `${last.s.trim()}${f.s.trim()}`; last.w = f.x + f.w - last.x; continue }
    for (const [i, s] of f.s.trim().split(/\s{2,}/).entries()) out.push({ ...f, s, x: f.x + (i ? (f.w * f.s.indexOf(s)) / Math.max(1, f.s.length) : 0), w: i || f.s.includes('  ') ? (f.w * s.length) / Math.max(1, f.s.length) : f.w })
  }
  return out
}

/** Cost over saving is the payback printed, to its own places. */
export function pays(cost: number, saves: number, payback: string): boolean {
  if (!(cost > 0) || !(saves > 0)) return false
  const step = 10 ** -places(payback), half = step / 2 + 1e-9
  // The report rounds the $ before it prints them, so each may be half a dollar off.
  return (cost - 0.5) / (saves + 0.5) <= figure(payback) + half && (cost + 0.5) / Math.max(saves - 0.5, 0.1) >= figure(payback) - half
}

interface Found { cost: Frag; saves: Frag; payback: Frag; rest: Frag[]; free?: boolean }
/** The one set of cost, saving and years in a row whose arithmetic holds; null when none does, or more than one. */
function rowFigures(cs: Frag[]): Found | null {
  const money = cs.filter((c) => MONEY.test(c.s.trim())), plain = cs.filter((c) => PLAIN.test(c.s.trim()))
  if (money.length < 2 || !plain.length) return null
  const found: Found[] = []
  for (const cost of money) for (const saves of money) if (cost !== saves) for (const payback of plain) {
    if (payback.x < Math.min(cost.x, saves.x) || !(figure(payback.s) > 0) || figure(payback.s) > 100) continue
    if (pays(figure(cost.s), figure(saves.s), payback.s.trim())) found.push({ cost, saves, payback, rest: plain.filter((p) => p !== payback) })
  }
  if (found.length) return found.length === 1 ? found[0] : null
  // A change that costs nothing: "$0", one saving, and 0 years after them. Taken only by its number (auditRows).
  const paid = money.filter((m) => figure(m.s) > 0), cost = money.find((m) => figure(m.s) === 0), saves = paid[0]
  const payback = paid.length === 1 && cost ? plain.find((p) => p.x > Math.max(cost.x, saves.x)) : null
  return payback && figure(payback.s) === 0 ? { cost: cost!, saves, payback, rest: plain.filter((p) => p !== payback), free: true } : null
}

const UNITS: Array<{ re: RegExp; to: 'kwh' | 'mmbtu' | 'volume'; times: number }> = [
  { re: /\bk ?Wh\b/i, to: 'kwh', times: 1 }, { re: /\btherms?\b/i, to: 'mmbtu', times: 0.1 }, { re: /\bMMBtu\b/i, to: 'mmbtu', times: 1 },
  { re: /\b(gallons?|kgals?|ccf)\b/i, to: 'volume', times: 1 },
]
/** What a column of plain numbers is in, by the nearest heading above it that names a unit of energy. */
function unitAbove(rows: Row[], at: number, c: Frag, within = 110) {
  let best: { d: number; u: (typeof UNITS)[number] } | null = null
  for (const r of rows) {
    if (r.y >= at || at - r.y > within) continue
    for (const f of r.frags) {
      const u = UNITS.find((x) => x.re.test(f.s)), d = Math.abs(centre(f) - centre(c))
      if (u && d <= 32 && (!best || d < best.d)) best = { d, u }
    }
  }
  return best?.u ?? null
}

const TOTAL = /\btotals?\b/i
const HEADING = /\b(payback|savings?|cost)\b.*\b(payback|savings?|cost|\(\$\)|\(yrs?\)|years?)\b|^\(?\$\)?$/i

/** The measures, and the numbered rows that look like one but whose cost over saving is not the payback printed. */
export function auditRows(doc: PdfText): { measures: Measure[]; off: Array<{ ref: string; page: number; said: string }> } {
  const out: Measure[] = []
  const off: Array<{ ref: string; page: number; said: string }> = []
  for (const page of doc.pages) {
    if (page.scanned) continue
    const rows = toRows(page)
    const valued = rows.map((r) => ({ r, cs: cells(r) })).map((x) => ({ ...x, f: rowFigures(x.cs) }))
    for (const { r, cs, f } of valued) {
      if (!f) {
        const id = cs.find((c) => ID.test(c.s.trim())), said = cs.filter((c) => MONEY.test(c.s.trim()) || PLAIN.test(c.s.trim())).map((c) => c.s.trim())
        if (id && said.filter((x) => MONEY.test(x)).length === 2 && said.length === 3) off.push({ ref: ID.exec(id.s.trim())![1].replace(/[\s#]/g, '').toUpperCase(), page: page.page, said: said.join(', ') })
        continue
      }
      const id = cs.find((c) => ID.test(c.s.trim()) && c.x < f.cost.x) ?? null
      const measured = f.rest.map((c) => ({ c, u: unitAbove(rows, r.y, c) })).filter((x) => x.u)
      const left = Math.min(f.cost.x, f.saves.x, id && id.x > cs[0].x ? id.x : Infinity, ...measured.map((x) => x.c.x))
      const other = valued.filter((v) => v.f && v.r !== r).map((v) => v.r.y)
      // A name too long for its column wraps above and below its figures: the pieces nearer this row than any other.
      const name = rows.filter((n) => Math.abs(n.y - r.y) <= 8.5 && !other.some((y) => Math.abs(y - n.y) < Math.abs(r.y - n.y) || y === n.y))
        .map((n) => ({ n, fr: n.frags.filter((x) => x.x + x.w <= left + 2 && x !== id && !(id && Math.abs(x.x - id.x) < 1 && n === r)) }))
        .filter(({ n, fr }) => fr.length && (n === r || (fr.length === n.frags.length && !HEADING.test(n.text))))
        .map(({ fr }) => joinFrags(fr)).join(' ').replace(/[\u2010\u2011]/g, '-').replace(/\s+/g, ' ').replace(/^\d{1,2}[.)]?\s+(?=[A-Za-z])/, '').trim()
      const ref = id ? ID.exec(id.s.trim())![1].replace(/[\s#]/g, '').toUpperCase() : null
      const cost = figure(f.cost.s), saves = figure(f.saves.s), payback = figure(f.payback.s)
      const units = { kwh: null as number | null, mmbtu: null as number | null, volume: false }
      for (const { c, u } of measured) {
        if (u!.to === 'volume') units.volume ||= figure(c.s) > 0
        else if (units[u!.to] === null) units[u!.to] = Math.round(figure(c.s) * u!.times * 1e6) / 1e6
      }
      const has = units.kwh !== null || units.mmbtu !== null
      // The same measure on another page: its cost, saving and years again. It adds the units, never a second measure.
      const alike = out.filter((m) => m.cost === cost && m.saves === saves && m.payback === payback && (!ref || !m.ref || m.ref === ref))
      // Two measures with the same figures: the one whose number stands above this row on its page; if that does not say,
      // the units are left unread, never guessed.
      const above = rows.filter((x) => x.y < r.y).map((x) => x.text.toUpperCase().replace(/[\s#]+(?=\d)/g, ''))
      const said = alike.length > 1 ? alike.filter((m) => m.ref && above.some((t) => new RegExp(`${m.ref.replace(/[.]/g, '\\.')}(?![\\d.]*\\d)`).test(t))) : alike
      const same = said.length === 1 ? said[0] : null
      if (alike.length) {
        if (!same) continue
        if (has && same.unitsPage === null) Object.assign(same, units, { unitsPage: page.page })
        if (!same.name && name) same.name = name
        continue
      }
      // Free, with no number of its own: it could be any row that starts with $0.
      if (f.free && !ref) continue
      // A total, or a line of a calculation (its left side is itself full of numbers), is not a measure.
      if (TOTAL.test(name) || cs.filter((c) => c.x < left && PLAIN.test(c.s.trim())).length > 1) continue
      out.push({ ref: ref ?? '', name, cost, saves, payback, page: page.page, ...units, unitsPage: has ? page.page : null })
    }
  }
  // A row whose name could not be read is not a measure a person could check.
  const named = out.filter((m) => /[A-Za-z]{3}/.test(m.name))
  // A report that numbers its measures: a row with no number of its own is not one of them.
  const kept = named.filter((m) => m.ref).length >= 2 ? named.filter((m) => m.ref) : named
  return { measures: kept.map((m, i) => ({ ...m, ref: m.ref || `measure ${i + 1}` })), off: off.filter((x, i) => !kept.some((m) => m.ref === x.ref) && off.findIndex((y) => y.ref === x.ref) === i) }
}
export const auditMeasures = (doc: PdfText) => auditRows(doc).measures

/** Calls itself an energy audit or assessment on its first pages, and holds at least two measures whose sums hold. */
export function isAudit(doc: PdfText): boolean {
  const early = doc.pages.filter((p) => !p.scanned).slice(0, 6).flatMap((p) => toRows(p)).map((r) => r.text).join('\n')
  return /\benergy\s+(audit|assessment|survey|study|efficiency\s+(study|report|audit|assessment))\b/i.test(early) && auditMeasures(doc).length >= 2
}

export function readAudit(doc: PdfText, file: string): Read {
  const out: Read = { lines: [], totals: {}, values: { report: 'an energy audit' }, questions: [], flags: [], refs: { report: 'page 1' }, notes: [] }
  const values = out.values as Record<string, string | number>, refs = out.refs!
  const { measures, off } = auditRows(doc)
  for (const m of measures) {
    const fields: Line['fields'] = { ref: m.ref, name: m.name, cost: m.cost, saved: m.saves, payback: m.payback }
    const put = (k: string, v: string | number, page: number) => { values[`${k}:${m.ref}`] = v; refs[`${k}:${m.ref}`] = `page ${page}` }
    put('measure', m.name, m.page); put('cost', m.cost, m.page); put('saved', m.saves, m.page)
    if (m.kwh !== null) { fields.kwh = m.kwh; put('kwh', m.kwh, m.unitsPage!) }
    if (m.mmbtu !== null) { fields.mmbtu = m.mmbtu; put('mmbtu', m.mmbtu, m.unitsPage!) }
    if (m.volume) fields.also = 'water or another volume'
    out.lines.push({ ref: `${file} page ${m.page}, ${m.ref}`, fields })
  }
  values.recommendations = out.lines.length
  refs.recommendations = 'the rows whose cost over saving is the payback printed'
  const cents = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100
  out.totals.cost = cents(out.lines.map((l) => Number(l.fields.cost)))
  out.totals.saved = cents(out.lines.map((l) => Number(l.fields.saved)))
  if (off.length) out.flags.push({ code: 'measure_does_not_add_up', text: `Left out, because the cost divided by the saving is not the payback printed: ${off.map((x) => `${x.ref} (${x.said}; page ${x.page})`).join('; ')}. Check the report, and add it on Plan if it is right.` })
  const unread = doc.pages.filter((p) => p.scanned).map((p) => p.page)
  if (unread.length) out.notes!.push(`${unread.length} page${unread.length === 1 ? '' : 's'} with no text of ${unread.length === 1 ? 'its' : 'their'} own ${unread.length === 1 ? 'was' : 'were'} not read (${unread.slice(0, 8).join(', ')}${unread.length > 8 ? ', ...' : ''}). A measure printed only there is missing from this list.`)
  out.notes!.push('Read from the report\'s own tables: only the rows whose cost divided by saving is the payback printed. The $ are at the report\'s own prices and date.')
  return out
}

/** A person's correction to a value of a measure, put on its line too: null takes the value, or the whole measure, away. */
export function correctMeasure(lines: Line[], key: string, v: string | number | null): Line[] {
  const at = key.indexOf(':'), field = key.slice(0, at), ref = key.slice(at + 1)
  if (field === 'measure' && v === null) return lines.filter((l) => l.fields.ref !== ref)
  const name = field === 'measure' ? 'name' : field
  return lines.map((l) => {
    if (l.fields.ref !== ref) return l
    const { [name]: _, ...rest } = l.fields
    return { ...l, fields: (v === null ? rest : { ...l.fields, [name]: name === 'name' ? v : Number(v) }) as Line['fields'] }
  })
}
