/**
 * What the local model is asked, and shown, when it makes a typed choice in the bake-off (C2.4) and the held-out run
 * (gate 6): the option lists with a line of description each, and the excerpt of a file (never its name).
 */
import * as XLSX from 'xlsx'
import { readRows } from '@/lib/intake/table'
import { allRows, ocrToPdfText, readPdfText } from '@/lib/intake/pdf'
import { choose, ocrPdf, UNSURE } from '@/lib/services/client'
import { NONE } from '@/lib/intake/propose'
import type { ProposalCall } from '@/lib/answers/proposals'

export const KINDS: Record<string, string> = {
  bom: 'a bill of materials or parts list for a product', distributor_order: "a distributor's order or cart: parts bought for one order",
  routing: 'a routing: operations in sequence with times or work centres', work_centers: 'work centres (machines, lines) with a cost per hour',
  item_master: 'an item master: products with cost, unit or weight', production_orders: 'manufacturing or production orders',
  energy_assessment: 'an energy assessment of a plant (usage and cost by stream, recommendations)', utility_bill: 'a utility bill or meter readings',
  invoice: 'an invoice', credit_note: 'a credit note', bank_statement: 'a bank statement', waste_manifest: 'a hazardous waste manifest',
  epd: 'an Environmental Product Declaration (LCA results per declared unit)', sds: 'a (material) safety data sheet',
  spec_sheet: 'product spec records (weight and material of products)',
}
export const ROLES: Record<string, string> = {
  part_number: "the company's own part number or internal reference", supplier_part_number: "the distributor's or supplier's part number",
  manufacturer_part_number: "the manufacturer's part number", name: 'the short name of the item', description: 'a longer description of the item',
  product: 'the product being made (parent of a bill of materials or order)', quantity: 'how many are needed or ordered',
  product_quantity: 'how many of the product the bill of materials makes', unit: 'the unit of measure', unit_price: 'the price of one purchase unit',
  unit_cost: 'the cost of one unit as the company books it', extended_price: 'quantity times unit price, for the line',
  group: 'the assembly or group the line belongs to', group_multiplier: 'how many of that assembly the product needs', url: 'a web link',
  operation: "a manufacturing operation's name", depends_on: 'the operation this one waits for', minutes: "the operation's time in minutes",
  sequence: 'the order of the operation', work_centre: 'the work centre or machine', rate_per_hour: 'the cost per hour of a work centre',
  reference: 'an order reference', state: 'the status of an order', weight_kg: 'the weight in kilograms',
}
export const CLASSES: Record<string, string> = {
  aluminium: 'aluminium', steel: 'steel (high-carbon, zinc-plated and plain steel)', stainless_steel: 'stainless steel', abs: 'ABS plastic',
  polymer_average: 'another plastic, nylon, silicone or rubber (the average polymer)', none_stated: 'the page states no material',
}
export const optionsOf = (m: Record<string, string>) => Object.entries(m).map(([k, d]) => `${k}: ${d}`)
export const keyOf = (option: string) => (option === UNSURE ? UNSURE : option.split(':')[0])

/** The excerpt the model sees of a file: its first lines, headers and first rows, or its sheets; never its name. */
export async function excerpt(buf: Buffer, name: string): Promise<string> {
  const head = buf.subarray(0, 8).toString('latin1')
  if (head.startsWith('%PDF')) {
    const layer = await readPdfText(buf, 3)
    let doc = layer
    if (layer.pages.some((p) => p.scanned)) {
      const o = ocrToPdfText(await ocrPdf(buf, { lastPage: Math.min(2, layer.pages.length) }), layer.restricted)
      doc = { ...layer, pages: layer.pages.map((p) => (p.scanned ? o.pages.find((x) => x.page === p.page) ?? p : p)) }
    }
    return allRows(doc).slice(0, 45).map((r) => r.text).join('\n').slice(0, 1800)
  }
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    const wb = XLSX.read(buf, { type: 'buffer', sheetRows: 4 })
    const first = wb.Sheets[wb.SheetNames.includes('ASSESS') ? 'ASSESS' : wb.SheetNames[0]]
    const rows = XLSX.utils.sheet_to_json<unknown[]>(first, { header: 1, defval: '' }).slice(0, 3).map((r) => (r as unknown[]).slice(0, 40).join(' | '))
    return `A workbook with sheets: ${wb.SheetNames.join(', ')}.\nFirst rows:\n${rows.join('\n')}`.slice(0, 1800)
  }
  const text = buf.toString('utf8').replace(/^﻿/, '')
  if (/^\s*[{[]/.test(text)) {
    try {
      const d = JSON.parse(text)
      return `JSON with keys: ${Object.keys(d).join(', ')}\n${text.slice(0, 1200)}`
    } catch { /* not JSON */ }
  }
  if (/^\s*</.test(text)) return text.slice(0, 1800)
  const rows = readRows(buf, name).rows.slice(0, 6).map((r) => r.join(' | '))
  return rows.join('\n').slice(0, 1800)
}

/** For files that may be no business record at all (the held-out run): the kinds plus "none". */
export const KINDS_OR_NONE: Record<string, string> = { ...KINDS, none: 'none of these: instructions, a manual or course notes, an empty or missing page' }

/** The model through the services as the intake's `proposeValue` hook, each call recorded by the open value's key (C2.8, C2.9). */
export function recordingChooser(calls: Map<string, ProposalCall>) {
  return async (o: { key: string }, question: string, evidence: string, options: string[]) => {
    const t = Date.now()
    const c = await choose(question, evidence, options)
    const pick = c.choice === UNSURE || c.choice === NONE ? null : c.choice
    calls.set(o.key, { options: options.length - 1, pick, ms: Date.now() - t })
    return pick
  }
}
