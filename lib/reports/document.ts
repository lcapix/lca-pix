/**
 * V2 sprint, R11: a report held once and shown three ways: on the screen, as a web page and as a PDF. All three are made
 * from the same blocks, so a figure cannot differ between them. `mark` is what every page must say (a draft's).
 */
import { GREEN, INK, makePdf, MUTED, RUST } from './pdf'

export type Block =
  | { kind: 'h'; text: string }
  | { kind: 'p'; text: string; tone?: 'muted' | 'warn' }
  | { kind: 'stats'; items: Array<{ value: string; label: string }>; /** Scores side by side: one plain colour, as none is the headline. */ even?: boolean }
  | { kind: 'kv'; rows: Array<[string, string]> }
  | { kind: 'table'; head: string[]; rows: string[][]; widths: number[]; right?: number[] }
export interface ReportDocument { title: string; eyebrow: string; lede: string; company: string; footer: string; mark: string | null; blocks: Block[] }

export function documentPdf(d: ReportDocument): Promise<Buffer> {
  const pdf = makePdf({ title: d.title, author: d.company, footer: d.footer, mark: d.mark ?? undefined })
  pdf.eyebrow(d.eyebrow)
  pdf.title(d.title)
  pdf.lede(d.lede)
  for (const [n, b] of d.blocks.entries()) {
    if (b.kind === 'h') {
      // A heading and its paragraphs stay together when they are few, so no page holds the last line of them alone.
      const own = d.blocks.slice(n + 1), next = own.findIndex((x) => x.kind !== 'p'), few = own.slice(0, next < 0 ? own.length : next).reduce((a, x) => a + (x.kind === 'p' ? pdf.tall(x.text) : 0), 32)
      const under = own[0]
      pdf.h(b.text, under?.kind === 'table' ? Math.max(100, 40 + pdf.start(under.head, under.rows, under.widths)) : own[0]?.kind === 'p' && few <= 240 ? few : 60)
    } else if (b.kind === 'p') pdf.p(b.text, b.tone ? { colour: b.tone === 'warn' ? RUST : MUTED } : {})
    else if (b.kind === 'stats') pdf.stats(b.items.map((x, n) => ({ ...x, colour: b.even ? INK : n ? RUST : GREEN })))
    else if (b.kind === 'kv') pdf.kv(b.rows)
    else pdf.table(b.head, b.rows, b.widths, { right: b.right })
  }
  return pdf.done()
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
export function documentHtml(d: ReportDocument): string {
  const block = (b: Block): string => {
    if (b.kind === 'h') return `<h2>${esc(b.text)}</h2>`
    if (b.kind === 'p') return `<p${b.tone ? ` class="${b.tone}"` : ''}>${esc(b.text)}</p>`
    if (b.kind === 'stats') return `<div class="stats">${b.items.map((x) => `<div><span class="big">${esc(x.value)}</span><br><span class="muted">${esc(x.label)}</span></div>`).join('')}</div>`
    if (b.kind === 'kv') return `<dl>${b.rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`
    const right = (n: number) => (b.right?.includes(n) ? ' class="r"' : '')
    return `<div class="wide" tabindex="0"><table><thead><tr>${b.head.map((h, n) => `<th scope="col"${right(n)}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${b.rows.map((r) => `<tr>${r.map((c, n) => `<td${right(n)}>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
  }
  // Printed, what is fixed repeats on every page: the mark and the footer do.
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(d.title)}</title><style>
body{font-family:Arial,sans-serif;max-width:900px;margin:0 auto;padding:0 16px 48px;color:#1d2a22;font-size:14px;overflow-wrap:anywhere}h1{font-size:22px}h2{font-size:16px;border-bottom:1px solid #cfd8d2;padding-bottom:4px;margin-top:28px}
.wide{overflow-x:auto}table{border-collapse:collapse;width:100%;min-width:560px;font-size:12px;overflow-wrap:break-word}th,td{border-bottom:1px solid #e3e8e5;padding:4px 6px;text-align:left;vertical-align:top}.r{text-align:right}dl{display:grid;grid-template-columns:minmax(90px,160px) 1fr;gap:6px 12px;font-size:13px}dt{font-weight:bold}dd{margin:0}
.big{font-size:24px;font-weight:bold}.stats{display:flex;flex-wrap:wrap;gap:12px 32px}.muted{color:#5b6b61;font-size:12px}.warn,.mark{color:#a0522d}.mark{position:sticky;top:0;background:#fff;padding:8px 0;font-weight:bold;border-bottom:1px solid #cfd8d2}.foot{display:none}
@media print{thead{display:table-header-group}tr{break-inside:avoid}.mark{position:fixed;top:0;left:0;right:0}.foot{display:block;position:fixed;bottom:0;left:0;font-size:9px;color:#5b6b61}body{padding-top:36px}@page{margin:14mm 12mm}}
</style></head><body>
${d.mark ? `<div class="mark">${esc(d.mark)}</div>` : ''}<p class="muted">${esc(d.eyebrow)}</p><h1>${esc(d.title)}</h1><p class="muted">${esc(d.lede)}</p>
${d.blocks.map(block).join('\n')}
<div class="foot">${esc(d.footer)}</div></body></html>`
}
