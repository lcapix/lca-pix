// What a file is, from its bytes (V2 Phase 11.1). Green Button, UBL, Peppol
// and Factur-X are named later, from the same bytes. Order here: PDF, then
// OFX (including an OFX file that starts with an XML declaration), then XML,
// then CSV, then plain text.

export type RecognisedKind = 'pdf' | 'ofx' | 'xml' | 'csv' | 'text' | 'other'

export interface Recognised {
  kind: RecognisedKind
  mediaType: string
}

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d] // %PDF-

function headText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, Math.min(bytes.length, 4096)))
}

function binary(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, 4096)
  for (let i = 0; i < n; i++) if (bytes[i] === 0) return true
  return false
}

/** The kind and media type of these bytes. */
export function recognise(bytes: Uint8Array): Recognised {
  if (bytes.length >= PDF.length && PDF.every((b, i) => bytes[i] === b)) return { kind: 'pdf', mediaType: 'application/pdf' }
  const head = headText(bytes)
  const trimmed = head.replace(/^\uFEFF/, '').trimStart()
  if (/^OFXHEADER:/im.test(head) || /<OFX[\s>]/i.test(head)) return { kind: 'ofx', mediaType: 'application/x-ofx' }
  if (trimmed.startsWith('<?xml') || trimmed.startsWith('<')) return { kind: 'xml', mediaType: 'application/xml' }
  if (!binary(bytes) && /[\r\n]/.test(head) && /[,;\t]/.test(head)) return { kind: 'csv', mediaType: 'text/csv' }
  if (!binary(bytes)) return { kind: 'text', mediaType: 'text/plain' }
  return { kind: 'other', mediaType: 'application/octet-stream' }
}
