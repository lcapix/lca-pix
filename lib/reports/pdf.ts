/**
 * R4 (doc 14): the layout every report PDF shares, for a reader outside the plant (a customer's buyer or analyst): an
 * eyebrow, a title, a lede, big figures, headed sections, hairline tables, and on every page the report's name, the
 * company and "page n of N". Text is set in Geist (lib/reports/fonts.ts, SIL OFL), which carries CO₂, m³ and ≤, so what
 * the screen says prints as said.
 */
import PDFDocument from 'pdfkit'
import { GEIST_BOLD, GEIST_REGULAR } from './fonts'

export const INK = '#1d2a22'
export const MUTED = '#5b6b61'
export const GREEN = '#2e6b4a'
export const RUST = '#a0522d'
export const LINE = '#cfd8d2'

type Cell = string | number | null | undefined
export interface TableOpts { right?: number[]; bold?: (row: number) => boolean; size?: number }

export interface Pdf {
  doc: PDFKit.PDFDocument
  width: number
  eyebrow(t: string): void
  title(t: string): void
  lede(t: string): void
  stats(items: Array<{ value: string; label: string; colour?: string }>): void
  /** `keep`: the room it asks for, so a heading is not left alone above a table that starts on the next page. */
  h(t: string, keep?: number): void
  p(t: string, opts?: { colour?: string; size?: number }): void
  /** How tall a paragraph prints, and how much of a table must stand with the heading above it. */
  tall(t: string): number
  start(head: string[], rows: Cell[][], widths: number[]): number
  bullets(items: string[]): void
  kv(rows: Array<[string, string]>): void
  table(head: string[], rows: Cell[][], widths: number[], opts?: TableOpts): void
  done(): Promise<Buffer>
}

/** A report PDF: A4, 48 pt margins; `footer` names the report and the company on every page; `mark` stands at the top of every page (a draft's). */
export function makePdf(info: { title: string; author: string; footer: string; mark?: string }): Pdf {
  const doc = new PDFDocument({ size: 'A4', margin: 48, bufferPages: true, info: { Title: info.title, Author: info.author, Creator: 'LCAPIX' } })
  doc.registerFont('Body', Buffer.from(GEIST_REGULAR, 'base64'))
  doc.registerFont('Bold', Buffer.from(GEIST_BOLD, 'base64'))
  const chunks: Buffer[] = []
  doc.on('data', (c: Buffer) => chunks.push(c))
  const ended = new Promise<Buffer>((res) => doc.on('end', () => res(Buffer.concat(chunks))))
  const left = doc.page.margins.left
  const width = doc.page.width - doc.page.margins.left - doc.page.margins.right
  const bottom = () => doc.page.height - doc.page.margins.bottom - 18
  const room = (h: number) => { if (doc.y + h > bottom()) doc.addPage() }
  // A file can name a part with letters the typeface has no shape for (a full-width digit): such a letter prints as its plain
  // form, so no name comes out with a hole in it. A letter with no plain form prints as "?".
  const has = (c: string) => { const f = (doc as any)._font?.font; return !f?.hasGlyphForCodePoint || f.hasGlyphForCodePoint(c.codePointAt(0)) }
  const plain = (t: string) => [...t].map((c) => (/\s/.test(c) || has(c) ? c : [...c.normalize('NFKC')].every(has) ? c.normalize('NFKC') : '?')).join('')
  const write = doc.text.bind(doc), tall = doc.heightOfString.bind(doc)
  ;(doc as any).text = (t: string, ...a: any[]) => (write as any)(plain(String(t)), ...a)
  ;(doc as any).heightOfString = (t: string, ...a: any[]) => (tall as any)(plain(String(t)), ...a)
  const text = (t: Cell) => String(t ?? '')

  /** A table's columns and row heights. Its last rows go to a new page together, three of them or as many as fill a few lines, so no page holds one row alone. */
  const lay = (rows: Cell[][], widths: number[], opts: TableOpts) => {
    const size = opts.size ?? 8, scale = width / widths.reduce((a, b) => a + b, 0), ws = widths.map((w) => w * scale)
    const height = (cells: Cell[], bold: boolean) => { doc.font(bold ? 'Bold' : 'Body').fontSize(size); return Math.max(...cells.map((c, i) => doc.heightOfString(text(c), { width: ws[i] - 6 })), size + 2) }
    let tail = rows.length, last = 0
    while (tail > 0 && rows.length - tail < 3 && last < 60) { tail--; last += height(rows[tail], opts.bold?.(tail) ?? false) + 3 }
    return { ws, height, tail, last }
  }

  const pdf: Pdf = {
    doc,
    width,
    eyebrow(t) { doc.font('Bold').fontSize(8).fillColor(RUST).text(t.toUpperCase(), left, doc.y, { width, characterSpacing: 0.8 }); doc.moveDown(0.3) },
    title(t) { doc.font('Bold').fontSize(20).fillColor(INK).text(t, left, doc.y, { width }); doc.moveDown(0.3) },
    lede(t) { doc.font('Body').fontSize(9).fillColor(MUTED).text(t, left, doc.y, { width }); doc.moveDown(0.6) },
    stats(items) {
      // R4: each stat as tall as its value and label run (a value that wraps no longer runs into the rule below).
      const w = width / items.length
      const tall = Math.max(50, ...items.map((s) => {
        doc.font('Bold').fontSize(17); const hv = doc.heightOfString(s.value, { width: w - 10 })
        doc.font('Body').fontSize(8); return hv + 1 + doc.heightOfString(s.label, { width: w - 10 }) + 4
      }))
      room(tall + 6)
      const y = doc.y
      items.forEach((s, i) => {
        doc.font('Bold').fontSize(17).fillColor(s.colour ?? GREEN).text(s.value, left + i * w, y, { width: w - 10 })
        doc.font('Body').fontSize(8).fillColor(MUTED).text(s.label, left + i * w, doc.y + 1, { width: w - 10 })
      })
      doc.x = left
      doc.y = y + tall
      doc.moveTo(left, doc.y).lineTo(left + width, doc.y).lineWidth(0.5).strokeColor(LINE).stroke()
      doc.moveDown(0.6)
    },
    h(t, keep = 40) {
      room(keep)
      doc.moveDown(0.5)
      doc.font('Bold').fontSize(12).fillColor(INK).text(t, left, doc.y, { width })
      doc.moveTo(left, doc.y + 2).lineTo(left + width, doc.y + 2).lineWidth(0.5).strokeColor(LINE).stroke()
      doc.moveDown(0.5)
    },
    p(t, opts = {}) { room(20); doc.font('Body').fontSize(opts.size ?? 9).fillColor(opts.colour ?? INK).text(t, left, doc.y, { width }); doc.moveDown(0.35) },
    tall(t) { doc.font('Body').fontSize(9); return Math.max(20, doc.heightOfString(t, { width }) + 1) },
    start(head, rows, widths) { const l = lay(rows, widths, {}); return l.height(head, true) + 7 + (l.tail ? l.height(rows[0], false) : l.last) },
    bullets(items) { for (const t of items) { room(16); doc.font('Body').fontSize(9).fillColor(INK).text(`•  ${t}`, left + 6, doc.y, { width: width - 6 }); doc.moveDown(0.15) } doc.moveDown(0.2) },
    kv(rows) {
      for (const [k, v] of rows) {
        // R4: a row as tall as its key or its value, whichever wraps more (a long key printed over the next row).
        doc.font('Body').fontSize(9)
        const hv = doc.heightOfString(v, { width: width - 120 })
        doc.font('Bold').fontSize(9)
        const h = Math.max(hv, doc.heightOfString(k, { width: 112 }), 11)
        room(h + 6)
        const y = doc.y
        doc.font('Bold').fontSize(9).fillColor(INK).text(k, left, y, { width: 112 })
        doc.font('Body').fontSize(9).fillColor(INK).text(v, left + 120, y, { width: width - 120 })
        doc.y = y + h + 5
      }
      doc.x = left
    },
    table(head, rows, widths, opts = {}) {
      const size = opts.size ?? 8, { ws, height, tail, last } = lay(rows, widths, opts)
      const line = (cells: Cell[], bold: boolean, colour: string, together = 0) => {
        const hh = height(cells, bold)
        if (doc.y + Math.max(hh, together) + 4 > bottom()) { doc.addPage(); if (cells !== head) line(head, true, MUTED) }
        const y = doc.y
        let x = left
        cells.forEach((c, i) => {
          doc.font(bold ? 'Bold' : 'Body').fontSize(size).fillColor(colour).text(text(c), x, y, { width: ws[i] - 6, align: opts.right?.includes(i) ? 'right' : 'left' })
          x += ws[i]
        })
        doc.x = left
        doc.y = y + hh + 3
        doc.moveTo(left, doc.y - 1).lineTo(left + width, doc.y - 1).lineWidth(0.3).strokeColor(LINE).stroke()
      }
      room(Math.max(30, pdf.start(head, rows, widths)))
      line(head, true, MUTED)
      rows.forEach((r, i) => line(r, opts.bold?.(i) ?? false, INK, i === tail ? last : 0))
      doc.moveDown(0.5)
    },
    async done() {
      const range = doc.bufferedPageRange()
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i)
        const keep = doc.page.margins.bottom
        doc.page.margins.bottom = 0
        doc.font('Body').fontSize(7).fillColor(MUTED)
        // A long name is cut with an ellipsis, so the page number always stays on the page.
        const page = `  ·  page ${i - range.start + 1} of ${range.count}`
        let name = info.footer
        if (doc.widthOfString(name + page) > width) { while (name.length > 1 && doc.widthOfString(`${name}…${page}`) > width) name = name.slice(0, -1); name = `${name.trimEnd()}…` }
        doc.text(name + page, left, doc.page.height - 32, { width, align: 'left', lineBreak: false })
        doc.page.margins.bottom = keep
        if (info.mark) doc.font('Bold').fontSize(9).fillColor(RUST).text(info.mark, left, 24, { width, align: 'left', lineBreak: false })
      }
      doc.end()
      return ended
    },
  }
  return pdf
}

/** A number as the screen shows it: thousands separated, to dp places (an export keeps the unrounded figure elsewhere). */
export const num = (v: string | number | null | undefined, dp: number) => (v == null || v === '' ? '' : Number(v).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp }))
/** A category total to four significant figures, as the product page shows it (a toxicity total can be 1e-9). */
export const sig = (v: string | number | null | undefined) => { const n = Number(v ?? 0); return n === 0 ? '0' : Math.abs(n) >= 0.001 && Math.abs(n) < 1e6 ? String(Number(n.toPrecision(4))) : n.toExponential(3) }
