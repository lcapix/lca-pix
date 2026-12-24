/**
 * What a supplier sent, read into named figures (R10): a PACT file, an EPD, or a spreadsheet. Nothing read here is
 * used: it is a proposal a person accepts, choosing the figure. So the rule is to leave out what is not certain and
 * ask, never to offer a figure the file does not print:
 *   - an EPD whose results tables hold more than one product: every row is quoted and none is offered;
 *   - an EPD whose exponents lost their minus sign (a soft hyphen in the file: 7.47E-02 comes out as 7.47E02): the
 *     figure is left out;
 *   - parts (fossil, biogenic, land use) that do not add up to the printed total: the parts are left out;
 *   - a spreadsheet figure whose cell or heading does not say kg, g or t of CO2e, and per what: asked.
 * Values are kept as the file's own digits (Decimal), never through a float.
 */
import Decimal from 'decimal.js'
import { intake, MemoryAnswers } from '@/lib/intake'
import { allRows, readPdfText, type Row } from '@/lib/intake/pdf'
import { workbookTabs, readRows } from '@/lib/intake/table'
import { pactFootprints } from '@/lib/connectors/pact'
import { validatePact } from '@/lib/workspace/reports'
import { isPiece } from '@/lib/model/engine'
import { unitFamily } from '@/lib/units'

export type Boundary = 'cradle-to-gate' | 'cradle-to-grave' | 'partial'

export interface Figure {
  name: string
  /** kg CO2e for `amount` `unit`. */
  value: string
  amount: string
  unit: string
  /** Where it stands in the file: a page, a cell, a property. */
  ref: string
}

export interface Reading {
  kind: 'pact' | 'epd' | 'spreadsheet' | 'other'
  figures: Figure[]
  /** What could not be read, or was left out and why, in whole sentences. */
  questions: string[]
  product: string | null
  supplier: string | null
  number: string | null
  boundary: Boundary | null
  periodStart: string | null
  periodEnd: string | null
  validFrom: string | null
  validTo: string | null
  issued: string | null
  geography: string | null
  primaryShare: string | null
}

const empty = (kind: Reading['kind']): Reading => ({
  kind, figures: [], questions: [], product: null, supplier: null, number: null, boundary: null, periodStart: null, periodEnd: null,
  validFrom: null, validTo: null, issued: null, geography: null, primaryShare: null,
})

export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const words = (v: unknown, n: number): string | null => {
  const t = typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : ''
  return t ? clip(t, n) : null
}

/** A number as a file writes it, exactly; null when it is not one. No thousands guess: 1,234 is 1234, 1,23 is refused. */
export function exact(v: unknown): Decimal | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null
  let t = String(v).trim().replace(/^\+/, '').replace(/\u2212/g, '-')
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, '')
  if (!/^-?(\d+\.?\d*|\.\d+)(e[+-]?\d{1,3})?$/i.test(t)) return null
  const d = new Decimal(t)
  return d.isFinite() ? d : null
}

/** A real calendar day, YYYY-MM-DD, from the start of an ISO date; null otherwise. */
export function day(v: unknown): string | null {
  const m = typeof v === 'string' ? /^(\d{4})-(\d{2})-(\d{2})(?!\d)/.exec(v.trim()) : null
  if (!m) return null
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`)
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== `${m[1]}-${m[2]}-${m[3]}` ? null : `${m[1]}-${m[2]}-${m[3]}`
}

/** A unit the app converts, or a count; null when it is not one. */
export function knownUnit(raw: string | null | undefined): string | null {
  const t = String(raw ?? '').trim().replace(/\.$/, '')
  if (!t || t.length > 32) return null
  if (/^(tonnes?|metric tons?|t|mt)$/i.test(t) && !/^MT$/.test(t)) return 't'
  if (/^(pieces?|pcs?|each|ea|items?|units?)$/i.test(t)) return 'piece'
  return isPiece(t) || unitFamily(t) ? t : null
}

// ── PACT ─────────────────────────────────────────────────────────────────────

const PACT_UNITS: Record<string, string> = {
  kilogram: 'kg', liter: 'L', litre: 'L', 'cubic meter': 'm3', 'kilowatt hour': 'kWh', megajoule: 'MJ', 'ton kilometer': 'tkm',
  'square meter': 'm2', piece: 'piece', item: 'piece', hour: 'h',
}

/** A PACT ProductFootprint, or a list of them, version 3 (version 2's names are read too). One figure per footprint. */
export function readPactFile(doc: unknown): Reading | null {
  const list = pactFootprints(doc)
  if (!list) return null
  const out = empty('pact')
  if (list.length > 50) { out.questions.push(`The file holds ${list.length} footprints: send the one that was asked for.`); return out }
  for (const [i, f] of list.entries()) {
    const at = list.length > 1 ? `footprint ${i + 1}` : 'the footprint'
    const p = f.pcf
    const name = words(f.productNameCompany, 160) ?? words(f.productDescription, 160) ?? at
    const v = exact(p.pcfExcludingBiogenicUptake ?? p.pCfExcludingBiogenic)
    const amount = exact(p.declaredUnitAmount ?? p.unitaryProductAmount)
    const said = words(p.declaredUnitOfMeasurement ?? p.declaredUnit, 40)
    const unit = said ? PACT_UNITS[said.toLowerCase()] ?? null : null
    if (!v) { out.questions.push(`${name}: the file gives no carbon footprint without biogenic uptake.`); continue }
    if (!amount || amount.lte(0) || !unit) { out.questions.push(`${name}: the footprint is per ${p.declaredUnitAmount ?? p.unitaryProductAmount ?? '?'} ${said ?? 'of a unit it does not name'}, which cannot be used here. Ask for it per kilogram, liter, kilowatt hour or piece.`); continue }
    if (f.status && f.status !== 'Active') out.questions.push(`${name}: the supplier marks this footprint ${words(f.status, 20)}, so a newer one may exist.`)
    if (/^3\./.test(String(f.specVersion))) {
      const errors = validatePact(f)
      if (errors.length) out.questions.push(clip(`${name}: the file does not follow the PACT standard in ${errors.length} ${errors.length === 1 ? 'place' : 'places'} (${errors.slice(0, 2).join('; ')}). Check the figure with the supplier.`, 600))
    }
    out.figures.push({ name: `${name}, without biogenic uptake`, value: v.toFixed(), amount: amount.toFixed(), unit, ref: `${at}, PCF excluding biogenic uptake` })
  }
  const one = list.length === 1 ? list[0] : null
  // PACT's PCF is cradle to gate by the methodology (chapter 3.3.1).
  out.boundary = 'cradle-to-gate'
  if (one) {
    const p = one.pcf
    out.product = words(one.productNameCompany, 200); out.supplier = words(one.companyName, 200); out.number = words(one.id, 100)
    out.periodStart = day(p.referencePeriodStart); out.periodEnd = day(p.referencePeriodEnd)
    out.validFrom = day(one.validityPeriodStart); out.validTo = day(one.validityPeriodEnd); out.issued = day(one.created)
    out.geography = words(p.geographyCountrySubdivision ?? p.geographyCountry ?? p.geographyRegionOrSubregion ?? 'global', 60)
    const share = exact(p.primaryDataShare)
    if (share && share.gte(0) && share.lte(100)) out.primaryShare = share.toFixed()
  }
  return out
}

// ── EPD ──────────────────────────────────────────────────────────────────────

const GWP_ROW = /^(global\s*warming|GWP|climate\s*change)/i
const NUM = /(?<![\w.])-?\d+(?:\.\d+)?(?:E[+-]?\d{1,2})?(?![\w.])/gi
const EPD_NAMES: Record<string, string> = {
  gwp_total_a1a3_kg: 'Global warming, total', gwp_a1a3_kg: 'Global warming', gwp_excl_biogenic_a1a3_kg: 'Global warming, without biogenic',
  gwp_incl_biogenic_a1a3_kg: 'Global warming, with biogenic', gwp_fossil_a1a3_kg: 'Global warming, fossil',
}
const PARTS = ['gwp_fossil_a1a3_kg', 'gwp_biogenic_a1a3_kg', 'gwp_luluc_a1a3_kg']
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

/** The numbers printed after a results row's unit. */
const rowNumbers = (text: string): string[] => {
  const after = /CO\s*2[\s-]*(?:e|eq|equiv)[a-z.]*\]?/i.exec(text)
  return after ? text.slice(after.index + after[0].length).match(NUM) ?? [] : []
}

/** Rows that carry global warming results (a unit of CO2e and at least one number after it). */
function resultRows(rows: Row[]): Array<{ page: number; label: string; text: string; numbers: string[] }> {
  return rows.filter((r) => GWP_ROW.test(r.text)).map((r) => ({
    page: r.page, text: r.text, numbers: rowNumbers(r.text),
    label: r.text.split(/\[?\s*(?:kg|g|t)\s*CO/i)[0].toLowerCase().replace(/[^a-z]/g, ''),
  })).filter((r) => r.numbers.length)
}

/** "EPD valid <month day, year> through <month day, year>": the declaration's own validity, printed whole. */
function printedValidity(rows: Row[]): { from: string; to: string } | null {
  const date = `(${MONTHS.join('|')})\\s+(\\d{1,2}),\\s*(\\d{4})`
  const iso = (m: string, d: string, y: string) => day(`${y}-${String(MONTHS.indexOf(m.toLowerCase()) + 1).padStart(2, '0')}-${d.padStart(2, '0')}`)
  for (const r of rows) {
    const m = new RegExp(`EPD\\s+valid\\s+(?:from\\s+)?${date}\\s+(?:through|to|until)\\s+${date}`, 'i').exec(r.text)
    if (m) { const from = iso(m[1], m[2], m[3]), to = iso(m[4], m[5], m[6]); if (from && to) return { from, to } }
  }
  return null
}

/** An EPD's own reading (lib/intake), passed through the checks this file's heading names. */
export function epdReading(values: Record<string, string | number>, refs: Record<string, string>, rows: Row[]): Reading {
  const out = empty('epd')
  const s = (k: string) => (values[k] == null ? null : String(values[k]))
  out.number = words(s('declaration_number'), 120); out.issued = day(s('issue_date')); out.geography = words(s('geography'), 60)
  out.product = words(s('product'), 200); out.supplier = words(s('supplier') ?? s('manufacturer'), 200)
  const own = printedValidity(rows)
  out.validTo = day(s('valid_until')) ?? day(s('valid_to'))
  if (own) { out.validFrom = own.from; out.validTo = own.to }

  const declared = /^\s*(\d[\d.,]*(?:e[+-]?\d+)?)\s*(\S.*)$/i.exec(s('declared_unit') ?? '')
  const amount = declared ? exact(declared[1]) : null
  const unit = declared ? knownUnit(declared[2]) : null
  if (!amount || amount.lte(0) || !unit) {
    out.questions.push('What the declaration\'s results are per (its declared unit) could not be read. Open the file and give the figure with its unit.')
    return out
  }
  const results = resultRows(rows)
  // Several products or tables: the same label, printed again with other numbers.
  const byLabel = new Map<string, Set<string>>()
  for (const r of results) byLabel.set(r.label, (byLabel.get(r.label) ?? new Set()).add(r.numbers.join(' ')))
  const several = [...byLabel.values()].some((v) => v.size > 1)
  const variants = Object.keys(values).some((k) => /^gwp_.*_kg:/.test(k))
  if (several || variants) {
    out.questions.push(clip(`The declaration gives more than one set of results, so none was taken: ${results.slice(0, 8).map((r) => `page ${r.page}, "${clip(r.text, 90)}"`).join('; ')}. Open the file and give the figure for the item asked about.`, 990))
    return out
  }
  const printed = results.flatMap((r) => r.numbers)
  /** True when the only way the file prints this value is an exponent with no sign, whose minus may be lost. */
  const signLost = (v: Decimal) => {
    const same = printed.filter((t) => exact(t)?.abs().eq(v.abs()))
    return !same.length ? /E\d/i.test(printed.join(' ')) : same.every((t) => /E\d/i.test(t))
  }
  let lost = false
  const got = new Map<string, Decimal>()
  for (const k of [...Object.keys(EPD_NAMES), ...PARTS]) {
    const v = exact(values[k])
    if (!v || got.has(k)) continue
    if (signLost(v)) { lost = true; continue }
    got.set(k, v)
  }
  if (lost) out.questions.push('Some results in the file have exponents whose plus or minus sign cannot be read, so they were left out. Check them on the page.')
  const total = got.get('gwp_total_a1a3_kg')
  const parts = PARTS.map((k) => got.get(k))
  if (total && parts.every(Boolean)) {
    const sum = parts.reduce<Decimal>((a, v) => a.plus(v!), new Decimal(0))
    if (sum.minus(total).abs().gt(Decimal.max(total.abs().times('0.02'), '0.000001'))) {
      out.questions.push('The fossil, biogenic and land use parts do not add up to the total printed, so only the total is offered.')
      PARTS.forEach((k) => got.delete(k))
    }
  }
  for (const [k, name] of Object.entries(EPD_NAMES)) {
    const v = got.get(k)
    if (v) out.figures.push({ name, value: v.toFixed(), amount: amount.toFixed(), unit, ref: clip(words(refs[k], 280) ?? `results table, modules A1 to A3`, 290) })
  }
  // One results row, one number, under a heading that names A1 to A3 and no other module.
  if (!out.figures.length && !lost && results.length === 1 && results[0].numbers.length === 1) {
    const r = results[0]
    const heads = rows.filter((x) => x.page === r.page && /\bunit\b/i.test(x.text) && /A1\s*-\s*A3/.test(x.text))
    const v = exact(r.numbers[0])
    if (v && !/E\d/i.test(r.numbers[0]) && heads.length && heads.every((h) => !/\b(A4|A5|B\d|C\d|D)\b/.test(h.text.replace(/A1\s*-\s*A3/, ''))))
      out.figures.push({ name: 'Global warming', value: v.toFixed(), amount: amount.toFixed(), unit, ref: `page ${r.page}, "${clip(r.text, 200)}"` })
  }
  // Stages are known only for a figure read as A1 to A3; with none read, the person who types one says what it covers.
  if (out.figures.length) out.boundary = 'cradle-to-gate'
  else out.questions.push('The result for modules A1 to A3 could not be read with certainty. Open the file and give it.')
  return out
}

// ── Spreadsheet ──────────────────────────────────────────────────────────────

/** A footprint's unit: how many kg one of it is, and what it is per when it says so. */
export function carbonUnit(text: string): { kg: Decimal; per: { amount: Decimal; unit: string } | null } | null {
  const m = /(?<![a-z])(kg|kilograms?|g|grams?|t|tonnes?|metric tons?|lbs?|pounds?)\s*(?:of\s*)?CO\s*[2₂]\s*[- ]?(?:e|eq|equiv\w*)?\.?(?![a-z0-9])\s*(?:(?:\/|per\s)\s*([\d.,]+)?\s*([A-Za-z][A-Za-z0-9³² ]{0,20}))?/i.exec(text)
  if (!m) return null
  const w = m[1].toLowerCase()
  const kg = /^(kg|kilo)/.test(w) ? '1' : /^(g|gram)/.test(w) ? '0.001' : /^(lb|pound)/.test(w) ? '0.45359237' : '1000'
  const amount = m[2] ? exact(m[2]) : new Decimal(1)
  const unit = m[3] ? knownUnit(m[3].trim()) ?? knownUnit(m[3].trim().split(' ')[0]) : null
  return { kg: new Decimal(kg), per: unit && amount && amount.gt(0) ? { amount, unit } : null }
}

const PCF_LABEL = /(carbon\s*foot\s*print|\bPCF\b|\bGWP\b|global\s*warming|CO\s*[2₂]\s*[- ]?e|(ghg|carbon|greenhouse\s*gas)\s*(emissions?|intensity))/i
const NOT_PCF = /(scope\s*[123]|total\s*(company|site|annual)|share|percent|%|uncertaint|reduction|target|offset|biogenic\s*(uptake|carbon|content)|transport|a4|a5|c[1-4]\b|end\s*of\s*life|use\s*phase|standard|method|source|date|scope|boundary)/i
const FIELD: Array<[keyof Reading, RegExp]> = [
  ['product', /^(product|item|part|material|article)(\s*(name|description))?$/i], ['supplier', /^(supplier|company|manufacturer|vendor)(\s*name)?$/i],
  ['geography', /^(country|region|geography|location|site country|country of (origin|manufacture|production))$/i],
  ['periodStart', /^((reference|reporting|data)\s*)?period\s*(start|from)$|^(start date|from)$/i], ['periodEnd', /^((reference|reporting|data)\s*)?period\s*(end|to)$|^(end date|to)$/i],
  ['validTo', /^valid\s*(until|to)$/i], ['issued', /^(issued?|issue date|date of issue)$/i], ['primaryShare', /^primary data share\s*(\(?%\)?)?$/i],
]
const DECLARED = /^(declared|functional|reference)\s*unit$|^unit\s*of\s*(declaration|measure)$|^per\s*unit$/i
const BOUNDARY = /^(system\s*)?boundary$|^(lifecycle|life cycle)\s*(stages?|scope)$/i
const cell = (r: number, c: number, sheet: string) => {
  let name = '', n = c + 1
  while (n) { name = String.fromCharCode(65 + ((n - 1) % 26)) + name; n = Math.floor((n - 1) / 26) }
  return `${clip(sheet, 60)}, cell ${name}${r + 1}`
}
const tidy = (s: string) => s.replace(/[:*]+$/, '').trim()

function boundaryOf(text: string): Boundary | null {
  if (/cradle\s*[- ]?to\s*[- ]?grave/i.test(text)) return 'cradle-to-grave'
  if (/cradle\s*[- ]?to\s*[- ]?gate|\bA1\s*(-|to|–)\s*A3\b/i.test(text)) return 'cradle-to-gate'
  return /gate\s*[- ]?to\s*[- ]?gate/i.test(text) ? 'partial' : null
}
function declaredUnit(text: string): { amount: Decimal; unit: string } | null {
  const m = /^\s*(?:per\s*)?([\d.,]+)?\s*([A-Za-z][A-Za-z0-9³² ]*)$/.exec(text)
  if (!m) return null
  const amount = m[1] ? exact(m[1]) : new Decimal(1)
  const unit = knownUnit(m[2].trim())
  return amount && amount.gt(0) && unit ? { amount, unit } : null
}

/** Sheets as rows of text: labels beside values, or a heading row with a line for each product. */
export function readSheets(sheets: Array<{ sheet: string; rows: string[][] }>): Reading {
  const out = empty('spreadsheet')
  let declared: { amount: Decimal; unit: string } | null = null
  const pending: Array<{ name: string; raw: Decimal; unit: ReturnType<typeof carbonUnit>; ref: string }> = []
  for (const { sheet, rows } of sheets) {
    const at = (r: number, c: number) => rows[r]?.[c]?.trim() ?? ''
    // A heading row: at least two headings, no number in it, and a footprint column with numbers under it.
    const used = new Set<number>()
    for (let r = 0; r < Math.min(rows.length, 200); r++) {
      const row = rows[r]
      const filled = row.map((v, c) => [tidy(v ?? ''), c] as const).filter(([v]) => v)
      if (filled.length < 2 || filled.some(([v]) => exact(v))) continue
      const cols = filled.filter(([v, c]) => PCF_LABEL.test(v) && !NOT_PCF.test(v) && exact(at(r + 1, c)))
      if (!cols.length || filled.some(([v]) => declaredUnit(v) && filled.length === 2)) continue
      const nameCol = filled.find(([v]) => FIELD[0][1].test(v))?.[1] ?? filled.find(([, c]) => !cols.some(([, k]) => k === c) && at(r + 1, c) && !exact(at(r + 1, c)))?.[1]
      const unitCol = filled.find(([v]) => DECLARED.test(v) || /^unit$/i.test(v))?.[1]
      for (let k = r + 1; k < rows.length && k < r + 500; k++) {
        if (!cols.some(([, c]) => at(k, c))) break
        used.add(k)
        for (const [head, c] of cols) {
          const v = exact(at(k, c))
          if (!v) continue
          const u = carbonUnit(head) ?? (unitCol != null ? carbonUnit(at(k, unitCol)) : null)
          const own = unitCol != null ? declaredUnit(at(k, unitCol)) : null
          pending.push({ name: clip([nameCol != null ? at(k, nameCol) : '', cols.length > 1 || nameCol == null ? head : ''].filter(Boolean).join(', ') || head, 200), raw: v, unit: u && !u.per && own ? { kg: u.kg, per: own } : u, ref: cell(k, c, sheet) })
        }
      }
      used.add(r)
      break
    }
    for (let r = 0; r < Math.min(rows.length, 500); r++) {
      if (used.has(r)) continue
      for (let c = 0; c < rows[r].length; c++) {
        const label = tidy(at(r, c))
        if (!label || label.length > 120 || exact(label)) continue
        const vc = rows[r].findIndex((v, i) => i > c && v?.trim())
        if (vc < 0) break
        const value = at(r, vc)
        const plain = tidy(label.replace(/\([^)]*\)/g, ''))
        if (DECLARED.test(plain)) { declared ??= declaredUnit(value) ?? (exact(value) ? declaredUnit(`${value} ${at(r, vc + 1)}`) : null); break }
        if (BOUNDARY.test(plain)) { out.boundary ??= boundaryOf(value); break }
        const f = FIELD.find(([, re]) => re.test(plain))
        if (f) {
          const [k] = f
          if (k === 'periodStart' || k === 'periodEnd' || k === 'validTo' || k === 'issued') out[k] ??= day(value)
          else if (k === 'primaryShare') { const p = exact(value.replace(/%$/, '')); if (p && p.gte(0) && p.lte(100) && (/%/.test(value + label) || p.gt(1))) out.primaryShare ??= p.toFixed() }
          else (out as any)[k] ??= words(value, 200)
          break
        }
        const v = exact(value) ?? exact(/^(-?[\d.,]+(?:e[+-]?\d+)?)\s*(kg|g|t|lb)/i.exec(value)?.[1])
        if (v && PCF_LABEL.test(label) && !NOT_PCF.test(label)) {
          pending.push({ name: clip(label, 200), raw: v, unit: carbonUnit(value) ?? carbonUnit(label) ?? carbonUnit(at(r, vc + 1)), ref: cell(r, vc, sheet) })
          break
        }
        break
      }
    }
  }
  if (pending.length > 200) { out.questions.push(`The workbook holds ${pending.length} footprint figures: send only the lines for the item asked about.`); return out }
  for (const p of pending) {
    if (!p.unit) { out.questions.push(`${p.name} (${p.ref}): the file gives ${p.raw.toFixed()} without saying whether it is kilograms, grams or tonnes of CO2e.`); continue }
    const per = p.unit.per ?? declared
    if (!per) { out.questions.push(`${p.name} (${p.ref}): the file gives ${p.raw.toFixed()} without saying what it is per (a kilogram, a piece).`); continue }
    out.figures.push({ name: p.name, value: p.raw.times(p.unit.kg).toFixed(), amount: per.amount.toFixed(), unit: per.unit, ref: p.ref })
  }
  if (!pending.length) out.questions.push('No product footprint was found in the spreadsheet. Open the file and give the figure if it is there.')
  if (out.figures.length && !out.boundary) out.questions.push('The file does not say which stages the figure covers.')
  out.questions = out.questions.slice(0, 20).map((q) => clip(q, 990))
  return out
}

// ── Any file ─────────────────────────────────────────────────────────────────

const isPdf = (b: Buffer) => b.subarray(0, 1024).includes('%PDF-')
const isZip = (b: Buffer) => b[0] === 0x50 && b[1] === 0x4b

/** Read a supplier's file. It never throws for a file's content: what cannot be read is kept, and said. */
export async function readSupplierFile(buf: Buffer, name: string): Promise<Reading> {
  const other = (why: string): Reading => ({ ...empty('other'), questions: [why] })
  try {
    if (isPdf(buf)) {
      const got = await intake(buf, name, { company: 'supplier-answer', memory: new MemoryAnswers(), kept: new Set() })
      if (got.kind.value !== 'epd') return other('This PDF was not recognized as an environmental product declaration. The file is kept: open it and give the figure if it is there.')
      const doc = await readPdfText(buf)
      return epdReading(got.read.values as Record<string, string | number>, (got.read.refs ?? {}) as Record<string, string>, allRows(doc))
    }
    const text = isZip(buf) ? null : buf.toString('utf8').replace(/^\ufeff/, '')
    if (text && /^\s*[[{]/.test(text)) {
      let doc: unknown
      try { doc = JSON.parse(text) } catch { return other('The file looks like a data file but cannot be read: it may be cut short. Ask for it again.') }
      return readPactFile(doc) ?? other('The file is not a PACT product footprint. It is kept: open it and give the figure if it is there.')
    }
    if (isZip(buf) || /\.(csv|tsv|txt)$/i.test(name)) {
      const tabs = workbookTabs(buf, name)
      const sheets = tabs?.length
        ? tabs.map((t) => ({ sheet: t.sheet, rows: readRows(Buffer.from(t.csv), 'tab.csv').rows }))
        : [readRows(buf, name)]
      return readSheets(sheets)
    }
  } catch {
    return other('The file could not be read. It is kept: open it and give the figure if it is there.')
  }
  return other('This kind of file is not read here. Send a PACT file, an environmental product declaration as a PDF, or a spreadsheet.')
}
