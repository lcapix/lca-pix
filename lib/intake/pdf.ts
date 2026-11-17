/**
 * PDFs for the intake (stage C2): the text layer with each fragment's
 * position, whether a page is a scan, and whether the publisher restricts text
 * extraction. OCR boxes from the local services come back in the same shape, so
 * every document reader works on either.
 *
 * A page is a scan when it carries an image and its text is invisible (render
 * mode 3: an OCR layer laid over the picture by a copier or OCR program), or an
 * image and no text at all. Values read from a scan always carry the `ocr` flag.
 */
import type { OcrResult } from '@/lib/services/client'

/** One piece of text: left edge, baseline from the top of the page, width and height, in PDF points. */
export interface Frag {
  x: number
  y: number
  w: number
  h: number
  s: string
}
export interface PdfPage {
  page: number
  width: number
  height: number
  frags: Frag[]
  images: number
  /** Text drawn invisible (render mode 3) over an image: an OCR layer someone else made. */
  invisibleText: boolean
  scanned: boolean
  /** The fragments came from the local OCR, not from the file. */
  ocr: boolean
}
export interface PdfText {
  pages: PdfPage[]
  /** The publisher's permission flags turn off "copy or extract text". */
  restricted: boolean
}
/** A line of fragments that share a baseline. */
export interface Row {
  page: number
  y: number
  frags: Frag[]
  text: string
}

/**
 * pdf.js (in unpdf) decompresses image streams with DecompressionStream and does
 * not await the writer's write() and close(). On a damaged stream (one image in
 * the Benjamin Moore SDS) it catches the read error and falls back to its own
 * decoder, but those two promises reject unhandled and Node stops the process.
 * Marking them handled changes nothing for anyone who awaits them.
 */
let guarded = false
function guardDecompression(): void {
  if (guarded || typeof globalThis.DecompressionStream !== 'function') return
  guarded = true
  const Base = globalThis.DecompressionStream
  class Guarded extends Base {
    constructor(format: CompressionFormat) {
      super(format)
      const w = this.writable
      const getWriter = w.getWriter.bind(w)
      w.getWriter = () => {
        const writer = getWriter()
        const write = writer.write.bind(writer)
        const close = writer.close.bind(writer)
        writer.write = (chunk) => { const p = write(chunk); p.catch(() => {}); return p }
        writer.close = () => { const p = close(); p.catch(() => {}); return p }
        return writer
      }
    }
  }
  globalThis.DecompressionStream = Guarded as typeof DecompressionStream
}

/** pdf.js's permission flag for copying or extracting text (PermissionFlag.COPY). */
const COPY = 0x10

export async function readPdfText(buf: Buffer | Uint8Array, maxPages = 200): Promise<PdfText> {
  guardDecompression()
  const { getDocumentProxy, getResolvedPDFJS } = await import('unpdf')
  const { OPS, Util } = await getResolvedPDFJS()
  const doc = await getDocumentProxy(new Uint8Array(buf))
  try {
    const permissions = await doc.getPermissions()
    const pages: PdfPage[] = []
    for (let n = 1; n <= Math.min(doc.numPages, maxPages); n++) {
      const page = await doc.getPage(n)
      // The page as it is meant to be read: a page flagged /Rotate 90 (Hydro's landscape results tables) is turned
      // upright by the viewport's own transform, so its rows run left to right like any other page.
      const viewport = page.getViewport({ scale: 1 })
      const { width, height } = viewport
      const ops = await page.getOperatorList()
      let images = 0
      let invisible = false
      ops.fnArray.forEach((fn: number, i: number) => {
        if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject) images++
        if (fn === OPS.setTextRenderingMode && ops.argsArray[i]?.[0] === 3) invisible = true
      })
      const tc = await page.getTextContent()
      const frags: Frag[] = []
      for (const it of tc.items as Array<{ str?: string; transform?: number[]; width?: number; height?: number }>) {
        if (!it.str || !it.str.trim() || !it.transform) continue
        const tx = Util.transform(viewport.transform, it.transform) as number[]
        const size = it.height || Math.hypot(tx[2], tx[3]) || 10
        frags.push({ x: tx[4], y: tx[5], w: it.width ?? 0, h: size, s: it.str })
      }
      const invisibleText = images > 0 && invisible
      pages.push({ page: n, width, height, frags: glueScripts(frags), images, invisibleText, scanned: invisibleText || (images > 0 && frags.length === 0), ocr: false })
      page.cleanup()
    }
    return { pages, restricted: permissions !== null && !permissions.includes(COPY) }
  } finally {
    await doc.destroy()
  }
}

/**
 * A subscript or superscript joined to the word it belongs to: one or two digits printed smaller than a fragment they
 * touch, that fragment ending in a letter. EPD Norge prints "kg CO" at 7 pt and its "2" at 5.8 pt, 1.8 pt lower; read
 * apart, the "2" was taken for a number and the unit for none (held-out batch 4). A printed number never ends in a
 * letter, so no value can take a digit this way.
 */
export function glueScripts(frags: Frag[]): Frag[] {
  const out = frags.map((f) => ({ ...f }))
  for (let i = 0; i < out.length; i++) {
    const f = out[i]
    if (!/^\d{1,2}$/.test(f.s.trim())) continue
    const host = out.find((g) => g !== f && /[A-Za-z]$/.test(g.s) && f.h < g.h * 0.9 && Math.abs(f.x - (g.x + g.w)) <= g.h * 0.3 && Math.abs(f.y - g.y) <= g.h * 0.6)
    if (!host) continue
    host.s += f.s.trim()
    host.w = f.x + f.w - host.x
    out.splice(i, 1)
    i--
  }
  return out
}

/** OCR boxes as fragments: left edge, bottom edge as the baseline, in PDF points. */
export function ocrToPdfText(ocr: OcrResult, restricted: boolean): PdfText {
  return {
    restricted,
    pages: ocr.pages.map((p) => ({
      page: p.page,
      width: p.width,
      height: p.height,
      images: 1,
      invisibleText: false,
      scanned: true,
      ocr: true,
      frags: p.boxes.map((b) => {
        const xs = b.box.map(([x]) => x)
        const ys = b.box.map(([, y]) => y)
        const h = Math.max(...ys) - Math.min(...ys)
        return { x: Math.min(...xs), y: Math.max(...ys), w: Math.max(...xs) - Math.min(...xs), h, s: b.text }
      }),
    })),
  }
}

/**
 * Join fragments left to right. Between words, a gap of more than a tenth of the type size is a space (the
 * Sherwin-Williams EPD sets "Declared" and "Unit:" 0.15 apart). Inside a number ("439." then "55", "202" then "7")
 * pieces up to a fifth apart are one word: a scan's OCR layer splits numbers there (Grainger's copier, 0.155).
 */
export function joinFrags(frags: Frag[]): string {
  const sorted = [...frags].sort((a, b) => a.x - b.x)
  let out = ''
  let end = -Infinity
  for (const f of sorted) {
    const gap = f.x - end
    const size = Math.min(f.h, 12)
    const inNumber = /[\d.,]$/.test(out) && /^[\d.,]/.test(f.s)
    if (out && gap > size * (inNumber ? 0.2 : 0.1)) out += ' '
    out += f.s
    end = Math.max(end, f.x + f.w)
  }
  return out.replace(/\s+/g, ' ').trim()
}

/** Fragments that share a baseline (within `tol` points; OCR boxes wobble more than a text layer), top to bottom. */
export function toRows(page: PdfPage, tol = page.ocr ? 5 : 2.5): Row[] {
  const rows: Array<{ y: number; frags: Frag[] }> = []
  for (const f of [...page.frags].sort((a, b) => a.y - b.y)) {
    const row = rows.find((r) => Math.abs(r.y - f.y) <= tol)
    if (row) row.frags.push(f)
    else rows.push({ y: f.y, frags: [f] })
  }
  return rows.sort((a, b) => a.y - b.y).map((r) => ({ page: page.page, y: r.y, frags: r.frags, text: joinFrags(r.frags) }))
}

/** Every row of the document, page by page. */
export function allRows(doc: PdfText): Row[] {
  return doc.pages.flatMap((p) => toRows(p))
}
