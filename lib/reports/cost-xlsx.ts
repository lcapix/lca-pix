/**
 * R4 (doc 14): cost per product as an Excel workbook, for the plant's own accountant. A summary sheet (each product's
 * cost and carbon a piece, units made, its share of the site's bills) and one sheet per product (each step's inputs:
 * quantity, rate or price and its source, cost, carbon and its factor's source; then each step's total). Every figure is
 * the product page's (productAnswer's saved result), stored as a number and rounded only by the cell's format.
 */
import * as XLSX from 'xlsx'
import type { ProductResult } from '@/lib/model/types'
import { itemOf } from '@/lib/model/engine'
import { latestModel, savedOrWhy, shareKey, today } from '@/lib/workspace/products'
import type { Workspace } from '@/lib/workspace/types'
import { sourceWords, stepName } from '@/lib/ui/format'
import { productCheck, withheld } from '@/lib/checks/verdict'
import { simulatedSaid } from '@/lib/workspace/reports'
import type { CapacityRow } from '@/lib/workspace/api'

type Cell = string | number | null
const n = (v: string | null | undefined): Cell => (v == null || v === '' ? null : Number(v))
const MONEY = '#,##0.0000'
const KG = '#,##0.0000'
const QTY = '#,##0.####'

/** A sheet name Excel takes: at most 31 characters, none of []:*?/\, unique in the book. */
function sheetName(name: string, taken: Set<string>): string {
  const base = name.replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 28) || 'Product'
  // R4: a name cut to fit a tab is cut at a word and numbered, so two cut names read alike ("..., 1", "..., 2").
  const cut = name.trim().length > 28
  const stem = cut ? base.slice(0, 24).replace(/[\s,;.]+\S*$/, '').trim() || base.slice(0, 24) : base
  let i = 1, s = cut ? `${stem} ${i}` : stem
  while (taken.has(s.toLowerCase())) s = `${stem} ${++i}`
  taken.add(s.toLowerCase())
  return s
}

/** Number formats on the columns given, from the row given down. */
function format(sheet: XLSX.WorkSheet, from: number, cols: Record<number, string>) {
  const range = XLSX.utils.decode_range(sheet['!ref']!)
  for (let r = from; r <= range.e.r; r++) for (const [c, z] of Object.entries(cols)) {
    const cell = sheet[XLSX.utils.encode_cell({ r, c: Number(c) })]
    // R4: a whole number in a format with optional places shows a stray point in Excel ("12."), so it gets none.
    if (cell && cell.t === 'n') cell.z = z === QTY && Number.isInteger(cell.v) ? '#,##0' : z
  }
}

/** A simulated source is said so once: its own label may already say it. */
const simTag = (src: { kind: string; label: string }) => (src.kind === 'simulated' && !/^simulated\b/i.test(src.label) ? 'SIMULATED: ' : '')
const whyNot = (i: ProductResult['operations'][number]['inputs'][number], what: RegExp) => i.notCounted.find((w) => what.test(w)) ?? null

export function costWorkbook(ws: Workspace, asOf = today(), capacity: CapacityRow[] = []): Buffer {
  const wb = XLSX.utils.book_new()
  const taken = new Set<string>(['summary'])
  const summary: Cell[][] = [
    [`${ws.company.name}: cost and carbon per product`],
    [`As of ${asOf}. Made by LCAPIX from the saved version of each product, as its product page shows it; numbers are unrounded, the cells' format rounds them.`],
    [],
    ['Product', 'Version', 'Per', 'Cost per one $', 'kg CO2e per one', 'Units made', 'Year', "Share of the site's bills per one $", "Share of the site's bills per one kg CO2e", 'Inputs not priced', 'Inputs whose carbon is not counted', 'Sheet', 'Note'],
  ]
  const simulatedAny: string[] = []
  for (const p of ws.products) {
    const v = p.versions[p.versions.length - 1]
    const got = savedOrWhy(p, asOf)
    if (!got.res) { summary.push([p.name, v?.version ?? null, null, null, null, null, null, null, null, null, null, `not computed: ${got.why}`]); continue }
    const res = got.res
    const model = latestModel(p)
    const name = sheetName(p.name, taken)
    // R4: the product page's own verdict: a figure it withholds is no number here either (never a 0), with its reason.
    const verdict = productCheck(ws, p, res)
    const held = { cost: withheld(verdict, 'cost'), carbon: withheld(verdict, 'carbon') }
    const said = (['cost', 'carbon'] as const).map((k) => (held[k] ? `no number for ${k}: ${held[k]!.said}` : verdict.figures[k].verdict === 'warns' ? `${k}: ${verdict.figures[k].said}` : null)).filter(Boolean).join('; ') || null
    const simulated = simulatedSaid(res, ws)
    if (simulated) simulatedAny.push(p.name)
    const rows: Cell[][] = [
      [`${p.name}, version ${v.version}`],
      [`Per ${res.unit}, as of ${asOf}. ${v.note}`],
      [simulated],
      ['Step', 'Place', 'Input', 'Kind', 'Quantity', 'Unit', 'Rate or price $', 'Per', 'Price source', 'Cost $', 'kg CO2e', 'Factor kg CO2e', 'Factor per', 'Factor source', 'Note'],
    ]
    let notPriced = 0, notCounted = 0
    for (const o of res.operations) {
      for (const i of o.inputs) {
        if (i.kind === 'time') { rows.push([stepName(o), o.place?.name ?? null, i.label, 'time at the step', n(i.quantity) ?? (o.hours != null ? Number(o.hours) : null), i.quantity == null && o.hours != null ? 'h' : i.unit, null, null, null, null, null, null, null, null, "the basis the place's rates and drivers act on"]); continue }
        // R4: the share of the site's bills: its own basis in the price and factor columns, so the row reads alone.
        if (i.itemId === 'site-energy') {
          const sh = p.siteShare
          const one = i.unit === 'pieces' ? 'piece' : i.unit
          rows.push([stepName(o), null, i.label, 'share of the site', n(i.quantity), i.unit, sh?.perUnitCost ? n(sh.perUnitCost) : null, sh ? `per ${one}` : null,
            sh ? `this product's share of the site's ${sh.year} rest (the bills no step carries${sh.spendCost != null && Number(sh.spendCost) > 0 ? ` and $${Number(sh.spendCost).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} of overhead spend placed there` : ''}), $${Number(sh.cost).toFixed(2)}, ${shareKey(sh.keys?.cost, 'cost', sh.place)}; over the ${Number(sh.units).toLocaleString('en-US')} made` : null,
            n(i.cost), n(i.kg), sh?.perUnitKg ? n(sh.perUnitKg) : null, sh ? `per ${one}` : null,
            sh ? `this product's share of the carbon of the bills no step carries, ${Number(sh.kg).toFixed(3)} kg CO2e, ${shareKey(sh.keys?.carbon, 'carbon', sh.place)}; over the ${Number(sh.units).toLocaleString('en-US')} made; each bill line at its own factor (the retailer and CDP pack lists them)` : null,
            i.label])
          continue
        }
        if (i.cost == null && i.kind !== 'rate') notPriced++
        if (i.kg == null) notCounted++
        const item = itemOf(model, i.itemId)
        rows.push([
          stepName(o), o.place?.name ?? null, i.label, i.kind === 'rate' ? 'rate' : item?.category ?? i.kind,
          n(i.quantity), i.unit,
          n(i.price?.value), i.price ? `per ${i.price.perUnit}` : null, sourceWords(i.price?.source),
          n(i.cost), n(i.kg), n(i.factor?.value), i.factor ? `per ${i.factor.perUnit}` : null, sourceWords(i.factor?.source) ?? (i.kind === 'rate' ? 'no carbon (a rate)' : null),
          [i.cost == null && i.kind !== 'rate' ? `not priced: ${whyNot(i, /price|cost/i) ?? 'no price'}` : null, i.kg == null ? `carbon not counted: ${whyNot(i, /factor|carbon/i) ?? (i.notCounted.join('; ') || 'no factor')}` : null,
            // R4: a place's line says its driver and the driver's source; a line in pieces, the weight its kg rests on.
            i.fromPlace ? `from ${i.fromPlace.place}: ${i.kind === 'rate' ? `$${i.fromPlace.per}` : `${i.fromPlace.per} ${i.fromPlace.unit}`} per ${i.fromPlace.basis}${i.kind !== 'rate' && i.quantitySource ? ` (${simTag(i.quantitySource)}${i.quantitySource.label})` : ''}` : null,
            i.weight ? `weight ${i.weight.kgEach} kg each (${simTag(i.weight.source)}${i.weight.source.label})` : null,
            i.made ? `made here by its own recipe: $${Number(i.made.cost)} and ${Number(i.made.kg)} kg CO2e per ${i.made.unit} (the product report's Made parts lists its lines)` : null].filter(Boolean).join('; ') || null,
        ])
      }
    }
    rows.push([], ['Step totals', null, null, null, null, null, null, null, null, 'Cost $', 'kg CO2e'])
    for (const o of res.operations) rows.push([stepName(o), o.place?.name ?? null, null, null, null, null, null, null, null, held.cost ? null : n(o.cost), held.carbon ? null : n(o.kg)])
    rows.push(['Per one', null, null, null, null, null, null, null, null, held.cost ? null : n(res.cost), held.carbon ? null : n(res.kg), null, null, null, said])
    const sheet = XLSX.utils.aoa_to_sheet(rows)
    format(sheet, 4, { 4: QTY, 6: MONEY, 9: MONEY, 10: KG, 11: QTY })
    sheet['!cols'] = [{ wch: 26 }, { wch: 18 }, { wch: 28 }, { wch: 12 }, { wch: 10 }, { wch: 8 }, { wch: 12 }, { wch: 10 }, { wch: 40 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 48 }, { wch: 48 }]
    XLSX.utils.book_append_sheet(wb, sheet, name)
    const share = p.siteShare && !p.siteShare.why ? p.siteShare : null
    summary.push([p.name, v.version, res.unit, held.cost ? null : n(res.cost), held.carbon ? null : n(res.kg), share ? n(share.units) : null, share?.year ?? null, share ? n(share.perUnitCost) : null, share ? n(share.perUnitKg) : null, notPriced, notCounted, name, said])
  }
  if (simulatedAny.length) summary[2] = [`SIMULATED, not from the company's records: inputs of ${simulatedAny.join(', ')} rest on simulated sources (each product's sheet says which); their figures are a demonstration, not a declaration.`]
  const sheet = XLSX.utils.aoa_to_sheet(summary)
  format(sheet, 4, { 3: MONEY, 4: KG, 5: '#,##0', 7: MONEY, 8: KG })
  sheet['!cols'] = [{ wch: 32 }, { wch: 8 }, { wch: 8 }, { wch: 14 }, { wch: 14 }, { wch: 12 }, { wch: 6 }, { wch: 18 }, { wch: 18 }, { wch: 10 }, { wch: 12 }, { wch: 28 }, { wch: 60 }]
  XLSX.utils.book_append_sheet(wb, sheet, 'Summary')
  // R5a: each place's pool over its practical capacity, what its steps use (charged) and what is left unused (never charged).
  if (capacity.length) {
    const rows: Cell[][] = [
      [`${ws.company.name}: capacity by place${capacity[0].year ? `, ${capacity[0].year}` : ''}`],
      ['Activity-based costing: a place\'s rate is its pool of spend over its practical capacity. Its steps and setups are charged at that rate; the unused capacity is shown here apart and never charged to a product.'],
      capacity.some((c) => c.simulated) ? ['SIMULATED: some pools rest on simulated spend files (said on each row).'] : [],
      ['Place', 'Pool $', 'Spend lines', 'From', 'Practical capacity h', 'Where the capacity comes from', 'Rate $ an hour', 'Used h', 'Used $ (charged)', 'Unused h', 'Unused $ (not charged)', 'Note'],
      ...capacity.map((c) => [c.place, n(c.pool), c.lines, `${c.simulated ? 'SIMULATED: ' : ''}${c.files.join(', ')}`, n(c.hours), c.hoursSource, n(c.rate), n(c.usedHours), n(c.usedCost), n(c.unusedHours), n(c.unusedCost),
        c.typed ? 'a typed hourly rate is in force: the pool is shown, its rate is not used' : c.hours == null ? 'no practical capacity yet: its rate waits on it' : null]),
    ]
    const cap = XLSX.utils.aoa_to_sheet(rows)
    format(cap, 4, { 1: '#,##0.00', 4: '#,##0', 6: MONEY, 7: QTY, 8: '#,##0.00', 9: QTY, 10: '#,##0.00' })
    cap['!cols'] = [{ wch: 22 }, { wch: 14 }, { wch: 8 }, { wch: 40 }, { wch: 12 }, { wch: 48 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 12 }, { wch: 14 }, { wch: 48 }]
    XLSX.utils.book_append_sheet(wb, cap, 'Capacity')
  }
  // The summary first.
  wb.SheetNames = ['Summary', ...wb.SheetNames.filter((s) => s !== 'Summary')]
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}

export const costReady = (ws: Workspace, asOf = today()) => ws.products.some((p) => savedOrWhy(p, asOf).res != null)
