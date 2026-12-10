'use client'

// F9 (2026-12-10 walkthrough, her words): "As made" is drawn bottom up. The first step sits at the bottom with what goes
// into it; each next step stacks above the one before; a made part's own steps branch in from the side at the step that
// uses it; the finished product is at the top. Each step card shows its own cost and carbon and the running total so far,
// so the figures add up as the eye goes up.
// The patent's five tiers stay named and coloured on every box (her pick 2026-12-10, "today's stack, tiers named", after
// the first redraw lost them): Product on top; Machine / line as the frame around the steps done on it; Subprocess for a
// made part; Operation for each step, with its machine (the place) and its cost factors (its time times the place's rate)
// inside it, as V1 kept them; Elemental task for what flows into a step (its parts, energy, transport legs), where
// impact starts. A rate is a cost factor, never a task (her correction, 2026-12-10). The product's share of its site's bills and overhead is
// no tier and no step: it sits beside the product, in grey.

import { TIER_COLOURS, TIER_LABEL, TIERS, type Tier } from '@/lib/workspace/tier-layout'
import { stepName } from '@/lib/ui/format'
import { asMadeRows } from '@/lib/workspace/as-made'
import type { InputResult, ProductResult } from '@/lib/model/types'

const SHARE = 'site-share'
const usd = (x: number) => `$${x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const kgs = (x: number) => `${x.toLocaleString('en-US', { maximumFractionDigits: 3 })} kg`
const qty = (i: InputResult) => (i.quantity == null ? '' : `${Number(i.quantity).toLocaleString('en-US', { maximumFractionDigits: 4 })} ${i.unit === 'tkm' ? 't*km' : i.unit}`)
const tier = (t: Tier) => ({ background: TIER_COLOURS[t].fill, borderColor: TIER_COLOURS[t].border, color: TIER_COLOURS[t].ink })

interface Props {
  name: string
  result: ProductResult
  /** The model's items, for each input's category (what goes in: a part, energy, people's time). */
  items: Record<string, { category: string; name: string }>
  selected: string | null
  onSelect: (id: string) => void
}

/** Which of the five tiers this product has, its made parts included (the key marks the others "none here"). */
function tiersIn(r: ProductResult, out = new Set<Tier>(['product'])): Set<Tier> {
  const { frames } = asMadeRows(r)
  if (r.unallocated.length) out.add('elemental_task')
  for (const f of frames) {
    if (f.line) out.add('machine_line')
    for (const o of f.ops) {
      out.add('operation')
      if (o.chips.length) out.add('elemental_task')
      for (const m of o.made) { out.add('subprocess'); tiersIn(m.made!, out) }
    }
  }
  return out
}

function Elemental({ i }: { i: InputResult }) {
  return (
    <div className="am-chip" title={i.trace} style={tier('elemental_task')}>
      <span className="am-chip-kicker">Elemental task</span>
      <span><strong>{i.label}</strong> {qty(i)}</span>
      <span className="am-chip-fig">{i.cost != null ? usd(Number(i.cost)) : 'no price'} · {i.kg != null ? kgs(Number(i.kg)) : 'no factor'}</span>
    </div>
  )
}

function Stack({ r, path, items, selected, onSelect }: { r: ProductResult; path: string; items: Props['items']; selected: string | null; onSelect: (id: string) => void }) {
  const { frames } = asMadeRows(r)
  return (
    <div className="am-stack">
      {r.unallocated.length > 0 && (
        <div className="am-loose-row">
          <div className="am-card am-card--loose">
            <div className="am-kicker">Not at a step</div>
            <div className="am-ins">{r.unallocated.map((i) => <Elemental key={i.inputId} i={i} />)}</div>
          </div>
        </div>
      )}
      {frames.map((f, k) => (
        <div key={`${f.line ?? 'none'}-${k}`} className={f.line ? 'am-frame' : 'am-frame am-frame--none'}>
          {f.line && <div className="am-frame-label"><span className="am-pill" style={tier('machine_line')}>{TIER_LABEL.machine_line}</span> {f.line}</div>}
          {f.ops.map((o, j) => {
            const id = `${path}/${o.operationId}`
            const first = k === 0 && j === 0
            return (
              <div key={o.operationId} className="am-row">
                <div className="am-left">
                {o.made.length > 0 && (
                  <div className="am-branches">
                    {o.made.map((i) => (
                      <div key={i.inputId} className="am-branch">
                        <div className="am-branch-label"><span className="am-pill" style={tier('subprocess')}>{TIER_LABEL.subprocess}</span> {i.label}, made here ({qty(i)} a piece)</div>
                        <Stack r={i.made!} path={`${id}/${i.inputId}`} items={items} selected={selected} onSelect={onSelect} />
                        <div className="am-branch-arrow" aria-hidden>→</div>
                      </div>
                    ))}
                  </div>
                )}
                </div>
                <div className="am-col">
                  <button type="button" className={`am-card${selected === id ? ' am-card--on' : ''}`} onClick={() => onSelect(id)} style={tier('operation')}>
                    <div className="am-kicker">{TIER_LABEL.operation}{o.place ? ` at ${o.place.name}` : ''}</div>
                    <div className="am-name">{stepName(o)}</div>
                    {/* The step's cost factors sit in the step with its machine: its time at the place, times the rate. */}
                    {o.rates.map((i) => (
                      <div key={i.inputId} className="am-rate" title={i.trace}>
                        {o.place?.name ?? 'its'} time {qty(i)} x ${Number(i.price?.value ?? 0).toLocaleString('en-US', { maximumFractionDigits: 2 })} per {i.price?.perUnit ?? i.unit} ({i.label.toLowerCase()}) = {i.cost != null ? usd(Number(i.cost)) : 'not in dollars'}
                      </div>
                    ))}
                    <div className="am-fig">this step {usd(Number(o.cost))} · {kgs(Number(o.kg))}</div>
                    <div className="am-fig am-fig--run">{first ? 'so far' : 'so far, with the steps below'} {usd(Number(o.run.cost))} · {kgs(Number(o.run.kg))}</div>
                  </button>
                  {!first && <div className="am-up" aria-hidden>↑</div>}
                </div>
                <div className="am-right">{o.chips.length > 0 && <div className="am-ins"><span className="am-into" aria-hidden>←</span>{o.chips.map((i) => <Elemental key={i.inputId} i={i} />)}</div>}</div>
              </div>
            )
          }).reverse()}
        </div>
      )).reverse()}
    </div>
  )
}

export function AsMadeDrawing({ name, result, items, selected, onSelect }: Props) {
  const { share, steps, loose } = asMadeRows(result)
  const here = tiersIn(result)
  const shareId = `${result.itemId}/${SHARE}`
  return (
    <div className="am-wrap" data-testid="as-made-drawing">
      <style>{CSS}</style>
      {/* The drawing is as wide as it needs; centred when it fits, scrolled (never cut off on the left) when it does not. */}
      <div className="am-inner">
        <div className="am-key" data-testid="as-made-tiers">
          <div className="am-kicker">The five tiers</div>
          {TIERS.map((t) => (
            <div key={t} className={`am-key-row${here.has(t) ? '' : ' am-key-row--none'}`}>
              <span className="am-swatch" style={tier(t)} />{TIER_LABEL[t]}{here.has(t) ? '' : ': none in this product'}
            </div>
          ))}
          <div className="am-key-row"><span className="am-swatch am-swatch--share" />Shared cost: beside the product, no tier</div>
        </div>
        <div className="am-draw">
          <div className="am-row am-row--top">
            <div className="am-left" />
            <div className="am-col">
            <div className="am-card am-card--product" style={tier('product')}>
              <div className="am-kicker">{TIER_LABEL.product}, one made</div>
              <div className="am-name">{name}</div>
              <div className="am-fig am-fig--big">{usd(Number(result.cost))} · {kgs(Number(result.kg))}</div>
              <div className="am-fig">the steps below {usd(Number(steps.cost))} · {kgs(Number(steps.kg))}{loose ? ` + not at a step ${usd(Number(loose.cost))} · ${kgs(Number(loose.kg))}` : ''}{share ? ` + the site's share ${usd(Number(share.cost))} · ${kgs(Number(share.kg))}` : ''}</div>
            </div>
            <div className="am-up am-up--top" aria-hidden>↑</div>
            </div>
            <div className="am-right">
            {share && (
              <button type="button" className={`am-card am-card--share${selected === shareId ? ' am-card--on' : ''}`} onClick={() => onSelect(shareId)}>
                <div className="am-kicker">Beside it: no tier, no step</div>
                <div className="am-name">{share.name}</div>
                <div className="am-fig">{usd(Number(share.cost))} · {kgs(Number(share.kg))} a piece</div>
              </button>
            )}
            </div>
          </div>
          <Stack r={result} path={result.itemId} items={items} selected={selected} onSelect={onSelect} />
          <p className="am-note">Read from the bottom: what goes into the first step, the first step, each next step above it, the product at the top. Click a step to change it.</p>
        </div>
      </div>
    </div>
  )
}

const CSS = `
.am-wrap{height:100%;overflow:auto;padding:16px;font-size:12px}
.am-inner{display:flex;flex-direction:column;gap:12px;align-items:stretch;width:max-content;min-width:100%}
.am-draw{display:flex;flex-direction:column;align-items:stretch;gap:4px}
.am-key{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;padding:8px 12px;border:1px solid var(--ds-line,#ddd);border-radius:8px;background:var(--ds-surface,#fff)}
.am-key-row{display:flex;align-items:center;gap:6px;font-size:11px}
.am-key-row--none{opacity:.55}
.am-swatch{display:inline-block;width:14px;height:14px;border-radius:3px;border:1.5px solid}
.am-swatch--share{background:#f1f1f1;border-style:dashed;border-color:#8a8a8a}
.am-stack{display:flex;flex-direction:column;align-items:stretch;gap:4px}
.am-frame{border:1.5px dashed ${TIER_COLOURS.machine_line.border};border-radius:10px;padding:26px 14px 10px;position:relative;display:flex;flex-direction:column;align-items:stretch;gap:4px;background:rgba(240,166,138,.10)}
.am-frame--none{border-color:transparent;background:none;padding-top:4px}
.am-frame-label{position:absolute;top:4px;left:10px;font-size:11px;font-weight:600;color:${TIER_COLOURS.machine_line.ink}}
.am-pill{display:inline-block;border:1px solid;border-radius:4px;padding:0 5px;font-size:9px;letter-spacing:.05em;text-transform:uppercase;font-weight:600;margin-right:4px}
/* Every row is three columns, the step in the middle, so the steps stand one above the other and the arrows meet. */
.am-row{display:grid;grid-template-columns:1fr 236px 1fr;align-items:center;gap:14px}
.am-row--top{grid-template-columns:1fr 300px 1fr}
.am-left{justify-self:end}
.am-right{justify-self:start}
.am-loose-row{display:flex;justify-content:center}
.am-col{display:flex;flex-direction:column;align-items:center}
.am-card{border:1.5px solid var(--ds-line,#ccc);border-radius:8px;padding:8px 12px;width:100%;box-sizing:border-box;text-align:left;font:inherit;cursor:pointer}
.am-card--share{max-width:240px}
.am-card--on{outline:3px solid var(--ds-accent,#3D7256);outline-offset:2px}
.am-card--product{cursor:default}
.am-card--share{background:#f1f1f1;border-style:dashed;border-color:#8a8a8a;color:#333}
.am-card--loose{background:#f6f6f6;cursor:default}
.am-kicker{font-size:10px;letter-spacing:.06em;text-transform:uppercase;opacity:.8}
.am-name{font-size:14px;font-weight:600;margin:2px 0}
.am-fig{font-family:var(--ds-mono,ui-monospace,monospace);font-size:11px}
.am-fig--big{font-size:13px;font-weight:600}
.am-rate{font-size:11px;margin:2px 0 4px;padding:2px 6px;border-radius:4px;background:rgba(255,255,255,.45)}
.am-fig--run{opacity:.8}
.am-up{font-size:16px;line-height:16px;color:var(--ds-text-2,#666)}
.am-ins,.am-branches{display:flex;flex-direction:column;gap:4px;position:relative}
.am-into{position:absolute;left:-12px;top:50%;transform:translateY(-50%);color:var(--ds-text-2,#666)}
.am-chip{display:flex;flex-direction:column;gap:1px;border:1.5px solid;border-radius:6px;padding:4px 8px;width:220px;box-sizing:border-box}
.am-chip-kicker{font-size:9px;letter-spacing:.05em;text-transform:uppercase;opacity:.75}
.am-chip-fig{font-family:var(--ds-mono,ui-monospace,monospace);font-size:10px;opacity:.85}
.am-branch{display:flex;align-items:center;gap:6px;border:1.5px solid ${TIER_COLOURS.subprocess.border};border-radius:10px;padding:24px 8px 8px;position:relative;background:rgba(245,201,113,.14)}
.am-branch-label{position:absolute;top:4px;left:8px;font-size:11px;font-weight:600;color:${TIER_COLOURS.subprocess.ink}}
.am-branch-arrow{font-size:18px;color:var(--ds-text-2,#666)}
.am-note{color:var(--ds-text-2,#666);margin-top:8px}
`
