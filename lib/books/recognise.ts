// What a file is, from its bytes (V2 Phase 11.2). No model. Order: a PDF
// (Factur-X or ZUGFeRD when it carries the embedded invoice, otherwise a
// text layer or a scan), then Green Button, OFX, Peppol or UBL, then any
// other XML, then a CSV (the column map is still required), then plain text.

import { extractText } from 'unpdf'

export type RecognisedKind =
  | 'green_button'
  | 'ofx'
  | 'peppol_invoice'
  | 'peppol_credit_note'
  | 'ubl_invoice'
  | 'ubl_credit_note'
  | 'factur_x'
  | 'pdf_text'
  | 'scan'
  | 'csv'
  | 'xml'
  | 'text'
  | 'other'

export interface Recognised {
  kind: RecognisedKind
  mediaType: string
  /** A bank or payroll CSV is not readable until the plant names its columns. */
  needsColumnMap?: boolean
}

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d] // %PDF-
const PEPPOL = 'urn:fdc:peppol.eu:2017:poacc:billing:3.0'
const UBL_INVOICE = 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2'
const UBL_CREDIT = 'urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2'

function headText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, Math.min(bytes.length, 262144)))
}

function binary(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, 4096)
  for (let i = 0; i < n; i++) if (bytes[i] === 0) return true
  return false
}

function embeddedInvoice(bytes: Uint8Array): boolean {
  const latin = Buffer.from(bytes).toString('latin1').toLowerCase()
  return latin.includes('factur-x.xml') || latin.includes('zugferd-invoice.xml')
}

async function pdfKind(bytes: Uint8Array): Promise<RecognisedKind> {
  if (embeddedInvoice(bytes)) return 'factur_x'
  try {
    const read = await extractText(new Uint8Array(bytes), { mergePages: true })
    return read.text.trim() ? 'pdf_text' : 'scan'
  } catch {
    return 'scan'
  }
}

function ubl(text: string): Recognised | null {
  const credit = text.includes(UBL_CREDIT)
  const invoice = text.includes(UBL_INVOICE)
  if (!credit && !invoice) return null
  const peppol = text.includes(PEPPOL)
  const note = credit && text.includes('<CreditNote')
  const kind: RecognisedKind = note
    ? peppol ? 'peppol_credit_note' : 'ubl_credit_note'
    : peppol ? 'peppol_invoice' : 'ubl_invoice'
  return { kind, mediaType: 'application/xml' }
}

/** The kind and media type of these bytes. */
export async function recognise(bytes: Uint8Array): Promise<Recognised> {
  if (bytes.length >= PDF.length && PDF.every((b, i) => bytes[i] === b)) {
    return { kind: await pdfKind(bytes), mediaType: 'application/pdf' }
  }
  const head = headText(bytes)
  const trimmed = head.replace(/^\uFEFF/, '').trimStart()
  if (head.includes('http://naesb.org/espi')) return { kind: 'green_button', mediaType: 'application/xml' }
  if (/^OFXHEADER:/im.test(head) || /<OFX[\s>]/i.test(head)) return { kind: 'ofx', mediaType: 'application/x-ofx' }
  const named = ubl(head)
  if (named) return named
  if (trimmed.startsWith('<?xml') || trimmed.startsWith('<')) return { kind: 'xml', mediaType: 'application/xml' }
  if (!binary(bytes) && /[\r\n]/.test(head) && /[,;\t]/.test(head)) return { kind: 'csv', mediaType: 'text/csv', needsColumnMap: true }
  if (!binary(bytes)) return { kind: 'text', mediaType: 'text/plain' }
  return { kind: 'other', mediaType: 'application/octet-stream' }
}
