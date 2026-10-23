// A should-cost sheet as CSV (V2 Phase 7): one row per line with its source,
// then the sections, cost, margin and price, quoted as RFC 4180 says (a field
// with a comma, a quote or a line break in double quotes, quotes doubled).
// No standard schema exists for a should-cost sheet; this is the sheet as kept.

const field = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
const row = (xs: unknown[]) => xs.map(field).join(',')

export function shouldCostCsv(sheet: any): string {
  const out = [row(['section', 'line', 'quantity', 'unit', 'price', 'amount', 'kg_co2e', 'source'])]
  for (const l of sheet.lines ?? []) out.push(row([l.section, l.name, l.quantity, l.unit, l.price, l.amount, l.kg_co2e, l.source]))
  for (const [k, v] of Object.entries(sheet.by_section ?? {})) out.push(row([k, 'total', '', '', '', v, '', '']))
  out.push(row(['cost', '', '', '', '', sheet.cost, sheet.kg_co2e?.counted ?? '', '']))
  out.push(row(['margin', '', '', '', '', sheet.margin, '', '']))
  out.push(row(['price', '', '', '', '', sheet.price, '', '']))
  return `${out.join('\r\n')}\r\n`
}
