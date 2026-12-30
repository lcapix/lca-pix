/**
 * The intake (04-intake.md, stage C1): one entry for every file. Layer 1 keeps
 * the bytes once (sha256); layer 2 profiles them (standards by their own
 * markers, the ITAC workbook by its sheets, tables by their columns); layer 3
 * proposes the kind and the roles with reasons; layers 4 and 6 read and check
 * (read.ts); layer 7 asks only what is flagged, grouped, and remembers each
 * answer for the company and the file's layout, so the next file of that
 * layout asks nothing. Fixed rules only: no model (reader b).
 *
 * PDFs (stage C2): a Factur-X invoice goes to the Books reader by its embedded
 * XML; any other PDF is read from its text layer, and a scanned page from the
 * local OCR (lib/services), with the file's own OCR layer, if it has one, as a
 * second opinion. When the services are not running, a scan is not read at
 * all (the error says so); nothing falls back to a weaker reading.
 */
import { createHash } from 'node:crypto'
import * as XLSX from 'xlsx'
import { recognise } from '@/lib/books/recognise'
import { draftFrom } from '@/lib/books/read-invoice'
import { profile, toTable, layoutKey, type Table } from './table'
import { readPdfText, ocrToPdfText, toRows, type PdfText } from './pdf'
import { classifyDocument, compareLayers, readDocument } from './documents'
import { proposeValues, type Chooser } from './propose'
import { correctMeasure, isAudit } from './audit'
import { ocrPdf } from '@/lib/services/client'
import { readSpecRecords, specRecords } from './specs'
import { emptiesSaid, parseOData, readSapDocument, SAP_ENTITIES, sapDocument } from '@/lib/connectors/sap/odata'
import { pactFootprints, readPact } from '@/lib/connectors/pact'
import { isLedger, readLedger } from './ledger'
import { isOdooFormat, isOdooJournal, proposeKind, proposeRoles, type Kind, type Proposal } from './rules'
import {
  readBillLog, readItems, readOdooBoms, readOperations, readOrder, readOrders, readAssets, readPartsList, readPayroll, readActivityLog, readProduction, readPurchases, readRecommendations, readSpend, readTimeLogs, readWorkCentres,
  ALL_LISTS, LISTS, NOT_A_PART, oneList, PART_NAME, saysSimulated, type Flag, type Line, type Question, type Read,
} from './read'
import { ODD_ROWS, rowsDecided } from './odd'
import { INSIDE, NOT_SAID } from './inside'
import { told } from './parts-list'
import { isStep } from '@/lib/shapes/part21'

export type { Kind, Proposal, Question, Flag, Line, Read }

/** Answers a company has given, per file layout and question code. */
export interface AnswerMemory {
  get(company: string, layout: string, code: string): string | undefined
  set(company: string, layout: string, code: string, answer: string): void
}
export class MemoryAnswers implements AnswerMemory {
  private m = new Map<string, string>()
  get(c: string, l: string, q: string) { return this.m.get(`${c}\u0000${l}\u0000${q}`) }
  set(c: string, l: string, q: string, a: string) { this.m.set(`${c}\u0000${l}\u0000${q}`, a) }
}

export interface IntakeContext {
  company: string
  memory: AnswerMemory
  /** sha256 of every file this company has already kept. */
  kept: Set<string>
  /** The plant's own id in a public dataset (its ITAC assessment), from the company's profile. */
  plantId?: string
  /**
   * The local model's pick of a file's kind, asked only where the rules are not sure (Shreya, 2026-11-17): shown in
   * the question as its proposal, never taken. Null when the model is unsure; without it the question is as before.
   */
  proposeKind?: (buf: Buffer, file: string) => Promise<string | null>
  /**
   * The local model's pick of a value the rules could not read, among the strings of its type printed on the
   * document's pages (step C2.8, Shreya's option (b)): shown in the question that names the value, never taken.
   */
  proposeValue?: Chooser
}

/** The model's pick, or null when there is no model, it is unsure, or the services are not running. */
async function modelPick(ctx: IntakeContext, buf: Buffer, file: string): Promise<string | null> {
  if (!ctx.proposeKind) return null
  try {
    return await ctx.proposeKind(buf, file)
  } catch {
    return null
  }
}

/** The model's pick put in a kind question as a proposal, with its reason; the kind stays unread until the person answers. */
function offerKind(q: Question, pick: string): void {
  const said = `the local model proposes "${pick}" (shown, not taken)`
  if (q.code === 'confirm_columns') {
    const proposal = JSON.parse(q.proposed) as { kind: string | null; roles: Record<string, string> }
    if (proposal.kind === null) q.proposed = JSON.stringify({ ...proposal, kind: pick })
    q.reason = `${q.reason}; ${said}`
  } else if (q.code === 'what_is_this') {
    q.proposals = { ...(q.proposals ?? {}), [q.covers[0]]: { value: pick, reason: "the local model's pick from the first pages; shown, not taken" } }
    q.reason = `${q.reason}; ${said}`
  }
}

export interface IntakeResult {
  file: string
  sha256: string
  bytes: number
  /** The same bytes were kept before: nothing is read or counted again. */
  duplicate: boolean
  kind: Proposal<Kind>
  roles: Record<string, Proposal<string>>
  layout: string
  read: Read
  /** Questions put to the person now. */
  asked: Question[]
  /** Questions settled by an earlier answer for this layout. */
  remembered: Array<{ question: Question; answer: string }>
  message: string | null
  /**
   * 'held' (C2.11, confirm first on new layouts): the file's layout is new to this company, so its reading is shown
   * in one confirmation question and nothing in `read` may be used (the model builders refuse it) until the person
   * confirms it. What the reader did or could not do (OCR, restricted, values not read) is stated either way.
   */
  status: 'stated' | 'held'
  /** A document's layout signature (C2.12), kept with the layout when the person confirms its reading. */
  signature?: string[]
  /** The company's kept document layout this file was taken as, if any (C2.12). */
  layoutId?: string
}

// ── Document layouts (C2.12) ─────────────────────────────────────────────────

/**
 * A document's layout: the label lines of its first two pages, words only (anything with a digit is taken out), each
 * with where it starts across the page (to 10 pt). Two files of one template share most of them; two templates share
 * few, even under one programme or regulation, because their labels sit in different places.
 */
export function documentSignature(doc: PdfText): string[] {
  const out = new Set<string>()
  for (const p of doc.pages.slice(0, 2)) {
    for (const r of toRows(p)) {
      const text = r.text.toLowerCase().split(/\s+/).filter((w) => !/\d/.test(w)).join(' ').replace(/[^a-z\u00c0-\u024f ]+/g, ' ').replace(/\s+/g, ' ').trim()
      if (text.split(' ').length < 2 || text.length < 6) continue
      out.add(`${text}@${Math.round(Math.min(...r.frags.map((f) => f.x)) / 10)}`)
    }
  }
  return [...out].sort()
}

/** The share of two signatures' lines that they have in common (Jaccard). */
export function layoutOverlap(a: string[], b: string[]): number {
  const A = new Set(a), B = new Set(b)
  const both = [...A].filter((x) => B.has(x)).length
  return A.size + B.size - both === 0 ? 0 : both / (A.size + B.size - both)
}

/**
 * Overlap at or above which a document is of a kept layout (C2.12). Set on the seen documents before any sibling was
 * collected: different layouts overlap by at most 0.077, two files of one template by 0.311 to 0.500 (06).
 */
export const LAYOUT_THRESHOLD = 0.2

/**
 * Layout memory is off for the first demo (M0, 2026-11-17): every document of a non-trusted format is confirmed once,
 * which is always safe. The sibling pairs recognised 3 of 5 layouts (06, C2.12); it comes back after the demo with a
 * label signature and new unseen pairs. Confirmations still keep their layouts, so nothing is lost meanwhile.
 */
export const LAYOUT_MEMORY = false

/** A document layout a company has confirmed: its signature and, by field, whether its value was accepted as read. */
export interface KeptLayout { id: string; signature: string[]; fields: Record<string, boolean> }
const layoutsKey = (kind: string) => `layouts:${kind}`
function keptLayouts(ctx: IntakeContext, kind: string): KeptLayout[] {
  const raw = ctx.memory.get(ctx.company, layoutsKey(kind), 'documents')
  return raw ? (JSON.parse(raw) as KeptLayout[]) : []
}
/** A value's field: its name without the variant (`gwp_total_a1a3_kg:page 12` and `cas:67-64-1` are fields `gwp_total_a1a3_kg` and `cas`). */
export const fieldOf = (key: string) => key.split(':')[0]

/** Flags that say what the reader did or could not do: stated even when a reading is held. */
const READER_FLAGS = ['ocr', 'extraction_restricted', 'check', 'unreadable_value']

/** The one review of a held document's reading: every value beside its source, and every finding. */
function confirmReadingQuestion(read: Read, kind: Kind, file: string): Question | null {
  const proposals: Record<string, { value: string; reason: string }> = {}
  for (const [k, v] of Object.entries(read.values)) proposals[`${file}: ${k}`] = { value: String(v), reason: read.refs?.[k] ?? 'no source' }
  for (const [k, v] of Object.entries(read.totals)) proposals[`${file}: total ${k}`] = { value: String(v), reason: read.refs?.[`total:${k}`] ?? 'the sum of the lines' }
  if (read.lines.length) proposals[`${file}: lines`] = { value: String(read.lines.length), reason: read.lines.slice(0, 3).map((l) => l.ref).join('; ') + (read.lines.length > 3 ? '; ...' : '') }
  for (const f of read.flags.filter((x) => !READER_FLAGS.includes(x.code))) proposals[`${file}: finding ${f.code}`] = { value: f.text, reason: 'found by the checks on the values above' }
  if (!Object.keys(proposals).length) return null
  const what = kind === 'epd' ? 'EPD' : kind === 'sds' ? 'safety data sheet' : kind === 'unknown' ? 'file' : read.values.report ? 'energy audit' : kind.replace(/_/g, ' ')
  return {
    code: 'confirm_reading',
    text: `This ${what}'s layout is new: check what was read, each value beside where it was read, and confirm it or correct any value. Nothing from this file is used until you do.`,
    covers: Object.keys(proposals),
    proposed: 'confirm as read',
    // Confirm first (C2.11): the code id stays here, never in what the person reads.
    reason: 'a layout this company has not confirmed is never stated on the fixed rules alone',
    proposals,
  }
}

/**
 * The person's answer to a held document's `confirm_reading`: "confirm" (as read), or a JSON object of corrections
 * by key (`{"declaration_number": "CARES EPD 0039"}`; null removes a value). The reading is then stated.
 */
export function confirmReading(result: IntakeResult, answer: string, ctx?: IntakeContext): IntakeResult {
  if (result.status !== 'held' || !result.asked.some((q) => q.code === 'confirm_reading')) return result
  const corrections = answer.trim() === 'confirm' ? {} : (JSON.parse(answer) as Record<string, string | number | null>)
  // Keep the layout (C2.12): a field is trusted when every value of it was accepted as read; one corrected, removed or
  // given by the person (not read) is not. The next document of this layout is stated only on trusted fields.
  if (ctx && result.signature) {
    const fields: Record<string, boolean> = {}
    for (const k of Object.keys(result.read.values)) fields[fieldOf(k)] = true
    for (const k of Object.keys(corrections)) fields[fieldOf(k)] = false
    const kept = keptLayouts(ctx, result.kind.value)
    const at = result.layoutId ? kept.findIndex((l) => l.id === result.layoutId) : -1
    if (at >= 0) kept[at] = { ...kept[at], signature: result.signature, fields }
    else kept.push({ id: `L${kept.length + 1}`, signature: result.signature, fields })
    ctx.memory.set(ctx.company, layoutsKey(result.kind.value), 'documents', JSON.stringify(kept))
  }
  const values = { ...result.read.values }
  let lines = result.read.lines.map((l) => ({ ...l, fields: { ...l.fields } }))
  const refs = { ...(result.read.refs ?? {}) }
  for (const [k, v] of Object.entries(corrections)) {
    // An audit's measure: the correction is made on its line, which is what Plan reads.
    if (result.read.values.report) lines = correctMeasure(lines, k, v)
    if (v === null) { delete values[k]; delete refs[k]; continue }
    values[k] = v
    refs[k] = 'given by the person confirming the reading'
    // A safety sheet's ingredient: its line carries the same weight.
    const cas = k.startsWith('cas:') ? k.slice(4) : null
    if (cas) for (const l of lines) if (l.fields.cas === cas) l.fields.weight = v
  }
  return { ...result, status: 'stated', read: { ...result.read, values, lines, refs }, asked: result.asked.filter((q) => q.code !== 'confirm_reading') }
}

const BOOKS_KIND: Record<string, Kind> = {
  green_button: 'utility_bill', ofx: 'bank_statement', peppol_invoice: 'invoice', ubl_invoice: 'invoice',
  peppol_credit_note: 'credit_note', ubl_credit_note: 'credit_note', factur_x: 'invoice',
}

function readStandard(kind: string, buf: Buffer, file: string): Read {
  const out: Read = { lines: [], totals: {}, values: {}, questions: [], flags: [] }
  const d = draftFrom(kind, buf)
  if (!d) return out
  // Document lines only: a tax, an allowance, a prepayment or a rounding is not a line of the document.
  const doc = d.lines.filter((l) => d.reader === 'green-button' || l.quantity != null)
  doc.forEach((l, i) => { if (l.amount != null) out.lines.push({ ref: `${file} line ${i + 1}`, fields: { description: l.description ?? '', amount: Number(l.amount), ...(l.quantity != null ? { quantity: l.quantity } : {}) } }) })
  out.totals[d.becomes === 'utility_bill' ? 'amount' : 'payable'] = Number(d.payable)
  const kwh = d.lines.find((l) => l.quantity != null && /kwh/i.test(String(l.unit ?? '')))
  if (kwh) out.totals.kwh = Number(kwh.quantity)
  Object.assign(out.values, { currency: d.currency, number: d.number, issue_date: d.issue_date })
  for (const c of d.checks) out.flags.push({ code: /not the document's total/.test(c) ? 'totals_do_not_tie' : 'check', text: c })
  return out
}

/** Litres in one of the manifest's volume units (EPA Table II): gallons, litres, cubic yards, cubic metres. */
const MANIFEST_LITRES: Record<string, number> = { G: 3.785411784, L: 1, Y: 764.554857984, N: 1000 }
const MANIFEST_VOLUME: Record<string, string> = { G: 'gallons', L: 'litres', Y: 'cubic_yards', N: 'cubic_metres' }

/**
 * EPA e-Manifest JSON (its own schema): waste lines with quantity, unit code and waste codes; the tracking number and
 * the dates it shipped and was received; a manifest whose own handling instructions say SIMULATED (doc 14 D1) is read
 * as simulated. Mass units count in kg; a line given by volume is totalled in its unit and asks its waste's density
 * (one question per waste, kept for the company), never a guessed one: until it is given, no kg is counted for it.
 */
function readManifest(doc: any, file: string): Read {
  const out: Read = { lines: [], totals: {}, values: {}, questions: [], flags: [], notes: [] }
  const toKg: Record<string, number> = { K: 1, M: 1000, P: 0.45359237, T: 907.18474 }
  const volume = new Map<string, { refs: string[]; said: string[]; what: string }>()
  let kg = 0
  ;(doc.wastes ?? []).forEach((w: any, i: number) => {
    const q = Number(w?.quantity?.quantity)
    const unit = String(w?.quantity?.unitOfMeasurement?.code ?? '')
    if (!Number.isFinite(q)) return
    const n = Number(w.lineNumber ?? i + 1)
    const ref = `${file} wastes[${i}]`
    const code = w?.hazardousWaste?.federalWasteCodes?.[0]?.code
    const what = String(w?.dotInformation?.printedDotInformation ?? w?.wasteDescription ?? `waste line ${n}`)
    // The waste a density belongs to: its DOT number, else its first federal waste code, else the line.
    const waste = String(w?.dotInformation?.idNumber?.code ?? code ?? `line ${n}`)
    const litres = MANIFEST_LITRES[unit] ? Math.round(q * MANIFEST_LITRES[unit] * 1000) / 1000 : null
    out.lines.push({ ref, fields: { line: n, quantity: q, unit, ...(code ? { waste_code: code } : {}), description: what.slice(0, 200), ...(litres != null ? { litres, waste } : {}) } })
    if (code) out.values[`line${n}_code`] = code
    out.values[`line${n}_quantity`] = q
    out.values[`line${n}_unit`] = unit
    if (toKg[unit] !== undefined) kg += q * toKg[unit]
    else if (litres != null) {
      const v = volume.get(waste) ?? { refs: [], said: [], what }
      v.refs.push(ref)
      v.said.push(`${q.toLocaleString('en-US')} ${MANIFEST_VOLUME[unit].replace(/_/g, ' ')}`)
      volume.set(waste, v)
      out.totals[MANIFEST_VOLUME[unit]] = (out.totals[MANIFEST_VOLUME[unit]] ?? 0) + q
    } else out.flags.push({ code: 'unit_unknown', text: `${ref}: unit "${unit || 'none'}" is not one of the manifest's (EPA Table II), so nothing is counted for it` })
  })
  out.totals.kg = Math.round(kg * 1000) / 1000
  for (const [waste, v] of volume) {
    out.questions.push({
      code: `density:${waste}`,
      text: `${v.what} is given by volume (${v.said.join(', ')}): what is its density, in kg per litre? A safety data sheet states it. Until it is given, no kg is counted for it.`,
      covers: v.refs, proposed: '', reason: 'the manifest states a volume; its mass needs the density of that waste, which the manifest does not give',
    })
  }
  if (typeof doc.manifestTrackingNumber === 'string') out.values.tracking_number = doc.manifestTrackingNumber
  for (const [k, key] of [['shippedDate', 'shipped_date'], ['receivedDate', 'received_date']] as const) {
    if (/^\d{4}-\d{2}-\d{2}/.test(String(doc[k] ?? ''))) out.values[key] = String(doc[k]).slice(0, 10)
  }
  if (/^SIMULATED\b/.test(String(doc?.additionalInfo?.handlingInstructions ?? ''))) out.values.simulated = 'yes'
  return out
}

/**
 * A density the person gave for a waste given by volume (its `density:<waste>` answer, kept for the company): that
 * waste's litres x the density are counted in kg, and the reading says so. An answer that is not a density in kg per
 * litre (a number above 0 and at most 23, the densest material) counts nothing, and the reading says that plainly.
 */
function applyDensities(read: Read, given: Array<{ question: Question; answer: string }>): void {
  for (const { question, answer } of given) {
    if (!question.code.startsWith('density:')) continue
    const waste = question.code.slice('density:'.length)
    const said = String(answer ?? '').trim()
    const d = Number(said.replace(/\s*kg\s*(\/|per)\s*l(itre|iter)?$/i, ''))
    if (!said || !Number.isFinite(d) || d <= 0 || d > 23) {
      read.flags.push({ code: 'density_not_read', text: `the density given for ${waste} ("${said}") is not a number of kg per litre, so no kg is counted for it` })
      continue
    }
    const litres = read.lines.filter((l) => l.fields.waste === waste && typeof l.fields.litres === 'number').reduce((a, l) => a + Number(l.fields.litres), 0)
    read.totals.kg = Math.round((read.totals.kg + litres * d) * 1000) / 1000
    read.notes = [...(read.notes ?? []), `${Math.round(litres * 1000) / 1000} L of ${waste} counted as ${Math.round(litres * d * 1000) / 1000} kg at ${d} kg per litre, the density given`]
  }
}

/** The DOE ITAC workbook: one plant's row on ASSESS (its yearly streams) and its rows on RECC. */
function readItac(buf: Buffer, plantId: string | undefined, file: string): Read {
  const out: Read = { lines: [], totals: {}, values: {}, questions: [], flags: [] }
  if (!plantId) {
    out.questions.push({ code: 'plant', text: 'Which ITAC assessment is this plant (its ID, like WV0661)?', covers: [file], proposed: '', reason: 'the workbook holds every assessment' })
    return out
  }
  const wb = XLSX.read(buf, { type: 'buffer', sheets: ['ASSESS', 'RECC'], dense: true })
  const rows = (s: string) => XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[s], { header: 1, defval: null })
  const A = rows('ASSESS')
  const head = A[0] as string[]
  const ai = A.findIndex((r, i) => i > 0 && r[head.indexOf('ID')] === plantId)
  if (ai < 0) {
    out.flags.push({ code: 'check', text: `${plantId} is not in this workbook` })
    return out
  }
  const cell = (key: string) => `ASSESS!${XLSX.utils.encode_col(head.indexOf(key))}${ai + 1}`
  const get = (key: string) => (head.indexOf(key) >= 0 ? (A[ai][head.indexOf(key)] as number | null) : null)
  const names: Record<string, [string | null, string | null]> = {
    EC: ['kwh', 'kwh_cost'], ED: ['demand_kw_months', 'demand_cost'], EF: [null, 'fees'], E2: ['natural_gas_mmbtu', 'natural_gas_cost'],
  }
  for (const key of head) {
    const m = /^([A-Z]+\d*)_plant_cost$/.exec(key ?? '')
    if (!m) continue
    const cost = get(key), usage = get(`${m[1]}_plant_usage`)
    if (cost == null && usage == null) continue
    out.lines.push({ ref: cell(key), fields: { stream: m[1], cost: cost ?? 0, ...(usage != null ? { usage, usage_ref: cell(`${m[1]}_plant_usage`) } : {}) } })
    const [u, c] = names[m[1]] ?? [`${m[1]}_usage`, `${m[1]}_cost`]
    if (u && usage != null) out.values[u] = usage
    if (c && cost != null) out.values[c] = cost
  }
  const R = rows('RECC')
  const rid = (R[0] as string[]).indexOf('ID')
  out.values.recommendations = R.filter((r, i) => i > 0 && r[rid] === plantId).length
  return out
}

/**
 * R6.14 item 5: what a person said to a question about a value the file left blank, applied to the reading and said in
 * its notes. An asset's cost (`basis:<asset>`) is a number of dollars; a machine's rated power, load factor or share of
 * its place's hours is kept as written when it reads as one (the machines read "1/22", "0.66", "66%"). An answer that
 * does not read as the value counts nothing, and the reading says so plainly. A missing month's answer is noted: no
 * bill is made up for it. A purchases line's amount (`amount:<row, item, quantity>`) is a number of dollars, or 0 when
 * the person says it was free; its line then counts in the totals and its item's price.
 */
function applyGiven(read: Read, given: Array<{ question: Question; answer: string }>): void {
  const toNum = (v: string) => { const t = v.replace(/[$,\s]/g, ''); const f = /^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/.exec(t); const n = f ? Number(f[1]) / Number(f[2]) : t.endsWith('%') ? Number(t.slice(0, -1)) / 100 : Number(t); return t && Number.isFinite(n) ? n : null }
  for (const { question, answer } of given) {
    const said = String(answer ?? '').trim()
    const m = /^(basis|power_kw|load_factor|hours_share):(.+)$/.exec(question.code)
    if (m) {
      const key = m[1]
      const line = read.lines.find((l) => l.ref === question.covers[0])
      const name = String(line?.fields.description ?? m[2])
      const n = toNum(said)
      const fits = n !== null && (key === 'basis' ? n > 0 : key === 'power_kw' ? n > 0 : n > 0 && n <= 1)
      const what = key === 'basis' ? 'cost' : key === 'power_kw' ? 'rated power' : key === 'load_factor' ? 'load factor' : "share of its place's hours"
      if (!line || !fits) {
        read.flags.push({ code: 'answer_not_read', text: `the ${what} given for ${name} ("${said}") is not ${key === 'basis' || key === 'power_kw' ? 'a number above 0' : 'a share between 0 and 1 (1/22, 0.045, 4.5%)'}, so nothing is counted from it` })
        continue
      }
      if (key === 'basis') {
        line.fields.basis = Math.round(n! * 100) / 100
        read.totals.basis = Math.round(((read.totals.basis ?? 0) + Number(line.fields.basis)) * 100) / 100
      } else line.fields[key] = said
      read.notes = [...(read.notes ?? []), `${name}'s ${what}, ${key === 'basis' ? Number(line.fields.basis).toLocaleString('en-US', { minimumFractionDigits: 2 }) : said}, as the person gave it (the file left it blank)`]
      continue
    }
    if (question.code.startsWith('amount:')) {
      // A purchases line with a quantity and no amount: the amount the person gave (or 0 for "free") joins the line, the
      // file's total and its account's, so its item's price follows from it. Anything else counts nothing, and says so.
      const line = read.lines.find((l) => l.ref === question.covers[0])
      const row = /row (\d+)$/.exec(question.covers[0] ?? '')?.[1] ?? '?'
      const free = /^(it was )?(free|no charge|nothing|none)\.?$/i.test(said)
      const n = free ? 0 : toNum(said)
      if (!line || n === null || n < 0) {
        read.flags.push({ code: 'answer_not_read', text: `the amount given for row ${row} ("${said}") is not a number of dollars or "free", so the line stays in no total and no price` })
        continue
      }
      const amount = Math.round(n * 100) / 100
      line.fields.amount = amount
      line.fields.amount_given = 'yes'
      read.totals.amount = Math.round(((read.totals.amount ?? 0) + amount) * 100) / 100
      const acct = String(line.fields.account ?? '').trim()
      if (acct) read.totals[`account:${acct}`] = Math.round(((read.totals[`account:${acct}`] ?? 0) + amount) * 100) / 100
      const what = String(line.fields.item ?? line.fields.description ?? line.fields.vendor ?? '').trim()
      read.notes = [...(read.notes ?? []), `Row ${row}${what ? `, ${what},` : ''} ${free ? 'was free, as the person said' : `cost ${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}, as the person gave it`} (the file left its amount blank): the lines now come to ${read.totals.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`]
      continue
    }
    if (question.code.startsWith(PART_NAME)) {
      // A parts list's row that did not say what its part is: the name the person gave, or the row left out.
      const at = read.lines.findIndex((l) => l.ref === question.covers[0]), line = read.lines[at], row = /row (\d+)$/.exec(question.covers[0] ?? '')?.[1] ?? '?'
      if (!line) continue
      if (said.toLowerCase().replace(/\.$/, '') === NOT_A_PART) {
        read.lines.splice(at, 1)
        const n = Number(line.fields.purchase_units)
        if (!line.fields.quantity_unit) read.totals.units = Math.round((read.totals.units - n) * 1e6) / 1e6
        if (line.fields.unit_price !== undefined) read.totals.amount = Math.round((read.totals.amount - n * Number(line.fields.unit_price)) * 100) / 100
        read.notes = [...(read.notes ?? []), `Row ${row} is left out: not a part, as the person said`]
      } else {
        line.fields.name = said
        read.notes = [...(read.notes ?? []), `Row ${row} is ${said}, as the person said (the row does not say)`]
      }
      continue
    }
    if (question.code.startsWith('missing_months:')) {
      const when = /covers (.+?):/.exec(question.text)?.[1] ?? question.code.split(':').slice(2).join(':')
      read.notes = [...(read.notes ?? []), `No bill in the file for ${when}; asked, and the person said: "${said}". Nothing is counted for ${when} until a bill for it is added.`]
    }
  }
}

/**
 * A layout's key as it is kept, in 2,000 letters (intake_layout_answers.layout). A sheet of hundreds of columns runs past that,
 * and a key cut short was never found again, so the person's answer was asked for again on every save: its end is told by a hash.
 */
const keptKey = (headers: string[]): string => {
  const key = layoutKey(headers)
  return key.length <= 1900 ? key : `${key.slice(0, 1800)}|and more ${createHash('sha256').update(key).digest('hex')}`
}

/** The one question for a table whose layout the rules are not sure of: its kind and each column's role, proposed. */
function confirmColumns(t: Table, kind: Proposal<Kind>, roles: Record<string, Proposal<string>>, file: string): Question {
  const proposal = { kind: kind.value === 'unknown' ? null : kind.value, roles: Object.fromEntries(Object.entries(roles).map(([h, p]) => [h, p.value])) }
  return {
    code: 'confirm_columns',
    text: `This table's layout is new (${t.headers.length > 30 ? `${t.headers.length} columns` : `columns: ${t.headers.join(', ')}`}). Confirm what the file is and what each column holds; the answer is kept for this layout.`,
    covers: [file],
    proposed: JSON.stringify(proposal),
    reason: kind.value === 'unknown' ? kind.reason : `${kind.reason}, but not surely`,
    proposals: Object.fromEntries(t.headers.map((h) => [h, roles[h] ? { value: roles[h].value, reason: roles[h].reason } : { value: '', reason: 'no rule placed this column' }])),
  }
}

/** A PDF that is not a structured invoice: its text (or a scan's OCR), its kind by fixed rules, its reading. */
async function readDocumentPdf(buf: Buffer, file: string): Promise<{ kind: Proposal<Kind>; read: Read; text: PdfText }> {
  const layer = await readPdfText(buf)
  const scanned = layer.pages.filter((p) => p.scanned)
  let text: PdfText = layer
  // T7: an energy audit is read from its own text: its appendix of scanned sheets needs no OCR, and is said to be unread.
  if (scanned.length && !isAudit(layer)) {
    const ocr = ocrToPdfText(await ocrPdf(buf, { lastPage: Math.min(layer.pages.length, 30) }), layer.restricted)
    text = { ...layer, pages: layer.pages.map((p) => (p.scanned ? ocr.pages.find((o) => o.page === p.page) ?? p : p)) }
  }
  const kind = classifyDocument(text)
  const read = readDocument(kind.value, text, file)
  read.refs ??= {}
  read.notes ??= []
  if (kind.value === 'unknown') {
    read.questions.push({
      code: 'what_is_this',
      text: 'This PDF is not a kind the reader knows (EPD, safety data sheet, invoice). Keep it as a file only, or say what it is?',
      covers: [file], proposed: 'keep as a file only', reason: 'no rule recognised it; nothing was read from it',
    })
  }
  if (scanned.length && text !== layer) {
    // "Check this page" only where something was taken from it (C2.10): a page with no text layer that gave nothing
    // (AENOR's back cover, held-out batch 6) is noted, not flagged. If any value says no page, every page is flagged.
    const refs = [...Object.values(read.refs ?? {}), ...read.lines.map((l) => l.ref)]
    const used = new Set(refs.flatMap((r) => [...r.matchAll(/\bpage (\d+)/g)].map((m) => Number(m[1]))))
    const unplaced = refs.some((r) => !/\bpage \d+/.test(r))
    const all = scanned.map((p) => p.page)
    const pages = unplaced ? all : all.filter((p) => used.has(p))
    for (const p of all.filter((x) => !pages.includes(x))) read.notes.push(`page ${p} has no text layer; the local OCR read it, and nothing was taken from it`)
    if (pages.length) read.flags.unshift({
      code: 'ocr',
      text: `page${pages.length > 1 ? 's' : ''} ${pages.join(', ')} ${pages.length > 1 ? 'are scans' : 'is a scan'}: read by the local OCR, so every value from ${pages.length > 1 ? 'them' : 'it'} should be checked against the page`,
    })
    if (scanned.some((p) => p.invisibleText)) {
      const second = readDocument(kind.value, { ...layer, pages: layer.pages.map((p) => ({ ...p, scanned: false })) }, file)
      const cmp = compareLayers(read, second)
      read.flags.push(...cmp.flags)
      read.notes.push(...cmp.notes)
    }
  }
  if (layer.restricted) {
    read.flags.push({ code: 'extraction_restricted', text: "the publisher's permission flags turn off copying or extracting text; it was read for the company's own reporting (Shreya, 2026-11-16)" })
  }
  return { kind, read, text }
}

/** A question whose answer holds for one file only, not for every file of its layout. */
const ofFile = (code: string, sha256: string) => `${code}:${sha256.slice(0, 12)}`

/** One table read as its kind. A file whose own first words say it is simulated is kept as saying so, whatever it holds. */
export function readTable(t: Table, kind: Kind, roles: Record<string, Proposal<string>>, file: string, decided?: Map<number, boolean>, insideSaid?: string | null): Read {
  const read = readKind(t, kind, roles, file, decided, insideSaid)
  if (saysSimulated(t)) read.values.simulated = 'yes'
  return read
}

function readKind(t: Table, kind: Kind, roles: Record<string, Proposal<string>>, file: string, decided?: Map<number, boolean>, insideSaid?: string | null): Read {
  if (kind === 'distributor_order') return readOrder(t, roles, file)
  if (kind === 'bom') return Object.values(roles).some((r) => r.value === 'product') ? readOdooBoms(t, roles, file) : readPartsList(t, roles, file, false, decided, insideSaid)
  if (kind === 'routing') return readOperations(t, roles, file)
  if (kind === 'work_centers') return readWorkCentres(t, roles, file)
  if (kind === 'item_master') return readItems(t, roles, file)
  if (kind === 'production_orders') return readOrders(t, roles, file)
  if (kind === 'work_center_time') return readTimeLogs(t, roles, file)
  if (kind === 'utility_bill') return readBillLog(t, roles, file)
  if (kind === 'production_log') return readProduction(t, roles, file)
  if (kind === 'activity_log') return readActivityLog(t, roles, file)
  if (kind === 'spend_by_account') return isLedger(t, roles) ? readLedger(t, roles, file) : readSpend(t, roles, file)
  if (kind === 'payroll_summary') return readPayroll(t, roles, file)
  if (kind === 'asset_list') return readAssets(t, roles, file)
  if (kind === 'recommendations') return readRecommendations(t, roles, file)
  if (kind === 'purchases') return readPurchases(t, roles, file)
  return { lines: [], totals: {}, values: {}, questions: [], flags: [] }
}

/** Read one file for a company. */
export async function intake(buf: Buffer, file: string, ctx: IntakeContext): Promise<IntakeResult> {
  const sha256 = createHash('sha256').update(buf).digest('hex')
  const base = { file, sha256, bytes: buf.length, roles: {}, asked: [], remembered: [], message: null }
  const none: Read = { lines: [], totals: {}, values: {}, questions: [], flags: [] }
  if (ctx.kept.has(sha256)) {
    return { ...base, duplicate: true, kind: { value: 'unknown', reason: 'the same file was kept before', sure: true }, layout: '', read: none, message: 'Already kept: this exact file was read before, and nothing is counted twice.', status: 'stated' }
  }
  ctx.kept.add(sha256)

  let kind: Proposal<Kind> = { value: 'unknown', reason: 'no rule recognised this file', sure: false }
  let roles: Record<string, Proposal<string>> = {}
  let layout = ''
  let read = none
  /** A remembered confirm_columns answer that does not fit this file: asked again, not answered from memory. */
  let staleConfirm = false
  let message: string | null = null
  /** A new layout's reading, held until the person confirms it (C2.11). */
  let held = false
  let heldUntilAnswered = false
  /** The code of a question whose answer could not be used. */
  let askAgain = ''
  let signature: string[] | undefined
  let layoutId: string | undefined
  const head = buf.subarray(0, 8).toString('latin1')
  const trimmed = buf.subarray(0, 512).toString('utf8').replace(/^﻿/, '').trimStart()

  if (head.startsWith('%PDF')) {
    const seen = await recognise(new Uint8Array(buf))
    if (seen.kind === 'factur_x') {
      kind = { value: 'invoice', reason: 'Factur-X: an invoice PDF with its XML embedded', sure: true }
      layout = 'standard:factur_x'
      read = readStandard('factur_x', buf, file)
    } else {
      const doc = await readDocumentPdf(buf, file)
      kind = doc.kind
      // Answers are kept per layout (C2.12): a layout not yet confirmed is this file's own until it is.
      layout = `document:${kind.value}:new:${sha256.slice(0, 12)}`
      read = doc.read
      const q = read.questions.find((x) => x.code === 'what_is_this')
      const pick = q ? await modelPick(ctx, buf, file) : null
      if (q && pick) offerKind(q, pick)
      if (ctx.proposeValue && read.open?.length) await proposeValues(doc.text, read, ctx.proposeValue)
      // Confirm first (C2.11): a document of a layout new to the company is held and shown once. A document of a
      // layout the company has confirmed (C2.12) is stated when every field it read was accepted as read there.
      const sig = documentSignature(doc.text)
      signature = sig
      const known = (LAYOUT_MEMORY ? keptLayouts(ctx, kind.value) : [])
        .map((l) => ({ l, overlap: layoutOverlap(sig, l.signature) }))
        .filter((x) => x.overlap >= LAYOUT_THRESHOLD)
        .sort((a, b) => b.overlap - a.overlap)[0]
      const untrusted = known ? [...new Set(Object.keys(read.values).map(fieldOf))].filter((f) => known.l.fields[f] !== true) : []
      if (known) {
        layoutId = known.l.id
        layout = `document:${kind.value}:${known.l.id}`
      }
      if (!known || untrusted.length) {
        const confirm = confirmReadingQuestion(read, kind.value, file)
        if (confirm) {
          if (known) confirm.reason = `the layout confirmed before (${known.l.id}), but ${untrusted.join(', ')} ${untrusted.length > 1 ? 'were' : 'was'} corrected or not read there, so this file is held as well`
          read.questions.unshift(confirm)
          held = true
        }
      } else {
        read.notes!.push(`read as the layout this company confirmed before (${known.l.id}, ${Math.round(known.overlap * 100)}% of its labels in place); every field read was accepted as read there`)
      }
    }
  } else if (isStep(buf)) {
    // T8: a part drawn in 3D, known by a STEP file's own first line. Loaded late: only a STEP file needs the reader.
    const { readPart } = await import('./part-3d')
    layout = `step:${sha256.slice(0, 12)}`
    const part = readPart(buf, ctx.memory.get(ctx.company, layout, 'length_unit'))
    ;({ kind, read, message } = part)
  } else if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    // JSON, or an OData answer whose only fault is fields written with no value (parseOData); else not JSON after all.
    const parsed = parseOData(buf.toString('utf8'))
    const doc: any = parsed?.doc ?? null
    const sap = doc ? sapDocument(doc) : null
    const pact = doc ? pactFootprints(doc) : null
    if (pact) {
      // A supplier's footprint in PACT's exchange format (WBCSD): stated when it validates against PACT's schema.
      const { sure, ...r } = readPact(pact, file)
      kind = { value: 'supplier_pcf', reason: `PACT ${pact[0].specVersion} ProductFootprint${pact.length > 1 ? 's' : ''}: the exchange format names itself (specVersion, pcf)`, sure }
      layout = `pact:${pact[0].specVersion}`
      read = r
      // Held while a question about it is open (an unknown unit, a schema failure, a footprint its supplier replaced).
      heldUntilAnswered = !sure
    } else if (doc && Array.isArray(doc.wastes) && (doc.generator || doc.designatedFacility || doc.manifestTrackingNumber || doc.transporters)) {
      kind = { value: 'waste_manifest', reason: "EPA e-Manifest JSON: 'wastes' with generator, transporters and designated facility", sure: true }
      layout = 'epa-emanifest-json'
      read = readManifest(doc, file)
    } else if (sap) {
      // SAP S/4HANA's own OData: the service names its records' type, so the entity (and what it becomes) is stated.
      kind = { value: SAP_ENTITIES[sap.entity].kind, reason: `SAP ${sap.service} ${sap.entity}: the service names its records' type`, sure: true }
      layout = `sap-odata:${sap.service}.${sap.entity}`
      read = readSapDocument(sap, file) as Read
      if (parsed && Object.keys(parsed.empties).length) read.notes = [...(read.notes ?? []), `SAP wrote fields with no value at all (not JSON); read as no value: ${emptiesSaid(parsed.empties)}`]
    }
  } else if (trimmed.startsWith('<')) {
    const seen = await recognise(new Uint8Array(buf))
    const k = BOOKS_KIND[seen.kind]
    if (k) {
      kind = { value: k, reason: `${seen.kind.replace(/_/g, ' ')}: recognised by its own namespace`, sure: true }
      layout = `standard:${seen.kind}`
      read = readStandard(seen.kind, buf, file)
    }
  } else if (/^https?:\/\//.test(trimmed) && specRecords(buf.toString('utf8'))) {
    kind = { value: 'spec_sheet', reason: 'supplier spec records: a product page per line (URL, then its SKU, title and spec table)', sure: true }
    layout = 'spec-records'
    read = readSpecRecords(specRecords(buf.toString('utf8'))!, file)
  } else if (buf[0] === 0x50 && buf[1] === 0x4b && (() => { try { const w = XLSX.read(buf, { type: 'buffer', bookSheets: true }); return w.SheetNames.includes('ASSESS') && w.SheetNames.includes('RECC') } catch { return false } })()) {
    kind = { value: 'energy_assessment', reason: 'DOE ITAC database workbook (ASSESS and RECC sheets)', sure: true }
    layout = 'doe-itac-workbook'
    read = readItac(buf, ctx.plantId, file)
  } else {
    const t = toTable(buf, file)
    const profiles = profile(t)
    // A layout the rules are not sure of is never guessed: the person confirms its kind and columns once, and the
    // answer, remembered for the company and the layout, reads every later file of that layout (C2.6).
    const tableLayout = `table:${keptKey(t.headers)}`
    const confirmedJson = ctx.memory.get(ctx.company, tableLayout, 'confirm_columns')
    // What the person said of this file's rows that do not look like the others.
    const rowsSaid = rowsDecided(ctx.memory.get(ctx.company, tableLayout, ofFile(ODD_ROWS, sha256)))
    // What the amounts inside an assembly are for: the same on every file of the layout, as one system writes them one way.
    const insideSaid = ctx.memory.get(ctx.company, tableLayout, INSIDE)
    const c = confirmedJson ? (JSON.parse(confirmedJson) as { kind: Kind; roles: Record<string, string> }) : null
    // A confirmed answer whose columns are not all in this table is never applied (it threw on TK1, batch 4): asked again.
    const absent = c ? Object.keys(c.roles).filter((h) => !t.headers.includes(h)) : []
    if (c && !absent.length) {
      kind = { value: c.kind, reason: 'the kind and columns a person confirmed for this layout', sure: true }
      roles = Object.fromEntries(Object.entries(c.roles).map(([h, v]) => [h, { value: v, reason: 'confirmed for this layout', sure: true }]))
      layout = tableLayout
      read = readTable(t, kind.value, roles, file, rowsSaid, insideSaid)
    } else {
      kind = proposeKind(t, profiles)
      roles = proposeRoles(t, profiles, kind.value === 'unknown' ? 'bom' : kind.value)
      if (kind.sure && (isOdooFormat(t) || isOdooJournal(t))) {
        // Odoo's own export: its field names are fixed by Odoo, so it is a trusted format, stated as read.
        layout = `${kind.value}:${keptKey(t.headers)}`
        read = readTable(t, kind.value, roles, file)
      } else if (kind.sure) {
        // Confirm first (C2.11): the rules are sure, but the company has not confirmed this layout. The table is read,
        // held, and its kind and columns are asked once (the ERGOS sheet, held-out batch 7, was stated unasked).
        layout = tableLayout
        const q = confirmColumns(t, kind, roles, file)
        q.reason = `${kind.reason}; a layout this company has not confirmed is held until it is`
        read = readTable(t, kind.value, roles, file)
        read.questions.unshift(q)
        held = true
      } else {
        layout = tableLayout
        const q = confirmColumns(t, kind, roles, file)
        if (absent.length) {
          q.reason = `the columns confirmed before (${absent.join(', ')}) are not all in this file`
          staleConfirm = true
        }
        const pick = await modelPick(ctx, buf, file)
        if (pick) offerKind(q, pick)
        read = { lines: [], totals: {}, values: {}, questions: [q], flags: [] }
        held = true
      }
    }
    // A sheet with several lists, and the person's answer for this file: one of them is read as if it stood alone.
    const several = read.questions.find((q) => q.code === LISTS), said = several && told(ctx.memory.get(ctx.company, layout, ofFile(LISTS, sha256)))
    if (several && said) {
      const one = oneList(t, said)
      if (one) {
        const all = read.lines.length
        read = readTable(one, kind.value, roles, file, rowsSaid, insideSaid)
        read.notes = [...(read.notes ?? []), `only ${said.includes(' + ') ? `the lists "${said.split(' + ').map((x) => x.trim()).join('", "')}" are` : `the list "${t.lists!.find((x) => x.title.toLowerCase() === said.trim().toLowerCase())?.title ?? said}" is`} read, as the person said: ${all - read.lines.length} lines of the other${t.lists!.length > 2 ? 's' : ''} are left out`]
        read.questions.push(several)
      } else if (said.toLowerCase() !== ALL_LISTS) {
        read.flags.push({ code: 'answer_not_read', text: `"${said}" is not the title of a list on this sheet, so it is asked again` })
        askAgain = LISTS
      }
    }
  }

  const asked: Question[] = []
  const remembered: Array<{ question: Question; answer: string }> = []
  for (const q of read.questions) {
    // A row's part is that file's own: the next file of the layout has another part on that row, and is asked again.
    const own = q.code.startsWith(PART_NAME) || q.code === LISTS || q.code === ODD_ROWS
    // Every row it covers is settled, or it is asked again whole, with what was said so far as its proposals.
    const open = q.code === ODD_ROWS && q.covers.some((ref) => !rowsDecided(told(ctx.memory.get(ctx.company, layout, ofFile(ODD_ROWS, sha256)))).has(Number(/row (\d+)$/.exec(ref)?.[1])))
    const again = q.code === askAgain || open || (q.code === INSIDE && read.flags.some((f) => f.code === NOT_SAID))
    if (own) q.code = ofFile(q.code, sha256)
    const kept = staleConfirm && q.code === 'confirm_columns' ? undefined : ctx.memory.get(ctx.company, layout, q.code)
    const answer = again || (own && !told(kept)) ? undefined : kept
    if (answer !== undefined) remembered.push({ question: q, answer })
    else asked.push(q)
  }
  // A waste manifest given by volume is counted in kg once its waste's density is given (and only then).
  if (kind.value === 'waste_manifest') applyDensities(read, remembered)
  // R6.14 item 5: values a file left blank, given by the person (an asset's cost, a machine's share of hours).
  applyGiven(read, remembered)
  return { ...base, duplicate: false, kind, roles, layout, read, asked, remembered, message, status: held || (heldUntilAnswered && asked.length) ? 'held' : 'stated', ...(signature ? { signature } : {}), ...(layoutId ? { layoutId } : {}) }
}

/** Keep a person's answers for this company and layout: the next file of the layout asks nothing. */
export function answer(ctx: IntakeContext, result: IntakeResult, answers: Record<string, string>): void {
  for (const q of result.asked) if (answers[q.code] !== undefined) ctx.memory.set(ctx.company, result.layout, q.code, answers[q.code])
}
