'use client'

// The plant drawing (TREE-3): the energy on the site's bills flowing into the site on the left, the site's lines as
// lanes with their stages, operations and tasks in the order the files print them, and the products made on the
// right, each joined to the lines that serve it. A draft is dashed until a person accepts it. Every figure is the
// engine's (lib/agent/drawing.ts); the agent only proposed where each name goes.

import type { Drawing, DrawnPlace, Look } from '@/lib/agent/drawing'
import { usd } from '@/components/lcapix/workspace/ws'

const W = 1000
const STREAM_X = 0, STREAM_W = 172
const SITE_X = 204, SITE_W = 560
const LINE_X = SITE_X + 16, LINE_W = 150
const CHIP_X0 = LINE_X + LINE_W + 18, CHIP_X1 = SITE_X + SITE_W - 14
const PROD_X = 800, PROD_W = W - PROD_X
const TOP = 34, CHIP_H = 26, CHIP_GAP = 8, LANE_PAD = 10, BOX_H = 46, BOX_GAP = 12

const TIER_COLOUR: Record<string, string> = {
  line: 'var(--ds-tier-machine)', stage: 'var(--ds-tier-subprocess)', operation: 'var(--ds-tier-operation)', task: 'var(--ds-tier-task)',
  product: 'var(--ds-tier-product)', energy: 'var(--ds-warn)',
}
const TIER_WORD: Record<string, string> = { line: 'line', stage: 'stage', operation: 'operation', task: 'task' }
const dash = (look: Look) => (look === 'draft' ? '5 4' : undefined)
/** About how wide a label is at 12px (the drawing wraps chips by it; nothing is cut). */
const textW = (s: string, px = 12) => Math.ceil(s.length * px * 0.56)
const clip = (s: string, w: number, px = 12) => (textW(s, px) <= w ? s : `${s.slice(0, Math.max(1, Math.floor(w / (px * 0.56)) - 1))}…`)

interface ChipAt { p: DrawnPlace; x: number; y: number; w: number }
interface LaneAt { line: DrawnPlace; y: number; h: number; chips: ChipAt[] }

/** Lanes stacked down the site, each line's places wrapping left to right in the files' order. */
function layLanes(d: Drawing): { lanes: LaneAt[]; bottom: number } {
  let y = TOP + 30
  const lanes = d.lanes.map((lane) => {
    const chips: ChipAt[] = []
    let x = CHIP_X0, row = 0
    for (const p of lane.inside) {
      const w = Math.min(CHIP_X1 - CHIP_X0, textW(p.name) + 22 + (p.depth > 1 ? 10 : 0))
      if (x + w > CHIP_X1 && x > CHIP_X0) { row++; x = CHIP_X0 }
      chips.push({ p, x, y: y + LANE_PAD + row * (CHIP_H + CHIP_GAP), w })
      x += w + CHIP_GAP
    }
    const rows = lane.inside.length ? row + 1 : 1
    const h = Math.max(BOX_H, rows * CHIP_H + (rows - 1) * CHIP_GAP) + LANE_PAD * 2
    const at = { line: lane.line, y, h, chips }
    y += h + BOX_GAP
    return at
  })
  return { lanes, bottom: y }
}

export function PlantDrawing({ drawing: d, onPick, picked }: { drawing: Drawing; onPick?: (id: number) => void; picked?: number | null }) {
  const { lanes, bottom } = layLanes(d)
  const siteBottom = Math.max(bottom + (lanes.length ? 0 : 60), TOP + 30 + BOX_H + 40)
  const streamY = (i: number) => TOP + 30 + i * (BOX_H + BOX_GAP)
  const prodY = (i: number) => TOP + 30 + i * (BOX_H + 22 + BOX_GAP)
  const H = Math.max(siteBottom, streamY(d.streams.length), prodY(d.products.length)) + 16
  const siteMid = (TOP + siteBottom) / 2
  const laneOf = new Map<number, LaneAt>()
  for (const l of lanes) { laneOf.set(l.line.id, l); for (const c of l.chips) laneOf.set(c.p.id, l) }
  const pick = (id: number | null) => (onPick && id != null ? { onClick: () => onPick(id), style: { cursor: 'pointer' } } : {})
  const ring = (id: number | null) => (picked != null && id === picked ? { stroke: 'var(--ds-ink)', strokeWidth: 2.5 } : {})

  return (
    <div style={{ overflowX: 'auto' }}>
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="The plant drawn from its own files" style={{ display: 'block', minWidth: 880, fontFamily: 'var(--ds-font)' }} data-testid="plant-drawing">
      <text x={STREAM_X} y={16} fontSize={12} fontWeight={600} fill="var(--ds-text-2)">Energy into the site (the year's bills)</text>
      <text x={SITE_X} y={16} fontSize={12} fontWeight={600} fill="var(--ds-text-2)">The site, its lines and what runs on them</text>
      <text x={PROD_X} y={16} fontSize={12} fontWeight={600} fill="var(--ds-text-2)">Products made here</text>

      {/* The site */}
      <rect x={SITE_X} y={TOP} width={SITE_W} height={siteBottom - TOP} rx={10} fill="var(--ds-grey-bg)" stroke="var(--ds-line-strong)" />
      <text x={SITE_X + 14} y={TOP + 20} fontSize={13} fontWeight={700} fill="var(--ds-ink)">{clip(d.site.name, SITE_W - 28, 13)}</text>
      {!lanes.length && (
        <text x={SITE_X + SITE_W / 2} y={siteMid + 8} fontSize={12} textAnchor="middle" fill="var(--ds-text-2)">
          {d.products.length ? 'No line, stage or step on the map: the products are made at the site as a whole.' : 'Nothing on the map yet.'}
        </text>
      )}

      {/* Streams flowing in */}
      {d.streams.map((s, i) => {
        const y = streamY(i)
        return (
          <g key={`s${i}`} {...pick(s.id)} data-testid="plant-stream">
            <path d={`M ${STREAM_X + STREAM_W} ${y + BOX_H / 2} C ${STREAM_X + STREAM_W + 20} ${y + BOX_H / 2}, ${SITE_X - 20} ${siteMid}, ${SITE_X} ${siteMid}`} fill="none" stroke={TIER_COLOUR.energy} strokeWidth={2} strokeDasharray={dash(s.look)} markerEnd="url(#plant-arrow)" />
            <rect x={STREAM_X} y={y} width={STREAM_W} height={BOX_H} rx={7} fill="var(--ds-warn-bg)" stroke={TIER_COLOUR.energy} strokeDasharray={dash(s.look)} {...ring(s.id)} />
            <title>{s.printed.length ? `${s.name}, as the files print it: ${s.printed.join('; ')}${s.look === 'draft' ? ' (draft)' : ''}` : `${s.name}, from the bills`}</title>
            <text x={STREAM_X + 10} y={y + 18} fontSize={12} fontWeight={600} fill="var(--ds-ink)">{clip(s.name, STREAM_W - 20)}</text>
            <text x={STREAM_X + 10} y={y + 35} fontSize={11} fill="var(--ds-text-2)">{s.cost != null ? `${usd(s.cost)} this year` : 'no bill in the year'}</text>
          </g>
        )
      })}

      {/* Lanes */}
      {lanes.map((l) => (
        <g key={`l${l.line.id}`}>
          <rect x={SITE_X + 8} y={l.y - 4} width={SITE_W - 16} height={l.h + 8} rx={8} fill="var(--ds-card)" stroke="var(--ds-line)" />
          <g {...pick(l.line.id)} data-testid="plant-line">
            <rect x={LINE_X} y={l.y + (l.h - BOX_H) / 2} width={LINE_W} height={BOX_H} rx={7} fill="var(--ds-card)" stroke={TIER_COLOUR.line} strokeWidth={1.8} strokeDasharray={dash(l.line.look)} {...ring(l.line.id)} />
            <text x={LINE_X + 10} y={l.y + l.h / 2 - 3} fontSize={12} fontWeight={600} fill="var(--ds-ink)">{clip(l.line.name, LINE_W - 20)}</text>
            <text x={LINE_X + 10} y={l.y + l.h / 2 + 13} fontSize={10.5} fill="var(--ds-text-2)">{l.line.look === 'draft' ? 'line, draft' : 'line'}</text>
          </g>
          {l.chips.map((c, i) => (
            <g key={c.p.id} {...pick(c.p.id)} data-testid="plant-place">
              {i > 0 && l.chips[i - 1].y === c.y && <line x1={c.x - CHIP_GAP} y1={c.y + CHIP_H / 2} x2={c.x} y2={c.y + CHIP_H / 2} stroke="var(--ds-line-strong)" />}
              <rect x={c.x} y={c.y} width={c.w} height={CHIP_H} rx={CHIP_H / 2} fill="var(--ds-card)" stroke={TIER_COLOUR[c.p.tier] ?? 'var(--ds-line-strong)'} strokeWidth={1.5} strokeDasharray={dash(c.p.look)} {...ring(c.p.id)} />
              <title>{`${c.p.name}: ${TIER_WORD[c.p.tier] ?? c.p.tier}${c.p.look === 'draft' ? ', draft' : ''}`}</title>
              <text x={c.x + 11 + (c.p.depth > 1 ? 10 : 0)} y={c.y + CHIP_H / 2 + 4} fontSize={12} fill="var(--ds-ink)">{(c.p.depth > 1 ? '› ' : '') + clip(c.p.name, c.w - 22)}</text>
            </g>
          ))}
        </g>
      ))}

      {/* Products, joined to the lines that serve them (or to the site when no line does) */}
      {d.products.map((p, i) => {
        const y = prodY(i)
        const from = [...new Set(p.through.map((id) => laneOf.get(id)).filter((l): l is LaneAt => !!l))]
        const ends = from.length ? from.map((l) => ({ y: l.y + l.h / 2, look: l.line.look })) : [{ y: siteMid, look: 'accepted' as Look }]
        return (
          <g key={`p${p.id}`} data-testid="plant-product">
            {ends.map((e, j) => (
              <path key={j} d={`M ${SITE_X + SITE_W} ${e.y} C ${SITE_X + SITE_W + 18} ${e.y}, ${PROD_X - 18} ${y + BOX_H / 2}, ${PROD_X} ${y + BOX_H / 2}`} fill="none" stroke={TIER_COLOUR.product} strokeWidth={1.6} strokeOpacity={0.8} strokeDasharray={dash(e.look === 'draft' || p.look === 'draft' ? 'draft' : 'accepted')} />
            ))}
            <g {...pick(p.id)}>
              <rect x={PROD_X} y={y} width={PROD_W} height={BOX_H + 22} rx={7} fill="var(--ds-card)" stroke={TIER_COLOUR.product} strokeWidth={1.8} strokeDasharray={dash(p.look)} {...ring(p.id)} />
              <text x={PROD_X + 10} y={y + 18} fontSize={12} fontWeight={600} fill="var(--ds-ink)">{clip(p.name, PROD_W - 20)}</text>
              {p.share.cost != null
                ? <text x={PROD_X + 10} y={y + 36} fontSize={11} fill="var(--ds-text-2)">{`${usd(p.share.cost)} and ${Number(p.share.kg).toLocaleString('en-US', { maximumFractionDigits: 1 })} kg CO2e`}</text>
                : <text x={PROD_X + 10} y={y + 36} fontSize={11} fill="var(--ds-text-3)">{p.share.said.startsWith('its share') ? 'energy share: not worked' : 'no share this year'}</text>}
              {p.share.cost == null && p.share.said.startsWith('its share') && <text x={PROD_X + 10} y={y + 51} fontSize={11} fill="var(--ds-text-3)">out yet</text>}
              {p.share.cost != null && <text x={PROD_X + 10} y={y + 51} fontSize={11} fill="var(--ds-text-3)">of the site's energy</text>}
            </g>
          </g>
        )
      })}

      <defs>
        <marker id="plant-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill={TIER_COLOUR.energy} />
        </marker>
      </defs>
    </svg>
    </div>
  )
}

/** What the lines and colours mean, in words. */
export function PlantLegend() {
  const item = (colour: string, label: string, draft = false) => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <svg width="26" height="12" aria-hidden><rect x="1" y="1" width="24" height="10" rx="5" fill="none" stroke={colour} strokeWidth="1.8" strokeDasharray={draft ? '5 4' : undefined} /></svg>{label}
    </span>
  )
  return (
    <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 12, color: 'var(--ds-text-2)' }}>
      {item(TIER_COLOUR.energy, 'energy stream')}{item(TIER_COLOUR.line, 'line')}{item(TIER_COLOUR.stage, 'stage')}
      {item(TIER_COLOUR.operation, 'operation')}{item(TIER_COLOUR.task, 'task')}{item(TIER_COLOUR.product, 'product')}
      {item('var(--ds-line-strong)', 'dashed: a draft, not yet accepted', true)}
    </div>
  )
}
