'use client'

// V2 sprint, R11: a report read on the page before it is exported: the data quality ratings, the ISO 14067 report and the
// EPD draft. What is shown is the same blocks the web page and the PDF are made from (lib/reports/document.ts).
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { TextBox } from './side-form'
import { Problem, Table, ws } from './ws'

type Words = { contact: string; purpose: string }

export const PREVIEWED = ['quality', 'iso14067', 'epd']

export function ReportPreview({ id }: { id: string }) {
  const [kind, product] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)]
  // R11b: the two things only a person knows. The boxes start with what is saved with the product.
  const [typed, setTyped] = useState<Words | null>(null)
  const [out, setOut] = useState<any>(null)
  const [sent, setSent] = useState('')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const card = useRef<HTMLDivElement>(null)
  const load = useCallback(async (words: string) => {
    setBusy(true)
    try {
      const r = await ws.get(`/reports/${kind}/${product}?${words}`)
      setOut(r); setSent(words); setError(null)
      if (r.words) setTyped((t) => t ?? { contact: r.words.contact, purpose: r.words.purpose })
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }, [kind, product])
  const save = async () => {
    setBusy(true)
    try { const { words } = await ws.post(`/products/${product}/report-words`, { ...typed, rev: out.words.rev }); setTyped({ contact: words.contact, purpose: words.purpose }); await load('') } catch (e: any) { setError(e.message); setBusy(false) }
  }
  useEffect(() => { load('') ; card.current?.scrollIntoView({ block: 'start' }) }, [load])
  const words = typed ? `contact=${encodeURIComponent(typed.contact.trim())}&purpose=${encodeURIComponent(typed.purpose.trim())}` : ''
  const saved = !typed || !out?.words || (typed.contact.trim() === out.words.contact && typed.purpose.trim() === out.words.purpose)
  const get = (format: string) => ws.download(`/reports/${kind}/${product}?format=${format}${sent ? `&${sent}` : ''}`, `${product}-${kind === 'epd' ? 'epd-draft' : kind === 'quality' ? 'data-quality' : 'footprint-iso14067'}.${format}`).catch((e) => setError(e.message))
  const d = out?.document
  return (
    <div ref={card} className="ds-card ds-card-pad ds-headed" data-testid="report-preview" style={{ scrollMarginTop: 120, minWidth: 0 }}>
      <h2 className="ds-sec-title ds-headed-title" style={{ overflowWrap: 'anywhere' }}>{d?.title ?? 'Preview'}</h2>
      <Problem error={error} onClose={() => setError(null)} />
      {!d && busy ? <p role="status" style={{ fontSize: 13 }}>Working it out.</p> : null}
      {kind === 'iso14067' && d && typed && (
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', alignItems: 'start', marginBottom: 12 }}>
          <TextBox label="Who to ask about it" value={typed.contact} onChange={(v) => setTyped({ ...typed, contact: v })} hint="A name or a team, and how to reach them." />
          <TextBox label="Why it was made, and for whom" value={typed.purpose} onChange={(v) => setTyped({ ...typed, purpose: v })} hint="It goes into the report, as the contact does." />
          <div style={{ paddingTop: 19, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button busy={busy} disabled={saved && !sent} onClick={() => (saved ? load('') : save())}>{saved && sent ? 'Use what is saved' : 'Save for this product'}</Button>
            <Button disabled={busy || saved || words === sent} onClick={() => load(words)}>Use only this time</Button>
          </div>
        </div>
      )}
      {d && (
        <>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '0 0 12px' }}>
            <Button variant="primary" onClick={() => get('pdf')}>Download PDF</Button>
            <Button onClick={() => get('html')}>Open as a web page</Button>
          </div>
          {out.notStated?.some((x: any) => x.fix) ? (
            <p style={{ fontSize: 13 }} data-testid="report-fixes">You can fill in some of what is not stated: {out.notStated.filter((x: any) => x.fix).map((x: any, n: number) => <span key={x.id}>{n ? ', ' : ''}<Link className="ds-link" href={x.fix.href}>{x.fix.label}</Link></span>)}.</p>
          ) : null}
          <Blocks d={d} />
        </>
      )}
    </div>
  )
}

function Blocks({ d }: { d: any }) {
  return (
    <div data-testid="report-blocks" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
      {d.mark ? <p style={{ fontWeight: 600, margin: '0 0 8px' }} data-testid="report-mark">{d.mark}</p> : null}
      <p style={{ fontSize: 13, color: 'var(--ds-text-2)', margin: '0 0 12px' }}>{d.lede}</p>
      {d.blocks.map((b: any, n: number) => b.kind === 'h' ? <h3 key={n} className="ds-sub-title" style={{ marginTop: 18 }}>{b.text}</h3>
        : b.kind === 'p' ? <p key={n} style={{ fontSize: 13, margin: '6px 0', color: b.tone === 'muted' ? 'var(--ds-text-2)' : undefined, fontWeight: b.tone === 'warn' ? 600 : undefined }}>{b.text}</p>
        : b.kind === 'stats' ? <div key={n} className="ds-stats">{b.items.map((x: any) => <span key={x.label} className="ds-stat"><span style={{ fontSize: 24, fontWeight: 700 }}>{x.value}</span><span className="ds-stat-label">{x.label}</span></span>)}</div>
        : b.kind === 'kv' ? <dl key={n} style={{ display: 'grid', gridTemplateColumns: 'minmax(80px, 160px) minmax(0, 1fr)', gap: '6px 12px', fontSize: 13, margin: '6px 0' }}>{b.rows.flatMap(([k, v]: string[]) => [<dt key={k} style={{ fontWeight: 600 }}>{k}</dt>, <dd key={`${k}-v`} style={{ margin: 0 }}>{v}</dd>])}</dl>
        : <Table key={n} tight head={b.head} rows={b.rows.map((r: string[]) => r.map((c, i) => <span key={i} style={{ display: 'block', minWidth: b.widths[i] >= 170 ? 220 : b.widths[i] >= 100 ? 130 : 0, textAlign: b.right?.includes(i) ? 'right' : undefined, whiteSpace: b.right?.includes(i) ? 'nowrap' : undefined }}>{c}</span>))} />)}
    </div>
  )
}
