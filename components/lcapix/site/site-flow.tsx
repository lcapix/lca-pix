'use client'

// The Plant map's overview of the site (lib/plant/flow.ts): what comes in on the left, the site in the middle (its
// lines with their work centres, the site's rest of overheads, materials), what goes out on the right. Bands are as
// wide as what they carry. Click a box for what makes it up; a work centre also opens its place below.

import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import { Button, Segmented } from '@/components/lcapix/ds'
import { Table, usd } from '@/components/lcapix/workspace/ws'
import type { FlowMode, FlowNode, FlowView } from '@/lib/plant/flow'

const W = 1120
const COL = { in: { x: 0, w: 220 }, site: { x: 332, w: 400 }, out: { x: 852, w: 268 } } as const
const FRAME = { x: 300, w: 464 }
const GAP = 14
const BAND = 300 // px the left column's whole total is drawn as
const COLOUR: Record<string, string> = {
  'in:people': '#4a7fb5', 'in:overhead': '#8b8f99', 'in:energy': '#d9922e', 'in:materials': '#4f8a5b', 'in:notPlaced': '#b5523b',
  'in:stream:electricity': '#d9922e', 'in:stream:natural gas': '#b8673a', rest: '#8b8f99', materials: '#4f8a5b',
}
const colourOf = (id: string) => COLOUR[id] ?? (id.startsWith('in:load:') ? '#7a5ea8' : id.startsWith('in:stream:') ? '#c08a3e' : id.startsWith('centre:') ? '#5f7488' : '#8b8f99')

const tonnes = (kg: string) => {
  const n = Number(kg)
  return Math.abs(n) >= 1000 ? `${(n / 1000).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} t CO2e` : `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })} kg CO2e`
}
const dollars = (v: string) => `$${Math.round(Number(v)).toLocaleString('en-US')}`
const exact = (v: string, mode: FlowMode) => (mode === 'cost' ? usd(v) : `${Number(v).toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} kg CO2e`)
const shown = (v: string, mode: FlowMode) => (mode === 'cost' ? dollars(v) : tonnes(v))
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const short = (v: string, mode: FlowMode) => {
  const n = Number(v)
  if (mode === 'carbon') return tonnes(v).replace(' CO2e', '')
  return Math.abs(n) >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : Math.abs(n) >= 1e3 ? `$${Math.round(n / 1e3)}k` : `$${Math.round(n)}`
}
/** The lines a box lists inside it (the rest are a click away). */
const LISTED = 4
const listable = (n: FlowNode) => n.kind === 'rest' || n.kind === 'materials' || n.kind === 'group'
const listed = (n: FlowNode) => (listable(n) ? n.lines.filter((l) => l.value !== '').slice(0, LISTED) : [])
const more = (n: FlowNode) => (listable(n) ? Math.max(0, n.lines.filter((l) => l.value !== '').length - LISTED) : 0)

interface Box { n: FlowNode; x: number; y: number; w: number; h: number }
interface Frame { label: string; x: number; y: number; w: number; h: number }

function layout(view: FlowView) {
  const total = Number(view.total) || 1
  const scale = BAND / total
  const thick = (v: string) => Math.max(1.5, Number(v) * scale)
  const bandIn = (id: string) => view.links.filter((l) => l.to === id).reduce((a, l) => a + thick(l.value), 0)
  const bandOut = (id: string) => view.links.filter((l) => l.from === id).reduce((a, l) => a + thick(l.value), 0)
  const textH = (n: FlowNode) => 22 + (2 + Math.min(n.facts.length, 3) + (n.noEnergy ? 1 : 0)) * 16 + (listed(n).length + (more(n) ? 1 : 0)) * 15
  const height = (n: FlowNode) => Math.max(textH(n), Math.max(bandIn(n.id), bandOut(n.id)) + 16)

  const boxes = new Map<string, Box>()
  const frames: Frame[] = []
  const stack = (nodes: FlowNode[], col: keyof typeof COL, top: number) => {
    let y = top
    for (const n of nodes) { const h = height(n); boxes.set(n.id, { n, x: COL[col].x, y, w: COL[col].w, h }); y += h + GAP }
    return y
  }
  const inBottom = stack(view.nodes.filter((n) => n.column === 'in'), 'in', 36)
  // The site: each line's work centres in a frame of their own, then the centres with no line, the rest, materials.
  let y = 70
  const site = view.nodes.filter((n) => n.column === 'site')
  const centres = site.filter((n) => n.kind === 'centre')
  const lines = [...new Set(centres.map((n) => n.within ?? ''))]
  for (const line of lines) {
    const inside = centres.filter((n) => (n.within ?? '') === line)
    if (line) {
      const top = y
      const end = stack(inside.map((n) => n), 'site', y + 28)
      frames.push({ label: line, x: COL.site.x - 12, y: top, w: COL.site.w + 24, h: end - top - GAP + 12 })
      y = end + 4
    } else y = stack(inside, 'site', y)
  }
  y = stack(site.filter((n) => n.kind !== 'centre'), 'site', y)
  const siteBottom = y
  const outBottom = stack(view.nodes.filter((n) => n.column === 'out'), 'out', 36)
  const H = Math.max(inBottom, siteBottom + 16, outBottom) + 12

  // Ports: each box's bands stacked in the order of the boxes they come from or go to, centred on the box.
  const centreY = (id: string) => { const b = boxes.get(id); return b ? b.y + b.h / 2 : 0 }
  const paths: Array<{ d: string; colour: string; from: string; to: string; value: string }> = []
  const outAt = new Map<string, number>(), inAt = new Map<string, number>()
  for (const [id, b] of boxes) { outAt.set(id, b.y + (b.h - bandOut(id)) / 2); inAt.set(id, b.y + (b.h - bandIn(id)) / 2) }
  const ordered = [...view.links].sort((a, b) => centreY(a.from) - centreY(b.from) || centreY(a.to) - centreY(b.to))
  const outOrder = [...view.links].sort((a, b) => centreY(a.to) - centreY(b.to))
  const outY = new Map<typeof view.links[number], number>()
  for (const l of outOrder) { const t = thick(l.value); const y0 = outAt.get(l.from) ?? 0; outY.set(l, y0 + t / 2); outAt.set(l.from, y0 + t) }
  for (const l of ordered) {
    const a = boxes.get(l.from), b = boxes.get(l.to)
    if (!a || !b) continue
    const t = thick(l.value)
    const y1 = outY.get(l) ?? 0
    const y0 = inAt.get(l.to) ?? 0
    const y2 = y0 + t / 2
    inAt.set(l.to, y0 + t)
    // A ribbon (two curves, filled), not a thick stroke: a wide band keeps its width through the bend.
    const x1 = a.x + a.w, x2 = b.x, cx = (x1 + x2) / 2, h = t / 2
    paths.push({ d: `M${x1},${y1 - h} C${cx},${y1 - h} ${cx},${y2 - h} ${x2},${y2 - h} L${x2},${y2 + h} C${cx},${y2 + h} ${cx},${y1 + h} ${x1},${y1 + h} Z`, colour: colourOf(l.group), from: l.from, to: l.to, value: l.value })
  }
  return { boxes: [...boxes.values()], frames, paths, H, siteBottom }
}

export function SiteFlow({ cost, carbon, onPlace, mode: given, onMode }: {
  cost: FlowView | null; carbon: FlowView | null; onPlace: (placeId: string) => void
  /** Cost or carbon, when the page holds one switch for this overview and the tier map; else the overview keeps its own. */
  mode?: FlowMode; onMode?: (m: FlowMode) => void
}) {
  const [own, setOwn] = useState<FlowMode>(cost ? 'cost' : 'carbon')
  const mode = given ?? own
  const [picked, setPicked] = useState<string | null>(null)
  // A switch from either view closes the box that was open.
  useEffect(() => { setPicked(null) }, [mode])
  const view = mode === 'cost' ? cost ?? carbon : carbon ?? cost
  const drawn = useMemo(() => (view ? layout(view) : null), [view])
  if (!view || !drawn) return null
  const m = view.mode
  const sel = picked ? view.nodes.find((n) => n.id === picked) ?? null : null
  const lit = (id: string) => !picked || picked === id
  const pick = (n: FlowNode) => setPicked((p) => (p === n.id ? null : n.id))
  const key = (n: FlowNode) => (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(n) } }
  const open = (placeId: string) => { onPlace(placeId); setTimeout(() => document.querySelector('[data-testid="place-edit"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50) }

  return (
    <section className="ds-card ds-card-pad" style={{ marginBottom: 16 }} data-testid="site-flow" aria-labelledby="site-flow-title">
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 6 }}>
        <h2 id="site-flow-title" style={{ fontSize: 15, margin: 0 }}>{view.site} in {view.year ?? 'the year'}</h2>
        {cost && carbon && <Segmented<FlowMode> label="Show" value={mode} onChange={(v) => (onMode ? onMode(v) : setOwn(v))} options={[{ value: 'cost', label: 'Cost' }, { value: 'carbon', label: 'Carbon' }]} />}
        <span style={{ fontSize: 12, color: view.tied ? 'var(--ds-text-2)' : 'var(--ds-warn-ink, #9a5b00)' }} data-testid="site-flow-said">
          {view.tied ? (m === 'cost' ? `${usd(view.total)} in, every dollar to where it went.` : `${tonnes(view.total)}: this site's energy and waste.`) : `Does not add up yet: ${view.off[0]}`}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${drawn.H}`} width="100%" role="group" aria-label={`What comes into ${view.site}, where it goes, and what goes out`} style={{ display: 'block', fontFamily: 'inherit' }}>
        <text x={COL.in.x} y={22} fontSize={12} fontWeight={600} fill="var(--ds-text-2)">Comes in</text>
        <text x={COL.out.x} y={22} fontSize={12} fontWeight={600} fill="var(--ds-text-2)">Goes out</text>
        <rect x={FRAME.x} y={34} width={FRAME.w} height={drawn.siteBottom - 22} rx={14} fill="var(--ds-surface-2, #f6f7f5)" stroke="var(--ds-border, #d9dde3)" />
        <text x={FRAME.x + 16} y={56} fontSize={13} fontWeight={700} fill="var(--ds-ink, #1d2a22)">{view.site}</text>
        {drawn.frames.map((f) => (
          <g key={f.label}>
            <rect x={f.x} y={f.y} width={f.w} height={f.h} rx={10} fill="none" stroke="var(--ds-line-strong, #b9c0c8)" strokeDasharray="5 4" />
            <text x={f.x + 12} y={f.y + 18} fontSize={11} fontWeight={600} fill="var(--ds-text-2)">{f.label}</text>
          </g>
        ))}
        {drawn.paths.map((p, i) => (
          <path key={i} d={p.d} fill={p.colour} stroke="none" fillOpacity={picked ? (lit(p.from) || lit(p.to) ? 0.55 : 0.08) : 0.32}>
            <title>{`${view.nodes.find((n) => n.id === p.from)?.label} to ${view.nodes.find((n) => n.id === p.to)?.label}: ${exact(p.value, m)}`}</title>
          </path>
        ))}
        {drawn.boxes.map(({ n, x, y, w, h }) => {
          const facts = n.facts.slice(0, 3)
          const ls = listed(n)
          const lsTop = y + 51 + (facts.length + (n.noEnergy ? 1 : 0)) * 16 - 2
          return (
            <g key={n.id} role="button" tabIndex={0} aria-pressed={picked === n.id} aria-label={`${n.label}: ${shown(n.value, m)}`} onClick={() => pick(n)} onKeyDown={key(n)} style={{ cursor: 'pointer', outline: 'none' }} data-testid="site-flow-box" data-kind={n.kind}>
              <title>{`${n.label}: ${exact(n.value, m)}`}</title>
              <rect x={x} y={y} width={w} height={h} rx={8} fill="var(--ds-surface, #fff)" stroke={picked === n.id ? 'var(--ds-green-ink, #1f6b45)' : 'var(--ds-border, #d9dde3)'} strokeWidth={picked === n.id ? 2 : 1} />
              <rect x={x} y={y} width={4} height={h} rx={2} fill={n.column === 'in' ? colourOf(n.id) : n.kind === 'centre' ? '#5f7488' : n.kind === 'product' ? 'var(--ds-tier-product, #2f7d5b)' : '#8b8f99'} />
              <text x={x + 12} y={y + 18} fontSize={12} fontWeight={600} fill="var(--ds-ink, #1d2a22)">{clip(n.label, n.column === 'out' ? 36 : 32)}</text>
              <text x={x + 12} y={y + 35} fontSize={12} fill="var(--ds-ink, #1d2a22)">
                {n.noEnergy && Number(n.value) === 0 && m === 'carbon' ? 'none counted' : shown(n.value, m)}
                {n.share != null && !(n.noEnergy && Number(n.value) === 0) ? <tspan fill="var(--ds-text-3, #7a8088)">{`  ${n.share}%`}</tspan> : null}
              </text>
              {facts.map((f, i) => <text key={i} x={x + 12} y={y + 51 + i * 16} fontSize={11} fill="var(--ds-text-2, #5b636b)">{clip(f, n.column === 'site' ? 60 : 42)}</text>)}
              {n.noEnergy && (
                <text x={x + 12} y={y + 51 + facts.length * 16} fontSize={11} fill="var(--ds-rust, #b5523b)">
                  No energy measured here{n.placeId ? <tspan dx={8} fontWeight={600} textDecoration="underline" onClick={(e) => { e.stopPropagation(); open(n.placeId!) }}>{'Add energy'}</tspan> : null}
                </text>
              )}
              {ls.map((l, i) => (
                <g key={`l${i}`}>
                  <text x={x + 12} y={lsTop + i * 15} fontSize={11} fill={l.gap ? 'var(--ds-rust, #b5523b)' : 'var(--ds-text-2, #5b636b)'}>{clip(l.name, n.column === 'site' ? 44 : 22)}</text>
                  <text x={x + w - 10} y={lsTop + i * 15} fontSize={11} textAnchor="end" fill={l.gap ? 'var(--ds-rust, #b5523b)' : 'var(--ds-text-2, #5b636b)'}>{short(l.value, m)}</text>
                </g>
              ))}
              {more(n) > 0 && <text x={x + 12} y={lsTop + ls.length * 15} fontSize={11} fill="var(--ds-text-3, #7a8088)">{`and ${more(n)} more`}</text>}
            </g>
          )
        })}
      </svg>
      {(view.aside.length > 0 || view.aside_said) && (
        <p style={{ fontSize: 12, color: 'var(--ds-text-2)', margin: '6px 0 0' }}>
          {view.aside.length ? `${view.aside_said}: ${view.aside.map((a) => `${a.name} ${usd(a.value)}`).join(', ')}.` : view.aside_said}
        </p>
      )}
      {sel && (
        <div style={{ marginTop: 10 }} data-testid="site-flow-detail">
          <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 13 }}>{sel.label}</strong>
            <span style={{ fontSize: 13 }}>{exact(sel.value, m)}</span>
            {sel.facts.length > 0 && <span style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>{sel.facts.join(' · ')}</span>}
            {sel.placeId && <Button size="small" variant="secondary" onClick={() => open(sel.placeId!)}>Open {sel.label}</Button>}
          </div>
          {sel.lines.length > 0 && (
            <Table head={[m === 'cost' ? 'Line' : 'Load', m === 'cost' ? 'Dollars' : 'kg CO2e']} rows={sel.lines.map((l) => [l.gap ? <span key="g" style={{ color: 'var(--ds-rust, #b5523b)' }}>{l.name}</span> : l.name, l.value === '' ? '' : exact(l.value, m)])} />
          )}
        </div>
      )}
    </section>
  )
}
