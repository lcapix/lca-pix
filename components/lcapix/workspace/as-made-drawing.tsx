'use client'

// F9 (2026-12-10 walkthrough, her words): "As made" is drawn bottom up. The first step sits at the bottom; each next step
// stacks above the one before; a made part's own steps branch in from the side at the step that uses it; the finished
// product is at the top, and each box shows its running total so the figures add up as the eye goes up.
// The patent's five tiers stay named and coloured (her pick 2026-12-10): Product on top; Machine / line as the frame
// around the steps done on it; Subprocess for a made part; Operation for each step. What a step uses (its parts, energy,
// transport) and its own costs (its time times its place's rates) are inside the step, never boxes of their own: the
// patent attaches them to the process (US 6,490,569, FIG. 7; col 7-8) and the education V1 showed them only when a step
// was clicked, in a panel where they could be changed (Shreya, 2026-12-10). So a box stays small: its tier and place,
// its name, how much it uses, and one figure (Carbon or Cost, by the switch). The Elemental task tier is a real sub-step
// of an operation; a product with none says so in the key. The product's share of its site's bills and overhead is no
// tier and no step: it sits beside the product, in grey.

import { useState } from 'react'
import { Segmented } from '@/components/lcapix/ds'
import { TIER_COLOURS, TIER_LABEL, TIERS, type Tier } from '@/lib/workspace/tier-layout'
import { stepName } from '@/lib/ui/format'
import { asMadeRows, FOLD_PAST, foldedParts, madeIn, type Drawn } from '@/lib/workspace/as-made'
import { isHeldTotal, NOT_HELD, type Held } from '@/lib/workspace/held'
import { known } from '@/lib/workspace/known'
import type { InputResult, ProductResult } from '@/lib/model/types'

const SHARE = 'site-share'
const usd = (x: string | null) => x == null ? 'not known' : `$${Number(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const kgs = (x: string | null) => x == null ? 'not known' : `${Number(x).toLocaleString('en-US', { maximumFractionDigits: 3 })} kg`
type View = 'carbon' | 'cost'
const tier = (t: Tier) => ({ background: TIER_COLOURS[t].fill, borderColor: TIER_COLOURS[t].border, color: TIER_COLOURS[t].ink })

interface Props {
  name: string
  result: ProductResult
  /** Kept for callers; the boxes no longer draw what a step uses (the panel does). */
  items?: Record<string, { category: string; name: string }>
  selected: string | null
  onSelect: (id: string) => void
  /** What the product's checks hold back: no total of it is drawn. */
  held?: Held
}

/** Which of the five tiers this product has, its made parts included (the key marks the others "none here"). */
function tiersIn(r: ProductResult, out = new Set<Tier>(['product'])): Set<Tier> {
  const { frames } = asMadeRows(r)
  for (const f of frames) {
    if (f.line) out.add('machine_line')
    for (const o of f.ops) {
      out.add('operation')
      for (const m of o.made) { out.add('subprocess'); tiersIn(m.made!, out) }
    }
  }
  return out
}

/** What a step box says under its name: how much it uses, counted, so the box stays small (the panel has the rest). */
function uses(o: { chips: InputResult[]; rates: InputResult[]; made: InputResult[]; inputs: InputResult[] }): string {
  const n = o.inputs.filter((i) => !i.made && i.kind !== 'rate' && i.kind !== 'time').length
  const bits = [`${n} input${n === 1 ? '' : 's'}`]
  if (o.rates.length) bits.push(`${o.rates.length} rate${o.rates.length === 1 ? '' : 's'}`)
  if (o.made.length) bits.push(`${o.made.length} made part${o.made.length === 1 ? '' : 's'}`)
  return bits.join(' · ')
}

/** What a folded drawing has open: made parts by where they are, and steps whose smaller parts are shown too. */
interface Folds { open: Set<string>; toggle: (id: string) => void }

function Stack({ r, path, total, view, selected, onSelect, folds, held }: { r: ProductResult; path: string; total: ProductResult; view: View; selected: string | null; onSelect: (id: string) => void; folds: Folds | null; held: Held }) {
  const { frames } = asMadeRows(r)
  const figure = view === 'cost' ? 'cost' as const : 'kg' as const
  const fig = (x: Drawn) => (view === 'cost' ? usd(x.cost) : kgs(x.kg))
  const share = (x: { cost: string; kg: string }) => {
    const whole = Number(view === 'cost' ? total.cost : total.kg)
    return whole > 0 ? `${Math.round((Number(view === 'cost' ? x.cost : x.kg) / whole) * 1000) / 10}%` : ''
  }
  return (
    <div className="am-stack">
      {r.unallocated.length > 0 && (
        <div className="am-loose-row">
          <div className="am-card am-card--loose">
            <div className="am-kicker">Not at a step yet</div>
            <div className="am-fig">{r.unallocated.length} input{r.unallocated.length === 1 ? '' : 's'}: see Inventory</div>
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
                    {(folds ? foldedParts(o.made, view === 'cost' ? 'cost' : 'kg', folds.open.has(id)).shown : o.made).map((i) => {
                      const at = `${id}/${i.inputId}`, isOpen = !folds || folds.open.has(at) || !!selected?.startsWith(`${at}/`)
                      if (!isOpen) {
                        const inside = madeIn(i.made!), comes = view === 'cost' ? (known('cost', i) ? i.cost : null) : (known('kg', i) ? i.kg : null)
                        return (
                          <button key={i.inputId} type="button" data-testid="as-made-shut" aria-expanded={false} className="am-branch am-branch--shut" onClick={() => folds.toggle(at)}>
                            <span className="am-branch-label"><span className="am-pill" style={tier('subprocess')}>{TIER_LABEL.subprocess}</span> {i.label}</span>
                            <span className="am-fig">{view === 'cost' ? usd(comes) : kgs(comes)} <span className="am-share">{share({ cost: i.cost ?? '0', kg: i.kg ?? '0' })}</span>{inside ? ` · ${inside} made part${inside === 1 ? '' : 's'} in it` : ''}</span>
                          </button>
                        )
                      }
                      return (
                        <div key={i.inputId} className="am-branch">
                          <div className="am-branch-label"><span className="am-pill" style={tier('subprocess')}>{TIER_LABEL.subprocess}</span> {i.label}{folds && <> <button type="button" className="ds-link" onClick={() => folds.toggle(at)} disabled={!folds.open.has(at)}>Close</button></>}</div>
                          <Stack r={i.made!} path={at} total={total} view={view} selected={selected} onSelect={onSelect} folds={folds} held={held} />
                          <div className="am-branch-arrow" aria-hidden>→</div>
                        </div>
                      )
                    })}
                    {folds && (() => {
                      const { rest, restIs } = foldedParts(o.made, view === 'cost' ? 'cost' : 'kg'), all = folds.open.has(id)
                      return rest.length > 0 && (
                        <button type="button" data-testid="as-made-rest" aria-expanded={all} className="am-branch am-branch--shut am-branch--rest" onClick={() => folds.toggle(id)}>
                          <span className="am-branch-label">{all ? `Show only the ${o.made.length - rest.length} largest` : `${rest.length.toLocaleString('en-US')} smaller made parts`}</span>
                          {!all && <span className="am-fig">{fig(restIs)} together · show them all</span>}
                        </button>
                      )
                    })()}
                  </div>
                )}
                </div>
                <div className="am-col">
                  {/* A step box stays small, as the education V1 drew it: what it is, where, and one figure. Click it and the
                      panel shows what it uses, each with its working, and lets you change it. */}
                  <button type="button" data-testid="as-made-step" className={`am-card${selected === id ? ' am-card--on' : ''}`} onClick={() => onSelect(id)} style={tier('operation')}>
                    <div className="am-kicker">{TIER_LABEL.operation}{o.place ? ` at ${o.place.name}` : ''}</div>
                    <div className="am-name">{stepName(o)}</div>
                    <div className="am-sub">{uses(o)}</div>
                    <div className="am-fig">{isHeldTotal(held, total, o, figure) ? 'not ready' : fig(o.draw.own)} <span className="am-share">{share(o)}</span></div>
                    <div className="am-fig am-fig--run">so far {held[figure] && r === total ? 'not ready' : fig(o.draw.run)}</div>
                  </button>
                  {!first && <div className="am-up" aria-hidden>↑</div>}
                </div>
                <div className="am-right" />
              </div>
            )
          }).reverse()}
        </div>
      )).reverse()}
    </div>
  )
}

export function AsMadeDrawing({ name, result, selected, onSelect, held = NOT_HELD }: Props) {
  const { share, draw: { whole, steps, loose } } = asMadeRows(result)
  const here = tiersIn(result)
  const shareId = `${result.itemId}/${SHARE}`
  const [view, setView] = useState<View>('cost')
  const fig = (x: Drawn) => (view === 'cost' ? usd(x.cost) : kgs(x.kg))
  const [open, setOpen] = useState<Set<string>>(new Set())
  const folds: Folds | null = madeIn(result) > FOLD_PAST ? { open, toggle: (id) => setOpen((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n }) } : null
  return (
    <div className="am-wrap" data-testid="as-made-drawing">
      <style>{CSS}</style>
      {/* The drawing is as wide as it needs; centred when it fits, scrolled (never cut off on the left) when it does not. */}
      <div className="am-inner">
        <div className="am-key" data-testid="as-made-tiers">
          <Segmented<View> label="Show on each step" value={view} onChange={setView} options={[{ value: 'cost', label: 'Cost' }, { value: 'carbon', label: 'Carbon' }]} />
          <div className="am-kicker">The five tiers</div>
          {TIERS.map((t) => (
            <div key={t} className={`am-key-row${here.has(t) ? '' : ' am-key-row--none'}`}>
              <span className="am-swatch" style={tier(t)} />{TIER_LABEL[t]}{here.has(t) ? '' : t === 'elemental_task' ? ': none here (what a step uses is inside it)' : ': none in this product'}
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
              <div className="am-fig am-fig--big">{whole.cost == null && whole.kg == null ? 'not known' : `${whole.cost == null ? 'cost not known' : held.cost ? 'cost not ready' : usd(whole.cost)} · ${whole.kg == null ? 'carbon not known' : held.kg ? 'carbon not ready' : kgs(whole.kg)}`}</div>
              <div className="am-fig">steps {held[view === 'cost' ? 'cost' : 'kg'] ? 'not ready' : fig(steps)}{loose ? ` + not at a step ${fig(loose)}` : ''}{share ? ` + site's share ${fig(share)}` : ''}</div>
            </div>
            <div className="am-up am-up--top" aria-hidden>↑</div>
            </div>
            <div className="am-right">
            {share && (
              <button type="button" className={`am-card am-card--share${selected === shareId ? ' am-card--on' : ''}`} onClick={() => onSelect(shareId)}>
                <div className="am-kicker">Beside it: no tier, no step</div>
                <div className="am-name">{share.name}</div>
                <div className="am-fig">{fig(share)} a piece</div>
              </button>
            )}
            </div>
          </div>
          <Stack r={result} path={result.itemId} total={result} view={view} selected={selected} onSelect={onSelect} folds={folds} held={held} />
          <p className="am-note">Read from the bottom up. Click a step to see and change what it uses.{folds ? ' Click a made part to open it: the largest are shown first.' : ''}</p>
        </div>
      </div>
    </div>
  )
}

const CSS = `
.am-wrap{height:100%;overflow:auto;padding:16px;font-size:12px}
.am-inner{display:flex;flex-direction:column;gap:12px;align-items:stretch;width:max-content;min-width:100%}
.am-draw{display:flex;flex-direction:column;align-items:stretch;gap:4px}
/* As wide as the drawing and no wider: on one line it set the width, and the drawing ran off the screen at 1440. */
.am-key{box-sizing:border-box;width:0;min-width:100%;display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;padding:8px 12px;border:1px solid var(--ds-line,#ddd);border-radius:8px;background:var(--ds-surface,#fff)}
.am-key-row{display:flex;align-items:center;gap:6px;font-size:11px}
.am-key-row--none{opacity:.55}
.am-swatch{display:inline-block;width:14px;height:14px;border-radius:3px;border:1.5px solid}
.am-swatch--share{background:#f1f1f1;border-style:dashed;border-color:#8a8a8a}
.am-stack{display:flex;flex-direction:column;align-items:stretch;gap:4px}
.am-frame{border:1.5px dashed ${TIER_COLOURS.machine_line.border};border-radius:10px;padding:4px 14px 10px;position:relative;display:flex;flex-direction:column;align-items:stretch;gap:4px;background:rgba(240,166,138,.10)}
.am-frame--none{border-color:transparent;background:none;padding-top:4px}
.am-frame-label,.am-branch-label{width:0;min-width:100%;line-height:16px;margin:0 0 6px -4px}
.am-frame-label{font-size:11px;font-weight:600;color:${TIER_COLOURS.machine_line.ink}}
.am-pill{display:inline-block;border:1px solid;border-radius:4px;padding:0 5px;font-size:9px;letter-spacing:.05em;text-transform:uppercase;font-weight:600;margin-right:4px}
/* Every row is three columns, the step in the middle, so the steps stand one above the other and the arrows meet. */
.am-row{display:grid;grid-template-columns:1fr 190px 1fr;align-items:center;gap:14px}
.am-row--top{grid-template-columns:1fr 260px 1fr}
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
.am-sub{font-size:11px;opacity:.8;margin:0 0 2px}
.am-share{opacity:.7}
.am-fig--run{opacity:.8}
.am-up{font-size:16px;line-height:16px;color:var(--ds-text-2,#666)}
.am-ins,.am-branches{display:flex;flex-direction:column;gap:4px;position:relative}
.am-branch{display:grid;grid-template-columns:auto auto;align-items:center;gap:0 6px;border:1.5px solid ${TIER_COLOURS.subprocess.border};border-radius:10px;padding:4px 8px 8px;position:relative;background:rgba(245,201,113,.14)}
.am-branch-label{grid-column:1/-1;font-size:11px;font-weight:600;color:${TIER_COLOURS.subprocess.ink}}
.am-branch--shut{grid-template-columns:1fr;width:320px;text-align:left;font:inherit;color:inherit;cursor:pointer;gap:2px 6px;padding:6px 10px}
.am-branch--shut .am-branch-label{width:auto;min-width:0;margin:0;overflow-wrap:anywhere}
.am-branch--shut:hover{outline:2px solid ${TIER_COLOURS.subprocess.border}}
.am-branch--rest{border-style:dashed;background:none}
.am-branch-arrow{font-size:18px;color:var(--ds-text-2,#666)}
.am-note{color:var(--ds-text-2,#666);margin-top:8px}
`
