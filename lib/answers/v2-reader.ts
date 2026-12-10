/**
 * Baseline (a): V2's two intakes as they stand on 21a6292, called the way their
 * routes call them, put in the answer-set shape. Nothing here improves V2; it
 * only measures it.
 *
 * - Product import (app/api/ingest/preview/route.ts): a person picks the kind
 *   (the screen starts on Routing); spreadsheets are read by fixed rules, and
 *   when too few headers are known the AI reader is tried. The AI reader is off
 *   (no model credit, seen 2026-11-10), so that branch ends as the route ends it:
 *   the partial reading and a note asking a person to name the columns.
 * - Books documents (lib/books/drafts.ts keepAndHold): the kind is recognised
 *   from the bytes and a draft is read when a reader knows the kind.
 *
 * Modes: 'default' = what a newcomer gets without choosing (Routing on the
 * import screen); 'kind-picked' = a person picked the right kind and named no
 * columns. Books has no choice, so both modes read the same there.
 */
import { MAX_UPLOAD_BYTES, sniffUpload, extractDocText } from '@/lib/ingest/extract-text'
import { readSheet, limitedRange, SHEET_LIMITS } from '@/lib/ingest/sheet-reader'
import { isBomHeader, structureBom } from '@/lib/ingest/bom'
import { isRoutingHeader, structureRouting } from '@/lib/ingest/routing'
import { structureItac } from '@/lib/ingest/itac'
import type { ProcessModel } from '@/lib/ingest/schema'
import { recognise } from '@/lib/books/recognise'
import { draftFrom } from '@/lib/books/read-invoice'
import { FILE_MAX_BYTES, sizeWords } from '@/lib/uploads/limits'
import type { Expected, Reading } from './types'

export type V2Mode = 'default' | 'kind-picked'

const CONNECTOR_KIND: Record<string, string> = {
  bom: 'bom',
  routing: 'routing',
  itac: 'energy_assessment',
  equipment: 'equipment_list',
  sds: 'sds',
  epd: 'epd',
}

const BOOKS_KIND: Record<string, string | null> = {
  green_button: 'utility_bill',
  ofx: 'bank_statement',
  peppol_invoice: 'invoice',
  peppol_credit_note: 'credit_note',
  ubl_invoice: 'invoice',
  ubl_credit_note: 'credit_note',
  factur_x: 'invoice',
}

/** V2's reader fields (lib/ingest/column-roles.ts) in the answer sets' words, so V2 is credited where it recognised a column. */
const V2_ROLE: Record<string, string> = {
  part: 'part_number', description: 'description', material: 'material', quantity: 'quantity', multiplier: 'group_multiplier',
  unit: 'unit', weight: 'weight', unitCost: 'unit_price', extCost: 'extended_price', level: 'level', opHint: 'operation',
  seq: 'sequence', workCenter: 'work_centre', line: 'group',
}

const COUNT_UNITS = new Set(['', 'ea', 'each', 'pc', 'pcs', 'piece', 'pieces', 'unit', 'units', 'x'])

function empty(reader: string, outcome: Reading['outcome'], message: string | null, kind: string | null): Reading {
  return { reader, outcome, message, kind, linesRead: 0, operations: 0, unsourced: 0, totals: {}, values: {}, questions: {}, asked: 0, roles: {}, flags: [] }
}

/** "BOM parts_list.csv, row 5" names a source row; "BOM parts_list.csv" names the whole file. */
const ROW_LOCATOR = /, row \d+$/

/** A product-import reading in the answer-set shape. */
function fromProcessModel(reader: string, kind: string, pm: ProcessModel): Reading {
  // A row is read when its quantity (a flow, a held line with a count) or its amount or time (a cost) was read.
  const items = [...pm.flows, ...(pm.held ?? []).filter((h) => h.quantity != null), ...pm.costs]
  const locators = new Set<string>()
  let unsourced = 0
  for (const it of items) {
    const at = it.provenance?.locator
    if (!at) unsourced++
    else if (ROW_LOCATOR.test(at)) locators.add(at)
  }
  const ops = pm.nodes.filter((n) => n.tier === 'operation')
  const rowOps = ops.filter((n) => ROW_LOCATOR.test(n.provenance?.locator ?? ''))
  const totals: Record<string, number> = {}
  const material = pm.costs.filter((c) => c.category === 'material')
  if (material.length) totals.amount = Math.round(material.reduce((a, c) => a + c.amount, 0) * 100) / 100
  const counts = (pm.held ?? []).filter((h) => h.quantity != null && COUNT_UNITS.has(String(h.unit ?? '').toLowerCase()))
  if (counts.length) totals.units = counts.reduce((a, h) => a + Number(h.quantity), 0)
  if (ops.length) {
    const minutes = ops.reduce((a, n) => a + (n.unit === 'min' && n.quantity != null ? Number(n.quantity) : 0), 0)
    if (minutes) totals.minutes = minutes
  }
  const held = pm.held?.length ?? 0
  return {
    reader,
    outcome: locators.size || unsourced || held || rowOps.length ? 'read' : 'nothing',
    message: pm.notes.slice(-1)[0] ?? null,
    kind,
    linesRead: locators.size,
    operations: rowOps.length,
    unsourced,
    totals,
    values: {},
    // V2's product import asks no per-line questions; a person names columns or edits lines at review.
    questions: {},
    asked: 0,
    // On a routing, V2's "description" is the step's name: an operation.
    roles: Object.fromEntries(
      (pm.columns ?? [])
        .filter((col) => V2_ROLE[col.role])
        .map((col) => [col.header.trim(), kind === 'routing' && col.role === 'description' ? 'operation' : V2_ROLE[col.role]]),
    ),
    flags: [],
  }
}

async function productImport(reader: string, connector: string, buf: Buffer, name: string, plantId?: string): Promise<Reading> {
  const kind = CONNECTOR_KIND[connector] ?? connector
  if (buf.length > MAX_UPLOAD_BYTES) return empty(reader, 'refused', 'Larger than the 12 MB upload limit.', kind)
  const sniffed = sniffUpload(buf, name)
  if (!sniffed.ok) return empty(reader, 'refused', sniffed.error, kind)
  const isSpreadsheet = sniffed.kind === 'xlsx' || sniffed.kind === 'xls' || /\.(csv|tsv)$/i.test(name)

  if ((connector === 'bom' || connector === 'routing') && isSpreadsheet) {
    let read
    try {
      read = readSheet(buf, name, connector === 'bom' ? isBomHeader : isRoutingHeader, undefined, { firstRowIfUnknown: true })
    } catch (e: any) {
      return empty(reader, 'error', `Could not open as a spreadsheet: ${e?.message ?? e}`, kind)
    }
    if (!read) return empty(reader, 'nothing', 'No table found.', kind)
    const pm =
      connector === 'bom'
        ? structureBom(read.rows, name, undefined, { massHints: read.massHints, decimalComma: read.decimalComma, roles: {}, rolesFrom: 'review' })
        : structureRouting(read.rows, name, undefined, { lotSize: null, timeHints: read.timeHints, decimalComma: read.decimalComma, roles: {}, rolesFrom: 'review' })
    pm.notes.unshift(...read.notes)
    const found =
      read.recognised >= 2 &&
      (connector === 'routing' ? pm.nodes.some((n) => n.tier === 'operation') : pm.flows.length > 0 || pm.notes.some((n) => /has no mass/.test(n)))
    if (!found) pm.notes.push('The AI reader is not available; give each column its role, then read again.')
    return fromProcessModel(reader, kind, pm)
  }

  if (connector === 'itac') {
    const XLSX = await import('xlsx')
    const wb = XLSX.read(buf, { type: 'buffer', sheetRows: SHEET_LIMITS.maxRows + 30 })
    const assess = wb.Sheets['ASSESS']
    if (!assess) return empty(reader, 'error', 'No ASSESS sheet.', kind)
    const { range } = limitedRange(assess)
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(assess, range ? { range } : {})
    try {
      return fromProcessModel(reader, kind, structureItac(rows, plantId ?? '', name))
    } catch (e: any) {
      return empty(reader, 'error', `Assessment not found: ${e?.message ?? e}`, kind)
    }
  }

  if (connector === 'equipment') return empty(reader, 'refused', 'An equipment list needs an existing case to add to.', kind)

  // Every other kind (and Routing on a PDF or text) goes to the AI reader, which is off.
  try {
    const { text } = await extractDocText(buf, name)
    if (!text || text.trim().length < 40) return empty(reader, 'error', 'Could not extract readable text (a scanned PDF may need OCR).', kind)
  } catch (e: any) {
    return empty(reader, 'error', `Could not read text: ${e?.message ?? e}`, kind)
  }
  return empty(reader, 'nothing', 'Needs the AI reader, which is not available.', kind)
}

async function booksDocument(reader: string, buf: Buffer): Promise<Reading> {
  if (buf.length > FILE_MAX_BYTES) return empty(reader, 'refused', `Larger than ${sizeWords(FILE_MAX_BYTES)}.`, null)
  const seen = await recognise(new Uint8Array(buf))
  const kind = BOOKS_KIND[seen.kind] ?? null
  let read
  try {
    read = draftFrom(seen.kind, buf)
  } catch (e: any) {
    // keepAndHold keeps the file and holds no draft when a reader throws.
    return empty(reader, 'nothing', `Kept, no draft (${e?.message ?? e}).`, kind)
  }
  if (!read) return empty(reader, 'nothing', `Kept as ${seen.kind}; no reader for it.`, kind)
  const docLines = read.lines.filter((l) => l.quantity != null || read.reader === 'green-button')
  const flags: string[] = []
  if (read.checks.some((c) => /not the document's total/.test(c))) flags.push('totals_do_not_tie')
  const totals: Record<string, number> = {}
  if (read.payable != null) totals[read.becomes === 'utility_bill' ? 'amount' : 'payable'] = Number(read.payable)
  const kwh = read.lines.find((l) => l.quantity != null && /kwh/i.test(String(l.unit ?? '')))
  if (kwh) totals.kwh = Number(kwh.quantity)
  const values: Record<string, string | number> = { currency: read.currency, number: read.number, issue_date: read.issue_date }
  return {
    reader,
    outcome: 'read',
    message: read.checks.join(' ') || null,
    kind,
    linesRead: docLines.filter((l) => l.amount != null).length,
    operations: 0,
    unsourced: read.lines.filter((l) => !l.source_text).length,
    totals,
    values,
    questions: {},
    asked: 0,
    roles: {},
    flags,
  }
}

/** Read one answer-set file the way V2 would, in the given mode. */
export async function readWithV2(expected: Expected, buf: Buffer, name: string, mode: V2Mode): Promise<Reading> {
  const reader = `v2-${mode}`
  if (expected.intake === 'books') return booksDocument(reader, buf)
  const connector = mode === 'default' ? 'routing' : expected.v2Connector
  if (!connector) return empty(reader, 'nothing', 'V2 has no import for this kind of file.', null)
  return productImport(reader, connector, buf, name, expected.plantId)
}
