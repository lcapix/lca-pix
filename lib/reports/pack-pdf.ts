/**
 * R4 (doc 14): the retailer and CDP pack as a PDF, for the customer who asked for the plant's carbon: the year's scope 1
 * and 2, the figures a CDP supply-chain request asks for, energy by carrier, intensity, water and waste, the scope 1 and 2
 * lines with their bills, and scope 3 category by category. Every figure as the pack's HTML and the Reports screen show
 * it (tonnes to three places).
 */
import Decimal from 'decimal.js'
import type { PackReady } from './pack'
import { GREEN, MUTED, RUST, makePdf, num } from './pdf'

const per = (v: string | null) => (v == null ? '' : new Decimal(v).toSignificantDigits(6).toFixed())

export function packPdf(p: PackReady): Promise<Buffer> {
  const pdf = makePdf({ title: `${p.company}: carbon for ${p.year}`, author: p.company, footer: `${p.company}: carbon for ${p.year}, retailer and CDP pack` })
  pdf.eyebrow(`Site carbon · GHG Protocol Corporate Standard · ${p.year} · not verified`)
  pdf.title(`${p.company}: carbon for ${p.year}`)
  pdf.lede(`${p.site}; ${p.period.said}. Made by LCAPIX from the site's own bills; every figure names the bills and file rows it came from.`)
  const [s1, s2l, s2m] = p.scopes
  pdf.stats([
    { value: p.retailer.scope1And2.t ? `${num(p.retailer.scope1And2.t, 3)} t CO₂e` : 'not counted', label: 'scope 1 and 2 (location-based)' },
    { value: `${num(p.energy.totalMWh, 1)} MWh`, label: 'energy used', colour: RUST },
    { value: p.intensity.kgPerUnit ? `${num(p.intensity.kgPerUnit, 3)} kg CO₂e` : 'not given', label: p.intensity.kgPerUnit ? `per ${p.intensity.unit === 'units' ? 'unit' : p.intensity.unit} made` : 'intensity per unit made', colour: GREEN },
  ])
  if (p.checks.length) pdf.p(p.checks.map((c) => `${c.verdict === 'fails' ? 'Not ready' : 'Note'}: ${c.said}`).join('\n'), { colour: MUTED })
  pdf.h('1. For a CDP supply-chain request')
  pdf.table(['Figure', 'Value', 'Why'], (p.cdp.figures as Array<{ name: string; value: string; why?: string | null }>).map((f) => [f.name, f.value, f.why ?? '']), [120, 220, 160])
  pdf.p('Customer allocations', { size: 9 })
  if (p.cdp.allocations.rows.length) pdf.table(['Customer', 't CO₂e', 'How'], p.cdp.allocations.rows.map((r) => [r.customer, num(r.t, 3), r.how]), [150, 70, 280], { right: [1] })
  else pdf.p(`Not yet: needs ${p.cdp.allocations.needs.join('; and ')}.`)
  for (const b of p.cdp.allocations.basis) pdf.p(`${b}.`, { colour: MUTED, size: 8 })
  pdf.h("2. For a retailer's supplier programme")
  pdf.p(`${p.retailer.scope1And2.t ? `${num(p.retailer.scope1And2.t, 3)} t CO₂e` : 'Not counted'}: ${p.retailer.scope1And2.said}.`)
  pdf.p(`${p.retailer.avoidedTPerYear ? `${num(p.retailer.avoidedTPerYear, 3)} t CO₂e avoided a year: ` : ''}${p.retailer.avoidedSaid}.`)
  if (p.retailer.projects.length) pdf.table(['Cut', 'Status', 't CO₂e avoided a year', 'How', 'Cost $'], p.retailer.projects.map((x) => [`${x.number != null ? `${x.number}. ` : ''}${x.name}`, x.status, num(x.tPerYear, 3), x.how, x.cost == null ? 'not given' : num(x.cost, 2)]), [130, 55, 70, 190, 55], { right: [2, 4] })
  pdf.h('3. Energy, water and waste')
  pdf.table(['Carrier', 'Quantity', 'Unit', 'MWh'], [...p.energy.rows.map((r) => [r.carrier, num(r.quantity, r.unit === 'kWh' ? 0 : 3), r.unit, num(r.mwh, 1)]), ['Total', '', '', num(p.energy.totalMWh, 1)]], [200, 120, 80, 100], { right: [1, 3], bold: (i) => i === p.energy.rows.length })
  pdf.kv([
    ['Renewable', p.energy.renewable],
    ['Intensity', p.intensity.kgPerUnit ? `${num(p.intensity.kgPerUnit, 3)} kg CO₂e per ${p.intensity.unit === 'units' ? 'unit' : p.intensity.unit}: ${p.intensity.said}` : p.intensity.said],
    ['Water', p.water],
    ['Waste', p.waste],
  ])
  pdf.h('4. Scope 1 and 2, line by line')
  for (const s of [s1, s2l, s2m]) {
    pdf.p(`${s.label}: ${s.t ? `${num(s.t, 3)} t ${s.gas}` : 'not counted'}`, { size: 10 })
    if (s.note) pdf.p(s.note, { colour: MUTED, size: 8 })
    if (s.lines.length) pdf.table(['What', 'Quantity', 'Unit', 'kg per unit', 'Tonnes', 'Factor source', 'From'], s.lines.map((l) => [l.what, num(l.quantity, 3), l.unit, per(l.kgPerUnit), num(l.t, 3), l.source, l.from]), [70, 60, 35, 50, 50, 130, 105], { right: [1, 3, 4], size: 7 })
  }
  pdf.h('5. Scope 3, category by category')
  pdf.p(`${p.scope3Summary.said}.`)
  pdf.table(['Category', 'Counted', 't CO₂e', 'What it came from, or why it is left out'], p.scope3.map((r) => [`${r.n}. ${r.name}`, r.counted ? 'yes' : 'no', r.t ? num(r.t, 3) : '', r.said]), [130, 45, 55, 270], { right: [2], size: 7 })
  return pdf.done()
}
