/**
 * The product report as a PDF (pdfkit) and a PowerPoint (pptxgenjs), the same content as its HTML: headline, goal and
 * scope, inventory, factors, contributions, what is not counted. Plain layout; Kavish restyles.
 */
import PDFDocument from 'pdfkit'
import PptxGenJS from 'pptxgenjs'
import Decimal from 'decimal.js'
import { scopeRows, type productReport } from './reports'

type Report = ReturnType<typeof productReport>
const ascii = (s: unknown) => String(s ?? '').replace(/[‐-―]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\x09\x0a\x0d\x20-\x7e]/g, '?')

export function productReportPdf(r: Report): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: r.title } })
  const chunks: Buffer[] = []
  doc.on('data', (c: Buffer) => chunks.push(c))
  const done = new Promise<Buffer>((res) => doc.on('end', () => res(Buffer.concat(chunks))))
  const h = (t: string) => { doc.moveDown(0.8).font('Helvetica-Bold').fontSize(12).fillColor('#1d2a22').text(ascii(t)); doc.moveDown(0.2).font('Helvetica').fontSize(9) }
  const row = (cells: unknown[], widths: number[]) => {
    const y = doc.y, x0 = doc.page.margins.left
    let x = x0, tallest = 0
    cells.forEach((c, i) => { const t = ascii(c); const hh = doc.heightOfString(t, { width: widths[i] - 6 }); tallest = Math.max(tallest, hh); doc.text(t, x, y, { width: widths[i] - 6 }); x += widths[i] })
    doc.x = x0
    doc.y = y + tallest + 3
    if (doc.y > doc.page.height - 72) doc.addPage()
  }
  doc.font('Helvetica-Bold').fontSize(18).fillColor('#1d2a22').text(ascii(r.title))
  doc.font('Helvetica').fontSize(9).fillColor('#5b6b61').text(ascii(`Version ${r.product.version}, figures as of ${r.product.asOf}. ${r.review}`))
  doc.moveDown(0.6).font('Helvetica-Bold').fontSize(14).fillColor('#1d2a22').text(ascii(`${new Decimal(r.impact.kg).toFixed(3)} kg CO2e and $${new Decimal(r.impact.cost).toFixed(4)} per ${r.impact.unit}; ${new Decimal(r.impact.massKg).gt(0) ? `mass ${new Decimal(r.impact.massKg).toFixed(3)} kg` : 'mass not known'}`))
  doc.fillColor('#1d2a22')
  h('1. Goal and scope')
  const gs = r.goalAndScope
  for (const [k, v] of scopeRows(gs)) row([k, v], [110, 390])
  h('2. Inventory')
  row(['Operation', 'Input', 'Quantity', 'Cost $', 'kg CO2e', 'Factor source'], [90, 100, 70, 50, 50, 140])
  for (const i of r.inventory) row([i.operation, i.input, `${i.quantity ?? 'not known'} ${i.unit}`, i.cost ?? '', i.kg ?? '', i.factorSource ?? i.why ?? ''], [90, 100, 70, 50, 50, 140])
  h('3. Impact assessment: the factors')
  for (const f of r.factors) row([f.item, `${f.value} kg CO2e/${f.perUnit}`, f.rule, `${f.source}${f.year ? ` (${f.year})` : ''}`], [110, 100, 50, 240])
  h('4. Interpretation')
  for (const c of r.interpretation.contributions) row([c.operation, `${c.kg} kg`, c.share != null ? `${c.share}%` : ''], [250, 120, 130])
  doc.moveDown(0.4).text(ascii(`Not counted: ${r.interpretation.notCounted.length ? r.interpretation.notCounted.map((n) => `${n.input} (${n.why})`).join('; ') : 'none; every input in the recipe is counted'}.`), doc.page.margins.left)
  doc.text(ascii(`Data quality: ${r.interpretation.dataQuality}.`))
  for (const l of r.interpretation.limitations) doc.text(ascii(`- ${l}`))
  doc.end()
  return done
}

export async function productReportPptx(r: Report): Promise<Buffer> {
  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_WIDE'
  const title = (s: PptxGenJS.Slide, t: string) => s.addText(t, { x: 0.6, y: 0.4, w: 12.1, h: 0.7, fontSize: 24, bold: true, color: '1D2A22', fontFace: 'Arial' })
  const cell = (t: unknown) => ({ text: String(t ?? ''), options: { fontSize: 10, fontFace: 'Arial' } })
  const s1 = pptx.addSlide(); title(s1, r.title)
  s1.addText(`${new Decimal(r.impact.kg).toFixed(3)} kg CO2e`, { x: 0.6, y: 1.6, w: 6, h: 1.2, fontSize: 40, bold: true, color: '2E6B4A', fontFace: 'Arial' })
  s1.addText(`$${new Decimal(r.impact.cost).toFixed(4)} per ${r.impact.unit}`, { x: 6.8, y: 1.6, w: 6, h: 1.2, fontSize: 40, bold: true, color: 'A0522D', fontFace: 'Arial' })
  s1.addText(`Version ${r.product.version}, as of ${r.product.asOf}. ${r.review}`, { x: 0.6, y: 3.2, w: 12.1, h: 1, fontSize: 12, color: '5B6B61', fontFace: 'Arial' })
  const s2 = pptx.addSlide(); title(s2, 'Where the carbon comes from')
  s2.addTable([[cell('Operation'), cell('kg CO2e'), cell('Share %')], ...r.interpretation.contributions.map((c) => [cell(c.operation), cell(c.kg), cell(c.share ?? '')])], { x: 0.6, y: 1.4, w: 12.1, colW: [7.1, 2.5, 2.5], border: { type: 'solid', color: 'CFD8D2', pt: 0.5 } })
  const s3 = pptx.addSlide(); title(s3, 'Inventory')
  s3.addTable([[cell('Operation'), cell('Input'), cell('Quantity'), cell('Cost $'), cell('kg CO2e')], ...r.inventory.slice(0, 14).map((i) => [cell(i.operation), cell(i.input), cell(`${i.quantity ?? 'not known'} ${i.unit}`), cell(i.cost ?? ''), cell(i.kg ?? '')])], { x: 0.6, y: 1.4, w: 12.1, colW: [3.2, 3.6, 2.1, 1.6, 1.6], border: { type: 'solid', color: 'CFD8D2', pt: 0.5 } })
  if (r.inventory.length > 14) s3.addText(`${r.inventory.length - 14} more lines in the PDF and CSV`, { x: 0.6, y: 6.8, w: 12, h: 0.4, fontSize: 10, color: '5B6B61' })
  const s4 = pptx.addSlide(); title(s4, 'Scope and limits')
  const lines = [r.goalAndScope.standard, `Boundary: ${r.goalAndScope.boundary}`, `Method: ${r.goalAndScope.method}`, `Cut-off: ${r.goalAndScope.cutOff}`, `Not counted: ${r.interpretation.notCounted.map((n) => n.input).join(', ') || 'none; every input in the recipe is counted'}`, `Data quality: ${r.interpretation.dataQuality}`, ...r.interpretation.limitations]
  s4.addText(lines.map((t) => ({ text: t, options: { bullet: true } })), { x: 0.6, y: 1.4, w: 12.1, h: 5, fontSize: 14, fontFace: 'Arial', valign: 'top' })
  return (await pptx.write({ outputType: 'nodebuffer' })) as unknown as Buffer
}
