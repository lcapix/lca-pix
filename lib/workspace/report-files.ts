/**
 * The product report as a PDF (pdfkit, lib/reports/pdf.ts) and a PowerPoint (pptxgenjs), the same content as its HTML:
 * headline, goal and scope, inventory, every impact category, factors, contributions, what is not counted or not priced.
 */
import PptxGenJS from 'pptxgenjs'
import Decimal from 'decimal.js'
import { methodRows, methodSays, scopeRows, type ProductReport } from './reports'
import { GREEN, RUST, makePdf, num, sig } from '@/lib/reports/pdf'
import { isStepTimeBasis } from '@/lib/model/engine'
import { oneUnit } from '@/lib/ui/format'

type Report = ProductReport
/** As the product page rounds money: cents, or four places under a dollar. */
const cents = (v: unknown) => (v != null && Math.abs(Number(v)) < 1 ? 4 : 2)
/** A quantity and its unit, one of a unit in the singular ("1 piece", not "1 pieces"). */
const qty = (q: string | null, unit: string) => (q == null ? `not known ${unit}` : `${q} ${Number(q) === 1 ? oneUnit(unit) : unit}`)

/**
 * R4: the product report for a reader outside the plant, every number as the product page shows it (the headline to
 * 3 places, the categories as its Every impact category table, inputs and steps to 4), so each traces to the screen.
 */
export function productReportPdf(r: Report, company = ''): Promise<Buffer> {
  const pdf = makePdf({ title: r.title, author: company, footer: `${r.product.name}, version ${r.product.version}: screening LCA and cost${company ? `, ${company}` : ''}` })
  pdf.eyebrow('Screening life cycle assessment · ISO 14044 order · not verified')
  pdf.title(r.product.name)
  pdf.lede(`Version ${r.product.version}, saved ${r.product.savedAt.slice(0, 10)}; figures as of ${r.product.asOf}. ${r.review}`)
  // R4 (doc 14, D1): what rests on a simulated source is said before any figure.
  if (r.simulated) pdf.p(r.simulated, { colour: RUST })
  const mass = new Decimal(r.impact.massKg ?? 0)
  pdf.stats([
    { value: `${num(r.impact.kg, 3)} kg CO₂e`, label: `climate change per ${r.impact.unit} (${r.categories[0].method})` },
    { value: `$${num(r.impact.cost, cents(r.impact.cost))}`, label: `cost per ${r.impact.unit}${r.notPriced.length ? `, ${r.notPriced.length} input${r.notPriced.length === 1 ? '' : 's'} not priced` : ''}`, colour: RUST },
    { value: mass.gt(0) ? `${num(r.impact.massKg, 3)} kg` : 'not known', label: `mass per ${r.impact.unit}${r.impact.massFrom === 'parts' ? `, what its parts weigh${r.impact.packagingKg && Number(r.impact.packagingKg) > 0 ? ` (packaging, ${num(r.impact.packagingKg, 3)} kg, left out)` : ''}` : ''}`, colour: GREEN },
  ])
  pdf.h('1. Goal and scope')
  pdf.kv(scopeRows(r.goalAndScope) as Array<[string, string]>)
  pdf.h('2. Inventory')
  pdf.table(['Step', 'Input', 'Quantity', 'Cost $', 'kg CO₂e', 'Factor or price source'],
    // A step's time is what its place's rates act on (the lines below it), not an input priced or counted itself.
    r.inventory.map((i) => isStepTimeBasis({ kind: i.kind, notCounted: i.why ? [i.why] : [] }) ? [i.operation, i.input, qty(i.quantity, i.unit), '', '', "the time the place's rates below act on"]
      : [i.operation, i.input, qty(i.quantity, i.unit), i.cost == null ? 'not priced' : num(i.cost, cents(i.cost)), i.kg == null ? (i.why ? 'not counted' : '') : num(i.kg, 4), i.factorSource ?? i.priceSource ?? i.why ?? '']),
    [80, 90, 60, 45, 45, 180], { right: [3, 4] })
  // R4: each part made in-house by its own recipe, and the weights and place rates the quantities rest on.
  if (r.madeParts.length) {
    pdf.p('Made parts, per one of each (its own recipe; its line above is how many of it times these)', { size: 9 })
    pdf.table(['Part', 'Its recipe', 'Cost $', 'kg CO₂e'], r.madeParts.map((m) => [`${m.part}, ${m.per}`, m.inputs, m.cost == null ? 'not priced' : num(m.cost, cents(m.cost)), m.kg == null ? 'not counted' : num(m.kg, 4)]), [110, 260, 60, 70], { right: [2, 3] })
  }
  if (r.restsOn.length) {
    pdf.p('What the quantities rest on: a weight that turns pieces into kg, a place\'s rate per hour or per one made', { size: 9 })
    pdf.table(['Input', 'Rests on', 'Source'], r.restsOn.map((w) => [w.input, w.rests, w.simulated && !/^simulated\b/i.test(w.source) ? `SIMULATED: ${w.source}` : w.source]), [130, 120, 250])
  }
  pdf.h('3. Impact assessment')
  pdf.p(`Per ${r.impact.unit}. Climate change at ${r.categories[0].method}; the others by ${r.categories[1]?.method ?? 'TRACI 2.1'}. Indicative: the three toxicity categories, whose USLCI results are dominated by one dataset (NETL's nuclear fuel supply lists uranium mill tailings' metals as emissions to ground); each is shown as computed from the datasets, a negative value included, which is not a removal LCAPIX claims.`)
  pdf.table(['Category', 'Per one', 'Unit'], r.categories.map((c, i) => [`${c.label}${c.indicative ? ' (indicative)' : ''}`, i === 0 ? num(c.value, 4) : sig(c.value), c.unit]), [200, 120, 120], { right: [1] })
  if (r.carbonOnly.length) pdf.p(`Counted for climate change only, left out of the other categories: ${r.carbonOnly.join('; ')}.`)
  pdf.p('The factors', { size: 9 })
  pdf.table(['Factor for', 'Value', 'Per', 'Rule', 'Source', 'Year'], r.factors.map((f) => [f.item, String(Number(Number(f.value).toPrecision(6))), f.perUnit, f.rule, f.source, f.year ?? '']), [80, 55, 35, 45, 220, 35], { right: [1] })
  // R8: one more method, asked for at export, in its own section.
  if (r.alsoBy) {
    pdf.h(`Also by ${r.alsoBy.method}`)
    pdf.table(['Category', 'Per one', 'Unit', 'Emissions with no factor'], methodRows(r.alsoBy).map(([l, v, u, n]) => [l, v === 'not known' ? v : sig(v), u, n]), [190, 90, 120, 100], { right: [1, 3] })
    methodSays(r.alsoBy).forEach((t) => pdf.p(t))
  }
  pdf.h('4. Interpretation')
  pdf.table(['Step', 'kg CO₂e', 'Share of climate change %'], r.interpretation.contributions.map((c) => [c.operation, num(c.kg, 4), c.note ? `${c.share ?? ''} (${c.note})` : c.share ?? '']), [260, 100, 140], { right: [1, 2] })
  pdf.kv([
    ['Not counted', r.interpretation.notCounted.length ? r.interpretation.notCounted.map((n) => `${n.input} (${n.why})`).join('; ') : 'none; every input in the recipe is counted'],
    ['Not priced', r.notPriced.length ? `${r.notPriced.map((n) => `${n.input} (${n.why})`).join('; ')}: the cost per ${r.impact.unit} leaves ${r.notPriced.length === 1 ? 'it' : 'them'} out` : 'none; every input has a price or a rate'],
    ['Data quality', r.interpretation.dataQuality],
  ])
  pdf.bullets(r.interpretation.limitations)
  return pdf.done()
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
  if (r.alsoBy) {
    const by = r.alsoBy, m = pptx.addSlide(); title(m, `Also by ${by.method}`)
    m.addTable([['Category', 'Per one', 'Unit', 'Emissions with no factor'].map(cell), ...methodRows(by).map(([l, v, u, n]) => [cell(l), cell(v === 'not known' ? v : sig(v)), cell(u), cell(n)])], { x: 0.6, y: 1.2, w: 12.1, colW: [5, 2.2, 2.7, 2.2], border: { type: 'solid', color: 'CFD8D2' }, rowH: 0.24 })
    m.addText(methodSays(by).slice(0, 2).join(' '), { x: 0.6, y: 6.5, w: 12.1, h: 0.7, fontSize: 9, color: '5B6B61', fontFace: 'Arial' })
  }
  const s4 = pptx.addSlide(); title(s4, 'Scope and limits')
  const lines = [r.goalAndScope.standard, `Boundary: ${r.goalAndScope.boundary}`, `Method: ${r.goalAndScope.method}`, `Cut-off: ${r.goalAndScope.cutOff}`, `Not counted: ${r.interpretation.notCounted.map((n) => n.input).join(', ') || 'none; every input in the recipe is counted'}`, `Data quality: ${r.interpretation.dataQuality}`, ...r.interpretation.limitations]
  s4.addText(lines.map((t) => ({ text: t, options: { bullet: true } })), { x: 0.6, y: 1.4, w: 12.1, h: 5, fontSize: 14, fontFace: 'Arial', valign: 'top' })
  return (await pptx.write({ outputType: 'nodebuffer' })) as unknown as Buffer
}
