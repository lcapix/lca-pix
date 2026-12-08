/**
 * The retailer and CDP pack as files a plant hands over (Stage 6): an HTML page to print or send, and a CSV with one
 * row per figure and per line behind it, so a customer's analyst can check each tonne against its bills and rows.
 */
import Decimal from 'decimal.js'
import type { PackReady as Ready } from './pack'

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const n = (v: string | null | undefined, dp?: number) => (v == null || v === '' ? '' : Number(v).toLocaleString('en-US', dp == null ? { maximumFractionDigits: 3 } : { minimumFractionDigits: dp, maximumFractionDigits: dp }))
const per = (v: string | null) => (v == null ? '' : new Decimal(v).toSignificantDigits(6).toFixed())

export function packHtml(p: Ready): string {
  const table = (head: string[], rows: unknown[][]) => `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  const scopes = p.scopes.map((s) => `<h3>${esc(s.label)}: ${s.t ? `${esc(n(s.t, 3))} t ${s.gas}` : 'not counted'}</h3>${s.note ? `<p class="muted">${esc(s.note)}</p>` : ''}${s.lines.length ? table(['What', 'Quantity', 'Unit', 'kg per unit', 'Tonnes', 'Gas', 'Factor source', 'From'], s.lines.map((l) => [l.what, n(l.quantity), l.unit, per(l.kgPerUnit), n(l.t, 3), l.gas, l.source, l.from])) : ''}`).join('')
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(p.company)}: carbon ${p.year}</title><style>
body{font-family:Arial,sans-serif;max-width:960px;margin:24px auto;padding:0 16px;color:#1d2a22}h1{font-size:22px}h2{font-size:16px;border-bottom:1px solid #cfd8d2;padding-bottom:4px;margin-top:28px}h3{font-size:14px;margin:18px 0 6px}
table{border-collapse:collapse;width:100%;font-size:12px}th,td{border-bottom:1px solid #e3e8e5;padding:4px 6px;text-align:left;vertical-align:top}.big{font-size:26px;font-weight:bold}.muted{color:#5b6b61;font-size:12px}
</style></head><body>
<h1>${esc(p.company)}: carbon for ${p.year}</h1>
<p class="muted">${esc(p.site)}; ${esc(p.period.said)}. Made by LCAPIX from the site's own bills; every figure below names the bills and file rows it came from.</p>
${p.checks.length ? `<p>${p.checks.map((c) => `${c.verdict === 'fails' ? 'Not ready' : 'Note'}: ${esc(c.said)}`).join('<br>')}</p>` : ''}
<h2>1. For a retailer's supplier programme</h2>
<p><span class="big">${p.retailer.scope1And2.t ? `${esc(n(p.retailer.scope1And2.t, 3))} t CO2e` : 'not counted'}</span> ${esc(p.retailer.scope1And2.said)}</p>
<p>${p.retailer.avoidedTPerYear ? `<span class="big">${esc(n(p.retailer.avoidedTPerYear, 3))} t CO2e avoided a year</span> ` : ''}${esc(p.retailer.avoidedSaid)}</p>
${p.retailer.projects.length ? table(['Cut', 'Status', 't CO2e avoided a year', 'How', 'Cost $', 'From', 'Words from'], p.retailer.projects.map((x) => [`${x.number != null ? `${x.number}. ` : ''}${x.name}`, x.status, n(x.tPerYear, 3), x.how, x.cost == null ? 'not given' : n(x.cost, 2), x.source, x.nameSource ?? ''])) : ''}
<h2>2. For a CDP supply-chain request</h2>
${table(['Figure', 'Value', 'Why'], p.cdp.figures.map((f: any) => [f.name, f.value, f.why ?? '']))}
<h3>Customer allocations</h3>
${p.cdp.allocations.rows.length ? table(['Customer', 't CO2e', 'How'], p.cdp.allocations.rows.map((r) => [r.customer, n(r.t, 3), r.how])) : `<p>Not yet: needs ${esc(p.cdp.allocations.needs.join('; and '))}.</p>`}${p.cdp.allocations.basis.map((b) => `<p class="muted">${esc(b)}.</p>`).join('')}
<h2>3. Scope 1 and 2, line by line</h2>${scopes}
<h2>4. Scope 3, category by category</h2>
<p>${esc(p.scope3Summary.said)}.</p>
${table(['Category', 'Counted', 't CO2e', 'What it came from, or why it is left out'], p.scope3.map((r) => [`${r.n}. ${r.name}`, r.counted ? 'yes' : 'no', r.t ? n(r.t, 3) : '', r.said]))}
</body></html>`
}

export function packCsv(p: Ready): string {
  const q = (s: unknown) => { const t = String(s ?? ''); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t }
  const rows: unknown[][] = [['section', 'figure', 'what', 'quantity', 'unit', 'kg_per_unit', 'tonnes', 'gas', 'source', 'from']]
  for (const s of p.scopes) {
    rows.push(['scope', s.label, 'total', '', '', '', s.t ?? 'not counted', s.gas, '', s.note ?? ''])
    for (const l of s.lines) rows.push(['scope', s.label, l.what, l.quantity, l.unit, per(l.kgPerUnit), l.t, l.gas, l.source, l.from])
  }
  rows.push(['retailer', 'scope 1 and 2', 'total', '', '', '', p.retailer.scope1And2.t ?? 'not counted', 'CO2e', '', p.retailer.scope1And2.said])
  rows.push(['retailer', 'projects avoided a year', 'total', '', '', '', p.retailer.avoidedTPerYear ?? 'none', 'CO2e', '', p.retailer.avoidedSaid])
  for (const x of p.retailer.projects) rows.push(['retailer', 'project avoided a year', x.name, '', '', '', x.tPerYear, 'CO2e', x.source, `${x.status}; ${x.how}`])
  for (const f of p.cdp.figures as any[]) rows.push(['cdp', f.name, '', '', '', '', '', '', '', [f.value, f.why].filter(Boolean).join('; ')])
  for (const r of p.scope3) rows.push(['scope 3', `${r.n}. ${r.name}`, r.counted ? 'counted' : 'left out', '', '', '', r.t ?? '', r.t ? 'CO2e' : '', '', r.said])
  return rows.map((r) => r.map(q).join(',')).join('\n') + '\n'
}
